import { invalidatePartyStatsCache } from './statsCache.js';

const clients = new Set();

/**
 * Registers an authenticated SSE response stream for party-scoped real-time updates.
 */
export function registerSseClient(res, { partyCode = null, actorType, userId }) {
  const client = { res, partyCode, actorType, userId };
  clients.add(client);

  res.write(`event: connected\ndata: ${JSON.stringify({ status: 'connected', partyCode })}\n\n`);

  const heartbeat = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(heartbeat);
      clients.delete(client);
    }
  }, 25000);
  heartbeat.unref?.();

  res.on('close', () => {
    clearInterval(heartbeat);
    clients.delete(client);
  });
}

/**
 * Broadcasts a voter update event to all connected clients in the same party (or global admins).
 */
export function broadcastVoterUpdate({ partyCode, action, voter }) {
  invalidatePartyStatsCache(partyCode);
  if (!partyCode || clients.size === 0) return;

  const payload = JSON.stringify({
    type: 'voter_updated',
    action,
    partyCode,
    voterId: voter?.id ?? null,
    familyId: voter?.familyId ?? null,
    wardNo: voter?.wardNo ?? null,
    colorCode: voter?.colorCode ?? null,
    status: voter?.status ?? null,
    isVisited: voter?.isVisited ?? null,
    isVip: voter?.isVip ?? null,
    voterCondition: voter?.voterCondition ?? null,
    timestamp: new Date().toISOString(),
  });

  const message = `event: voter_updated\ndata: ${payload}\n\n`;

  for (const client of clients) {
    if (client.partyCode === null || client.partyCode === partyCode) {
      try {
        client.res.write(message);
      } catch {
        clients.delete(client);
      }
    }
  }
}
