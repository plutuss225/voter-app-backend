import { pool } from '../config/db.js';
import { formatIndianDateTime } from '../utils/dateTime.js';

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
    lastLoginAt: formatIndianDateTime(row.last_login_at),
    createdAt: formatIndianDateTime(row.created_at),
  };
}

const ADMIN_SELECT = `
  SELECT a.id, a.party_id, p.party_code, p.name AS party_name,
         a.name, a.email, a.password_hash, a.role, a.is_active, a.token_version,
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

  /**
   * Atomically creates the initial bootstrap admin only if the admins table is still empty.
   * Uses a MySQL advisory lock to prevent concurrent TOCTOU registration races.
   */
  async createBootstrapAdmin({ partyId = null, name, email, passwordHash, role = 'admin' }) {
    const connection = await pool.getConnection();
    let lockAcquired = false;
    try {
      const [lockRows] = await connection.query("SELECT GET_LOCK('voter_app_admin_bootstrap', 10) AS acquired");
      lockAcquired = Number(lockRows[0]?.acquired ?? 0) === 1;
      if (!lockAcquired) {
        throw new Error('Could not acquire bootstrap registration lock');
      }

      const [countRows] = await connection.query('SELECT COUNT(*) AS total FROM admins');
      if (Number(countRows[0]?.total ?? 0) > 0) {
        return { conflict: true };
      }

      const [result] = await connection.query(
        'INSERT INTO admins (party_id, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)',
        [partyId, name, email, passwordHash, role]
      );
      const [rows] = await connection.query(`${ADMIN_SELECT} WHERE a.id = ? LIMIT 1`, [result.insertId]);
      return { admin: toPublicAdmin(rows[0]) };
    } finally {
      if (lockAcquired) {
        await connection.query("SELECT RELEASE_LOCK('voter_app_admin_bootstrap')").catch(() => {});
      }
      connection.release();
    }
  },

  async updateLastLogin(id) {
    await pool.query('UPDATE admins SET last_login_at = NOW() WHERE id = ?', [id]);
  },

  async updatePasswordHash(id, passwordHash) {
    await pool.query(
      'UPDATE admins SET password_hash = ?, token_version = token_version + 1 WHERE id = ?',
      [passwordHash, id]
    );
  },

  async revokeTokens(id) {
    await pool.query('UPDATE admins SET token_version = token_version + 1 WHERE id = ?', [id]);
  },

  async updateProfile(id, { name, email }) {
    const updates = [];
    const params = [];
    if (name !== undefined) {
      updates.push('name = ?');
      params.push(name);
    }
    if (email !== undefined) {
      updates.push('email = ?');
      params.push(email);
    }
    if (updates.length === 0) {
      return toPublicAdmin(await this.findById(id));
    }
    params.push(id);
    await pool.query(`UPDATE admins SET ${updates.join(', ')} WHERE id = ?`, params);
    return toPublicAdmin(await this.findById(id));
  },
};
