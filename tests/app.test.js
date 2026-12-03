import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

process.env.NODE_ENV = 'test';

const { default: app, createApp } = await import('../src/app.js');

let server;
let baseUrl;

describe('Voter App Backend API & Swagger UI', () => {
  before(async () => {
    await new Promise((resolve) => {
      server = app.listen(0, () => {
        const address = server.address();
        baseUrl = `http://127.0.0.1:${address.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    const { closeDbPool } = await import('../src/config/db.js');
    await closeDbPool();
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('GET /api/health returns service status', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.ok(['connected', 'disconnected'].includes(body.database));
    assert.equal(typeof body.uptime, 'number');
    assert.ok(Date.parse(body.timestamp));
  });

  it('GET /api/health/db reports database connectivity', async () => {
    const res = await fetch(`${baseUrl}/api/health/db`);
    assert.ok([200, 503].includes(res.status));
    const body = await res.json();
    if (res.status === 200) {
      assert.equal(body.database, 'connected');
    } else {
      assert.equal(typeof body.error, 'string');
    }
  });

  it('GET /api-docs/ serves Swagger UI HTML', async () => {
    const res = await fetch(`${baseUrl}/api-docs/`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /Swagger UI/i);
  });

  it('GET /api-docs.json returns OpenAPI 3 specification matching request host', async () => {
    const res = await fetch(`${baseUrl}/api-docs.json`);
    assert.equal(res.status, 200);
    const spec = await res.json();
    assert.equal(spec.openapi, '3.0.3');
    assert.equal(spec.servers[0].url, baseUrl);
    assert.ok(spec.paths['/api/health']);
    assert.ok(spec.paths['/api/polls']);

    const initRes = await fetch(`${baseUrl}/api-docs/swagger-ui-init.js`);
    assert.equal(initRes.status, 200);
    const initJs = await initRes.text();
    assert.match(initJs, /\/api-docs\.json/);

    const lanSpec = await new Promise((resolve, reject) => {
      const url = new URL(`${baseUrl}/api-docs.json`);
      const req = http.request(
        {
          hostname: url.hostname,
          port: url.port,
          path: url.pathname,
          method: 'GET',
          headers: { Host: '192.168.1.76:3000' },
        },
        (res) => {
          let data = '';
          res.on('data', (chunk) => {
            data += chunk;
          });
          res.on('end', () => resolve(JSON.parse(data)));
        }
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(lanSpec.servers[0].url, 'http://192.168.1.76:3000');
  });

  it('requires authentication on polls and enforces single vote per actor', async () => {
    // Unauthenticated requests are blocked
    assert.equal((await fetch(`${baseUrl}/api/polls`)).status, 401);
    assert.equal(
      (
        await fetch(`${baseUrl}/api/polls`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ question: 'Unauth?', options: ['A', 'B'] }),
        })
      ).status,
      401
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/polls/1/vote`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ optionId: 'opt-1' }),
        })
      ).status,
      401
    );

    // Authenticated admin creates a poll and actor votes once
    const admins = [];
    let nextAdminId = 1;
    const mockAdminRepo = {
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
        const record = {
          id: nextAdminId++,
          party_id: partyId,
          party_code: null,
          party_name: null,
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
          partyId: null,
          partyCode: null,
          partyName: null,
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
    const mockFieldExecRepo = {
      async findById() {
        return null;
      },
    };

    const authedApp = createApp({ adminRepo: mockAdminRepo, fieldExecRepo: mockFieldExecRepo });
    let authedServer;
    let authedUrl;
    await new Promise((resolve) => {
      authedServer = authedApp.listen(0, () => {
        authedUrl = `http://127.0.0.1:${authedServer.address().port}`;
        resolve();
      });
    });

    try {
      await fetch(`${authedUrl}/api/admin/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'polladmin@voterapp.com', password: 'Password123!' }),
      });
      const loginRes = await fetch(`${authedUrl}/api/admin/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'polladmin@voterapp.com', password: 'Password123!' }),
      });
      const { token } = await loginRes.json();

      const badRes = await fetch(`${authedUrl}/api/polls`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ question: 'Incomplete', options: ['Only one'] }),
      });
      assert.equal(badRes.status, 400);

      const createRes = await fetch(`${authedUrl}/api/polls`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          question: 'Favorite runtime?',
          options: ['Node.js', 'Deno'],
        }),
      });
      assert.equal(createRes.status, 201);
      const created = await createRes.json();
      assert.equal(created.question, 'Favorite runtime?');
      assert.equal(created.options.length, 2);

      const listRes = await fetch(`${authedUrl}/api/polls`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(listRes.status, 200);

      const voteRes = await fetch(`${authedUrl}/api/polls/${created.id}/vote`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ optionId: 'opt-1' }),
      });
      assert.equal(voteRes.status, 200);
      const voted = await voteRes.json();
      assert.equal(voted.options[0].votes, 1);

      // Duplicate vote by same actor is blocked with 409
      const dupVoteRes = await fetch(`${authedUrl}/api/polls/${created.id}/vote`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ optionId: 'opt-1' }),
      });
      assert.equal(dupVoteRes.status, 409);
    } finally {
      await new Promise((resolve, reject) => {
        authedServer.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it('returns 404 for unknown routes', async () => {
    const missingRes = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(missingRes.status, 404);
  });
});
