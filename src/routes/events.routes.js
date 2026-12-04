import { Router } from 'express';
import { adminRepository } from '../repositories/admin.repository.js';
import { fieldExecutiveRepository } from '../repositories/fieldExecutive.repository.js';
import { createAuthenticateActor } from '../middleware/auth.js';
import { registerSseClient } from '../utils/realtimeEvents.js';

export function createEventsRouter(
  adminRepo = adminRepository,
  fieldExecRepo = fieldExecutiveRepository
) {
  const router = Router();
  const authenticateActor = createAuthenticateActor(adminRepo, fieldExecRepo);

  // Support ?token=... for browser EventSource which cannot set Authorization headers.
  router.get(
    '/stream',
    (req, _res, next) => {
      if (!req.get('authorization') && typeof req.query.token === 'string' && req.query.token.trim()) {
        req.headers.authorization = `Bearer ${req.query.token.trim()}`;
      }
      next();
    },
    authenticateActor,
    (req, res) => {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      registerSseClient(res, {
        partyCode: req.actor.partyCode ?? null,
        actorType: req.actor.type,
        userId: req.actor.user.id,
      });
    }
  );

  return router;
}

export default createEventsRouter();
