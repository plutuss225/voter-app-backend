import { pool } from '../config/db.js';
import { formatIndianDateTime } from '../utils/dateTime.js';
import { escapeLikePattern } from '../utils/partyScope.js';
import {
  buildPaginationMeta,
  normalizePartyCode,
  recordVoterEventVisitOnConnection,
} from './voter.repository.js';

export function toPublicEvent(row) {
  if (!row) return null;
  const hasImage = Boolean(row.has_image ?? row.image_data);
  const event = {
    id: row.id,
    partyId: row.party_id ?? null,
    partyCode: row.party_code ?? null,
    createdByAdminId: row.created_by_admin_id ?? null,
    eventName: row.event_name,
    place: row.place,
    location: row.location,
    eventDate: row.event_date ? formatIndianDateTime(row.event_date) : null,
    description: row.description ?? null,
    hasImage,
    imageMimeType: row.image_mime_type ?? null,
    imageUrl: hasImage ? `/api/admin/events/${row.id}/image` : null,
    createdAt: formatIndianDateTime(row.created_at),
    updatedAt: formatIndianDateTime(row.updated_at),
  };
  if (row.is_visited !== undefined) {
    event.isVisited = Boolean(row.is_visited);
    event.visitedAt = formatIndianDateTime(row.visited_at);
  }
  return event;
}

const BASE_SELECT = `
  SELECT e.id, e.party_id, e.created_by_admin_id, e.event_name, e.place, e.location,
         e.event_date, e.description, e.image_mime_type,
         (e.image_data IS NOT NULL) AS has_image,
         e.created_at, e.updated_at, p.party_code
  FROM events e
  LEFT JOIN parties p ON p.id = e.party_id
`;

export const eventRepository = {
  async findById(id) {
    const [rows] = await pool.query(`${BASE_SELECT} WHERE e.id = ? LIMIT 1`, [id]);
    return toPublicEvent(rows[0] ?? null);
  },

  async listEventNames({ partyCode, search } = {}) {
    const conditions = [];
    const params = [];

    const normalizedParty = normalizePartyCode(partyCode);
    if (normalizedParty) {
      conditions.push('p.party_code = ?');
      params.push(normalizedParty);
    }
    if (search) {
      const term = `%${escapeLikePattern(search)}%`;
      conditions.push('e.event_name LIKE ?');
      params.push(term);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const [rows] = await pool.query(
      `SELECT e.id, e.event_name
       FROM events e
       LEFT JOIN parties p ON p.id = e.party_id
       ${whereClause}
       ORDER BY COALESCE(e.event_date, e.created_at) DESC, e.id DESC`,
      params
    );

    return rows.map((r) => ({
      id: r.id,
      eventName: r.event_name,
    }));
  },

  async listVisitedEventsByVoterId(voterId, visitedEventIds = []) {
    const extraIds = Array.isArray(visitedEventIds)
      ? visitedEventIds.map(Number).filter((n) => Number.isInteger(n) && n > 0)
      : [];

    const whereClause =
      extraIds.length > 0
        ? `WHERE ev.voter_id = ? OR e.id IN (${extraIds.map(() => '?').join(', ')})`
        : 'WHERE ev.voter_id = ?';
    const params = extraIds.length > 0 ? [voterId, voterId, ...extraIds] : [voterId, voterId];

    const [rows] = await pool.query(
      `SELECT e.id, e.party_id, p.party_code, e.event_name, e.place, e.location,
              e.event_date, e.description, ev.visited_at
       FROM events e
       LEFT JOIN parties p ON p.id = e.party_id
       LEFT JOIN event_visits ev ON ev.event_id = e.id AND ev.voter_id = ?
       ${whereClause}
       ORDER BY COALESCE(ev.visited_at, e.event_date, e.created_at) DESC, e.id DESC`,
      params
    );

    return rows.map((r) => ({
      id: r.id,
      partyId: r.party_id ?? null,
      partyCode: r.party_code ?? null,
      eventName: r.event_name,
      place: r.place,
      location: r.location,
      eventDate: r.event_date ? formatIndianDateTime(r.event_date) : null,
      description: r.description ?? null,
      visitedAt: r.visited_at ? formatIndianDateTime(r.visited_at) : null,
    }));
  },

  async findImageById(id) {
    const [rows] = await pool.query(
      `SELECT e.id, e.image_data, e.image_mime_type, p.party_code
       FROM events e
       LEFT JOIN parties p ON p.id = e.party_id
       WHERE e.id = ? LIMIT 1`,
      [id]
    );
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.id,
      partyCode: row.party_code ?? null,
      imageData: row.image_data ?? null,
      imageMimeType: row.image_mime_type ?? null,
    };
  },

  async listPaginated({ partyCode, search, voterId = null, page = 1, limit = 10 } = {}) {
    const conditions = [];
    const params = [];

    const normalizedParty = normalizePartyCode(partyCode);
    if (normalizedParty) {
      conditions.push('p.party_code = ?');
      params.push(normalizedParty);
    }
    if (search) {
      const term = `%${escapeLikePattern(search)}%`;
      conditions.push('(e.event_name LIKE ? OR e.place LIKE ? OR e.location LIKE ?)');
      params.push(term, term, term);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const offset = (page - 1) * limit;

    const [countRows] = await pool.query(
      `SELECT COUNT(*) AS total
       FROM events e
       LEFT JOIN parties p ON p.id = e.party_id
       ${whereClause}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);

    const visitJoin = voterId
      ? 'LEFT JOIN event_visits ev ON ev.event_id = e.id AND ev.voter_id = ?'
      : '';
    const visitCols = voterId
      ? ', (ev.id IS NOT NULL) AS is_visited, ev.visited_at'
      : '';
    const queryParams = voterId ? [voterId, ...params, limit, offset] : [...params, limit, offset];

    const [rows] = await pool.query(
      `SELECT e.id, e.party_id, e.created_by_admin_id, e.event_name, e.place, e.location,
              e.event_date, e.description, e.image_mime_type,
              (e.image_data IS NOT NULL) AS has_image,
              e.created_at, e.updated_at, p.party_code${visitCols}
       FROM events e
       LEFT JOIN parties p ON p.id = e.party_id
       ${visitJoin}
       ${whereClause}
       ORDER BY COALESCE(e.event_date, e.created_at) DESC, e.id DESC
       LIMIT ? OFFSET ?`,
      queryParams
    );

    return {
      data: rows.map(toPublicEvent),
      pagination: buildPaginationMeta(page, limit, total),
    };
  },

  async markEventVisited(eventId, voterId) {
    const connection = await pool.getConnection();
    let recorded;
    try {
      await connection.beginTransaction();
      recorded = await recordVoterEventVisitOnConnection(connection, { voterId, eventId });
      await connection.commit();
    } catch (err) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }

    const [rows] = await pool.query(
      'SELECT event_id, voter_id, visited_at FROM event_visits WHERE event_id = ? AND voter_id = ? LIMIT 1',
      [eventId, voterId]
    );
    const row = rows[0];
    return {
      eventId: Number(row?.event_id ?? eventId),
      voterId: Number(row?.voter_id ?? voterId),
      isVisited: true,
      visitedAt: formatIndianDateTime(row?.visited_at ?? new Date()),
      event_visit_count: recorded?.event_visit_count ?? 1,
      visited_event_ids: recorded?.visited_event_ids ?? [Number(eventId)],
    };
  },

  async create({
    partyId = null,
    createdByAdminId = null,
    eventName,
    place,
    location,
    eventDate = null,
    description = null,
    imageData = null,
    imageMimeType = null,
  }) {
    const [result] = await pool.query(
      `INSERT INTO events (party_id, created_by_admin_id, event_name, place, location, event_date, description, image_data, image_mime_type)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [partyId, createdByAdminId, eventName, place, location, eventDate, description, imageData, imageMimeType]
    );
    return this.findById(result.insertId);
  },

  async update(id, fields) {
    const columnMap = {
      eventName: 'event_name',
      place: 'place',
      location: 'location',
      eventDate: 'event_date',
      description: 'description',
      imageData: 'image_data',
      imageMimeType: 'image_mime_type',
    };
    const setClauses = [];
    const params = [];
    for (const [key, column] of Object.entries(columnMap)) {
      if (fields[key] === undefined) continue;
      setClauses.push(`${column} = ?`);
      params.push(fields[key]);
    }
    if (setClauses.length === 0) return this.findById(id);
    params.push(id);
    await pool.query(`UPDATE events SET ${setClauses.join(', ')} WHERE id = ?`, params);
    return this.findById(id);
  },

  async remove(id) {
    const [result] = await pool.query('DELETE FROM events WHERE id = ?', [id]);
    return result.affectedRows > 0;
  },

  async findDetailsWithVisitorsPaginated(id, { page = 1, limit = 10 } = {}) {
    const event = await this.findById(id);
    if (!event) return null;

    const offset = (page - 1) * limit;
    const [countRows] = await pool.query(
      'SELECT COUNT(*) AS total FROM event_visits WHERE event_id = ?',
      [id]
    );
    const total = Number(countRows[0]?.total ?? 0);

    const [rows] = await pool.query(
      `SELECT ev.visited_at, v.id AS voter_id, v.epic_number, v.full_name, v.full_name_mr, v.mobile,
              v.gender, v.age, f.ward_no, f.family_code, f.head_name, f.head_name_mr
       FROM event_visits ev
       INNER JOIN voters v ON v.id = ev.voter_id
       LEFT JOIN families f ON f.id = v.family_id
       WHERE ev.event_id = ?
       ORDER BY ev.visited_at DESC, ev.id DESC
       LIMIT ? OFFSET ?`,
      [id, limit, offset]
    );

    const visitors = rows.map((r) => ({
      voterId: r.voter_id,
      epicNumber: r.epic_number,
      fullName: r.full_name,
      fullNameMr: r.full_name_mr ?? null,
      mobile: r.mobile ?? null,
      gender: r.gender,
      age: Number(r.age),
      wardNo: r.ward_no ?? null,
      familyCode: r.family_code ?? null,
      headName: r.head_name ?? null,
      headNameMr: r.head_name_mr ?? null,
      visitedAt: formatIndianDateTime(r.visited_at),
    }));

    return {
      ...event,
      totalVisitors: total,
      visitors: {
        data: visitors,
        pagination: buildPaginationMeta(page, limit, total),
      },
    };
  },

  async listFrequentVisitorsPaginated({
    partyCode,
    minVisits = 1,
    search,
    page = 1,
    limit = 10,
  } = {}) {
    const conditions = [];
    const params = [];

    const normalizedParty = normalizePartyCode(partyCode);
    if (normalizedParty) {
      conditions.push('p.party_code = ?');
      params.push(normalizedParty);
    }
    if (search) {
      const term = `%${escapeLikePattern(search)}%`;
      conditions.push(
        "(v.epic_number LIKE ? OR v.full_name LIKE ? OR COALESCE(v.full_name_mr, '') LIKE ? OR COALESCE(v.mobile, '') LIKE ?)"
      );
      params.push(term, term, term, term);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const offset = (page - 1) * limit;

    const [countRows] = await pool.query(
      `SELECT COUNT(*) AS total
       FROM (
         SELECT ev.voter_id
         FROM event_visits ev
         INNER JOIN events e ON e.id = ev.event_id
         INNER JOIN voters v ON v.id = ev.voter_id
         LEFT JOIN parties p ON p.id = e.party_id
         ${whereClause}
         GROUP BY ev.voter_id
         HAVING COUNT(ev.id) >= ?
       ) AS freq`,
      [...params, minVisits]
    );
    const total = Number(countRows[0]?.total ?? 0);

    const [rows] = await pool.query(
      `SELECT
         v.id AS voter_id,
         v.epic_number,
         v.full_name,
         v.full_name_mr,
         v.mobile,
         v.gender,
         v.age,
         f.ward_no,
         f.family_code,
         f.head_name,
         f.head_name_mr,
         COUNT(ev.id) AS events_visited_count,
         MAX(ev.visited_at) AS last_visited_at
       FROM event_visits ev
       INNER JOIN events e ON e.id = ev.event_id
       INNER JOIN voters v ON v.id = ev.voter_id
       LEFT JOIN families f ON f.id = v.family_id
       LEFT JOIN parties p ON p.id = e.party_id
       ${whereClause}
       GROUP BY v.id
       HAVING COUNT(ev.id) >= ?
       ORDER BY events_visited_count DESC, last_visited_at DESC, v.id ASC
       LIMIT ? OFFSET ?`,
      [...params, minVisits, limit, offset]
    );

    const data = rows.map((r) => ({
      voterId: r.voter_id,
      epicNumber: r.epic_number,
      fullName: r.full_name,
      fullNameMr: r.full_name_mr ?? null,
      mobile: r.mobile ?? null,
      gender: r.gender,
      age: Number(r.age),
      wardNo: r.ward_no ?? null,
      familyCode: r.family_code ?? null,
      headName: r.head_name ?? null,
      headNameMr: r.head_name_mr ?? null,
      eventsVisitedCount: Number(r.events_visited_count ?? 0),
      lastVisitedAt: formatIndianDateTime(r.last_visited_at),
    }));

    return {
      data,
      pagination: buildPaginationMeta(page, limit, total),
    };
  },

  async listVoterFrequencyPaginated({ partyCode, search, page = 1, limit = 10 } = {}) {
    const conditions = [];
    const params = [];

    const normalizedParty = normalizePartyCode(partyCode);
    if (normalizedParty) {
      conditions.push('p.party_code = ?');
      params.push(normalizedParty);
    }
    if (search) {
      const term = `%${escapeLikePattern(search)}%`;
      conditions.push(
        "(v.full_name LIKE ? OR COALESCE(v.full_name_mr, '') LIKE ? OR v.epic_number LIKE ? OR v.mobile LIKE ? OR f.ward_no LIKE ?)"
      );
      params.push(term, term, term, term, term);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const offset = (page - 1) * limit;

    const [countRows] = await pool.query(
      `SELECT COUNT(DISTINCT ev.voter_id) AS total
       FROM event_visits ev
       INNER JOIN events e ON e.id = ev.event_id
       LEFT JOIN parties p ON p.id = e.party_id
       INNER JOIN voters v ON v.id = ev.voter_id
       LEFT JOIN families f ON f.id = v.family_id
       ${whereClause}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);

    const [rows] = await pool.query(
      `SELECT v.id AS voter_id,
              v.epic_number,
              v.full_name,
              v.full_name_mr,
              v.mobile,
              f.ward_no,
              COUNT(ev.id) AS visit_count,
              MAX(ev.visited_at) AS last_visited_at
       FROM event_visits ev
       INNER JOIN events e ON e.id = ev.event_id
       LEFT JOIN parties p ON p.id = e.party_id
       INNER JOIN voters v ON v.id = ev.voter_id
       LEFT JOIN families f ON f.id = v.family_id
       ${whereClause}
       GROUP BY v.id, v.epic_number, v.full_name, v.full_name_mr, v.mobile, f.ward_no
       ORDER BY visit_count DESC, last_visited_at DESC, v.id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    return {
      data: rows.map((r) => ({
        voterId: r.voter_id,
        epicNumber: r.epic_number,
        fullName: r.full_name,
        fullNameMr: r.full_name_mr ?? null,
        mobile: r.mobile ?? null,
        wardNo: r.ward_no ?? null,
        visitCount: Number(r.visit_count),
        lastVisitedAt: formatIndianDateTime(r.last_visited_at),
      })),
      pagination: buildPaginationMeta(page, limit, total),
    };
  },
};
