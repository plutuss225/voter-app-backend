import { pool } from '../config/db.js';
import { formatIndianDateTime } from '../utils/dateTime.js';
import {
  buildPaginationMeta,
  normalizePartyCode,
  normalizeWardNo,
} from './voter.repository.js';

export function toPublicBooth(row) {
  if (!row) return null;
  return {
    id: row.id,
    partyId: row.party_id,
    partyCode: row.party_code ?? null,
    partyName: row.party_name ?? null,
    wardId: row.ward_id,
    wardNo: row.ward_no ?? null,
    wardName: row.ward_name ?? null,
    wardNameMr: row.ward_name_mr ?? null,
    boothCode: row.booth_code,
    boothNumber: row.booth_number,
    name: row.name,
    address: row.address ?? null,
    city: row.city,
    state: row.state,
    pincode: row.pincode,
    isActive: Boolean(row.is_active),
    familyCount: Number(row.family_count ?? 0),
    voterCount: Number(row.voter_count ?? 0),
    createdAt: formatIndianDateTime(row.created_at),
    updatedAt: formatIndianDateTime(row.updated_at),
  };
}

export const boothRepository = {
  buildBoothQueryParts({ partyCode, wardNo, wardId, search, isActive } = {}) {
    const conditions = [];
    const params = [];

    const normalizedParty = normalizePartyCode(partyCode);
    if (normalizedParty) {
      conditions.push('p.party_code = ?');
      params.push(normalizedParty);
    }
    const normalizedWard = normalizeWardNo(wardNo);
    if (normalizedWard) {
      conditions.push('w.ward_no = ?');
      params.push(normalizedWard);
    }
    if (wardId !== undefined) {
      conditions.push('b.ward_id = ?');
      params.push(wardId);
    }
    if (isActive !== undefined) {
      conditions.push('b.is_active = ?');
      params.push(isActive ? 1 : 0);
    }
    if (search) {
      const term = `%${search}%`;
      conditions.push(
        "(b.booth_code LIKE ? OR b.booth_number LIKE ? OR b.name LIKE ? OR COALESCE(b.address, '') LIKE ? OR w.ward_no LIKE ? OR w.ward_name LIKE ? OR COALESCE(w.ward_name_mr, '') LIKE ? OR b.city LIKE ? OR b.state LIKE ? OR p.party_code LIKE ?)"
      );
      params.push(term, term, term, term, term, term, term, term, term, term);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const baseSql = `
      FROM booths b
      INNER JOIN parties p ON p.id = b.party_id
      INNER JOIN wards w ON w.id = b.ward_id
      LEFT JOIN families f ON f.booth_id = b.id
      LEFT JOIN voters v ON v.family_id = f.id
      ${whereClause}
    `;

    return { baseSql, baseParams: params };
  },

  async listBoothsPaginated({ page = 1, limit = 10, ...filters } = {}) {
    const { baseSql, baseParams } = this.buildBoothQueryParts(filters);
    const offset = (page - 1) * limit;

    const [countRows] = await pool.query(
      `SELECT COUNT(*) AS total
       FROM (
         SELECT b.id
         ${baseSql}
         GROUP BY b.id
       ) AS matched_booths`,
      baseParams
    );
    const total = Number(countRows[0]?.total ?? 0);

    const [rows] = await pool.query(
      `SELECT
         b.*,
         p.party_code,
         p.name AS party_name,
         w.ward_no,
         w.ward_name,
         w.ward_name_mr,
         COUNT(DISTINCT f.id) AS family_count,
         COUNT(DISTINCT v.id) AS voter_count
       ${baseSql}
       GROUP BY b.id
       ORDER BY p.id ASC, CAST(w.ward_no AS UNSIGNED) ASC, CAST(b.booth_number AS UNSIGNED) ASC, b.id ASC
       LIMIT ? OFFSET ?`,
      [...baseParams, limit, offset]
    );

    return {
      data: rows.map(toPublicBooth),
      pagination: buildPaginationMeta(page, limit, total),
    };
  },

  async findById(id) {
    const [rows] = await pool.query(
      `SELECT
         b.*,
         p.party_code,
         p.name AS party_name,
         w.ward_no,
         w.ward_name,
         w.ward_name_mr,
         COUNT(DISTINCT f.id) AS family_count,
         COUNT(DISTINCT v.id) AS voter_count
       FROM booths b
       INNER JOIN parties p ON p.id = b.party_id
       INNER JOIN wards w ON w.id = b.ward_id
       LEFT JOIN families f ON f.booth_id = b.id
       LEFT JOIN voters v ON v.family_id = f.id
       WHERE b.id = ?
       GROUP BY b.id
       LIMIT 1`,
      [id]
    );
    return toPublicBooth(rows[0] ?? null);
  },

  async findWardTarget({ partyCode, wardId, wardNo }) {
    const conditions = [];
    const params = [];

    const normalizedParty = normalizePartyCode(partyCode);
    if (normalizedParty) {
      conditions.push('p.party_code = ?');
      params.push(normalizedParty);
    }
    if (wardId !== undefined && wardId !== null) {
      conditions.push('w.id = ?');
      params.push(wardId);
    } else {
      const normalizedWard = normalizeWardNo(wardNo);
      if (!normalizedWard) return null;
      conditions.push('w.ward_no = ?');
      params.push(normalizedWard);
    }

    const [rows] = await pool.query(
      `SELECT w.*, p.party_code
       FROM wards w
       INNER JOIN parties p ON p.id = w.party_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY w.id ASC
       LIMIT 1`,
      params
    );
    return rows[0] ?? null;
  },

  async create({
    partyId,
    wardId,
    boothCode,
    boothNumber,
    name,
    address = null,
    city,
    state,
    pincode,
    isActive = true,
  }) {
    try {
      const [result] = await pool.query(
        `INSERT INTO booths (
          party_id, ward_id, booth_code, booth_number, name, address, city, state, pincode, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          partyId,
          wardId,
          boothCode.trim().toUpperCase(),
          String(boothNumber).trim(),
          name.trim(),
          address ? address.trim() : null,
          city.trim(),
          state.trim(),
          String(pincode).trim(),
          isActive ? 1 : 0,
        ]
      );
      const created = await this.findById(result.insertId);
      return { booth: created, statusCode: 201 };
    } catch (err) {
      if (err?.code === 'ER_DUP_ENTRY') {
        return { error: `Booth with code ${boothCode.trim().toUpperCase()} already exists in this party`, statusCode: 409 };
      }
      throw err;
    }
  },

  async update(id, fields) {
    const columnMap = {
      wardId: 'ward_id',
      boothCode: 'booth_code',
      boothNumber: 'booth_number',
      name: 'name',
      address: 'address',
      city: 'city',
      state: 'state',
      pincode: 'pincode',
      isActive: 'is_active',
    };

    const setClauses = [];
    const params = [];

    for (const [key, column] of Object.entries(columnMap)) {
      if (fields[key] === undefined) continue;
      setClauses.push(`${column} = ?`);
      if (key === 'boothCode') {
        params.push(String(fields[key]).trim().toUpperCase());
      } else if (key === 'isActive') {
        params.push(fields[key] ? 1 : 0);
      } else if (fields[key] === null) {
        params.push(null);
      } else {
        params.push(String(fields[key]).trim());
      }
    }

    if (setClauses.length === 0) {
      return { error: 'No valid fields provided to update', statusCode: 400 };
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();

      await connection.query(`UPDATE booths SET ${setClauses.join(', ')} WHERE id = ?`, [
        ...params,
        id,
      ]);

      if (fields.name !== undefined) {
        await connection.query('UPDATE families SET polling_booth = ? WHERE booth_id = ?', [
          fields.name.trim(),
          id,
        ]);
      }

      await connection.commit();
      const updated = await this.findById(id);
      return { booth: updated, statusCode: 200 };
    } catch (err) {
      await connection.rollback();
      if (err?.code === 'ER_DUP_ENTRY') {
        return { error: 'A booth with this boothCode already exists in this party', statusCode: 409 };
      }
      throw err;
    } finally {
      connection.release();
    }
  },

  async remove(id) {
    const [result] = await pool.query('DELETE FROM booths WHERE id = ?', [id]);
    return result.affectedRows > 0;
  },
};
