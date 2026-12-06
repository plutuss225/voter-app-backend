import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { adminRepository } from '../repositories/admin.repository.js';
import {
  fieldExecutiveRepository,
  toPublicFieldExecutive,
} from '../repositories/fieldExecutive.repository.js';
import { normalizePartyCode, voterRepository } from '../repositories/voter.repository.js';
import { createAuthenticateAdmin, createAuthenticateFieldExecutive } from '../middleware/auth.js';
import { createAuthRateLimiter } from '../middleware/rateLimiter.js';
import { broadcastVoterUpdate } from '../utils/realtimeEvents.js';
import { resolveVoterColorStatus } from '../constants/voterStatus.js';
import {
  ensureResourceMatchesActorParty,
  parseColorAndStatusFilters,
  parseOptionalBoolean,
  parsePositiveInt,
  resolveScopedPartyCode,
} from '../utils/partyScope.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_REGEX = /^\+\d{10,15}$/;
const MIN_PASSWORD_LENGTH = 8;
const BCRYPT_ROUNDS = 12;

function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

/**
 * Normalizes phone numbers (defaults 10-digit Indian numbers to +91XXXXXXXXXX).
 */
export function normalizePhone(phone) {
  if (typeof phone !== 'string' && typeof phone !== 'number') return '';
  const cleaned = String(phone).trim().replace(/[\s()-]/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('+')) return cleaned;
  if (/^0\d{10}$/.test(cleaned)) return `+91${cleaned.slice(1)}`;
  if (/^\d{10}$/.test(cleaned)) return `+91${cleaned}`;
  if (/^91\d{10}$/.test(cleaned)) return `+${cleaned}`;
  return `+${cleaned}`;
}

function signFieldExecutiveToken(exec) {
  return jwt.sign(
    {
      sub: String(exec.id),
      partyId: exec.partyId ?? exec.party_id,
      partyCode: exec.partyCode ?? exec.party_code,
      email: exec.email,
      phone: exec.phone,
      tokenVersion: Number(exec.token_version ?? exec.tokenVersion ?? 1),
      type: 'field_executive',
    },
    env.jwt.secret,
    {
      algorithm: 'HS256',
    }
  );
}

export function createFieldExecutiveRouter(
  fieldExecRepo = fieldExecutiveRepository,
  voterRepo = voterRepository,
  adminRepo = adminRepository,
  rateLimitConfig
) {
  const router = Router();
  const authenticateAdmin = createAuthenticateAdmin(adminRepo);
  const authenticateFieldExecutive = createAuthenticateFieldExecutive(fieldExecRepo);
  const authLimiter = createAuthRateLimiter(rateLimitConfig?.authMax, rateLimitConfig?.windowMs);

  /**
   * @openapi
   * /api/field-executives/signup:
   *   post:
   *     summary: Register a field executive (Admin only)
   *     description: Registers a field executive with name, phone, email, password, and partyCode. Restricted to authenticated admins for their scoped party.
   *     tags: [Field Executives]
   *     security:
   *       - BearerAuth: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             $ref: '#/components/schemas/FieldExecutiveSignupRequest'
   *     responses:
   *       201:
   *         description: Field executive registered
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 message:
   *                   type: string
   *                 fieldExecutive:
   *                   $ref: '#/components/schemas/FieldExecutiveUser'
   *       400:
   *         description: Validation error
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden for another party
   *       404:
   *         description: Party not found for partyCode
   *       409:
   *         description: Email or phone already registered
   */
  router.post('/signup', authLimiter, authenticateAdmin, async (req, res) => {
    const body = req.body ?? {};
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const phone = normalizePhone(body.phone ?? body.phoneNo);
    const email = normalizeEmail(body.email ?? body.emailId);
    const password = body.password;
    const partyCode = req.admin
      ? resolveScopedPartyCode(req, res, body.partyCode)
      : typeof body.partyCode === 'string'
        ? body.partyCode.trim()
        : '';
    if (partyCode === null) return undefined;

    if (!name) {
      return res.status(400).json({ error: 'Name is required' });
    }
    if (!PHONE_REGEX.test(phone)) {
      return res.status(400).json({ error: 'A valid phone number is required' });
    }
    if (!EMAIL_REGEX.test(email)) {
      return res.status(400).json({ error: 'A valid email address is required' });
    }
    if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
      return res
        .status(400)
        .json({ error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters long` });
    }
    if (!partyCode) {
      return res.status(400).json({ error: 'partyCode is required' });
    }

    const party = await voterRepo.findPartyByCode(partyCode);
    if (!party) {
      return res.status(404).json({ error: `Party not found for partyCode ${partyCode}` });
    }
    if (party.isActive === false) {
      return res.status(403).json({ error: 'Selected party is inactive' });
    }

    const existingEmail = await fieldExecRepo.findByEmail(email);
    if (existingEmail) {
      return res.status(409).json({ error: 'A field executive with this email already exists' });
    }

    const existingPhone = await fieldExecRepo.findByPhone(phone);
    if (existingPhone) {
      return res.status(409).json({ error: 'A field executive with this phone number already exists' });
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const fieldExecutive = await fieldExecRepo.create({
      partyId: party.id,
      name,
      phone,
      email,
      passwordHash,
    });

    return res.status(201).json({
      message: 'Field executive registered successfully',
      fieldExecutive,
    });
  });

  /**
   * @openapi
   * /api/field-executives/signin:
   *   post:
   *     summary: Field executive signin
   *     description: Authenticates a field executive using phone number or email ID with password.
   *     tags: [Field Executives]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             $ref: '#/components/schemas/FieldExecutiveSigninRequest'
   *     responses:
   *       200:
   *         description: Signin successful
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/FieldExecutiveAuthResponse'
   *       400:
   *         description: Missing or invalid credentials payload
   *       401:
   *         description: Invalid credentials
   *       403:
   *         description: Account disabled
   */
  router.post('/signin', authLimiter, async (req, res) => {
    const body = req.body ?? {};
    const rawIdentifier = body.identifier ?? body.email ?? body.emailId ?? body.phone ?? body.phoneNo;
    const password = body.password;

    if (typeof rawIdentifier !== 'string' && typeof rawIdentifier !== 'number') {
      return res.status(400).json({ error: 'Phone number or email ID and password are required' });
    }
    if (typeof password !== 'string' || password.length === 0) {
      return res.status(400).json({ error: 'Phone number or email ID and password are required' });
    }

    const identifierStr = String(rawIdentifier).trim();
    const isEmail = identifierStr.includes('@');

    let executive = null;
    if (isEmail) {
      const email = normalizeEmail(identifierStr);
      if (!EMAIL_REGEX.test(email)) {
        return res.status(400).json({ error: 'Valid email address is required' });
      }
      executive = await fieldExecRepo.findByEmail(email);
    } else {
      const phone = normalizePhone(identifierStr);
      if (!PHONE_REGEX.test(phone)) {
        return res.status(400).json({ error: 'Valid phone number is required' });
      }
      executive = await fieldExecRepo.findByPhone(phone);
    }

    if (!executive) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const passwordMatches = await bcrypt.compare(password, executive.password_hash);
    if (!passwordMatches) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    if (!executive.is_active) {
      return res.status(403).json({ error: 'Field executive account is disabled' });
    }

    await fieldExecRepo.updateLastLogin(executive.id);
    const updatedExecutive = await fieldExecRepo.findById(executive.id);
    const execRecord = updatedExecutive ?? executive;
    const publicExec = toPublicFieldExecutive(execRecord);
    const token = signFieldExecutiveToken(execRecord);

    return res.json({
      token,
      tokenType: 'Bearer',
      expiresIn: null,
      fieldExecutive: publicExec,
    });
  });

  /**
   * @openapi
   * /api/field-executives/me:
   *   get:
   *     summary: Get current authenticated field executive
   *     tags: [Field Executives]
   *     security:
   *       - BearerAuth: []
   *     responses:
   *       200:
   *         description: Current field executive profile
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 fieldExecutive:
   *                   $ref: '#/components/schemas/FieldExecutive'
   *       401:
   *         description: Unauthorized
   */
  router.get('/me', authenticateFieldExecutive, (req, res) => {
    res.json({ fieldExecutive: req.fieldExecutive });
  });

  /**
   * @openapi
   * /api/field-executives/my-party:
   *   get:
   *     summary: Get the authenticated field executive's party, wards, and voter stats
   *     tags: [Field Executives]
   *     security:
   *       - BearerAuth: []
   *     responses:
   *       200:
   *         description: Assigned party, wards, and stats (totalVoters, visitedVoters, supportiveVoters)
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/FieldExecutivePartyResponse'
   *       401:
   *         description: Unauthorized
   *       404:
   *         description: Party not found
   */
  router.get('/my-party', authenticateFieldExecutive, async (req, res) => {
    const [party, stats] = await Promise.all([
      voterRepo.findPartyByCode(req.fieldExecutive.partyCode),
      typeof voterRepo.getPartyStats === 'function'
        ? voterRepo.getPartyStats(req.fieldExecutive.partyCode)
        : Promise.resolve({ totalVoters: 0, visitedVoters: 0, supportiveVoters: 0 }),
    ]);
    if (!party) {
      return res.status(404).json({ error: 'Assigned party not found' });
    }
    return res.json({
      ...party,
      stats,
    });
  });

  /**
   * @openapi
   * /api/field-executives/voters:
   *   get:
   *     summary: Get voter list for a ward by wardName with Marathi/English search and scroll-view batching
   *     description: Scoped to the signed-in field executive's partyCode. First scroll load defaults to 20 voters (page=1 or offset=0) and subsequent scroll loads default to batches of 10 voters (page>=2 or offset>0). Supports searching in Marathi (Devanagari) and English (Latin).
   *     tags: [Field Executives]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: query
   *         name: wardName
   *         schema:
   *           type: string
   *         description: Ward name (supports English or Marathi, exact or partial match, e.g. "Shastri Nagar - Ward 24")
   *       - in: query
   *         name: search
   *         schema:
   *           type: string
   *         description: Search in Marathi (Devanagari) or English across voter name, relative name, EPIC, mobile, address, booth, and ward
   *       - in: query
   *         name: status
   *         schema:
   *           type: string
   *       - in: query
   *         name: colorCode
   *         schema:
   *           type: string
   *       - in: query
   *         name: isVip
   *         schema:
   *           type: boolean
   *       - in: query
   *         name: page
   *         schema:
   *           type: integer
   *           minimum: 1
   *           default: 1
   *         description: Page 1 returns 20 voters; page 2+ returns batches of 10
   *       - in: query
   *         name: offset
   *         schema:
   *           type: integer
   *           minimum: 0
   *         description: Explicit scroll offset (0 returns 20; >= 20 defaults to batch of 10)
   *       - in: query
   *         name: limit
   *         schema:
   *           type: integer
   *           minimum: 1
   *           maximum: 100
   *         description: Optional override for batch size (defaults to 20 initially, then 10)
   *     responses:
   *       200:
   *         description: Scroll-paginated voter list for the executive's ward
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/ExecutiveVoterScrollResponse'
   *       400:
   *         description: Invalid query parameter
   *       401:
   *         description: Unauthorized
   */
  router.get('/voters', authenticateFieldExecutive, async (req, res) => {
    let page;
    if (req.query.page !== undefined && String(req.query.page).trim() !== '') {
      const parsedPage = parsePositiveInt(req.query.page);
      if (!parsedPage) {
        return res.status(400).json({ error: 'page must be a positive integer' });
      }
      page = parsedPage;
    }

    let offset;
    if (req.query.offset !== undefined && String(req.query.offset).trim() !== '') {
      const rawOffset = String(req.query.offset).trim();
      const parsedOffset = Number.parseInt(rawOffset, 10);
      if (!Number.isInteger(parsedOffset) || parsedOffset < 0 || String(parsedOffset) !== rawOffset) {
        return res.status(400).json({ error: 'offset must be a non-negative integer' });
      }
      offset = parsedOffset;
    }

    let limit;
    if (req.query.limit !== undefined && String(req.query.limit).trim() !== '') {
      const parsedLimit = parsePositiveInt(req.query.limit);
      if (!parsedLimit || parsedLimit > 100) {
        return res.status(400).json({ error: 'limit must be an integer between 1 and 100' });
      }
      limit = parsedLimit;
    }

    const statusFilters = parseColorAndStatusFilters(req, res);
    if (!statusFilters) return undefined;

    let isVip;
    if (req.query.isVip !== undefined && String(req.query.isVip).trim() !== '') {
      isVip = parseOptionalBoolean(req.query.isVip);
      if (isVip === null) {
        return res.status(400).json({ error: 'isVip must be true or false' });
      }
    }

    const wardName =
      typeof req.query.wardName === 'string' && req.query.wardName.trim()
        ? req.query.wardName.trim()
        : undefined;
    const rawWardNo = req.query.wardNo ?? req.query.ward;
    const wardNo =
      typeof rawWardNo === 'string' && rawWardNo.trim() ? rawWardNo.trim() : undefined;
    const search =
      typeof req.query.search === 'string' && req.query.search.trim()
        ? req.query.search.trim()
        : undefined;

    const result = await voterRepo.listExecutiveVotersScroll({
      partyCode: req.fieldExecutive.partyCode,
      wardName,
      wardNo,
      search,
      colorCode: statusFilters.colorCode,
      status: statusFilters.status,
      isVip,
      area: typeof req.query.area === 'string' && req.query.area.trim() ? req.query.area.trim() : undefined,
      page,
      offset,
      limit,
    });
    return res.json(result);
  });

  /**
   * @openapi
   * /api/field-executives/voters/{id}:
   *   get:
   *     summary: Get full voter details by ID for the authenticated field executive
   *     tags: [Field Executives]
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
   *         description: Voter details with ward and full family details (including family members)
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/ExecutiveVoterDetailResponse'
   *       400:
   *         description: Invalid voter ID
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden for another party
   *       404:
   *         description: Voter not found
   */
  router.get('/voters/:id', authenticateFieldExecutive, async (req, res) => {
    const voterId = parsePositiveInt(req.params.id);
    if (!voterId) {
      return res.status(400).json({ error: 'Valid numeric voter ID is required' });
    }

    const voter =
      typeof voterRepo.findVoterWithFamilyById === 'function'
        ? await voterRepo.findVoterWithFamilyById(voterId)
        : await voterRepo.findVoterById(voterId);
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
   * /api/field-executives/voters/{id}/status:
   *   patch:
   *     summary: Update voter color code and automatically apply to all family members
   *     description: Updates the voter's colorCode, status, and isVisited, and automatically propagates the same color code and status to every member in that voter's family.
   *     tags: [Field Executives]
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
   *         description: Updated voter with updated family members
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/ExecutiveVoterDetailResponse'
   *       400:
   *         description: Invalid voter ID or colorCode/status
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden for another party
   *       404:
   *         description: Voter not found
   */
  router.patch('/voters/:id/status', authenticateFieldExecutive, async (req, res) => {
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

    const updated = await voterRepo.updateColorStatus(voterId, {
      ...resolved,
      visitedByExecutiveId: req.fieldExecutive.id,
      applyToFamily: req.body?.applyToFamily !== false,
    });
    broadcastVoterUpdate({
      partyCode: existing.partyCode,
      action: 'status_updated',
      voter: updated,
    });
    return res.json(updated);
  });

  /**
   * @openapi
   * /api/field-executives/voters/{id}/vip:
   *   patch:
   *     summary: Mark or unmark a voter as VIP (Field Executive only)
   *     description: Sets isVip on a voter within the authenticated field executive's party. Defaults isVip to true when omitted.
   *     tags: [Field Executives]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     requestBody:
   *       required: false
   *       content:
   *         application/json:
   *           schema:
   *             $ref: '#/components/schemas/UpdateVoterVipRequest'
   *     responses:
   *       200:
   *         description: Updated voter with isVip flag and family details
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/ExecutiveVoterDetailResponse'
   *       400:
   *         description: Invalid voter ID or isVip value
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden for another party
   *       404:
   *         description: Voter not found
   */
  router.patch('/voters/:id/vip', authenticateFieldExecutive, async (req, res) => {
    const voterId = parsePositiveInt(req.params.id);
    if (!voterId) {
      return res.status(400).json({ error: 'Valid numeric voter ID is required' });
    }

    const rawVip = req.body?.isVip;
    if (rawVip !== undefined && typeof rawVip !== 'boolean') {
      return res.status(400).json({ error: 'isVip must be a boolean' });
    }
    const isVip = rawVip !== undefined ? rawVip : true;

    const existing = await voterRepo.findVoterById(voterId);
    if (!existing) {
      return res.status(404).json({ error: 'Voter not found' });
    }
    if (!ensureResourceMatchesActorParty(req, res, existing.partyCode)) {
      return undefined;
    }

    const updated = await voterRepo.updateVipStatus(voterId, isVip);
    broadcastVoterUpdate({
      partyCode: existing.partyCode,
      action: 'vip_updated',
      voter: updated,
    });
    return res.json(updated);
  });

  /**
   * @openapi
   * /api/field-executives/voters/{id}/condition:
   *   patch:
   *     summary: Mark a family member (voter) as shifted, dead, or active/clear (Field Executive only)
   *     description: Updates voterCondition for an individual voter ('shifted', 'dead', or null/'active'/'none' to clear) without affecting other family members.
   *     tags: [Field Executives]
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
   *             type: object
   *             properties:
   *               condition:
   *                 type: string
   *                 nullable: true
   *                 enum: [shifted, dead, active, none]
   *                 example: shifted
   *     responses:
   *       200:
   *         description: Updated voter with voterCondition and family details
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/ExecutiveVoterDetailResponse'
   *       400:
   *         description: Invalid voter ID or condition value
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden for another party
   *       404:
   *         description: Voter not found
   */
  router.patch('/voters/:id/condition', authenticateFieldExecutive, async (req, res) => {
    const voterId = parsePositiveInt(req.params.id);
    if (!voterId) {
      return res.status(400).json({ error: 'Valid numeric voter ID is required' });
    }

    const rawCondition = req.body?.condition ?? req.body?.voterCondition;
    let normalizedCondition;
    if (rawCondition === null || rawCondition === '') {
      normalizedCondition = null;
    } else if (typeof rawCondition === 'string') {
      const cleaned = rawCondition.trim().toLowerCase();
      if (cleaned === 'shifted' || cleaned === 'dead') {
        normalizedCondition = cleaned;
      } else if (cleaned === 'active' || cleaned === 'none') {
        normalizedCondition = null;
      } else {
        return res.status(400).json({
          error: "condition must be 'shifted', 'dead', or null/'active'/'none' to clear",
        });
      }
    } else {
      return res.status(400).json({
        error: "condition must be 'shifted', 'dead', or null/'active'/'none' to clear",
      });
    }

    const existing = await voterRepo.findVoterById(voterId);
    if (!existing) {
      return res.status(404).json({ error: 'Voter not found' });
    }
    if (!ensureResourceMatchesActorParty(req, res, existing.partyCode)) {
      return undefined;
    }

    const updated = await voterRepo.updateVoterCondition(voterId, normalizedCondition);
    broadcastVoterUpdate({
      partyCode: existing.partyCode,
      action: 'condition_updated',
      voter: updated,
    });
    return res.json(updated);
  });

  /**
   * @openapi
   * /api/field-executives/voters/{id}/mismatch:
   *   post:
   *     summary: Add a data mismatch record for a voter (Field Executive only)
   *     tags: [Field Executives]
   *     security:
   *       - BearerAuth: []
   */
  router.post('/voters/:id/mismatch', authenticateFieldExecutive, async (req, res) => {
    const voterId = parsePositiveInt(req.params.id);
    if (!voterId) {
      return res.status(400).json({ error: 'Valid numeric voter ID is required' });
    }

    const existing = await voterRepo.findVoterById(voterId);
    if (!existing) {
      return res.status(404).json({ error: 'Voter not found' });
    }
    if (!ensureResourceMatchesActorParty(req, res, existing.partyCode)) {
      return undefined;
    }

    const body = req.body ?? {};
    const strOrNull = (val) => (typeof val === 'string' && val.trim() ? val.trim() : null);

    const record = await voterRepo.createMismatchRecord({
      partyId: existing.partyId ?? req.fieldExecutive.partyId ?? null,
      voterId,
      executiveId: req.fieldExecutive.id,
      mobileNo: strOrNull(body.mobileNo ?? body.mobile_no),
      whatsappNo: strOrNull(body.whatsappNo ?? body.whatsapp_no),
      position: strOrNull(body.position),
      newAddress: strOrNull(body.newAddress ?? body.new_address),
      society: strOrNull(body.society ?? body.socity),
      flatNo: strOrNull(body.flatNo ?? body.flat_no),
      email: strOrNull(body.email),
      dob: strOrNull(body.dob ?? body.DOB),
      moreInfo1: strOrNull(body.moreInfo1 ?? body['moreInfo-1'] ?? body.more_info_1),
      moreInfo2: strOrNull(body.moreInfo2 ?? body['moreInfo-2'] ?? body.more_info_2),
      moreInfo3: strOrNull(body.moreInfo3 ?? body['moreInfo-3'] ?? body.more_info_3),
    });

    return res.status(201).json(record);
  });

  router.get('/voters/:id/mismatch', authenticateFieldExecutive, async (req, res) => {
    const voterId = parsePositiveInt(req.params.id);
    if (!voterId) {
      return res.status(400).json({ error: 'Valid numeric voter ID is required' });
    }

    const existing = await voterRepo.findVoterById(voterId);
    if (!existing) {
      return res.status(404).json({ error: 'Voter not found' });
    }
    if (!ensureResourceMatchesActorParty(req, res, existing.partyCode)) {
      return undefined;
    }

    const records = await voterRepo.listMismatchRecordsByVoterId(voterId);
    return res.json({ data: records });
  });

  function parseExecutiveWardFilter(req) {
    const wardName =
      typeof req.query.wardName === 'string' && req.query.wardName.trim()
        ? req.query.wardName.trim()
        : undefined;
    const rawWardNo = req.query.wardNo ?? req.query.ward;
    const wardNo =
      typeof rawWardNo === 'string' && rawWardNo.trim() ? rawWardNo.trim() : undefined;
    return {
      partyCode: req.fieldExecutive.partyCode,
      wardName,
      wardNo,
    };
  }

  /**
   * @openapi
   * /api/field-executives/reports/stats:
   *   get:
   *     summary: Get ward-wise voter survey stats for field executive reports
   *     description: Returns totalVoters, visitedVoters, pendingVoters, and a byWard breakdown for the authenticated field executive's party, optionally filtered by wardName or wardNo.
   *     tags: [Field Executives]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: query
   *         name: wardName
   *         schema:
   *           type: string
   *         description: Optional ward name filter (English or Marathi)
   *       - in: query
   *         name: wardNo
   *         schema:
   *           type: string
   *         description: Optional ward number filter
   *     responses:
   *       200:
   *         description: Ward-wise executive report statistics
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/ExecutiveReportStatsResponse'
   *       401:
   *         description: Unauthorized
   */
  router.get('/areas', authenticateFieldExecutive, async (req, res) => {
    const areas = await voterRepo.listExecutiveAreas(parseExecutiveWardFilter(req));
    return res.json({ areas });
  });

  router.get('/reports/stats', authenticateFieldExecutive, async (req, res) => {
    const stats = await voterRepo.getExecutiveWardStats(parseExecutiveWardFilter(req));
    return res.json(stats);
  });

  /**
   * @openapi
   * /api/field-executives/reports/visits-trend:
   *   get:
   *     summary: Get area-wise visit trend in AreaProgress format
   *     description: Returns AreaProgress[] ({ name, percentage, visitedCount, totalCount }) grouped by area/locality for the field executive's party, optionally filtered by wardName or wardNo.
   *     tags: [Field Executives]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: query
   *         name: wardName
   *         schema:
   *           type: string
   *       - in: query
   *         name: wardNo
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Area progress list
   *         content:
   *           application/json:
   *             schema:
   *               type: array
   *               items:
   *                 $ref: '#/components/schemas/AreaProgressItem'
   *       401:
   *         description: Unauthorized
   */
  router.get('/reports/visits-trend', authenticateFieldExecutive, async (req, res) => {
    const areaProgress = await voterRepo.getExecutiveAreaProgress(parseExecutiveWardFilter(req));
    return res.json(areaProgress);
  });

  /**
   * @openapi
   * /api/field-executives/reports/ward-progress:
   *   get:
   *     summary: Get ward-wise survey progress in percentage
   *     description: Returns each ward's totalVoters, visitedVoters, pendingVoters, and completion percentage for the authenticated field executive's party.
   *     tags: [Field Executives]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: query
   *         name: wardName
   *         schema:
   *           type: string
   *       - in: query
   *         name: wardNo
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Ward-wise progress array with percentage
   *         content:
   *           application/json:
   *             schema:
   *               type: array
   *               items:
   *                 $ref: '#/components/schemas/ExecutiveWardProgressItem'
   *       401:
   *         description: Unauthorized
   */
  router.get('/reports/ward-progress', authenticateFieldExecutive, async (req, res) => {
    const progress = await voterRepo.getExecutiveWardProgress(parseExecutiveWardFilter(req));
    return res.json(progress);
  });

  /**
   * @openapi
   * /api/field-executives/reports/voter-counts:
   *   get:
   *     summary: Get executive voter counts and ward-wise green/yellow/red chart data
   *     description: Returns totalVotersCount, visitedVotersCount, supportsPercent, wardStatusCounts, and chartSegments for the authenticated field executive's party.
   *     tags: [Field Executives]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: query
   *         name: wardName
   *         schema:
   *           type: string
   *       - in: query
   *         name: wardNo
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Executive voter counts and ward status chart breakdown
   *       401:
   *         description: Unauthorized
   */
  router.get('/reports/voter-counts', authenticateFieldExecutive, async (req, res) => {
    const counts = await voterRepo.getExecutiveVoterCounts(parseExecutiveWardFilter(req));
    return res.json(counts);
  });

  return router;
}

export default createFieldExecutiveRouter();
