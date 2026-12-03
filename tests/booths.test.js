import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';

const { createApp } = await import('../src/app.js');
const { DUMMY_PARTIES } = await import('../src/db/seedVoters.data.js');
const { normalizePartyCode, normalizeWardNo } = await import('../src/repositories/voter.repository.js');

function createInMemoryBoothRepos() {
  const admins = [];
  const fieldExecutives = [];
  const parties = [];
  const wards = [];
  const booths = [];
  let nextAdminId = 1;
  let nextExecId = 1;
  let nextPartyId = 1;
  let nextWardId = 1;
  let nextBoothId = 1;

  for (const p of DUMMY_PARTIES) {
    const partyId = nextPartyId++;
    const partyCode = normalizePartyCode(p.partyCode);
    parties.push({ id: partyId, partyCode, name: p.name, city: p.city, state: p.state });

    for (const w of p.wards) {
      const wardId = nextWardId++;
      const wardNo = normalizeWardNo(w.wardNo);
      wards.push({
        id: wardId,
        party_id: partyId,
        party_code: partyCode,
        party_name: p.name,
        ward_no: wardNo,
        ward_name: w.wardName,
        city: w.city,
        state: w.state,
        pincode: w.pincode,
      });

      const seenBooths = new Set();
      let seq = 1;
      for (const fam of w.families) {
        const boothName = (fam.pollingBooth ?? w.pollingBooth).trim();
        if (seenBooths.has(boothName)) continue;
        seenBooths.add(boothName);

        const match = boothName.match(/\(Booth\s+(\d+)\)/i);
        const boothNumber = match ? match[1] : String(seq);
        seq += 1;
        const partyTag = partyCode.replace(/^PTY-/, '');
        booths.push({
          id: nextBoothId++,
          partyId,
          partyCode,
          partyName: p.name,
          wardId,
          wardNo,
          wardName: w.wardName,
          boothCode: `BTH-${partyTag}-W${wardNo}-${boothNumber}`,
          boothNumber,
          name: boothName,
          address: fam.addressLine ?? w.wardName,
          city: w.city,
          state: w.state,
          pincode: fam.pincode ?? w.pincode,
          isActive: true,
          familyCount: w.families.filter((f) => (f.pollingBooth ?? w.pollingBooth).trim() === boothName).length,
          voterCount: w.families
            .filter((f) => (f.pollingBooth ?? w.pollingBooth).trim() === boothName)
            .reduce((sum, f) => sum + f.members.length, 0),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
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

  const voterRepo = {
    async findPartyByCode(code) {
      const norm = normalizePartyCode(code);
      return parties.find((p) => p.partyCode === norm) ?? null;
    },
  };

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
        lastLoginAt: null,
        createdAt: record.created_at,
      };
    },
    async updateLastLogin(id) {
      const e = fieldExecutives.find((x) => x.id === id);
      if (e) e.last_login_at = new Date().toISOString();
    },
  };

  const boothRepo = {
    async listBoothsPaginated({ partyCode, wardNo, wardId, search, isActive, page = 1, limit = 10 } = {}) {
      const code = normalizePartyCode(partyCode);
      const normWard = normalizeWardNo(wardNo);
      const filtered = booths.filter((b) => {
        if (code && b.partyCode !== code) return false;
        if (normWard && b.wardNo !== normWard) return false;
        if (wardId !== undefined && b.wardId !== wardId) return false;
        if (isActive !== undefined && b.isActive !== isActive) return false;
        if (search) {
          const q = search.toLowerCase();
          return (
            b.boothCode.toLowerCase().includes(q) ||
            b.boothNumber.toLowerCase().includes(q) ||
            b.name.toLowerCase().includes(q) ||
            (b.address && b.address.toLowerCase().includes(q)) ||
            b.wardNo.toLowerCase().includes(q) ||
            b.wardName.toLowerCase().includes(q) ||
            b.city.toLowerCase().includes(q) ||
            b.state.toLowerCase().includes(q) ||
            b.partyCode.toLowerCase().includes(q)
          );
        }
        return true;
      });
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
    async findById(id) {
      return booths.find((b) => b.id === id) ?? null;
    },
    async findWardTarget({ partyCode, wardId, wardNo }) {
      const code = normalizePartyCode(partyCode);
      const normWard = normalizeWardNo(wardNo);
      return (
        wards.find(
          (w) =>
            (!code || w.party_code === code) &&
            (wardId !== undefined ? w.id === wardId : w.ward_no === normWard)
        ) ?? null
      );
    },
    async create({ partyId, wardId, boothCode, boothNumber, name, address, city, state, pincode, isActive = true }) {
      const code = boothCode.trim().toUpperCase();
      if (booths.some((b) => b.partyId === partyId && b.boothCode === code)) {
        return { error: `Booth with code ${code} already exists in this party`, statusCode: 409 };
      }
      const ward = wards.find((w) => w.id === wardId);
      const booth = {
        id: nextBoothId++,
        partyId,
        partyCode: ward.party_code,
        partyName: ward.party_name,
        wardId,
        wardNo: ward.ward_no,
        wardName: ward.ward_name,
        boothCode: code,
        boothNumber: String(boothNumber).trim(),
        name: name.trim(),
        address: address ? address.trim() : null,
        city,
        state,
        pincode,
        isActive: Boolean(isActive),
        familyCount: 0,
        voterCount: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      booths.push(booth);
      return { booth, statusCode: 201 };
    },
    async update(id, fields) {
      const idx = booths.findIndex((b) => b.id === id);
      if (idx === -1) return { error: 'Booth not found', statusCode: 404 };
      const existing = booths[idx];
      if (Object.keys(fields).length === 0) {
        return { error: 'No valid fields provided to update', statusCode: 400 };
      }
      if (fields.boothCode !== undefined) {
        const nextCode = fields.boothCode.trim().toUpperCase();
        if (booths.some((b) => b.id !== id && b.partyId === existing.partyId && b.boothCode === nextCode)) {
          return { error: 'A booth with this boothCode already exists in this party', statusCode: 409 };
        }
        existing.boothCode = nextCode;
      }
      if (fields.wardId !== undefined) {
        const w = wards.find((item) => item.id === fields.wardId);
        existing.wardId = w.id;
        existing.wardNo = w.ward_no;
        existing.wardName = w.ward_name;
      }
      if (fields.boothNumber !== undefined) existing.boothNumber = String(fields.boothNumber).trim();
      if (fields.name !== undefined) existing.name = fields.name.trim();
      if (fields.address !== undefined) existing.address = fields.address === null ? null : fields.address.trim();
      if (fields.city !== undefined) existing.city = fields.city.trim();
      if (fields.state !== undefined) existing.state = fields.state.trim();
      if (fields.pincode !== undefined) existing.pincode = String(fields.pincode).trim();
      if (fields.isActive !== undefined) existing.isActive = Boolean(fields.isActive);
      existing.updatedAt = new Date().toISOString();
      return { booth: existing, statusCode: 200 };
    },
    async remove(id) {
      const idx = booths.findIndex((b) => b.id === id);
      if (idx === -1) return false;
      booths.splice(idx, 1);
      return true;
    },
  };

  return { adminRepo, voterRepo, fieldExecRepo, boothRepo };
}

let server;
let baseUrl;

describe('Booths Admin CRUD & Search/Ward/Pagination API', () => {
  before(async () => {
    const repos = createInMemoryBoothRepos();
    const app = createApp(repos);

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

  it('lists booths with search, ward filter, pagination, and party scoping', async () => {
    const unauthRes = await fetch(`${baseUrl}/api/booths`);
    assert.equal(unauthRes.status, 401);

    // Bootstrap global admin to query across parties
    await fetch(`${baseUrl}/api/admin/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Global Admin',
        email: 'global.admin@voterapp.com',
        password: 'Password123!',
      }),
    });
    const globalLoginRes = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'global.admin@voterapp.com', password: 'Password123!' }),
    });
    const { token: globalToken } = await globalLoginRes.json();
    const authHeaders = { Authorization: `Bearer ${globalToken}` };

    const pagedRes = await fetch(`${baseUrl}/api/booths?page=2&limit=2`, { headers: authHeaders });
    assert.equal(pagedRes.status, 200);
    const paged = await pagedRes.json();
    assert.equal(paged.pagination.page, 2);
    assert.equal(paged.pagination.limit, 2);
    assert.equal(paged.pagination.total, 6);
    assert.equal(paged.pagination.totalPages, 3);
    assert.equal(paged.data.length, 2);

    const wardRes = await fetch(`${baseUrl}/api/booths?ward=Ward-24`, { headers: authHeaders });
    assert.equal(wardRes.status, 200);
    const wardBody = await wardRes.json();
    assert.equal(wardBody.pagination.total, 3);
    assert.ok(wardBody.data.every((b) => b.wardNo === '24'));

    const searchRes = await fetch(`${baseUrl}/api/booths?search=Community%20Bhawan`, {
      headers: authHeaders,
    });
    assert.equal(searchRes.status, 200);
    const searchBody = await searchRes.json();
    assert.equal(searchBody.data.length, 1);
    assert.equal(searchBody.data[0].boothCode, 'BTH-DL-01-W24-3');

    const badPageRes = await fetch(`${baseUrl}/api/booths?page=0`, { headers: authHeaders });
    assert.equal(badPageRes.status, 400);
  });

  it('allows admin CRUD on booths while blocking non-admins and cross-party access', async () => {
    const globalLoginRes = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'global.admin@voterapp.com', password: 'Password123!' }),
    });
    const { token: globalToken } = await globalLoginRes.json();

    // Register & login Delhi Admin (PTY-DL-01)
    await fetch(`${baseUrl}/api/admin/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${globalToken}`,
      },
      body: JSON.stringify({
        name: 'Delhi Admin',
        email: 'dl.admin@voterapp.com',
        password: 'Password123!',
        partyCode: 'PTY-DL-01',
      }),
    });
    const loginRes = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'dl.admin@voterapp.com', password: 'Password123!' }),
    });
    const { token: dlAdminToken } = await loginRes.json();

    // Admin creates Field Executive, then Field Executive signs in (cannot create/delete booths)
    const feSignup = await fetch(`${baseUrl}/api/field-executives/signup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dlAdminToken}`,
      },
      body: JSON.stringify({
        name: 'Field Exec',
        phone: '9811998877',
        email: 'fe@voterapp.com',
        password: 'Password123!',
        partyCode: 'PTY-DL-01',
      }),
    });
    assert.equal(feSignup.status, 201);
    const feSignin = await fetch(`${baseUrl}/api/field-executives/signin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'fe@voterapp.com', password: 'Password123!' }),
    });
    const { token: feToken } = await feSignin.json();

    const feCreateRes = await fetch(`${baseUrl}/api/booths`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${feToken}`,
      },
      body: JSON.stringify({ wardNo: '24', boothNumber: '9', name: 'Blocked Booth' }),
    });
    assert.equal(feCreateRes.status, 401);

    // Admin creates a new booth under Ward 24
    const createRes = await fetch(`${baseUrl}/api/booths`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dlAdminToken}`,
      },
      body: JSON.stringify({
        wardNo: '24',
        boothNumber: '4',
        name: 'DAV Public School, Ward 24 (Booth 4)',
        address: 'Block H, Shastri Nagar',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.partyCode, 'PTY-DL-01');
    assert.equal(created.wardNo, '24');
    assert.equal(created.boothCode, 'BTH-DL-01-W24-4');

    // Duplicate boothCode -> 409
    const dupRes = await fetch(`${baseUrl}/api/booths`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dlAdminToken}`,
      },
      body: JSON.stringify({
        wardNo: '24',
        boothNumber: '4',
        boothCode: 'BTH-DL-01-W24-4',
        name: 'Duplicate Booth',
      }),
    });
    assert.equal(dupRes.status, 409);

    // Get by ID
    const getRes = await fetch(`${baseUrl}/api/booths/${created.id}`, {
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(getRes.status, 200);
    const fetched = await getRes.json();
    assert.equal(fetched.id, created.id);

    // Update booth (PATCH and PUT)
    const patchRes = await fetch(`${baseUrl}/api/booths/${created.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dlAdminToken}`,
      },
      body: JSON.stringify({
        name: 'DAV Public School Updated, Ward 24 (Booth 4)',
        isActive: false,
      }),
    });
    assert.equal(patchRes.status, 200);
    const patched = await patchRes.json();
    assert.equal(patched.name, 'DAV Public School Updated, Ward 24 (Booth 4)');
    assert.equal(patched.isActive, false);

    // Cross-party booth access blocked with 403 (id 5 belongs to PTY-MH-02)
    const crossGetRes = await fetch(`${baseUrl}/api/booths/5`, {
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(crossGetRes.status, 403);

    const crossDeleteRes = await fetch(`${baseUrl}/api/booths/5`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(crossDeleteRes.status, 403);

    // Admin deletes their own newly created booth
    const deleteRes = await fetch(`${baseUrl}/api/booths/${created.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(deleteRes.status, 200);

    const afterDeleteRes = await fetch(`${baseUrl}/api/booths/${created.id}`, {
      headers: { Authorization: `Bearer ${dlAdminToken}` },
    });
    assert.equal(afterDeleteRes.status, 404);
  });

  it('documents /api/booths CRUD endpoints in OpenAPI spec', async () => {
    const res = await fetch(`${baseUrl}/api-docs.json`);
    assert.equal(res.status, 200);
    const spec = await res.json();
    assert.ok(spec.paths['/api/booths']);
    assert.ok(spec.paths['/api/booths/{id}']);
    assert.ok(spec.paths['/api/booths'].get);
    assert.ok(spec.paths['/api/booths'].post);
    assert.ok(spec.paths['/api/booths/{id}'].get);
    assert.ok(spec.paths['/api/booths/{id}'].put);
    assert.ok(spec.paths['/api/booths/{id}'].patch);
    assert.ok(spec.paths['/api/booths/{id}'].delete);
  });
});
