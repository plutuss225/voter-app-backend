import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';

const { createApp } = await import('../src/app.js');

function createInMemoryRepos() {
  const parties = [
    { id: 1, partyCode: 'PTY-DL-01', name: 'Janata Vikas Morcha' },
  ];
  const rows = [];
  let nextId = 1;

  const voterRepo = {
    async findPartyByCode(code) {
      const normalized = String(code ?? '').trim().toUpperCase();
      return parties.find((p) => p.partyCode === normalized) ?? null;
    },
    async listMismatchRecordsPaginated({ page = 1, limit = 10 } = {}) {
      return { data: [], pagination: { page, limit, total: 0, totalPages: 1 } };
    },
  };

  const adminRepo = {
    rows,
    async countAdmins() {
      return rows.length;
    },
    async findByEmail(email) {
      return rows.find((item) => item.email === email) ?? null;
    },
    async findById(id) {
      return rows.find((item) => item.id === id) ?? null;
    },
    async create({ partyId = null, name, email, passwordHash, role = 'admin' }) {
      const party = parties.find((p) => p.id === partyId) ?? null;
      const record = {
        id: nextId++,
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
      rows.push(record);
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
      const record = rows.find((item) => item.id === id);
      if (record) {
        record.last_login_at = new Date().toISOString();
      }
    },
    async updatePasswordHash(id, passwordHash) {
      const record = rows.find((item) => item.id === id);
      if (record) {
        record.password_hash = passwordHash;
        record.token_version = (record.token_version ?? 1) + 1;
      }
    },
    async updateProfile(id, { name, email }) {
      const record = rows.find((item) => item.id === id);
      if (!record) return null;
      if (name !== undefined) record.name = name;
      if (email !== undefined) record.email = email;
      return {
        id: record.id,
        partyId: record.party_id,
        partyCode: record.party_code,
        partyName: record.party_name,
        name: record.name,
        email: record.email,
        role: record.role,
        isActive: Boolean(record.is_active),
        lastLoginAt: record.last_login_at,
        createdAt: record.created_at,
      };
    },
  };

  return { adminRepo, voterRepo };
}

let server;
let baseUrl;
let adminRepo;

describe('Admin Authentication API', () => {
  before(async () => {
    const repos = createInMemoryRepos();
    adminRepo = repos.adminRepo;
    const events = [];
    let nextEventId = 1;
    const eventRepo = {
      async findById(id) {
        const ev = events.find((e) => e.id === id);
        if (!ev) return null;
        const { imageData, ...rest } = ev;
        return rest;
      },
      async findImageById(id) {
        const ev = events.find((e) => e.id === id);
        if (!ev) return null;
        return {
          id: ev.id,
          partyCode: ev.partyCode,
          imageData: ev.imageData ?? null,
          imageMimeType: ev.imageMimeType ?? null,
        };
      },
      async findDetailsWithVisitorsPaginated(id, { page = 1, limit = 10 } = {}) {
        const ev = events.find((e) => e.id === id);
        if (!ev) return null;
        const { imageData, ...rest } = ev;
        return {
          ...rest,
          totalVisitors: 0,
          visitors: {
            data: [],
            pagination: { page, limit, total: 0, totalPages: 1 },
          },
        };
      },
      async listFrequentVisitorsPaginated({ page = 1, limit = 10 } = {}) {
        return {
          data: [],
          pagination: { page, limit, total: 0, totalPages: 1 },
        };
      },
      async listPaginated({ partyCode, page = 1, limit = 10 } = {}) {
        const filtered = partyCode ? events.filter((e) => e.partyCode === partyCode) : events;
        return {
          data: filtered.slice((page - 1) * limit, page * limit).map(({ imageData, ...rest }) => rest),
          pagination: { page, limit, total: filtered.length, totalPages: Math.max(1, Math.ceil(filtered.length / limit)) },
        };
      },
      async create({ partyId = null, createdByAdminId = null, eventName, place, location, eventDate = null, description = null, imageData = null, imageMimeType = null }) {
        const party = partyId === 1 ? { partyCode: 'PTY-DL-01' } : null;
        const id = nextEventId++;
        const ev = {
          id,
          partyId,
          partyCode: party?.partyCode ?? null,
          createdByAdminId,
          eventName,
          place,
          location,
          eventDate,
          description,
          hasImage: Boolean(imageData),
          imageMimeType,
          imageUrl: imageData ? `/api/admin/events/${id}/image` : null,
          imageData,
          createdAt: new Date().toISOString(),
        };
        events.push(ev);
        const { imageData: _ignored, ...rest } = ev;
        return rest;
      },
      async update(id, fields) {
        const ev = events.find((e) => e.id === id);
        if (!ev) return null;
        Object.assign(ev, fields);
        return ev;
      },
      async remove(id) {
        const idx = events.findIndex((e) => e.id === id);
        if (idx === -1) return false;
        events.splice(idx, 1);
        return true;
      },
    };
    const app = createApp({ adminRepo: repos.adminRepo, voterRepo: repos.voterRepo, eventRepo });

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

  it('registers first admin, enforces auth for subsequent admins, and logs in with email and password', async () => {
    // 1. Bootstrap first admin with partyCode
    const regRes = await fetch(`${baseUrl}/api/admin/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Root Admin',
        email: 'Admin@VoterApp.com',
        password: 'Password123!',
        partyCode: 'pty-dl-01',
      }),
    });
    assert.equal(regRes.status, 201);
    const regBody = await regRes.json();
    assert.equal(regBody.admin.email, 'admin@voterapp.com');
    assert.equal(regBody.admin.partyCode, 'PTY-DL-01');
    assert.equal(regBody.admin.password_hash, undefined);

    // 2. Subsequent unauthenticated registration is blocked
    const unauthRegRes = await fetch(`${baseUrl}/api/admin/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'second@voterapp.com',
        password: 'Password123!',
      }),
    });
    assert.equal(unauthRegRes.status, 401);

    // 3. Invalid password login fails with 401
    const badLoginRes = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@voterapp.com',
        password: 'WrongPassword!',
      }),
    });
    assert.equal(badLoginRes.status, 401);

    // 4. Valid login returns JWT token and admin profile
    const loginRes = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@voterapp.com',
        password: 'Password123!',
      }),
    });
    assert.equal(loginRes.status, 200);
    const loginBody = await loginRes.json();
    assert.equal(loginBody.tokenType, 'Bearer');
    assert.equal(loginBody.expiresIn, null);
    assert.ok(loginBody.token);
    const decoded = jwt.decode(loginBody.token);
    assert.equal(decoded.exp, undefined);
    assert.equal(decoded.tokenVersion, 1);
    assert.equal(decoded.partyCode, 'PTY-DL-01');
    assert.equal(decoded.partyId, 1);
    assert.equal(loginBody.admin.email, 'admin@voterapp.com');
    assert.ok(loginBody.admin.lastLoginAt);

    // 4b. Reject forged alg:none or wrong-algorithm JWTs
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(JSON.stringify({ ...decoded })).toString('base64url');
    const algNoneRes = await fetch(`${baseUrl}/api/admin/me`, {
      headers: { Authorization: `Bearer ${header}.${body}.` },
    });
    assert.equal(algNoneRes.status, 401);

    // 5. Protected /api/admin/me rejects missing token and accepts valid Bearer token
    const noTokenMe = await fetch(`${baseUrl}/api/admin/me`);
    assert.equal(noTokenMe.status, 401);

    const meRes = await fetch(`${baseUrl}/api/admin/me`, {
      headers: { Authorization: `Bearer ${loginBody.token}` },
    });
    assert.equal(meRes.status, 200);
    const meBody = await meRes.json();
    assert.equal(meBody.admin.email, 'admin@voterapp.com');
    assert.equal(meBody.admin.partyId, 1);
    assert.equal(meBody.admin.partyCode, 'PTY-DL-01');
    assert.equal(meBody.admin.partyName, 'Janata Vikas Morcha');

    // 5b. Edit admin profile via PATCH /api/admin/me
    const editProfileRes = await fetch(`${baseUrl}/api/admin/me`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginBody.token}`,
      },
      body: JSON.stringify({ name: 'Updated Root Admin' }),
    });
    assert.equal(editProfileRes.status, 200);
    const editProfileBody = await editProfileRes.json();
    assert.equal(editProfileBody.admin.name, 'Updated Root Admin');

    // 5c. Admin Events CRUD (/api/admin/events)
    const createEventRes = await fetch(`${baseUrl}/api/admin/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginBody.token}`,
      },
      body: JSON.stringify({
        eventName: 'Booth Karyakarta Sabha',
        place: 'Community Hall',
        location: 'Shastri Nagar, Ward 24',
        imageBase64: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      }),
    });
    assert.equal(createEventRes.status, 201);
    const createdEvent = await createEventRes.json();
    assert.equal(createdEvent.eventName, 'Booth Karyakarta Sabha');
    assert.equal(createdEvent.place, 'Community Hall');
    assert.equal(createdEvent.location, 'Shastri Nagar, Ward 24');
    assert.equal(createdEvent.hasImage, true);
    assert.equal(createdEvent.imageUrl, `/api/admin/events/${createdEvent.id}/image`);

    const imgRes = await fetch(`${baseUrl}${createdEvent.imageUrl}`, {
      headers: { Authorization: `Bearer ${loginBody.token}` },
    });
    assert.equal(imgRes.status, 200);
    assert.equal(imgRes.headers.get('content-type'), 'image/png');
    const imgBuf = Buffer.from(await imgRes.arrayBuffer());
    assert.ok(imgBuf.length > 0);

    const listEventsRes = await fetch(`${baseUrl}/api/admin/events`, {
      headers: { Authorization: `Bearer ${loginBody.token}` },
    });
    assert.equal(listEventsRes.status, 200);
    const listEventsBody = await listEventsRes.json();
    assert.equal(listEventsBody.data.length, 1);

    const eventDetailRes = await fetch(`${baseUrl}/api/admin/events/${createdEvent.id}?page=1&limit=10`, {
      headers: { Authorization: `Bearer ${loginBody.token}` },
    });
    assert.equal(eventDetailRes.status, 200);
    const eventDetailBody = await eventDetailRes.json();
    assert.equal(eventDetailBody.id, createdEvent.id);
    assert.equal(eventDetailBody.totalVisitors, 0);
    assert.ok(Array.isArray(eventDetailBody.visitors.data));

    const freqRes = await fetch(`${baseUrl}/api/admin/events/frequent-visitors`, {
      headers: { Authorization: `Bearer ${loginBody.token}` },
    });
    assert.equal(freqRes.status, 200);
    assert.ok(Array.isArray((await freqRes.json()).data));

    const mismatchAdminRes = await fetch(`${baseUrl}/api/admin/mismatch-records`, {
      headers: { Authorization: `Bearer ${loginBody.token}` },
    });
    assert.equal(mismatchAdminRes.status, 200);
    assert.ok(Array.isArray((await mismatchAdminRes.json()).data));

    const patchEventRes = await fetch(`${baseUrl}/api/admin/events/${createdEvent.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginBody.token}`,
      },
      body: JSON.stringify({ place: 'Town Hall' }),
    });
    assert.equal(patchEventRes.status, 200);
    assert.equal((await patchEventRes.json()).place, 'Town Hall');

    const delEventRes = await fetch(`${baseUrl}/api/admin/events/${createdEvent.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${loginBody.token}` },
    });
    assert.equal(delEventRes.status, 200);

    // 6. Party-scoped admin inherits own partyCode (cannot escalate to global admin or cross-party)
    const secondRegRes = await fetch(`${baseUrl}/api/admin/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginBody.token}`,
      },
      body: JSON.stringify({
        name: 'Second Admin',
        email: 'second@voterapp.com',
        password: 'Password456!',
      }),
    });
    assert.equal(secondRegRes.status, 201);
    const secondRegBody = await secondRegRes.json();
    assert.equal(secondRegBody.admin.partyCode, 'PTY-DL-01');

    const crossPartyAdminRes = await fetch(`${baseUrl}/api/admin/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginBody.token}`,
      },
      body: JSON.stringify({
        name: 'Escalated Admin',
        email: 'cross@voterapp.com',
        password: 'Password456!',
        partyCode: 'PTY-MH-02',
      }),
    });
    assert.equal(crossPartyAdminRes.status, 403);

    const dupRegRes = await fetch(`${baseUrl}/api/admin/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginBody.token}`,
      },
      body: JSON.stringify({
        email: 'second@voterapp.com',
        password: 'Password456!',
      }),
    });
    assert.equal(dupRegRes.status, 409);

    // 7. Change password invalidates previous JWTs and allows login with new password
    const changeRes = await fetch(`${baseUrl}/api/admin/change-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginBody.token}`,
      },
      body: JSON.stringify({
        currentPassword: 'Password123!',
        newPassword: 'UpdatedPassword999!',
      }),
    });
    assert.equal(changeRes.status, 200);

    const revokedMeRes = await fetch(`${baseUrl}/api/admin/me`, {
      headers: { Authorization: `Bearer ${loginBody.token}` },
    });
    assert.equal(revokedMeRes.status, 401);

    const newLoginRes = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@voterapp.com',
        password: 'UpdatedPassword999!',
      }),
    });
    assert.equal(newLoginRes.status, 200);

    // 8. Disabled admin cannot log in or use /me
    adminRepo.rows[0].is_active = 0;
    const disabledLoginRes = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@voterapp.com',
        password: 'UpdatedPassword999!',
      }),
    });
    assert.equal(disabledLoginRes.status, 403);
  });

  it('rate limits excessive authentication attempts with 429', async () => {
    const repos = createInMemoryRepos();
    const limitedApp = createApp({
      adminRepo: repos.adminRepo,
      voterRepo: repos.voterRepo,
      rateLimit: { authMax: 3, windowMs: 60_000 },
    });

    let limitedServer;
    let limitedUrl;
    await new Promise((resolve) => {
      limitedServer = limitedApp.listen(0, () => {
        limitedUrl = `http://127.0.0.1:${limitedServer.address().port}`;
        resolve();
      });
    });

    try {
      for (let i = 0; i < 3; i += 1) {
        const res = await fetch(`${limitedUrl}/api/admin/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'nobody@voterapp.com', password: 'WrongPassword!' }),
        });
        assert.equal(res.status, 401);
      }

      const blockedRes = await fetch(`${limitedUrl}/api/admin/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'nobody@voterapp.com', password: 'WrongPassword!' }),
      });
      assert.equal(blockedRes.status, 429);
    } finally {
      await new Promise((resolve, reject) => {
        limitedServer.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it('documents admin endpoints and BearerAuth in OpenAPI spec', async () => {
    const res = await fetch(`${baseUrl}/api-docs.json`);
    assert.equal(res.status, 200);
    const spec = await res.json();
    assert.ok(spec.components.securitySchemes.BearerAuth);
    assert.ok(spec.paths['/api/admin/login']);
    assert.ok(spec.paths['/api/admin/register']);
    assert.ok(spec.paths['/api/admin/me']);
    assert.ok(spec.paths['/api/admin/change-password']);
  });
});
