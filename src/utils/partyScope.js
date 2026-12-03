import { normalizePartyCode } from '../repositories/voter.repository.js';
import { resolveVoterColorStatus } from '../constants/voterStatus.js';

/**
 * Resolves the effective partyCode filter for the current actor.
 * Sends 403 and returns null if a party-scoped actor requests a different party.
 */
export function resolveScopedPartyCode(req, res, requestedPartyCode) {
  const actorPartyCode = req.actor?.partyCode ?? null;
  const requested = normalizePartyCode(requestedPartyCode);

  if (actorPartyCode && requested && requested !== actorPartyCode) {
    res.status(403).json({
      error: `Access denied: your account is restricted to party ${actorPartyCode}`,
    });
    return null;
  }

  return actorPartyCode || requested || undefined;
}

/**
 * Ensures a fetched resource belongs to the authenticated actor's party (if scoped).
 */
export function ensureResourceMatchesActorParty(req, res, resourcePartyCode) {
  const actorPartyCode = req.actor?.partyCode ?? null;
  if (actorPartyCode && resourcePartyCode !== actorPartyCode) {
    res.status(403).json({
      error: `Access denied: resource does not belong to party ${actorPartyCode}`,
    });
    return false;
  }
  return true;
}

export function parsePositiveInt(value) {
  const num = Number.parseInt(value, 10);
  return Number.isInteger(num) && num > 0 && String(num) === String(value).trim() ? num : null;
}

export function parseOptionalBoolean(value) {
  if (value === undefined) return undefined;
  if (value === 'true' || value === '1' || value === true) return true;
  if (value === 'false' || value === '0' || value === false) return false;
  return null;
}

export function parsePaginationParams(req, res) {
  let page = 1;
  if (req.query.page !== undefined) {
    const parsedPage = parsePositiveInt(req.query.page);
    if (!parsedPage) {
      res.status(400).json({ error: 'page must be a positive integer' });
      return null;
    }
    page = parsedPage;
  }

  let limit = 10;
  if (req.query.limit !== undefined) {
    const parsedLimit = parsePositiveInt(req.query.limit);
    if (!parsedLimit || parsedLimit > 100) {
      res.status(400).json({ error: 'limit must be an integer between 1 and 100' });
      return null;
    }
    limit = parsedLimit;
  }

  return { page, limit };
}

export function parseColorAndStatusFilters(req, res) {
  let colorCode;
  if (typeof req.query.colorCode === 'string' && req.query.colorCode.trim()) {
    const resolved = resolveVoterColorStatus(req.query.colorCode);
    if (!resolved || !resolved.colorCode) {
      res.status(400).json({ error: 'Invalid colorCode filter' });
      return null;
    }
    colorCode = resolved.colorCode;
  }

  let status;
  if (typeof req.query.status === 'string' && req.query.status.trim()) {
    const resolved = resolveVoterColorStatus(req.query.status);
    if (!resolved) {
      res.status(400).json({ error: 'Invalid status filter' });
      return null;
    }
    status = resolved.status;
  }

  return { colorCode, status };
}

/**
 * Escapes MySQL LIKE wildcard characters (%, _, \) in user-supplied search strings.
 */
export function escapeLikePattern(value) {
  return String(value).replace(/[\\%_]/g, '\\$&');
}
