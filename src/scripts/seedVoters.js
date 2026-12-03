import { closeDbPool } from '../config/db.js';
import { initDatabaseSchema } from '../config/schema.js';
import { DUMMY_PARTIES } from '../db/seedVoters.data.js';
import { voterRepository } from '../repositories/voter.repository.js';

try {
  await initDatabaseSchema();
  const { partyCount, wardCount, boothCount, familyCount, voterCount } =
    await voterRepository.seedPartyHierarchy(DUMMY_PARTIES, { reset: true });
  console.log(
    `Seeded ${partyCount} parties, ${wardCount} wards, ${boothCount} booths, ${familyCount} Indian families, and ${voterCount} voters.`
  );
} finally {
  await closeDbPool();
}
