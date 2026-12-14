import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { adminRepository, toPublicAdmin } from '../repositories/admin.repository.js';
import {
  fieldExecutiveRepository,
  toPublicFieldExecutive,
} from '../repositories/fieldExecutive.repository.js';
import { voterRepository } from '../repositories/voter.repository.js';

function decodeBearerToken(req, res, allowedTypes) {
  const authHeader = req.get('authorization') ?? '';
  const [scheme, token] = authHeader.split(' ');

  if (scheme !== 'Bearer' || !token) {
    res.status(401).json({ error: 'Authentication token required' });
    return null;
  }

  let payload;
  try {
    payload = jwt.verify(token, env.jwt.secret, { algorithms: ['HS256'] });
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
    return null;
  }

  if (!allowedTypes.includes(payload?.type) || !payload?.sub) {
    res.status(401).json({ error: 'Invalid token payload' });
    return null;
  }

  return payload;
}

async function resolveActor(payload, { adminRepo, fieldExecRepo, voterRepo }, res) {
  if (payload.type === 'voter') {
    const voter = await voterRepo.findVoterById(Number(payload.sub));
    if (!voter) {
      res.status(401).json({ error: 'Voter account not found' });
      return null;
    }
    return {
      type: 'voter',
      role: 'voter',
      user: voter,
      partyId: voter.partyId ?? null,
      partyCode: voter.partyCode ?? null,
    };
  }

  if (payload.type === 'admin') {
    const admin = await adminRepo.findById(Number(payload.sub));
    if (!admin) {
      res.status(401).json({ error: 'Admin account not found' });
      return null;
    }
    if (!admin.is_active) {
      res.status(403).json({ error: 'Admin account is disabled' });
      return null;
    }
    const currentVersion = Number(admin.token_version ?? 1);
    if (!Number.isInteger(payload.tokenVersion) || payload.tokenVersion !== currentVersion) {
      res.status(401).json({ error: 'Session has been revoked or expired; please log in again' });
      return null;
    }
    const publicAdmin = toPublicAdmin(admin);
    return {
      type: 'admin',
      role: publicAdmin.role ?? 'admin',
      user: publicAdmin,
      partyId: publicAdmin.partyId ?? null,
      partyCode: publicAdmin.partyCode ?? null,
    };
  }

  const executive = await fieldExecRepo.findById(Number(payload.sub));
  if (!executive) {
    res.status(401).json({ error: 'Field executive account not found' });
    return null;
  }
  if (!executive.is_active) {
    res.status(403).json({ error: 'Field executive account is disabled' });
    return null;
  }
  const currentVersion = Number(executive.token_version ?? 1);
  if (!Number.isInteger(payload.tokenVersion) || payload.tokenVersion !== currentVersion) {
    res.status(401).json({ error: 'Session has been revoked or expired; please log in again' });
    return null;
  }
  const publicExec = toPublicFieldExecutive(executive);
  return {
    type: 'field_executive',
    role: publicExec.role,
    user: publicExec,
    partyId: publicExec.partyId ?? null,
    partyCode: publicExec.partyCode ?? null,
  };
}

/**
 * Validates a Bearer JWT for an active admin user.
 */
export function createAuthenticateAdmin(adminRepo = adminRepository) {
  return async function authenticateAdmin(req, res, next) {
    const payload = decodeBearerToken(req, res, ['admin']);
    if (!payload) return undefined;

    const actor = await resolveActor(payload, { adminRepo }, res);
    if (!actor) return undefined;

    req.admin = actor.user;
    req.actor = actor;
    return next();
  };
}

/**
 * Validates a Bearer JWT for an active field executive user.
 */
export function createAuthenticateFieldExecutive(fieldExecRepo = fieldExecutiveRepository) {
  return async function authenticateFieldExecutive(req, res, next) {
    const payload = decodeBearerToken(req, res, ['field_executive']);
    if (!payload) return undefined;

    const actor = await resolveActor(payload, { fieldExecRepo }, res);
    if (!actor) return undefined;

    req.fieldExecutive = actor.user;
    req.actor = actor;
    return next();
  };
}

/**
 * Validates a Bearer JWT for either an admin or a field executive.
 */
export function createAuthenticateActor(
  adminRepo = adminRepository,
  fieldExecRepo = fieldExecutiveRepository
) {
  return async function authenticateActor(req, res, next) {
    const payload = decodeBearerToken(req, res, ['admin', 'field_executive']);
    if (!payload) return undefined;

    const actor = await resolveActor(payload, { adminRepo, fieldExecRepo }, res);
    if (!actor) return undefined;

    if (actor.type === 'admin') req.admin = actor.user;
    if (actor.type === 'field_executive') req.fieldExecutive = actor.user;
    req.actor = actor;
    return next();
  };
}

/**
 * Attaches req.actor when a Bearer header is provided; continues unauthenticated otherwise.
 */
export function createOptionalAuthenticateActor(
  adminRepo = adminRepository,
  fieldExecRepo = fieldExecutiveRepository
) {
  const strictAuth = createAuthenticateActor(adminRepo, fieldExecRepo);
  return async function optionalAuthenticateActor(req, res, next) {
    if (!req.get('authorization')) {
      req.actor = null;
      return next();
    }
    return strictAuth(req, res, next);
  };
}

export function createAuthenticateVoter(voterRepo = voterRepository) {
  return async function authenticateVoter(req, res, next) {
    const payload = decodeBearerToken(req, res, ['voter']);
    if (!payload) return undefined;

    const actor = await resolveActor(payload, { voterRepo }, res);
    if (!actor) return undefined;

    req.voter = actor.user;
    req.actor = actor;
    return next();
  };
}

export const authenticateAdmin = createAuthenticateAdmin();
export const authenticateFieldExecutive = createAuthenticateFieldExecutive();
export const authenticateVoter = createAuthenticateVoter();
export const authenticateActor = createAuthenticateActor();
export const optionalAuthenticateActor = createOptionalAuthenticateActor();
