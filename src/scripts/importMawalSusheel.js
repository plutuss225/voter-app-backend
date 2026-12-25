import xlsx from 'xlsx';
import { pool, closeDbPool } from '../config/db.js';
import { initDatabaseSchema } from '../config/schema.js';

function mapGender(raw) {
  const g = String(raw ?? '').trim().toUpperCase();
  if (g === 'M' || g === 'MALE') return 'Male';
  if (g === 'F' || g === 'FEMALE') return 'Female';
  return 'Other';
}

function clampAge(rawAge) {
  const num = Number.parseInt(rawAge, 10);
  if (!Number.isInteger(num) || num < 18) return 18;
  if (num > 120) return 120;
  return num;
}

function parseDob(rawDob, age) {
  if (typeof rawDob === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawDob.trim())) {
    return rawDob.trim();
  }
  return `${2026 - age}-01-01`;
}

function cleanPhone(row) {
  for (const key of [
    'MOBILE_NUMBER_1',
    'MOBILE_NUMBER_2',
    'MOBILE_NUMBER_3',
    'MOBILE_NUMBER_4',
    'MOBILE_NUMBER_5',
    'MOBILE_NUMBER_6',
  ]) {
    const digits = String(row[key] ?? '').replace(/\D/g, '');
    if (digits.length >= 10 && digits.length <= 15) return digits.slice(0, 15);
  }
  return null;
}

try {
  console.log('Reading MH_AC_NO_204_MAVAL Susheel.xlsx...');
  const wb = xlsx.readFile('MH_AC_NO_204_MAVAL Susheel.xlsx');
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = xlsx.utils.sheet_to_json(ws, { defval: '' });
  console.log(`Loaded ${rows.length} rows.`);

  await initDatabaseSchema();

  // Ensure SHIVSENA party exists
  let [partyRows] = await pool.query("SELECT id FROM parties WHERE party_code = 'SHIVSENA' LIMIT 1");
  let partyId = partyRows[0]?.id;
  if (!partyId) {
    const [pRes] = await pool.query(
      `INSERT INTO parties (party_code, name, short_name, symbol, city, state, is_active)
       VALUES ('SHIVSENA', 'Shivsena', 'SS', 'Bow and Arrow', 'Mawal', 'Maharashtra', 1)`
    );
    partyId = pRes.insertId;
  }

  // Ensure Maval assembly (AC-204) exists under SHIVSENA
  await pool.query(
    `INSERT INTO assemblies (party_id, assembly_code, assembly_no, name, city, state)
     VALUES (?, 'AC-204', '204', 'Maval', 'Mawal', 'Maharashtra')
     ON DUPLICATE KEY UPDATE name = VALUES(name)`,
    [partyId]
  );
  const [aRows] = await pool.query(
    "SELECT id FROM assemblies WHERE party_id = ? AND assembly_code = 'AC-204' LIMIT 1",
    [partyId]
  );
  const assemblyId = aRows[0].id;

  // Collect unique wards by PART_NO + VILLAGE_NAME_ENGLISH
  const wardMap = new Map();
  for (const row of rows) {
    const wardNo = String(row.PART_NO || '1').trim().slice(0, 30);
    if (!wardMap.has(wardNo)) {
      const wardName = String(row.VILLAGE_NAME_ENGLISH || `Part ${wardNo}`).trim().slice(0, 150);
      const wardNameMr = String(row.VILLAGE_NAME_HINDI || '').trim().slice(0, 150) || null;
      const pollingBooth = String(row.BOOTH_NAME_ENGLISH || wardName).trim().slice(0, 150);
      wardMap.set(wardNo, {
        wardNo,
        wardName,
        wardNameMr,
        pollingBooth,
        constituency: 'Maval',
        constituencyMr: 'मावळ',
        city: 'Mawal',
        state: 'Maharashtra',
        pincode: '410401',
      });
    }
  }

  const wardsList = Array.from(wardMap.values());
  console.log(`Inserting ${wardsList.length} wards under Maval assembly...`);
  const WARD_BATCH = 500;
  for (let i = 0; i < wardsList.length; i += WARD_BATCH) {
    const chunk = wardsList.slice(i, i + WARD_BATCH);
    const values = chunk.map((w) => [
      partyId,
      assemblyId,
      w.wardNo,
      w.wardName,
      w.wardNameMr,
      w.pollingBooth,
      w.constituency,
      w.constituencyMr,
      w.city,
      w.state,
      w.pincode,
    ]);
    await pool.query(
      `INSERT INTO wards (party_id, assembly_id, ward_no, ward_name, ward_name_mr, polling_booth, constituency, constituency_mr, city, state, pincode)
       VALUES ?
       ON DUPLICATE KEY UPDATE assembly_id = VALUES(assembly_id), ward_name = VALUES(ward_name), ward_name_mr = VALUES(ward_name_mr)`,
      [values]
    );
  }

  const [wRows] = await pool.query('SELECT id, ward_no FROM wards WHERE party_id = ?', [partyId]);
  const wardIdByNo = new Map(wRows.map((w) => [w.ward_no, w.id]));

  // Group families by (wardNo, surname, guardian)
  const familyMap = new Map();
  let famSeq = 1;
  for (const row of rows) {
    const wardNo = String(row.PART_NO || '1').trim().slice(0, 30);
    const surname = String(row.LAST_NAME_ENGLISH || '').trim().toUpperCase() || 'UNKNOWN';
    const guardian = String(row.GUARDIAN_NAME_ENGLISH || '').trim().toUpperCase() || 'UNKNOWN';
    const key = `${wardNo}::${surname}::${guardian}`;
    if (!familyMap.has(key)) {
      const wardId = wardIdByNo.get(wardNo);
      const wInfo = wardMap.get(wardNo);
      const headName = [row.FIRST_NAME_ENGLISH, row.MIDDLE_NAME_ENGLISH, row.LAST_NAME_ENGLISH]
        .map((s) => String(s ?? '').trim())
        .filter(Boolean)
        .join(' ')
        .slice(0, 120) || 'Head';
      const houseNo = String(row.HOUSE_NO ?? 'N/A').trim().slice(0, 50) || 'N/A';
      const addressLine = String(row.ADDRESS_ENGLISH || wInfo.wardName).trim().slice(0, 255) || wInfo.wardName;
      familyMap.set(key, {
        wardId,
        familyCode: `FAM-204-${famSeq++}`,
        headName,
        houseNo,
        addressLine,
        wardNo,
        pollingBooth: wInfo.pollingBooth,
        constituency: 'Maval',
        city: 'Mawal',
        state: 'Maharashtra',
        pincode: '410401',
      });
    }
  }

  const familiesList = Array.from(familyMap.values());
  console.log(`Inserting ${familiesList.length} families...`);
  const FAM_BATCH = 2000;
  for (let i = 0; i < familiesList.length; i += FAM_BATCH) {
    const chunk = familiesList.slice(i, i + FAM_BATCH);
    const values = chunk.map((f) => [
      partyId, f.wardId, f.familyCode, f.headName, f.houseNo,
      f.addressLine, f.wardNo, f.pollingBooth, f.constituency,
      f.city, f.state, f.pincode,
    ]);
    await pool.query(
      `INSERT IGNORE INTO families (party_id, ward_id, family_code, head_name, house_no, address_line, ward_no, polling_booth, constituency, city, state, pincode)
       VALUES ?`,
      [values]
    );
  }

  const [famRows] = await pool.query("SELECT id, family_code FROM families WHERE family_code LIKE 'FAM-204-%'");
  const familyIdByCode = new Map(famRows.map((f) => [f.family_code, f.id]));

  console.log(`Inserting ${rows.length} voters in batches...`);
  const VOTER_BATCH = 2000;
  let insertedVoters = 0;
  for (let i = 0; i < rows.length; i += VOTER_BATCH) {
    const chunk = rows.slice(i, i + VOTER_BATCH);
    const values = [];
    for (let j = 0; j < chunk.length; j += 1) {
      const row = chunk[j];
      const epic = String(row.VOTER_ID_NO ?? '').trim().toUpperCase().slice(0, 20);
      if (!epic) continue;

      const wardNo = String(row.PART_NO || '1').trim().slice(0, 30);
      const wardId = wardIdByNo.get(wardNo);
      const surname = String(row.LAST_NAME_ENGLISH || '').trim().toUpperCase() || 'UNKNOWN';
      const guardian = String(row.GUARDIAN_NAME_ENGLISH || '').trim().toUpperCase() || 'UNKNOWN';
      const fam = familyMap.get(`${wardNo}::${surname}::${guardian}`);
      const familyId = familyIdByCode.get(fam?.familyCode);
      if (!wardId || !familyId) continue;

      const fullName = [row.FIRST_NAME_ENGLISH, row.MIDDLE_NAME_ENGLISH, row.LAST_NAME_ENGLISH]
        .map((s) => String(s ?? '').trim())
        .filter(Boolean)
        .join(' ')
        .slice(0, 150) || 'Unknown';
      const relativeName = String(row.GUARDIAN_NAME_ENGLISH || 'N/A').trim().slice(0, 150) || 'N/A';
      const gender = mapGender(row.GENDER);
      const age = clampAge(row.AGE);
      const dob = parseDob(row.DOB, age);
      const mobile = cleanPhone(row);
      const serialNo = Number.parseInt(row.SR_NO, 10) || (i + j + 1);
      const area = String(row.VILLAGE_NAME_HINDI || row.VILLAGE_NAME_ENGLISH || '').trim().slice(0, 150) || null;
      const relationshipToHead = gender === 'Female' ? 'Daughter' : 'Son';

      values.push([
        partyId, wardId, area, familyId, epic, fullName, 'Other',
        relativeName, relationshipToHead, gender, age, dob, mobile,
        wardNo, serialNo, null, 'pending', 0, 0,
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
      insertedVoters += vRes.affectedRows;
    }

    if ((i + VOTER_BATCH) % 50000 === 0 || i + VOTER_BATCH >= rows.length) {
      console.log(`Processed ${Math.min(i + VOTER_BATCH, rows.length)} / ${rows.length} (inserted: ${insertedVoters})`);
    }
  }

  console.log(`Done! Assembly=Maval (id=${assemblyId}), Wards=${wardsList.length}, Families=${familiesList.length}, Voters inserted=${insertedVoters}`);
} finally {
  await closeDbPool();
}
