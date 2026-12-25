import { pool } from '../config/db.js';
import {
  DEFAULT_VOTER_STATUS,
  buildStatusColorCounts,
  buildVoterDistributionSegments,
  resolveVoterColorStatus,
} from '../constants/voterStatus.js';
import { formatIndianDateTime, sqlIndianTimestampExpr } from '../utils/dateTime.js';
import { expandBilingualSearchTerms, expandFuzzyNameVariants } from '../utils/transliterate.js';
import { escapeLikePattern } from '../utils/partyScope.js';
import { getCachedValue, setCachedValue } from '../utils/statsCache.js';

export function normalizeWardNo(wardNo) {
  if (typeof wardNo !== 'string' && typeof wardNo !== 'number') return '';
  return String(wardNo).trim().replace(/^ward[\s-]*/i, '');
}

export function normalizeWardList(wardInput) {
  if (wardInput === undefined || wardInput === null) return [];
  const rawItems = Array.isArray(wardInput) ? wardInput : [wardInput];
  const seen = new Set();
  const result = [];
  for (const item of rawItems) {
    if (typeof item !== 'string' && typeof item !== 'number') continue;
    for (const part of String(item).split(',')) {
      const normalized = normalizeWardNo(part);
      if (normalized && !seen.has(normalized)) {
        seen.add(normalized);
        result.push(normalized);
      }
    }
  }
  return result;
}

export function normalizePartyCode(partyCode) {
  if (typeof partyCode !== 'string') return '';
  return partyCode.trim().toUpperCase();
}

export function buildPaginationMeta(page, limit, total) {
  const totalPages = Math.ceil(total / limit);
  return {
    page,
    limit,
    total,
    totalPages,
    hasNextPage: page < totalPages,
    hasPrevPage: page > 1,
  };
}

export function resolveScrollBatch({ page, offset, limit } = {}) {
  if (offset !== undefined) {
    const resolvedOffset = offset;
    const resolvedLimit = limit ?? (resolvedOffset === 0 ? 20 : 10);
    const resolvedPage =
      resolvedOffset === 0 ? 1 : 2 + Math.floor(Math.max(0, resolvedOffset - 20) / 10);
    return { page: resolvedPage, offset: resolvedOffset, limit: resolvedLimit };
  }

  const resolvedPage = page ?? 1;
  if (limit !== undefined) {
    return {
      page: resolvedPage,
      offset: (resolvedPage - 1) * limit,
      limit,
    };
  }

  return {
    page: resolvedPage,
    offset: resolvedPage === 1 ? 0 : 20 + (resolvedPage - 2) * 10,
    limit: resolvedPage === 1 ? 20 : 10,
  };
}

export function buildScrollPaginationMeta({ page, offset, limit, total, returnedCount }) {
  const returnedEnd = offset + returnedCount;
  const hasMore = returnedEnd < total;
  const totalPages = total === 0 ? 0 : total <= 20 ? 1 : 1 + Math.ceil((total - 20) / 10);
  return {
    page,
    limit,
    offset,
    total,
    totalPages,
    hasMore,
    hasNextPage: hasMore,
    hasPrevPage: offset > 0,
    nextPage: hasMore ? page + 1 : null,
    nextOffset: hasMore ? returnedEnd : null,
    nextLimit: hasMore ? 10 : null,
  };
}

export function resolveMatchingWardsByName(partyWards, wardName) {
  const terms = expandBilingualSearchTerms(wardName);
  if (terms.length === 0) return [];

  const lowerTerms = terms.map((t) => t.toLowerCase());
  const normalizedNo = normalizeWardNo(wardName);
  const exactMatches = partyWards.filter((w) => {
    const wName = String(w.wardName ?? w.ward_name ?? '').trim().toLowerCase();
    const wNameMr = String(w.wardNameMr ?? w.ward_name_mr ?? '').trim().toLowerCase();
    const wNo = String(w.wardNo ?? w.ward_no ?? '').trim();
    return (
      lowerTerms.includes(wName) ||
      (wNameMr && lowerTerms.includes(wNameMr)) ||
      (normalizedNo && wNo === normalizedNo)
    );
  });
  if (exactMatches.length > 0) return exactMatches;

  return partyWards.filter((w) => {
    const wName = String(w.wardName ?? w.ward_name ?? '').trim().toLowerCase();
    const wNameMr = String(w.wardNameMr ?? w.ward_name_mr ?? '').trim().toLowerCase();
    return lowerTerms.some((t) => wName.includes(t) || (wNameMr && wNameMr.includes(t)));
  });
}

export function toPublicParty(row, counts = {}) {
  if (!row) return null;
  const party = {
    id: row.id,
    partyCode: row.party_code,
    name: row.name,
    shortName: row.short_name ?? null,
    symbol: row.symbol ?? null,
    city: row.city,
    state: row.state,
    isActive: Boolean(row.is_active),
    createdAt: formatIndianDateTime(row.created_at),
  };
  if (counts.wardCount !== undefined) party.wardCount = Number(counts.wardCount);
  if (counts.familyCount !== undefined) party.familyCount = Number(counts.familyCount);
  if (counts.voterCount !== undefined) party.voterCount = Number(counts.voterCount);
  return party;
}

export function toPublicWard(row) {
  if (!row) return null;
  return {
    id: row.id,
    partyId: row.party_id,
    partyCode: row.party_code ?? null,
    partyName: row.party_name ?? null,
    wardNo: row.ward_no,
    wardName: row.ward_name,
    wardNameMr: row.ward_name_mr ?? null,
    pollingBooth: row.polling_booth,
    constituency: row.constituency,
    constituencyMr: row.constituency_mr ?? null,
    city: row.city,
    state: row.state,
    pincode: row.pincode,
    familyCount: Number(row.family_count ?? 0),
    voterCount: Number(row.voter_count ?? 0),
    createdAt: formatIndianDateTime(row.created_at),
  };
}

export function toPublicFamily(row, memberCount) {
  if (!row) return null;
  const family = {
    id: row.id,
    partyId: row.party_id ?? null,
    partyCode: row.party_code ?? null,
    wardId: row.ward_id ?? null,
    familyCode: row.family_code,
    headName: row.head_name,
    headNameMr: row.head_name_mr ?? null,
    houseNo: row.house_no,
    addressLine: row.address_line,
    addressLineMr: row.address_line_mr ?? null,
    wardNo: row.ward_no,
    pollingBooth: row.polling_booth,
    constituency: row.constituency,
    constituencyMr: row.constituency_mr ?? null,
    city: row.city,
    state: row.state,
    pincode: row.pincode,
    createdAt: formatIndianDateTime(row.created_at),
  };
  if (memberCount !== undefined) {
    family.memberCount = Number(memberCount);
  }
  return family;
}

export function parsePrVisitReasons(raw) {
  let list = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      list = [];
    }
  }
  return list
    .filter((item) => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim());
}

const WEEKDAY_META = [
  { day: 'Sunday', shortDay: 'Sun', dayIndex: 0 },
  { day: 'Monday', shortDay: 'Mon', dayIndex: 1 },
  { day: 'Tuesday', shortDay: 'Tue', dayIndex: 2 },
  { day: 'Wednesday', shortDay: 'Wed', dayIndex: 3 },
  { day: 'Thursday', shortDay: 'Thu', dayIndex: 4 },
  { day: 'Friday', shortDay: 'Fri', dayIndex: 5 },
  { day: 'Saturday', shortDay: 'Sat', dayIndex: 6 },
];

export function buildWeekdayTrendPayload({
  role,
  visitType,
  partyCode,
  rawCountsByDayNumber = new Map(),
}) {
  const counts = {};
  let totalVisits = 0;
  const trend = WEEKDAY_META.map((meta) => {
    const count = Number(rawCountsByDayNumber.get(meta.dayIndex + 1) ?? 0);
    counts[meta.day] = count;
    totalVisits += count;
    return {
      ...meta,
      count,
    };
  });

  return {
    role,
    visitType,
    partyCode: normalizePartyCode(partyCode) || null,
    totalVisits,
    counts,
    trend,
  };
}

export function parseVisitedEventIds(raw) {
  let list = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      list = [];
    }
  }
  const seen = new Set();
  const result = [];
  for (const item of list) {
    const num = Number(item);
    if (Number.isInteger(num) && num > 0 && !seen.has(num)) {
      seen.add(num);
      result.push(num);
    }
  }
  return result;
}

export async function recordVoterEventVisitOnConnection(connection, { voterId, eventId }) {
  const numericEventId = Number(eventId);
  const [insertResult] = await connection.query(
    `INSERT IGNORE INTO event_visits (event_id, voter_id)
     VALUES (?, ?)`,
    [numericEventId, voterId]
  );

  const [voterRows] = await connection.query(
    'SELECT visited_event_ids, event_visit_count FROM voters WHERE id = ? FOR UPDATE',
    [voterId]
  );
  if (voterRows.length === 0) return null;

  const currentIds = parseVisitedEventIds(voterRows[0].visited_event_ids);
  const hasEventId = currentIds.includes(numericEventId);
  const nextIds = hasEventId ? currentIds : [...currentIds, numericEventId];
  const increment = insertResult.affectedRows > 0 ? 1 : 0;

  if (!hasEventId || increment > 0) {
    await connection.query(
      'UPDATE voters SET visited_event_ids = ?, event_visit_count = event_visit_count + ? WHERE id = ?',
      [JSON.stringify(nextIds), increment, voterId]
    );
  }

  return {
    visited_event_ids: nextIds,
    event_visit_count: Number(voterRows[0].event_visit_count ?? 0) + increment,
  };
}

export function toPublicVoter(row) {
  if (!row) return null;
  const dob =
    row.date_of_birth instanceof Date
      ? row.date_of_birth.toISOString().slice(0, 10)
      : row.date_of_birth;

  let relationshipToHead = row.relationship_to_head;
  if (!relationshipToHead || relationshipToHead === 'Member') {
    if (row.relation_type === 'Father') {
      relationshipToHead = row.gender === 'Female' ? 'Daughter' : 'Son';
    } else if (row.relation_type === 'Husband') {
      relationshipToHead = 'Wife';
    } else if (row.relation_type === 'Wife') {
      relationshipToHead = 'Husband';
    }
  }

  const voter = {
    id: row.id,
    partyId: row.party_id ?? null,
    partyCode: row.party_code ?? null,
    wardId: row.ward_id ?? null,
    wardNo: row.ward_no ?? null,
    wardName: row.ward_name ?? null,
    wardNameMr: row.ward_name_mr ?? null,
    area: row.area ?? null,
    familyId: row.family_id,
    epicNumber: row.epic_number,
    fullName: row.full_name,
    fullNameMr: row.full_name_mr ?? null,
    relationType: row.relation_type,
    relativeName: row.relative_name,
    relativeNameMr: row.relative_name_mr ?? null,
    relationshipToHead: row.relationship_to_head,
    gender: row.gender,
    age: Number(row.age),
    dateOfBirth: dob,
    mobile: row.mobile ?? null,
    partNumber: row.part_number,
    serialNumber: Number(row.serial_number),
    colorCode: row.color_code ?? null,
    status: row.status ?? 'pending',
    isVisited: Boolean(row.is_visited),
    isVip: Boolean(row.is_vip),
    voterCondition: row.voter_condition ?? null,
    isShifted: row.voter_condition === 'shifted',
    isDead: row.voter_condition === 'dead',
    visitedByExecutiveId: row.visited_by_executive_id ?? null,
    visitedAt: formatIndianDateTime(row.visited_at),
    total_pr_visit_count: Number(row.total_pr_visit_count ?? 0),
    pr_visit_reasons: parsePrVisitReasons(row.pr_visit_reasons),
    event_visit_count: Number(row.event_visit_count ?? 0),
    visited_event_ids: parseVisitedEventIds(row.visited_event_ids),
    createdAt: formatIndianDateTime(row.created_at),
  };

  if (row.family_code !== undefined) {
    voter.family = {
      id: row.family_id,
      partyId: row.party_id ?? null,
      partyCode: row.party_code ?? null,
      wardId: row.ward_id ?? null,
      familyCode: row.family_code,
      headName: row.head_name,
      headNameMr: row.head_name_mr ?? null,
      houseNo: row.house_no,
      addressLine: row.address_line,
      addressLineMr: row.address_line_mr ?? null,
      wardNo: row.ward_no,
      pollingBooth: row.polling_booth,
      constituency: row.constituency,
      constituencyMr: row.constituency_mr ?? null,
      city: row.city,
      state: row.state,
      pincode: row.pincode,
    };
  }

  return voter;
}

export const voterRepository = {
  async listParties({ search, state, city } = {}) {
    const conditions = [];
    const params = [];

    if (search) {
      const term = `%${search}%`;
      conditions.push('(p.party_code LIKE ? OR p.name LIKE ? OR p.short_name LIKE ?)');
      params.push(term, term, term);
    }
    if (state) {
      conditions.push('p.state = ?');
      params.push(state);
    }
    if (city) {
      conditions.push('p.city = ?');
      params.push(city);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const [rows] = await pool.query(
      `SELECT
         p.*,
         COUNT(DISTINCT w.id) AS ward_count,
         COUNT(DISTINCT f.id) AS family_count,
         COUNT(DISTINCT v.id) AS voter_count
       FROM parties p
       LEFT JOIN wards w ON w.party_id = p.id
       LEFT JOIN families f ON f.ward_id = w.id
       LEFT JOIN voters v ON v.family_id = f.id
       ${whereClause}
       GROUP BY p.id
       ORDER BY p.id ASC`,
      params
    );

    return rows.map((row) =>
      toPublicParty(row, {
        wardCount: row.ward_count,
        familyCount: row.family_count,
        voterCount: row.voter_count,
      })
    );
  },

  async findPartyByCode(partyCode) {
    const normalized = normalizePartyCode(partyCode);
    if (!normalized) return null;

    const [rows] = await pool.query(
      `SELECT
         p.*,
         COUNT(DISTINCT w.id) AS ward_count,
         COUNT(DISTINCT f.id) AS family_count,
         COUNT(DISTINCT v.id) AS voter_count
       FROM parties p
       LEFT JOIN wards w ON w.party_id = p.id
       LEFT JOIN families f ON f.ward_id = w.id
       LEFT JOIN voters v ON v.family_id = f.id
       WHERE p.party_code = ?
       GROUP BY p.id
       LIMIT 1`,
      [normalized]
    );
    const row = rows[0];
    if (!row) return null;

    const wards = await this.listWards({ partyCode: normalized });
    return {
      ...toPublicParty(row, {
        wardCount: row.ward_count,
        familyCount: row.family_count,
        voterCount: row.voter_count,
      }),
      wards,
    };
  },

  async createParty({ partyCode, name, shortName = null, symbol = null, city, state }) {
    const normalizedCode = normalizePartyCode(partyCode);
    await pool.query(
      `INSERT INTO parties (party_code, name, short_name, symbol, city, state)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [normalizedCode, name, shortName, symbol, city, state]
    );
    return this.findPartyByCode(normalizedCode);
  },

  buildWardQueryParts({ partyCode, wardNo, state, city, search, colorCode, status } = {}) {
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
    if (state) {
      conditions.push('w.state = ?');
      params.push(state);
    }
    if (city) {
      conditions.push('w.city = ?');
      params.push(city);
    }
    if (search) {
      const term = `%${search}%`;
      conditions.push(
        "(w.ward_no LIKE ? OR w.ward_name LIKE ? OR COALESCE(w.ward_name_mr, '') LIKE ? OR w.constituency LIKE ? OR COALESCE(w.constituency_mr, '') LIKE ? OR w.polling_booth LIKE ? OR w.city LIKE ? OR w.state LIKE ? OR w.pincode LIKE ? OR p.party_code LIKE ?)"
      );
      params.push(term, term, term, term, term, term, term, term, term, term);
    }

    const voterJoinConditions = ['v.family_id = f.id'];
    const voterJoinParams = [];
    if (colorCode) {
      voterJoinConditions.push('v.color_code = ?');
      voterJoinParams.push(colorCode);
    }
    if (status) {
      voterJoinConditions.push('v.status = ?');
      voterJoinParams.push(status);
    }

    const hasVoterFilter = voterJoinParams.length > 0;
    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const havingClause = hasVoterFilter ? 'HAVING COUNT(DISTINCT v.id) > 0' : '';
    const familyCountExpr = hasVoterFilter
      ? 'COUNT(DISTINCT CASE WHEN v.id IS NOT NULL THEN f.id END)'
      : 'COUNT(DISTINCT f.id)';

    const baseSql = `
      FROM wards w
      INNER JOIN parties p ON p.id = w.party_id
      LEFT JOIN families f ON f.ward_id = w.id
      LEFT JOIN voters v ON ${voterJoinConditions.join(' AND ')}
      ${whereClause}
    `;

    return {
      baseSql,
      baseParams: [...voterJoinParams, ...params],
      havingClause,
      familyCountExpr,
    };
  },

  async listWards(filters = {}) {
    const { baseSql, baseParams, havingClause, familyCountExpr } = this.buildWardQueryParts(filters);
    const [rows] = await pool.query(
      `SELECT
         w.*,
         p.party_code,
         p.name AS party_name,
         ${familyCountExpr} AS family_count,
         COUNT(DISTINCT v.id) AS voter_count
       ${baseSql}
       GROUP BY w.id
       ${havingClause}
       ORDER BY p.id ASC, CAST(w.ward_no AS UNSIGNED) ASC, w.ward_no ASC`,
      baseParams
    );

    return rows.map(toPublicWard);
  },

  async listWardsPaginated({ page = 1, limit = 10, ...filters } = {}) {
    const { baseSql, baseParams, havingClause, familyCountExpr } = this.buildWardQueryParts(filters);
    const offset = (page - 1) * limit;

    const [countRows] = await pool.query(
      `SELECT COUNT(*) AS total
       FROM (
         SELECT w.id
         ${baseSql}
         GROUP BY w.id
         ${havingClause}
       ) AS matched_wards`,
      baseParams
    );
    const total = Number(countRows[0]?.total ?? 0);

    const [rows] = await pool.query(
      `SELECT
         w.*,
         p.party_code,
         p.name AS party_name,
         ${familyCountExpr} AS family_count,
         COUNT(DISTINCT v.id) AS voter_count
       ${baseSql}
       GROUP BY w.id
       ${havingClause}
       ORDER BY p.id ASC, CAST(w.ward_no AS UNSIGNED) ASC, w.ward_no ASC
       LIMIT ? OFFSET ?`,
      [...baseParams, limit, offset]
    );

    return {
      data: rows.map(toPublicWard),
      pagination: buildPaginationMeta(page, limit, total),
    };
  },

  async getWardStats(filters = {}) {
    const { baseSql, baseParams, havingClause, familyCountExpr } = this.buildWardQueryParts(filters);
    const hasVoterFilter = Boolean(filters.colorCode || filters.status);
    const boothExpr = hasVoterFilter
      ? "COUNT(DISTINCT CASE WHEN v.id IS NOT NULL THEN COALESCE(NULLIF(TRIM(f.polling_booth), ''), w.polling_booth) END)"
      : "COUNT(DISTINCT COALESCE(NULLIF(TRIM(f.polling_booth), ''), w.polling_booth))";

    const [wardRows] = await pool.query(
      `SELECT
         w.id,
         ${boothExpr} AS polling_booths,
         ${familyCountExpr} AS family_count,
         COUNT(DISTINCT v.id) AS voter_count
       ${baseSql}
       GROUP BY w.id
       ${havingClause}`,
      baseParams
    );

    if (wardRows.length === 0) {
      return {
        totalWards: 0,
        totalPollingBooths: 0,
        listedVotersCount: 0,
      };
    }

    const wardIds = wardRows.map((row) => row.id);
    const voterConditions = ['w.id IN (?)'];
    const voterParams = [wardIds];
    if (filters.area) {
      conditions.push('v.area = ?');
      params.push(filters.area);
    }
    if (filters.colorCode) {
      voterConditions.push('v.color_code = ?');
      voterParams.push(filters.colorCode);
    }
    if (filters.status) {
      voterConditions.push('v.status = ?');
      voterParams.push(filters.status);
    }

    const [boothRows] = await pool.query(
      `SELECT
         COUNT(DISTINCT COALESCE(NULLIF(TRIM(f.polling_booth), ''), w.polling_booth)) AS total_polling_booths
       FROM wards w
       LEFT JOIN families f ON f.ward_id = w.id
       LEFT JOIN voters v ON v.family_id = f.id
       WHERE ${voterConditions.join(' AND ')}`,
      voterParams
    );

    let totalPollingBooths = Number(boothRows[0]?.total_polling_booths ?? 0);
    if (!hasVoterFilter) {
      const [boothTableRows] = await pool.query(
        'SELECT COUNT(DISTINCT id) AS total_booths FROM booths WHERE ward_id IN (?) AND is_active = 1',
        [wardIds]
      );
      const boothTableCount = Number(boothTableRows[0]?.total_booths ?? 0);
      if (boothTableCount > 0) {
        totalPollingBooths = boothTableCount;
      }
    }

    const [statusRows] = await pool.query(
      `SELECT v.color_code, v.status, COUNT(*) AS count
       FROM voters v
       INNER JOIN wards w ON w.id = v.ward_id
       WHERE ${voterConditions.join(' AND ')}
       GROUP BY v.color_code, v.status
       ORDER BY count DESC, v.color_code ASC`,
      voterParams
    );

    return {
      totalWards: wardRows.length,
      totalPollingBooths,
      listedVotersCount: wardRows.reduce((sum, row) => sum + Number(row.voter_count ?? 0), 0),
    };
  },

  async findWardByNo(wardNo, { partyCode, search, colorCode, status } = {}) {
    const normalizedWard = normalizeWardNo(wardNo);
    if (!normalizedWard) return null;

    const conditions = ['w.ward_no = ?'];
    const params = [normalizedWard];
    const normalizedParty = normalizePartyCode(partyCode);
    if (normalizedParty) {
      conditions.push('p.party_code = ?');
      params.push(normalizedParty);
    }

    const [wardRows] = await pool.query(
      `SELECT
         w.*,
         p.party_code,
         p.name AS party_name,
         COUNT(DISTINCT f.id) AS family_count,
         COUNT(DISTINCT v.id) AS voter_count
       FROM wards w
       INNER JOIN parties p ON p.id = w.party_id
       LEFT JOIN families f ON f.ward_id = w.id
       LEFT JOIN voters v ON v.family_id = f.id
       WHERE ${conditions.join(' AND ')}
       GROUP BY w.id
       ORDER BY w.id ASC
       LIMIT 1`,
      params
    );

    const wardRow = wardRows[0];
    if (!wardRow) return null;

    const wardSummary = toPublicWard(wardRow);
    const families = await this.listFamilies({
      partyCode: wardSummary.partyCode,
      wardNo: normalizedWard,
    });
    const voters = await this.listVoters({
      partyCode: wardSummary.partyCode,
      wardNo: normalizedWard,
      search,
      colorCode,
      status,
    });

    return {
      ...wardSummary,
      families,
      voters,
    };
  },

  async listAssemblies({ partyCode, search } = {}) {
    const conditions = [];
    const params = [];
    const normalizedParty = normalizePartyCode(partyCode);
    if (normalizedParty) {
      conditions.push('p.party_code = ?');
      params.push(normalizedParty);
    }
    if (search) {
      const term = `%${escapeLikePattern(search)}%`;
      conditions.push('(a.assembly_code LIKE ? OR a.name LIKE ? OR COALESCE(a.assembly_no, \'\') LIKE ?)');
      params.push(term, term, term);
    }
    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const [rows] = await pool.query(
      `SELECT a.*, p.party_code, COUNT(w.id) AS ward_count
       FROM assemblies a
       INNER JOIN parties p ON p.id = a.party_id
       LEFT JOIN wards w ON w.assembly_id = a.id
       ${whereClause}
       GROUP BY a.id
       ORDER BY a.id ASC`,
      params
    );
    return rows.map((r) => ({
      id: r.id,
      partyId: r.party_id,
      partyCode: r.party_code,
      assemblyCode: r.assembly_code,
      assemblyNo: r.assembly_no ?? null,
      name: r.name,
      city: r.city ?? null,
      state: r.state ?? null,
      wardCount: Number(r.ward_count ?? 0),
      createdAt: r.created_at ?? null,
    }));
  },

  async listAssembliesWithVoterCount({ partyCode, search } = {}) {
    const conditions = [];
    const params = [];
    const normalizedParty = normalizePartyCode(partyCode);
    if (normalizedParty) {
      conditions.push('p.party_code = ?');
      params.push(normalizedParty);
    }
    if (search) {
      const term = `%${escapeLikePattern(search)}%`;
      conditions.push('(a.assembly_code LIKE ? OR a.name LIKE ? OR COALESCE(a.assembly_no, \'\') LIKE ?)');
      params.push(term, term, term);
    }
    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const [rows] = await pool.query(
      `SELECT a.*, p.party_code,
              COUNT(DISTINCT w.id) AS ward_count,
              COALESCE(SUM(COALESCE(vw.voter_count, 0)), 0) AS voter_count
       FROM assemblies a
       INNER JOIN parties p ON p.id = a.party_id
       LEFT JOIN wards w ON w.assembly_id = a.id
       LEFT JOIN (
         SELECT ward_id, COUNT(*) AS voter_count
         FROM voters
         GROUP BY ward_id
       ) vw ON vw.ward_id = w.id
       ${whereClause}
       GROUP BY a.id
       ORDER BY a.id ASC`,
      params
    );
    return rows.map((r) => ({
      id: r.id,
      partyId: r.party_id,
      partyCode: r.party_code,
      assemblyCode: r.assembly_code,
      assemblyNo: r.assembly_no ?? null,
      name: r.name,
      city: r.city ?? null,
      state: r.state ?? null,
      wardCount: Number(r.ward_count ?? 0),
      voterCount: Number(r.voter_count ?? 0),
      createdAt: r.created_at ?? null,
    }));
  },

  async listWardsByAssemblyId(assemblyId, { search } = {}) {
    const assembly = await this.findAssemblyById(assemblyId);
    if (!assembly) return null;

    const conditions = ['w.assembly_id = ?'];
    const params = [assemblyId];
    if (search) {
      const term = `%${escapeLikePattern(search)}%`;
      conditions.push('(w.ward_no LIKE ? OR w.ward_name LIKE ? OR COALESCE(w.ward_name_mr, \'\') LIKE ?)');
      params.push(term, term, term);
    }

    const [rows] = await pool.query(
      `SELECT w.*, COALESCE(vw.voter_count, 0) AS voter_count
       FROM wards w
       LEFT JOIN (
         SELECT ward_id, COUNT(*) AS voter_count
         FROM voters
         GROUP BY ward_id
       ) vw ON vw.ward_id = w.id
       WHERE ${conditions.join(' AND ')}
       ORDER BY CAST(NULLIF(REGEXP_REPLACE(w.ward_no, '[^0-9]', ''), '') AS UNSIGNED) ASC, w.ward_no ASC`,
      params
    );

    return {
      assembly: {
        id: assembly.id,
        partyId: assembly.partyId,
        partyCode: assembly.partyCode,
        assemblyCode: assembly.assemblyCode,
        assemblyNo: assembly.assemblyNo,
        name: assembly.name,
      },
      data: rows.map((w) => ({
        id: w.id,
        partyId: w.party_id,
        assemblyId: w.assembly_id ?? null,
        wardNo: w.ward_no,
        wardName: w.ward_name,
        wardNameMr: w.ward_name_mr ?? null,
        pollingBooth: w.polling_booth,
        constituency: w.constituency,
        city: w.city,
        state: w.state,
        pincode: w.pincode,
        voterCount: Number(w.voter_count ?? 0),
      })),
    };
  },

  async findAssemblyById(id) {
    const [rows] = await pool.query(
      `SELECT a.*, p.party_code
       FROM assemblies a
       INNER JOIN parties p ON p.id = a.party_id
       WHERE a.id = ? LIMIT 1`,
      [id]
    );
    const a = rows[0];
    if (!a) return null;
    const [wardRows] = await pool.query(
      'SELECT * FROM wards WHERE assembly_id = ? ORDER BY CAST(ward_no AS UNSIGNED) ASC, ward_no ASC',
      [id]
    );
    return {
      id: a.id,
      partyId: a.party_id,
      partyCode: a.party_code,
      assemblyCode: a.assembly_code,
      assemblyNo: a.assembly_no ?? null,
      name: a.name,
      city: a.city ?? null,
      state: a.state ?? null,
      wards: wardRows.map((w) => ({
        id: w.id,
        partyId: w.party_id,
        assemblyId: w.assembly_id ?? null,
        wardNo: w.ward_no,
        wardName: w.ward_name,
        pollingBooth: w.polling_booth,
        constituency: w.constituency,
        city: w.city,
        state: w.state,
        pincode: w.pincode,
      })),
      createdAt: a.created_at ?? null,
    };
  },

  async createAssembly({ partyId, assemblyCode, assemblyNo = null, name, city = null, state = null }) {
    const [result] = await pool.query(
      `INSERT INTO assemblies (party_id, assembly_code, assembly_no, name, city, state)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [partyId, assemblyCode.trim().toUpperCase(), assemblyNo, name.trim(), city, state]
    );
    return this.findAssemblyById(result.insertId);
  },

  async createWard(
    partyCode,
    { wardNo, wardName, wardNameMr = null, pollingBooth, constituency, constituencyMr = null, city, state, pincode, assemblyId = null }
  ) {
    const party = await this.findPartyByCode(partyCode);
    if (!party) return null;

    const normalizedWard = normalizeWardNo(wardNo);
    await pool.query(
      `INSERT INTO wards (party_id, assembly_id, ward_no, ward_name, ward_name_mr, polling_booth, constituency, constituency_mr, city, state, pincode)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        party.id,
        assemblyId,
        normalizedWard,
        wardName,
        wardNameMr,
        pollingBooth,
        constituency,
        constituencyMr,
        city,
        state,
        pincode,
      ]
    );

    return this.findWardByNo(normalizedWard, { partyCode: party.partyCode });
  },

  async createVoterInWard(partyCode, wardNo, payload, { visitedByExecutiveId } = {}) {
    const ward = await this.findWardByNo(wardNo, { partyCode });
    if (!ward) return { error: 'Ward not found for this party', statusCode: 404 };

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();

      let familyId = payload.familyId ?? null;
      if (!familyId && payload.familyCode) {
        const [famRows] = await connection.query(
          'SELECT id FROM families WHERE family_code = ? AND ward_id = ? LIMIT 1',
          [payload.familyCode.trim(), ward.id]
        );
        familyId = famRows[0]?.id ?? null;
      }

      if (!familyId) {
        if (!payload.family) {
          await connection.rollback();
          return {
            error: 'Provide an existing familyId/familyCode in this ward or a family object to create one',
            statusCode: 400,
          };
        }

        const fam = payload.family;
        const [famResult] = await connection.query(
          `INSERT INTO families (
            party_id, ward_id, family_code, head_name, head_name_mr, house_no, address_line, address_line_mr,
            ward_no, polling_booth, constituency, city, state, pincode
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            ward.partyId,
            ward.id,
            fam.familyCode.trim(),
            fam.headName.trim(),
            fam.headNameMr?.trim() || null,
            fam.houseNo.trim(),
            fam.addressLine.trim(),
            fam.addressLineMr?.trim() || null,
            ward.wardNo,
            fam.pollingBooth?.trim() || ward.pollingBooth,
            ward.constituency,
            ward.city,
            ward.state,
            fam.pincode?.trim() || ward.pincode,
          ]
        );
        familyId = famResult.insertId;
      } else {
        const [famCheck] = await connection.query(
          'SELECT id FROM families WHERE id = ? AND ward_id = ? LIMIT 1',
          [familyId, ward.id]
        );
        if (famCheck.length === 0) {
          await connection.rollback();
          return { error: 'Family not found in this ward', statusCode: 404 };
        }
      }

      const statusInput = payload.colorCode ?? payload.status;
      const resolvedStatus =
        statusInput !== undefined
          ? resolveVoterColorStatus(statusInput) ?? { ...DEFAULT_VOTER_STATUS }
          : { ...DEFAULT_VOTER_STATUS };
      const isVisited =
        payload.isVisited !== undefined
          ? Boolean(payload.isVisited)
          : resolvedStatus.isVisited;
      const recordedExecutiveId =
        isVisited && visitedByExecutiveId !== undefined ? visitedByExecutiveId : null;
      const visitedAt = isVisited ? new Date() : null;

      const [voterResult] = await connection.query(
        `INSERT INTO voters (
          party_id, ward_id, family_id, epic_number, full_name, full_name_mr, relation_type,
          relative_name, relative_name_mr, relationship_to_head, gender, age, date_of_birth,
          mobile, part_number, serial_number, color_code, status,
          is_visited, is_vip, visited_by_executive_id, visited_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          ward.partyId,
          ward.id,
          familyId,
          payload.epicNumber.trim().toUpperCase(),
          payload.fullName.trim(),
          payload.fullNameMr?.trim() || null,
          payload.relationType ?? 'Father',
          payload.relativeName.trim(),
          payload.relativeNameMr?.trim() || null,
          payload.relationshipToHead?.trim() || 'Member',
          payload.gender,
          payload.age,
          payload.dateOfBirth,
          payload.mobile ?? null,
          payload.partNumber?.trim() || ward.wardNo,
          payload.serialNumber ?? 1,
          resolvedStatus.colorCode,
          resolvedStatus.status,
          isVisited ? 1 : 0,
          payload.isVip ? 1 : 0,
          recordedExecutiveId,
          visitedAt,
        ]
      );

      await connection.commit();
      const createdVoter = await this.findVoterById(voterResult.insertId);
      return { voter: createdVoter, statusCode: 201 };
    } catch (err) {
      await connection.rollback();
      if (err?.code === 'ER_DUP_ENTRY') {
        return { error: 'Duplicate epicNumber or familyCode already exists', statusCode: 409 };
      }
      throw err;
    } finally {
      connection.release();
    }
  },

  async listFamilies({ partyCode, search, state, city, wardNo } = {}) {
    const conditions = [];
    const params = [];

    const normalizedParty = normalizePartyCode(partyCode);
    if (normalizedParty) {
      conditions.push('p.party_code = ?');
      params.push(normalizedParty);
    }
    if (search) {
      const term = `%${search}%`;
      conditions.push(
        "(f.family_code LIKE ? OR f.head_name LIKE ? OR COALESCE(f.head_name_mr, '') LIKE ? OR f.address_line LIKE ? OR COALESCE(f.address_line_mr, '') LIKE ? OR f.constituency LIKE ?)"
      );
      params.push(term, term, term, term, term, term);
    }
    if (state) {
      conditions.push('f.state = ?');
      params.push(state);
    }
    if (city) {
      conditions.push('f.city = ?');
      params.push(city);
    }
    const normalizedWard = normalizeWardNo(wardNo);
    if (normalizedWard) {
      conditions.push('f.ward_no = ?');
      params.push(normalizedWard);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const [rows] = await pool.query(
      `SELECT f.*, p.party_code, COUNT(v.id) AS member_count
       FROM families f
       LEFT JOIN parties p ON p.id = f.party_id
       LEFT JOIN voters v ON v.family_id = f.id
       ${whereClause}
       GROUP BY f.id
       ORDER BY f.id ASC`,
      params
    );

    return rows.map((row) => toPublicFamily(row, row.member_count));
  },

  async findFamilyById(id) {
    const [familyRows] = await pool.query(
      `SELECT f.*, p.party_code
       FROM families f
       LEFT JOIN parties p ON p.id = f.party_id
       WHERE f.id = ?
       LIMIT 1`,
      [id]
    );
    const familyRow = familyRows[0];
    if (!familyRow) return null;

    const [memberRows] = await pool.query(
      `SELECT v.*, p.party_code, f.ward_no
       FROM voters v
       INNER JOIN families f ON f.id = v.family_id
       LEFT JOIN parties p ON p.id = v.party_id
       WHERE v.family_id = ?
       ORDER BY v.serial_number ASC, v.id ASC`,
      [id]
    );

    return {
      ...toPublicFamily(familyRow, memberRows.length),
      members: memberRows.map(toPublicVoter),
    };
  },

  async advanceSearchVoters({
    partyCode,
    name,
    middleName,
    surname,
    voterId,
    address,
    age,
    wardNo,
    wardName,
    page = 1,
    limit = 20,
  } = {}) {
    const conditions = [];
    const params = [];

    const normalizedParty = normalizePartyCode(partyCode);
    if (normalizedParty) {
      conditions.push('p.party_code = ?');
      params.push(normalizedParty);
    }

    const addFuzzyFullNameClause = (rawTerm) => {
      const bilingual = expandBilingualSearchTerms(rawTerm.trim());
      const allVariants = new Set();
      for (const t of bilingual) {
        allVariants.add(t);
        for (const fv of expandFuzzyNameVariants(t)) {
          allVariants.add(fv);
        }
      }
      const tokens = Array.from(allVariants)
        .map((t) => t.replace(/[+\-><()~*"@]+/g, ' ').trim())
        .filter((t) => t.length >= 2)
        .slice(0, 10);

      if (tokens.length === 0) return;
      const ftQuery = tokens.filter((t) => t.length >= 3).map((t) => `${t}*`).join(' ');
      if (ftQuery) {
        conditions.push(
          '(MATCH(v.epic_number, v.full_name, v.relative_name, v.mobile, v.area) AGAINST (? IN BOOLEAN MODE) OR SOUNDEX(v.full_name) = SOUNDEX(?))'
        );
        params.push(ftQuery, rawTerm.trim());
      } else {
        const likes = tokens.map(() => 'v.full_name LIKE ?');
        conditions.push(`(${likes.join(' OR ')})`);
        for (const t of tokens) params.push(`%${escapeLikePattern(t)}%`);
      }
    };

    if (name) addFuzzyFullNameClause(name);
    if (middleName) {
      const terms = [...new Set([...expandBilingualSearchTerms(middleName), ...expandFuzzyNameVariants(middleName)])].slice(0, 8);
      conditions.push(`(${terms.map(() => '(v.full_name LIKE ? OR v.relative_name LIKE ?)').join(' OR ')})`);
      for (const t of terms) {
        const p = `%${escapeLikePattern(t)}%`;
        params.push(p, p);
      }
    }
    if (surname) {
      const terms = [...new Set([...expandBilingualSearchTerms(surname), ...expandFuzzyNameVariants(surname)])].slice(0, 8);
      conditions.push(`(${terms.map(() => 'v.full_name LIKE ?').join(' OR ')})`);
      for (const t of terms) {
        params.push(`%${escapeLikePattern(t)}%`);
      }
    }
    if (voterId) {
      conditions.push('v.epic_number LIKE ?');
      params.push(`${escapeLikePattern(voterId.trim().toUpperCase())}%`);
    }
    if (address) {
      const term = `%${escapeLikePattern(address.trim())}%`;
      conditions.push('(f.address_line LIKE ? OR f.house_no LIKE ? OR COALESCE(v.area, \'\') LIKE ? OR f.polling_booth LIKE ?)');
      params.push(term, term, term, term);
    }
    if (age !== undefined) {
      conditions.push('v.age = ?');
      params.push(age);
    }
    if (wardNo) {
      conditions.push('f.ward_no = ?');
      params.push(normalizeWardNo(wardNo));
    }
    if (wardName) {
      const term = `%${escapeLikePattern(wardName.trim())}%`;
      conditions.push('(w.ward_name LIKE ? OR COALESCE(w.ward_name_mr, \'\') LIKE ?)');
      params.push(term, term);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const baseSql = `
      FROM voters v
      INNER JOIN families f ON f.id = v.family_id
      LEFT JOIN parties p ON p.id = v.party_id
      LEFT JOIN wards w ON w.id = v.ward_id
      ${whereClause}
    `;
    const offset = (page - 1) * limit;

    const [[countRows], [rows]] = await Promise.all([
      pool.query(`SELECT COUNT(*) AS total ${baseSql}`, params),
      pool.query(
        `SELECT v.*, p.party_code, w.ward_name, f.family_code, f.head_name, f.house_no, f.address_line,
                f.ward_no, f.polling_booth, f.constituency, f.city, f.state, f.pincode
         ${baseSql}
         ORDER BY v.id ASC
         LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      ),
    ]);
    const total = Number(countRows[0]?.total ?? 0);

    return {
      data: rows.map(toPublicVoter),
      pagination: buildPaginationMeta(page, limit, total),
    };
  },

  buildVoterQueryParts({
    partyCode,
    search,
    familyId,
    boothId,
    state,
    city,
    wardId,
    wardIds,
    wardNo,
    wardNos,
    assemblyId,
    assembly,
    startDate,
    endDate,
    colorCode,
    status,
    isVip,
    area,
    minEventVisits,
    minPrVisits,
  } = {}) {
    const conditions = [];
    const params = [];

    const normalizedParty = normalizePartyCode(partyCode);
    if (normalizedParty) {
      conditions.push('p.party_code = ?');
      params.push(normalizedParty);
    }
    if (search) {
      const searchTerms = expandBilingualSearchTerms(search);
      const perTermClauses = [];
      for (const rawTerm of searchTerms) {
        const term = `%${rawTerm}%`;
        perTermClauses.push(
          "(v.epic_number LIKE ? OR v.full_name LIKE ? OR COALESCE(v.full_name_mr, '') LIKE ? OR v.relative_name LIKE ? OR COALESCE(v.relative_name_mr, '') LIKE ? OR v.mobile LIKE ? OR f.family_code LIKE ? OR f.head_name LIKE ? OR COALESCE(f.head_name_mr, '') LIKE ? OR f.address_line LIKE ? OR COALESCE(f.address_line_mr, '') LIKE ? OR f.polling_booth LIKE ? OR f.ward_no LIKE ? OR COALESCE(w.ward_name, '') LIKE ? OR COALESCE(w.ward_name_mr, '') LIKE ?)"
        );
        params.push(
          term,
          term,
          term,
          term,
          term,
          term,
          term,
          term,
          term,
          term,
          term,
          term,
          term,
          term,
          term
        );
      }
      if (perTermClauses.length > 0) {
        conditions.push(`(${perTermClauses.join(' OR ')})`);
      }
    }
    if (familyId !== undefined) {
      conditions.push('v.family_id = ?');
      params.push(familyId);
    }
    if (boothId !== undefined) {
      conditions.push('f.booth_id = ?');
      params.push(boothId);
    }
    if (state) {
      conditions.push('f.state = ?');
      params.push(state);
    }
    if (city) {
      conditions.push('f.city = ?');
      params.push(city);
    }
    if (assemblyId !== undefined) {
      conditions.push('w.assembly_id = ?');
      params.push(assemblyId);
    } else if (assembly) {
      const term = `%${escapeLikePattern(assembly)}%`;
      conditions.push(
        'w.assembly_id IN (SELECT id FROM assemblies WHERE assembly_no = ? OR assembly_code = ? OR name LIKE ?)'
      );
      params.push(assembly, assembly.toUpperCase(), term);
    }
    if (wardId !== undefined) {
      conditions.push('v.ward_id = ?');
      params.push(wardId);
    } else if (Array.isArray(wardIds) && wardIds.length > 0) {
      conditions.push(`v.ward_id IN (${wardIds.map(() => '?').join(', ')})`);
      params.push(...wardIds);
    }
    const normalizedWards = normalizeWardList(wardNos ?? wardNo);
    if (normalizedWards.length === 1) {
      conditions.push('f.ward_no = ?');
      params.push(normalizedWards[0]);
    } else if (normalizedWards.length > 1) {
      conditions.push(`f.ward_no IN (${normalizedWards.map(() => '?').join(', ')})`);
      params.push(...normalizedWards);
    }
    if (startDate || endDate) {
      const istVoterActivityExpr = sqlIndianTimestampExpr('COALESCE(v.visited_at, v.created_at)');
      if (startDate) {
        conditions.push(`${istVoterActivityExpr} >= ?`);
        params.push(`${startDate} 00:00:00`);
      }
      if (endDate) {
        conditions.push(`${istVoterActivityExpr} <= ?`);
        params.push(`${endDate} 23:59:59`);
      }
    }
    if (colorCode) {
      conditions.push('v.color_code = ?');
      params.push(colorCode);
    }
    if (status) {
      conditions.push('v.status = ?');
      params.push(status);
    }
    if (isVip !== undefined) {
      conditions.push('v.is_vip = ?');
      params.push(isVip ? 1 : 0);
    }
    if (minEventVisits !== undefined) {
      conditions.push('v.event_visit_count >= ?');
      params.push(minEventVisits);
    }
    if (minPrVisits !== undefined) {
      conditions.push('v.total_pr_visit_count >= ?');
      params.push(minPrVisits);
    }
    if (area) {
      const areaTerms = expandBilingualSearchTerms(area.trim());
      if (areaTerms.length === 1) {
        conditions.push('v.area LIKE ?');
        params.push(`%${escapeLikePattern(areaTerms[0])}%`);
      } else if (areaTerms.length > 1) {
        conditions.push(`(${areaTerms.map(() => 'v.area LIKE ?').join(' OR ')})`);
        for (const t of areaTerms) {
          params.push(`%${escapeLikePattern(t)}%`);
        }
      }
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const baseSql = `
      FROM voters v
      INNER JOIN families f ON f.id = v.family_id
      LEFT JOIN parties p ON p.id = v.party_id
      LEFT JOIN wards w ON w.id = v.ward_id
      ${whereClause}
    `;

    return { baseSql, whereClause, baseParams: params };
  },

  async listVoters(filters = {}) {
    const { baseSql, baseParams } = this.buildVoterQueryParts(filters);
    const [rows] = await pool.query(
      `SELECT v.*, p.party_code, w.ward_name, w.ward_name_mr, w.constituency_mr,
              f.family_code, f.head_name, f.head_name_mr, f.house_no, f.address_line, f.address_line_mr,
              f.ward_no, f.polling_booth, f.constituency, f.city, f.state, f.pincode
       ${baseSql}
       ORDER BY v.id ASC`,
      baseParams
    );

    return rows.map(toPublicVoter);
  },

  async listVotersPaginated({ page = 1, limit = 10, ...filters } = {}) {
    const { baseSql, baseParams } = this.buildVoterQueryParts(filters);
    const offset = (page - 1) * limit;

    const [countRows] = await pool.query(`SELECT COUNT(*) AS total ${baseSql}`, baseParams);
    const total = Number(countRows[0]?.total ?? 0);

    const [rows] = await pool.query(
      `SELECT v.*, p.party_code, w.ward_name, w.ward_name_mr, w.constituency_mr,
              f.family_code, f.head_name, f.head_name_mr, f.house_no, f.address_line, f.address_line_mr,
              f.ward_no, f.polling_booth, f.constituency, f.city, f.state, f.pincode
       ${baseSql}
       ORDER BY v.id ASC
       LIMIT ? OFFSET ?`,
      [...baseParams, limit, offset]
    );

    return {
      data: rows.map(toPublicVoter),
      pagination: buildPaginationMeta(page, limit, total),
    };
  },

  async listVotersByVisitTypePaginated({
    visitType,
    partyCode,
    search,
    wardNo,
    wardNos,
    page = 1,
    limit = 10,
  } = {}) {
    const isEvent = visitType === 'event';
    const { baseSql, baseParams } = this.buildVoterQueryParts({
      partyCode,
      search,
      wardNo,
      wardNos,
      minEventVisits: isEvent ? 1 : undefined,
      minPrVisits: isEvent ? undefined : 1,
    });
    const offset = (page - 1) * limit;

    const [countRows] = await pool.query(`SELECT COUNT(*) AS total ${baseSql}`, baseParams);
    const total = Number(countRows[0]?.total ?? 0);

    const orderColumn = isEvent ? 'v.event_visit_count' : 'v.total_pr_visit_count';
    const [rows] = await pool.query(
      `SELECT v.*, p.party_code, w.ward_name, w.ward_name_mr, w.constituency_mr,
              f.family_code, f.head_name, f.head_name_mr, f.house_no, f.address_line, f.address_line_mr,
              f.ward_no, f.polling_booth, f.constituency, f.city, f.state, f.pincode
       ${baseSql}
       ORDER BY ${orderColumn} DESC, v.id DESC
       LIMIT ? OFFSET ?`,
      [...baseParams, limit, offset]
    );

    return {
      data: rows.map(toPublicVoter),
      pagination: buildPaginationMeta(page, limit, total),
    };
  },

  async listExecutiveAreas({ partyCode, wardName, wardNo } = {}) {
    const { normalizedParty, matchedWards } = await this.resolvePartyWardsFilter({
      partyCode,
      wardName,
      wardNo,
    });
    const conditions = ["v.area IS NOT NULL AND TRIM(v.area) <> ''"];
    const params = [];
    if (normalizedParty) {
      conditions.push('p.party_code = ?');
      params.push(normalizedParty);
    }
    if (matchedWards.length > 0 && (wardName || wardNo)) {
      conditions.push(`v.ward_id IN (${matchedWards.map(() => '?').join(', ')})`);
      params.push(...matchedWards.map((w) => w.id));
    }
    const [rows] = await pool.query(
      `SELECT DISTINCT v.area
       FROM voters v
       LEFT JOIN parties p ON p.id = v.party_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY v.area ASC`,
      params
    );
    return rows.map((r) => r.area);
  },

  async listExecutiveVotersScroll({
    partyCode,
    assemblyId,
    assembly,
    wardName,
    wardNo,
    search,
    colorCode,
    status,
    isVip,
    area,
    page,
    offset,
    limit,
  } = {}) {
    const normalizedParty = normalizePartyCode(partyCode);
    const batch = resolveScrollBatch({ page, offset, limit });

    const [partyWards] = await pool.query(
      `SELECT w.id, w.ward_no, w.ward_name, w.ward_name_mr
       FROM wards w
       INNER JOIN parties p ON p.id = w.party_id
       WHERE p.party_code = ?
       ORDER BY CAST(NULLIF(REGEXP_REPLACE(w.ward_no, '[^0-9]', ''), '') AS UNSIGNED) ASC, w.ward_no ASC`,
      [normalizedParty]
    );

    let wardIds;
    let resolvedWard = null;
    if (wardName) {
      const matchedWards = resolveMatchingWardsByName(partyWards, wardName);
      if (matchedWards.length === 0) {
        return {
          ward: null,
          data: [],
          pagination: buildScrollPaginationMeta({
            ...batch,
            total: 0,
            returnedCount: 0,
          }),
        };
      }
      wardIds = matchedWards.map((w) => w.id);
      if (matchedWards.length === 1) {
        resolvedWard = {
          id: matchedWards[0].id,
          partyCode: normalizedParty,
          wardNo: matchedWards[0].ward_no,
          wardName: matchedWards[0].ward_name,
          wardNameMr: matchedWards[0].ward_name_mr ?? null,
        };
      }
    } else if (wardNo) {
      const normalizedWard = normalizeWardNo(wardNo);
      const found = partyWards.find((w) => w.ward_no === normalizedWard);
      if (found) {
        wardIds = [found.id];
        resolvedWard = {
          id: found.id,
          partyCode: normalizedParty,
          wardNo: found.ward_no,
          wardName: found.ward_name,
          wardNameMr: found.ward_name_mr ?? null,
        };
      }
    }

    const { baseSql, baseParams } = this.buildVoterQueryParts({
      partyCode: normalizedParty,
      assemblyId,
      assembly,
      wardIds,
      wardNo: wardIds ? undefined : wardNo,
      search,
      colorCode,
      status,
      isVip,
      area,
    });

    const [countRows] = await pool.query(`SELECT COUNT(*) AS total ${baseSql}`, baseParams);
    const total = Number(countRows[0]?.total ?? 0);

    const [rows] = await pool.query(
      `SELECT v.*, p.party_code, w.ward_name, w.ward_name_mr, w.constituency_mr,
              f.family_code, f.head_name, f.head_name_mr, f.house_no, f.address_line, f.address_line_mr,
              f.ward_no, f.polling_booth, f.constituency, f.city, f.state, f.pincode
       ${baseSql}
       ORDER BY v.id ASC
       LIMIT ? OFFSET ?`,
      [...baseParams, batch.limit, batch.offset]
    );

    return {
      ward: resolvedWard,
      data: rows.map(toPublicVoter),
      pagination: buildScrollPaginationMeta({
        ...batch,
        total,
        returnedCount: rows.length,
      }),
    };
  },

  async findVoterById(id) {
    const [rows] = await pool.query(
      `SELECT v.*, p.party_code, w.ward_name, w.ward_name_mr, w.constituency_mr,
              f.family_code, f.head_name, f.head_name_mr, f.house_no, f.address_line, f.address_line_mr,
              f.ward_no, f.polling_booth, f.constituency, f.city, f.state, f.pincode
       FROM voters v
       INNER JOIN families f ON f.id = v.family_id
       LEFT JOIN parties p ON p.id = v.party_id
       LEFT JOIN wards w ON w.id = v.ward_id
       WHERE v.id = ?
       LIMIT 1`,
      [id]
    );
    return toPublicVoter(rows[0] ?? null);
  },

  async findVoterByEpic(epicNumber) {
    const normalized = typeof epicNumber === 'string' ? epicNumber.trim().toUpperCase() : '';
    if (!normalized) return null;
    const [rows] = await pool.query(
      `SELECT v.*, p.party_code, w.ward_name, w.ward_name_mr, w.constituency_mr,
              f.family_code, f.head_name, f.head_name_mr, f.house_no, f.address_line, f.address_line_mr,
              f.ward_no, f.polling_booth, f.constituency, f.city, f.state, f.pincode
       FROM voters v
       INNER JOIN families f ON f.id = v.family_id
       LEFT JOIN parties p ON p.id = v.party_id
       LEFT JOIN wards w ON w.id = v.ward_id
       WHERE v.epic_number = ?
       LIMIT 1`,
      [normalized]
    );
    return toPublicVoter(rows[0] ?? null);
  },

  async findVoterWithFamilyById(id) {
    const voter = await this.findVoterById(id);
    if (!voter) return null;

    const familyDetails = voter.familyId ? await this.findFamilyById(voter.familyId) : null;
    return {
      ...voter,
      family: familyDetails ?? voter.family ?? null,
    };
  },

  async updateVipStatus(id, isVip = true) {
    const [result] = await pool.query('UPDATE voters SET is_vip = ? WHERE id = ?', [
      isVip ? 1 : 0,
      id,
    ]);
    if (result.affectedRows === 0) return null;
    return this.findVoterWithFamilyById(id);
  },

  async updateVoterCondition(id, voterCondition = null) {
    const [result] = await pool.query('UPDATE voters SET voter_condition = ? WHERE id = ?', [
      voterCondition ?? null,
      id,
    ]);
    if (result.affectedRows === 0) return null;
    return this.findVoterWithFamilyById(id);
  },

  async incrementPrOfficeVisitCount(
    id,
    reason = null,
    { executiveId = null, partyId = null } = {}
  ) {
    const trimmedReason =
      typeof reason === 'string' && reason.trim() ? reason.trim().slice(0, 255) : null;

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [rows] = await connection.query(
        'SELECT party_id, pr_visit_reasons FROM voters WHERE id = ? FOR UPDATE',
        [id]
      );
      if (rows.length === 0) {
        await connection.rollback();
        return null;
      }

      const resolvedPartyId = rows[0].party_id ?? partyId ?? null;
      if (trimmedReason) {
        const nextReasons = [...parsePrVisitReasons(rows[0].pr_visit_reasons), trimmedReason];
        await connection.query(
          'UPDATE voters SET total_pr_visit_count = total_pr_visit_count + 1, pr_visit_reasons = ? WHERE id = ?',
          [JSON.stringify(nextReasons), id]
        );
      } else {
        await connection.query(
          'UPDATE voters SET total_pr_visit_count = total_pr_visit_count + 1 WHERE id = ?',
          [id]
        );
      }

      await connection.query(
        `INSERT INTO pr_office_visits (party_id, voter_id, executive_id, reason)
         VALUES (?, ?, ?, ?)`,
        [resolvedPartyId, id, executiveId, trimmedReason]
      );

      await connection.commit();
    } catch (err) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }
    return this.findVoterWithFamilyById(id);
  },

  async incrementEventVisitCount(id, eventId = null) {
    if (eventId === null || eventId === undefined) {
      const [result] = await pool.query(
        'UPDATE voters SET event_visit_count = event_visit_count + 1 WHERE id = ?',
        [id]
      );
      if (result.affectedRows === 0) return null;
      return this.findVoterWithFamilyById(id);
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const recorded = await recordVoterEventVisitOnConnection(connection, {
        voterId: id,
        eventId,
      });
      if (!recorded) {
        await connection.rollback();
        return null;
      }
      await connection.commit();
    } catch (err) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }
    return this.findVoterWithFamilyById(id);
  },

  async createMismatchRecord({
    partyId = null,
    voterId,
    executiveId = null,
    mobileNo = null,
    whatsappNo = null,
    position = null,
    newAddress = null,
    society = null,
    flatNo = null,
    email = null,
    dob = null,
    moreInfo1 = null,
    moreInfo2 = null,
    moreInfo3 = null,
  }) {
    const [result] = await pool.query(
      `INSERT INTO voter_mismatch_records (
        party_id, voter_id, executive_id, mobile_no, whatsapp_no, position,
        new_address, society, flat_no, email, dob, more_info_1, more_info_2, more_info_3
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        partyId,
        voterId,
        executiveId,
        mobileNo,
        whatsappNo,
        position,
        newAddress,
        society,
        flatNo,
        email,
        dob,
        moreInfo1,
        moreInfo2,
        moreInfo3,
      ]
    );
    const [rows] = await pool.query('SELECT * FROM voter_mismatch_records WHERE id = ? LIMIT 1', [
      result.insertId,
    ]);
    const r = rows[0];
    return {
      id: r.id,
      partyId: r.party_id ?? null,
      voterId: r.voter_id,
      executiveId: r.executive_id ?? null,
      mobileNo: r.mobile_no ?? null,
      whatsappNo: r.whatsapp_no ?? null,
      position: r.position ?? null,
      newAddress: r.new_address ?? null,
      society: r.society ?? null,
      flatNo: r.flat_no ?? null,
      email: r.email ?? null,
      dob: r.dob instanceof Date ? r.dob.toISOString().slice(0, 10) : (r.dob ?? null),
      moreInfo1: r.more_info_1 ?? null,
      moreInfo2: r.more_info_2 ?? null,
      moreInfo3: r.more_info_3 ?? null,
      createdAt: formatIndianDateTime(r.created_at),
      updatedAt: formatIndianDateTime(r.updated_at),
    };
  },

  async listMismatchRecordsByVoterId(voterId) {
    const [rows] = await pool.query(
      'SELECT * FROM voter_mismatch_records WHERE voter_id = ? ORDER BY id DESC',
      [voterId]
    );
    return rows.map((r) => ({
      id: r.id,
      partyId: r.party_id ?? null,
      voterId: r.voter_id,
      executiveId: r.executive_id ?? null,
      mobileNo: r.mobile_no ?? null,
      whatsappNo: r.whatsapp_no ?? null,
      position: r.position ?? null,
      newAddress: r.new_address ?? null,
      society: r.society ?? null,
      flatNo: r.flat_no ?? null,
      email: r.email ?? null,
      dob: r.dob instanceof Date ? r.dob.toISOString().slice(0, 10) : (r.dob ?? null),
      moreInfo1: r.more_info_1 ?? null,
      moreInfo2: r.more_info_2 ?? null,
      moreInfo3: r.more_info_3 ?? null,
      createdAt: formatIndianDateTime(r.created_at),
      updatedAt: formatIndianDateTime(r.updated_at),
    }));
  },

  async listMismatchRecordsPaginated({ partyCode, voterId, search, page = 1, limit = 10 } = {}) {
    const conditions = [];
    const params = [];

    const normalizedParty = normalizePartyCode(partyCode);
    if (normalizedParty) {
      conditions.push('p.party_code = ?');
      params.push(normalizedParty);
    }
    if (voterId !== undefined) {
      conditions.push('m.voter_id = ?');
      params.push(voterId);
    }
    if (search) {
      const term = `%${escapeLikePattern(search)}%`;
      conditions.push(
        "(v.epic_number LIKE ? OR v.full_name LIKE ? OR COALESCE(v.full_name_mr, '') LIKE ? OR COALESCE(m.mobile_no, '') LIKE ? OR COALESCE(m.society, '') LIKE ? OR COALESCE(m.new_address, '') LIKE ?)"
      );
      params.push(term, term, term, term, term, term);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const offset = (page - 1) * limit;

    const [countRows] = await pool.query(
      `SELECT COUNT(*) AS total
       FROM voter_mismatch_records m
       INNER JOIN voters v ON v.id = m.voter_id
       LEFT JOIN parties p ON p.id = m.party_id
       ${whereClause}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);

    const [rows] = await pool.query(
      `SELECT m.*, p.party_code, v.epic_number, v.full_name AS voter_name, v.full_name_mr AS voter_name_mr,
              fe.name AS executive_name, fe.phone AS executive_phone
       FROM voter_mismatch_records m
       INNER JOIN voters v ON v.id = m.voter_id
       LEFT JOIN parties p ON p.id = m.party_id
       LEFT JOIN field_executives fe ON fe.id = m.executive_id
       ${whereClause}
       ORDER BY m.id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    const data = rows.map((r) => ({
      id: r.id,
      partyId: r.party_id ?? null,
      partyCode: r.party_code ?? null,
      voterId: r.voter_id,
      epicNumber: r.epic_number,
      voterName: r.voter_name,
      voterNameMr: r.voter_name_mr ?? null,
      executiveId: r.executive_id ?? null,
      executiveName: r.executive_name ?? null,
      executivePhone: r.executive_phone ?? null,
      mobileNo: r.mobile_no ?? null,
      whatsappNo: r.whatsapp_no ?? null,
      position: r.position ?? null,
      newAddress: r.new_address ?? null,
      society: r.society ?? null,
      flatNo: r.flat_no ?? null,
      email: r.email ?? null,
      dob: r.dob instanceof Date ? r.dob.toISOString().slice(0, 10) : (r.dob ?? null),
      moreInfo1: r.more_info_1 ?? null,
      moreInfo2: r.more_info_2 ?? null,
      moreInfo3: r.more_info_3 ?? null,
      createdAt: formatIndianDateTime(r.created_at),
      updatedAt: formatIndianDateTime(r.updated_at),
    }));

    return {
      data,
      pagination: buildPaginationMeta(page, limit, total),
    };
  },

  async updateColorStatus(
    id,
    { colorCode, status, isVisited, visitedByExecutiveId, applyToFamily = false }
  ) {
    let targetClause = 'WHERE id = ?';
    let targetValue = id;

    if (applyToFamily) {
      const [voterRows] = await pool.query('SELECT family_id FROM voters WHERE id = ? LIMIT 1', [
        id,
      ]);
      if (voterRows.length === 0) return null;
      if (voterRows[0].family_id) {
        targetClause = 'WHERE family_id = ?';
        targetValue = voterRows[0].family_id;
      }
    }

    const visitedFlag = isVisited !== undefined ? Boolean(isVisited) : status !== 'pending';
    let result;
    if (!visitedFlag) {
      [result] = await pool.query(
        `UPDATE voters SET color_code = ?, status = ?, is_visited = 0, visited_by_executive_id = NULL, visited_at = NULL ${targetClause}`,
        [colorCode ?? null, status, targetValue]
      );
    } else if (visitedByExecutiveId !== undefined && visitedByExecutiveId !== null) {
      [result] = await pool.query(
        `UPDATE voters SET color_code = ?, status = ?, is_visited = 1, visited_by_executive_id = ?, visited_at = NOW(), total_pr_visit_count = total_pr_visit_count + 1 ${targetClause}`,
        [colorCode ?? null, status, visitedByExecutiveId, targetValue]
      );
    } else {
      [result] = await pool.query(
        `UPDATE voters SET color_code = ?, status = ?, is_visited = 1, visited_at = COALESCE(visited_at, NOW()) ${targetClause}`,
        [colorCode ?? null, status, targetValue]
      );
    }
    if (result.affectedRows === 0) return null;
    return applyToFamily ? this.findVoterWithFamilyById(id) : this.findVoterById(id);
  },

  async getPartyStats(partyCode) {
    const normalized = normalizePartyCode(partyCode);
    if (!normalized) {
      return { totalVoters: 0, visitedVoters: 0, supportiveVoters: 0 };
    }

    const [rows] = await pool.query(
      `SELECT
         COUNT(v.id) AS total_voters,
         COALESCE(SUM(CASE WHEN v.is_visited = 1 THEN 1 ELSE 0 END), 0) AS visited_voters,
         COALESCE(SUM(CASE WHEN v.color_code = 'green' THEN 1 ELSE 0 END), 0) AS supportive_voters
       FROM voters v
       INNER JOIN parties p ON p.id = v.party_id
       WHERE p.party_code = ?`,
      [normalized]
    );

    const row = rows[0] ?? {};
    return {
      totalVoters: Number(row.total_voters ?? 0),
      visitedVoters: Number(row.visited_voters ?? 0),
      supportiveVoters: Number(row.supportive_voters ?? 0),
    };
  },

  async getStatusColorReport(filters = {}) {
    const { baseSql, whereClause, baseParams } = this.buildVoterQueryParts(filters);

    const [summaryRows] = await pool.query(
      `SELECT
         COUNT(v.id) AS total_voters,
         COALESCE(SUM(CASE WHEN v.is_visited = 1 THEN 1 ELSE 0 END), 0) AS visited_voters,
         COALESCE(SUM(CASE WHEN v.status = 'pending' THEN 1 ELSE 0 END), 0) AS pending_voters
       ${baseSql}`,
      baseParams
    );

    const [colorRows] = await pool.query(
      `SELECT COALESCE(v.color_code, 'pending') AS color_key, COUNT(v.id) AS count
       ${baseSql}
       GROUP BY COALESCE(v.color_code, 'pending')`,
      baseParams
    );

    const [wardColorRows] = await pool.query(
      `SELECT
         p.party_code,
         f.ward_no,
         COALESCE(w.ward_name, CONCAT('Ward ', f.ward_no)) AS ward_name,
         COALESCE(v.color_code, 'pending') AS color_key,
         COUNT(v.id) AS count,
         COALESCE(SUM(CASE WHEN v.is_visited = 1 THEN 1 ELSE 0 END), 0) AS visited_count,
         COALESCE(SUM(CASE WHEN v.status = 'pending' THEN 1 ELSE 0 END), 0) AS pending_count
       FROM voters v
       INNER JOIN families f ON f.id = v.family_id
       LEFT JOIN parties p ON p.id = v.party_id
       LEFT JOIN wards w ON w.id = v.ward_id
       ${whereClause}
       GROUP BY p.party_code, f.ward_no, w.ward_name, COALESCE(v.color_code, 'pending')
       ORDER BY p.party_code ASC, CAST(f.ward_no AS UNSIGNED) ASC, f.ward_no ASC`,
      baseParams
    );

    const summary = summaryRows[0] ?? {};
    const totalVoters = Number(summary.total_voters ?? 0);
    const rawMap = new Map(colorRows.map((r) => [r.color_key, Number(r.count)]));
    const { counts, statusColors } = buildStatusColorCounts(rawMap, totalVoters);

    const wardMap = new Map();
    for (const row of wardColorRows) {
      const key = `${row.party_code ?? ''}:${row.ward_no}`;
      if (!wardMap.has(key)) {
        wardMap.set(key, {
          partyCode: row.party_code ?? null,
          wardNo: row.ward_no,
          wardName: row.ward_name,
          totalVoters: 0,
          visitedVoters: 0,
          pendingVoters: 0,
          rawCounts: new Map(),
        });
      }
      const entry = wardMap.get(key);
      const c = Number(row.count);
      entry.totalVoters += c;
      entry.visitedVoters += Number(row.visited_count);
      entry.pendingVoters += Number(row.pending_count);
      entry.rawCounts.set(row.color_key, (entry.rawCounts.get(row.color_key) ?? 0) + c);
    }

    const byWard = Array.from(wardMap.values()).map((w) => ({
      partyCode: w.partyCode,
      wardNo: w.wardNo,
      wardName: w.wardName,
      totalVoters: w.totalVoters,
      visitedVoters: w.visitedVoters,
      pendingVoters: w.pendingVoters,
      counts: buildStatusColorCounts(w.rawCounts, w.totalVoters).counts,
    }));

    return {
      partyCode: filters.partyCode ? normalizePartyCode(filters.partyCode) : null,
      totalVoters,
      visitedVoters: Number(summary.visited_voters ?? 0),
      pendingVoters: Number(summary.pending_voters ?? 0),
      counts,
      statusColors,
      byWard,
    };
  },

  async getReportStats(filters = {}) {
    const { baseSql, whereClause, baseParams } = this.buildVoterQueryParts(filters);
    const normalizedParty = normalizePartyCode(filters.partyCode);
    const normalizedWards = normalizeWardList(filters.wardNos ?? filters.wardNo);
    const hasDateFilter = Boolean(filters.startDate || filters.endDate);

    const [summaryRows] = await pool.query(
      `SELECT
         COUNT(v.id) AS total_voters,
         COALESCE(SUM(CASE WHEN v.is_visited = 1 THEN 1 ELSE 0 END), 0) AS visited_voters,
         COALESCE(SUM(CASE WHEN v.status = 'pending' THEN 1 ELSE 0 END), 0) AS pending_voters
       ${baseSql}`,
      baseParams
    );

    let totalBooths = 0;
    if (hasDateFilter) {
      const [boothRows] = await pool.query(
        `SELECT COUNT(DISTINCT b.id) AS total_booths
         FROM voters v
         INNER JOIN families f ON f.id = v.family_id
         LEFT JOIN parties p ON p.id = v.party_id
         INNER JOIN booths b ON b.id = f.booth_id AND b.is_active = 1
         ${whereClause}`,
        baseParams
      );
      totalBooths = Number(boothRows[0]?.total_booths ?? 0);
    } else {
      const boothConditions = ['b.is_active = 1'];
      const boothParams = [];
      if (normalizedParty) {
        boothConditions.push('p.party_code = ?');
        boothParams.push(normalizedParty);
      }
      if (normalizedWards.length === 1) {
        boothConditions.push('w.ward_no = ?');
        boothParams.push(normalizedWards[0]);
      } else if (normalizedWards.length > 1) {
        boothConditions.push(`w.ward_no IN (${normalizedWards.map(() => '?').join(', ')})`);
        boothParams.push(...normalizedWards);
      }
      if (filters.boothId !== undefined) {
        boothConditions.push('b.id = ?');
        boothParams.push(filters.boothId);
      }
      if (filters.state) {
        boothConditions.push('b.state = ?');
        boothParams.push(filters.state);
      }
      if (filters.city) {
        boothConditions.push('b.city = ?');
        boothParams.push(filters.city);
      }

      const [boothRows] = await pool.query(
        `SELECT COUNT(DISTINCT b.id) AS total_booths
         FROM booths b
         INNER JOIN parties p ON p.id = b.party_id
         INNER JOIN wards w ON w.id = b.ward_id
         WHERE ${boothConditions.join(' AND ')}`,
        boothParams
      );
      totalBooths = Number(boothRows[0]?.total_booths ?? 0);
    }

    const summary = summaryRows[0] ?? {};
    const totalVoters = Number(summary.total_voters ?? 0);
    if (totalBooths === 0 && totalVoters > 0 && filters.boothId === undefined) {
      const [fallbackRows] = await pool.query(
        `SELECT COUNT(DISTINCT COALESCE(NULLIF(TRIM(f.polling_booth), ''), w.polling_booth)) AS total_booths
         FROM voters v
         INNER JOIN families f ON f.id = v.family_id
         LEFT JOIN parties p ON p.id = v.party_id
         LEFT JOIN wards w ON w.id = v.ward_id
         ${whereClause}`,
        baseParams
      );
      totalBooths = Number(fallbackRows[0]?.total_booths ?? 0);
    }

    return {
      partyCode: normalizedParty || null,
      totalVoters,
      visitedVoters: Number(summary.visited_voters ?? 0),
      pendingVoters: Number(summary.pending_voters ?? 0),
      totalBooths,
    };
  },

  async getDashboardStats({ partyCode } = {}) {
    const normalizedParty = normalizePartyCode(partyCode);
    const conditions = [];
    const params = [];
    if (normalizedParty) {
      conditions.push('p.party_code = ?');
      params.push(normalizedParty);
    }
    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const [[wardCountRows], [voterCountRows], [boothRows]] = await Promise.all([
      pool.query(
        `SELECT COUNT(*) AS total_wards
         FROM wards w
         INNER JOIN parties p ON p.id = w.party_id
         ${whereClause}`,
        params
      ),
      pool.query(
        `SELECT COUNT(*) AS total_voters
         FROM voters v
         INNER JOIN wards w ON w.id = v.ward_id
         INNER JOIN parties p ON p.id = w.party_id
         ${whereClause}`,
        params
      ),
      pool.query(
        `SELECT COUNT(*) AS total_booths
         FROM booths b
         INNER JOIN parties p ON p.id = b.party_id
         WHERE b.is_active = 1${normalizedParty ? ' AND p.party_code = ?' : ''}`,
        normalizedParty ? [normalizedParty] : []
      ),
    ]);

    const totalWards = Number(wardCountRows[0]?.total_wards ?? 0);
    const totalVoters = Number(voterCountRows[0]?.total_voters ?? 0);
    let totalBooths = Number(boothRows[0]?.total_booths ?? 0);

    if (totalBooths === 0 && totalWards > 0) {
      const [fallbackRows] = await pool.query(
        `SELECT COUNT(DISTINCT COALESCE(NULLIF(TRIM(f.polling_booth), ''), w.polling_booth)) AS total_booths
         FROM wards w
         INNER JOIN parties p ON p.id = w.party_id
         LEFT JOIN families f ON f.ward_id = w.id
         ${whereClause}`,
        params
      );
      totalBooths = Number(fallbackRows[0]?.total_booths ?? 0);
    }

    return {
      partyCode: normalizedParty || null,
      totalVoters,
      totalWards,
      totalBooths,
    };
  },

  async fetchWardBaseAndVoterStats(normalizedParty) {
    const conditions = [];
    const params = [];
    if (normalizedParty) {
      conditions.push('p.party_code = ?');
      params.push(normalizedParty);
    }
    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const [[wardRows], [voterAggRows], [execRows]] = await Promise.all([
      pool.query(
        `SELECT
           w.id,
           w.party_id,
           p.party_code,
           p.name AS party_name,
           w.ward_no,
           w.ward_name,
           COALESCE(vs.total_electors, 0) AS total_electors,
           COALESCE(vs.pending_blo_audit, 0) AS pending_blo_audit,
           GREATEST(COALESCE(fs.fallback_booths_count, 0), 1) AS fallback_booths_count
         FROM wards w
         INNER JOIN parties p ON p.id = w.party_id
         LEFT JOIN (
           SELECT
             ward_id,
             COUNT(*) AS total_electors,
             SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_blo_audit
           FROM voters
           GROUP BY ward_id
         ) vs ON vs.ward_id = w.id
         LEFT JOIN (
           SELECT
             ward_id,
             COUNT(DISTINCT NULLIF(TRIM(polling_booth), '')) AS fallback_booths_count
           FROM families
           GROUP BY ward_id
         ) fs ON fs.ward_id = w.id
         ${whereClause}
         ORDER BY p.id ASC, CAST(w.ward_no AS UNSIGNED) ASC, w.ward_no ASC`,
        params
      ),
      pool.query(
        `SELECT
           v.ward_id,
           COUNT(*) AS total_electors,
           COALESCE(SUM(CASE WHEN v.status = 'pending' THEN 1 ELSE 0 END), 0) AS pending_blo_audit
         FROM voters v
         INNER JOIN wards w ON w.id = v.ward_id
         INNER JOIN parties p ON p.id = w.party_id
         ${whereClause}
         GROUP BY v.ward_id`,
        params
      ),
      pool.query(
        `SELECT fe.party_id, fe.name
         FROM field_executives fe
         INNER JOIN parties p ON p.id = fe.party_id
         WHERE fe.is_active = 1${normalizedParty ? ' AND p.party_code = ?' : ''}
         ORDER BY fe.id ASC`,
        normalizedParty ? [normalizedParty] : []
      ),
    ]);

    const voterStatsByWard = new Map(
      voterAggRows.map((row) => [
        row.ward_id,
        {
          totalElectors: Number(row.total_electors ?? 0),
          pendingBloAudit: Number(row.pending_blo_audit ?? 0),
        },
      ])
    );

    const execByParty = new Map();
    for (const row of execRows) {
      if (!execByParty.has(row.party_id)) execByParty.set(row.party_id, []);
      execByParty.get(row.party_id).push(row.name);
    }

    return { wardRows, voterStatsByWard, execByParty, whereClause, params };
  },

  async getDashboardWards({ partyCode, search, zone } = {}) {
    const normalizedParty = normalizePartyCode(partyCode);
    const { wardRows, voterStatsByWard, execByParty, whereClause, params } =
      await this.fetchWardBaseAndVoterStats(normalizedParty);

    const [[boothRows], [fallbackBoothRows]] = await Promise.all([
      pool.query(
        `SELECT
           b.ward_id,
           COUNT(b.id) AS booths_count,
           COALESCE(SUM(CASE WHEN b.is_active = 1 THEN 1 ELSE 0 END), 0) AS active_booths_count
         FROM booths b
         INNER JOIN parties p ON p.id = b.party_id
         ${whereClause}
         GROUP BY b.ward_id`,
        params
      ),
      pool.query(
        `SELECT
           w.id AS ward_id,
           COUNT(DISTINCT COALESCE(NULLIF(TRIM(f.polling_booth), ''), w.polling_booth)) AS fallback_booths_count
         FROM wards w
         INNER JOIN parties p ON p.id = w.party_id
         LEFT JOIN families f ON f.ward_id = w.id
         ${whereClause}
         GROUP BY w.id`,
        params
      ),
    ]);

    const boothByWard = new Map(
      boothRows.map((b) => [
        b.ward_id,
        {
          boothsCount: Number(b.booths_count ?? 0),
          activeBoothsCount: Number(b.active_booths_count ?? 0),
        },
      ])
    );

    const fallbackBoothByWard = new Map(
      fallbackBoothRows.map((r) => [r.ward_id, Number(r.fallback_booths_count ?? 0)])
    );

    const zones = ['Zone A', 'Zone B', 'Zone C', 'Zone D'];
    const partyWardCounter = new Map();
    let result = wardRows.map((row) => {
      const partyIdx = partyWardCounter.get(row.party_id) ?? 0;
      partyWardCounter.set(row.party_id, partyIdx + 1);

      const voterStats = voterStatsByWard.get(row.id);
      const totalElectors = voterStats?.totalElectors ?? 0;
      const pendingBloAudit = voterStats?.pendingBloAudit ?? 0;
      const boothMeta = boothByWard.get(row.id);
      const fallbackBooths = fallbackBoothByWard.get(row.id) ?? 0;
      const boothsCount = boothMeta && boothMeta.boothsCount > 0 ? boothMeta.boothsCount : fallbackBooths;
      const amfCompliantBooths =
        boothMeta && boothMeta.boothsCount > 0 ? boothMeta.activeBoothsCount : fallbackBooths;
      const slaCompliance =
        totalElectors > 0
          ? Number((((totalElectors - pendingBloAudit) / totalElectors) * 100).toFixed(1))
          : 100;

      const execNames = execByParty.get(row.party_id) ?? [];
      const eroOfficer = execNames.length > 0 ? execNames[partyIdx % execNames.length] : row.party_name;

      return {
        id: Number(row.id),
        wardNo: row.ward_no,
        name: row.ward_name,
        nameMr: row.ward_name_mr ?? null,
        zone: zones[Math.floor(partyIdx / 8) % zones.length],
        totalElectors,
        pendingBloAudit,
        boothsCount,
        amfCompliantBooths,
        slaCompliance,
        eroOfficer,
      };
    });

    if (zone) {
      const targetZone = zone.trim().toLowerCase();
      result = result.filter((w) => w.zone.toLowerCase() === targetZone);
    }
    if (search) {
      const q = search.trim().toLowerCase();
      result = result.filter(
        (w) =>
          w.name.toLowerCase().includes(q) ||
          w.wardNo.toLowerCase().includes(q) ||
          w.zone.toLowerCase().includes(q) ||
          w.eroOfficer.toLowerCase().includes(q)
      );
    }

    return result;
  },

  async getDashboardWardVerificationChart({ partyCode, search, zone } = {}) {
    const normalizedParty = normalizePartyCode(partyCode);
    const { wardRows, voterStatsByWard, execByParty } =
      await this.fetchWardBaseAndVoterStats(normalizedParty);

    const zones = ['Zone A', 'Zone B', 'Zone C', 'Zone D'];
    const partyWardCounter = new Map();
    let wards = wardRows.map((row) => {
      const partyIdx = partyWardCounter.get(row.party_id) ?? 0;
      partyWardCounter.set(row.party_id, partyIdx + 1);

      const voterStats = voterStatsByWard.get(row.id);
      const totalElectors = voterStats?.totalElectors ?? 0;
      const pendingBloAudit = voterStats?.pendingBloAudit ?? 0;
      const verifiedRoll = Math.max(0, totalElectors - pendingBloAudit);
      const slaCompliance =
        totalElectors > 0
          ? Number(((verifiedRoll / totalElectors) * 100).toFixed(1))
          : 100;

      const wardNoStr = String(row.ward_no ?? row.id).trim();
      const code = /^w-/i.test(wardNoStr)
        ? wardNoStr.toUpperCase()
        : /^\d+$/.test(wardNoStr)
          ? `W-${wardNoStr.padStart(2, '0')}`
          : `W-${wardNoStr}`;

      const execNames = execByParty.get(row.party_id) ?? [];
      const eroOfficer = execNames.length > 0 ? execNames[partyIdx % execNames.length] : row.party_name;

      return {
        id: Number(row.id),
        wardNo: wardNoStr,
        code,
        name: row.ward_name,
        nameMr: row.ward_name_mr ?? null,
        zone: zones[Math.floor(partyIdx / 8) % zones.length],
        totalElectors,
        verifiedRoll,
        pendingBloAudit,
        slaCompliance,
        eroOfficer,
      };
    });

    if (zone) {
      const targetZone = zone.trim().toLowerCase();
      wards = wards.filter((w) => w.zone.toLowerCase() === targetZone);
    }
    if (search) {
      const q = search.trim().toLowerCase();
      wards = wards.filter(
        (w) =>
          w.name.toLowerCase().includes(q) ||
          w.wardNo.toLowerCase().includes(q) ||
          w.code.toLowerCase().includes(q) ||
          w.zone.toLowerCase().includes(q) ||
          w.eroOfficer.toLowerCase().includes(q)
      );
    }

    return {
      partyCode: normalizedParty || null,
      totalWards: wards.length,
      wards,
    };
  },

  async getDashboardVoterDistribution({ partyCode, wardNo, wardNos } = {}) {
    const { baseSql, baseParams } = this.buildVoterQueryParts({ partyCode, wardNo, wardNos });
    const [rows] = await pool.query(
      `SELECT COALESCE(v.color_code, 'pending') AS color_key, COUNT(v.id) AS count
       ${baseSql}
       GROUP BY COALESCE(v.color_code, 'pending')`,
      baseParams
    );

    const rawMap = new Map(rows.map((r) => [r.color_key, Number(r.count ?? 0)]));
    return buildVoterDistributionSegments(rawMap);
  },

  async resolvePartyWardsFilter({ partyCode, wardName, wardNo } = {}) {
    const normalizedParty = normalizePartyCode(partyCode);
    const [partyWards] = await pool.query(
      `SELECT w.id, w.ward_no, w.ward_name, w.ward_name_mr
       FROM wards w
       INNER JOIN parties p ON p.id = w.party_id
       WHERE p.party_code = ?
       ORDER BY CAST(NULLIF(REGEXP_REPLACE(w.ward_no, '[^0-9]', ''), '') AS UNSIGNED) ASC, w.ward_no ASC`,
      [normalizedParty]
    );

    if (wardName) {
      const matched = resolveMatchingWardsByName(partyWards, wardName);
      return { normalizedParty, matchedWards: matched, isFiltered: true };
    }
    if (wardNo) {
      const normalized = normalizeWardNo(wardNo);
      const matched = partyWards.filter((w) => w.ward_no === normalized);
      return { normalizedParty, matchedWards: matched, isFiltered: true };
    }
    return { normalizedParty, matchedWards: partyWards, isFiltered: false };
  },

  async getExecutiveWardStats({ partyCode, wardName, wardNo } = {}) {
    const cacheKey = `${String(partyCode || 'ALL').toUpperCase()}:wardStats:${wardName || ''}:${wardNo || ''}`;
    const cached = getCachedValue(cacheKey);
    if (cached !== undefined) return cached;

    const { normalizedParty, matchedWards } = await this.resolvePartyWardsFilter({
      partyCode,
      wardName,
      wardNo,
    });

    if (matchedWards.length === 0) {
      return {
        partyCode: normalizedParty || null,
        totalVoters: 0,
        visitedVoters: 0,
        pendingVoters: 0,
        byWard: [],
      };
    }

    const wardIds = matchedWards.map((w) => w.id);
    const [statRows] = await pool.query(
      `SELECT
         v.ward_id,
         COUNT(*) AS total_voters,
         COALESCE(SUM(CASE WHEN v.is_visited = 1 THEN 1 ELSE 0 END), 0) AS visited_voters,
         COALESCE(SUM(CASE WHEN v.status = 'pending' THEN 1 ELSE 0 END), 0) AS pending_voters
       FROM voters v
       WHERE v.ward_id IN (${wardIds.map(() => '?').join(', ')})
       GROUP BY v.ward_id`,
      wardIds
    );

    const statsByWardId = new Map(statRows.map((r) => [Number(r.ward_id), r]));
    const byWard = matchedWards.map((w) => {
      const s = statsByWardId.get(Number(w.id));
      return {
        wardId: Number(w.id),
        wardNo: w.ward_no,
        wardName: w.ward_name,
        wardNameMr: w.ward_name_mr ?? null,
        totalVoters: Number(s?.total_voters ?? 0),
        visitedVoters: Number(s?.visited_voters ?? 0),
        pendingVoters: Number(s?.pending_voters ?? 0),
      };
    });

    return setCachedValue(cacheKey, {
      partyCode: normalizedParty || null,
      totalVoters: byWard.reduce((sum, w) => sum + w.totalVoters, 0),
      visitedVoters: byWard.reduce((sum, w) => sum + w.visitedVoters, 0),
      pendingVoters: byWard.reduce((sum, w) => sum + w.pendingVoters, 0),
      byWard,
    });
  },

  async getExecutiveWardProgress({ partyCode, wardName, wardNo } = {}) {
    const stats = await this.getExecutiveWardStats({ partyCode, wardName, wardNo });
    return stats.byWard.map((w) => ({
      ...w,
      percentage:
        w.totalVoters > 0 ? Number(((w.visitedVoters / w.totalVoters) * 100).toFixed(2)) : 0,
    }));
  },

  async getExecutiveVoterCounts({ partyCode, wardName, wardNo } = {}) {
    const chartSegments = [
      { key: 'green', label: 'Green', color: '#16a34a' },
      { key: 'yellow', label: 'Yellow', color: '#eab308' },
      { key: 'red', label: 'Red', color: '#ef4444' },
    ];

    const { matchedWards } = await this.resolvePartyWardsFilter({
      partyCode,
      wardName,
      wardNo,
    });

    if (matchedWards.length === 0) {
      return {
        totalVotersCount: 0,
        visitedVotersCount: 0,
        supportsPercent: 0,
        wardStatusCounts: [],
        chartSegments,
      };
    }

    const wardIds = matchedWards.map((w) => w.id);
    const [rows] = await pool.query(
      `SELECT
         w.id AS ward_id,
         w.ward_no,
         w.ward_name,
         w.ward_name_mr,
         COUNT(v.id) AS total_voters,
         COALESCE(SUM(CASE WHEN v.is_visited = 1 THEN 1 ELSE 0 END), 0) AS visited_voters,
         COALESCE(SUM(CASE WHEN v.color_code = 'green' THEN 1 ELSE 0 END), 0) AS green_count,
         COALESCE(SUM(CASE WHEN v.color_code = 'yellow' THEN 1 ELSE 0 END), 0) AS yellow_count,
         COALESCE(SUM(CASE WHEN v.color_code = 'red' THEN 1 ELSE 0 END), 0) AS red_count
       FROM wards w
       LEFT JOIN voters v ON v.ward_id = w.id
       WHERE w.id IN (${wardIds.map(() => '?').join(', ')})
       GROUP BY w.id
       ORDER BY CAST(NULLIF(REGEXP_REPLACE(w.ward_no, '[^0-9]', ''), '') AS UNSIGNED) ASC, w.ward_no ASC`,
      wardIds
    );

    let totalVotersCount = 0;
    let visitedVotersCount = 0;
    let totalGreenCount = 0;

    const wardStatusCounts = rows.map((row) => {
      totalVotersCount += Number(row.total_voters ?? 0);
      visitedVotersCount += Number(row.visited_voters ?? 0);
      const green = Number(row.green_count ?? 0);
      const yellow = Number(row.yellow_count ?? 0);
      const red = Number(row.red_count ?? 0);
      totalGreenCount += green;

      return {
        ward: row.ward_name,
        wardMr: row.ward_name_mr ?? null,
        wardNo: row.ward_no,
        wardName: row.ward_name,
        wardNameMr: row.ward_name_mr ?? null,
        green,
        yellow,
        red,
      };
    });

    const supportsPercent =
      visitedVotersCount > 0 ? Math.round((totalGreenCount / visitedVotersCount) * 100) : 0;

    return {
      totalVotersCount,
      visitedVotersCount,
      supportsPercent,
      wardStatusCounts,
      chartSegments,
    };
  },

  async getExecutiveAreaProgress({ partyCode, wardName, wardNo } = {}) {
    const cacheKey = `${String(partyCode || 'ALL').toUpperCase()}:areaProgress:${wardName || ''}:${wardNo || ''}`;
    const cached = getCachedValue(cacheKey);
    if (cached !== undefined) return cached;

    const { normalizedParty, matchedWards, isFiltered } = await this.resolvePartyWardsFilter({
      partyCode,
      wardName,
      wardNo,
    });

    if (isFiltered && matchedWards.length === 0) {
      return [];
    }

    const areaConditions = [];
    const areaParams = [];
    if (normalizedParty) {
      areaConditions.push('p.party_code = ?');
      areaParams.push(normalizedParty);
    }
    if (isFiltered && matchedWards.length > 0) {
      areaConditions.push(`v.ward_id IN (${matchedWards.map(() => '?').join(', ')})`);
      areaParams.push(...matchedWards.map((w) => w.id));
    }
    const areaWhere = areaConditions.length ? `WHERE ${areaConditions.join(' AND ')}` : '';

    const [rows] = await pool.query(
      `SELECT
         COALESCE(NULLIF(TRIM(v.area), ''), 'Unknown') AS area_name,
         COUNT(*) AS total_count,
         COALESCE(SUM(CASE WHEN v.is_visited = 1 THEN 1 ELSE 0 END), 0) AS visited_count
       FROM voters v
       LEFT JOIN parties p ON p.id = v.party_id
       ${areaWhere}
       GROUP BY area_name
       ORDER BY total_count DESC, area_name ASC
       LIMIT 50`,
      areaParams
    );

    return setCachedValue(cacheKey, rows.map((row) => {
      const totalCount = Number(row.total_count ?? 0);
      const visitedCount = Number(row.visited_count ?? 0);
      return {
        name: row.area_name,
        percentage: totalCount > 0 ? Math.round((visitedCount / totalCount) * 100) : 0,
        visitedCount,
        totalCount,
      };
    }));
  },

  /**
   * Idempotently seeds Party -> Wards -> Families -> Voters hierarchy inside a transaction.
   */
  async seedPartyHierarchy(parties, { reset = false } = {}) {
    const connection = await pool.getConnection();
    let partyCount = 0;
    let wardCount = 0;
    let boothCount = 0;
    let familyCount = 0;
    let voterCount = 0;

    try {
      await connection.beginTransaction();

      if (reset) {
        await connection.query('DELETE FROM voters');
        await connection.query('DELETE FROM families');
        await connection.query('DELETE FROM booths');
        await connection.query('DELETE FROM wards');
      }

      for (const party of parties) {
        const partyCode = normalizePartyCode(party.partyCode);
        await connection.query(
          `INSERT INTO parties (party_code, name, short_name, symbol, city, state)
           VALUES (?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE
             name = VALUES(name),
             short_name = VALUES(short_name),
             symbol = VALUES(symbol),
             city = VALUES(city),
             state = VALUES(state)`,
          [partyCode, party.name, party.shortName ?? null, party.symbol ?? null, party.city, party.state]
        );

        const [partyRows] = await connection.query('SELECT id FROM parties WHERE party_code = ? LIMIT 1', [
          partyCode,
        ]);
        const partyId = partyRows[0].id;
        partyCount += 1;

        for (const ward of party.wards) {
          const wardNo = normalizeWardNo(ward.wardNo);
          await connection.query(
            `INSERT INTO wards (
              party_id, ward_no, ward_name, polling_booth, constituency, city, state, pincode
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE
              ward_name = VALUES(ward_name),
              polling_booth = VALUES(polling_booth),
              constituency = VALUES(constituency),
              city = VALUES(city),
              state = VALUES(state),
              pincode = VALUES(pincode)`,
            [
              partyId,
              wardNo,
              ward.wardName,
              ward.pollingBooth,
              ward.constituency,
              ward.city,
              ward.state,
              ward.pincode,
            ]
          );

          const [wardRows] = await connection.query(
            'SELECT id FROM wards WHERE party_id = ? AND ward_no = ? LIMIT 1',
            [partyId, wardNo]
          );
          const wardId = wardRows[0].id;
          wardCount += 1;

          const wardBooths = new Map();
          let seqBoothNum = 1;

          for (const family of ward.families) {
            const boothName = (family.pollingBooth ?? ward.pollingBooth).trim();
            let boothId = wardBooths.get(boothName);

            if (!boothId) {
              const numMatch = boothName.match(/\(Booth\s+(\d+)\)/i);
              const boothNumber = numMatch ? numMatch[1] : String(seqBoothNum);
              seqBoothNum += 1;
              const partyTag = partyCode.replace(/^PTY-/, '');
              const boothCode = `BTH-${partyTag}-W${wardNo}-${boothNumber}`;

              await connection.query(
                `INSERT INTO booths (
                  party_id, ward_id, booth_code, booth_number, name, address, city, state, pincode
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON DUPLICATE KEY UPDATE
                  ward_id = VALUES(ward_id),
                  booth_number = VALUES(booth_number),
                  name = VALUES(name),
                  address = VALUES(address),
                  city = VALUES(city),
                  state = VALUES(state),
                  pincode = VALUES(pincode)`,
                [
                  partyId,
                  wardId,
                  boothCode,
                  boothNumber,
                  boothName,
                  family.addressLine ?? ward.wardName,
                  ward.city,
                  ward.state,
                  family.pincode ?? ward.pincode,
                ]
              );

              const [boothRows] = await connection.query(
                'SELECT id FROM booths WHERE party_id = ? AND booth_code = ? LIMIT 1',
                [partyId, boothCode]
              );
              boothId = boothRows[0].id;
              wardBooths.set(boothName, boothId);
              boothCount += 1;
            }

            await connection.query(
              `INSERT INTO families (
                party_id, ward_id, booth_id, family_code, head_name, house_no, address_line,
                ward_no, polling_booth, constituency, city, state, pincode
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON DUPLICATE KEY UPDATE
                party_id = VALUES(party_id),
                ward_id = VALUES(ward_id),
                booth_id = VALUES(booth_id),
                head_name = VALUES(head_name),
                house_no = VALUES(house_no),
                address_line = VALUES(address_line),
                ward_no = VALUES(ward_no),
                polling_booth = VALUES(polling_booth),
                constituency = VALUES(constituency),
                city = VALUES(city),
                state = VALUES(state),
                pincode = VALUES(pincode)`,
              [
                partyId,
                wardId,
                boothId,
                family.familyCode,
                family.headName,
                family.houseNo,
                family.addressLine,
                wardNo,
                boothName,
                ward.constituency,
                ward.city,
                ward.state,
                family.pincode ?? ward.pincode,
              ]
            );

            const [familyRows] = await connection.query(
              'SELECT id FROM families WHERE family_code = ? LIMIT 1',
              [family.familyCode]
            );
            const familyId = familyRows[0].id;
            familyCount += 1;

            for (const member of family.members) {
              const memberStatusInput = member.colorCode ?? member.status;
              const resolvedStatus =
                memberStatusInput !== undefined
                  ? resolveVoterColorStatus(memberStatusInput) ?? { ...DEFAULT_VOTER_STATUS }
                  : { ...DEFAULT_VOTER_STATUS };
              const isVisited =
                member.isVisited !== undefined
                  ? Boolean(member.isVisited)
                  : resolvedStatus.isVisited;

              await connection.query(
                `INSERT INTO voters (
                  party_id, ward_id, family_id, epic_number, full_name, relation_type,
                  relative_name, relationship_to_head, gender, age, date_of_birth, mobile,
                  part_number, serial_number, color_code, status, is_visited
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON DUPLICATE KEY UPDATE
                  party_id = VALUES(party_id),
                  ward_id = VALUES(ward_id),
                  family_id = VALUES(family_id),
                  full_name = VALUES(full_name),
                  relation_type = VALUES(relation_type),
                  relative_name = VALUES(relative_name),
                  relationship_to_head = VALUES(relationship_to_head),
                  gender = VALUES(gender),
                  age = VALUES(age),
                  date_of_birth = VALUES(date_of_birth),
                  mobile = VALUES(mobile),
                  part_number = VALUES(part_number),
                  serial_number = VALUES(serial_number),
                  color_code = VALUES(color_code),
                  status = VALUES(status),
                  is_visited = VALUES(is_visited)`,
                [
                  partyId,
                  wardId,
                  familyId,
                  member.epicNumber,
                  member.fullName,
                  member.relationType,
                  member.relativeName,
                  member.relationshipToHead,
                  member.gender,
                  member.age,
                  member.dateOfBirth,
                  member.mobile ?? null,
                  member.partNumber,
                  member.serialNumber,
                  resolvedStatus.colorCode,
                  resolvedStatus.status,
                  isVisited ? 1 : 0,
                ]
              );
              voterCount += 1;
            }
          }
        }
      }

      await connection.commit();
      return { partyCount, wardCount, boothCount, familyCount, voterCount };
    } catch (err) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }
  },

  async getDailyVisitTrend({ role, partyCode, startDate, endDate, executiveId } = {}) {
    const normalizedParty = normalizePartyCode(partyCode);
    const conditions = [];
    const params = [];

    if (role === 'pr_office_executive') {
      const istVisitedAtExpr = sqlIndianTimestampExpr('pov.visited_at');
      if (normalizedParty) {
        conditions.push('p.party_code = ?');
        params.push(normalizedParty);
      }
      if (executiveId !== undefined && executiveId !== null) {
        conditions.push('pov.executive_id = ?');
        params.push(executiveId);
      }
      if (startDate) {
        conditions.push(`${istVisitedAtExpr} >= ?`);
        params.push(`${startDate} 00:00:00`);
      }
      if (endDate) {
        conditions.push(`${istVisitedAtExpr} <= ?`);
        params.push(`${endDate} 23:59:59`);
      }

      const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const [rows] = await pool.query(
        `SELECT DAYOFWEEK(${istVisitedAtExpr}) AS day_num, COUNT(pov.id) AS count
         FROM pr_office_visits pov
         INNER JOIN voters v ON v.id = pov.voter_id
         LEFT JOIN parties p ON p.id = COALESCE(pov.party_id, v.party_id)
         ${whereClause}
         GROUP BY DAYOFWEEK(${istVisitedAtExpr})`,
        params
      );

      const rawCountsByDayNumber = new Map(
        rows.map((r) => [Number(r.day_num), Number(r.count ?? 0)])
      );
      return buildWeekdayTrendPayload({
        role,
        visitType: 'pr_office_visit',
        partyCode: normalizedParty,
        rawCountsByDayNumber,
      });
    }

    const istEventVisitedAtExpr = sqlIndianTimestampExpr('ev.visited_at');
    if (normalizedParty) {
      conditions.push('p.party_code = ?');
      params.push(normalizedParty);
    }
    if (startDate) {
      conditions.push(`${istEventVisitedAtExpr} >= ?`);
      params.push(`${startDate} 00:00:00`);
    }
    if (endDate) {
      conditions.push(`${istEventVisitedAtExpr} <= ?`);
      params.push(`${endDate} 23:59:59`);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const [rows] = await pool.query(
      `SELECT DAYOFWEEK(${istEventVisitedAtExpr}) AS day_num, COUNT(ev.id) AS count
       FROM event_visits ev
       INNER JOIN events e ON e.id = ev.event_id
       INNER JOIN voters v ON v.id = ev.voter_id
       LEFT JOIN parties p ON p.id = COALESCE(e.party_id, v.party_id)
       ${whereClause}
       GROUP BY DAYOFWEEK(${istEventVisitedAtExpr})`,
      params
    );

    const rawCountsByDayNumber = new Map(
      rows.map((r) => [Number(r.day_num), Number(r.count ?? 0)])
    );
    return buildWeekdayTrendPayload({
      role: role || 'event_executive',
      visitType: 'event_visit',
      partyCode: normalizedParty,
      rawCountsByDayNumber,
    });
  },

  async queryVisitsScroll({
    selectSql,
    fromSql,
    conditions = [],
    params = [],
    searchColumns = [],
    search,
    dateColumn,
    startDate,
    endDate,
    orderBy,
    page,
    offset,
    limit,
    mapRow,
  }) {
    const batch = resolveScrollBatch({ page, offset, limit });
    const allConditions = [...conditions];
    const allParams = [...params];

    if (startDate || endDate) {
      const istDateExpr = sqlIndianTimestampExpr(dateColumn);
      if (startDate) {
        allConditions.push(`${istDateExpr} >= ?`);
        allParams.push(`${startDate} 00:00:00`);
      }
      if (endDate) {
        allConditions.push(`${istDateExpr} <= ?`);
        allParams.push(`${endDate} 23:59:59`);
      }
    }
    if (search && searchColumns.length > 0) {
      const searchTerms = expandBilingualSearchTerms(search);
      const perTermClauses = [];
      for (const rawTerm of searchTerms) {
        const term = `%${escapeLikePattern(rawTerm)}%`;
        perTermClauses.push(`(${searchColumns.map((col) => `${col} LIKE ?`).join(' OR ')})`);
        for (let i = 0; i < searchColumns.length; i += 1) {
          allParams.push(term);
        }
      }
      if (perTermClauses.length > 0) {
        allConditions.push(`(${perTermClauses.join(' OR ')})`);
      }
    }

    const whereClause = allConditions.length ? `WHERE ${allConditions.join(' AND ')}` : '';
    const [countRows] = await pool.query(
      `SELECT COUNT(*) AS total ${fromSql} ${whereClause}`,
      allParams
    );
    const total = Number(countRows[0]?.total ?? 0);

    const [rows] = await pool.query(
      `SELECT ${selectSql}
       ${fromSql}
       ${whereClause}
       ORDER BY ${orderBy}
       LIMIT ? OFFSET ?`,
      [...allParams, batch.limit, batch.offset]
    );

    return {
      data: rows.map(mapRow),
      pagination: buildScrollPaginationMeta({
        ...batch,
        total,
        returnedCount: rows.length,
      }),
    };
  },

  async listPrOfficeVisitsScroll({
    partyCode,
    voterId,
    search,
    startDate,
    endDate,
    executiveId,
    page,
    offset,
    limit,
  } = {}) {
    const normalizedParty = normalizePartyCode(partyCode);
    const conditions = [];
    const params = [];

    if (normalizedParty) {
      conditions.push('p.party_code = ?');
      params.push(normalizedParty);
    }
    if (voterId !== undefined && voterId !== null) {
      conditions.push('pov.voter_id = ?');
      params.push(voterId);
    }
    if (executiveId !== undefined && executiveId !== null) {
      conditions.push('pov.executive_id = ?');
      params.push(executiveId);
    }

    return this.queryVisitsScroll({
      selectSql: `
        pov.id, pov.voter_id, pov.executive_id, pov.reason, pov.visited_at,
        p.party_code, v.epic_number, v.full_name, v.full_name_mr, v.mobile, v.gender, v.age,
        v.total_pr_visit_count, v.pr_visit_reasons,
        f.family_code, f.head_name, f.head_name_mr, f.address_line, f.address_line_mr, f.ward_no,
        w.ward_name, w.ward_name_mr, fe.name AS executive_name
      `,
      fromSql: `
        FROM pr_office_visits pov
        INNER JOIN voters v ON v.id = pov.voter_id
        INNER JOIN families f ON f.id = v.family_id
        LEFT JOIN parties p ON p.id = COALESCE(pov.party_id, v.party_id)
        LEFT JOIN wards w ON w.id = v.ward_id
        LEFT JOIN field_executives fe ON fe.id = pov.executive_id
      `,
      conditions,
      params,
      searchColumns: [
        "COALESCE(pov.reason, '')",
        'v.epic_number',
        'v.full_name',
        "COALESCE(v.full_name_mr, '')",
        "COALESCE(v.mobile, '')",
        'f.family_code',
        'f.address_line',
        "COALESCE(f.address_line_mr, '')",
        'f.ward_no',
        "COALESCE(w.ward_name, '')",
        "COALESCE(w.ward_name_mr, '')",
        "COALESCE(fe.name, '')",
      ],
      search,
      dateColumn: 'pov.visited_at',
      startDate,
      endDate,
      orderBy: 'pov.visited_at DESC, pov.id DESC',
      page,
      offset,
      limit,
      mapRow: (r) => ({
        id: r.id,
        voterId: r.voter_id,
        partyCode: r.party_code ?? null,
        epicNumber: r.epic_number,
        fullName: r.full_name,
        fullNameMr: r.full_name_mr ?? null,
        mobile: r.mobile ?? null,
        gender: r.gender,
        age: Number(r.age),
        wardNo: r.ward_no ?? null,
        wardName: r.ward_name ?? null,
        wardNameMr: r.ward_name_mr ?? null,
        familyCode: r.family_code ?? null,
        headName: r.head_name ?? null,
        headNameMr: r.head_name_mr ?? null,
        addressLine: r.address_line ?? null,
        addressLineMr: r.address_line_mr ?? null,
        reason: r.reason ?? null,
        total_pr_visit_count: Number(r.total_pr_visit_count ?? 0),
        pr_visit_reasons: parsePrVisitReasons(r.pr_visit_reasons),
        executiveId: r.executive_id ?? null,
        executiveName: r.executive_name ?? null,
        visitedAt: formatIndianDateTime(r.visited_at),
      }),
    });
  },

  async listEventVisitsScroll({
    partyCode,
    voterId,
    search,
    startDate,
    endDate,
    eventId,
    page,
    offset,
    limit,
  } = {}) {
    const normalizedParty = normalizePartyCode(partyCode);
    const conditions = [];
    const params = [];

    if (normalizedParty) {
      conditions.push('p.party_code = ?');
      params.push(normalizedParty);
    }
    if (voterId !== undefined && voterId !== null) {
      conditions.push('ev.voter_id = ?');
      params.push(voterId);
    }
    if (eventId !== undefined && eventId !== null) {
      conditions.push('ev.event_id = ?');
      params.push(eventId);
    }

    return this.queryVisitsScroll({
      selectSql: `
        ev.id, ev.event_id, ev.voter_id, ev.visited_at,
        e.event_name, e.place, e.location, e.event_date,
        p.party_code, v.epic_number, v.full_name, v.full_name_mr, v.mobile, v.gender, v.age,
        v.event_visit_count, v.visited_event_ids,
        f.family_code, f.head_name, f.head_name_mr, f.address_line, f.address_line_mr, f.ward_no,
        w.ward_name, w.ward_name_mr
      `,
      fromSql: `
        FROM event_visits ev
        INNER JOIN events e ON e.id = ev.event_id
        INNER JOIN voters v ON v.id = ev.voter_id
        INNER JOIN families f ON f.id = v.family_id
        LEFT JOIN parties p ON p.id = COALESCE(e.party_id, v.party_id)
        LEFT JOIN wards w ON w.id = v.ward_id
      `,
      conditions,
      params,
      searchColumns: [
        'e.event_name',
        "COALESCE(e.place, '')",
        "COALESCE(e.location, '')",
        'v.epic_number',
        'v.full_name',
        "COALESCE(v.full_name_mr, '')",
        "COALESCE(v.mobile, '')",
        'f.family_code',
        'f.address_line',
        "COALESCE(f.address_line_mr, '')",
        'f.ward_no',
        "COALESCE(w.ward_name, '')",
        "COALESCE(w.ward_name_mr, '')",
      ],
      search,
      dateColumn: 'ev.visited_at',
      startDate,
      endDate,
      orderBy: 'ev.visited_at DESC, ev.id DESC',
      page,
      offset,
      limit,
      mapRow: (r) => ({
        id: r.id,
        eventId: r.event_id,
        eventName: r.event_name,
        place: r.place ?? null,
        location: r.location ?? null,
        eventDate: formatIndianDateTime(r.event_date),
        voterId: r.voter_id,
        partyCode: r.party_code ?? null,
        epicNumber: r.epic_number,
        fullName: r.full_name,
        fullNameMr: r.full_name_mr ?? null,
        mobile: r.mobile ?? null,
        gender: r.gender,
        age: Number(r.age),
        wardNo: r.ward_no ?? null,
        wardName: r.ward_name ?? null,
        wardNameMr: r.ward_name_mr ?? null,
        familyCode: r.family_code ?? null,
        headName: r.head_name ?? null,
        headNameMr: r.head_name_mr ?? null,
        addressLine: r.address_line ?? null,
        addressLineMr: r.address_line_mr ?? null,
        event_visit_count: Number(r.event_visit_count ?? 0),
        visited_event_ids: parseVisitedEventIds(r.visited_event_ids),
        visitedAt: formatIndianDateTime(r.visited_at),
      }),
    });
  },
};
