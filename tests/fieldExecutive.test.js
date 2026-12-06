import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';

const { createApp } = await import('../src/app.js');
const { DUMMY_PARTIES } = await import('../src/db/seedVoters.data.js');
const {
  buildScrollPaginationMeta,
  normalizePartyCode,
  normalizeWardNo,
  resolveMatchingWardsByName,
  resolveScrollBatch,
} = await import('../src/repositories/voter.repository.js');
const { resolveVoterColorStatus } = await import('../src/constants/voterStatus.js');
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

  const voterRepo = {
    rows: voters,
    parties,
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
            v.relativeName,
            v.mobile,
            v.family.familyCode,
            v.family.headName,
            v.family.addressLine,
            v.family.pollingBooth,
            v.wardNo,
            v.wardName,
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
    async create({ partyId, name, phone, email, passwordHash }) {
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
        is_active: 1,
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
        isActive: true,
        lastLoginAt: null,
        createdAt: record.created_at,
      };
    },
    async updateLastLogin(id) {
      const found = executives.find((e) => e.id === id);
      if (found) found.last_login_at = new Date().toISOString();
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

  return { voterRepo, fieldExecRepo, adminRepo };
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

    // Add 15 extra voters in Ward 24 (1 with Marathi Devanagari name) -> 35 total in Ward 24
    const extraStartId = 1000;
    for (let i = 0; i < 15; i += 1) {
      voterRepo.rows.push({
        id: extraStartId + i,
        partyCode: 'PTY-DL-01',
        wardNo: '24',
        wardName: 'Shastri Nagar - Ward 24',
        epicNumber: `DLX2499${String(i).padStart(2, '0')}`,
        fullName: i === 0 ? 'राजेश पाटील' : `Extra Voter ${i}`,
        relativeName: i === 0 ? 'शंकर पाटील' : `Relative ${i}`,
        mobile: `+9198119900${String(i).padStart(2, '0')}`,
        colorCode: null,
        status: 'pending',
        isVisited: false,
        family: {
          familyCode: 'FAM-W24-EXTRA',
          headName: 'Extra Head',
          addressLine: 'Shastri Nagar',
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
    assert.equal(statusPatchBody.family.members.length, 4);
    assert.ok(
      statusPatchBody.family.members.every(
        (m) => m.colorCode === 'blue' && m.status === 'blue' && m.isVisited === true,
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

  it('documents field executive endpoints in OpenAPI spec', async () => {
    const res = await fetch(`${baseUrl}/api-docs.json`);
    assert.equal(res.status, 200);
    const spec = await res.json();
    assert.ok(spec.paths['/api/field-executives/signup']);
    assert.ok(spec.paths['/api/field-executives/signin']);
    assert.ok(spec.paths['/api/field-executives/me']);
    assert.ok(spec.paths['/api/field-executives/my-party']);
    assert.ok(spec.paths['/api/field-executives/voters']);
    assert.ok(spec.paths['/api/field-executives/voters/{id}']);
    assert.ok(spec.paths['/api/field-executives/voters/{id}/status']);
    assert.ok(spec.paths['/api/field-executives/voters/{id}/vip']);
    assert.ok(spec.paths['/api/field-executives/reports/stats']);
    assert.ok(spec.paths['/api/field-executives/reports/visits-trend']);
    assert.ok(spec.paths['/api/field-executives/reports/ward-progress']);
  });
});
