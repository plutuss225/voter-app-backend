import xlsx from 'xlsx';
import { pool, closeDbPool } from '../config/db.js';
import { initDatabaseSchema } from '../config/schema.js';

function mapGender(raw) {
  const g = String(raw ?? '').trim().toLowerCase();
  if (g.startsWith('m')) return 'Male';
  if (g.startsWith('f')) return 'Female';
  return 'Other';
}

function clampAge(rawAge) {
  const num = Number.parseInt(rawAge, 10);
  if (!Number.isInteger(num) || num < 18) return 18;
  if (num > 120) return 120;
  return num;
}

function parseSheetMeta(sheetName, index) {
  const match = String(sheetName).trim().match(/^(\d+)\s*-\s*(.+)$/);
  if (match) {
    return {
      wardNo: match[1].slice(0, 30),
      areaName: match[2].trim().slice(0, 150),
      wardName: `${match[1]} - ${match[2].trim()}`.slice(0, 150),
    };
  }
  return {
    wardNo: String(index + 1),
    areaName: String(sheetName).trim().slice(0, 150),
    wardName: String(sheetName).trim().slice(0, 150),
  };
}

try {
  console.log('Reading E:\\mawal_voter_data.xlsx...');
  const wb = xlsx.readFile('E:\\mawal_voter_data.xlsx');
  console.log(`Loaded ${wb.SheetNames.length} sheets.`);

  await initDatabaseSchema();

  // Use existing SHIVSENA party or create it
  let [partyRows] = await pool.query("SELECT id FROM parties WHERE party_code = 'SHIVSENA' LIMIT 1");
  let partyId = partyRows[0]?.id;
  if (!partyId) {
    const [res] = await pool.query(
      `INSERT INTO parties (party_code, name, short_name, symbol, city, state, is_active)
       VALUES (?, ?, ?, ?, ?, ?, 1)`,
      ['SHIVSENA', 'Shivsena', 'SS', 'Bow and Arrow', 'Mawal', 'Maharashtra']
    );
    partyId = res.insertId;
  }

  let totalVotersInserted = 0;
  let totalFamiliesInserted = 0;

  for (let sIdx = 0; sIdx < wb.SheetNames.length; sIdx += 1) {
    const sheetName = wb.SheetNames[sIdx];
    const rows = xlsx.utils.sheet_to_json(wb.Sheets[sheetName], { defval: '' });
    if (rows.length === 0) continue;

    const { wardNo, areaName, wardName } = parseSheetMeta(sheetName, sIdx);

    await pool.query(
      `INSERT INTO wards (party_id, ward_no, ward_name, polling_booth, constituency, city, state, pincode)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE ward_name = VALUES(ward_name)`,
      [partyId, wardNo, wardName, wardName, 'Mawal', 'Mawal', 'Maharashtra', '410401']
    );
    const [wRows] = await pool.query(
      'SELECT id FROM wards WHERE party_id = ? AND ward_no = ? LIMIT 1',
      [partyId, wardNo]
    );
    const wardId = wRows[0].id;

    // Group families by surname + father/husband name within this sheet
    const familyMap = new Map();
    let famSeq = 1;
    for (const row of rows) {
      const surname = String(row['last name'] ?? '').trim().toUpperCase() || 'UNKNOWN';
      const fatherName = String(row['father name'] ?? '').trim();
      const husbandName = String(row['husband name'] ?? '').trim();
      const relKey = (fatherName || husbandName || 'UNKNOWN').toUpperCase();
      const famKey = `${surname}::${relKey}`;
      if (!familyMap.has(famKey)) {
        const fullName = [row['first name'], row['middle name'], row['last name']]
          .map((s) => String(s ?? '').trim())
          .filter(Boolean)
          .join(' ')
          .slice(0, 120) || 'Head';
        familyMap.set(famKey, {
          familyCode: `FAM-MWL-${sIdx + 1}-${famSeq++}`,
          headName: fullName,
          houseNo: 'N/A',
          addressLine: areaName,
          wardNo,
          pollingBooth: wardName,
          constituency: 'Mawal',
          city: 'Mawal',
          state: 'Maharashtra',
          pincode: '410401',
        });
      }
    }

    const familiesList = Array.from(familyMap.values());
    const FAM_BATCH = 1000;
    for (let i = 0; i < familiesList.length; i += FAM_BATCH) {
      const chunk = familiesList.slice(i, i + FAM_BATCH);
      const values = chunk.map((f) => [
        partyId, wardId, f.familyCode, f.headName, f.houseNo,
        f.addressLine, f.wardNo, f.pollingBooth, f.constituency,
        f.city, f.state, f.pincode,
      ]);
      const [fRes] = await pool.query(
        `INSERT IGNORE INTO families (party_id, ward_id, family_code, head_name, house_no, address_line, ward_no, polling_booth, constituency, city, state, pincode)
         VALUES ?`,
        [values]
      );
      totalFamiliesInserted += fRes.affectedRows;
    }

    const [famRows] = await pool.query('SELECT id, family_code FROM families WHERE ward_id = ?', [wardId]);
    const familyIdByCode = new Map(famRows.map((f) => [f.family_code, f.id]));

    const VOTER_BATCH = 1000;
    for (let i = 0; i < rows.length; i += VOTER_BATCH) {
      const chunk = rows.slice(i, i + VOTER_BATCH);
      const values = [];
      for (let j = 0; j < chunk.length; j += 1) {
        const row = chunk[j];
        const epic = String(row['EPIC/voter id no'] ?? '').trim().toUpperCase().slice(0, 20);
        if (!epic) continue;

        const surname = String(row['last name'] ?? '').trim().toUpperCase() || 'UNKNOWN';
        const fatherName = String(row['father name'] ?? '').trim();
        const husbandName = String(row['husband name'] ?? '').trim();
        const relKey = (fatherName || husbandName || 'UNKNOWN').toUpperCase();
        const fam = familyMap.get(`${surname}::${relKey}`);
        const familyId = familyIdByCode.get(fam.familyCode);
        if (!familyId) continue;

        const fullName = [row['first name'], row['middle name'], row['last name']]
          .map((s) => String(s ?? '').trim())
          .filter(Boolean)
          .join(' ')
          .slice(0, 150) || 'Unknown';

        const fatherName = String(row['father name'] ?? '').trim();
        const husbandName = String(row['husband name'] ?? '').trim();
        const relativeName = (fatherName || husbandName || 'N/A').slice(0, 150);
        const relationType = husbandName && !fatherName ? 'Husband' : (fatherName ? 'Father' : 'Other');
        const gender = mapGender(row['male/female']);
        const relationshipToHead =
          relationType === 'Father'
            ? (gender === 'Female' ? 'Daughter' : 'Son')
            : relationType === 'Husband'
              ? 'Wife'
              : 'Member';
        const age = clampAge(row.age);
        const dob = `${2026 - age}-01-01`;
        const serialNo = Number.parseInt(row.id, 10) || (i + j + 1);

        values.push([
          partyId, wardId, areaName, familyId, epic, fullName, relationType,
          relativeName, relationshipToHead, gender, age, dob, null, wardNo, serialNo,
          null, 'pending', 0, 0,
        ]);
      }

      if (values.length > 0) {
        const [vRes] = await pool.query(
          `INSERT IGNORE INTO voters (
            party_id, ward_id, area, family_id, epic_number, full_name, relation_type,
            relative_name, relationship_to_head, gender, age, date_of_birth,
            mobile, part_number, serial_number, color_code, status, is_visited, is_vip
          ) VALUES ?`,
          [values]
        );
        totalVotersInserted += vRes.affectedRows;
      }
    }

    if ((sIdx + 1) % 50 === 0 || sIdx + 1 === wb.SheetNames.length) {
      console.log(`Processed ${sIdx + 1}/${wb.SheetNames.length} sheets (voters inserted: ${totalVotersInserted})`);
    }
  }

  console.log(`Done! Sheets=${wb.SheetNames.length}, Families=${totalFamiliesInserted}, Voters inserted=${totalVotersInserted}`);
} finally {
  await closeDbPool();
}
