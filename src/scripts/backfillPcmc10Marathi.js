import { pool, closeDbPool } from '../config/db.js';
import { initDatabaseSchema } from '../config/schema.js';
import { buildFullName, streamXlsxRows } from '../utils/pcmcXlsx.js';

async function flushVoterBatch(connection, batch) {
  if (batch.length === 0) return 0;

  const fullNameCases = [];
  const fullNameParams = [];
  const relNameCases = [];
  const relNameParams = [];
  const epics = [];

  for (const item of batch) {
    fullNameCases.push('WHEN ? THEN ?');
    fullNameParams.push(item.epic, item.fullNameMr);
    relNameCases.push('WHEN ? THEN ?');
    relNameParams.push(item.epic, item.relativeNameMr);
    epics.push(item.epic);
  }

  const epicPlaceholders = epics.map(() => '?').join(', ');
  const [result] = await connection.query(
    `UPDATE voters
     SET full_name_mr = COALESCE(CASE epic_number ${fullNameCases.join(' ')} END, full_name_mr),
         relative_name_mr = COALESCE(CASE epic_number ${relNameCases.join(' ')} END, relative_name_mr)
     WHERE epic_number IN (${epicPlaceholders})`,
    [...fullNameParams, ...relNameParams, ...epics]
  );
  return result.affectedRows ?? batch.length;
}

async function flushFamilyBatch(connection, batch) {
  if (batch.length === 0) return 0;

  const headCases = [];
  const headParams = [];
  const addrCases = [];
  const addrParams = [];
  const familyIds = [];

  for (const item of batch) {
    headCases.push('WHEN ? THEN ?');
    headParams.push(item.familyId, item.headNameMr);
    addrCases.push('WHEN ? THEN ?');
    addrParams.push(item.familyId, item.addressLineMr);
    familyIds.push(item.familyId);
  }

  const idPlaceholders = familyIds.map(() => '?').join(', ');
  const [result] = await connection.query(
    `UPDATE families
     SET head_name_mr = COALESCE(CASE id ${headCases.join(' ')} END, head_name_mr),
         address_line_mr = COALESCE(CASE id ${addrCases.join(' ')} END, address_line_mr)
     WHERE id IN (${idPlaceholders})`,
    [...headParams, ...addrParams, ...familyIds]
  );
  return result.affectedRows ?? batch.length;
}

try {
  const startedAt = Date.now();
  console.log('Ensuring database schema includes Marathi columns...');
  await initDatabaseSchema();

  console.log('Streaming Marathi fields from PCMC10.xlsx...');
  const voterByEpic = new Map();
  const addressMrByAddressEn = new Map();
  let wardNameMr = null;
  let constituencyMr = null;
  let scannedRows = 0;

  for await (const row of streamXlsxRows('PCMC10.xlsx')) {
    scannedRows += 1;
    if (!wardNameMr && row.WARD_NAME_LOCAL) {
      wardNameMr = String(row.WARD_NAME_LOCAL).trim().slice(0, 200) || null;
    }
    if (!constituencyMr && row.ASSEMBLY_NAME_LOCAL) {
      constituencyMr = String(row.ASSEMBLY_NAME_LOCAL).trim().slice(0, 200) || null;
    }

    const addressEn = String(row.ADDRESS_EN || '').trim();
    const addressMr = String(row.ADDRESS_LOCAL || '').trim().slice(0, 300);
    if (addressEn && addressMr && !addressMrByAddressEn.has(addressEn.toUpperCase())) {
      addressMrByAddressEn.set(addressEn.toUpperCase(), addressMr);
    }

    const epic = String(row.EPIC_NO ?? '').trim().toUpperCase().slice(0, 20);
    if (!epic) continue;

    const fullNameMr =
      buildFullName(row.FIRST_NAME_LOCAL, row.MIDDLE_NAME_LOCAL, row.LAST_NAME_LOCAL, {
        maxLength: 200,
        fallback: '',
      }) || null;
    const relativeNameMr = String(row.GUARDIAN_NAME_LOCAL || '').trim().slice(0, 200) || null;

    if (fullNameMr || relativeNameMr) {
      voterByEpic.set(epic, {
        epic,
        fullNameMr,
        relativeNameMr,
      });
    }
  }

  console.log(
    `Parsed ${scannedRows} rows (${voterByEpic.size} EPIC records with Marathi names) in ${Date.now() - startedAt}ms`
  );

  if (wardNameMr || constituencyMr) {
    await pool.query(
      `UPDATE wards
       SET ward_name_mr = COALESCE(?, ward_name_mr),
           constituency_mr = COALESCE(?, constituency_mr)
       WHERE ward_no = '10'`,
      [wardNameMr, constituencyMr]
    );
  }

  const conn = await pool.getConnection();
  let voterUpdatesApplied = 0;
  try {
    const voterEntries = Array.from(voterByEpic.values());
    const BATCH_SIZE = 500;
    for (let i = 0; i < voterEntries.length; i += BATCH_SIZE) {
      const chunk = voterEntries.slice(i, i + BATCH_SIZE);
      await flushVoterBatch(conn, chunk);
      voterUpdatesApplied += chunk.length;
      if (voterUpdatesApplied % 10000 === 0 || i + BATCH_SIZE >= voterEntries.length) {
        console.log(`Updated Marathi voter names: ${voterUpdatesApplied} / ${voterEntries.length}`);
      }
    }

    // Backfill families.head_name_mr (matching head voter's full_name_mr) and address_line_mr
    console.log('Loading families to backfill Marathi head names and addresses...');
    const [familyRows] = await pool.query(
      `SELECT f.id, f.head_name, f.address_line,
              (
                SELECT v.full_name_mr
                FROM voters v
                WHERE v.family_id = f.id AND v.full_name_mr IS NOT NULL AND v.full_name_mr <> ''
                ORDER BY (LOWER(TRIM(v.full_name)) = LOWER(TRIM(f.head_name))) DESC, v.id ASC
                LIMIT 1
              ) AS matched_head_mr
       FROM families f`
    );

    const familyUpdates = [];
    for (const fam of familyRows) {
      const headNameMr = fam.matched_head_mr ? String(fam.matched_head_mr).trim().slice(0, 200) : null;
      const addrKey = String(fam.address_line || '').trim().toUpperCase();
      const addressLineMr = addressMrByAddressEn.get(addrKey) ?? null;
      if (headNameMr || addressLineMr) {
        familyUpdates.push({
          familyId: fam.id,
          headNameMr,
          addressLineMr,
        });
      }
    }

    let familyUpdatesApplied = 0;
    for (let i = 0; i < familyUpdates.length; i += BATCH_SIZE) {
      const chunk = familyUpdates.slice(i, i + BATCH_SIZE);
      await flushFamilyBatch(conn, chunk);
      familyUpdatesApplied += chunk.length;
      if (familyUpdatesApplied % 10000 === 0 || i + BATCH_SIZE >= familyUpdates.length) {
        console.log(`Updated Marathi family fields: ${familyUpdatesApplied} / ${familyUpdates.length}`);
      }
    }
  } finally {
    conn.release();
  }

  console.log(`Marathi backfill complete in ${Date.now() - startedAt}ms.`);
} finally {
  await closeDbPool();
}
