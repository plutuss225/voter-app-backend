import bcrypt from 'bcryptjs';
import { closeDbPool } from '../config/db.js';
import { initDatabaseSchema } from '../config/schema.js';
import { adminRepository } from '../repositories/admin.repository.js';
import { normalizePartyCode, voterRepository } from '../repositories/voter.repository.js';

const [emailArg, passwordArg, nameArg, partyCodeArg] = process.argv.slice(2);
const email = (emailArg ?? process.env.ADMIN_EMAIL ?? '').trim().toLowerCase();
const password = passwordArg ?? process.env.ADMIN_PASSWORD ?? '';
const name = (nameArg ?? process.env.ADMIN_NAME ?? 'Admin').trim();
const partyCode = normalizePartyCode(partyCodeArg ?? process.env.ADMIN_PARTY_CODE ?? '');

if (!email || !password || password.length < 8) {
  console.error('Usage: npm run seed:admin -- <email> <password(min 8 chars)> [name] [partyCode]');
  console.error('Or set ADMIN_EMAIL and ADMIN_PASSWORD environment variables.');
  process.exit(1);
}

try {
  await initDatabaseSchema();
  let partyId = null;
  if (partyCode) {
    const party = await voterRepository.findPartyByCode(partyCode);
    if (!party) {
      console.error(`Party not found for partyCode ${partyCode}`);
      process.exit(1);
    }
    partyId = party.id;
  }

  const existing = await adminRepository.findByEmail(email);
  if (existing) {
    console.log(`Admin already exists: ${email}`);
  } else {
    const passwordHash = await bcrypt.hash(password, 12);
    const created = await adminRepository.create({ partyId, name, email, passwordHash });
    console.log(`Created admin #${created.id}: ${created.email} (partyCode: ${created.partyCode ?? 'none'})`);
  }
} finally {
  await closeDbPool();
}
