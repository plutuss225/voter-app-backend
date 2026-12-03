import { pool } from '../config/db.js';
import {
  DEFAULT_VOTER_STATUS,
  buildStatusColorCounts,
  resolveVoterColorStatus,
} from '../constants/voterStatus.js';

export function normalizeWardNo(wardNo) {
  if (typeof wardNo !== 'string' && typeof wardNo !== 'number') return '';
  return String(wardNo).trim().replace(/^ward[\s-]*/i, '');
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
    createdAt: row.created_at ?? null,
  };
  if (counts.wardCount !== undefined) party.wardCount = Number(counts.wardCount);
  if (counts.familyCount !== undefined) party.familyCount = Number(counts.familyCount);
  if (counts.voterCount !== undefined) party.voterCount = Number(counts.voterCount);
  if (counts.votedCount !== undefined) party.votedCount = Number(counts.votedCount);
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
    pollingBooth: row.polling_booth,
    constituency: row.constituency,
    city: row.city,
    state: row.state,
    pincode: row.pincode,
    familyCount: Number(row.family_count ?? 0),
    voterCount: Number(row.voter_count ?? 0),
    votedCount: Number(row.voted_count ?? 0),
    createdAt: row.created_at ?? null,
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
    houseNo: row.house_no,
    addressLine: row.address_line,
    wardNo: row.ward_no,
    pollingBooth: row.polling_booth,
    constituency: row.constituency,
    city: row.city,
    state: row.state,
    pincode: row.pincode,
    createdAt: row.created_at ?? null,
  };
  if (memberCount !== undefined) {
    family.memberCount = Number(memberCount);
  }
  return family;
}

export function toPublicVoter(row) {
  if (!row) return null;
  const dob =
    row.date_of_birth instanceof Date
      ? row.date_of_birth.toISOString().slice(0, 10)
      : row.date_of_birth;

  const voter = {
    id: row.id,
    partyId: row.party_id ?? null,
    partyCode: row.party_code ?? null,
    wardId: row.ward_id ?? null,
    wardNo: row.ward_no ?? null,
    familyId: row.family_id,
    epicNumber: row.epic_number,
    fullName: row.full_name,
    relationType: row.relation_type,
    relativeName: row.relative_name,
    relationshipToHead: row.relationship_to_head,
    gender: row.gender,
    age: Number(row.age),
    dateOfBirth: dob,
    mobile: row.mobile ?? null,
    partNumber: row.part_number,
    serialNumber: Number(row.serial_number),
    colorCode: row.color_code ?? null,
    status: row.status ?? 'pending',
    hasVoted: Boolean(row.has_voted),
    isVisited: Boolean(row.is_visited),
    visitedByExecutiveId: row.visited_by_executive_id ?? null,
    visitedAt: row.visited_at ?? null,
    createdAt: row.created_at ?? null,
  };

  if (row.family_code !== undefined) {
    voter.family = {
      id: row.family_id,
      partyId: row.party_id ?? null,
      partyCode: row.party_code ?? null,
      wardId: row.ward_id ?? null,
      familyCode: row.family_code,
      headName: row.head_name,
      houseNo: row.house_no,
      addressLine: row.address_line,
      wardNo: row.ward_no,
      pollingBooth: row.polling_booth,
      constituency: row.constituency,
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
         COUNT(DISTINCT v.id) AS voter_count,
         COUNT(DISTINCT CASE WHEN v.has_voted = 1 THEN v.id END) AS voted_count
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
        votedCount: row.voted_count,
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
         COUNT(DISTINCT v.id) AS voter_count,
         COUNT(DISTINCT CASE WHEN v.has_voted = 1 THEN v.id END) AS voted_count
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
        votedCount: row.voted_count,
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

  buildWardQueryParts({ partyCode, wardNo, state, city, search, colorCode, status, hasVoted } = {}) {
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
        '(w.ward_no LIKE ? OR w.ward_name LIKE ? OR w.constituency LIKE ? OR w.polling_booth LIKE ? OR w.city LIKE ? OR w.state LIKE ? OR w.pincode LIKE ? OR p.party_code LIKE ?)'
      );
      params.push(term, term, term, term, term, term, term, term);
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
    if (hasVoted !== undefined) {
      voterJoinConditions.push('v.has_voted = ?');
      voterJoinParams.push(hasVoted ? 1 : 0);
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
         COUNT(DISTINCT v.id) AS voter_count,
         COUNT(DISTINCT CASE WHEN v.has_voted = 1 THEN v.id END) AS voted_count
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
         COUNT(DISTINCT v.id) AS voter_count,
         COUNT(DISTINCT CASE WHEN v.has_voted = 1 THEN v.id END) AS voted_count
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
    const hasVoterFilter = Boolean(filters.colorCode || filters.status || filters.hasVoted !== undefined);
    const boothExpr = hasVoterFilter
      ? "COUNT(DISTINCT CASE WHEN v.id IS NOT NULL THEN COALESCE(NULLIF(TRIM(f.polling_booth), ''), w.polling_booth) END)"
      : "COUNT(DISTINCT COALESCE(NULLIF(TRIM(f.polling_booth), ''), w.polling_booth))";

    const [wardRows] = await pool.query(
      `SELECT
         w.id,
         ${boothExpr} AS polling_booths,
         ${familyCountExpr} AS family_count,
         COUNT(DISTINCT v.id) AS voter_count,
         COUNT(DISTINCT CASE WHEN v.has_voted = 1 THEN v.id END) AS voted_count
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
    if (filters.colorCode) {
      voterConditions.push('v.color_code = ?');
      voterParams.push(filters.colorCode);
    }
    if (filters.status) {
      voterConditions.push('v.status = ?');
      voterParams.push(filters.status);
    }
    if (filters.hasVoted !== undefined) {
      voterConditions.push('v.has_voted = ?');
      voterParams.push(filters.hasVoted ? 1 : 0);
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

  async findWardByNo(wardNo, { partyCode, search, hasVoted, colorCode, status } = {}) {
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
         COUNT(DISTINCT v.id) AS voter_count,
         COUNT(DISTINCT CASE WHEN v.has_voted = 1 THEN v.id END) AS voted_count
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
      hasVoted,
      colorCode,
      status,
    });

    return {
      ...wardSummary,
      families,
      voters,
    };
  },

  async createWard(partyCode, { wardNo, wardName, pollingBooth, constituency, city, state, pincode }) {
    const party = await this.findPartyByCode(partyCode);
    if (!party) return null;

    const normalizedWard = normalizeWardNo(wardNo);
    await pool.query(
      `INSERT INTO wards (party_id, ward_no, ward_name, polling_booth, constituency, city, state, pincode)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [party.id, normalizedWard, wardName, pollingBooth, constituency, city, state, pincode]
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
            party_id, ward_id, family_code, head_name, house_no, address_line,
            ward_no, polling_booth, constituency, city, state, pincode
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            ward.partyId,
            ward.id,
            fam.familyCode.trim(),
            fam.headName.trim(),
            fam.houseNo.trim(),
            fam.addressLine.trim(),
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
          party_id, ward_id, family_id, epic_number, full_name, relation_type,
          relative_name, relationship_to_head, gender, age, date_of_birth,
          mobile, part_number, serial_number, color_code, status, has_voted,
          is_visited, visited_by_executive_id, visited_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          ward.partyId,
          ward.id,
          familyId,
          payload.epicNumber.trim().toUpperCase(),
          payload.fullName.trim(),
          payload.relationType ?? 'Father',
          payload.relativeName.trim(),
          payload.relationshipToHead?.trim() || 'Member',
          payload.gender,
          payload.age,
          payload.dateOfBirth,
          payload.mobile ?? null,
          payload.partNumber?.trim() || ward.wardNo,
          payload.serialNumber ?? 1,
          resolvedStatus.colorCode,
          resolvedStatus.status,
          payload.hasVoted ? 1 : 0,
          isVisited ? 1 : 0,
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
      conditions.push('(f.family_code LIKE ? OR f.head_name LIKE ? OR f.address_line LIKE ? OR f.constituency LIKE ?)');
      params.push(term, term, term, term);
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

  buildVoterQueryParts({
    partyCode,
    search,
    familyId,
    boothId,
    state,
    city,
    wardNo,
    hasVoted,
    colorCode,
    status,
  } = {}) {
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
        '(v.epic_number LIKE ? OR v.full_name LIKE ? OR v.relative_name LIKE ? OR v.mobile LIKE ? OR f.family_code LIKE ? OR f.address_line LIKE ? OR f.polling_booth LIKE ? OR f.ward_no LIKE ?)'
      );
      params.push(term, term, term, term, term, term, term, term);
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
    const normalizedWard = normalizeWardNo(wardNo);
    if (normalizedWard) {
      conditions.push('f.ward_no = ?');
      params.push(normalizedWard);
    }
    if (hasVoted !== undefined) {
      conditions.push('v.has_voted = ?');
      params.push(hasVoted ? 1 : 0);
    }
    if (colorCode) {
      conditions.push('v.color_code = ?');
      params.push(colorCode);
    }
    if (status) {
      conditions.push('v.status = ?');
      params.push(status);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const baseSql = `
      FROM voters v
      INNER JOIN families f ON f.id = v.family_id
      LEFT JOIN parties p ON p.id = v.party_id
      ${whereClause}
    `;

    return { baseSql, whereClause, baseParams: params };
  },

  async listVoters(filters = {}) {
    const { baseSql, baseParams } = this.buildVoterQueryParts(filters);
    const [rows] = await pool.query(
      `SELECT v.*, p.party_code, f.family_code, f.head_name, f.house_no, f.address_line,
              f.ward_no, f.polling_booth, f.constituency, f.city, f.state, f.pincode
       ${baseSql}
       ORDER BY f.id ASC, v.serial_number ASC, v.id ASC`,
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
      `SELECT v.*, p.party_code, f.family_code, f.head_name, f.house_no, f.address_line,
              f.ward_no, f.polling_booth, f.constituency, f.city, f.state, f.pincode
       ${baseSql}
       ORDER BY f.id ASC, v.serial_number ASC, v.id ASC
       LIMIT ? OFFSET ?`,
      [...baseParams, limit, offset]
    );

    return {
      data: rows.map(toPublicVoter),
      pagination: buildPaginationMeta(page, limit, total),
    };
  },

  async findVoterById(id) {
    const [rows] = await pool.query(
      `SELECT v.*, p.party_code, f.family_code, f.head_name, f.house_no, f.address_line,
              f.ward_no, f.polling_booth, f.constituency, f.city, f.state, f.pincode
       FROM voters v
       INNER JOIN families f ON f.id = v.family_id
       LEFT JOIN parties p ON p.id = v.party_id
       WHERE v.id = ?
       LIMIT 1`,
      [id]
    );
    return toPublicVoter(rows[0] ?? null);
  },

  async updateVoteStatus(id, hasVoted) {
    const [result] = await pool.query('UPDATE voters SET has_voted = ? WHERE id = ?', [hasVoted ? 1 : 0, id]);
    if (result.affectedRows === 0) return null;
    return this.findVoterById(id);
  },

  async updateColorStatus(id, { colorCode, status, isVisited, visitedByExecutiveId }) {
    const visitedFlag = isVisited !== undefined ? Boolean(isVisited) : status !== 'pending';
    let result;
    if (!visitedFlag) {
      [result] = await pool.query(
        'UPDATE voters SET color_code = ?, status = ?, is_visited = 0, visited_by_executive_id = NULL, visited_at = NULL WHERE id = ?',
        [colorCode ?? null, status, id]
      );
    } else if (visitedByExecutiveId !== undefined && visitedByExecutiveId !== null) {
      [result] = await pool.query(
        'UPDATE voters SET color_code = ?, status = ?, is_visited = 1, visited_by_executive_id = ?, visited_at = NOW() WHERE id = ?',
        [colorCode ?? null, status, visitedByExecutiveId, id]
      );
    } else {
      [result] = await pool.query(
        'UPDATE voters SET color_code = ?, status = ?, is_visited = 1, visited_at = COALESCE(visited_at, NOW()) WHERE id = ?',
        [colorCode ?? null, status, id]
      );
    }
    if (result.affectedRows === 0) return null;
    return this.findVoterById(id);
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
         COALESCE(SUM(CASE WHEN v.status = 'pending' THEN 1 ELSE 0 END), 0) AS pending_voters,
         COALESCE(SUM(CASE WHEN v.has_voted = 1 THEN 1 ELSE 0 END), 0) AS voted_count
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
      votedCount: Number(summary.voted_count ?? 0),
      counts,
      statusColors,
      byWard,
    };
  },

  async getReportStats(filters = {}) {
    const { baseSql, whereClause, baseParams } = this.buildVoterQueryParts(filters);
    const normalizedParty = normalizePartyCode(filters.partyCode);
    const normalizedWard = normalizeWardNo(filters.wardNo);

    const [summaryRows] = await pool.query(
      `SELECT
         COUNT(v.id) AS total_voters,
         COALESCE(SUM(CASE WHEN v.is_visited = 1 THEN 1 ELSE 0 END), 0) AS visited_voters,
         COALESCE(SUM(CASE WHEN v.status = 'pending' THEN 1 ELSE 0 END), 0) AS pending_voters
       ${baseSql}`,
      baseParams
    );

    let totalBooths = 0;
    if (filters.hasVoted !== undefined) {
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
      if (normalizedWard) {
        boothConditions.push('w.ward_no = ?');
        boothParams.push(normalizedWard);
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
                  part_number, serial_number, color_code, status, has_voted, is_visited
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
                  has_voted = VALUES(has_voted),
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
                  member.hasVoted ? 1 : 0,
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
};
