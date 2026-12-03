import { pool } from '../config/db.js';

export function toPublicAdmin(row) {
  if (!row) return null;
  return {
    id: row.id,
    partyId: row.party_id ?? null,
    partyCode: row.party_code ?? null,
    partyName: row.party_name ?? null,
    name: row.name,
    email: row.email,
    role: row.role,
    isActive: Boolean(row.is_active),
    lastLoginAt: row.last_login_at ?? null,
    createdAt: row.created_at ?? null,
  };
}

const ADMIN_SELECT = `
  SELECT a.id, a.party_id, p.party_code, p.name AS party_name,
         a.name, a.email, a.password_hash, a.role, a.is_active,
         a.last_login_at, a.created_at
  FROM admins a
  LEFT JOIN parties p ON p.id = a.party_id
`;

export const adminRepository = {
  async countAdmins() {
    const [rows] = await pool.query('SELECT COUNT(*) AS total FROM admins');
    return Number(rows[0]?.total ?? 0);
  },

  async findByEmail(email) {
    const [rows] = await pool.query(`${ADMIN_SELECT} WHERE a.email = ? LIMIT 1`, [email]);
    return rows[0] ?? null;
  },

  async findById(id) {
    const [rows] = await pool.query(`${ADMIN_SELECT} WHERE a.id = ? LIMIT 1`, [id]);
    return rows[0] ?? null;
  },

  async create({ partyId = null, name, email, passwordHash, role = 'admin' }) {
    const [result] = await pool.query(
      'INSERT INTO admins (party_id, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)',
      [partyId, name, email, passwordHash, role]
    );
    const created = await this.findById(result.insertId);
    return toPublicAdmin(created);
  },

  async updateLastLogin(id) {
    await pool.query('UPDATE admins SET last_login_at = NOW() WHERE id = ?', [id]);
  },

  async updatePasswordHash(id, passwordHash) {
    await pool.query('UPDATE admins SET password_hash = ? WHERE id = ?', [passwordHash, id]);
  },
};
