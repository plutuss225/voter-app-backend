import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';

const { createApp } = await import('../src/app.js');
const { DUMMY_PARTIES } = await import('../src/db/seedVoters.data.js');
const { normalizePartyCode } = await import('../src/repositories/voter.repository.js');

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

  const executives = [];
  let nextId = 1;

  const voterRepo = {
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

  return { voterRepo, fieldExecRepo };
}

let server;
let baseUrl;
let fieldExecRepo;

describe('Field Executive Signup & Signin API', () => {
  before(async () => {
    const repos = createInMemoryRepos();
    fieldExecRepo = repos.fieldExecRepo;
    const app = createApp({ voterRepo: repos.voterRepo, fieldExecRepo: repos.fieldExecRepo });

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
    // Reject unknown partyCode
    const badPartyRes = await fetch(`${baseUrl}/api/field-executives/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Amit Verma',
        phone: '9811234567',
        email: 'amit.fe@voterapp.com',
        password: 'Password123!',
        partyCode: 'UNKNOWN-99',
      }),
    });
    assert.equal(badPartyRes.status, 404);

    // Valid signup
    const signupRes = await fetch(`${baseUrl}/api/field-executives/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
    assert.equal(signupBody.tokenType, 'Bearer');
    assert.equal(signupBody.expiresIn, null);
    assert.equal(jwt.decode(signupBody.token).exp, undefined);
    assert.equal(signupBody.fieldExecutive.phone, '+919811234567');
    assert.equal(signupBody.fieldExecutive.email, 'amit.fe@voterapp.com');
    assert.equal(signupBody.fieldExecutive.partyCode, 'PTY-DL-01');

    // Duplicate email -> 409
    const dupEmailRes = await fetch(`${baseUrl}/api/field-executives/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
      headers: { 'Content-Type': 'application/json' },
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
    assert.ok(phoneSigninBody.token);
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

  it('documents field executive endpoints in OpenAPI spec', async () => {
    const res = await fetch(`${baseUrl}/api-docs.json`);
    assert.equal(res.status, 200);
    const spec = await res.json();
    assert.ok(spec.paths['/api/field-executives/signup']);
    assert.ok(spec.paths['/api/field-executives/signin']);
    assert.ok(spec.paths['/api/field-executives/me']);
    assert.ok(spec.paths['/api/field-executives/my-party']);
  });
});
