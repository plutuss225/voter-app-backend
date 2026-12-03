import { Router } from 'express';
import { normalizePartyCode, normalizeWardNo, voterRepository } from '../repositories/voter.repository.js';
import { adminRepository } from '../repositories/admin.repository.js';
import { fieldExecutiveRepository } from '../repositories/fieldExecutive.repository.js';
import {
  createAuthenticateActor,
  createAuthenticateAdmin,
  createOptionalAuthenticateActor,
} from '../middleware/auth.js';
import { resolveVoterColorStatus } from '../constants/voterStatus.js';
import { resolveScopedPartyCode } from '../utils/partyScope.js';

function parseOptionalBoolean(value) {
  if (value === undefined) return undefined;
  if (value === 'true' || value === '1' || value === true) return true;
  if (value === 'false' || value === '0' || value === false) return false;
  return null;
}

export function createPartiesRouter(
  voterRepo = voterRepository,
  adminRepo = adminRepository,
  fieldExecRepo = fieldExecutiveRepository
) {
  const router = Router();
  const authenticateAdmin = createAuthenticateAdmin(adminRepo);
  const authenticateActor = createAuthenticateActor(adminRepo, fieldExecRepo);
  const optionalAuthenticateActor = createOptionalAuthenticateActor(adminRepo, fieldExecRepo);

  /**
   * @openapi
   * /api/parties/me:
   *   get:
   *     summary: Get full party data (party, wards, families, voters) for the signed-in admin or field executive
   *     tags: [Parties]
   *     security:
   *       - BearerAuth: []
   *     responses:
   *       200:
   *         description: Party-scoped data bundle for the authenticated admin or field executive
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/ActorPartyData'
   *       401:
   *         description: Unauthorized
   *       404:
   *         description: No party assigned to this account
   */
  router.get('/me', authenticateActor, async (req, res) => {
    const partyCode = req.actor?.partyCode;
    if (!partyCode) {
      return res.status(404).json({ error: 'No party is assigned to this account' });
    }

    const party = await voterRepo.findPartyByCode(partyCode);
    if (!party) {
      return res.status(404).json({ error: 'Assigned party not found' });
    }

    const [families, voters] = await Promise.all([
      voterRepo.listFamilies({ partyCode }),
      voterRepo.listVoters({ partyCode }),
    ]);

    return res.json({
      role: req.actor.type,
      partyCode,
      party,
      families,
      voters,
    });
  });

  /**
   * @openapi
   * /api/parties/party-code:
   *   get:
   *     summary: Get partyCode for the authenticated admin or field executive using their Bearer auth token
   *     tags: [Parties]
   *     security:
   *       - BearerAuth: []
   *     responses:
   *       200:
   *         description: Party code and basic account info resolved from auth token
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/ActorPartyCodeResponse'
   *       401:
   *         description: Unauthorized
   *       404:
   *         description: No party assigned to this account
   */
  router.get('/party-code', authenticateActor, (req, res) => {
    const partyCode = req.actor?.partyCode;
    if (!partyCode) {
      return res.status(404).json({ error: 'No party is assigned to this account' });
    }

    return res.json({
      role: req.actor.type,
      userId: req.actor.user.id,
      name: req.actor.user.name,
      email: req.actor.user.email,
      partyId: req.actor.partyId,
      partyCode,
      partyName: req.actor.user.partyName ?? null,
    });
  });

  /**
   * @openapi
   * /api/parties:
   *   get:
   *     summary: List parties with ward, family, and voter counts (scoped by token partyCode when authenticated)
   *     tags: [Parties]
   *     security:
   *       - {}
   *       - BearerAuth: []
   *     parameters:
   *       - in: query
   *         name: search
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
   *         description: List of parties
   *         content:
   *           application/json:
   *             schema:
   *               type: array
   *               items:
   *                 $ref: '#/components/schemas/Party'
   */
  router.get('/', optionalAuthenticateActor, async (req, res) => {
    const actorPartyCode = req.actor?.partyCode ?? null;
    if (actorPartyCode) {
      const party = await voterRepo.findPartyByCode(actorPartyCode);
      return res.json(party ? [party] : []);
    }

    const parties = await voterRepo.listParties({
      search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined,
      state: typeof req.query.state === 'string' ? req.query.state.trim() : undefined,
      city: typeof req.query.city === 'string' ? req.query.city.trim() : undefined,
    });
    return res.json(parties);
  });

  /**
   * @openapi
   * /api/parties:
   *   post:
   *     summary: Create a party with a unique partyCode (Admin only)
   *     tags: [Parties]
   *     security:
   *       - BearerAuth: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             $ref: '#/components/schemas/CreatePartyRequest'
   *     responses:
   *       201:
   *         description: Party created
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/Party'
   *       400:
   *         description: Validation error
   *       401:
   *         description: Unauthorized
   *       409:
   *         description: Duplicate partyCode
   */
  router.post('/', authenticateAdmin, async (req, res) => {
    const partyCode = normalizePartyCode(req.body?.partyCode);
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const shortName = typeof req.body?.shortName === 'string' ? req.body.shortName.trim() : null;
    const symbol = typeof req.body?.symbol === 'string' ? req.body.symbol.trim() : null;
    const city = typeof req.body?.city === 'string' ? req.body.city.trim() : '';
    const state = typeof req.body?.state === 'string' ? req.body.state.trim() : '';

    if (!partyCode || !name || !city || !state) {
      return res.status(400).json({ error: 'partyCode, name, city, and state are required' });
    }

    const existing = await voterRepo.findPartyByCode(partyCode);
    if (existing) {
      return res.status(409).json({ error: `Party with code ${partyCode} already exists` });
    }

    const created = await voterRepo.createParty({ partyCode, name, shortName, symbol, city, state });
    return res.status(201).json(created);
  });

  /**
   * @openapi
   * /api/parties/{partyCode}:
   *   get:
   *     summary: Get a party by unique partyCode along with its wards
   *     tags: [Parties]
   *     security:
   *       - {}
   *       - BearerAuth: []
   *     parameters:
   *       - in: path
   *         name: partyCode
   *         required: true
   *         schema:
   *           type: string
   *         example: PTY-DL-01
   *     responses:
   *       200:
   *         description: Party details and its wards
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/PartyWithWards'
   *       403:
   *         description: Party code does not match authenticated user's party
   *       404:
   *         description: Party not found
   */
  router.get('/:partyCode', optionalAuthenticateActor, async (req, res) => {
    const scopedCode = resolveScopedPartyCode(req, res, req.params.partyCode);
    if (scopedCode === null) return undefined;

    const party = await voterRepo.findPartyByCode(scopedCode);
    if (!party) {
      return res.status(404).json({ error: 'Party not found' });
    }
    return res.json(party);
  });

  /**
   * @openapi
   * /api/parties/{partyCode}/wards:
   *   get:
   *     summary: List all wards belonging to a party
   *     tags: [Parties]
   *     security:
   *       - {}
   *       - BearerAuth: []
   *     parameters:
   *       - in: path
   *         name: partyCode
   *         required: true
   *         schema:
   *           type: string
   *         example: PTY-DL-01
   *     responses:
   *       200:
   *         description: Wards under the party
   *         content:
   *           application/json:
   *             schema:
   *               type: array
   *               items:
   *                 $ref: '#/components/schemas/WardSummary'
   *       403:
   *         description: Forbidden for another party
   *       404:
   *         description: Party not found
   */
  router.get('/:partyCode/wards', optionalAuthenticateActor, async (req, res) => {
    const scopedCode = resolveScopedPartyCode(req, res, req.params.partyCode);
    if (scopedCode === null) return undefined;

    const party = await voterRepo.findPartyByCode(scopedCode);
    if (!party) {
      return res.status(404).json({ error: 'Party not found' });
    }
    return res.json(party.wards);
  });

  /**
   * @openapi
   * /api/parties/{partyCode}/wards:
   *   post:
   *     summary: Add a ward under a party (Admin only)
   *     tags: [Parties]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: path
   *         name: partyCode
   *         required: true
   *         schema:
   *           type: string
   *         example: PTY-DL-01
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             $ref: '#/components/schemas/CreateWardRequest'
   *     responses:
   *       201:
   *         description: Ward created under party
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/WardSummary'
   *       400:
   *         description: Validation error
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden for another party
   *       404:
   *         description: Party not found
   *       409:
   *         description: Ward already exists under this party
   */
  router.post('/:partyCode/wards', authenticateAdmin, async (req, res) => {
    const scopedCode = resolveScopedPartyCode(req, res, req.params.partyCode);
    if (scopedCode === null) return undefined;

    const party = await voterRepo.findPartyByCode(scopedCode);
    if (!party) {
      return res.status(404).json({ error: 'Party not found' });
    }

    const wardNo = normalizeWardNo(req.body?.wardNo);
    const wardName = typeof req.body?.wardName === 'string' ? req.body.wardName.trim() : '';
    const pollingBooth = typeof req.body?.pollingBooth === 'string' ? req.body.pollingBooth.trim() : '';
    const constituency = typeof req.body?.constituency === 'string' ? req.body.constituency.trim() : '';
    const city = typeof req.body?.city === 'string' && req.body.city.trim() ? req.body.city.trim() : party.city;
    const state = typeof req.body?.state === 'string' && req.body.state.trim() ? req.body.state.trim() : party.state;
    const pincode = typeof req.body?.pincode === 'string' ? req.body.pincode.trim() : '';

    if (!wardNo || !wardName || !pollingBooth || !constituency || !pincode) {
      return res
        .status(400)
        .json({ error: 'wardNo, wardName, pollingBooth, constituency, and pincode are required' });
    }

    const existingWard = await voterRepo.findWardByNo(wardNo, { partyCode: party.partyCode });
    if (existingWard) {
      return res
        .status(409)
        .json({ error: `Ward ${wardNo} already exists under party ${party.partyCode}` });
    }

    const created = await voterRepo.createWard(party.partyCode, {
      wardNo,
      wardName,
      pollingBooth,
      constituency,
      city,
      state,
      pincode,
    });
    return res.status(201).json(created);
  });

  /**
   * @openapi
   * /api/parties/{partyCode}/wards/{wardNo}:
   *   get:
   *     summary: Get a party's ward with all its families and peoples
   *     tags: [Parties]
   *     security:
   *       - {}
   *       - BearerAuth: []
   *     parameters:
   *       - in: path
   *         name: partyCode
   *         required: true
   *         schema:
   *           type: string
   *         example: PTY-DL-01
   *       - in: path
   *         name: wardNo
   *         required: true
   *         schema:
   *           type: string
   *         example: '24'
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
   *       - in: query
   *         name: hasVoted
   *         schema:
   *           type: boolean
   *     responses:
   *       200:
   *         description: Ward details, families, and voters
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/WardDetail'
   *       400:
   *         description: Invalid query filter
   *       403:
   *         description: Forbidden for another party
   *       404:
   *         description: Party or ward not found
   */
  router.get('/:partyCode/wards/:wardNo', optionalAuthenticateActor, async (req, res) => {
    const scopedCode = resolveScopedPartyCode(req, res, req.params.partyCode);
    if (scopedCode === null) return undefined;

    const hasVoted = parseOptionalBoolean(req.query.hasVoted);
    if (hasVoted === null) {
      return res.status(400).json({ error: 'hasVoted must be true or false' });
    }

    let colorCode;
    if (typeof req.query.colorCode === 'string' && req.query.colorCode.trim()) {
      const resolved = resolveVoterColorStatus(req.query.colorCode);
      if (!resolved) {
        return res.status(400).json({ error: 'Invalid colorCode filter' });
      }
      colorCode = resolved.colorCode;
    }

    let status;
    if (typeof req.query.status === 'string' && req.query.status.trim()) {
      const resolved = resolveVoterColorStatus(req.query.status);
      if (!resolved) {
        return res.status(400).json({ error: 'Invalid status filter' });
      }
      status = resolved.status;
    }

    const ward = await voterRepo.findWardByNo(req.params.wardNo, {
      partyCode: scopedCode,
      search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined,
      colorCode,
      status,
      hasVoted,
    });
    if (!ward) {
      return res.status(404).json({ error: 'Ward not found for this party' });
    }
    return res.json(ward);
  });

  /**
   * @openapi
   * /api/parties/{partyCode}/wards/{wardNo}/voters:
   *   get:
   *     summary: List all peoples (voters) under a party's ward
   *     tags: [Parties]
   *     security:
   *       - {}
   *       - BearerAuth: []
   *     parameters:
   *       - in: path
   *         name: partyCode
   *         required: true
   *         schema:
   *           type: string
   *         example: PTY-DL-01
   *       - in: path
   *         name: wardNo
   *         required: true
   *         schema:
   *           type: string
   *         example: '24'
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
   *       - in: query
   *         name: hasVoted
   *         schema:
   *           type: boolean
   *     responses:
   *       200:
   *         description: List of voters in the party's ward
   *         content:
   *           application/json:
   *             schema:
   *               type: array
   *               items:
   *                 $ref: '#/components/schemas/Voter'
   *       403:
   *         description: Forbidden for another party
   *       404:
   *         description: Party or ward not found
   */
  router.get('/:partyCode/wards/:wardNo/voters', optionalAuthenticateActor, async (req, res) => {
    const scopedCode = resolveScopedPartyCode(req, res, req.params.partyCode);
    if (scopedCode === null) return undefined;

    const hasVoted = parseOptionalBoolean(req.query.hasVoted);
    if (hasVoted === null) {
      return res.status(400).json({ error: 'hasVoted must be true or false' });
    }

    let colorCode;
    if (typeof req.query.colorCode === 'string' && req.query.colorCode.trim()) {
      const resolved = resolveVoterColorStatus(req.query.colorCode);
      if (!resolved) {
        return res.status(400).json({ error: 'Invalid colorCode filter' });
      }
      colorCode = resolved.colorCode;
    }

    let status;
    if (typeof req.query.status === 'string' && req.query.status.trim()) {
      const resolved = resolveVoterColorStatus(req.query.status);
      if (!resolved) {
        return res.status(400).json({ error: 'Invalid status filter' });
      }
      status = resolved.status;
    }

    const ward = await voterRepo.findWardByNo(req.params.wardNo, {
      partyCode: scopedCode,
      search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined,
      colorCode,
      status,
      hasVoted,
    });
    if (!ward) {
      return res.status(404).json({ error: 'Ward not found for this party' });
    }
    return res.json(ward.voters);
  });

  /**
   * @openapi
   * /api/parties/{partyCode}/wards/{wardNo}/voters:
   *   post:
   *     summary: Add a voter (person) under a party's ward (Admin or Field Executive of that party)
   *     tags: [Parties]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: path
   *         name: partyCode
   *         required: true
   *         schema:
   *           type: string
   *         example: PTY-DL-01
   *       - in: path
   *         name: wardNo
   *         required: true
   *         schema:
   *           type: string
   *         example: '24'
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             $ref: '#/components/schemas/CreateVoterInWardRequest'
   *     responses:
   *       201:
   *         description: Voter created under ward
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/Voter'
   *       400:
   *         description: Validation error
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden for another party
   *       404:
   *         description: Party, ward, or family not found
   *       409:
   *         description: Duplicate EPIC or family code
   */
  router.post('/:partyCode/wards/:wardNo/voters', authenticateActor, async (req, res) => {
    const scopedCode = resolveScopedPartyCode(req, res, req.params.partyCode);
    if (scopedCode === null) return undefined;

    const body = req.body ?? {};
    const epicNumber = typeof body.epicNumber === 'string' ? body.epicNumber.trim() : '';
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    const relativeName = typeof body.relativeName === 'string' ? body.relativeName.trim() : '';
    const gender = body.gender;
    const age = Number(body.age);
    const dateOfBirth = typeof body.dateOfBirth === 'string' ? body.dateOfBirth.trim() : '';

    if (
      !epicNumber ||
      !fullName ||
      !relativeName ||
      !['Male', 'Female', 'Other'].includes(gender) ||
      !Number.isInteger(age) ||
      age < 18 ||
      !dateOfBirth
    ) {
      return res.status(400).json({
        error:
          'epicNumber, fullName, relativeName, gender (Male|Female|Other), age (>=18), and dateOfBirth are required',
      });
    }

    if (body.colorCode !== undefined || body.status !== undefined) {
      const resolved = resolveVoterColorStatus(body.colorCode ?? body.status);
      if (!resolved) {
        return res.status(400).json({
          error:
            'Invalid colorCode or status. Allowed: green (loyal), red (opponent), yellow (doubted), white (other), chocolate, orange, blue, violet, pink',
        });
      }
    }

    const result = await voterRepo.createVoterInWard(scopedCode, req.params.wardNo, body, {
      visitedByExecutiveId: req.actor?.type === 'field_executive' ? req.fieldExecutive.id : undefined,
    });
    if (result.error) {
      return res.status(result.statusCode).json({ error: result.error });
    }
    return res.status(201).json(result.voter);
  });

  return router;
}
