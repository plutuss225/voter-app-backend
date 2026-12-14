import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';

const { createApp } = await import('../src/app.js');
const { DUMMY_PARTIES } = await import('../src/db/seedVoters.data.js');
const {
  buildScrollPaginationMeta,
  buildWeekdayTrendPayload,
  normalizePartyCode,
  normalizeWardNo,
  resolveMatchingWardsByName,
  resolveScrollBatch,
} = await import('../src/repositories/voter.repository.js');
const { resolveVoterColorStatus } = await import('../src/constants/voterStatus.js');
const {
  formatIndianDateTime,
  getIndianWeekdayNumber,
  toIndianDateString,
} = await import('../src/utils/dateTime.js');
const { expandBilingualSearchTerms } = await import('../src/utils/transliterate.js');

function createInMemoryRepos() {
  const parties = DUMMY_PARTIES.map((p, index) => ({
    id: index + 1,
    partyCode: normalizePartyCode(p.partyCode),
    name: p.name,
    shortName: p.shortName ?? null,
    symbol: p.symbol ?? null,
    city: p.city,
    state: p.state,
    isActive: true,
    wards: p.wards.map((w, wIdx) => ({
      id: wIdx + 1,
      partyId: index + 1,
      partyCode: normalizePartyCode(p.partyCode),
      wardNo: w.wardNo,
      wardName: w.wardName,
    })),
  }));

  const voters = [];
  let nextVoterId = 1;
  for (const p of DUMMY_PARTIES) {
    const pCode = normalizePartyCode(p.partyCode);
    for (const w of p.wards) {
      for (const fam of w.families) {
        for (const m of fam.members) {
          const resolved = m.colorCode
            ? resolveVoterColorStatus(m.colorCode)
            : { colorCode: null, status: 'pending', isVisited: false };
          voters.push({
            id: nextVoterId++,
            partyCode: pCode,
            wardNo: normalizeWardNo(w.wardNo),
            wardName: w.wardName,
            epicNumber: m.epicNumber,
            fullName: m.fullName,
            relativeName: m.relativeName,
            mobile: m.mobile ?? null,
            colorCode: resolved.colorCode,
            status: resolved.status,
            isVisited: resolved.isVisited,
            isVip: false,
            total_pr_visit_count: resolved.isVisited ? 1 : 0,
            pr_visit_reasons: [],
            event_visit_count: 0,
            visited_event_ids: [],
            family: {
              familyCode: fam.familyCode,
              headName: fam.headName,
              addressLine: fam.addressLine,
              wardNo: normalizeWardNo(w.wardNo),
              pollingBooth: fam.pollingBooth ?? w.pollingBooth,
            },
          });
        }
      }
    }
  }

  const executives = [];
  let nextId = 1;
  const prOfficeVisits = [];
  const eventVisitLogs = [];

  const voterRepo = {
    rows: voters,
    parties,
    prOfficeVisits,
    eventVisitLogs,
    async findPartyByCode(code) {
      const normalized = normalizePartyCode(code);
      return parties.find((p) => p.partyCode === normalized) ?? null;
    },
    async getPartyStats(code) {
      const normalized = normalizePartyCode(code);
      const rawParty = DUMMY_PARTIES.find((p) => normalizePartyCode(p.partyCode) === normalized);
      if (!rawParty) return { totalVoters: 0, visitedVoters: 0, supportiveVoters: 0 };

      const allMembers = rawParty.wards.flatMap((w) => w.families.flatMap((f) => f.members));
      return {
        totalVoters: allMembers.length,
        visitedVoters: allMembers.filter((m) => Boolean(m.colorCode)).length,
        supportiveVoters: allMembers.filter((m) => m.colorCode === 'green').length,
      };
    },
    async listExecutiveVotersScroll({
      partyCode,
      wardName,
      wardNo,
      search,
      colorCode,
      status,
      isVip,
      page,
      offset,
      limit,
    } = {}) {
      const normalizedParty = normalizePartyCode(partyCode);
      const batch = resolveScrollBatch({ page, offset, limit });
      const party = parties.find((p) => p.partyCode === normalizedParty);
      const partyWards = party?.wards ?? [];

      let matchedWardNos;
      let resolvedWard = null;
      if (wardName) {
        const matchedWards = resolveMatchingWardsByName(partyWards, wardName);
        if (matchedWards.length === 0) {
          return {
            ward: null,
            data: [],
            pagination: buildScrollPaginationMeta({ ...batch, total: 0, returnedCount: 0 }),
          };
        }
        matchedWardNos = new Set(matchedWards.map((w) => w.wardNo));
        if (matchedWards.length === 1) {
          resolvedWard = {
            id: matchedWards[0].id,
            partyCode: normalizedParty,
            wardNo: matchedWards[0].wardNo,
            wardName: matchedWards[0].wardName,
          };
        }
      } else if (wardNo) {
        const normNo = normalizeWardNo(wardNo);
        matchedWardNos = new Set([normNo]);
        const found = partyWards.find((w) => w.wardNo === normNo);
        if (found) {
          resolvedWard = {
            id: found.id,
            partyCode: normalizedParty,
            wardNo: found.wardNo,
            wardName: found.wardName,
          };
        }
      }

      const terms = search ? expandBilingualSearchTerms(search).map((t) => t.toLowerCase()) : [];
      const filtered = voters.filter((v) => {
        if (v.partyCode !== normalizedParty) return false;
        if (matchedWardNos && !matchedWardNos.has(v.wardNo)) return false;
        if (colorCode && v.colorCode !== colorCode) return false;
        if (status && v.status !== status) return false;
        if (isVip !== undefined && Boolean(v.isVip) !== isVip) return false;
        if (terms.length > 0) {
          const haystack = [
            v.epicNumber,
            v.fullName,
            v.fullNameMr,
            v.relativeName,
            v.relativeNameMr,
            v.mobile,
            v.family.familyCode,
            v.family.headName,
            v.family.headNameMr,
            v.family.addressLine,
            v.family.addressLineMr,
            v.family.pollingBooth,
            v.wardNo,
            v.wardName,
            v.wardNameMr,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!terms.some((t) => haystack.includes(t))) return false;
        }
        return true;
      });

      const slice = filtered.slice(batch.offset, batch.offset + batch.limit);
      return {
        ward: resolvedWard,
        data: slice,
        pagination: buildScrollPaginationMeta({
          ...batch,
          total: filtered.length,
          returnedCount: slice.length,
        }),
      };
    },
    async findVoterById(id) {
      return voters.find((v) => v.id === id) ?? null;
    },
    async findVoterWithFamilyById(id) {
      const voter = voters.find((v) => v.id === id);
      if (!voter) return null;
      const members = voters.filter((v) => v.family.familyCode === voter.family.familyCode);
      return {
        ...voter,
        family: {
          ...voter.family,
          memberCount: members.length,
          members,
        },
      };
    },
    async updateColorStatus(
      id,
      { colorCode, status, isVisited, visitedByExecutiveId, applyToFamily = false }
    ) {
      const voter = voters.find((v) => v.id === id);
      if (!voter) return null;

      const targets = applyToFamily
        ? voters.filter((v) => v.family.familyCode === voter.family.familyCode)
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
        }
      }

      return applyToFamily ? this.findVoterWithFamilyById(id) : voter;
    },
    async updateVipStatus(id, isVip = true) {
      const voter = voters.find((v) => v.id === id);
      if (!voter) return null;
      voter.isVip = Boolean(isVip);
      return this.findVoterWithFamilyById(id);
    },
    async updateVoterCondition(id, voterCondition = null) {
      const voter = voters.find((v) => v.id === id);
      if (!voter) return null;
      voter.voterCondition = voterCondition ?? null;
      voter.isShifted = voter.voterCondition === 'shifted';
      voter.isDead = voter.voterCondition === 'dead';
      return this.findVoterWithFamilyById(id);
    },
    async incrementPrOfficeVisitCount(id, reason = null, { executiveId = null } = {}) {
      const voter = voters.find((v) => v.id === id);
      if (!voter) return null;
      if (!Array.isArray(voter.pr_visit_reasons)) {
        voter.pr_visit_reasons = [];
      }
      if (typeof reason === 'string' && reason.trim()) {
        voter.pr_visit_reasons.push(reason.trim());
      }
      voter.total_pr_visit_count = (voter.total_pr_visit_count ?? 0) + 1;
      prOfficeVisits.push({
        id: prOfficeVisits.length + 1,
        voterId: voter.id,
        partyCode: voter.partyCode,
        executiveId,
        reason: typeof reason === 'string' && reason.trim() ? reason.trim() : null,
        visitedAt: new Date(),
      });
      return this.findVoterWithFamilyById(id);
    },
    async incrementEventVisitCount(id, eventId = null) {
      const voter = voters.find((v) => v.id === id);
      if (!voter) return null;
      if (!Array.isArray(voter.visited_event_ids)) {
        voter.visited_event_ids = [];
      }
      if (eventId === null || eventId === undefined) {
        voter.event_visit_count = (voter.event_visit_count ?? 0) + 1;
      } else {
        const numericEventId = Number(eventId);
        if (!voter.visited_event_ids.includes(numericEventId)) {
          voter.visited_event_ids.push(numericEventId);
          voter.event_visit_count = (voter.event_visit_count ?? 0) + 1;
          eventVisitLogs.push({
            id: eventVisitLogs.length + 1,
            voterId: voter.id,
            eventId: numericEventId,
            partyCode: voter.partyCode,
            visitedAt: new Date(),
          });
        }
      }
      return this.findVoterWithFamilyById(id);
    },
    async getDailyVisitTrend({ role, partyCode, startDate, endDate, executiveId } = {}) {
      const normalizedParty = normalizePartyCode(partyCode);
      const source = role === 'pr_office_executive' ? prOfficeVisits : eventVisitLogs;
      const rawCountsByDayNumber = new Map();

      for (const entry of source) {
        if (normalizedParty && entry.partyCode !== normalizedParty) continue;
        if (role === 'pr_office_executive' && executiveId !== undefined && entry.executiveId !== executiveId) {
          continue;
        }
        const dateStr = toIndianDateString(entry.visitedAt);
        if (startDate && dateStr < startDate) continue;
        if (endDate && dateStr > endDate) continue;
        const dayNum = getIndianWeekdayNumber(entry.visitedAt);
        rawCountsByDayNumber.set(dayNum, (rawCountsByDayNumber.get(dayNum) ?? 0) + 1);
      }

      return buildWeekdayTrendPayload({
        role,
        visitType: role === 'pr_office_executive' ? 'pr_office_visit' : 'event_visit',
        partyCode: normalizedParty,
        rawCountsByDayNumber,
      });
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
      const batch = resolveScrollBatch({ page, offset, limit });
      const terms = search ? expandBilingualSearchTerms(search).map((t) => t.toLowerCase()) : [];

      const filtered = prOfficeVisits
        .filter((entry) => {
          if (normalizedParty && entry.partyCode !== normalizedParty) return false;
          if (voterId !== undefined && entry.voterId !== voterId) return false;
          if (executiveId !== undefined && entry.executiveId !== executiveId) return false;
          const dateStr = toIndianDateString(entry.visitedAt);
          if (startDate && dateStr < startDate) return false;
          if (endDate && dateStr > endDate) return false;
          if (terms.length > 0) {
            const v = voters.find((item) => item.id === entry.voterId);
            const haystack = [
              entry.reason,
              v?.fullName,
              v?.fullNameMr,
              v?.epicNumber,
              v?.mobile,
              v?.family?.familyCode,
              v?.wardNo,
              v?.wardName,
              v?.wardNameMr,
            ]
              .filter(Boolean)
              .join(' ')
              .toLowerCase();
            if (!terms.some((t) => haystack.includes(t))) return false;
          }
          return true;
        })
        .sort((a, b) => b.visitedAt - a.visitedAt || b.id - a.id)
        .map((entry) => {
          const v = voters.find((item) => item.id === entry.voterId);
          return {
            id: entry.id,
            voterId: entry.voterId,
            partyCode: entry.partyCode,
            epicNumber: v?.epicNumber,
            fullName: v?.fullName,
            fullNameMr: v?.fullNameMr ?? null,
            mobile: v?.mobile ?? null,
            wardNo: v?.wardNo ?? null,
            wardName: v?.wardName ?? null,
            wardNameMr: v?.wardNameMr ?? null,
            reason: entry.reason ?? null,
            total_pr_visit_count: v?.total_pr_visit_count ?? 0,
            pr_visit_reasons: v?.pr_visit_reasons ?? [],
            executiveId: entry.executiveId ?? null,
            visitedAt: formatIndianDateTime(entry.visitedAt),
          };
        });

      const slice = filtered.slice(batch.offset, batch.offset + batch.limit);
      return {
        data: slice,
        pagination: buildScrollPaginationMeta({
          ...batch,
          total: filtered.length,
          returnedCount: slice.length,
        }),
      };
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
      const batch = resolveScrollBatch({ page, offset, limit });
      const terms = search ? expandBilingualSearchTerms(search).map((t) => t.toLowerCase()) : [];

      const filtered = eventVisitLogs
        .filter((entry) => {
          if (normalizedParty && entry.partyCode !== normalizedParty) return false;
          if (voterId !== undefined && entry.voterId !== voterId) return false;
          if (eventId !== undefined && entry.eventId !== eventId) return false;
          const dateStr = toIndianDateString(entry.visitedAt);
          if (startDate && dateStr < startDate) return false;
          if (endDate && dateStr > endDate) return false;
          if (terms.length > 0) {
            const v = voters.find((item) => item.id === entry.voterId);
            const ev = events.find((item) => item.id === entry.eventId);
            const haystack = [
              ev?.eventName,
              v?.fullName,
              v?.fullNameMr,
              v?.epicNumber,
              v?.mobile,
              v?.family?.familyCode,
              v?.wardNo,
              v?.wardName,
              v?.wardNameMr,
            ]
              .filter(Boolean)
              .join(' ')
              .toLowerCase();
            if (!terms.some((t) => haystack.includes(t))) return false;
          }
          return true;
        })
        .sort((a, b) => b.visitedAt - a.visitedAt || b.id - a.id)
        .map((entry) => {
          const v = voters.find((item) => item.id === entry.voterId);
          const ev = events.find((item) => item.id === entry.eventId);
          return {
            id: entry.id,
            eventId: entry.eventId,
            eventName: ev?.eventName ?? null,
            voterId: entry.voterId,
            partyCode: entry.partyCode,
            epicNumber: v?.epicNumber,
            fullName: v?.fullName,
            fullNameMr: v?.fullNameMr ?? null,
            mobile: v?.mobile ?? null,
            wardNo: v?.wardNo ?? null,
            wardName: v?.wardName ?? null,
            wardNameMr: v?.wardNameMr ?? null,
            event_visit_count: v?.event_visit_count ?? 0,
            visited_event_ids: v?.visited_event_ids ?? [],
            visitedAt: formatIndianDateTime(entry.visitedAt),
          };
        });

      const slice = filtered.slice(batch.offset, batch.offset + batch.limit);
      return {
        data: slice,
        pagination: buildScrollPaginationMeta({
          ...batch,
          total: filtered.length,
          returnedCount: slice.length,
        }),
      };
    },
    async createMismatchRecord(payload) {
      return { id: 1, ...payload, createdAt: new Date().toISOString() };
    },
    async listMismatchRecordsByVoterId(voterId) {
      return [{ id: 1, voterId }];
    },
    async getExecutiveWardStats({ partyCode, wardName, wardNo } = {}) {
      const normalizedParty = normalizePartyCode(partyCode);
      const party = parties.find((p) => p.partyCode === normalizedParty);
      const partyWards = party?.wards ?? [];
      let matchedWards = partyWards;
      if (wardName) {
        matchedWards = resolveMatchingWardsByName(partyWards, wardName);
      } else if (wardNo) {
        const norm = normalizeWardNo(wardNo);
        matchedWards = partyWards.filter((w) => w.wardNo === norm);
      }

      const byWard = matchedWards.map((w) => {
        const wVoters = voters.filter((v) => v.partyCode === normalizedParty && v.wardNo === w.wardNo);
        return {
          wardId: w.id,
          wardNo: w.wardNo,
          wardName: w.wardName,
          totalVoters: wVoters.length,
          visitedVoters: wVoters.filter((v) => v.isVisited).length,
          pendingVoters: wVoters.filter((v) => v.status === 'pending').length,
        };
      });

      return {
        partyCode: normalizedParty || null,
        totalVoters: byWard.reduce((sum, w) => sum + w.totalVoters, 0),
        visitedVoters: byWard.reduce((sum, w) => sum + w.visitedVoters, 0),
        pendingVoters: byWard.reduce((sum, w) => sum + w.pendingVoters, 0),
        byWard,
      };
    },
    async getExecutiveWardProgress(filters = {}) {
      const stats = await this.getExecutiveWardStats(filters);
      return stats.byWard.map((w) => ({
        ...w,
        percentage:
          w.totalVoters > 0 ? Number(((w.visitedVoters / w.totalVoters) * 100).toFixed(2)) : 0,
      }));
    },
    async getExecutiveAreaProgress({ partyCode, wardName, wardNo } = {}) {
      const normalizedParty = normalizePartyCode(partyCode);
      const party = parties.find((p) => p.partyCode === normalizedParty);
      const partyWards = party?.wards ?? [];
      let matchedWardNos = null;
      if (wardName) {
        matchedWardNos = new Set(resolveMatchingWardsByName(partyWards, wardName).map((w) => w.wardNo));
      } else if (wardNo) {
        matchedWardNos = new Set([normalizeWardNo(wardNo)]);
      }

      const matched = voters.filter((v) => {
        if (v.partyCode !== normalizedParty) return false;
        if (matchedWardNos && !matchedWardNos.has(v.wardNo)) return false;
        return true;
      });

      const areas = new Map();
      for (const v of matched) {
        const name = v.family.addressLine.trim();
        if (!areas.has(name)) {
          areas.set(name, { name, totalCount: 0, visitedCount: 0 });
        }
        const entry = areas.get(name);
        entry.totalCount += 1;
        if (v.isVisited) entry.visitedCount += 1;
      }

      return Array.from(areas.values())
        .map((a) => ({
          name: a.name,
          percentage: a.totalCount > 0 ? Math.round((a.visitedCount / a.totalCount) * 100) : 0,
          visitedCount: a.visitedCount,
          totalCount: a.totalCount,
        }))
        .sort((a, b) => b.totalCount - a.totalCount || a.name.localeCompare(b.name));
    },
    async getExecutiveVoterCounts({ partyCode, wardName, wardNo } = {}) {
      const chartSegments = [
        { key: 'green', label: 'Green', color: '#16a34a' },
        { key: 'yellow', label: 'Yellow', color: '#eab308' },
        { key: 'red', label: 'Red', color: '#ef4444' },
      ];
      const normalizedParty = normalizePartyCode(partyCode);
      const party = parties.find((p) => p.partyCode === normalizedParty);
      const partyWards = party?.wards ?? [];
      let matchedWards = partyWards;
      if (wardName) {
        matchedWards = resolveMatchingWardsByName(partyWards, wardName);
      } else if (wardNo) {
        const norm = normalizeWardNo(wardNo);
        matchedWards = partyWards.filter((w) => w.wardNo === norm);
      }

      let totalVotersCount = 0;
      let visitedVotersCount = 0;
      let totalGreenCount = 0;
      const wardStatusCounts = matchedWards.map((w) => {
        const wVoters = voters.filter((v) => v.partyCode === normalizedParty && v.wardNo === w.wardNo);
        totalVotersCount += wVoters.length;
        visitedVotersCount += wVoters.filter((v) => v.isVisited).length;
        const green = wVoters.filter((v) => v.colorCode === 'green').length;
        const yellow = wVoters.filter((v) => v.colorCode === 'yellow').length;
        const red = wVoters.filter((v) => v.colorCode === 'red').length;
        totalGreenCount += green;
        return {
          ward: w.wardName,
          wardNo: w.wardNo,
          wardName: w.wardName,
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
  };

  const fieldExecRepo = {
    rows: executives,
    async findByEmail(email) {
      return executives.find((e) => e.email === email) ?? null;
    },
    async findByPhone(phone) {
      return executives.find((e) => e.phone === phone) ?? null;
    },
    async findById(id) {
      return executives.find((e) => e.id === id) ?? null;
    },
    async create({ partyId, name, phone, email, passwordHash, role = 'field_executive' }) {
      const party = parties.find((p) => p.id === partyId);
      const record = {
        id: nextId++,
        party_id: partyId,
        party_code: party.partyCode,
        party_name: party.name,
        name,
        phone,
        email,
        password_hash: passwordHash,
        role,
        is_active: 1,
        token_version: 1,
        last_login_at: null,
        created_at: new Date().toISOString(),
      };
      executives.push(record);
      return {
        id: record.id,
        partyId: record.party_id,
        partyCode: record.party_code,
        partyName: record.party_name,
        name: record.name,
        phone: record.phone,
        email: record.email,
        role: record.role,
        isActive: true,
        status: 'active',
        lastLoginAt: null,
        createdAt: record.created_at,
      };
    },
    async updateLastLogin(id) {
      const found = executives.find((e) => e.id === id);
      if (found) found.last_login_at = new Date().toISOString();
    },
    async updateRole(id, role) {
      const found = executives.find((e) => e.id === id);
      if (!found) return null;
      found.role = role;
      return {
        id: found.id,
        partyId: found.party_id,
        partyCode: found.party_code,
        partyName: found.party_name,
        name: found.name,
        phone: found.phone,
        email: found.email,
        role: found.role,
        isActive: Boolean(found.is_active),
        status: found.is_active ? 'active' : 'inactive',
        lastLoginAt: found.last_login_at,
        createdAt: found.created_at,
      };
    },
    async listByPartyPaginated({ partyCode, search, isActive, role, page = 1, limit = 10 } = {}) {
      const code = normalizePartyCode(partyCode);
      const filtered = executives.filter((e) => {
        if (code && e.party_code !== code) return false;
        if (isActive !== undefined && Boolean(e.is_active) !== isActive) return false;
        if (role && (e.role || 'field_executive') !== role) return false;
        if (search) {
          const q = search.toLowerCase();
          return (
            e.name.toLowerCase().includes(q) ||
            e.email.toLowerCase().includes(q) ||
            e.phone.toLowerCase().includes(q) ||
            (e.role || 'field_executive').toLowerCase().includes(q) ||
            e.party_code.toLowerCase().includes(q)
          );
        }
        return true;
      });

      const offset = (page - 1) * limit;
      const slice = filtered.slice(offset, offset + limit).map((e) => ({
        id: e.id,
        partyId: e.party_id,
        partyCode: e.party_code,
        partyName: e.party_name,
        name: e.name,
        phone: e.phone,
        email: e.email,
        role: e.role || 'field_executive',
        isActive: Boolean(e.is_active),
        status: e.is_active ? 'active' : 'inactive',
        lastLoginAt: e.last_login_at,
        createdAt: e.created_at,
        visitedVotersCount: 0,
        supportiveVotersCount: 0,
      }));

      return {
        data: slice,
        pagination: {
          page,
          limit,
          total: filtered.length,
          totalPages: Math.max(1, Math.ceil(filtered.length / limit)),
        },
      };
    },
  };

  const admins = [];
  let nextAdminId = 1;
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
        token_version: 1,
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
      const found = admins.find((a) => a.id === id);
      if (found) found.last_login_at = new Date().toISOString();
    },
  };

  const events = [
    { id: 1, partyCode: 'PTY-DL-01', eventName: 'Delhi Sabha' },
    { id: 2, partyCode: 'PTY-DL-01', eventName: 'Ward 24 Townhall' },
    { id: 3, partyCode: 'PTY-MH-02', eventName: 'Pune Rally' },
  ];
  const eventRepo = {
    async findById(id) {
      return events.find((e) => e.id === id) ?? null;
    },
    async listEventNames({ partyCode, search } = {}) {
      const code = normalizePartyCode(partyCode);
      return events
        .filter((e) => {
          if (code && e.partyCode !== code) return false;
          if (search && !e.eventName.toLowerCase().includes(search.toLowerCase())) return false;
          return true;
        })
        .map((e) => ({ id: e.id, eventName: e.eventName }));
    },
    async listVisitedEventsByVoterId(_voterId, visitedEventIds = []) {
      const idSet = new Set(visitedEventIds);
      return events
        .filter((e) => idSet.has(e.id))
        .map((e) => ({
          id: e.id,
          partyCode: e.partyCode,
          eventName: e.eventName,
          place: null,
          location: null,
          eventDate: null,
          description: null,
          visitedAt: null,
        }));
    },
  };

  return { voterRepo, fieldExecRepo, adminRepo, eventRepo };
}

let server;
let baseUrl;
let fieldExecRepo;
let voterRepo;

describe('Field Executive Signup & Signin API', () => {
  before(async () => {
    const repos = createInMemoryRepos();
    fieldExecRepo = repos.fieldExecRepo;
    voterRepo = repos.voterRepo;
    const app = createApp({
      voterRepo: repos.voterRepo,
      fieldExecRepo: repos.fieldExecRepo,
      adminRepo: repos.adminRepo,
      eventRepo: repos.eventRepo,
    });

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

  it('signs up with name, phone, email, password, partyCode and signs in via phone or email', async () => {
    // Unauthenticated signup is blocked
    const unauthSignupRes = await fetch(`${baseUrl}/api/field-executives/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Rogue Exec',
        phone: '9811234500',
        email: 'rogue@voterapp.com',
        password: 'Password123!',
        partyCode: 'PTY-DL-01',
      }),
    });
    assert.equal(unauthSignupRes.status, 401);

    // Bootstrap global admin + party-scoped admin for signup authorization
    await fetch(`${baseUrl}/api/admin/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Global Admin',
        email: 'fe.admin@voterapp.com',
        password: 'Password123!',
      }),
    });
    const adminLoginRes = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'fe.admin@voterapp.com',
        password: 'Password123!',
      }),
    });
    const { token: adminToken } = await adminLoginRes.json();

    // Reject unknown partyCode
    const badPartyRes = await fetch(`${baseUrl}/api/field-executives/signup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: 'Amit Verma',
        phone: '9811234567',
        email: 'amit.fe@voterapp.com',
        password: 'Password123!',
        partyCode: 'UNKNOWN-99',
      }),
    });
    assert.equal(badPartyRes.status, 404);

    // Valid admin-authenticated signup
    const signupRes = await fetch(`${baseUrl}/api/field-executives/signup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: 'Amit Verma',
        phone: '9811234567',
        email: 'Amit.FE@VoterApp.com',
        password: 'Password123!',
        partyCode: 'pty-dl-01',
      }),
    });
    assert.equal(signupRes.status, 201);
    const signupBody = await signupRes.json();
    assert.equal(signupBody.fieldExecutive.phone, '+919811234567');
    assert.equal(signupBody.fieldExecutive.email, 'amit.fe@voterapp.com');
    assert.equal(signupBody.fieldExecutive.partyCode, 'PTY-DL-01');

    // Duplicate email -> 409
    const dupEmailRes = await fetch(`${baseUrl}/api/field-executives/signup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: 'Other Person',
        phone: '9811234568',
        email: 'amit.fe@voterapp.com',
        password: 'Password123!',
        partyCode: 'PTY-DL-01',
      }),
    });
    assert.equal(dupEmailRes.status, 409);

    // Duplicate phone -> 409
    const dupPhoneRes = await fetch(`${baseUrl}/api/field-executives/signup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: 'Other Person',
        phone: '+91 98112 34567',
        email: 'other.fe@voterapp.com',
        password: 'Password123!',
        partyCode: 'PTY-DL-01',
      }),
    });
    assert.equal(dupPhoneRes.status, 409);

    // Signin using phone number (via identifier)
    const phoneSigninRes = await fetch(`${baseUrl}/api/field-executives/signin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: '9811234567',
        password: 'Password123!',
      }),
    });
    assert.equal(phoneSigninRes.status, 200);
    const phoneSigninBody = await phoneSigninRes.json();
    assert.equal(phoneSigninBody.expiresIn, null);
    assert.equal(phoneSigninBody.role, 'field_executive');
    assert.ok(phoneSigninBody.token);
    const decodedFe = jwt.decode(phoneSigninBody.token);
    assert.equal(decodedFe.exp, undefined);
    assert.equal(decodedFe.tokenVersion, 1);
    assert.ok(phoneSigninBody.fieldExecutive.lastLoginAt);

    // Signin using email ID (via identifier)
    const emailSigninRes = await fetch(`${baseUrl}/api/field-executives/signin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: 'amit.fe@voterapp.com',
        password: 'Password123!',
      }),
    });
    assert.equal(emailSigninRes.status, 200);
    const emailSigninBody = await emailSigninRes.json();
    assert.ok(emailSigninBody.token);

    // Wrong password -> 401
    const badPwRes = await fetch(`${baseUrl}/api/field-executives/signin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phone: '9811234567',
        password: 'WrongPassword!',
      }),
    });
    assert.equal(badPwRes.status, 401);

    // Protected /me and /my-party
    const noAuthRes = await fetch(`${baseUrl}/api/field-executives/me`);
    assert.equal(noAuthRes.status, 401);

    const meRes = await fetch(`${baseUrl}/api/field-executives/me`, {
      headers: { Authorization: `Bearer ${emailSigninBody.token}` },
    });
    assert.equal(meRes.status, 200);
    const meBody = await meRes.json();
    assert.equal(meBody.fieldExecutive.partyCode, 'PTY-DL-01');

    const myPartyRes = await fetch(`${baseUrl}/api/field-executives/my-party`, {
      headers: { Authorization: `Bearer ${phoneSigninBody.token}` },
    });
    assert.equal(myPartyRes.status, 200);
    const myPartyBody = await myPartyRes.json();
    assert.equal(myPartyBody.partyCode, 'PTY-DL-01');
    assert.equal(myPartyBody.wards.length, 2);
    assert.deepEqual(myPartyBody.stats, {
      totalVoters: 24,
      visitedVoters: 21,
      supportiveVoters: 7,
    });

    // Disabled account -> 403
    fieldExecRepo.rows[0].is_active = 0;
    const disabledRes = await fetch(`${baseUrl}/api/field-executives/signin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'amit.fe@voterapp.com',
        password: 'Password123!',
      }),
    });
    assert.equal(disabledRes.status, 403);
  });

  it('loads executive voters by wardName with Marathi/English search and 20 -> 10 scroll batching', async () => {
    // Re-activate executive 0 and add 15 more voters in PTY-DL-01 Ward 24 (total 35) + Marathi-named voter
    fieldExecRepo.rows[0].is_active = 1;
    const signinRes = await fetch(`${baseUrl}/api/field-executives/signin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: 'amit.fe@voterapp.com',
        password: 'Password123!',
      }),
    });
    assert.equal(signinRes.status, 200);
    const { token } = await signinRes.json();

    // Add 15 extra voters in Ward 24 (including Marathi Devanagari & dual-language records) -> 35 total in Ward 24
    const extraStartId = 1000;
    for (let i = 0; i < 15; i += 1) {
      voterRepo.rows.push({
        id: extraStartId + i,
        partyCode: 'PTY-DL-01',
        wardNo: '24',
        wardName: 'Shastri Nagar - Ward 24',
        wardNameMr: 'शास्त्री नगर - प्रभाग २४',
        epicNumber: `DLX2499${String(i).padStart(2, '0')}`,
        fullName:
          i === 0 ? 'राजेश पाटील' : i === 1 ? 'Rushikesh Narayan Gotekar' : `Extra Voter ${i}`,
        fullNameMr:
          i === 0 ? 'राजेश पाटील' : i === 1 ? 'ऋषिकेश नारायण गोटेकर' : null,
        relativeName:
          i === 0 ? 'शंकर पाटील' : i === 1 ? 'Narayan Gotekar' : `Relative ${i}`,
        relativeNameMr:
          i === 0 ? 'शंकर पाटील' : i === 1 ? 'नारायण गोटेकर' : null,
        mobile: `+9198119900${String(i).padStart(2, '0')}`,
        colorCode: null,
        status: 'pending',
        isVisited: false,
        family: {
          familyCode: 'FAM-W24-EXTRA',
          headName: i === 1 ? 'Rushikesh Narayan Gotekar' : 'Extra Head',
          headNameMr: i === 1 ? 'ऋषिकेश नारायण गोटेकर' : null,
          addressLine: 'Shastri Nagar',
          addressLineMr: 'शास्त्री नगर',
          wardNo: '24',
          pollingBooth: 'Booth 1',
        },
      });
    }

    // Unauthenticated rejected
    const unauthRes = await fetch(`${baseUrl}/api/field-executives/voters?wardName=Shastri%20Nagar`);
    assert.equal(unauthRes.status, 401);

    // First scroll load defaults to 20 items
    const batch1Res = await fetch(
      `${baseUrl}/api/field-executives/voters?wardName=${encodeURIComponent('Shastri Nagar - Ward 24')}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    assert.equal(batch1Res.status, 200);
    const batch1 = await batch1Res.json();
    assert.equal(batch1.ward.wardNo, '24');
    assert.equal(batch1.ward.wardName, 'Shastri Nagar - Ward 24');
    assert.equal(batch1.data.length, 20);
    assert.equal(batch1.pagination.total, 35);
    assert.equal(batch1.pagination.limit, 20);
    assert.equal(batch1.pagination.offset, 0);
    assert.equal(batch1.pagination.totalPages, 3);
    assert.equal(batch1.pagination.hasMore, true);
    assert.equal(batch1.pagination.nextPage, 2);
    assert.equal(batch1.pagination.nextOffset, 20);
    assert.equal(batch1.pagination.nextLimit, 10);

    // Second scroll load (page=2) returns batch of 10 items (20..29)
    const batch2Res = await fetch(
      `${baseUrl}/api/field-executives/voters?wardName=${encodeURIComponent('Shastri Nagar - Ward 24')}&page=2`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    assert.equal(batch2Res.status, 200);
    const batch2 = await batch2Res.json();
    assert.equal(batch2.data.length, 10);
    assert.equal(batch2.pagination.limit, 10);
    assert.equal(batch2.pagination.offset, 20);
    assert.equal(batch2.pagination.hasMore, true);
    assert.equal(batch2.pagination.nextPage, 3);
    assert.equal(batch2.pagination.nextOffset, 30);

    // Third scroll load (offset=30) returns remaining 5 items (30..34)
    const batch3Res = await fetch(
      `${baseUrl}/api/field-executives/voters?wardName=${encodeURIComponent('Shastri Nagar - Ward 24')}&offset=30`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    assert.equal(batch3Res.status, 200);
    const batch3 = await batch3Res.json();
    assert.equal(batch3.data.length, 5);
    assert.equal(batch3.pagination.hasMore, false);
    assert.equal(batch3.pagination.nextOffset, null);

    // Ensure no overlap across scroll batches (20 + 10 + 5 = 35 unique IDs)
    const allIds = new Set([
      ...batch1.data.map((v) => v.id),
      ...batch2.data.map((v) => v.id),
      ...batch3.data.map((v) => v.id),
    ]);
    assert.equal(allIds.size, 35);

    // Marathi search matches English voter names AND Marathi wardName works
    const marathiSearchRes = await fetch(
      `${baseUrl}/api/field-executives/voters?wardName=${encodeURIComponent('शास्त्री नगर')}&search=${encodeURIComponent('शर्मा')}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    assert.equal(marathiSearchRes.status, 200);
    const marathiSearch = await marathiSearchRes.json();
    assert.equal(marathiSearch.ward.wardNo, '24');
    assert.ok(marathiSearch.data.length >= 4);
    assert.ok(marathiSearch.data.some((v) => v.fullName.includes('Sharma')));

    // English search matches Marathi Devanagari voter name ('राजेश पाटील')
    const englishToMarathiRes = await fetch(
      `${baseUrl}/api/field-executives/voters?wardName=Shastri&search=Patil`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    assert.equal(englishToMarathiRes.status, 200);
    const englishToMarathi = await englishToMarathiRes.json();
    assert.ok(englishToMarathi.data.some((v) => v.fullName === 'राजेश पाटील'));

    // Saved Marathi names are returned directly when language toggles to Marathi (?lang=mr / x-lang: mr)
    const mrSavedSearchRes = await fetch(
      `${baseUrl}/api/field-executives/voters?wardName=Shastri&search=${encodeURIComponent('ऋषिकेश')}&lang=mr`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    assert.equal(mrSavedSearchRes.status, 200);
    const mrSavedSearch = await mrSavedSearchRes.json();
    const mrSavedVoter = mrSavedSearch.data.find((v) => v.id === extraStartId + 1);
    assert.ok(mrSavedVoter);
    assert.equal(mrSavedVoter.fullName, 'ऋषिकेश नारायण गोटेकर');
    assert.equal(mrSavedVoter.fullNameMr, 'ऋषिकेश नारायण गोटेकर');
    assert.equal(mrSavedVoter.relativeName, 'नारायण गोटेकर');
    assert.equal(mrSavedVoter.wardName, 'शास्त्री नगर - प्रभाग २४');

    const mrSavedDetailRes = await fetch(
      `${baseUrl}/api/field-executives/voters/${extraStartId + 1}`,
      { headers: { Authorization: `Bearer ${token}`, 'x-lang': 'mr' } },
    );
    assert.equal(mrSavedDetailRes.status, 200);
    const mrSavedDetail = await mrSavedDetailRes.json();
    assert.equal(mrSavedDetail.fullName, 'ऋषिकेश नारायण गोटेकर');
    assert.equal(mrSavedDetail.family.headName, 'ऋषिकेश नारायण गोटेकर');
    assert.equal(mrSavedDetail.family.addressLine, 'शास्त्री नगर');

    const enSavedDetailRes = await fetch(
      `${baseUrl}/api/field-executives/voters/${extraStartId + 1}?lang=en`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    assert.equal(enSavedDetailRes.status, 200);
    const enSavedDetail = await enSavedDetailRes.json();
    assert.equal(enSavedDetail.fullName, 'Rushikesh Narayan Gotekar');
    assert.equal(enSavedDetail.fullNameMr, 'ऋषिकेश नारायण गोटेकर');

    // Executive get voter by ID: own party succeeds, cross-party is 403, missing is 404, invalid is 400
    const ownVoter = batch1.data[0];
    const ownVoterRes = await fetch(`${baseUrl}/api/field-executives/voters/${ownVoter.id}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(ownVoterRes.status, 200);
    const ownVoterBody = await ownVoterRes.json();
    assert.equal(ownVoterBody.id, ownVoter.id);
    assert.equal(ownVoterBody.partyCode, 'PTY-DL-01');
    assert.equal(ownVoterBody.family.familyCode, 'FAM-W24-001');
    assert.equal(ownVoterBody.family.memberCount, 4);
    assert.equal(ownVoterBody.family.members.length, 4);

    const otherPartyVoter = voterRepo.rows.find((v) => v.partyCode === 'PTY-MH-02');
    const crossPartyVoterRes = await fetch(
      `${baseUrl}/api/field-executives/voters/${otherPartyVoter.id}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    assert.equal(crossPartyVoterRes.status, 403);

    const missingVoterRes = await fetch(`${baseUrl}/api/field-executives/voters/999999`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(missingVoterRes.status, 404);

    const invalidVoterIdRes = await fetch(`${baseUrl}/api/field-executives/voters/abc`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(invalidVoterIdRes.status, 400);

    // Executive updating one voter's color code automatically updates all family members to same color
    const statusPatchRes = await fetch(
      `${baseUrl}/api/field-executives/voters/${ownVoter.id}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ colorCode: 'blue' }),
      },
    );
    assert.equal(statusPatchRes.status, 200);
    const statusPatchBody = await statusPatchRes.json();
    assert.equal(statusPatchBody.colorCode, 'blue');
    assert.equal(statusPatchBody.status, 'blue');
    assert.equal(statusPatchBody.isVisited, true);
    assert.equal(statusPatchBody.total_pr_visit_count, (ownVoter.total_pr_visit_count ?? 0) + 1);
    assert.equal(statusPatchBody.event_visit_count, 0);
    assert.equal(statusPatchBody.family.members.length, 4);
    assert.ok(
      statusPatchBody.family.members.every(
        (m) =>
          m.colorCode === 'blue' &&
          m.status === 'blue' &&
          m.isVisited === true &&
          m.total_pr_visit_count >= 1,
      ),
    );

    const siblingId = statusPatchBody.family.members.find((m) => m.id !== ownVoter.id).id;
    const siblingRes = await fetch(`${baseUrl}/api/field-executives/voters/${siblingId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(siblingRes.status, 200);

    // Executive can mark an individual family member as shifted or dead (or clear back to active)
    const shiftedRes = await fetch(
      `${baseUrl}/api/field-executives/voters/${ownVoter.id}/condition`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ condition: 'shifted' }),
      },
    );
    assert.equal(shiftedRes.status, 200);
    const shiftedBody = await shiftedRes.json();
    assert.equal(shiftedBody.voterCondition, 'shifted');
    assert.equal(shiftedBody.isShifted, true);
    assert.equal(shiftedBody.isDead, false);

    const deadRes = await fetch(
      `${baseUrl}/api/field-executives/voters/${ownVoter.id}/condition`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ condition: 'dead' }),
      },
    );
    assert.equal(deadRes.status, 200);
    const deadBody = await deadRes.json();
    assert.equal(deadBody.voterCondition, 'dead');
    assert.equal(deadBody.isShifted, false);
    assert.equal(deadBody.isDead, true);

    const clearCondRes = await fetch(
      `${baseUrl}/api/field-executives/voters/${ownVoter.id}/condition`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ condition: 'active' }),
      },
    );
    assert.equal(clearCondRes.status, 200);
    const clearCondBody = await clearCondRes.json();
    assert.equal(clearCondBody.voterCondition, null);
    assert.equal(clearCondBody.isShifted, false);
    assert.equal(clearCondBody.isDead, false);

    const badCondRes = await fetch(
      `${baseUrl}/api/field-executives/voters/${ownVoter.id}/condition`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ condition: 'invalid_option' }),
      },
    );
    assert.equal(badCondRes.status, 400);

    // Executive voter counts & ward status chart endpoint
    const countsRes = await fetch(`${baseUrl}/api/field-executives/reports/voter-counts`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(countsRes.status, 200);
    const countsBody = await countsRes.json();
    assert.equal(typeof countsBody.totalVotersCount, 'number');
    assert.equal(typeof countsBody.visitedVotersCount, 'number');
    assert.equal(typeof countsBody.supportsPercent, 'number');
    assert.ok(Array.isArray(countsBody.wardStatusCounts));
    assert.equal(countsBody.chartSegments.length, 3);
    assert.deepEqual(
      countsBody.chartSegments.map((s) => s.key),
      ['green', 'yellow', 'red'],
    );

    // Marathi & English language toggler (?lang=mr vs ?lang=en)
    const mrCountsRes = await fetch(`${baseUrl}/api/field-executives/reports/voter-counts?lang=mr`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(mrCountsRes.status, 200);
    const mrCountsBody = await mrCountsRes.json();
    assert.equal(mrCountsBody.chartSegments[0].label, 'हिरवा');

    const mrVoterRes = await fetch(`${baseUrl}/api/field-executives/voters/${ownVoter.id}?lang=mr`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(mrVoterRes.status, 200);
    const mrVoterBody = await mrVoterRes.json();
    assert.equal(mrVoterBody.colorLabel, 'निळा');
    assert.equal(mrVoterBody.statusLabel, 'निळा');

    // Data mismatch record creation & retrieval
    const mismatchRes = await fetch(`${baseUrl}/api/field-executives/voters/${ownVoter.id}/mismatch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        mobileNo: '9876543210',
        whatsappNo: '9876543210',
        position: 'Secretary',
        newAddress: 'Plot 12, Nigdi',
        society: 'Gokul Dham',
        flatNo: 'B-202',
        email: 'voter@example.com',
        dob: '1990-05-15',
        moreInfo1: 'Info 1',
        moreInfo2: 'Info 2',
        moreInfo3: 'Info 3',
      }),
    });
    assert.equal(mismatchRes.status, 201);
    const mismatchBody = await mismatchRes.json();
    assert.equal(mismatchBody.society, 'Gokul Dham');
    assert.equal(mismatchBody.flatNo, 'B-202');
    const siblingBody = await siblingRes.json();
    assert.equal(siblingBody.colorCode, 'blue');
    assert.equal(siblingBody.status, 'blue');

    const crossPartyStatusRes = await fetch(
      `${baseUrl}/api/field-executives/voters/${otherPartyVoter.id}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ colorCode: 'blue' }),
      },
    );
    assert.equal(crossPartyStatusRes.status, 403);

    // Executive mark / unmark voter as VIP + filter by isVip=true
    const vipDefaultRes = await fetch(`${baseUrl}/api/field-executives/voters/${ownVoter.id}/vip`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(vipDefaultRes.status, 200);
    const vipDefaultBody = await vipDefaultRes.json();
    assert.equal(vipDefaultBody.isVip, true);
    assert.equal(vipDefaultBody.family.members.length, 4);

    const vipListRes = await fetch(`${baseUrl}/api/field-executives/voters?isVip=true`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(vipListRes.status, 200);
    const vipListBody = await vipListRes.json();
    assert.equal(vipListBody.data.length, 1);
    assert.equal(vipListBody.data[0].id, ownVoter.id);

    const vipOffRes = await fetch(`${baseUrl}/api/field-executives/voters/${ownVoter.id}/vip`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ isVip: false }),
    });
    assert.equal(vipOffRes.status, 200);
    const vipOffBody = await vipOffRes.json();
    assert.equal(vipOffBody.isVip, false);

    const badVipRes = await fetch(`${baseUrl}/api/field-executives/voters/${ownVoter.id}/vip`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ isVip: 'yes' }),
    });
    assert.equal(badVipRes.status, 400);

    const crossPartyVipRes = await fetch(
      `${baseUrl}/api/field-executives/voters/${otherPartyVoter.id}/vip`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ isVip: true }),
      },
    );
    assert.equal(crossPartyVipRes.status, 403);

    // Executive reports: ward-wise stats, visits-trend (AreaProgress[]), and ward-progress (%)
    const unauthStatsRes = await fetch(`${baseUrl}/api/field-executives/reports/stats`);
    assert.equal(unauthStatsRes.status, 401);

    const execStatsRes = await fetch(`${baseUrl}/api/field-executives/reports/stats`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(execStatsRes.status, 200);
    const execStats = await execStatsRes.json();
    assert.equal(execStats.partyCode, 'PTY-DL-01');
    assert.equal(execStats.totalVoters, 39);
    assert.equal(execStats.visitedVoters, 21);
    assert.equal(execStats.pendingVoters, 18);
    assert.equal(execStats.byWard.length, 2);

    const ward25StatsRes = await fetch(
      `${baseUrl}/api/field-executives/reports/stats?wardName=Laxmi`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    assert.equal(ward25StatsRes.status, 200);
    const ward25Stats = await ward25StatsRes.json();
    assert.equal(ward25Stats.totalVoters, 4);
    assert.equal(ward25Stats.visitedVoters, 3);
    assert.equal(ward25Stats.pendingVoters, 1);

    const visitsTrendRes = await fetch(`${baseUrl}/api/field-executives/reports/visits-trend`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(visitsTrendRes.status, 200);
    const visitsTrend = await visitsTrendRes.json();
    assert.ok(Array.isArray(visitsTrend) && visitsTrend.length >= 2);
    assert.equal(typeof visitsTrend[0].name, 'string');
    assert.equal(typeof visitsTrend[0].percentage, 'number');
    assert.equal(typeof visitsTrend[0].visitedCount, 'number');
    assert.equal(typeof visitsTrend[0].totalCount, 'number');

    const wardProgressRes = await fetch(`${baseUrl}/api/field-executives/reports/ward-progress`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(wardProgressRes.status, 200);
    const wardProgress = await wardProgressRes.json();
    assert.equal(wardProgress.length, 2);
    const w25Progress = wardProgress.find((w) => w.wardNo === '25');
    assert.equal(w25Progress.percentage, 75);
  });

  it('supports staff roles (field_executive, event_executive, pr_office_executive) via /api/staff and /api/admin/staff', async () => {
    // 1. Public role list endpoint
    const rolesRes = await fetch(`${baseUrl}/api/staff/roles`);
    assert.equal(rolesRes.status, 200);
    const rolesBody = await rolesRes.json();
    assert.deepEqual(
      rolesBody.roles.map((r) => r.role),
      ['field_executive', 'event_executive', 'pr_office_executive'],
    );

    const feRolesRes = await fetch(`${baseUrl}/api/field-executives/roles`);
    assert.equal(feRolesRes.status, 200);

    // 2. Admin login
    const adminLoginRes = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'fe.admin@voterapp.com',
        password: 'Password123!',
      }),
    });
    assert.equal(adminLoginRes.status, 200);
    const { token: adminToken } = await adminLoginRes.json();

    // 3. Reject invalid staff role on signup
    const badRoleRes = await fetch(`${baseUrl}/api/staff/signup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: 'Invalid Role Staff',
        phone: '9811234999',
        email: 'badrole@voterapp.com',
        password: 'Password123!',
        partyCode: 'PTY-DL-01',
        role: 'super_boss',
      }),
    });
    assert.equal(badRoleRes.status, 400);

    // 4. Signup event_executive and pr_office_executive via /api/staff/signup
    const eventSignupRes = await fetch(`${baseUrl}/api/staff/signup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: 'Sneha Kulkarni',
        phone: '9811234570',
        email: 'sneha.event@voterapp.com',
        password: 'Password123!',
        partyCode: 'PTY-DL-01',
        role: 'event_executive',
      }),
    });
    assert.equal(eventSignupRes.status, 201);
    const eventSignupBody = await eventSignupRes.json();
    assert.equal(eventSignupBody.fieldExecutive.role, 'event_executive');

    const prSignupRes = await fetch(`${baseUrl}/api/staff/signup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: 'Rohan Deshmukh',
        phone: '9811234571',
        email: 'rohan.pr@voterapp.com',
        password: 'Password123!',
        partyCode: 'PTY-DL-01',
        role: 'pr_office_executive',
      }),
    });
    assert.equal(prSignupRes.status, 201);
    const prSignupBody = await prSignupRes.json();
    assert.equal(prSignupBody.fieldExecutive.role, 'pr_office_executive');

    // 5. Signin via /api/staff/signin includes role in user & JWT, and /api/staff/me returns role
    const staffSigninRes = await fetch(`${baseUrl}/api/staff/signin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: 'sneha.event@voterapp.com',
        password: 'Password123!',
      }),
    });
    assert.equal(staffSigninRes.status, 200);
    const staffSigninBody = await staffSigninRes.json();
    assert.equal(staffSigninBody.role, 'event_executive');
    assert.equal(staffSigninBody.fieldExecutive.role, 'event_executive');
    const decodedToken = jwt.decode(staffSigninBody.token);
    assert.equal(decodedToken.role, 'event_executive');
    assert.equal(decodedToken.type, 'field_executive');

    const staffMeRes = await fetch(`${baseUrl}/api/staff/me`, {
      headers: { Authorization: `Bearer ${staffSigninBody.token}` },
    });
    assert.equal(staffMeRes.status, 200);
    const staffMeBody = await staffMeRes.json();
    assert.equal(staffMeBody.fieldExecutive.role, 'event_executive');

    // 6. Admin list /api/admin/staff with role filter & reject invalid role filter
    const invalidFilterRes = await fetch(`${baseUrl}/api/admin/staff?role=unknown_role`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(invalidFilterRes.status, 400);

    const eventListRes = await fetch(`${baseUrl}/api/admin/staff?role=event_executive`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(eventListRes.status, 200);
    const eventListBody = await eventListRes.json();
    assert.equal(eventListBody.data.length, 1);
    assert.equal(eventListBody.data[0].email, 'sneha.event@voterapp.com');
    assert.equal(eventListBody.data[0].role, 'event_executive');

    const prListRes = await fetch(`${baseUrl}/api/admin/field-executives?role=pr_office_executive`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(prListRes.status, 200);
    const prListBody = await prListRes.json();
    assert.equal(prListBody.data.length, 1);
    assert.equal(prListBody.data[0].role, 'pr_office_executive');

    // 7. Only pr_office_executive can increment voter total_pr_visit_count via pr-office-visit route
    const targetVoter = voterRepo.rows.find((v) => v.partyCode === 'PTY-DL-01');
    const otherPartyTarget = voterRepo.rows.find((v) => v.partyCode !== 'PTY-DL-01');
    const initialPrCount = targetVoter.total_pr_visit_count ?? 0;

    // Unauthenticated -> 401
    const unauthPrVisitRes = await fetch(
      `${baseUrl}/api/staff/voters/${targetVoter.id}/pr-office-visit`,
      { method: 'PATCH' },
    );
    assert.equal(unauthPrVisitRes.status, 401);

    // event_executive -> 403
    const forbiddenPrVisitRes = await fetch(
      `${baseUrl}/api/staff/voters/${targetVoter.id}/pr-office-visit`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${staffSigninBody.token}` },
      },
    );
    assert.equal(forbiddenPrVisitRes.status, 403);

    // Sign in as pr_office_executive
    const prSigninRes = await fetch(`${baseUrl}/api/staff/signin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: 'rohan.pr@voterapp.com',
        password: 'Password123!',
      }),
    });
    assert.equal(prSigninRes.status, 200);
    const { token: prToken } = await prSigninRes.json();

    // PATCH increments by 1 (no body needed)
    const prVisitPatchRes = await fetch(
      `${baseUrl}/api/staff/voters/${targetVoter.id}/pr-office-visit`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${prToken}` },
      },
    );
    assert.equal(prVisitPatchRes.status, 200);
    const prVisitPatchBody = await prVisitPatchRes.json();
    assert.equal(prVisitPatchBody.total_pr_visit_count, initialPrCount + 1);

    // POST alias also increments by 1
    const prVisitPostRes = await fetch(
      `${baseUrl}/api/field-executives/voters/${targetVoter.id}/pr-office-visit`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${prToken}` },
      },
    );
    assert.equal(prVisitPostRes.status, 200);
    const prVisitPostBody = await prVisitPostRes.json();
    assert.equal(prVisitPostBody.total_pr_visit_count, initialPrCount + 2);

    // Cross-party voter -> 403, missing -> 404, invalid ID -> 400
    const crossPartyPrRes = await fetch(
      `${baseUrl}/api/staff/voters/${otherPartyTarget.id}/pr-office-visit`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${prToken}` },
      },
    );
    assert.equal(crossPartyPrRes.status, 403);

    const missingPrRes = await fetch(`${baseUrl}/api/staff/voters/999999/pr-office-visit`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${prToken}` },
    });
    assert.equal(missingPrRes.status, 404);

    const badIdPrRes = await fetch(`${baseUrl}/api/staff/voters/abc/pr-office-visit`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${prToken}` },
    });
    assert.equal(badIdPrRes.status, 400);

    // 7a2. pr_office_executive sends voterId and search (reason) -> saves in pr_visit_reasons array
    const missingReasonRes = await fetch(`${baseUrl}/api/staff/voters/pr-office-visit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${prToken}`,
      },
      body: JSON.stringify({ voterId: targetVoter.id, search: '   ' }),
    });
    assert.equal(missingReasonRes.status, 400);

    const prBodyReason1Res = await fetch(`${baseUrl}/api/staff/voters/pr-office-visit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${prToken}`,
      },
      body: JSON.stringify({ voterId: targetVoter.id, search: 'Ration card correction' }),
    });
    assert.equal(prBodyReason1Res.status, 200);
    const prBodyReason1 = await prBodyReason1Res.json();
    assert.equal(prBodyReason1.total_pr_visit_count, initialPrCount + 3);
    assert.deepEqual(prBodyReason1.pr_visit_reasons, ['Ration card correction']);

    const prParamReason2Res = await fetch(
      `${baseUrl}/api/field-executives/voters/${targetVoter.id}/pr-office-visit`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${prToken}`,
        },
        body: JSON.stringify({ search: 'Water supply issue' }),
      },
    );
    assert.equal(prParamReason2Res.status, 200);
    const prParamReason2 = await prParamReason2Res.json();
    assert.equal(prParamReason2.total_pr_visit_count, initialPrCount + 4);
    assert.deepEqual(prParamReason2.pr_visit_reasons, [
      'Ration card correction',
      'Water supply issue',
    ]);

    // 7b. Only event_executive can increment voter event_visit_count via event-visit route
    const initialEventCount = targetVoter.event_visit_count ?? 0;

    // Unauthenticated -> 401
    const unauthEventVisitRes = await fetch(
      `${baseUrl}/api/staff/voters/${targetVoter.id}/event-visit`,
      { method: 'PATCH' },
    );
    assert.equal(unauthEventVisitRes.status, 401);

    // pr_office_executive -> 403
    const forbiddenEventVisitRes = await fetch(
      `${baseUrl}/api/staff/voters/${targetVoter.id}/event-visit`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${prToken}` },
      },
    );
    assert.equal(forbiddenEventVisitRes.status, 403);

    // event_executive PATCH increments event_visit_count by 1
    const eventVisitPatchRes = await fetch(
      `${baseUrl}/api/staff/voters/${targetVoter.id}/event-visit`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${staffSigninBody.token}` },
      },
    );
    assert.equal(eventVisitPatchRes.status, 200);
    const eventVisitPatchBody = await eventVisitPatchRes.json();
    assert.equal(eventVisitPatchBody.event_visit_count, initialEventCount + 1);

    // POST alias also increments by 1
    const eventVisitPostRes = await fetch(
      `${baseUrl}/api/field-executives/voters/${targetVoter.id}/event-visit`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${staffSigninBody.token}` },
      },
    );
    assert.equal(eventVisitPostRes.status, 200);
    const eventVisitPostBody = await eventVisitPostRes.json();
    assert.equal(eventVisitPostBody.event_visit_count, initialEventCount + 2);

    // Cross-party -> 403, missing -> 404, invalid ID -> 400
    const crossPartyEvRes = await fetch(
      `${baseUrl}/api/staff/voters/${otherPartyTarget.id}/event-visit`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${staffSigninBody.token}` },
      },
    );
    assert.equal(crossPartyEvRes.status, 403);

    const missingEvRes = await fetch(`${baseUrl}/api/staff/voters/999999/event-visit`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${staffSigninBody.token}` },
    });
    assert.equal(missingEvRes.status, 404);

    const badIdEvRes = await fetch(`${baseUrl}/api/staff/voters/abc/event-visit`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${staffSigninBody.token}` },
    });
    assert.equal(badIdEvRes.status, 400);

    // 7c. event_executive sends voterId and eventId -> saves visited_event_ids array & deduplicates
    const missingBodyEvRes = await fetch(`${baseUrl}/api/staff/voters/event-visit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${staffSigninBody.token}`,
      },
      body: JSON.stringify({ voterId: targetVoter.id }),
    });
    assert.equal(missingBodyEvRes.status, 400);

    const missingEventRes = await fetch(`${baseUrl}/api/staff/voters/event-visit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${staffSigninBody.token}`,
      },
      body: JSON.stringify({ voterId: targetVoter.id, eventId: 9999 }),
    });
    assert.equal(missingEventRes.status, 404);

    const crossPartyEventRes = await fetch(`${baseUrl}/api/staff/voters/event-visit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${staffSigninBody.token}`,
      },
      body: JSON.stringify({ voterId: targetVoter.id, eventId: 3 }),
    });
    assert.equal(crossPartyEventRes.status, 403);

    const recordEv1Res = await fetch(`${baseUrl}/api/staff/voters/event-visit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${staffSigninBody.token}`,
      },
      body: JSON.stringify({ voterId: targetVoter.id, eventId: 1 }),
    });
    assert.equal(recordEv1Res.status, 200);
    const recordEv1Body = await recordEv1Res.json();
    assert.deepEqual(recordEv1Body.visited_event_ids, [1]);
    assert.equal(recordEv1Body.event_visit_count, initialEventCount + 3);

    // Repeating same (voterId, eventId) keeps visited_event_ids deduplicated & doesn't double-count
    const dupEv1Res = await fetch(`${baseUrl}/api/staff/voters/event-visit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${staffSigninBody.token}`,
      },
      body: JSON.stringify({ voterId: targetVoter.id, eventId: 1 }),
    });
    assert.equal(dupEv1Res.status, 200);
    const dupEv1Body = await dupEv1Res.json();
    assert.deepEqual(dupEv1Body.visited_event_ids, [1]);
    assert.equal(dupEv1Body.event_visit_count, initialEventCount + 3);

    // Sending eventId on /:id/event-visit also appends to visited_event_ids
    const recordEv2Res = await fetch(
      `${baseUrl}/api/field-executives/voters/${targetVoter.id}/event-visit`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${staffSigninBody.token}`,
        },
        body: JSON.stringify({ eventId: 2 }),
      },
    );
    assert.equal(recordEv2Res.status, 200);
    const recordEv2Body = await recordEv2Res.json();
    assert.deepEqual(recordEv2Body.visited_event_ids, [1, 2]);
    assert.equal(recordEv2Body.event_visit_count, initialEventCount + 4);

    // 7d. Only event_executive can list event names with IDs via GET /events and /events/:id
    const forbiddenEventsRes = await fetch(`${baseUrl}/api/staff/events`, {
      headers: { Authorization: `Bearer ${prToken}` },
    });
    assert.equal(forbiddenEventsRes.status, 403);

    const listEventsRes = await fetch(`${baseUrl}/api/staff/events`, {
      headers: { Authorization: `Bearer ${staffSigninBody.token}` },
    });
    assert.equal(listEventsRes.status, 200);
    const listEventsBody = await listEventsRes.json();
    assert.deepEqual(listEventsBody.events, [
      { id: 1, eventName: 'Delhi Sabha' },
      { id: 2, eventName: 'Ward 24 Townhall' },
    ]);
    assert.deepEqual(listEventsBody.data, listEventsBody.events);

    const searchEventsRes = await fetch(`${baseUrl}/api/field-executives/events?search=Townhall`, {
      headers: { Authorization: `Bearer ${staffSigninBody.token}` },
    });
    assert.equal(searchEventsRes.status, 200);
    const searchEventsBody = await searchEventsRes.json();
    assert.deepEqual(searchEventsBody.events, [{ id: 2, eventName: 'Ward 24 Townhall' }]);

    const getEventRes = await fetch(`${baseUrl}/api/staff/events/1`, {
      headers: { Authorization: `Bearer ${staffSigninBody.token}` },
    });
    assert.equal(getEventRes.status, 200);
    const getEventBody = await getEventRes.json();
    assert.equal(getEventBody.id, 1);
    assert.equal(getEventBody.eventName, 'Delhi Sabha');

    const crossPartyEventGetRes = await fetch(`${baseUrl}/api/staff/events/3`, {
      headers: { Authorization: `Bearer ${staffSigninBody.token}` },
    });
    assert.equal(crossPartyEventGetRes.status, 403);

    // 7e. Only event_executive can get list of events visited by a voter ID
    const forbiddenVoterEventsRes = await fetch(
      `${baseUrl}/api/staff/voters/${targetVoter.id}/events`,
      { headers: { Authorization: `Bearer ${prToken}` } },
    );
    assert.equal(forbiddenVoterEventsRes.status, 403);

    const voterEventsListRes = await fetch(
      `${baseUrl}/api/staff/voters/${targetVoter.id}/events`,
      { headers: { Authorization: `Bearer ${staffSigninBody.token}` } },
    );
    assert.equal(voterEventsListRes.status, 200);
    const voterEventsListBody = await voterEventsListRes.json();
    assert.equal(voterEventsListBody.voterId, targetVoter.id);
    assert.deepEqual(voterEventsListBody.visited_event_ids, [1, 2]);
    assert.deepEqual(
      voterEventsListBody.events.map((e) => ({ id: e.id, eventName: e.eventName })),
      [
        { id: 1, eventName: 'Delhi Sabha' },
        { id: 2, eventName: 'Ward 24 Townhall' },
      ],
    );
    assert.deepEqual(voterEventsListBody.data, voterEventsListBody.events);

    const voterEventVisitsAliasRes = await fetch(
      `${baseUrl}/api/field-executives/voters/${targetVoter.id}/event-visits`,
      { headers: { Authorization: `Bearer ${staffSigninBody.token}` } },
    );
    assert.equal(voterEventVisitsAliasRes.status, 200);

    const crossPartyVoterEventsRes = await fetch(
      `${baseUrl}/api/staff/voters/${otherPartyTarget.id}/events`,
      { headers: { Authorization: `Bearer ${staffSigninBody.token}` } },
    );
    assert.equal(crossPartyVoterEventsRes.status, 403);

    const missingVoterEventsRes = await fetch(`${baseUrl}/api/staff/voters/999999/events`, {
      headers: { Authorization: `Bearer ${staffSigninBody.token}` },
    });
    assert.equal(missingVoterEventsRes.status, 404);

    const badVoterEventsRes = await fetch(`${baseUrl}/api/staff/voters/abc/events`, {
      headers: { Authorization: `Bearer ${staffSigninBody.token}` },
    });
    assert.equal(badVoterEventsRes.status, 400);

    // 7e. Only field_executive can change voter color code via PATCH /voters/:id/status
    const eventColorForbiddenRes = await fetch(
      `${baseUrl}/api/field-executives/voters/${targetVoter.id}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${staffSigninBody.token}`,
        },
        body: JSON.stringify({ colorCode: 'green' }),
      },
    );
    assert.equal(eventColorForbiddenRes.status, 403);

    const prColorForbiddenRes = await fetch(
      `${baseUrl}/api/staff/voters/${targetVoter.id}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${prToken}`,
        },
        body: JSON.stringify({ colorCode: 'green' }),
      },
    );
    assert.equal(prColorForbiddenRes.status, 403);

    const sharedColorForbiddenRes = await fetch(
      `${baseUrl}/api/voters/${targetVoter.id}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${prToken}`,
        },
        body: JSON.stringify({ colorCode: 'green' }),
      },
    );
    assert.equal(sharedColorForbiddenRes.status, 403);

    // 7f. Day-wise visit trend (Sunday..Saturday) for pr_office_executive and event_executive
    // Sign in as field_executive -> 403 on daily-visits-trend
    const feSigninForTrendRes = await fetch(`${baseUrl}/api/staff/signin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: 'amit.fe@voterapp.com',
        password: 'Password123!',
      }),
    });
    assert.equal(feSigninForTrendRes.status, 200);
    const { token: feToken } = await feSigninForTrendRes.json();

    const feTrendForbiddenRes = await fetch(`${baseUrl}/api/staff/reports/daily-visits-trend`, {
      headers: { Authorization: `Bearer ${feToken}` },
    });
    assert.equal(feTrendForbiddenRes.status, 403);

    // pr_office_executive gets PR office visits day-wise trend
    const prTrendRes = await fetch(`${baseUrl}/api/staff/reports/daily-visits-trend`, {
      headers: { Authorization: `Bearer ${prToken}` },
    });
    assert.equal(prTrendRes.status, 200);
    const prTrendBody = await prTrendRes.json();
    assert.equal(prTrendBody.role, 'pr_office_executive');
    assert.equal(prTrendBody.visitType, 'pr_office_visit');
    assert.equal(prTrendBody.partyCode, 'PTY-DL-01');
    assert.equal(prTrendBody.totalVisits, 4);
    assert.equal(prTrendBody.trend.length, 7);
    assert.deepEqual(
      prTrendBody.trend.map((d) => d.day),
      ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    );
    const todayName = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][
      getIndianWeekdayNumber(new Date()) - 1
    ];
    assert.equal(prTrendBody.counts[todayName], 4);

    // event_executive gets event visits day-wise trend (and supports /visit-days-trend alias)
    const eventTrendRes = await fetch(
      `${baseUrl}/api/field-executives/reports/visit-days-trend`,
      { headers: { Authorization: `Bearer ${staffSigninBody.token}` } },
    );
    assert.equal(eventTrendRes.status, 200);
    const eventTrendBody = await eventTrendRes.json();
    assert.equal(eventTrendBody.role, 'event_executive');
    assert.equal(eventTrendBody.visitType, 'event_visit');
    assert.equal(eventTrendBody.totalVisits, 2);
    assert.equal(eventTrendBody.counts[todayName], 2);

    // Invalid date filter -> 400
    const badDateTrendRes = await fetch(
      `${baseUrl}/api/staff/reports/daily-visits-trend?startDate=not-a-date`,
      { headers: { Authorization: `Bearer ${prToken}` } },
    );
    assert.equal(badDateTrendRes.status, 400);

    // 7g. Scroll-paginated (20 -> 10) visit lists with search & date filters for pr_office_executive and event_executive
    // Seed enough PR office visits and event visits to test 20 -> 10 scroll batching
    const todayIso = toIndianDateString(new Date());
    const yesterdayDate = new Date(Date.now() - 86_400_000);
    const yesterdayIso = toIndianDateString(yesterdayDate);
    while (voterRepo.prOfficeVisits.length < 25) {
      voterRepo.prOfficeVisits.push({
        id: voterRepo.prOfficeVisits.length + 1,
        voterId: targetVoter.id,
        partyCode: 'PTY-DL-01',
        executiveId: prSignupBody.fieldExecutive.id,
        reason: `Batch Reason ${voterRepo.prOfficeVisits.length + 1}`,
        visitedAt: voterRepo.prOfficeVisits.length === 4 ? yesterdayDate : new Date(),
      });
    }
    while (voterRepo.eventVisitLogs.length < 25) {
      voterRepo.eventVisitLogs.push({
        id: voterRepo.eventVisitLogs.length + 1,
        voterId: targetVoter.id,
        eventId: voterRepo.eventVisitLogs.length % 2 === 0 ? 1 : 2,
        partyCode: 'PTY-DL-01',
        visitedAt: voterRepo.eventVisitLogs.length === 2 ? yesterdayDate : new Date(),
      });
    }

    // Wrong roles -> 403
    assert.equal(
      (
        await fetch(`${baseUrl}/api/staff/pr-office-visits`, {
          headers: { Authorization: `Bearer ${staffSigninBody.token}` },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/staff/event-visits`, {
          headers: { Authorization: `Bearer ${prToken}` },
        })
      ).status,
      403,
    );

    // PR office visits: first load -> 20 items, second scroll load -> 5 remaining (batch size 10)
    const prListPage1Res = await fetch(`${baseUrl}/api/staff/pr-office-visits`, {
      headers: { Authorization: `Bearer ${prToken}` },
    });
    assert.equal(prListPage1Res.status, 200);
    const prListPage1 = await prListPage1Res.json();
    assert.equal(prListPage1.data.length, 20);
    assert.equal(prListPage1.pagination.limit, 20);
    assert.equal(prListPage1.pagination.hasMore, true);
    assert.equal(prListPage1.pagination.nextOffset, 20);
    assert.equal(prListPage1.pagination.nextLimit, 10);
    assert.match(prListPage1.data[0].visitedAt, /\d{2}\s+[A-Za-z]{3}\s+\d{4},\s+\d{2}:\d{2}\s+[ap]m/i);

    const prListPage2Res = await fetch(
      `${baseUrl}/api/field-executives/pr-visits?page=2`,
      { headers: { Authorization: `Bearer ${prToken}` } },
    );
    assert.equal(prListPage2Res.status, 200);
    const prListPage2 = await prListPage2Res.json();
    assert.equal(prListPage2.data.length, 5);
    assert.equal(prListPage2.pagination.limit, 10);
    assert.equal(prListPage2.pagination.offset, 20);
    assert.equal(prListPage2.pagination.hasMore, false);

    // PR search by reason & date filter
    const prSearchRes = await fetch(
      `${baseUrl}/api/staff/pr-office-visits?search=${encodeURIComponent('Ration card')}`,
      { headers: { Authorization: `Bearer ${prToken}` } },
    );
    assert.equal(prSearchRes.status, 200);
    const prSearchBody = await prSearchRes.json();
    assert.equal(prSearchBody.data.length, 1);
    assert.equal(prSearchBody.data[0].reason, 'Ration card correction');

    const prYesterdayRes = await fetch(
      `${baseUrl}/api/staff/pr-office-visits?date=${yesterdayIso}`,
      { headers: { Authorization: `Bearer ${prToken}` } },
    );
    assert.equal(prYesterdayRes.status, 200);
    assert.equal((await prYesterdayRes.json()).data.length, 1);

    assert.equal(
      (
        await fetch(`${baseUrl}/api/staff/pr-office-visits?date=bad-date`, {
          headers: { Authorization: `Bearer ${prToken}` },
        })
      ).status,
      400,
    );

    // Event visits: first load -> 20 items, second scroll load -> 5 remaining (batch size 10)
    const evListPage1Res = await fetch(`${baseUrl}/api/staff/event-visits`, {
      headers: { Authorization: `Bearer ${staffSigninBody.token}` },
    });
    assert.equal(evListPage1Res.status, 200);
    const evListPage1 = await evListPage1Res.json();
    assert.equal(evListPage1.data.length, 20);
    assert.equal(evListPage1.pagination.limit, 20);
    assert.equal(evListPage1.pagination.hasMore, true);
    assert.equal(evListPage1.pagination.nextOffset, 20);
    assert.equal(evListPage1.pagination.nextLimit, 10);

    const evListPage2Res = await fetch(
      `${baseUrl}/api/field-executives/event-visits?offset=20`,
      { headers: { Authorization: `Bearer ${staffSigninBody.token}` } },
    );
    assert.equal(evListPage2Res.status, 200);
    const evListPage2 = await evListPage2Res.json();
    assert.equal(evListPage2.data.length, 5);
    assert.equal(evListPage2.pagination.limit, 10);
    assert.equal(evListPage2.pagination.offset, 20);

    // Event search & date filter
    const evSearchRes = await fetch(
      `${baseUrl}/api/staff/event-visits?search=Townhall&startDate=${todayIso}&endDate=${todayIso}`,
      { headers: { Authorization: `Bearer ${staffSigninBody.token}` } },
    );
    assert.equal(evSearchRes.status, 200);
    const evSearchBody = await evSearchRes.json();
    assert.ok(evSearchBody.data.length > 0);
    assert.ok(evSearchBody.data.every((item) => item.eventName === 'Ward 24 Townhall'));
    assert.match(evSearchBody.data[0].visitedAt, /\d{2}\s+[A-Za-z]{3}\s+\d{4},\s+\d{2}:\d{2}\s+[ap]m/i);

    // 7h. PR office visit list by voter ID (GET /voters/:id/pr-office-visits & ?voterId=)
    const secondPartyVoter = voterRepo.rows.find((v) => v.partyCode === 'PTY-DL-01' && v.id !== targetVoter.id);
    assert.ok(secondPartyVoter);

    const byVoterRes = await fetch(
      `${baseUrl}/api/staff/voters/${targetVoter.id}/pr-office-visits`,
      { headers: { Authorization: `Bearer ${prToken}` } },
    );
    assert.equal(byVoterRes.status, 200);
    const byVoterBody = await byVoterRes.json();
    assert.equal(byVoterBody.voterId, targetVoter.id);
    assert.equal(byVoterBody.visits.length, 20);
    assert.equal(byVoterBody.pagination.total, 25);
    assert.equal(byVoterBody.pagination.hasMore, true);

    const emptyVoterPrRes = await fetch(
      `${baseUrl}/api/field-executives/voters/${secondPartyVoter.id}/pr-visits`,
      { headers: { Authorization: `Bearer ${prToken}` } },
    );
    assert.equal(emptyVoterPrRes.status, 200);
    const emptyVoterPrBody = await emptyVoterPrRes.json();
    assert.equal(emptyVoterPrBody.visits.length, 0);

    const queryVoterPrRes = await fetch(
      `${baseUrl}/api/staff/pr-office-visits?voterId=${targetVoter.id}&page=2`,
      { headers: { Authorization: `Bearer ${prToken}` } },
    );
    assert.equal(queryVoterPrRes.status, 200);
    assert.equal((await queryVoterPrRes.json()).data.length, 5);

    assert.equal(
      (
        await fetch(`${baseUrl}/api/staff/voters/${targetVoter.id}/pr-office-visits`, {
          headers: { Authorization: `Bearer ${staffSigninBody.token}` },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/staff/voters/${otherPartyTarget.id}/pr-office-visits`, {
          headers: { Authorization: `Bearer ${prToken}` },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/staff/voters/999999/pr-office-visits`, {
          headers: { Authorization: `Bearer ${prToken}` },
        })
      ).status,
      404,
    );

    // 8. Admin updates a staff member's role via PATCH /api/admin/staff/:id/role
    const updateRoleRes = await fetch(
      `${baseUrl}/api/admin/staff/${prSignupBody.fieldExecutive.id}/role`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ role: 'event_executive' }),
      },
    );
    assert.equal(updateRoleRes.status, 200);
    const updateRoleBody = await updateRoleRes.json();
    assert.equal(updateRoleBody.staff.role, 'event_executive');
    assert.equal(updateRoleBody.fieldExecutive.role, 'event_executive');

    const badUpdateRoleRes = await fetch(
      `${baseUrl}/api/admin/field-executives/${prSignupBody.fieldExecutive.id}/role`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ role: 'invalid' }),
      },
    );
    assert.equal(badUpdateRoleRes.status, 400);
  });

  it('documents field executive endpoints in OpenAPI spec', async () => {
    const res = await fetch(`${baseUrl}/api-docs.json`);
    assert.equal(res.status, 200);
    const spec = await res.json();
    assert.ok(spec.paths['/api/field-executives/roles']);
    assert.ok(spec.paths['/api/field-executives/signup']);
    assert.ok(spec.paths['/api/field-executives/signin']);
    assert.ok(spec.paths['/api/field-executives/me']);
    assert.ok(spec.paths['/api/field-executives/my-party']);
    assert.ok(spec.paths['/api/field-executives/voters']);
    assert.ok(spec.paths['/api/field-executives/voters/{id}']);
    assert.ok(spec.paths['/api/field-executives/voters/{id}/status']);
    assert.ok(spec.paths['/api/field-executives/voters/{id}/vip']);
    assert.ok(spec.paths['/api/field-executives/voters/pr-office-visit']);
    assert.ok(spec.paths['/api/staff/voters/pr-office-visit']);
    assert.ok(spec.paths['/api/field-executives/voters/{id}/pr-office-visit']);
    assert.ok(spec.paths['/api/staff/voters/{id}/pr-office-visit']);
    assert.ok(spec.paths['/api/field-executives/voters/event-visit']);
    assert.ok(spec.paths['/api/staff/voters/event-visit']);
    assert.ok(spec.paths['/api/field-executives/voters/{id}/event-visit']);
    assert.ok(spec.paths['/api/staff/voters/{id}/event-visit']);
    assert.ok(spec.paths['/api/staff/voters/{id}/events']);
    assert.ok(spec.paths['/api/field-executives/voters/{id}/events']);
    assert.ok(spec.paths['/api/staff/voters/{id}/event-visits']);
    assert.ok(spec.paths['/api/field-executives/reports/stats']);
    assert.ok(spec.paths['/api/field-executives/reports/visits-trend']);
    assert.ok(spec.paths['/api/staff/reports/daily-visits-trend']);
    assert.ok(spec.paths['/api/field-executives/reports/daily-visits-trend']);
    assert.ok(spec.paths['/api/staff/pr-office-visits']);
    assert.ok(spec.paths['/api/field-executives/pr-office-visits']);
    assert.ok(spec.paths['/api/staff/voters/{id}/pr-office-visits']);
    assert.ok(spec.paths['/api/field-executives/voters/{id}/pr-office-visits']);
    assert.ok(spec.paths['/api/staff/event-visits']);
    assert.ok(spec.paths['/api/field-executives/event-visits']);
    assert.ok(spec.paths['/api/field-executives/reports/ward-progress']);
    assert.ok(spec.paths['/api/staff/roles']);
    assert.ok(spec.paths['/api/staff/events']);
    assert.ok(spec.paths['/api/field-executives/events']);
    assert.ok(spec.paths['/api/staff/events/{id}']);
    assert.ok(spec.paths['/api/field-executives/events/{id}']);
    assert.ok(spec.paths['/api/staff/signup']);
    assert.ok(spec.paths['/api/staff/signin']);
    assert.ok(spec.paths['/api/staff/me']);
    assert.ok(spec.paths['/api/admin/staff']);
    assert.ok(spec.paths['/api/admin/staff/roles']);
    assert.ok(spec.paths['/api/admin/staff/{id}/role']);
  });
});
