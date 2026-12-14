import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { normalizeWardNo, voterRepository } from '../repositories/voter.repository.js';
import { adminRepository } from '../repositories/admin.repository.js';
import { eventRepository } from '../repositories/event.repository.js';
import { fieldExecutiveRepository } from '../repositories/fieldExecutive.repository.js';
import { createAuthenticateActor, createAuthenticateVoter } from '../middleware/auth.js';
import { createAuthRateLimiter } from '../middleware/rateLimiter.js';
import { broadcastVoterUpdate } from '../utils/realtimeEvents.js';
import { VOTER_STATUS_COLORS, resolveVoterColorStatus } from '../constants/voterStatus.js';
import { ensureResourceMatchesActorParty, resolveScopedPartyCode } from '../utils/partyScope.js';

function parsePositiveInt(value) {
  const num = Number.parseInt(value, 10);
  return Number.isInteger(num) && num > 0 && String(num) === String(value).trim() ? num : null;
}

function parseColorAndStatusFilters(req, res) {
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

function parsePaginationParams(req, res) {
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

export function createFamiliesRouter(
  voterRepo = voterRepository,
  adminRepo = adminRepository,
  fieldExecRepo = fieldExecutiveRepository
) {
  const router = Router();
  const authenticateActor = createAuthenticateActor(adminRepo, fieldExecRepo);
  const authenticateVoter = createAuthenticateVoter(voterRepo);
  const authLimiter = createAuthRateLimiter();

  /**
   * @openapi
   * /api/voters/login:
   *   post:
   *     summary: Voter login using voterId (EPIC number or numeric voter ID)
   *     tags: [Voters]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [voterId]
   *             properties:
   *               voterId:
   *                 type: string
   *                 example: DLX2400101
   *     responses:
   *       200:
   *         description: Voter login successful
   *       400:
   *         description: voterId is required
   *       401:
   *         description: Invalid voterId
   */
  router.post('/login', authLimiter, async (req, res) => {
    const rawVoterId = req.body?.voterId ?? req.body?.epicNumber ?? req.body?.id;
    if (rawVoterId === undefined || rawVoterId === null || String(rawVoterId).trim() === '') {
      return res.status(400).json({ error: 'voterId is required' });
    }

    const numericId = parsePositiveInt(rawVoterId);
    const voter = numericId
      ? await voterRepo.findVoterById(numericId)
      : await voterRepo.findVoterByEpic(String(rawVoterId));

    if (!voter) {
      return res.status(401).json({ error: 'Invalid voterId' });
    }

    const token = jwt.sign(
      {
        sub: String(voter.id),
        epicNumber: voter.epicNumber,
        partyId: voter.partyId ?? null,
        partyCode: voter.partyCode ?? null,
        type: 'voter',
      },
      env.jwt.secret,
      { algorithm: 'HS256' }
    );

    return res.json({
      token,
      tokenType: 'Bearer',
      expiresIn: null,
      voter,
    });
  });

  router.get('/me', authenticateVoter, (req, res) => {
    return res.json({ voter: req.voter });
  });

  /**
   * @openapi
   * /api/voters/events:
   *   get:
   *     summary: Get event list for authenticated voter's party
   *     tags: [Voters]
   *     security:
   *       - BearerAuth: []
   */
  router.get('/events', authenticateVoter, async (req, res) => {
    const pagination = parsePaginationParams(req, res);
    if (!pagination) return undefined;

    const result = await eventRepo.listPaginated({
      partyCode: req.voter.partyCode,
      voterId: req.voter.id,
      search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined,
      ...pagination,
    });
    return res.json({
      ...result,
      data: result.data.map((ev) => ({
        ...ev,
        imageUrl: ev.hasImage ? `/api/voters/events/${ev.id}/image` : null,
      })),
    });
  });

  router.get('/events/:id/image', authenticateVoter, async (req, res) => {
    const eventId = parsePositiveInt(req.params.id);
    if (!eventId) {
      return res.status(400).json({ error: 'Valid numeric event ID is required' });
    }

    const imageRecord = await eventRepo.findImageById(eventId);
    if (!imageRecord || !imageRecord.imageData) {
      return res.status(404).json({ error: 'Event image not found' });
    }
    if (!ensureResourceMatchesActorParty(req, res, imageRecord.partyCode)) {
      return undefined;
    }

    res.setHeader('Content-Type', imageRecord.imageMimeType || 'image/png');
    return res.send(imageRecord.imageData);
  });

  async function handleVisitEvent(req, res) {
    const eventId = parsePositiveInt(req.params.id);
    if (!eventId) {
      return res.status(400).json({ error: 'Valid numeric event ID is required' });
    }

    const existing = await eventRepo.findById(eventId);
    if (!existing) {
      return res.status(404).json({ error: 'Event not found' });
    }
    if (!ensureResourceMatchesActorParty(req, res, existing.partyCode)) {
      return undefined;
    }

    const visit = await eventRepo.markEventVisited(eventId, req.voter.id);
    return res.json(visit);
  }

  router.post('/events/:id/visit', authenticateVoter, handleVisitEvent);
  router.patch('/events/:id/visit', authenticateVoter, handleVisitEvent);

  /**
   * @openapi
   * /api/families:
   *   get:
   *     summary: List voter families (automatically scoped to authenticated admin/executive partyCode)
   *     tags: [Families]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: query
   *         name: partyCode
   *         schema:
   *           type: string
   *       - in: query
   *         name: search
   *         schema:
   *           type: string
   *         description: Search by family code, head name, address, or constituency
   *       - in: query
   *         name: state
   *         schema:
   *           type: string
   *       - in: query
   *         name: city
   *         schema:
   *           type: string
   *       - in: query
   *         name: wardNo
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: List of families
   *         content:
   *           application/json:
   *             schema:
   *               type: array
   *               items:
   *                 $ref: '#/components/schemas/Family'
   *       403:
   *         description: Forbidden for another party
   */
  router.get('/', authenticateActor, async (req, res) => {
    const partyCode = resolveScopedPartyCode(req, res, req.query.partyCode);
    if (partyCode === null) return undefined;

    const families = await voterRepo.listFamilies({
      partyCode,
      search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined,
      state: typeof req.query.state === 'string' ? req.query.state.trim() : undefined,
      city: typeof req.query.city === 'string' ? req.query.city.trim() : undefined,
      wardNo: typeof req.query.wardNo === 'string' ? req.query.wardNo.trim() : undefined,
    });
    return res.json(families);
  });

  /**
   * @openapi
   * /api/families/{id}:
   *   get:
   *     summary: Get a family with all voter members
   *     tags: [Families]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: Family details and member voters
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/FamilyWithMembers'
   *       400:
   *         description: Invalid family ID
   *       403:
   *         description: Forbidden for another party
   *       404:
   *         description: Family not found
   */
  router.get('/:id', authenticateActor, async (req, res) => {
    const familyId = parsePositiveInt(req.params.id);
    if (!familyId) {
      return res.status(400).json({ error: 'Valid numeric family ID is required' });
    }

    const family = await voterRepo.findFamilyById(familyId);
    if (!family) {
      return res.status(404).json({ error: 'Family not found' });
    }
    if (!ensureResourceMatchesActorParty(req, res, family.partyCode)) {
      return undefined;
    }
    return res.json(family);
  });

  return router;
}

export function createVotersRouter(
  voterRepo = voterRepository,
  adminRepo = adminRepository,
  fieldExecRepo = fieldExecutiveRepository,
  eventRepo = eventRepository
) {
  const router = Router();
  const authenticateActor = createAuthenticateActor(adminRepo, fieldExecRepo);
  const authenticateVoter = createAuthenticateVoter(voterRepo);
  const authLimiter = createAuthRateLimiter();

  /**
   * @openapi
   * /api/voters/login:
   *   post:
   *     summary: Voter login using voterId (EPIC number or numeric voter ID)
   *     tags: [Voters]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [voterId]
   *             properties:
   *               voterId:
   *                 type: string
   *                 example: DLX2400101
   *     responses:
   *       200:
   *         description: Voter login successful
   *       400:
   *         description: voterId is required
   *       401:
   *         description: Invalid voterId
   */
  router.post('/login', authLimiter, async (req, res) => {
    const rawVoterId = req.body?.voterId ?? req.body?.epicNumber ?? req.body?.id;
    if (rawVoterId === undefined || rawVoterId === null || String(rawVoterId).trim() === '') {
      return res.status(400).json({ error: 'voterId is required' });
    }

    const numericId = parsePositiveInt(rawVoterId);
    const voter = numericId
      ? await voterRepo.findVoterById(numericId)
      : await voterRepo.findVoterByEpic(String(rawVoterId));

    if (!voter) {
      return res.status(401).json({ error: 'Invalid voterId' });
    }

    const token = jwt.sign(
      {
        sub: String(voter.id),
        epicNumber: voter.epicNumber,
        partyId: voter.partyId ?? null,
        partyCode: voter.partyCode ?? null,
        type: 'voter',
      },
      env.jwt.secret,
      { algorithm: 'HS256' }
    );

    return res.json({
      token,
      tokenType: 'Bearer',
      expiresIn: null,
      voter,
    });
  });

  router.get('/me', authenticateVoter, (req, res) => {
    return res.json({ voter: req.voter });
  });

  /**
   * @openapi
   * /api/voters/events:
   *   get:
   *     summary: Get event list for authenticated voter's party
   *     tags: [Voters]
   *     security:
   *       - BearerAuth: []
   */
  router.get('/events', authenticateVoter, async (req, res) => {
    const pagination = parsePaginationParams(req, res);
    if (!pagination) return undefined;

    const result = await eventRepo.listPaginated({
      partyCode: req.voter.partyCode,
      voterId: req.voter.id,
      search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined,
      ...pagination,
    });
    return res.json({
      ...result,
      data: result.data.map((ev) => ({
        ...ev,
        imageUrl: ev.hasImage ? `/api/voters/events/${ev.id}/image` : null,
      })),
    });
  });

  router.get('/events/:id/image', authenticateVoter, async (req, res) => {
    const eventId = parsePositiveInt(req.params.id);
    if (!eventId) {
      return res.status(400).json({ error: 'Valid numeric event ID is required' });
    }

    const imageRecord = await eventRepo.findImageById(eventId);
    if (!imageRecord || !imageRecord.imageData) {
      return res.status(404).json({ error: 'Event image not found' });
    }
    if (!ensureResourceMatchesActorParty(req, res, imageRecord.partyCode)) {
      return undefined;
    }

    res.setHeader('Content-Type', imageRecord.imageMimeType || 'image/png');
    return res.send(imageRecord.imageData);
  });

  async function handleVisitEvent(req, res) {
    const eventId = parsePositiveInt(req.params.id);
    if (!eventId) {
      return res.status(400).json({ error: 'Valid numeric event ID is required' });
    }

    const existing = await eventRepo.findById(eventId);
    if (!existing) {
      return res.status(404).json({ error: 'Event not found' });
    }
    if (!ensureResourceMatchesActorParty(req, res, existing.partyCode)) {
      return undefined;
    }

    const visit = await eventRepo.markEventVisited(eventId, req.voter.id);
    return res.json(visit);
  }

  router.post('/events/:id/visit', authenticateVoter, handleVisitEvent);
  router.patch('/events/:id/visit', authenticateVoter, handleVisitEvent);

  /**
   * @openapi
   * /api/voters/status-colors:
   *   get:
   *     summary: List voter status color codes and meanings
   *     tags: [Voters]
   *     responses:
   *       200:
   *         description: Supported voter status colors
   *         content:
   *           application/json:
   *             schema:
   *               type: array
   *               items:
   *                 $ref: '#/components/schemas/VoterStatusColor'
   */
  router.get('/status-colors', (_req, res) => {
    res.json(
      VOTER_STATUS_COLORS.map((entry) => ({
        colorCode: entry.colorCode,
        meaning: entry.meaning,
        status: entry.meaning ?? entry.colorCode,
      }))
    );
  });

  router.get('/areas', authenticateActor, async (req, res) => {
    const partyCode = resolveScopedPartyCode(req, res, req.query.partyCode);
    if (partyCode === null) return undefined;

    const rawWardNo = req.query.wardNo ?? req.query.ward;
    const areas = await voterRepo.listExecutiveAreas({
      partyCode,
      wardName: typeof req.query.wardName === 'string' && req.query.wardName.trim() ? req.query.wardName.trim() : undefined,
      wardNo: typeof rawWardNo === 'string' && rawWardNo.trim() ? rawWardNo.trim() : undefined,
    });
    return res.json({ areas });
  });

  /**
   * @openapi
   * /api/voters:
   *   get:
   *     summary: List Indian voters with pagination, search, ward, and color/status filters
   *     tags: [Voters]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: query
   *         name: partyCode
   *         schema:
   *           type: string
   *       - in: query
   *         name: search
   *         schema:
   *           type: string
   *         description: Search by EPIC number, voter name, relative name, mobile, family code, address, booth, or ward
   *       - in: query
   *         name: familyId
   *         schema:
   *           type: integer
   *       - in: query
   *         name: state
   *         schema:
   *           type: string
   *       - in: query
   *         name: city
   *         schema:
   *           type: string
   *       - in: query
   *         name: wardNo
   *         schema:
   *           type: string
   *         description: Filter by ward number (e.g. 24 or Ward-24)
   *       - in: query
   *         name: ward
   *         schema:
   *           type: string
   *         description: Alias for wardNo
   *       - in: query
   *         name: colorCode
   *         schema:
   *           type: string
   *         description: Filter by status color code (green, red, yellow, white, chocolate, orange, blue, violet, pink)
   *       - in: query
   *         name: status
   *         schema:
   *           type: string
   *         description: Filter by status meaning or direct color code (loyal, opponent, doubted, other, chocolate, orange, blue, violet, pink)
   *       - in: query
   *         name: page
   *         schema:
   *           type: integer
   *           minimum: 1
   *           default: 1
   *       - in: query
   *         name: limit
   *         schema:
   *           type: integer
   *           minimum: 1
   *           maximum: 100
   *           default: 10
   *     responses:
   *       200:
   *         description: Paginated list of voters
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/PaginatedVotersResponse'
   *       400:
   *         description: Invalid query parameter
   *       403:
   *         description: Forbidden for another party
   */
  router.get('/', authenticateActor, async (req, res) => {
    const partyCode = resolveScopedPartyCode(req, res, req.query.partyCode);
    if (partyCode === null) return undefined;

    const pagination = parsePaginationParams(req, res);
    if (!pagination) return undefined;

    let familyId;
    if (req.query.familyId !== undefined) {
      familyId = parsePositiveInt(req.query.familyId);
      if (!familyId) {
        return res.status(400).json({ error: 'familyId must be a positive integer' });
      }
    }

    const filters = parseColorAndStatusFilters(req, res);
    if (!filters) return undefined;

    const wardParam = req.query.wardNo ?? req.query.ward;
    const result = await voterRepo.listVotersPaginated({
      partyCode,
      search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined,
      familyId,
      state: typeof req.query.state === 'string' ? req.query.state.trim() : undefined,
      city: typeof req.query.city === 'string' ? req.query.city.trim() : undefined,
      wardNo: typeof wardParam === 'string' ? wardParam.trim() : undefined,
      colorCode: filters.colorCode,
      status: filters.status,
      area: typeof req.query.area === 'string' && req.query.area.trim() ? req.query.area.trim() : undefined,
      page: pagination.page,
      limit: pagination.limit,
    });

    return res.json(result);
  });

  /**
   * @openapi
   * /api/voters/{id}:
   *   get:
   *     summary: Get voter by ID with family info
   *     tags: [Voters]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: Voter record
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/Voter'
   *       400:
   *         description: Invalid voter ID
   *       403:
   *         description: Forbidden for another party
   *       404:
   *         description: Voter not found
   */
  router.get('/:id', authenticateActor, async (req, res) => {
    const voterId = parsePositiveInt(req.params.id);
    if (!voterId) {
      return res.status(400).json({ error: 'Valid numeric voter ID is required' });
    }

    const voter = await voterRepo.findVoterById(voterId);
    if (!voter) {
      return res.status(404).json({ error: 'Voter not found' });
    }
    if (!ensureResourceMatchesActorParty(req, res, voter.partyCode)) {
      return undefined;
    }
    return res.json(voter);
  });

  /**
   * @openapi
   * /api/voters/{id}/status:
   *   patch:
   *     summary: Update voter color-coded status (Admin or Field Executive of the voter's party)
   *     description: Defaults to 'pending' (not visited). Setting any color code (green, red, yellow, white, chocolate, orange, blue, violet, pink) or meaning (loyal, opponent, doubted, other) automatically marks the voter as visited (isVisited=true). When called by a Field Executive, automatically updates all family members in the same family to the same color code and status. Setting 'pending' marks isVisited=false.
   *     tags: [Voters]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             $ref: '#/components/schemas/UpdateVoterColorStatusRequest'
   *     responses:
   *       200:
   *         description: Updated voter record
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/Voter'
   *       400:
   *         description: Invalid colorCode or status
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden for another party
   *       404:
   *         description: Voter not found
   */
  router.patch('/:id/status', authenticateActor, async (req, res) => {
    if (req.actor?.type === 'field_executive' && req.fieldExecutive?.role !== 'field_executive') {
      return res.status(403).json({
        error: 'Access denied: only field_executive can change voter color code',
      });
    }

    const voterId = parsePositiveInt(req.params.id);
    if (!voterId) {
      return res.status(400).json({ error: 'Valid numeric voter ID is required' });
    }

    const input = req.body?.colorCode ?? req.body?.status;
    const resolved = resolveVoterColorStatus(input);
    if (!resolved) {
      return res.status(400).json({
        error:
          'Invalid colorCode or status. Allowed: green (loyal), red (opponent), yellow (doubted), white (other), chocolate, orange, blue, violet, pink',
      });
    }

    const existing = await voterRepo.findVoterById(voterId);
    if (!existing) {
      return res.status(404).json({ error: 'Voter not found' });
    }
    if (!ensureResourceMatchesActorParty(req, res, existing.partyCode)) {
      return undefined;
    }

    const isExecutive = req.actor?.type === 'field_executive';
    const visitedByExecutiveId = isExecutive ? req.fieldExecutive.id : undefined;
    const applyToFamily = isExecutive
      ? req.body?.applyToFamily !== false
      : Boolean(req.body?.applyToFamily);
    const updated = await voterRepo.updateColorStatus(voterId, {
      ...resolved,
      visitedByExecutiveId,
      applyToFamily,
    });
    broadcastVoterUpdate({
      partyCode: existing.partyCode,
      action: 'status_updated',
      voter: updated,
    });
    return res.json(updated);
  });

  return router;
}

export function createWardsRouter(
  voterRepo = voterRepository,
  adminRepo = adminRepository,
  fieldExecRepo = fieldExecutiveRepository
) {
  const router = Router();
  const authenticateActor = createAuthenticateActor(adminRepo, fieldExecRepo);
  const authenticateVoter = createAuthenticateVoter(voterRepo);
  const authLimiter = createAuthRateLimiter();

  /**
   * @openapi
   * /api/voters/login:
   *   post:
   *     summary: Voter login using voterId (EPIC number or numeric voter ID)
   *     tags: [Voters]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [voterId]
   *             properties:
   *               voterId:
   *                 type: string
   *                 example: DLX2400101
   *     responses:
   *       200:
   *         description: Voter login successful
   *       400:
   *         description: voterId is required
   *       401:
   *         description: Invalid voterId
   */
  router.post('/login', authLimiter, async (req, res) => {
    const rawVoterId = req.body?.voterId ?? req.body?.epicNumber ?? req.body?.id;
    if (rawVoterId === undefined || rawVoterId === null || String(rawVoterId).trim() === '') {
      return res.status(400).json({ error: 'voterId is required' });
    }

    const numericId = parsePositiveInt(rawVoterId);
    const voter = numericId
      ? await voterRepo.findVoterById(numericId)
      : await voterRepo.findVoterByEpic(String(rawVoterId));

    if (!voter) {
      return res.status(401).json({ error: 'Invalid voterId' });
    }

    const token = jwt.sign(
      {
        sub: String(voter.id),
        epicNumber: voter.epicNumber,
        partyId: voter.partyId ?? null,
        partyCode: voter.partyCode ?? null,
        type: 'voter',
      },
      env.jwt.secret,
      { algorithm: 'HS256' }
    );

    return res.json({
      token,
      tokenType: 'Bearer',
      expiresIn: null,
      voter,
    });
  });

  router.get('/me', authenticateVoter, (req, res) => {
    return res.json({ voter: req.voter });
  });

  /**
   * @openapi
   * /api/voters/events:
   *   get:
   *     summary: Get event list for authenticated voter's party
   *     tags: [Voters]
   *     security:
   *       - BearerAuth: []
   */
  router.get('/events', authenticateVoter, async (req, res) => {
    const pagination = parsePaginationParams(req, res);
    if (!pagination) return undefined;

    const result = await eventRepo.listPaginated({
      partyCode: req.voter.partyCode,
      voterId: req.voter.id,
      search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined,
      ...pagination,
    });
    return res.json({
      ...result,
      data: result.data.map((ev) => ({
        ...ev,
        imageUrl: ev.hasImage ? `/api/voters/events/${ev.id}/image` : null,
      })),
    });
  });

  router.get('/events/:id/image', authenticateVoter, async (req, res) => {
    const eventId = parsePositiveInt(req.params.id);
    if (!eventId) {
      return res.status(400).json({ error: 'Valid numeric event ID is required' });
    }

    const imageRecord = await eventRepo.findImageById(eventId);
    if (!imageRecord || !imageRecord.imageData) {
      return res.status(404).json({ error: 'Event image not found' });
    }
    if (!ensureResourceMatchesActorParty(req, res, imageRecord.partyCode)) {
      return undefined;
    }

    res.setHeader('Content-Type', imageRecord.imageMimeType || 'image/png');
    return res.send(imageRecord.imageData);
  });

  async function handleVisitEvent(req, res) {
    const eventId = parsePositiveInt(req.params.id);
    if (!eventId) {
      return res.status(400).json({ error: 'Valid numeric event ID is required' });
    }

    const existing = await eventRepo.findById(eventId);
    if (!existing) {
      return res.status(404).json({ error: 'Event not found' });
    }
    if (!ensureResourceMatchesActorParty(req, res, existing.partyCode)) {
      return undefined;
    }

    const visit = await eventRepo.markEventVisited(eventId, req.voter.id);
    return res.json(visit);
  }

  router.post('/events/:id/visit', authenticateVoter, handleVisitEvent);
  router.patch('/events/:id/visit', authenticateVoter, handleVisitEvent);

  /**
   * @openapi
   * /api/wards:
   *   get:
   *     summary: List wards with pagination, search, ward, and voter status filters
   *     tags: [Wards]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: query
   *         name: partyCode
   *         schema:
   *           type: string
   *       - in: query
   *         name: wardNo
   *         schema:
   *           type: string
   *         description: Filter by ward number (e.g. 24 or Ward-24)
   *       - in: query
   *         name: ward
   *         schema:
   *           type: string
   *         description: Alias for wardNo
   *       - in: query
   *         name: search
   *         schema:
   *           type: string
   *         description: Search by ward number, ward name, constituency, polling booth, city, state, or partyCode
   *       - in: query
   *         name: status
   *         schema:
   *           type: string
   *         description: Filter wards containing voters with status (loyal, opponent, doubted, other, chocolate, orange, blue, violet, pink)
   *       - in: query
   *         name: colorCode
   *         schema:
   *           type: string
   *         description: Filter wards containing voters with color code (green, red, yellow, white, chocolate, orange, blue, violet, pink)
   *       - in: query
   *         name: state
   *         schema:
   *           type: string
   *       - in: query
   *         name: city
   *         schema:
   *           type: string
   *       - in: query
   *         name: page
   *         schema:
   *           type: integer
   *           minimum: 1
   *           default: 1
   *       - in: query
   *         name: limit
   *         schema:
   *           type: integer
   *           minimum: 1
   *           maximum: 100
   *           default: 10
   *     responses:
   *       200:
   *         description: Paginated list of wards
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/PaginatedWardsResponse'
   *       400:
   *         description: Invalid query parameter
   *       403:
   *         description: Forbidden for another party
   */
  router.get('/', authenticateActor, async (req, res) => {
    const partyCode = resolveScopedPartyCode(req, res, req.query.partyCode);
    if (partyCode === null) return undefined;

    const pagination = parsePaginationParams(req, res);
    if (!pagination) return undefined;

    const filters = parseColorAndStatusFilters(req, res);
    if (!filters) return undefined;

    const wardParam = req.query.wardNo ?? req.query.ward;
    const result = await voterRepo.listWardsPaginated({
      partyCode,
      wardNo: typeof wardParam === 'string' ? wardParam.trim() : undefined,
      search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined,
      colorCode: filters.colorCode,
      status: filters.status,
      state: typeof req.query.state === 'string' ? req.query.state.trim() : undefined,
      city: typeof req.query.city === 'string' ? req.query.city.trim() : undefined,
      page: pagination.page,
      limit: pagination.limit,
    });
    return res.json(result);
  });

  /**
   * @openapi
   * /api/wards/stats:
   *   get:
   *     summary: Get ward statistics (total wards, polling booths, and listed voters count)
   *     tags: [Wards]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: query
   *         name: partyCode
   *         schema:
   *           type: string
   *       - in: query
   *         name: wardNo
   *         schema:
   *           type: string
   *       - in: query
   *         name: ward
   *         schema:
   *           type: string
   *       - in: query
   *         name: search
   *         schema:
   *           type: string
   *       - in: query
   *         name: status
   *         schema:
   *           type: string
   *       - in: query
   *         name: colorCode
   *         schema:
   *           type: string
   *       - in: query
   *         name: state
   *         schema:
   *           type: string
   *       - in: query
   *         name: city
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Aggregated ward statistics
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/WardStatsResponse'
   *       400:
   *         description: Invalid query parameter
   *       403:
   *         description: Forbidden for another party
   */
  router.get('/stats', authenticateActor, async (req, res) => {
    const partyCode = resolveScopedPartyCode(req, res, req.query.partyCode);
    if (partyCode === null) return undefined;

    const filters = parseColorAndStatusFilters(req, res);
    if (!filters) return undefined;

    const wardParam = req.query.wardNo ?? req.query.ward;
    const stats = await voterRepo.getWardStats({
      partyCode,
      wardNo: typeof wardParam === 'string' ? wardParam.trim() : undefined,
      search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined,
      colorCode: filters.colorCode,
      status: filters.status,
      state: typeof req.query.state === 'string' ? req.query.state.trim() : undefined,
      city: typeof req.query.city === 'string' ? req.query.city.trim() : undefined,
    });
    return res.json(stats);
  });

  /**
   * @openapi
   * /api/wards/{wardNo}:
   *   get:
   *     summary: Get a ward with all families and people under it
   *     tags: [Wards]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: path
   *         name: wardNo
   *         required: true
   *         schema:
   *           type: string
   *         example: '24'
   *       - in: query
   *         name: partyCode
   *         schema:
   *           type: string
   *       - in: query
   *         name: search
   *         schema:
   *           type: string
   *       - in: query
   *         name: colorCode
   *         schema:
   *           type: string
   *       - in: query
   *         name: status
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Ward details, families, and people under this ward
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/WardDetail'
   *       400:
   *         description: Invalid query parameter
   *       403:
   *         description: Forbidden for another party
   *       404:
   *         description: Ward not found
   */
  router.get('/:wardNo', authenticateActor, async (req, res) => {
    const partyCode = resolveScopedPartyCode(req, res, req.query.partyCode);
    if (partyCode === null) return undefined;

    const filters = parseColorAndStatusFilters(req, res);
    if (!filters) return undefined;

    const ward = await voterRepo.findWardByNo(req.params.wardNo, {
      partyCode,
      search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined,
      colorCode: filters.colorCode,
      status: filters.status,
    });
    if (!ward) {
      return res.status(404).json({ error: 'Ward not found' });
    }
    return res.json(ward);
  });

  /**
   * @openapi
   * /api/wards/{wardNo}/families:
   *   get:
   *     summary: List all families under a specific ward
   *     tags: [Wards]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: path
   *         name: wardNo
   *         required: true
   *         schema:
   *           type: string
   *         example: '24'
   *       - in: query
   *         name: partyCode
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Families in the ward
   *         content:
   *           application/json:
   *             schema:
   *               type: array
   *               items:
   *                 $ref: '#/components/schemas/Family'
   *       403:
   *         description: Forbidden for another party
   *       404:
   *         description: Ward not found
   */
  router.get('/:wardNo/families', authenticateActor, async (req, res) => {
    const partyCode = resolveScopedPartyCode(req, res, req.query.partyCode);
    if (partyCode === null) return undefined;

    const wardNo = normalizeWardNo(req.params.wardNo);
    const families = await voterRepo.listFamilies({ partyCode, wardNo });
    if (families.length === 0) {
      return res.status(404).json({ error: 'Ward not found' });
    }
    return res.json(families);
  });

  /**
   * @openapi
   * /api/wards/{wardNo}/voters:
   *   get:
   *     summary: List all people (voters) under a specific ward
   *     tags: [Wards]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: path
   *         name: wardNo
   *         required: true
   *         schema:
   *           type: string
   *         example: '24'
   *       - in: query
   *         name: partyCode
   *         schema:
   *           type: string
   *       - in: query
   *         name: search
   *         schema:
   *           type: string
   *       - in: query
   *         name: colorCode
   *         schema:
   *           type: string
   *       - in: query
   *         name: status
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Voters in the ward
   *         content:
   *           application/json:
   *             schema:
   *               type: array
   *               items:
   *                 $ref: '#/components/schemas/Voter'
   *       400:
   *         description: Invalid query parameter
   *       403:
   *         description: Forbidden for another party
   *       404:
   *         description: Ward not found
   */
  router.get('/:wardNo/voters', authenticateActor, async (req, res) => {
    const partyCode = resolveScopedPartyCode(req, res, req.query.partyCode);
    if (partyCode === null) return undefined;

    const filters = parseColorAndStatusFilters(req, res);
    if (!filters) return undefined;

    const wardNo = normalizeWardNo(req.params.wardNo);
    const families = await voterRepo.listFamilies({ partyCode, wardNo });
    if (families.length === 0) {
      return res.status(404).json({ error: 'Ward not found' });
    }

    const voters = await voterRepo.listVoters({
      partyCode,
      wardNo,
      search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined,
      colorCode: filters.colorCode,
      status: filters.status,
    });
    return res.json(voters);
  });

  return router;
}
