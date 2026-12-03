import { Router } from 'express';
import { boothRepository } from '../repositories/booth.repository.js';
import { adminRepository } from '../repositories/admin.repository.js';
import { fieldExecutiveRepository } from '../repositories/fieldExecutive.repository.js';
import { normalizePartyCode } from '../repositories/voter.repository.js';
import { createAuthenticateAdmin, createOptionalAuthenticateActor } from '../middleware/auth.js';
import {
  ensureResourceMatchesActorParty,
  parseOptionalBoolean,
  parsePaginationParams,
  parsePositiveInt,
  resolveScopedPartyCode,
} from '../utils/partyScope.js';

export function createBoothsRouter(
  boothRepo = boothRepository,
  adminRepo = adminRepository,
  fieldExecRepo = fieldExecutiveRepository
) {
  const router = Router();
  const authenticateAdmin = createAuthenticateAdmin(adminRepo);
  const optionalAuthenticateActor = createOptionalAuthenticateActor(adminRepo, fieldExecRepo);

  /**
   * @openapi
   * /api/booths:
   *   get:
   *     summary: List polling booths with search, ward filter, and pagination
   *     tags: [Booths]
   *     security:
   *       - {}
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
   *         description: Search by booth code, booth number, booth name, address, ward, city, or state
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
   *         name: wardId
   *         schema:
   *           type: integer
   *       - in: query
   *         name: isActive
   *         schema:
   *           type: boolean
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
   *         description: Paginated list of booths
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/PaginatedBoothsResponse'
   *       400:
   *         description: Invalid query parameter
   *       403:
   *         description: Forbidden for another party
   */
  router.get('/', optionalAuthenticateActor, async (req, res) => {
    const partyCode = resolveScopedPartyCode(req, res, req.query.partyCode);
    if (partyCode === null) return undefined;

    const pagination = parsePaginationParams(req, res);
    if (!pagination) return undefined;

    let wardId;
    if (req.query.wardId !== undefined) {
      wardId = parsePositiveInt(req.query.wardId);
      if (!wardId) {
        return res.status(400).json({ error: 'wardId must be a positive integer' });
      }
    }

    const isActive = parseOptionalBoolean(req.query.isActive);
    if (isActive === null) {
      return res.status(400).json({ error: 'isActive must be true or false' });
    }

    const wardParam = req.query.wardNo ?? req.query.ward;
    const result = await boothRepo.listBoothsPaginated({
      partyCode,
      wardNo: typeof wardParam === 'string' ? wardParam.trim() : undefined,
      wardId,
      search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined,
      isActive,
      page: pagination.page,
      limit: pagination.limit,
    });
    return res.json(result);
  });

  /**
   * @openapi
   * /api/booths/{id}:
   *   get:
   *     summary: Get a polling booth by ID
   *     tags: [Booths]
   *     security:
   *       - {}
   *       - BearerAuth: []
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: Booth details
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/Booth'
   *       400:
   *         description: Invalid booth ID
   *       403:
   *         description: Forbidden for another party
   *       404:
   *         description: Booth not found
   */
  router.get('/:id', optionalAuthenticateActor, async (req, res) => {
    const boothId = parsePositiveInt(req.params.id);
    if (!boothId) {
      return res.status(400).json({ error: 'Valid numeric booth ID is required' });
    }

    const booth = await boothRepo.findById(boothId);
    if (!booth) {
      return res.status(404).json({ error: 'Booth not found' });
    }
    if (!ensureResourceMatchesActorParty(req, res, booth.partyCode)) {
      return undefined;
    }
    return res.json(booth);
  });

  /**
   * @openapi
   * /api/booths:
   *   post:
   *     summary: Create a polling booth under a ward (Admin only)
   *     tags: [Booths]
   *     security:
   *       - BearerAuth: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             $ref: '#/components/schemas/CreateBoothRequest'
   *     responses:
   *       201:
   *         description: Booth created
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/Booth'
   *       400:
   *         description: Validation error
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden for another party
   *       404:
   *         description: Ward not found
   *       409:
   *         description: Duplicate boothCode
   */
  router.post('/', authenticateAdmin, async (req, res) => {
    const body = req.body ?? {};
    const scopedPartyCode = resolveScopedPartyCode(req, res, body.partyCode);
    if (scopedPartyCode === null) return undefined;

    if (!scopedPartyCode && body.wardId === undefined) {
      return res.status(400).json({ error: 'partyCode is required' });
    }

    let wardId;
    if (body.wardId !== undefined) {
      wardId = parsePositiveInt(body.wardId);
      if (!wardId) {
        return res.status(400).json({ error: 'wardId must be a positive integer' });
      }
    }

    const wardParam = body.wardNo ?? body.ward;
    if (!wardId && (typeof wardParam !== 'string' || !wardParam.trim())) {
      return res.status(400).json({ error: 'wardId or wardNo is required' });
    }

    const boothNumber = body.boothNumber !== undefined ? String(body.boothNumber).trim() : '';
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!boothNumber || !name) {
      return res.status(400).json({ error: 'boothNumber and name are required' });
    }

    if (body.isActive !== undefined && typeof body.isActive !== 'boolean') {
      return res.status(400).json({ error: 'isActive must be a boolean' });
    }

    const ward = await boothRepo.findWardTarget({
      partyCode: scopedPartyCode,
      wardId,
      wardNo: typeof wardParam === 'string' ? wardParam.trim() : undefined,
    });
    if (!ward) {
      return res.status(404).json({ error: 'Ward not found for this party' });
    }

    const partyTag = normalizePartyCode(ward.party_code).replace(/^PTY-/, '');
    const boothCode =
      typeof body.boothCode === 'string' && body.boothCode.trim()
        ? body.boothCode.trim().toUpperCase()
        : `BTH-${partyTag}-W${ward.ward_no}-${boothNumber}`;

    const result = await boothRepo.create({
      partyId: ward.party_id,
      wardId: ward.id,
      boothCode,
      boothNumber,
      name,
      address: typeof body.address === 'string' ? body.address : null,
      city: typeof body.city === 'string' && body.city.trim() ? body.city.trim() : ward.city,
      state: typeof body.state === 'string' && body.state.trim() ? body.state.trim() : ward.state,
      pincode:
        body.pincode !== undefined && String(body.pincode).trim()
          ? String(body.pincode).trim()
          : ward.pincode,
      isActive: body.isActive ?? true,
    });

    if (result.error) {
      return res.status(result.statusCode).json({ error: result.error });
    }
    return res.status(201).json(result.booth);
  });

  async function handleUpdateBooth(req, res) {
    const boothId = parsePositiveInt(req.params.id);
    if (!boothId) {
      return res.status(400).json({ error: 'Valid numeric booth ID is required' });
    }

    const existing = await boothRepo.findById(boothId);
    if (!existing) {
      return res.status(404).json({ error: 'Booth not found' });
    }
    if (!ensureResourceMatchesActorParty(req, res, existing.partyCode)) {
      return undefined;
    }

    const body = req.body ?? {};
    const updates = {};

    if (body.wardId !== undefined || body.wardNo !== undefined || body.ward !== undefined) {
      let targetWardId;
      if (body.wardId !== undefined) {
        targetWardId = parsePositiveInt(body.wardId);
        if (!targetWardId) {
          return res.status(400).json({ error: 'wardId must be a positive integer' });
        }
      }
      const wardParam = body.wardNo ?? body.ward;
      const ward = await boothRepo.findWardTarget({
        partyCode: existing.partyCode,
        wardId: targetWardId,
        wardNo: typeof wardParam === 'string' ? wardParam.trim() : undefined,
      });
      if (!ward) {
        return res.status(404).json({ error: 'Target ward not found for this party' });
      }
      updates.wardId = ward.id;
    }

    if (body.boothCode !== undefined) {
      if (typeof body.boothCode !== 'string' || !body.boothCode.trim()) {
        return res.status(400).json({ error: 'boothCode must be a non-empty string' });
      }
      updates.boothCode = body.boothCode;
    }
    if (body.boothNumber !== undefined) {
      if (!String(body.boothNumber).trim()) {
        return res.status(400).json({ error: 'boothNumber must be non-empty' });
      }
      updates.boothNumber = String(body.boothNumber);
    }
    if (body.name !== undefined) {
      if (typeof body.name !== 'string' || !body.name.trim()) {
        return res.status(400).json({ error: 'name must be a non-empty string' });
      }
      updates.name = body.name;
    }
    if (body.address !== undefined) {
      updates.address = body.address === null ? null : String(body.address);
    }
    if (body.city !== undefined) {
      if (typeof body.city !== 'string' || !body.city.trim()) {
        return res.status(400).json({ error: 'city must be a non-empty string' });
      }
      updates.city = body.city;
    }
    if (body.state !== undefined) {
      if (typeof body.state !== 'string' || !body.state.trim()) {
        return res.status(400).json({ error: 'state must be a non-empty string' });
      }
      updates.state = body.state;
    }
    if (body.pincode !== undefined) {
      if (!String(body.pincode).trim()) {
        return res.status(400).json({ error: 'pincode must be non-empty' });
      }
      updates.pincode = String(body.pincode);
    }
    if (body.isActive !== undefined) {
      if (typeof body.isActive !== 'boolean') {
        return res.status(400).json({ error: 'isActive must be a boolean' });
      }
      updates.isActive = body.isActive;
    }

    const result = await boothRepo.update(boothId, updates);
    if (result.error) {
      return res.status(result.statusCode).json({ error: result.error });
    }
    return res.json(result.booth);
  }

  /**
   * @openapi
   * /api/booths/{id}:
   *   put:
   *     summary: Update a polling booth (Admin only)
   *     tags: [Booths]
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
   *             $ref: '#/components/schemas/UpdateBoothRequest'
   *     responses:
   *       200:
   *         description: Updated booth
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/Booth'
   *       400:
   *         description: Validation error
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden for another party
   *       404:
   *         description: Booth or ward not found
   *       409:
   *         description: Duplicate boothCode
   *   patch:
   *     summary: Partially update a polling booth (Admin only)
   *     tags: [Booths]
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
   *             $ref: '#/components/schemas/UpdateBoothRequest'
   *     responses:
   *       200:
   *         description: Updated booth
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/Booth'
   *       400:
   *         description: Validation error
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden for another party
   *       404:
   *         description: Booth or ward not found
   *       409:
   *         description: Duplicate boothCode
   */
  router.put('/:id', authenticateAdmin, handleUpdateBooth);
  router.patch('/:id', authenticateAdmin, handleUpdateBooth);

  /**
   * @openapi
   * /api/booths/{id}:
   *   delete:
   *     summary: Delete a polling booth (Admin only)
   *     tags: [Booths]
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
   *         description: Booth deleted
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 message: { type: 'string', example: 'Booth deleted successfully' }
   *                 id: { type: 'integer', example: 1 }
   *       400:
   *         description: Invalid booth ID
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden for another party
   *       404:
   *         description: Booth not found
   */
  router.delete('/:id', authenticateAdmin, async (req, res) => {
    const boothId = parsePositiveInt(req.params.id);
    if (!boothId) {
      return res.status(400).json({ error: 'Valid numeric booth ID is required' });
    }

    const existing = await boothRepo.findById(boothId);
    if (!existing) {
      return res.status(404).json({ error: 'Booth not found' });
    }
    if (!ensureResourceMatchesActorParty(req, res, existing.partyCode)) {
      return undefined;
    }

    await boothRepo.remove(boothId);
    return res.json({ message: 'Booth deleted successfully', id: boothId });
  });

  return router;
}
