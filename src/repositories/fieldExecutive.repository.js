import { pool } from '../config/db.js';
import { DEFAULT_STAFF_ROLE } from '../constants/staffRoles.js';
import { buildStatusColorCounts } from '../constants/voterStatus.js';
import { formatIndianDateTime } from '../utils/dateTime.js';
import { escapeLikePattern } from '../utils/partyScope.js';
import {
  buildPaginationMeta,
  normalizePartyCode,
  toPublicVoter,
} from './voter.repository.js';

export function toPublicFieldExecutive(row) {
  if (!row) return null;
  const executive = {
    id: row.id,
    partyId: row.party_id,
    partyCode: row.party_code ?? null,
    partyName: row.party_name ?? null,
    name: row.name,
    phone: row.phone,
    email: row.email,
    role: row.role || DEFAULT_STAFF_ROLE,
    isActive: Boolean(row.is_active),
    status: row.is_active ? 'active' : 'inactive',
    lastLoginAt: formatIndianDateTime(row.last_login_at),
    createdAt: formatIndianDateTime(row.created_at),
  };

  if (row.visited_voters_count !== undefined) {
    executive.visitedVotersCount = Number(row.visited_voters_count);
  }
  if (row.supportive_voters_count !== undefined) {
    executive.supportiveVotersCount = Number(row.supportive_voters_count);
  }

  return executive;
}

const BASE_SELECT = `
  SELECT fe.*, p.party_code, p.name AS party_name
  FROM field_executives fe
  INNER JOIN parties p ON p.id = fe.party_id
`;

export const fieldExecutiveRepository = {
  async findByEmail(email) {
    const [rows] = await pool.query(`${BASE_SELECT} WHERE fe.email = ? LIMIT 1`, [email]);
    return rows[0] ?? null;
  },

  async findByPhone(phone) {
    const [rows] = await pool.query(`${BASE_SELECT} WHERE fe.phone = ? LIMIT 1`, [phone]);
    return rows[0] ?? null;
  },

  async findById(id) {
    const [rows] = await pool.query(`${BASE_SELECT} WHERE fe.id = ? LIMIT 1`, [id]);
    return rows[0] ?? null;
  },

  async listByPartyPaginated({ partyCode, search, isActive, role, page = 1, limit = 10 } = {}) {
    const conditions = [];
    const params = [];

    const normalizedParty = normalizePartyCode(partyCode);
    if (normalizedParty) {
      conditions.push('p.party_code = ?');
      params.push(normalizedParty);
    }
    if (isActive !== undefined) {
      conditions.push('fe.is_active = ?');
      params.push(isActive ? 1 : 0);
    }
    if (role) {
      conditions.push('fe.role = ?');
      params.push(role);
    }
    if (search) {
      const term = `%${escapeLikePattern(search)}%`;
      conditions.push(
        '(fe.name LIKE ? OR fe.email LIKE ? OR fe.phone LIKE ? OR fe.role LIKE ? OR p.party_code LIKE ?)'
      );
      params.push(term, term, term, term, term);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const offset = (page - 1) * limit;

    const [countRows] = await pool.query(
      `SELECT COUNT(*) AS total
       FROM field_executives fe
       INNER JOIN parties p ON p.id = fe.party_id
       ${whereClause}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);

    const [rows] = await pool.query(
      `SELECT
         fe.*,
         p.party_code,
         p.name AS party_name,
         COUNT(DISTINCT CASE WHEN v.is_visited = 1 THEN v.id END) AS visited_voters_count,
         COUNT(DISTINCT CASE WHEN v.is_visited = 1 AND v.color_code = 'green' THEN v.id END) AS supportive_voters_count
       FROM field_executives fe
       INNER JOIN parties p ON p.id = fe.party_id
       LEFT JOIN voters v ON v.visited_by_executive_id = fe.id
       ${whereClause}
       GROUP BY fe.id
       ORDER BY visited_voters_count DESC, fe.id ASC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    return {
      data: rows.map(toPublicFieldExecutive),
      pagination: buildPaginationMeta(page, limit, total),
    };
  },

  async findDetailsWithVisits(id) {
    const execRow = await this.findById(id);
    if (!execRow) return null;

    const [[partyTotalRows], [colorRows], [voterRows]] = await Promise.all([
      pool.query('SELECT COUNT(*) AS total FROM voters WHERE party_id = ?', [execRow.party_id]),
      pool.query(
        `SELECT
           COALESCE(v.color_code, 'pending') AS color_key,
           COUNT(v.id) AS count
         FROM voters v
         WHERE v.visited_by_executive_id = ? AND v.is_visited = 1
         GROUP BY COALESCE(v.color_code, 'pending')`,
        [id]
      ),
      pool.query(
        `SELECT v.*, p.party_code, f.family_code, f.head_name, f.head_name_mr, f.house_no, f.address_line,
                f.address_line_mr, f.ward_no, f.polling_booth, f.constituency, f.city, f.state, f.pincode
         FROM voters v
         INNER JOIN families f ON f.id = v.family_id
         LEFT JOIN parties p ON p.id = v.party_id
         WHERE v.visited_by_executive_id = ? AND v.is_visited = 1
         ORDER BY v.visited_at DESC, v.id DESC`,
        [id]
      ),
    ]);

    const partyTotalVoters = Number(partyTotalRows[0]?.total ?? 0);
    let totalVisited = 0;
    const rawMap = new Map();
    for (const row of colorRows) {
      const count = Number(row.count ?? 0);
      totalVisited += count;
      rawMap.set(row.color_key, count);
    }

    const { counts, statusColors } = buildStatusColorCounts(rawMap, totalVisited);

    return {
      ...toPublicFieldExecutive(execRow),
      visitedVotersCount: totalVisited,
      supportiveVotersCount: counts.green,
      visitStats: {
        totalVisited,
        partyTotalVoters,
        visitPercentage:
          partyTotalVoters > 0 ? Number(((totalVisited / partyTotalVoters) * 100).toFixed(2)) : 0,
        counts,
        statusColors,
      },
      visitedVoters: voterRows.map(toPublicVoter),
    };
  },

  async create({ partyId, name, phone, email, passwordHash, role = DEFAULT_STAFF_ROLE }) {
    const [result] = await pool.query(
      `INSERT INTO field_executives (party_id, name, phone, email, password_hash, role)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [partyId, name, phone, email, passwordHash, role]
    );
    const created = await this.findById(result.insertId);
    return toPublicFieldExecutive(created);
  },

  async updateRole(id, role) {
    await pool.query('UPDATE field_executives SET role = ? WHERE id = ?', [role, id]);
    const updated = await this.findById(id);
    return toPublicFieldExecutive(updated);
  },

  async updateLastLogin(id) {
    await pool.query('UPDATE field_executives SET last_login_at = NOW() WHERE id = ?', [id]);
  },

  async revokeTokens(id) {
    await pool.query('UPDATE field_executives SET token_version = token_version + 1 WHERE id = ?', [id]);
  },
};
