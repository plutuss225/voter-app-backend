import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';

const { createApp } = await import('../src/app.js');
const { DUMMY_PARTIES } = await import('../src/db/seedVoters.data.js');
const { normalizePartyCode, normalizeWardList, normalizeWardNo } = await import('../src/repositories/voter.repository.js');
const { DEFAULT_VOTER_STATUS, buildStatusColorCounts, buildVoterDistributionSegments, resolveVoterColorStatus } = await import('../src/constants/voterStatus.js');

function createInMemoryRepos() {
  const admins = [];
  let nextAdminId = 1;

  const parties = [];
  const wards = [];
  const families = [];
  const voters = [];
  let nextPartyId = 1;
  let nextWardId = 1;
  let nextFamilyId = 1;
  let nextVoterId = 1;

  for (const p of DUMMY_PARTIES) {
    const partyId = nextPartyId++;
    const partyRecord = {
      id: partyId,
      partyCode: normalizePartyCode(p.partyCode),
      name: p.name,
      shortName: p.shortName ?? null,
      symbol: p.symbol ?? null,
      city: p.city,
      state: p.state,
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    parties.push(partyRecord);

    for (const w of p.wards) {
      const wardId = nextWardId++;
      const wardRecord = {
        id: wardId,
        partyId,
        partyCode: partyRecord.partyCode,
        partyName: partyRecord.name,
        wardNo: normalizeWardNo(w.wardNo),
        wardName: w.wardName,
        pollingBooth: w.pollingBooth,
        constituency: w.constituency,
        city: w.city,
        state: w.state,
        pincode: w.pincode,
        createdAt: new Date().toISOString(),
      };
      wards.push(wardRecord);

      for (const fam of w.families) {
        const familyId = nextFamilyId++;
        const familyRecord = {
          id: familyId,
          partyId,
          partyCode: partyRecord.partyCode,
          wardId,
          familyCode: fam.familyCode,
          headName: fam.headName,
          houseNo: fam.houseNo,
          addressLine: fam.addressLine,
          wardNo: wardRecord.wardNo,
          pollingBooth: fam.pollingBooth ?? wardRecord.pollingBooth,
          constituency: wardRecord.constituency,
          city: wardRecord.city,
          state: wardRecord.state,
          pincode: fam.pincode ?? wardRecord.pincode,
          createdAt: new Date().toISOString(),
        };
        families.push(familyRecord);

        for (const member of fam.members) {
          const memberInput = member.colorCode ?? member.status;
          const resolvedStatus =
            memberInput !== undefined
              ? resolveVoterColorStatus(memberInput)
              : { ...DEFAULT_VOTER_STATUS };
          voters.push({
            id: nextVoterId++,
            partyId,
            partyCode: partyRecord.partyCode,
            wardId,
            wardNo: wardRecord.wardNo,
            familyId,
            epicNumber: member.epicNumber,
            fullName: member.fullName,
            relationType: member.relationType,
            relativeName: member.relativeName,
            relationshipToHead: member.relationshipToHead,
            gender: member.gender,
            age: member.age,
            dateOfBirth: member.dateOfBirth,
            mobile: member.mobile,
            partNumber: member.partNumber,
            serialNumber: member.serialNumber,
            colorCode: resolvedStatus.colorCode,
            status: resolvedStatus.status,
            isVisited: resolvedStatus.isVisited,
            total_pr_visit_count: resolvedStatus.isVisited ? 1 : 0,
            pr_visit_reasons: [],
            event_visit_count: 0,
            visited_event_ids: [],
            family: { ...familyRecord },
            createdAt: new Date().toISOString(),
          });
        }
      }
    }
  }

  const adminRepo = {
    async countAdmins() {
      return admins.length;
    },
    async findByEmail(email) {
      return admins.find((a) => a.email === email) ?? null;
    },
    async findById(id) {
      return admins.find((a) => a.id === id) ?? null;
    },
    async create({ partyId = null, name, email, passwordHash, role = 'admin' }) {
      const party = parties.find((p) => p.id === partyId) ?? null;
      const record = {
        id: nextAdminId++,
        party_id: partyId,
        party_code: party?.partyCode ?? null,
        party_name: party?.name ?? null,
        name,
        email,
        password_hash: passwordHash,
        role,
        is_active: 1,
        last_login_at: null,
        created_at: new Date().toISOString(),
      };
      admins.push(record);
      return {
        id: record.id,
        partyId: record.party_id,
        partyCode: record.party_code,
        partyName: record.party_name,
        name: record.name,
        email: record.email,
        role: record.role,
        isActive: true,
        lastLoginAt: null,
        createdAt: record.created_at,
      };
    },
    async updateLastLogin(id) {
      const a = admins.find((x) => x.id === id);
      if (a) a.last_login_at = new Date().toISOString();
    },
  };

  const fieldExecutives = [];
  let nextExecId = 1;
  const fieldExecRepo = {
    async findByEmail(email) {
      return fieldExecutives.find((e) => e.email === email) ?? null;
    },
    async findByPhone(phone) {
      return fieldExecutives.find((e) => e.phone === phone) ?? null;
    },
    async findById(id) {
      return fieldExecutives.find((e) => e.id === id) ?? null;
    },
    async create({ partyId, name, phone, email, passwordHash }) {
      const party = parties.find((p) => p.id === partyId);
      const record = {
        id: nextExecId++,
        party_id: partyId,
        party_code: party.partyCode,
        party_name: party.name,
        name,
        phone,
        email,
        password_hash: passwordHash,
        is_active: 1,
        last_login_at: null,
        created_at: new Date().toISOString(),
      };
      fieldExecutives.push(record);
      return {
        id: record.id,
        partyId: record.party_id,
        partyCode: record.party_code,
        partyName: record.party_name,
        name: record.name,
        phone: record.phone,
        email: record.email,
        isActive: true,
        status: 'active',
        lastLoginAt: null,
        createdAt: record.created_at,
      };
    },
    async updateLastLogin(id) {
      const e = fieldExecutives.find((x) => x.id === id);
      if (e) e.last_login_at = new Date().toISOString();
    },
    async listByPartyPaginated({ partyCode, search, isActive, page = 1, limit = 10 } = {}) {
      const code = normalizePartyCode(partyCode);
      const filtered = fieldExecutives.filter((e) => {
        if (code && e.party_code !== code) return false;
        if (isActive !== undefined && Boolean(e.is_active) !== isActive) return false;
        if (search) {
          const q = search.toLowerCase();
          return (
            e.name.toLowerCase().includes(q) ||
            e.email.toLowerCase().includes(q) ||
            e.phone.toLowerCase().includes(q) ||
            e.party_code.toLowerCase().includes(q)
          );
        }
        return true;
      });

      const mapped = filtered
        .map((e) => {
          const visited = voters.filter((v) => v.visitedByExecutiveId === e.id && v.isVisited);
          return {
            id: e.id,
            partyId: e.party_id,
            partyCode: e.party_code,
            partyName: e.party_name,
            name: e.name,
            phone: e.phone,
            email: e.email,
            isActive: Boolean(e.is_active),
            status: e.is_active ? 'active' : 'inactive',
            lastLoginAt: e.last_login_at,
            createdAt: e.created_at,
            visitedVotersCount: visited.length,
            supportiveVotersCount: visited.filter((v) => v.colorCode === 'green').length,
          };
        })
        .sort((a, b) => b.visitedVotersCount - a.visitedVotersCount || a.id - b.id);

      const total = mapped.length;
      const totalPages = Math.ceil(total / limit);
      const offset = (page - 1) * limit;
      return {
        data: mapped.slice(offset, offset + limit),
        pagination: {
          page,
          limit,
          total,
          totalPages,
          hasNextPage: page < totalPages,
          hasPrevPage: page > 1,
        },
      };
    },
    async findDetailsWithVisits(id) {
      const e = fieldExecutives.find((x) => x.id === id);
      if (!e) return null;

      const visited = voters
        .filter((v) => v.visitedByExecutiveId === e.id && v.isVisited)
        .sort((a, b) => b.id - a.id);
      const partyTotalVoters = voters.filter((v) => v.partyId === e.party_id).length;
      const rawMap = new Map();
      for (const v of visited) {
        const key = v.colorCode ?? 'pending';
        rawMap.set(key, (rawMap.get(key) ?? 0) + 1);
      }

      const { counts, statusColors } = buildStatusColorCounts(rawMap, visited.length);
      return {
        id: e.id,
        partyId: e.party_id,
        partyCode: e.party_code,
        partyName: e.party_name,
        name: e.name,
        phone: e.phone,
        email: e.email,
        isActive: Boolean(e.is_active),
        status: e.is_active ? 'active' : 'inactive',
        lastLoginAt: e.last_login_at,
        createdAt: e.created_at,
        visitedVotersCount: visited.length,
        supportiveVotersCount: counts.green,
        visitStats: {
          totalVisited: visited.length,
          partyTotalVoters,
          visitPercentage:
            partyTotalVoters > 0
              ? Number(((visited.length / partyTotalVoters) * 100).toFixed(2))
              : 0,
          counts,
          statusColors,
        },
        visitedVoters: visited,
      };
    },
  };

  const withPartyCounts = (p) => {
    const pWards = wards.filter((w) => w.partyId === p.id);
    const pFamilies = families.filter((f) => f.partyId === p.id);
    const pVoters = voters.filter((v) => v.partyId === p.id);
    return {
      ...p,
      wardCount: pWards.length,
      familyCount: pFamilies.length,
      voterCount: pVoters.length,
    };
  };

  const withWardCounts = (w) => {
    const wFamilies = families.filter((f) => f.wardId === w.id);
    const wVoters = voters.filter((v) => v.wardId === w.id);
    return {
      ...w,
      familyCount: wFamilies.length,
      voterCount: wVoters.length,
    };
  };

  const voterRepo = {
    async listParties({ search, state, city } = {}) {
      return parties
        .filter((p) => {
          if (state && p.state !== state) return false;
          if (city && p.city !== city) return false;
          if (search) {
            const q = search.toLowerCase();
            return (
              p.partyCode.toLowerCase().includes(q) ||
              p.name.toLowerCase().includes(q) ||
              (p.shortName && p.shortName.toLowerCase().includes(q))
            );
          }
          return true;
        })
        .map(withPartyCounts);
    },
    async findPartyByCode(partyCode) {
      const code = normalizePartyCode(partyCode);
      const party = parties.find((p) => p.partyCode === code);
      if (!party) return null;
      return {
        ...withPartyCounts(party),
        wards: await this.listWards({ partyCode: code }),
      };
    },
    async createParty({ partyCode, name, shortName = null, symbol = null, city, state }) {
      const code = normalizePartyCode(partyCode);
      const record = {
        id: nextPartyId++,
        partyCode: code,
        name,
        shortName,
        symbol,
        city,
        state,
        isActive: true,
        createdAt: new Date().toISOString(),
      };
      parties.push(record);
      return this.findPartyByCode(code);
    },
    async listWards({ partyCode, wardNo, state, city, search, colorCode, status } = {}) {
      const code = normalizePartyCode(partyCode);
      const normalizedWard = normalizeWardNo(wardNo);
      const hasVoterFilter = Boolean(colorCode || status);

      return wards
        .filter((w) => {
          if (code && w.partyCode !== code) return false;
          if (normalizedWard && w.wardNo !== normalizedWard) return false;
          if (state && w.state !== state) return false;
          if (city && w.city !== city) return false;
          if (search) {
            const q = search.toLowerCase();
            const matchesWard =
              w.wardNo.toLowerCase().includes(q) ||
              w.wardName.toLowerCase().includes(q) ||
              w.constituency.toLowerCase().includes(q) ||
              w.pollingBooth.toLowerCase().includes(q) ||
              w.city.toLowerCase().includes(q) ||
              w.state.toLowerCase().includes(q) ||
              w.pincode.toLowerCase().includes(q) ||
              w.partyCode.toLowerCase().includes(q);
            if (!matchesWard) return false;
          }
          return true;
        })
        .map((w) => {
          const matchingVoters = voters.filter((v) => {
            if (v.wardId !== w.id) return false;
            if (colorCode && v.colorCode !== colorCode) return false;
            if (status && v.status !== status) return false;
            return true;
          });
          const matchingFamilyIds = new Set(matchingVoters.map((v) => v.familyId));
          const allFamilies = families.filter((f) => f.wardId === w.id);
          return {
            ...w,
            familyCount: hasVoterFilter ? matchingFamilyIds.size : allFamilies.length,
            voterCount: matchingVoters.length,
          };
        })
        .filter((w) => !hasVoterFilter || w.voterCount > 0);
    },
    async listWardsPaginated({ page = 1, limit = 10, ...filters } = {}) {
      const all = await this.listWards(filters);
      const total = all.length;
      const totalPages = Math.ceil(total / limit);
      const offset = (page - 1) * limit;
      return {
        data: all.slice(offset, offset + limit),
        pagination: {
          page,
          limit,
          total,
          totalPages,
          hasNextPage: page < totalPages,
          hasPrevPage: page > 1,
        },
      };
    },
    async getWardStats(filters = {}) {
      const matchedWards = await this.listWards(filters);
      if (matchedWards.length === 0) {
        return {
          totalWards: 0,
          totalPollingBooths: 0,
          listedVotersCount: 0,
          totalFamilies: 0,
          statusBreakdown: [],
        };
      }

      const wardIds = new Set(matchedWards.map((w) => w.id));
      const matchedVoters = voters.filter((v) => {
        if (!wardIds.has(v.wardId)) return false;
        if (filters.colorCode && v.colorCode !== filters.colorCode) return false;
        if (filters.status && v.status !== filters.status) return false;
        return true;
      });

      const hasVoterFilter = Boolean(filters.colorCode || filters.status);
      const booths = new Set();
      if (hasVoterFilter) {
        for (const v of matchedVoters) {
          const fam = families.find((f) => f.id === v.familyId);
          const ward = wards.find((w) => w.id === v.wardId);
          const booth = fam?.pollingBooth?.trim() || ward?.pollingBooth?.trim();
          if (booth) booths.add(booth);
        }
      } else {
        for (const w of matchedWards) {
          const wardFams = families.filter((f) => f.wardId === w.id);
          if (wardFams.length === 0 && w.pollingBooth?.trim()) {
            booths.add(w.pollingBooth.trim());
          } else {
            for (const f of wardFams) {
              const booth = f.pollingBooth?.trim() || w.pollingBooth?.trim();
              if (booth) booths.add(booth);
            }
          }
        }
      }

      const breakdownMap = new Map();
      for (const v of matchedVoters) {
        const key = `${v.colorCode}:${v.status}`;
        const existing = breakdownMap.get(key) ?? {
          colorCode: v.colorCode,
          status: v.status,
          count: 0,
        };
        existing.count += 1;
        breakdownMap.set(key, existing);
      }

      return {
        totalWards: matchedWards.length,
        totalPollingBooths: booths.size,
        listedVotersCount: matchedWards.reduce((sum, w) => sum + w.voterCount, 0),
        totalFamilies: matchedWards.reduce((sum, w) => sum + w.familyCount, 0),
        statusBreakdown: Array.from(breakdownMap.values()).sort((a, b) => b.count - a.count),
      };
    },
    async findWardByNo(wardNo, { partyCode, search, colorCode, status } = {}) {
      const normalized = normalizeWardNo(wardNo);
      const code = normalizePartyCode(partyCode);
      const ward = wards.find((w) => w.wardNo === normalized && (!code || w.partyCode === code));
      if (!ward) return null;
      const wardFamilies = await this.listFamilies({ partyCode: ward.partyCode, wardNo: normalized });
      const filteredVoters = await this.listVoters({
        partyCode: ward.partyCode,
        wardNo: normalized,
        search,
        colorCode,
        status,
      });
      return {
        ...withWardCounts(ward),
        families: wardFamilies,
        voters: filteredVoters,
      };
    },
    async createWard(partyCode, { wardNo, wardName, pollingBooth, constituency, city, state, pincode }) {
      const party = await this.findPartyByCode(partyCode);
      if (!party) return null;
      const normalized = normalizeWardNo(wardNo);
      const record = {
        id: nextWardId++,
        partyId: party.id,
        partyCode: party.partyCode,
        partyName: party.name,
        wardNo: normalized,
        wardName,
        pollingBooth,
        constituency,
        city,
        state,
        pincode,
        createdAt: new Date().toISOString(),
      };
      wards.push(record);
      return this.findWardByNo(normalized, { partyCode: party.partyCode });
    },
    async createVoterInWard(partyCode, wardNo, payload) {
      const ward = await this.findWardByNo(wardNo, { partyCode });
      if (!ward) return { error: 'Ward not found for this party', statusCode: 404 };

      let familyRecord = payload.familyId
        ? families.find((f) => f.id === payload.familyId && f.wardId === ward.id)
        : payload.familyCode
          ? families.find((f) => f.familyCode === payload.familyCode && f.wardId === ward.id)
          : null;

      if (!familyRecord) {
        if (!payload.family) {
          return {
            error: 'Provide an existing familyId/familyCode in this ward or a family object to create one',
            statusCode: 400,
          };
        }
        familyRecord = {
          id: nextFamilyId++,
          partyId: ward.partyId,
          partyCode: ward.partyCode,
          wardId: ward.id,
          familyCode: payload.family.familyCode,
          headName: payload.family.headName,
          houseNo: payload.family.houseNo,
          addressLine: payload.family.addressLine,
          wardNo: ward.wardNo,
          pollingBooth: payload.family.pollingBooth ?? ward.pollingBooth,
          constituency: ward.constituency,
          city: ward.city,
          state: ward.state,
          pincode: payload.family.pincode ?? ward.pincode,
          createdAt: new Date().toISOString(),
        };
        families.push(familyRecord);
      }

      const statusInput = payload.colorCode ?? payload.status;
      const resolvedStatus =
        statusInput !== undefined ? resolveVoterColorStatus(statusInput) : { ...DEFAULT_VOTER_STATUS };
      const voter = {
        id: nextVoterId++,
        partyId: ward.partyId,
        partyCode: ward.partyCode,
        wardId: ward.id,
        wardNo: ward.wardNo,
        familyId: familyRecord.id,
        epicNumber: payload.epicNumber.trim().toUpperCase(),
        fullName: payload.fullName.trim(),
        relationType: payload.relationType ?? 'Father',
        relativeName: payload.relativeName.trim(),
        relationshipToHead: payload.relationshipToHead ?? 'Member',
        gender: payload.gender,
        age: payload.age,
        dateOfBirth: payload.dateOfBirth,
        mobile: payload.mobile ?? null,
        partNumber: payload.partNumber ?? ward.wardNo,
        serialNumber: payload.serialNumber ?? 1,
        colorCode: resolvedStatus.colorCode,
        status: resolvedStatus.status,
        isVisited: resolvedStatus.isVisited,
        family: { ...familyRecord },
        createdAt: new Date().toISOString(),
      };
      voters.push(voter);
      return { voter, statusCode: 201 };
    },
    async listFamilies({ partyCode, search, state, city, wardNo } = {}) {
      const normalizedWard = normalizeWardNo(wardNo);
      const code = normalizePartyCode(partyCode);
      return families
        .filter((f) => {
          if (code && f.partyCode !== code) return false;
          if (state && f.state !== state) return false;
          if (city && f.city !== city) return false;
          if (normalizedWard && f.wardNo !== normalizedWard) return false;
          if (search) {
            const q = search.toLowerCase();
            return (
              f.familyCode.toLowerCase().includes(q) ||
              f.headName.toLowerCase().includes(q) ||
              f.addressLine.toLowerCase().includes(q) ||
              f.constituency.toLowerCase().includes(q)
            );
          }
          return true;
        })
        .map((f) => ({
          ...f,
          memberCount: voters.filter((v) => v.familyId === f.id).length,
        }));
    },
    async findFamilyById(id) {
      const family = families.find((f) => f.id === id);
      if (!family) return null;
      const members = voters.filter((v) => v.familyId === id);
      return { ...family, memberCount: members.length, members };
    },
    async listVoters({ partyCode, search, familyId, state, city, wardNo, colorCode, status } = {}) {
      const normalizedWard = normalizeWardNo(wardNo);
      const code = normalizePartyCode(partyCode);
      return voters.filter((v) => {
        if (code && v.partyCode !== code) return false;
        if (familyId !== undefined && v.familyId !== familyId) return false;
        if (state && v.family.state !== state) return false;
        if (city && v.family.city !== city) return false;
        if (normalizedWard && v.family.wardNo !== normalizedWard) return false;
        if (colorCode && v.colorCode !== colorCode) return false;
        if (status && v.status !== status) return false;
        if (search) {
          const q = search.toLowerCase();
          return (
            v.epicNumber.toLowerCase().includes(q) ||
            v.fullName.toLowerCase().includes(q) ||
            v.relativeName.toLowerCase().includes(q) ||
            (v.mobile && v.mobile.toLowerCase().includes(q)) ||
            v.family.familyCode.toLowerCase().includes(q) ||
            v.family.addressLine.toLowerCase().includes(q) ||
            v.family.pollingBooth.toLowerCase().includes(q) ||
            v.family.wardNo.toLowerCase().includes(q)
          );
        }
        return true;
      });
    },
    async listVotersPaginated({ page = 1, limit = 10, ...filters } = {}) {
      const all = await this.listVoters(filters);
      const total = all.length;
      const totalPages = Math.ceil(total / limit);
      const offset = (page - 1) * limit;
      return {
        data: all.slice(offset, offset + limit),
        pagination: {
          page,
          limit,
          total,
          totalPages,
          hasNextPage: page < totalPages,
          hasPrevPage: page > 1,
        },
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
      const all = await this.listVoters({ partyCode, search, wardNo, wardNos });
      const filtered = all
        .filter((v) =>
          isEvent ? (v.event_visit_count ?? 0) > 0 : (v.total_pr_visit_count ?? 0) > 0,
        )
        .sort((a, b) =>
          isEvent
            ? (b.event_visit_count ?? 0) - (a.event_visit_count ?? 0) || b.id - a.id
            : (b.total_pr_visit_count ?? 0) - (a.total_pr_visit_count ?? 0) || b.id - a.id,
        );
      const total = filtered.length;
      const totalPages = Math.ceil(total / limit);
      const offset = (page - 1) * limit;
      return {
        data: filtered.slice(offset, offset + limit),
        pagination: {
          page,
          limit,
          total,
          totalPages,
          hasNextPage: page < totalPages,
          hasPrevPage: page > 1,
        },
      };
    },
    async findVoterById(id) {
      return voters.find((v) => v.id === id) ?? null;
    },
    async findVoterByEpic(epicNumber) {
      const norm = typeof epicNumber === 'string' ? epicNumber.trim().toUpperCase() : '';
      return voters.find((v) => v.epicNumber === norm) ?? null;
    },
    async updateColorStatus(
      id,
      { colorCode, status, isVisited, visitedByExecutiveId, applyToFamily = false }
    ) {
      const voter = voters.find((v) => v.id === id);
      if (!voter) return null;

      const targets = applyToFamily
        ? voters.filter((v) => v.familyId === voter.familyId)
        : [voter];

      for (const target of targets) {
        target.colorCode = colorCode ?? null;
        target.status = status;
        target.isVisited = isVisited !== undefined ? Boolean(isVisited) : status !== 'pending';
        if (!target.isVisited) {
          target.visitedByExecutiveId = null;
          target.visitedAt = null;
        } else if (visitedByExecutiveId !== undefined && visitedByExecutiveId !== null) {
          target.visitedByExecutiveId = visitedByExecutiveId;
          target.visitedAt = new Date().toISOString();
          target.total_pr_visit_count = (target.total_pr_visit_count ?? 0) + 1;
        } else if (!target.visitedAt) {
          target.visitedAt = new Date().toISOString();
        }
      }

      if (!applyToFamily) return voter;
      const family = families.find((f) => f.id === voter.familyId);
      const members = voters.filter((v) => v.familyId === voter.familyId);
      return {
        ...voter,
        family: family ? { ...family, memberCount: members.length, members } : voter.family,
      };
    },
    async getStatusColorReport(filters = {}) {
      const code = normalizePartyCode(filters.partyCode);
      const wardList = normalizeWardList(filters.wardNos ?? filters.wardNo);
      const matched = voters.filter((v) => {
        if (code && v.partyCode !== code) return false;
        if (wardList.length && !wardList.includes(v.family.wardNo)) return false;
        const effectiveDate = String(v.visitedAt ?? v.createdAt).slice(0, 10);
        if (filters.startDate && effectiveDate < filters.startDate) return false;
        if (filters.endDate && effectiveDate > filters.endDate) return false;
        if (filters.boothId !== undefined && v.family.boothId !== filters.boothId) return false;
        if (filters.state && v.family.state !== filters.state) return false;
        if (filters.city && v.family.city !== filters.city) return false;
        return true;
      });

      const rawMap = new Map();
      let visitedVoters = 0;
      let pendingVoters = 0;
      const wardGroups = new Map();

      for (const v of matched) {
        const key = v.colorCode ?? 'pending';
        rawMap.set(key, (rawMap.get(key) ?? 0) + 1);
        if (v.isVisited) visitedVoters += 1;
        else pendingVoters += 1;

        const wKey = `${v.partyCode ?? ''}:${v.family.wardNo}`;
        if (!wardGroups.has(wKey)) {
          const wardMeta = wards.find(
            (w) => w.partyCode === v.partyCode && w.wardNo === v.family.wardNo,
          );
          wardGroups.set(wKey, {
            partyCode: v.partyCode ?? null,
            wardNo: v.family.wardNo,
            wardName: wardMeta?.wardName ?? null,
            totalVoters: 0,
            visitedVoters: 0,
            pendingVoters: 0,
            rawMap: new Map(),
          });
        }
        const g = wardGroups.get(wKey);
        g.totalVoters += 1;
        if (v.isVisited) g.visitedVoters += 1;
        else g.pendingVoters += 1;
        g.rawMap.set(key, (g.rawMap.get(key) ?? 0) + 1);
      }

      const { counts, statusColors } = buildStatusColorCounts(rawMap, matched.length);
      const byWard = Array.from(wardGroups.values()).map((g) => ({
        partyCode: g.partyCode,
        wardNo: g.wardNo,
        wardName: g.wardName,
        totalVoters: g.totalVoters,
        visitedVoters: g.visitedVoters,
        pendingVoters: g.pendingVoters,
        counts: buildStatusColorCounts(g.rawMap, g.totalVoters).counts,
      }));

      return {
        partyCode: code || null,
        totalVoters: matched.length,
        visitedVoters,
        pendingVoters,
        counts,
        statusColors,
        byWard,
      };
    },
    async getReportStats(filters = {}) {
      const code = normalizePartyCode(filters.partyCode);
      const wardList = normalizeWardList(filters.wardNos ?? filters.wardNo);
      const matched = voters.filter((v) => {
        if (code && v.partyCode !== code) return false;
        if (wardList.length && !wardList.includes(v.family.wardNo)) return false;
        const effectiveDate = String(v.visitedAt ?? v.createdAt).slice(0, 10);
        if (filters.startDate && effectiveDate < filters.startDate) return false;
        if (filters.endDate && effectiveDate > filters.endDate) return false;
        if (filters.boothId !== undefined && v.family.boothId !== filters.boothId) return false;
        if (filters.state && v.family.state !== filters.state) return false;
        if (filters.city && v.family.city !== filters.city) return false;
        return true;
      });

      const visitedVoters = matched.filter((v) => v.isVisited).length;
      const pendingVoters = matched.filter((v) => v.status === 'pending').length;
      const boothNames = new Set(
        matched.map((v) => v.family.pollingBooth).filter(Boolean),
      );

      return {
        partyCode: code || null,
        totalVoters: matched.length,
        visitedVoters,
        pendingVoters,
        totalBooths: boothNames.size,
      };
    },
    async getDashboardStats({ partyCode } = {}) {
      const code = normalizePartyCode(partyCode);
      const matchedWards = wards.filter((w) => !code || w.partyCode === code);
      const matchedVoters = voters.filter((v) => !code || v.partyCode === code);
      const boothNames = new Set(
        matchedVoters.map((v) => v.family.pollingBooth).filter(Boolean),
      );
      return {
        partyCode: code || null,
        totalVoters: matchedVoters.length,
        totalWards: matchedWards.length,
        totalBooths: boothNames.size,
      };
    },
    async getDashboardWards({ partyCode, search, zone } = {}) {
      const code = normalizePartyCode(partyCode);
      const matchedWards = wards.filter((w) => !code || w.partyCode === code);
      const zones = ['Zone A', 'Zone B', 'Zone C', 'Zone D'];
      const partyIdxMap = new Map();

      let mapped = matchedWards.map((w) => {
        const idx = partyIdxMap.get(w.partyId) ?? 0;
        partyIdxMap.set(w.partyId, idx + 1);
        const wVoters = voters.filter((v) => v.wardId === w.id);
        const totalElectors = wVoters.length;
        const pendingBloAudit = wVoters.filter((v) => v.status === 'pending').length;
        const boothSet = new Set(wVoters.map((v) => v.family.pollingBooth).filter(Boolean));
        const boothsCount = boothSet.size || 1;
        const execNames = fieldExecutives
          .filter((fe) => fe.party_id === w.partyId && fe.is_active)
          .map((fe) => fe.name);

        return {
          id: w.id,
          wardNo: w.wardNo,
          name: w.wardName,
          zone: zones[Math.floor(idx / 8) % zones.length],
          totalElectors,
          pendingBloAudit,
          boothsCount,
          amfCompliantBooths: boothsCount,
          slaCompliance:
            totalElectors > 0
              ? Number((((totalElectors - pendingBloAudit) / totalElectors) * 100).toFixed(1))
              : 100,
          eroOfficer: execNames.length > 0 ? execNames[idx % execNames.length] : w.partyName,
        };
      });

      if (zone) {
        const z = zone.trim().toLowerCase();
        mapped = mapped.filter((w) => w.zone.toLowerCase() === z);
      }
      if (search) {
        const q = search.trim().toLowerCase();
        mapped = mapped.filter(
          (w) =>
            w.name.toLowerCase().includes(q) ||
            w.wardNo.toLowerCase().includes(q) ||
            w.eroOfficer.toLowerCase().includes(q),
        );
      }
      return mapped;
    },
    async getDashboardWardVerificationChart({ partyCode, search, zone } = {}) {
      const wardList = await this.getDashboardWards({ partyCode, search, zone });
      const wardsWithChartFields = wardList.map((w) => {
        const wardNoStr = String(w.wardNo ?? w.id).trim();
        const code = /^w-/i.test(wardNoStr)
          ? wardNoStr.toUpperCase()
          : /^\d+$/.test(wardNoStr)
            ? `W-${wardNoStr.padStart(2, '0')}`
            : `W-${wardNoStr}`;
        return {
          id: w.id,
          wardNo: wardNoStr,
          code,
          name: w.name,
          zone: w.zone,
          totalElectors: w.totalElectors,
          verifiedRoll: Math.max(0, w.totalElectors - w.pendingBloAudit),
          pendingBloAudit: w.pendingBloAudit,
          slaCompliance: w.slaCompliance,
          eroOfficer: w.eroOfficer,
        };
      });
      return {
        partyCode: normalizePartyCode(partyCode) || null,
        totalWards: wardsWithChartFields.length,
        wards: wardsWithChartFields,
      };
    },
    async getDashboardVoterDistribution({ partyCode, wardNo, wardNos } = {}) {
      const code = normalizePartyCode(partyCode);
      const wardList = normalizeWardList(wardNos ?? wardNo);
      const matched = voters.filter((v) => {
        if (code && v.partyCode !== code) return false;
        if (wardList.length && !wardList.includes(v.family.wardNo)) return false;
        return true;
      });
      const rawMap = new Map();
      for (const v of matched) {
        const key = v.colorCode ?? 'pending';
        rawMap.set(key, (rawMap.get(key) ?? 0) + 1);
      }
      return buildVoterDistributionSegments(rawMap);
    },
  };

  return { adminRepo, voterRepo, fieldExecRepo };
}

let server;
let baseUrl;

describe('Party -> Wards -> Families & Voters API', () => {
  before(async () => {
    const { adminRepo, voterRepo, fieldExecRepo } = createInMemoryRepos();
    const eventVisits = new Set();
    const eventRepo = {
      async findById(id) {
        if (id === 1) return { id: 1, partyCode: 'PTY-DL-01', eventName: 'Sabha', place: 'Hall', location: 'Ward 24' };
        return null;
      },
      async listPaginated({ page = 1, limit = 10 } = {}) {
        return { data: [], pagination: { page, limit, total: 0, totalPages: 1 } };
      },
      async findImageById() {
        return null;
      },
      async markEventVisited(eventId, voterId) {
        const key = `${eventId}:${voterId}`;
        const isNew = !eventVisits.has(key);
        eventVisits.add(key);
        const voter = await voterRepo.findVoterById(voterId);
        if (voter) {
          if (!Array.isArray(voter.visited_event_ids)) voter.visited_event_ids = [];
          if (!voter.visited_event_ids.includes(eventId)) {
            voter.visited_event_ids.push(eventId);
          }
          if (isNew) {
            voter.event_visit_count = (voter.event_visit_count ?? 0) + 1;
          }
        }
        return {
          eventId,
          voterId,
          isVisited: true,
          visitedAt: new Date().toISOString(),
          event_visit_count: voter?.event_visit_count ?? 1,
          visited_event_ids: voter?.visited_event_ids ?? [eventId],
        };
      },
    };
    const app = createApp({ adminRepo, voterRepo, fieldExecRepo, eventRepo });

    await new Promise((resolve) => {
      server = app.listen(0, () => {
        const address = server.address();
        baseUrl = `http://127.0.0.1:${address.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('supports Party -> Wards -> Voters read flow including 20 people in PTY-DL-01 Ward 24', async () => {
    // Unauthenticated reads of party/ward/voter/family PII must return 401
    assert.equal((await fetch(`${baseUrl}/api/parties`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/voters`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/families`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/wards`)).status, 401);

    await fetch(`${baseUrl}/api/admin/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@voterapp.com', password: 'Password123!' }),
    });
    const loginRes = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@voterapp.com', password: 'Password123!' }),
    });
    const { token } = await loginRes.json();
    const authHeaders = { Authorization: `Bearer ${token}` };

    const partiesRes = await fetch(`${baseUrl}/api/parties`, { headers: authHeaders });
    assert.equal(partiesRes.status, 200);
    const parties = await partiesRes.json();
    assert.equal(parties.length, 3);
    const delhiParty = parties.find((p) => p.partyCode === 'PTY-DL-01');
    assert.equal(delhiParty.wardCount, 2);
    assert.equal(delhiParty.voterCount, 24);

    const partyDetailRes = await fetch(`${baseUrl}/api/parties/PTY-DL-01`, { headers: authHeaders });
    assert.equal(partyDetailRes.status, 200);
    const partyDetail = await partyDetailRes.json();
    assert.equal(partyDetail.wards.length, 2);

    const ward24Res = await fetch(`${baseUrl}/api/parties/PTY-DL-01/wards/24`, { headers: authHeaders });
    assert.equal(ward24Res.status, 200);
    const ward24 = await ward24Res.json();
    assert.equal(ward24.partyCode, 'PTY-DL-01');
    assert.equal(ward24.families.length, 5);
    assert.equal(ward24.voters.length, 20);

    const ward24VotersRes = await fetch(`${baseUrl}/api/parties/PTY-DL-01/wards/Ward-24/voters`, {
      headers: authHeaders,
    });
    assert.equal(ward24VotersRes.status, 200);
    const ward24Voters = await ward24VotersRes.json();
    assert.equal(ward24Voters.length, 20);
  });

  it('allows admin to create party, add ward, and add voter with color status under ward', async () => {
    const loginRes = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@voterapp.com', password: 'Password123!' }),
    });
    const { token } = await loginRes.json();

    // Create party
    const createPartyRes = await fetch(`${baseUrl}/api/parties`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        partyCode: 'pty-ka-04',
        name: 'Karnataka Jan Ekta',
        shortName: 'KJE',
        city: 'Bengaluru',
        state: 'Karnataka',
      }),
    });
    assert.equal(createPartyRes.status, 201);
    const newParty = await createPartyRes.json();
    assert.equal(newParty.partyCode, 'PTY-KA-04');

    // Duplicate partyCode -> 409
    const dupPartyRes = await fetch(`${baseUrl}/api/parties`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        partyCode: 'PTY-KA-04',
        name: 'Duplicate',
        city: 'Bengaluru',
        state: 'Karnataka',
      }),
    });
    assert.equal(dupPartyRes.status, 409);

    // Add ward under new party
    const createWardRes = await fetch(`${baseUrl}/api/parties/PTY-KA-04/wards`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        wardNo: '10',
        wardName: 'Jayanagar - Ward 10',
        pollingBooth: 'NMKRV College, Jayanagar',
        constituency: 'Jayanagar',
        pincode: '560011',
      }),
    });
    assert.equal(createWardRes.status, 201);
    const newWard = await createWardRes.json();
    assert.equal(newWard.wardNo, '10');
    assert.equal(newWard.partyCode, 'PTY-KA-04');

    // Add voter with new family under that party's ward
    const addVoterRes = await fetch(`${baseUrl}/api/parties/PTY-KA-04/wards/10/voters`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        family: {
          familyCode: 'FAM-KA-010-1',
          headName: 'Venkatesh Rao',
          houseNo: '112',
          addressLine: 'Jayanagar 3rd Block',
        },
        epicNumber: 'KAE1000101',
        fullName: 'Venkatesh Rao',
        relativeName: 'Narayana Rao',
        gender: 'Male',
        age: 55,
        dateOfBirth: '1971-04-12',
        colorCode: 'chocolate',
      }),
    });
    assert.equal(addVoterRes.status, 201);
    const createdVoter = await addVoterRes.json();
    assert.equal(createdVoter.partyCode, 'PTY-KA-04');
    assert.equal(createdVoter.wardNo, '10');
    assert.equal(createdVoter.colorCode, 'chocolate');
    assert.equal(createdVoter.status, 'chocolate');

    // Add voter WITHOUT colorCode -> defaults to status 'pending', colorCode null, isVisited false
    const pendingVoterRes = await fetch(`${baseUrl}/api/parties/PTY-KA-04/wards/10/voters`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        familyCode: 'FAM-KA-010-1',
        epicNumber: 'KAE1000102',
        fullName: 'Lakshmi Rao',
        relativeName: 'Venkatesh Rao',
        gender: 'Female',
        age: 50,
        dateOfBirth: '1976-08-10',
      }),
    });
    assert.equal(pendingVoterRes.status, 201);
    const pendingVoter = await pendingVoterRes.json();
    assert.equal(pendingVoter.colorCode, null);
    assert.equal(pendingVoter.status, 'pending');
    assert.equal(pendingVoter.isVisited, false);

    // Changing status from 'pending' marks voter as visited (isVisited: true)
    const visitedPatchRes = await fetch(`${baseUrl}/api/voters/${pendingVoter.id}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ colorCode: 'green' }),
    });
    assert.equal(visitedPatchRes.status, 200);
    const visitedVoter = await visitedPatchRes.json();
    assert.equal(visitedVoter.colorCode, 'green');
    assert.equal(visitedVoter.status, 'loyal');
    assert.equal(visitedVoter.isVisited, true);

    // Verify status color catalog and status updates
    const colorsRes = await fetch(`${baseUrl}/api/voters/status-colors`);
    assert.equal(colorsRes.status, 200);
    const colors = await colorsRes.json();
    assert.equal(colors.length, 9);

    const statusPatchRes = await fetch(`${baseUrl}/api/voters/${createdVoter.id}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ status: 'opponant' }),
    });
    assert.equal(statusPatchRes.status, 200);
    const updatedStatusVoter = await statusPatchRes.json();
    assert.equal(updatedStatusVoter.colorCode, 'red');
    assert.equal(updatedStatusVoter.status, 'opponent');
  });

  it('scopes data to signed-in admin or field executive partyCode and blocks cross-party access', async () => {
    // Login global admin from previous test to create a party-scoped admin for PTY-DL-01
    const globalLoginRes = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@voterapp.com', password: 'Password123!' }),
    });
    const { token: globalToken } = await globalLoginRes.json();

    await fetch(`${baseUrl}/api/admin/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${globalToken}`,
      },
      body: JSON.stringify({
        name: 'Delhi Admin',
        email: 'delhi.admin@voterapp.com',
        password: 'Password123!',
        partyCode: 'PTY-DL-01',
      }),
    });
    const dlAdminLogin = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'delhi.admin@voterapp.com', password: 'Password123!' }),
    });
    const { token: dlAdminToken } = await dlAdminLogin.json();

    // Admin registers Field Executive for PTY-MH-02, then Field Executive signs in
    const feSignup = await fetch(`${baseUrl}/api/field-executives/signup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${globalToken}`,
      },
      body: JSON.stringify({
        name: 'Pune Executive',
        phone: '9822001122',
        email: 'pune.fe@voterapp.com',
        password: 'Password123!',
        partyCode: 'PTY-MH-02',
      }),
    });
    assert.equal(feSignup.status, 201);
    const feSignin = await fetch(`${baseUrl}/api/field-executives/signin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'pune.fe@voterapp.com',
        password: 'Password123!',
      }),
    });
    assert.equal(feSignin.status, 200);
    const { token: mhExecToken } = await feSignin.json();

    // /api/parties/party-code returns partyCode from auth token for Admin and Field Executive
    const noTokenPartyCode = await fetch(`${baseUrl}/api/parties/party-code`);
    assert.equal(noTokenPartyCode.status, 401);

    const globalNoParty = await fetch(`${baseUrl}/api/parties/party-code`, {
      headers: { Authorization: `Bearer ${globalToken}` },
    });
    assert.equal(globalNoParty.status, 404);

    const dlPartyCodeRes = await fetch(`${baseUrl}/api/parties/party-code`, {
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(dlPartyCodeRes.status, 200);
    const dlPartyCodeBody = await dlPartyCodeRes.json();
    assert.equal(dlPartyCodeBody.role, 'admin');
    assert.equal(dlPartyCodeBody.partyCode, 'PTY-DL-01');
    assert.equal(dlPartyCodeBody.partyName, 'Janata Vikas Morcha');

    const mhPartyCodeRes = await fetch(`${baseUrl}/api/parties/party-code`, {
      headers: { Authorization: `Bearer ${mhExecToken}` },
    });
    assert.equal(mhPartyCodeRes.status, 200);
    const mhPartyCodeBody = await mhPartyCodeRes.json();
    assert.equal(mhPartyCodeBody.role, 'field_executive');
    assert.equal(mhPartyCodeBody.partyCode, 'PTY-MH-02');

    // /api/parties/me returns party-scoped data for Delhi Admin
    const dlMeDataRes = await fetch(`${baseUrl}/api/parties/me`, {
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(dlMeDataRes.status, 200);
    const dlMeData = await dlMeDataRes.json();
    assert.equal(dlMeData.role, 'admin');
    assert.equal(dlMeData.partyCode, 'PTY-DL-01');
    assert.equal(dlMeData.party.wards.length, 2);
    assert.equal(dlMeData.families.length, 6);
    assert.equal(dlMeData.voters.length, 24);
    assert.ok(dlMeData.voters.every((v) => v.partyCode === 'PTY-DL-01'));

    // /api/parties/me returns party-scoped data for Pune Field Executive
    const mhMeDataRes = await fetch(`${baseUrl}/api/parties/me`, {
      headers: { Authorization: `Bearer ${mhExecToken}` },
    });
    assert.equal(mhMeDataRes.status, 200);
    const mhMeData = await mhMeDataRes.json();
    assert.equal(mhMeData.role, 'field_executive');
    assert.equal(mhMeData.partyCode, 'PTY-MH-02');
    assert.equal(mhMeData.party.wards.length, 1);
    assert.equal(mhMeData.families.length, 2);
    assert.equal(mhMeData.voters.length, 8);
    assert.ok(mhMeData.voters.every((v) => v.partyCode === 'PTY-MH-02'));

    // Auto-scoping on /api/parties, /api/wards, /api/families, /api/voters
    const fePartiesRes = await fetch(`${baseUrl}/api/parties`, {
      headers: { Authorization: `Bearer ${mhExecToken}` },
    });
    const feParties = await fePartiesRes.json();
    assert.equal(feParties.length, 1);
    assert.equal(feParties[0].partyCode, 'PTY-MH-02');

    const dlWardsRes = await fetch(`${baseUrl}/api/wards`, {
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    const dlWards = await dlWardsRes.json();
    assert.equal(dlWards.data.length, 2);
    assert.equal(dlWards.pagination.total, 2);
    assert.ok(dlWards.data.every((w) => w.partyCode === 'PTY-DL-01'));

    // Pagination, search, ward, and status filters on GET /api/wards
    const globalHeaders = { Authorization: `Bearer ${globalToken}` };
    const pagedRes = await fetch(`${baseUrl}/api/wards?page=2&limit=2`, { headers: globalHeaders });
    assert.equal(pagedRes.status, 200);
    const paged = await pagedRes.json();
    assert.equal(paged.pagination.page, 2);
    assert.equal(paged.pagination.limit, 2);
    assert.equal(paged.pagination.total, 5);
    assert.equal(paged.pagination.totalPages, 3);
    assert.equal(paged.pagination.hasNextPage, true);
    assert.equal(paged.pagination.hasPrevPage, true);
    assert.equal(paged.data.length, 2);

    const searchWardRes = await fetch(`${baseUrl}/api/wards?search=Shastri`, { headers: globalHeaders });
    assert.equal(searchWardRes.status, 200);
    const searchedWards = await searchWardRes.json();
    assert.equal(searchedWards.data.length, 1);
    assert.equal(searchedWards.data[0].wardNo, '24');

    const wardAliasRes = await fetch(`${baseUrl}/api/wards?ward=Ward-24`, { headers: globalHeaders });
    assert.equal(wardAliasRes.status, 200);
    const wardAliasBody = await wardAliasRes.json();
    assert.equal(wardAliasBody.data.length, 1);
    assert.equal(wardAliasBody.data[0].wardNo, '24');

    const statusWardRes = await fetch(`${baseUrl}/api/wards?status=loyal`, { headers: globalHeaders });
    assert.equal(statusWardRes.status, 200);
    const statusWards = await statusWardRes.json();
    assert.ok(statusWards.data.length >= 3);
    assert.equal(statusWards.data.find((w) => w.wardNo === '24').voterCount, 5);

    const badPageRes = await fetch(`${baseUrl}/api/wards?page=0`, { headers: globalHeaders });
    assert.equal(badPageRes.status, 400);

    // Ward stats (scoped by actor partyCode and filtered by ward/status)
    const dlStatsRes = await fetch(`${baseUrl}/api/wards/stats`, {
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(dlStatsRes.status, 200);
    const dlStats = await dlStatsRes.json();
    assert.equal(dlStats.totalWards, 2);
    assert.equal(dlStats.totalPollingBooths, 4);
    assert.equal(dlStats.listedVotersCount, 24);
    assert.equal(dlStats.totalFamilies, 6);
    assert.ok(Array.isArray(dlStats.statusBreakdown));

    const w24StatsRes = await fetch(`${baseUrl}/api/wards/stats?ward=24`, {
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(w24StatsRes.status, 200);
    const w24Stats = await w24StatsRes.json();
    assert.equal(w24Stats.totalWards, 1);
    assert.equal(w24Stats.totalPollingBooths, 3);
    assert.equal(w24Stats.listedVotersCount, 20);

    const crossStatsRes = await fetch(`${baseUrl}/api/wards/stats?partyCode=PTY-MH-02`, {
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(crossStatsRes.status, 403);

    const feVotersRes = await fetch(`${baseUrl}/api/voters`, {
      headers: { Authorization: `Bearer ${mhExecToken}` },
    });
    const feVoters = await feVotersRes.json();
    assert.equal(feVoters.data.length, 8);
    assert.equal(feVoters.pagination.total, 8);
    assert.ok(feVoters.data.every((v) => v.partyCode === 'PTY-MH-02'));

    // Pagination, search, ward, and colorCode/status filters on GET /api/voters
    const pagedVotersRes = await fetch(`${baseUrl}/api/voters?ward=Ward-24&page=2&limit=6`, {
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(pagedVotersRes.status, 200);
    const pagedVoters = await pagedVotersRes.json();
    assert.equal(pagedVoters.pagination.page, 2);
    assert.equal(pagedVoters.pagination.limit, 6);
    assert.equal(pagedVoters.pagination.total, 20);
    assert.equal(pagedVoters.pagination.totalPages, 4);
    assert.equal(pagedVoters.pagination.hasNextPage, true);
    assert.equal(pagedVoters.pagination.hasPrevPage, true);
    assert.equal(pagedVoters.data.length, 6);

    const searchVoterRes = await fetch(`${baseUrl}/api/voters?search=Ankit`, {
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(searchVoterRes.status, 200);
    const searchVoterBody = await searchVoterRes.json();
    assert.equal(searchVoterBody.data.length, 1);
    assert.equal(searchVoterBody.data[0].epicNumber, 'DLX2400103');

    const colorVoterRes = await fetch(`${baseUrl}/api/voters?ward=24&colorCode=green`, {
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(colorVoterRes.status, 200);
    const colorVoterBody = await colorVoterRes.json();
    assert.equal(colorVoterBody.pagination.total, 5);
    assert.ok(colorVoterBody.data.every((v) => v.colorCode === 'green' && v.status === 'loyal'));

    const statusVoterRes = await fetch(`${baseUrl}/api/voters?wardNo=24&status=chocolate`, {
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(statusVoterRes.status, 200);
    const statusVoterBody = await statusVoterRes.json();
    assert.equal(statusVoterBody.data.length, 1);
    assert.equal(statusVoterBody.data[0].colorCode, 'chocolate');

    const badVoterPage = await fetch(`${baseUrl}/api/voters?limit=200`, { headers: globalHeaders });
    assert.equal(badVoterPage.status, 400);

    // Party-scoped Delhi admin cannot create a new party (403)
    const scopedCreatePartyRes = await fetch(`${baseUrl}/api/parties`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dlAdminToken}`,
      },
      body: JSON.stringify({
        partyCode: 'PTY-NEW-99',
        name: 'Blocked Party',
        city: 'Delhi',
        state: 'Delhi',
      }),
    });
    assert.equal(scopedCreatePartyRes.status, 403);

    // Cross-party requests are blocked with 403
    const crossPartyRes = await fetch(`${baseUrl}/api/parties/PTY-MH-02`, {
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(crossPartyRes.status, 403);

    const crossVoterQuery = await fetch(`${baseUrl}/api/voters?partyCode=PTY-DL-01`, {
      headers: { Authorization: `Bearer ${mhExecToken}` },
    });
    assert.equal(crossVoterQuery.status, 403);

    const crossVoterPatch = await fetch(`${baseUrl}/api/voters/${dlMeData.voters[0].id}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${mhExecToken}`,
      },
      body: JSON.stringify({ colorCode: 'green' }),
    });
    assert.equal(crossVoterPatch.status, 403);

    // Same-party Field Executive CAN update voter status in their own party
    const ownVoterPatch = await fetch(`${baseUrl}/api/voters/${mhMeData.voters[0].id}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${mhExecToken}`,
      },
      body: JSON.stringify({ colorCode: 'orange' }),
    });
    assert.equal(ownVoterPatch.status, 200);
    const updatedOwnVoter = await ownVoterPatch.json();
    assert.equal(updatedOwnVoter.colorCode, 'orange');
    assert.equal(updatedOwnVoter.status, 'orange');

    // Admin report endpoint requires admin auth
    const unauthReportRes = await fetch(`${baseUrl}/api/admin/reports/status-colors`);
    assert.equal(unauthReportRes.status, 401);

    const execReportRes = await fetch(`${baseUrl}/api/admin/reports/status-colors`, {
      headers: { Authorization: `Bearer ${mhExecToken}` },
    });
    assert.equal(execReportRes.status, 401);

    // Admin report returns scoped status color counts and per-ward breakdown
    const dlReportRes = await fetch(`${baseUrl}/api/admin/reports/status-colors`, {
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(dlReportRes.status, 200);
    const dlReport = await dlReportRes.json();
    assert.equal(dlReport.partyCode, 'PTY-DL-01');
    assert.equal(dlReport.totalVoters, 24);
    assert.equal(dlReport.visitedVoters, 21);
    assert.equal(dlReport.pendingVoters, 3);
    assert.equal(dlReport.counts.green, 7);
    assert.equal(dlReport.counts.pending, 3);
    for (const key of ['green', 'red', 'yellow', 'white', 'chocolate', 'orange', 'blue', 'violet', 'pink', 'pending']) {
      assert.equal(typeof dlReport.counts[key], 'number');
    }
    assert.ok(Array.isArray(dlReport.statusColors));
    assert.ok(dlReport.statusColors.some((item) => item.colorCode === 'green' && item.count === 7));
    assert.ok(
      dlReport.statusColors.some(
        (item) => item.colorCode === null && item.status === 'pending' && item.count === 3,
      ),
    );
    assert.equal(dlReport.byWard.length, 2);
    const ward24Report = dlReport.byWard.find((w) => w.wardNo === '24');
    const ward25Report = dlReport.byWard.find((w) => w.wardNo === '25');
    assert.equal(ward24Report.totalVoters, 20);
    assert.equal(ward24Report.visitedVoters, 18);
    assert.equal(ward24Report.pendingVoters, 2);
    assert.equal(ward25Report.totalVoters, 4);
    assert.equal(ward25Report.visitedVoters, 3);
    assert.equal(ward25Report.pendingVoters, 1);

    // Ward query filter narrows admin report results
    const dlWard24ReportRes = await fetch(`${baseUrl}/api/admin/reports/status-colors?ward=24`, {
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(dlWard24ReportRes.status, 200);
    const dlWard24Report = await dlWard24ReportRes.json();
    assert.equal(dlWard24Report.totalVoters, 20);
    assert.equal(dlWard24Report.visitedVoters, 18);
    assert.equal(dlWard24Report.pendingVoters, 2);
    assert.equal(dlWard24Report.byWard.length, 1);

    // Cross-party query is forbidden for party-scoped admin
    const crossPartyReportRes = await fetch(
      `${baseUrl}/api/admin/reports/status-colors?partyCode=PTY-MH-02`,
      { headers: { Authorization: `Bearer ${dlAdminToken}` } },
    );
    assert.equal(crossPartyReportRes.status, 403);

    // Admin report stats endpoint requires admin auth and returns summary metrics
    const unauthReportStatsRes = await fetch(`${baseUrl}/api/admin/reports/stats`);
    assert.equal(unauthReportStatsRes.status, 401);

    const execReportStatsRes = await fetch(`${baseUrl}/api/admin/reports/stats`, {
      headers: { Authorization: `Bearer ${mhExecToken}` },
    });
    assert.equal(execReportStatsRes.status, 401);

    const dlReportStatsRes = await fetch(`${baseUrl}/api/admin/reports/stats`, {
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(dlReportStatsRes.status, 200);
    const dlReportStats = await dlReportStatsRes.json();
    assert.equal(dlReportStats.partyCode, 'PTY-DL-01');
    assert.equal(dlReportStats.totalVoters, 24);
    assert.equal(dlReportStats.visitedVoters, 21);
    assert.equal(dlReportStats.pendingVoters, 3);
    assert.ok(dlReportStats.totalBooths >= 2);

    const dlWard24StatsRes = await fetch(`${baseUrl}/api/admin/reports/stats?ward=24`, {
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(dlWard24StatsRes.status, 200);
    const dlWard24Stats = await dlWard24StatsRes.json();
    assert.equal(dlWard24Stats.totalVoters, 20);
    assert.equal(dlWard24Stats.visitedVoters, 18);
    assert.equal(dlWard24Stats.pendingVoters, 2);
    assert.ok(dlWard24Stats.totalBooths >= 1);

    const crossPartyReportStatsRes = await fetch(
      `${baseUrl}/api/admin/reports/stats?partyCode=PTY-MH-02`,
      { headers: { Authorization: `Bearer ${dlAdminToken}` } },
    );
    assert.equal(crossPartyReportStatsRes.status, 403);

    // Multi-ward (wards=24,25) and date range filters on report APIs
    const todayStr = new Date().toISOString().slice(0, 10);
    const multiWardStatsRes = await fetch(
      `${baseUrl}/api/admin/reports/stats?wards=24,25&date=${todayStr}`,
      { headers: { Authorization: `Bearer ${dlAdminToken}` } },
    );
    assert.equal(multiWardStatsRes.status, 200);
    const multiWardStats = await multiWardStatsRes.json();
    assert.equal(multiWardStats.totalVoters, 24);
    assert.equal(multiWardStats.visitedVoters, 21);

    const futureDateReportRes = await fetch(
      `${baseUrl}/api/admin/reports/status-colors?wards=24&startDate=2099-01-01&endDate=2099-01-31`,
      { headers: { Authorization: `Bearer ${dlAdminToken}` } },
    );
    assert.equal(futureDateReportRes.status, 200);
    const futureDateReport = await futureDateReportRes.json();
    assert.equal(futureDateReport.totalVoters, 0);

    // Empty filter strings are ignored cleanly; invalid dates return 400
    const emptyFilterStatsRes = await fetch(`${baseUrl}/api/admin/reports/stats?wards=&date=`, {
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(emptyFilterStatsRes.status, 200);

    const invalidDateRes = await fetch(`${baseUrl}/api/admin/reports/stats?date=2026-02-30`, {
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(invalidDateRes.status, 400);

    const reversedRangeRes = await fetch(
      `${baseUrl}/api/admin/reports/status-colors?startDate=2026-12-10&endDate=2026-12-01`,
      { headers: { Authorization: `Bearer ${dlAdminToken}` } },
    );
    assert.equal(reversedRangeRes.status, 400);

    // Admin routes for field executives list and detail with visit stats
    const unauthExecListRes = await fetch(`${baseUrl}/api/admin/field-executives`);
    assert.equal(unauthExecListRes.status, 401);

    const feExecListRes = await fetch(`${baseUrl}/api/admin/field-executives`, {
      headers: { Authorization: `Bearer ${mhExecToken}` },
    });
    assert.equal(feExecListRes.status, 401);

    // Party-scoped Delhi admin cannot register an executive for another party (403)
    const crossFeSignupRes = await fetch(`${baseUrl}/api/field-executives/signup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dlAdminToken}`,
      },
      body: JSON.stringify({
        name: 'Cross Party Exec',
        phone: '9811002299',
        email: 'cross.fe@voterapp.com',
        password: 'Password123!',
        partyCode: 'PTY-MH-02',
      }),
    });
    assert.equal(crossFeSignupRes.status, 403);

    // Delhi admin registers a Field Executive under PTY-DL-01, then executive signs in
    const dlFeSignupRes = await fetch(`${baseUrl}/api/field-executives/signup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dlAdminToken}`,
      },
      body: JSON.stringify({
        name: 'Delhi Field Exec',
        phone: '9811002233',
        email: 'delhi.fe@voterapp.com',
        password: 'Password123!',
        partyCode: 'PTY-DL-01',
      }),
    });
    assert.equal(dlFeSignupRes.status, 201);
    const { fieldExecutive: dlExec } = await dlFeSignupRes.json();

    const dlFeSigninRes = await fetch(`${baseUrl}/api/field-executives/signin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'delhi.fe@voterapp.com',
        password: 'Password123!',
      }),
    });
    assert.equal(dlFeSigninRes.status, 200);
    const { token: dlExecToken } = await dlFeSigninRes.json();

    const dlVote1 = await fetch(`${baseUrl}/api/voters/${dlMeData.voters[0].id}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dlExecToken}`,
      },
      body: JSON.stringify({ colorCode: 'green' }),
    });
    assert.equal(dlVote1.status, 200);
    const dlVote1Body = await dlVote1.json();
    assert.equal(dlVote1Body.family.members.length, 4);
    assert.ok(dlVote1Body.family.members.every((m) => m.colorCode === 'green'));

    // Update a voter in the second Delhi family (FAM-W24-002 has 4 members) to red
    const dlFam2Voter = dlMeData.voters.find((v) => v.family.familyCode === 'FAM-W24-002');
    const dlVote2 = await fetch(`${baseUrl}/api/voters/${dlFam2Voter.id}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dlExecToken}`,
      },
      body: JSON.stringify({ colorCode: 'red' }),
    });
    assert.equal(dlVote2.status, 200);
    const dlVote2Body = await dlVote2.json();
    assert.equal(dlVote2Body.family.members.length, 4);
    assert.ok(dlVote2Body.family.members.every((m) => m.colorCode === 'red'));

    // Delhi Admin gets only PTY-DL-01 field executives with visit counts (4 green + 4 red = 8)
    const dlExecListRes = await fetch(`${baseUrl}/api/admin/field-executives?search=Delhi`, {
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(dlExecListRes.status, 200);
    const dlExecList = await dlExecListRes.json();
    assert.equal(dlExecList.data.length, 1);
    assert.equal(dlExecList.pagination.total, 1);
    assert.equal(dlExecList.data[0].id, dlExec.id);
    assert.equal(dlExecList.data[0].partyCode, 'PTY-DL-01');
    assert.equal(dlExecList.data[0].status, 'active');
    assert.equal(dlExecList.data[0].visitedVotersCount, 8);
    assert.equal(dlExecList.data[0].supportiveVotersCount, 4);

    const crossPartyExecListRes = await fetch(
      `${baseUrl}/api/admin/field-executives?partyCode=PTY-MH-02`,
      { headers: { Authorization: `Bearer ${dlAdminToken}` } },
    );
    assert.equal(crossPartyExecListRes.status, 403);

    // Global Admin can list all executives and inspect Pune executive (FAM-W12-001 = 4 orange visits)
    const globalExecListRes = await fetch(`${baseUrl}/api/admin/field-executives`, {
      headers: { Authorization: `Bearer ${globalToken}` },
    });
    assert.equal(globalExecListRes.status, 200);
    const globalExecList = await globalExecListRes.json();
    assert.equal(globalExecList.data.length, 2);
    const mhExecItem = globalExecList.data.find((e) => e.partyCode === 'PTY-MH-02');
    assert.ok(mhExecItem);
    assert.equal(mhExecItem.visitedVotersCount, 4);

    // Delhi Admin gets full details & visit status breakdown for Delhi executive
    const dlExecDetailRes = await fetch(`${baseUrl}/api/admin/field-executives/${dlExec.id}`, {
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(dlExecDetailRes.status, 200);
    const dlExecDetail = await dlExecDetailRes.json();
    assert.equal(dlExecDetail.id, dlExec.id);
    assert.equal(dlExecDetail.status, 'active');
    assert.equal(dlExecDetail.visitedVotersCount, 8);
    assert.equal(dlExecDetail.visitStats.totalVisited, 8);
    assert.equal(dlExecDetail.visitStats.partyTotalVoters, 24);
    assert.equal(dlExecDetail.visitStats.counts.green, 4);
    assert.equal(dlExecDetail.visitStats.counts.red, 4);
    assert.equal(dlExecDetail.visitedVoters.length, 8);

    // Delhi Admin is forbidden from viewing PTY-MH-02 executive by ID
    const crossPartyExecDetailRes = await fetch(
      `${baseUrl}/api/admin/field-executives/${mhExecItem.id}`,
      { headers: { Authorization: `Bearer ${dlAdminToken}` } },
    );
    assert.equal(crossPartyExecDetailRes.status, 403);

    const missingExecDetailRes = await fetch(`${baseUrl}/api/admin/field-executives/999999`, {
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(missingExecDetailRes.status, 404);

    // Admin dashboard routes: stats, wards (WARD_DEFINITIONS format), and voter-distribution
    const unauthDashStats = await fetch(`${baseUrl}/api/admin/dashboard/stats`);
    assert.equal(unauthDashStats.status, 401);

    const dashStatsRes = await fetch(`${baseUrl}/api/admin/dashboard/stats`, {
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(dashStatsRes.status, 200);
    const dashStats = await dashStatsRes.json();
    assert.equal(dashStats.partyCode, 'PTY-DL-01');
    assert.equal(dashStats.totalVoters, 24);
    assert.equal(dashStats.totalWards, 2);
    assert.ok(dashStats.totalBooths >= 2);

    const dashWardsRes = await fetch(`${baseUrl}/api/admin/dashboard/wards`, {
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(dashWardsRes.status, 200);
    const dashWards = await dashWardsRes.json();
    assert.equal(dashWards.length, 2);
    assert.equal(typeof dashWards[0].id, 'number');
    assert.equal(dashWards[0].name, 'Shastri Nagar - Ward 24');
    assert.equal(dashWards[0].zone, 'Zone A');
    assert.equal(dashWards[0].totalElectors, 20);
    assert.equal(typeof dashWards[0].pendingBloAudit, 'number');
    assert.equal(typeof dashWards[0].boothsCount, 'number');
    assert.equal(typeof dashWards[0].amfCompliantBooths, 'number');
    assert.equal(typeof dashWards[0].slaCompliance, 'number');
    assert.equal(typeof dashWards[0].eroOfficer, 'string');

    const chartRes = await fetch(`${baseUrl}/api/admin/dashboard/ward-verification-chart`, {
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(chartRes.status, 200);
    const chartBody = await chartRes.json();
    assert.equal(chartBody.partyCode, 'PTY-DL-01');
    assert.equal(chartBody.totalWards, 2);
    assert.equal(chartBody.wards.length, 2);
    assert.equal(chartBody.wards[0].code, 'W-24');
    assert.equal(
      chartBody.wards[0].verifiedRoll + chartBody.wards[0].pendingBloAudit,
      chartBody.wards[0].totalElectors,
    );

    const chartSearchRes = await fetch(
      `${baseUrl}/api/admin/dashboard/ward-verification-chart?zone=Zone%20A&search=Shastri`,
      { headers: { Authorization: `Bearer ${dlAdminToken}` } },
    );
    assert.equal(chartSearchRes.status, 200);
    const chartSearchBody = await chartSearchRes.json();
    assert.equal(chartSearchBody.wards.length, 1);
    assert.equal(chartSearchBody.wards[0].name, 'Shastri Nagar - Ward 24');

    const crossChartRes = await fetch(
      `${baseUrl}/api/admin/dashboard/ward-verification-chart?partyCode=PTY-MH-02`,
      { headers: { Authorization: `Bearer ${dlAdminToken}` } },
    );
    assert.equal(crossChartRes.status, 403);

    const dashDistRes = await fetch(`${baseUrl}/api/admin/dashboard/voter-distribution`, {
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(dashDistRes.status, 200);
    const dashDist = await dashDistRes.json();
    assert.deepEqual(
      dashDist.map((s) => s.id),
      ['loyal', 'opposition', 'neutral', 'others'],
    );
    assert.equal(
      dashDist.reduce((sum, s) => sum + s.percentage, 0),
      100,
    );
    assert.equal(dashDist[0].color, '#16A34A');
    assert.equal(dashDist[1].color, '#E63928');
    assert.equal(dashDist[2].color, '#F5C018');
    assert.equal(dashDist[3].color, '#ECEEF5');

    const crossDashRes = await fetch(`${baseUrl}/api/admin/dashboard/stats?partyCode=PTY-MH-02`, {
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(crossDashRes.status, 403);
  });

  it('lists families and documents Party -> Ward -> Voter paths in OpenAPI spec', async () => {
    const loginRes = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@voterapp.com', password: 'Password123!' }),
    });
    const { token } = await loginRes.json();
    const authHeaders = { Authorization: `Bearer ${token}` };

    const famRes = await fetch(`${baseUrl}/api/families?partyCode=PTY-DL-01`, {
      headers: authHeaders,
    });
    assert.equal(famRes.status, 200);
    const delhiFamilies = await famRes.json();
    assert.equal(delhiFamilies.length, 6);

    const specRes = await fetch(`${baseUrl}/api-docs.json`);
    assert.equal(specRes.status, 200);
    const spec = await specRes.json();
    assert.ok(spec.paths['/api/admin/dashboard/stats']);
    assert.ok(spec.paths['/api/admin/dashboard/wards']);
    assert.ok(spec.paths['/api/admin/dashboard/ward-verification-chart']);
    assert.ok(spec.paths['/api/admin/dashboard/voter-distribution']);
    assert.ok(spec.paths['/api/admin/field-executives']);
    assert.ok(spec.paths['/api/admin/field-executives/{id}']);
    assert.ok(spec.paths['/api/admin/reports/stats']);
    assert.ok(spec.paths['/api/admin/reports/status-colors']);
    assert.ok(spec.paths['/api/admin/voters/event-visits']);
    assert.ok(spec.paths['/api/admin/voters/pr-visits']);
    assert.ok(spec.paths['/api/admin/voters/pr-office-visits']);
    assert.deepEqual(
      spec.paths['/api/admin/reports/stats'].get.parameters.map((p) => p.name),
      ['wards', 'date', 'startDate', 'endDate'],
    );
    assert.deepEqual(
      spec.paths['/api/admin/reports/status-colors'].get.parameters.map((p) => p.name),
      ['wards', 'date', 'startDate', 'endDate'],
    );
    assert.ok(spec.paths['/api/parties']);
    assert.ok(spec.paths['/api/parties/me']);
    assert.ok(spec.paths['/api/parties/party-code']);
    assert.ok(spec.paths['/api/parties/{partyCode}']);
    assert.ok(spec.paths['/api/parties/{partyCode}/wards']);
    assert.ok(spec.paths['/api/parties/{partyCode}/wards/{wardNo}']);
    assert.ok(spec.paths['/api/parties/{partyCode}/wards/{wardNo}/voters']);
    assert.ok(spec.paths['/api/wards']);
    assert.ok(spec.paths['/api/wards/stats']);
    assert.ok(spec.paths['/api/families']);
    assert.ok(spec.paths['/api/voters']);
    assert.ok(spec.paths['/api/voters/status-colors']);
    assert.ok(spec.paths['/api/voters/{id}/status']);
    const votersCheckRes = await fetch(`${baseUrl}/api/voters?partyCode=PTY-DL-01&limit=1`, {
      headers: authHeaders,
    });
    assert.equal(votersCheckRes.status, 200);

    // Voter login using voterId (EPIC number or numeric ID)
    const badVoterLoginRes = await fetch(`${baseUrl}/api/voters/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ voterId: 'INVALID999' }),
    });
    assert.equal(badVoterLoginRes.status, 401);

    const voterLoginRes = await fetch(`${baseUrl}/api/voters/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ voterId: 'DLX2400101' }),
    });
    assert.equal(voterLoginRes.status, 200);
    const voterLoginBody = await voterLoginRes.json();
    assert.ok(voterLoginBody.token);
    assert.equal(voterLoginBody.voter.epicNumber, 'DLX2400101');

    const voterMeRes = await fetch(`${baseUrl}/api/voters/me`, {
      headers: { Authorization: `Bearer ${voterLoginBody.token}` },
    });
    assert.equal(voterMeRes.status, 200);
    assert.equal((await voterMeRes.json()).voter.epicNumber, 'DLX2400101');

    const voterEventsRes = await fetch(`${baseUrl}/api/voters/events`, {
      headers: { Authorization: `Bearer ${voterLoginBody.token}` },
    });
    assert.equal(voterEventsRes.status, 200);
    const voterEventsBody = await voterEventsRes.json();
    assert.ok(Array.isArray(voterEventsBody.data));

    const visitEventRes = await fetch(`${baseUrl}/api/voters/events/1/visit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${voterLoginBody.token}` },
    });
    assert.equal(visitEventRes.status, 200);
    const visitEventBody = await visitEventRes.json();
    assert.equal(visitEventBody.eventId, 1);
    assert.equal(visitEventBody.isVisited, true);
    assert.equal(visitEventBody.event_visit_count, 1);

    // Repeating same event visit does not double-count event_visit_count
    const repeatVisitRes = await fetch(`${baseUrl}/api/voters/events/1/visit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${voterLoginBody.token}` },
    });
    assert.equal(repeatVisitRes.status, 200);
    assert.equal((await repeatVisitRes.json()).event_visit_count, 1);

    const voterMeAfterVisitRes = await fetch(`${baseUrl}/api/voters/me`, {
      headers: { Authorization: `Bearer ${voterLoginBody.token}` },
    });
    assert.equal(voterMeAfterVisitRes.status, 200);
    const voterMeAfterVisit = await voterMeAfterVisitRes.json();
    assert.equal(voterMeAfterVisit.voter.event_visit_count, 1);
    assert.deepEqual(voterMeAfterVisit.voter.visited_event_ids, [1]);
    assert.equal(typeof voterMeAfterVisit.voter.total_pr_visit_count, 'number');

    // Admin routes: only voters with event_visit_count > 0 or total_pr_visit_count > 0 are returned (0 count excluded)
    const adminEventVisitsRes = await fetch(
      `${baseUrl}/api/admin/voters/event-visits?partyCode=PTY-DL-01`,
      { headers: authHeaders },
    );
    assert.equal(adminEventVisitsRes.status, 200);
    const adminEventVisitsBody = await adminEventVisitsRes.json();
    assert.equal(adminEventVisitsBody.data.length, 1);
    assert.equal(adminEventVisitsBody.data[0].epicNumber, 'DLX2400101');
    assert.ok(adminEventVisitsBody.data.every((v) => v.event_visit_count > 0));

    const adminPrVisitsRes = await fetch(
      `${baseUrl}/api/admin/voters/pr-visits?partyCode=PTY-DL-01&limit=50`,
      { headers: authHeaders },
    );
    assert.equal(adminPrVisitsRes.status, 200);
    const adminPrVisitsBody = await adminPrVisitsRes.json();
    assert.ok(adminPrVisitsBody.data.length > 0);
    assert.ok(adminPrVisitsBody.data.every((v) => v.total_pr_visit_count > 0));
    assert.ok(adminPrVisitsBody.pagination.total < 24);

    const adminPrOfficeAliasRes = await fetch(
      `${baseUrl}/api/admin/voters/pr-office-visits?partyCode=PTY-DL-01`,
      { headers: authHeaders },
    );
    assert.equal(adminPrOfficeAliasRes.status, 200);

    const voterUnauthEventVisitsRes = await fetch(`${baseUrl}/api/admin/voters/event-visits`, {
      headers: { Authorization: `Bearer ${voterLoginBody.token}` },
    });
    assert.equal(voterUnauthEventVisitsRes.status, 401);
    const votersCheck = await votersCheckRes.json();
    assert.equal('hasVoted' in votersCheck.data[0], false);

    assert.equal(spec.paths['/api/voters/{id}/vote-status'], undefined);
  });
});
