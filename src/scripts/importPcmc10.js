import { pool, closeDbPool } from '../config/db.js';
import { initDatabaseSchema } from '../config/schema.js';
import { buildFullName, streamXlsxRows } from '../utils/pcmcXlsx.js';

function mapGender(raw) {
  const g = String(raw ?? '').trim().toUpperCase();
  if (g === 'M' || g === 'MALE') return 'Male';
  if (g === 'F' || g === 'FEMALE') return 'Female';
  return 'Other';
}

function parseDob(rawDob, age) {
  if (typeof rawDob === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawDob.trim())) {
    return rawDob.trim();
  }
  const numAge = Number.parseInt(age, 10);
  const birthYear = Number.isInteger(numAge) && numAge >= 18 && numAge <= 120 ? 2026 - numAge : 1990;
  return `${birthYear}-01-01`;
}

function clampAge(rawAge) {
  const num = Number.parseInt(rawAge, 10);
  if (!Number.isInteger(num) || num < 18) return 18;
  if (num > 120) return 120;
  return num;
}

function cleanPhone(raw) {
  if (!raw) return null;
  const digits = String(raw).replace(/\D/g, '');
  if (digits.length >= 10 && digits.length <= 15) return digits.slice(0, 15);
  return null;
}

try {
  console.log('Streaming PCMC10.xlsx...');
  const rows = [];
  for await (const row of streamXlsxRows('PCMC10.xlsx')) {
    rows.push(row);
  }
  console.log(`Loaded ${rows.length} rows from PCMC10.xlsx`);

  await initDatabaseSchema();

  console.log('Clearing existing voters, families, booths, wards, and parties...');
  const conn = await pool.getConnection();
  try {
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    await conn.query('TRUNCATE TABLE event_visits');
    await conn.query('TRUNCATE TABLE pr_office_visits');
    await conn.query('TRUNCATE TABLE voters');
    await conn.query('TRUNCATE TABLE families');
    await conn.query('TRUNCATE TABLE booths');
    await conn.query('TRUNCATE TABLE wards');
    await conn.query('TRUNCATE TABLE parties');
    await conn.query('SET FOREIGN_KEY_CHECKS = 1');
  } finally {
    conn.release();
  }

  console.log('Creating party: Shivsena...');
  const [partyRes] = await pool.query(
    `INSERT INTO parties (party_code, name, short_name, symbol, city, state, is_active)
     VALUES (?, ?, ?, ?, ?, ?, 1)`,
    ['SHIVSENA', 'Shivsena', 'SS', 'Bow and Arrow', 'Pimpri-Chinchwad', 'Maharashtra']
  );
  const partyId = partyRes.insertId;

  const firstRow = rows[0] ?? {};
  const wardNameEn = String(firstRow.WARD_NAME_EN || 'Prabhag 10').trim().slice(0, 150) || 'Prabhag 10';
  const wardNameMr = String(firstRow.WARD_NAME_LOCAL || 'प्रभाग-10').trim().slice(0, 200) || null;
  const constituencyEn =
    String(firstRow.ASSEMBLY_NAME_EN || 'Pimpari-Chinchavad Mahanagarapalika').trim().slice(0, 120) ||
    'Pimpari-Chinchavad Mahanagarapalika';
  const constituencyMr = String(firstRow.ASSEMBLY_NAME_LOCAL || '').trim().slice(0, 200) || null;

  console.log('Creating Ward 10 under Shivsena...');
  const [wardRes] = await pool.query(
    `INSERT INTO wards (party_id, ward_no, ward_name, ward_name_mr, polling_booth, constituency, constituency_mr, city, state, pincode)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      partyId,
      '10',
      wardNameEn,
      wardNameMr,
      'Pimpri-Chinchwad Ward 10',
      constituencyEn,
      constituencyMr,
      'Pimpri-Chinchwad',
      'Maharashtra',
      '411018',
    ]
  );
  const wardId = wardRes.insertId;

  // Group families by surname (LAST_NAME_EN) + address (HOUSE_NO + ADDRESS_EN)
  const familyMap = new Map();
  let famSeq = 1;
  for (const row of rows) {
    const surname = String(row.LAST_NAME_EN || '').trim().toUpperCase() || 'UNKNOWN';
    const partNo = String(row.PART_NO || '1').trim().slice(0, 20);
    const houseNo = String(row.HOUSE_NO || 'N/A').trim().slice(0, 50) || 'N/A';
    const addressLine = String(row.ADDRESS_EN || 'Prabhag 10, Pimpri-Chinchwad').trim().slice(0, 255) || 'Prabhag 10';
    const addressLineMr = String(row.ADDRESS_LOCAL || '').trim().slice(0, 300) || null;
    const key = `${surname}::${houseNo.toUpperCase()}::${addressLine.toUpperCase()}`;
    if (!familyMap.has(key)) {
      const fullName = buildFullName(row.FRST_NAME_EN, row.MIDDLE_NAME_EN, row.LAST_NAME_EN, {
        maxLength: 120,
        fallback: 'Head',
      });
      const fullNameMr =
        buildFullName(row.FIRST_NAME_LOCAL, row.MIDDLE_NAME_LOCAL, row.LAST_NAME_LOCAL, {
          maxLength: 200,
          fallback: '',
        }) || null;
      familyMap.set(key, {
        familyCode: `FAM-10-${famSeq++}`,
        headName: fullName,
        headNameMr: fullNameMr,
        houseNo,
        addressLine,
        addressLineMr,
        wardNo: '10',
        pollingBooth: `Part ${partNo}`,
        constituency: constituencyEn,
        city: 'Pimpri-Chinchwad',
        state: 'Maharashtra',
        pincode: '411018',
      });
    }
  }

  const familiesList = Array.from(familyMap.values());
  console.log(`Inserting ${familiesList.length} families...`);
  const familyIdByCode = new Map();
  const FAM_BATCH = 1000;
  for (let i = 0; i < familiesList.length; i += FAM_BATCH) {
    const chunk = familiesList.slice(i, i + FAM_BATCH);
    const values = chunk.map((f) => [
      partyId,
      wardId,
      f.familyCode,
      f.headName,
      f.headNameMr,
      f.houseNo,
      f.addressLine,
      f.addressLineMr,
      f.wardNo,
      f.pollingBooth,
      f.constituency,
      f.city,
      f.state,
      f.pincode,
    ]);
    await pool.query(
      `INSERT INTO families (
         party_id, ward_id, family_code, head_name, head_name_mr, house_no,
         address_line, address_line_mr, ward_no, polling_booth, constituency, city, state, pincode
       ) VALUES ?`,
      [values]
    );
  }

  const [famRows] = await pool.query('SELECT id, family_code FROM families WHERE ward_id = ?', [wardId]);
  for (const fr of famRows) {
    familyIdByCode.set(fr.family_code, fr.id);
  }

  console.log(`Inserting ${rows.length} voters in batches...`);
  const VOTER_BATCH = 1000;
  let insertedVoters = 0;
  for (let i = 0; i < rows.length; i += VOTER_BATCH) {
    const chunk = rows.slice(i, i + VOTER_BATCH);
    const values = [];
    for (let j = 0; j < chunk.length; j += 1) {
      const row = chunk[j];
      const epic = String(row.EPIC_NO ?? '').trim().toUpperCase().slice(0, 20);
      if (!epic) continue;
      const surname = String(row.LAST_NAME_EN || '').trim().toUpperCase() || 'UNKNOWN';
      const partNo = String(row.PART_NO || '1').trim().slice(0, 20);
      const houseNo = String(row.HOUSE_NO || 'N/A').trim().slice(0, 50) || 'N/A';
      const addressLine = String(row.ADDRESS_EN || 'Prabhag 10, Pimpri-Chinchwad').trim().slice(0, 255) || 'Prabhag 10';
      const fam = familyMap.get(`${surname}::${houseNo.toUpperCase()}::${addressLine.toUpperCase()}`);
      const familyId = familyIdByCode.get(fam.familyCode);
      const fullName = buildFullName(row.FRST_NAME_EN, row.MIDDLE_NAME_EN, row.LAST_NAME_EN, {
        maxLength: 150,
        fallback: 'Unknown',
      });
      const fullNameMr =
        buildFullName(row.FIRST_NAME_LOCAL, row.MIDDLE_NAME_LOCAL, row.LAST_NAME_LOCAL, {
          maxLength: 200,
          fallback: '',
        }) || null;
      const relativeName = String(row.GUARDIAN_NAME_EN || 'N/A').trim().slice(0, 150) || 'N/A';
      const relativeNameMr = String(row.GUARDIAN_NAME_LOCAL || '').trim().slice(0, 200) || null;
      const age = clampAge(row.AGE);
      const dob = parseDob(row.DOB, age);
      const gender = mapGender(row.GENDER);
      const mobile = cleanPhone(row.WHATSAPP_NUMBER) || cleanPhone(row.ALTERNATE_NUMBER);
      const serialNo = Number.parseInt(row.SR_NO, 10) || (i + j + 1);
      const area = String(row.VILLAGE_LOCAL || '').trim().slice(0, 150) || null;

      const relationType = 'Other';

      values.push([
        partyId,
        wardId,
        area,
        familyId,
        epic,
        fullName,
        relationType,
        relativeName,
        relativeNameMr,
        'Member',
        gender,
        age,
        dob,
        mobile,
        partNo,
        serialNo,
        null,
        'pending',
        0,
        0,
      ]);
    }

    if (values.length > 0) {
      const [res] = await pool.query(
        `INSERT IGNORE INTO voters (
          party_id, ward_id, area, family_id, epic_number, full_name, full_name_mr,
          relation_type, relative_name, relative_name_mr, relationship_to_head,
          gender, age, date_of_birth, mobile, part_number, serial_number,
          color_code, status, is_visited, is_vip
        ) VALUES ?`,
        [values]
      );
      insertedVoters += res.affectedRows;
    }
    if ((i + VOTER_BATCH) % 10000 === 0 || i + VOTER_BATCH >= rows.length) {
      console.log(`Processed ${Math.min(i + VOTER_BATCH, rows.length)} / ${rows.length} rows (inserted: ${insertedVoters})`);
    }
  }

  console.log(`Done! Party=Shivsena (id=${partyId}), Ward=10 (id=${wardId}), Families=${familiesList.length}, Voters inserted=${insertedVoters}`);
} finally {
  await closeDbPool();
}
