import { pool, closeDbPool } from '../config/db.js';

try {
  console.log('Fetching voters and addresses from database...');
  const [rows] = await pool.query(`
    SELECT v.id, v.party_id, v.ward_id, v.full_name,
           f.house_no, f.address_line, f.ward_no, f.polling_booth,
           f.constituency, f.city, f.state, f.pincode
    FROM voters v
    INNER JOIN families f ON f.id = v.family_id
    ORDER BY v.id ASC
  `);
  console.log(`Loaded ${rows.length} voters.`);

  const familyMap = new Map();
  let seq = 1;
  for (const r of rows) {
    const parts = String(r.full_name || '').trim().split(/\s+/);
    const surname = (parts[parts.length - 1] || 'UNKNOWN').toUpperCase();
    const houseNo = String(r.house_no || 'N/A').trim();
    const addressLine = String(r.address_line || 'N/A').trim();
    const key = `${surname}::${houseNo.toUpperCase()}::${addressLine.toUpperCase()}`;

    if (!familyMap.has(key)) {
      familyMap.set(key, {
        partyId: r.party_id,
        wardId: r.ward_id,
        familyCode: `FAM-${r.ward_no || '10'}-${seq++}`,
        headName: String(r.full_name || 'Head').slice(0, 120),
        houseNo,
        addressLine,
        wardNo: r.ward_no,
        pollingBooth: r.polling_booth,
        constituency: r.constituency,
        city: r.city,
        state: r.state,
        pincode: r.pincode,
        voterIds: [],
      });
    }
    familyMap.get(key).voterIds.push(r.id);
  }

  const newFamilies = Array.from(familyMap.values());
  console.log(`Regrouping into ${newFamilies.length} families (same surname + same address)...`);

  const conn = await pool.getConnection();
  try {
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    await conn.query('TRUNCATE TABLE families');
    await conn.query('SET FOREIGN_KEY_CHECKS = 1');
  } finally {
    conn.release();
  }

  const BATCH = 1000;
  for (let i = 0; i < newFamilies.length; i += BATCH) {
    const chunk = newFamilies.slice(i, i + BATCH);
    const values = chunk.map((f) => [
      f.partyId, f.wardId, f.familyCode, f.headName, f.houseNo,
      f.addressLine, f.wardNo, f.pollingBooth, f.constituency,
      f.city, f.state, f.pincode,
    ]);
    await pool.query(
      `INSERT INTO families (party_id, ward_id, family_code, head_name, house_no, address_line, ward_no, polling_booth, constituency, city, state, pincode)
       VALUES ?`,
      [values]
    );
  }

  const [famRows] = await pool.query('SELECT id, family_code FROM families');
  const idByCode = new Map(famRows.map((f) => [f.family_code, f.id]));

  // Batch update voters.family_id using CASE
  const voterUpdates = [];
  for (const fam of newFamilies) {
    const newId = idByCode.get(fam.familyCode);
    for (const vid of fam.voterIds) {
      voterUpdates.push([vid, newId]);
    }
  }

  for (let i = 0; i < voterUpdates.length; i += BATCH) {
    const chunk = voterUpdates.slice(i, i + BATCH);
    const caseSql = chunk.map(() => 'WHEN ? THEN ?').join(' ');
    const ids = chunk.map(([vid]) => vid);
    const params = [...chunk.flat(), ...ids];
    await pool.query(
      `UPDATE voters SET family_id = CASE id ${caseSql} END WHERE id IN (${ids.map(() => '?').join(', ')})`,
      params
    );
  }

  console.log(`Done! Regrouped ${rows.length} voters into ${newFamilies.length} families.`);
} finally {
  await closeDbPool();
}
