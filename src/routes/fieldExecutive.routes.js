import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { adminRepository } from '../repositories/admin.repository.js';
import { eventRepository } from '../repositories/event.repository.js';
import {
  fieldExecutiveRepository,
  toPublicFieldExecutive,
} from '../repositories/fieldExecutive.repository.js';
import { normalizePartyCode, voterRepository } from '../repositories/voter.repository.js';
import { createAuthenticateAdmin, createAuthenticateFieldExecutive } from '../middleware/auth.js';
import { createAuthRateLimiter } from '../middleware/rateLimiter.js';
import { broadcastVoterUpdate } from '../utils/realtimeEvents.js';
import { getCachedValue, setCachedValue } from '../utils/statsCache.js';
import {
  DEFAULT_STAFF_ROLE,
  STAFF_ROLES,
  STAFF_ROLE_DEFINITIONS,
  resolveStaffRole,
} from '../constants/staffRoles.js';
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
      role: exec.role ?? DEFAULT_STAFF_ROLE,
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
  rateLimitConfig,
  eventRepo = eventRepository
) {
  const router = Router();
  const authenticateAdmin = createAuthenticateAdmin(adminRepo);
  const authenticateFieldExecutive = createAuthenticateFieldExecutive(fieldExecRepo);
  const authLimiter = createAuthRateLimiter(rateLimitConfig?.authMax, rateLimitConfig?.windowMs);

  /**
   * @openapi
   * /api/staff/roles:
   *   get:
   *     summary: List available staff roles
   *     tags: [Staff, Field Executives]
   *     responses:
   *       200:
   *         description: Supported staff roles
   * /api/field-executives/roles:
   *   get:
   *     summary: List available staff roles
   *     tags: [Field Executives, Staff]
   *     responses:
   *       200:
   *         description: Supported staff roles
   */
  router.get('/roles', (_req, res) => {
    return res.json({ roles: STAFF_ROLE_DEFINITIONS });
  });

  /**
   * @openapi
   * /api/staff/signup:
   *   post:
   *     summary: Register a staff member (Admin only)
   *     description: Registers a staff account with name, phone, email, password, partyCode, and optional role (defaults to field_executive). Restricted to authenticated admins for their scoped party.
   *     tags: [Staff, Field Executives]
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
   *         description: Staff member registered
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
   * /api/field-executives/signup:
   *   post:
   *     summary: Register a field executive / staff member (Admin only)
   *     description: Registers a staff member with name, phone, email, password, partyCode, and optional role (field_executive, event_executive, pr_office_executive). Restricted to authenticated admins for their scoped party.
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
   *                 role:
   *                   type: string
   *                 fieldExecutive:
   *                   $ref: '#/components/schemas/FieldExecutive'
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
    const rawRole = body.role ?? body.staffRole;
    let role = DEFAULT_STAFF_ROLE;
    if (rawRole !== undefined && rawRole !== null && String(rawRole).trim() !== '') {
      const resolvedRole = resolveStaffRole(rawRole);
      if (!resolvedRole) {
        return res.status(400).json({
          error: `Invalid role. Allowed: ${STAFF_ROLES.join(', ')}`,
        });
      }
      role = resolvedRole;
    }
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
      role,
    });

    return res.status(201).json({
      message: 'Field executive registered successfully',
      role: fieldExecutive.role,
      fieldExecutive,
    });
  });

  /**
   * @openapi
   * /api/staff/signin:
   *   post:
   *     summary: Staff signin
   *     description: Authenticates a staff member using phone number or email ID with password.
   *     tags: [Staff, Field Executives]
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
      role: publicExec.role,
      fieldExecutive: publicExec,
    });
  });

  /**
   * @openapi
   * /api/staff/me:
   *   get:
   *     summary: Get current authenticated staff member
   *     tags: [Staff, Field Executives]
   *     security:
   *       - BearerAuth: []
   *     responses:
   *       200:
   *         description: Current staff profile
   *       401:
   *         description: Unauthorized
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
    const cacheKey = `${req.fieldExecutive.partyCode}:myParty`;
    const cached = getCachedValue(cacheKey);
    if (cached !== undefined) return res.json(cached);

    const [party, stats] = await Promise.all([
      voterRepo.findPartyByCode(req.fieldExecutive.partyCode),
      typeof voterRepo.getPartyStats === 'function'
        ? voterRepo.getPartyStats(req.fieldExecutive.partyCode)
        : Promise.resolve({ totalVoters: 0, visitedVoters: 0, supportiveVoters: 0 }),
    ]);
    if (!party) {
      return res.status(404).json({ error: 'Assigned party not found' });
    }
    return res.json(
      setCachedValue(cacheKey, {
        ...party,
        stats,
      })
    );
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

    const rawAssemblyId = req.query.assemblyId;
    let assemblyId;
    if (rawAssemblyId !== undefined && rawAssemblyId !== '') {
      assemblyId = parsePositiveInt(rawAssemblyId);
      if (!assemblyId) {
        return res.status(400).json({ error: 'assemblyId must be a positive integer' });
      }
    }
    const assembly =
      typeof (req.query.assemblyNo ?? req.query.assembly) === 'string' &&
      (req.query.assemblyNo ?? req.query.assembly).trim()
        ? (req.query.assemblyNo ?? req.query.assembly).trim()
        : undefined;

    const result = await voterRepo.listExecutiveVotersScroll({
      partyCode: req.fieldExecutive.partyCode,
      assemblyId,
      assembly,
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
    return res.json({
      ...result,
      data: (result.data ?? []).map((v) => ({
        id: v.id,
        fullName: v.fullName,
        ...(v.fullNameMr !== undefined ? { fullNameMr: v.fullNameMr } : {}),
        relativeName: v.relativeName,
        ...(v.relativeNameMr !== undefined ? { relativeNameMr: v.relativeNameMr } : {}),
        ...(v.wardNameMr !== undefined ? { wardNameMr: v.wardNameMr } : {}),
        age: v.age,
        gender: v.gender,
        epicNumber: v.epicNumber,
        voterId: v.epicNumber,
      })),
    });
  });

  async function handleEventVisitUpdate(req, res, { requireEventId = false } = {}) {
    if (req.fieldExecutive?.role !== 'event_executive') {
      return res.status(403).json({
        error: 'Access denied: only event_executive can update event visit count',
      });
    }

    const rawVoterId = req.params.id ?? req.body?.voterId ?? req.body?.voter_id;
    const voterId = parsePositiveInt(rawVoterId);
    if (!voterId) {
      return res.status(400).json({ error: 'Valid numeric voterId is required' });
    }

    const rawEventId = req.body?.eventId ?? req.body?.event_id;
    let eventId = null;
    if (rawEventId !== undefined && rawEventId !== null && String(rawEventId).trim() !== '') {
      eventId = parsePositiveInt(rawEventId);
      if (!eventId) {
        return res.status(400).json({ error: 'Valid numeric eventId is required' });
      }
    } else if (requireEventId) {
      return res.status(400).json({ error: 'voterId and eventId are required' });
    }

    const existing = await voterRepo.findVoterById(voterId);
    if (!existing) {
      return res.status(404).json({ error: 'Voter not found' });
    }
    if (!ensureResourceMatchesActorParty(req, res, existing.partyCode)) {
      return undefined;
    }

    if (eventId !== null) {
      const existingEvent = await eventRepo.findById(eventId);
      if (!existingEvent) {
        return res.status(404).json({ error: 'Event not found' });
      }
      if (!ensureResourceMatchesActorParty(req, res, existingEvent.partyCode)) {
        return undefined;
      }
    }

    const updated = await voterRepo.incrementEventVisitCount(voterId, eventId);
    broadcastVoterUpdate({
      partyCode: existing.partyCode,
      action: 'event_visit_updated',
      voter: updated,
    });
    return res.json(updated);
  }

  /**
   * @openapi
   * /api/staff/voters/event-visit:
   *   post:
   *     summary: Record a voter's event visit with voterId and eventId (Event Executive only)
   *     description: Saves eventId in the voter's visited_event_ids array and increments event_visit_count (deduplicated per event).
   *     tags: [Staff, Field Executives]
   *     security:
   *       - BearerAuth: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [voterId, eventId]
   *             properties:
   *               voterId:
   *                 type: integer
   *                 example: 1
   *               eventId:
   *                 type: integer
   *                 example: 1
   *     responses:
   *       200:
   *         description: Updated voter with event_visit_count and visited_event_ids
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/ExecutiveVoterDetailResponse'
   *       400:
   *         description: Invalid voterId or eventId
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden (not event_executive or cross-party resource)
   *       404:
   *         description: Voter or event not found
   *   patch:
   *     summary: Record a voter's event visit with voterId and eventId (Event Executive only)
   *     tags: [Staff, Field Executives]
   *     security:
   *       - BearerAuth: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [voterId, eventId]
   *             properties:
   *               voterId:
   *                 type: integer
   *               eventId:
   *                 type: integer
   *     responses:
   *       200:
   *         description: Updated voter with event_visit_count and visited_event_ids
   * /api/field-executives/voters/event-visit:
   *   post:
   *     summary: Record a voter's event visit with voterId and eventId (Event Executive only)
   *     tags: [Field Executives, Staff]
   *     security:
   *       - BearerAuth: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [voterId, eventId]
   *             properties:
   *               voterId:
   *                 type: integer
   *               eventId:
   *                 type: integer
   *     responses:
   *       200:
   *         description: Updated voter with event_visit_count and visited_event_ids
   */
  router.post('/voters/event-visit', authenticateFieldExecutive, (req, res) =>
    handleEventVisitUpdate(req, res, { requireEventId: true })
  );
  router.patch('/voters/event-visit', authenticateFieldExecutive, (req, res) =>
    handleEventVisitUpdate(req, res, { requireEventId: true })
  );

  async function handlePrOfficeVisitUpdate(req, res, { requireReason = false } = {}) {
    if (req.fieldExecutive?.role !== 'pr_office_executive') {
      return res.status(403).json({
        error: 'Access denied: only pr_office_executive can update PR office visit count',
      });
    }

    const rawVoterId = req.params.id ?? req.body?.voterId ?? req.body?.voter_id;
    const voterId = parsePositiveInt(rawVoterId);
    if (!voterId) {
      return res.status(400).json({ error: 'Valid numeric voterId is required' });
    }

    const rawReason = req.body?.search ?? req.body?.reason ?? req.body?.visitReason;
    let reason = null;
    if (rawReason !== undefined && rawReason !== null) {
      if (typeof rawReason !== 'string' || !rawReason.trim()) {
        return res.status(400).json({ error: 'search/reason must be a non-empty string' });
      }
      reason = rawReason.trim();
    } else if (requireReason) {
      return res.status(400).json({ error: 'voterId and search (visit reason) are required' });
    }

    const existing = await voterRepo.findVoterById(voterId);
    if (!existing) {
      return res.status(404).json({ error: 'Voter not found' });
    }
    if (!ensureResourceMatchesActorParty(req, res, existing.partyCode)) {
      return undefined;
    }

    const updated = await voterRepo.incrementPrOfficeVisitCount(voterId, reason, {
      executiveId: req.fieldExecutive.id,
      partyId: existing.partyId ?? req.fieldExecutive.partyId ?? null,
    });
    broadcastVoterUpdate({
      partyCode: existing.partyCode,
      action: 'pr_office_visit_updated',
      voter: updated,
    });
    return res.json(updated);
  }

  /**
   * @openapi
   * /api/staff/voters/pr-office-visit:
   *   post:
   *     summary: Record a voter's PR office visit with voterId and reason/search (PR Office Executive only)
   *     description: Appends the visit reason (from search/reason) to the voter's pr_visit_reasons array and increments total_pr_visit_count by 1.
   *     tags: [Staff, Field Executives]
   *     security:
   *       - BearerAuth: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [voterId, search]
   *             properties:
   *               voterId:
   *                 type: integer
   *                 example: 1
   *               search:
   *                 type: string
   *                 description: Visit reason text
   *                 example: Ration card correction
   *               reason:
   *                 type: string
   *                 description: Alias for search (visit reason text)
   *     responses:
   *       200:
   *         description: Updated voter with total_pr_visit_count and pr_visit_reasons
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/ExecutiveVoterDetailResponse'
   *       400:
   *         description: Invalid voterId or missing search/reason
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden (not pr_office_executive or cross-party voter)
   *       404:
   *         description: Voter not found
   *   patch:
   *     summary: Record a voter's PR office visit with voterId and reason/search (PR Office Executive only)
   *     tags: [Staff, Field Executives]
   *     security:
   *       - BearerAuth: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [voterId, search]
   *             properties:
   *               voterId:
   *                 type: integer
   *               search:
   *                 type: string
   *               reason:
   *                 type: string
   *     responses:
   *       200:
   *         description: Updated voter with total_pr_visit_count and pr_visit_reasons
   * /api/field-executives/voters/pr-office-visit:
   *   post:
   *     summary: Record a voter's PR office visit with voterId and reason/search (PR Office Executive only)
   *     tags: [Field Executives, Staff]
   *     security:
   *       - BearerAuth: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [voterId, search]
   *             properties:
   *               voterId:
   *                 type: integer
   *               search:
   *                 type: string
   *               reason:
   *                 type: string
   *     responses:
   *       200:
   *         description: Updated voter with total_pr_visit_count and pr_visit_reasons
   */
  router.post('/voters/pr-office-visit', authenticateFieldExecutive, (req, res) =>
    handlePrOfficeVisitUpdate(req, res, { requireReason: true })
  );
  router.patch('/voters/pr-office-visit', authenticateFieldExecutive, (req, res) =>
    handlePrOfficeVisitUpdate(req, res, { requireReason: true })
  );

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
  /**
   * @openapi
   * /api/field-executives/voters/advance-search:
   *   get:
   *     summary: Advance voter search by name, middleName, surname, voterId, address, age, or ward with fuzzy spelling matching
   *     tags: [Field Executives]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: query
   *         name: name
   *         schema:
   *           type: string
   *         description: First/full name (supports fuzzy spelling e.g. sumit <-> sumeet)
   *       - in: query
   *         name: middleName
   *         schema:
   *           type: string
   *       - in: query
   *         name: surname
   *         schema:
   *           type: string
   *       - in: query
   *         name: voterId
   *         schema:
   *           type: string
   *       - in: query
   *         name: address
   *         schema:
   *           type: string
   *       - in: query
   *         name: age
   *         schema:
   *           type: integer
   *       - in: query
   *         name: wardNo
   *         schema:
   *           type: string
   *       - in: query
   *         name: wardName
   *         schema:
   *           type: string
   *       - in: query
   *         name: page
   *         schema:
   *           type: integer
   *           default: 1
   *       - in: query
   *         name: limit
   *         schema:
   *           type: integer
   *           default: 20
   *     responses:
   *       200:
   *         description: Matching voters with pagination
   *       400:
   *         description: Invalid query parameter
   *       401:
   *         description: Unauthorized
   */
  router.get('/voters/advance-search', authenticateFieldExecutive, async (req, res) => {
    let age;
    if (req.query.age !== undefined && req.query.age !== '') {
      age = parsePositiveInt(req.query.age);
      if (!age) {
        return res.status(400).json({ error: 'age must be a positive integer' });
      }
    }

    const page = req.query.page !== undefined ? parsePositiveInt(req.query.page) : 1;
    if (!page) return res.status(400).json({ error: 'page must be a positive integer' });

    const limit = req.query.limit !== undefined ? parsePositiveInt(req.query.limit) : 20;
    if (!limit || limit > 100) {
      return res.status(400).json({ error: 'limit must be an integer between 1 and 100' });
    }

    const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

    const result = await voterRepo.advanceSearchVoters({
      partyCode: req.fieldExecutive.partyCode,
      name: str(req.query.name),
      middleName: str(req.query.middleName),
      surname: str(req.query.surname),
      voterId: str(req.query.voterId ?? req.query.epicNumber),
      address: str(req.query.address),
      age,
      wardNo: str(req.query.wardNo ?? req.query.ward),
      wardName: str(req.query.wardName),
      page,
      limit,
    });
    return res.json({
      ...result,
      data: (result.data ?? []).map((v) => ({
        id: v.id,
        fullName: v.fullName,
        ...(v.fullNameMr !== undefined ? { fullNameMr: v.fullNameMr } : {}),
        relativeName: v.relativeName,
        ...(v.relativeNameMr !== undefined ? { relativeNameMr: v.relativeNameMr } : {}),
        ...(v.wardNameMr !== undefined ? { wardNameMr: v.wardNameMr } : {}),
        age: v.age,
        gender: v.gender,
        epicNumber: v.epicNumber,
        voterId: v.epicNumber,
      })),
    });
  });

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
    if (req.fieldExecutive?.role !== 'field_executive') {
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
   * /api/staff/voters/{id}/pr-office-visit:
   *   patch:
   *     summary: Increment voter PR office visit count by 1 (PR Office Executive only)
   *     description: Increments total_pr_visit_count by 1 for a voter within the authenticated pr_office_executive's party.
   *     tags: [Staff, Field Executives]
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
   *         description: Updated voter with incremented total_pr_visit_count and family details
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/ExecutiveVoterDetailResponse'
   *       400:
   *         description: Invalid voter ID
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden (not pr_office_executive or voter belongs to another party)
   *       404:
   *         description: Voter not found
   *   post:
   *     summary: Increment voter PR office visit count by 1 (PR Office Executive only)
   *     tags: [Staff, Field Executives]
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
   *         description: Updated voter with incremented total_pr_visit_count
   * /api/field-executives/voters/{id}/pr-office-visit:
   *   patch:
   *     summary: Increment voter PR office visit count by 1 (PR Office Executive only)
   *     tags: [Field Executives, Staff]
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
   *         description: Updated voter with incremented total_pr_visit_count and family details
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/ExecutiveVoterDetailResponse'
   *       400:
   *         description: Invalid voter ID
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden (not pr_office_executive or voter belongs to another party)
   *       404:
   *         description: Voter not found
   */
  router.patch('/voters/:id/pr-office-visit', authenticateFieldExecutive, (req, res) =>
    handlePrOfficeVisitUpdate(req, res, { requireReason: false })
  );
  router.post('/voters/:id/pr-office-visit', authenticateFieldExecutive, (req, res) =>
    handlePrOfficeVisitUpdate(req, res, { requireReason: false })
  );

  /**
   * @openapi
   * /api/staff/voters/{id}/event-visit:
   *   patch:
   *     summary: Increment voter event visit count and optionally save eventId (Event Executive only)
   *     description: Saves eventId (when provided) into the voter's visited_event_ids array and increments event_visit_count for a voter within the authenticated event_executive's party.
   *     tags: [Staff, Field Executives]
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
   *             type: object
   *             properties:
   *               eventId:
   *                 type: integer
   *                 example: 1
   *     responses:
   *       200:
   *         description: Updated voter with incremented event_visit_count, visited_event_ids, and family details
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/ExecutiveVoterDetailResponse'
   *       400:
   *         description: Invalid voter ID or eventId
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden (not event_executive or resource belongs to another party)
   *       404:
   *         description: Voter or event not found
   *   post:
   *     summary: Increment voter event visit count and optionally save eventId (Event Executive only)
   *     tags: [Staff, Field Executives]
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
   *             type: object
   *             properties:
   *               eventId:
   *                 type: integer
   *     responses:
   *       200:
   *         description: Updated voter with incremented event_visit_count and visited_event_ids
   * /api/field-executives/voters/{id}/event-visit:
   *   patch:
   *     summary: Increment voter event visit count and optionally save eventId (Event Executive only)
   *     tags: [Field Executives, Staff]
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
   *             type: object
   *             properties:
   *               eventId:
   *                 type: integer
   *     responses:
   *       200:
   *         description: Updated voter with incremented event_visit_count, visited_event_ids, and family details
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/ExecutiveVoterDetailResponse'
   *       400:
   *         description: Invalid voter ID or eventId
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden (not event_executive or resource belongs to another party)
   *       404:
   *         description: Voter or event not found
   */
  router.patch('/voters/:id/event-visit', authenticateFieldExecutive, (req, res) =>
    handleEventVisitUpdate(req, res, { requireEventId: false })
  );
  router.post('/voters/:id/event-visit', authenticateFieldExecutive, (req, res) =>
    handleEventVisitUpdate(req, res, { requireEventId: false })
  );

  /**
   * @openapi
   * /api/staff/voters/{id}/events:
   *   get:
   *     summary: Get list of events visited by a voter (Event Executive only)
   *     description: Returns all events visited by the given voter ID within the authenticated event_executive's party.
   *     tags: [Staff, Field Executives]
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
   *         description: Voter summary and list of visited events
   *       400:
   *         description: Invalid voter ID
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden (not event_executive or cross-party voter)
   *       404:
   *         description: Voter not found
   * /api/field-executives/voters/{id}/events:
   *   get:
   *     summary: Get list of events visited by a voter (Event Executive only)
   *     tags: [Field Executives, Staff]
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
   *         description: Voter summary and list of visited events
   * /api/staff/voters/{id}/event-visits:
   *   get:
   *     summary: Alias for getting events visited by a voter (Event Executive only)
   *     tags: [Staff, Field Executives]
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
   *         description: Voter summary and list of visited events
   */
  async function handleGetVoterVisitedEvents(req, res) {
    if (req.fieldExecutive?.role !== 'event_executive') {
      return res.status(403).json({
        error: 'Access denied: only event_executive can view voter event visits',
      });
    }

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

    const events = await eventRepo.listVisitedEventsByVoterId(
      voterId,
      existing.visited_event_ids ?? []
    );

    return res.json({
      voterId: existing.id,
      epicNumber: existing.epicNumber,
      fullName: existing.fullName,
      event_visit_count: existing.event_visit_count ?? events.length,
      visited_event_ids: existing.visited_event_ids ?? events.map((e) => e.id),
      events,
      data: events,
    });
  }

  router.get('/voters/:id/events', authenticateFieldExecutive, handleGetVoterVisitedEvents);
  router.get('/voters/:id/event-visits', authenticateFieldExecutive, handleGetVoterVisitedEvents);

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

  /**
   * @openapi
   * /api/field-executives/assemblies:
   *   get:
   *     summary: Get assembly list with ward and voter counts for the field executive's party
   *     tags: [Field Executives]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: query
   *         name: search
   *         schema:
   *           type: string
   *         description: Optional search by assembly code, assembly number, or assembly name
   *     responses:
   *       200:
   *         description: List of assemblies with wardCount and voterCount
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 data:
   *                   type: array
   *                   items:
   *                     type: object
   *                     properties:
   *                       id:
   *                         type: integer
   *                       partyId:
   *                         type: integer
   *                       partyCode:
   *                         type: string
   *                       assemblyCode:
   *                         type: string
   *                       assemblyNo:
   *                         type: string
   *                         nullable: true
   *                       name:
   *                         type: string
   *                       city:
   *                         type: string
   *                         nullable: true
   *                       state:
   *                         type: string
   *                         nullable: true
   *                       wardCount:
   *                         type: integer
   *                       voterCount:
   *                         type: integer
   *       401:
   *         description: Unauthorized
   */
  router.get('/assemblies', authenticateFieldExecutive, async (req, res) => {
    const assemblies = await voterRepo.listAssembliesWithVoterCount({
      partyCode: req.fieldExecutive.partyCode,
      search: typeof req.query.search === 'string' && req.query.search.trim() ? req.query.search.trim() : undefined,
    });
    return res.json({ data: assemblies });
  });

  /**
   * @openapi
   * /api/field-executives/assemblies/{id}/wards:
   *   get:
   *     summary: Get ward list by assembly ID with voter counts
   *     tags: [Field Executives]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *       - in: query
   *         name: search
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Assembly info and list of wards with voterCount
   *       400:
   *         description: Invalid assembly ID
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden for another party
   *       404:
   *         description: Assembly not found
   */
  router.get('/assemblies/:id/wards', authenticateFieldExecutive, async (req, res) => {
    const assemblyId = parsePositiveInt(req.params.id);
    if (!assemblyId) {
      return res.status(400).json({ error: 'Valid numeric assembly ID is required' });
    }

    const result = await voterRepo.listWardsByAssemblyId(assemblyId, {
      search: typeof req.query.search === 'string' && req.query.search.trim() ? req.query.search.trim() : undefined,
    });
    if (!result) {
      return res.status(404).json({ error: 'Assembly not found' });
    }
    if (!ensureResourceMatchesActorParty(req, res, result.assembly.partyCode)) {
      return undefined;
    }

    return res.json(result);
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

  function parseOptionalDateFilter(rawValue, fieldName, res) {
    if (rawValue === undefined || rawValue === null) return undefined;
    if (typeof rawValue !== 'string') {
      res.status(400).json({ error: `${fieldName} must be in YYYY-MM-DD format` });
      return null;
    }
    const trimmed = rawValue.trim();
    if (!trimmed) return undefined;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      res.status(400).json({ error: `${fieldName} must be in YYYY-MM-DD format` });
      return null;
    }
    const parsed = new Date(`${trimmed}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== trimmed) {
      res.status(400).json({ error: `${fieldName} is not a valid calendar date` });
      return null;
    }
    return trimmed;
  }

  /**
   * @openapi
   * /api/staff/reports/daily-visits-trend:
   *   get:
   *     summary: Get day-wise visit trend counts (Sunday through Saturday) for PR Office Executive and Event Executive
   *     description: Returns visit counts grouped by day of week (Sunday..Saturday) for the authenticated pr_office_executive or event_executive's party, optionally filtered by startDate, endDate, and mine=true.
   *     tags: [Staff, Field Executives]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: query
   *         name: startDate
   *         schema:
   *           type: string
   *           format: date
   *       - in: query
   *         name: endDate
   *         schema:
   *           type: string
   *           format: date
   *       - in: query
   *         name: mine
   *         schema:
   *           type: boolean
   *         description: Optional (PR Office Executive) filter to only visits recorded by the signed-in executive
   *     responses:
   *       200:
   *         description: Weekday-wise visit trend counts (Sunday through Saturday)
   *       400:
   *         description: Invalid date parameter
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden (only pr_office_executive or event_executive)
   * /api/field-executives/reports/daily-visits-trend:
   *   get:
   *     summary: Get day-wise visit trend counts (Sunday through Saturday) for PR Office Executive and Event Executive
   *     tags: [Field Executives, Staff]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: query
   *         name: startDate
   *         schema:
   *           type: string
   *           format: date
   *       - in: query
   *         name: endDate
   *         schema:
   *           type: string
   *           format: date
   *       - in: query
   *         name: mine
   *         schema:
   *           type: boolean
   *     responses:
   *       200:
   *         description: Weekday-wise visit trend counts (Sunday through Saturday)
   */
  async function handleDailyVisitsTrend(req, res) {
    const role = req.fieldExecutive?.role;
    if (role !== 'pr_office_executive' && role !== 'event_executive') {
      return res.status(403).json({
        error: 'Access denied: only pr_office_executive or event_executive can view daily visit trends',
      });
    }

    const startDate = parseOptionalDateFilter(req.query.startDate ?? req.query.fromDate, 'startDate', res);
    if (startDate === null) return undefined;

    const endDate = parseOptionalDateFilter(req.query.endDate ?? req.query.toDate, 'endDate', res);
    if (endDate === null) return undefined;

    if (startDate && endDate && startDate > endDate) {
      return res.status(400).json({ error: 'startDate must be on or before endDate' });
    }

    let mine;
    if (req.query.mine !== undefined && String(req.query.mine).trim() !== '') {
      mine = parseOptionalBoolean(req.query.mine);
      if (mine === null) {
        return res.status(400).json({ error: 'mine must be true or false' });
      }
    }

    const report = await voterRepo.getDailyVisitTrend({
      role,
      partyCode: req.fieldExecutive.partyCode,
      startDate,
      endDate,
      executiveId: mine ? req.fieldExecutive.id : undefined,
    });
    return res.json(report);
  }

  router.get('/reports/daily-visits-trend', authenticateFieldExecutive, handleDailyVisitsTrend);
  router.get('/reports/visit-days-trend', authenticateFieldExecutive, handleDailyVisitsTrend);

  function parseScrollPaginationParams(req, res) {
    let page;
    if (req.query.page !== undefined && String(req.query.page).trim() !== '') {
      const parsedPage = parsePositiveInt(req.query.page);
      if (!parsedPage) {
        res.status(400).json({ error: 'page must be a positive integer' });
        return null;
      }
      page = parsedPage;
    }

    let offset;
    if (req.query.offset !== undefined && String(req.query.offset).trim() !== '') {
      const rawOffset = String(req.query.offset).trim();
      const parsedOffset = Number.parseInt(rawOffset, 10);
      if (!Number.isInteger(parsedOffset) || parsedOffset < 0 || String(parsedOffset) !== rawOffset) {
        res.status(400).json({ error: 'offset must be a non-negative integer' });
        return null;
      }
      offset = parsedOffset;
    }

    let limit;
    if (req.query.limit !== undefined && String(req.query.limit).trim() !== '') {
      const parsedLimit = parsePositiveInt(req.query.limit);
      if (!parsedLimit || parsedLimit > 100) {
        res.status(400).json({ error: 'limit must be an integer between 1 and 100' });
        return null;
      }
      limit = parsedLimit;
    }

    return { page, offset, limit };
  }

  function parseDateAndSearchQueryFilters(req, res) {
    const exactDate = parseOptionalDateFilter(req.query.date, 'date', res);
    if (exactDate === null) return null;

    let startDate = parseOptionalDateFilter(req.query.startDate ?? req.query.fromDate, 'startDate', res);
    if (startDate === null) return null;

    let endDate = parseOptionalDateFilter(req.query.endDate ?? req.query.toDate, 'endDate', res);
    if (endDate === null) return null;

    if (exactDate) {
      startDate = exactDate;
      endDate = exactDate;
    }

    if (startDate && endDate && startDate > endDate) {
      res.status(400).json({ error: 'startDate must be on or before endDate' });
      return null;
    }

    const search =
      typeof req.query.search === 'string' && req.query.search.trim()
        ? req.query.search.trim()
        : undefined;

    return { search, startDate, endDate };
  }

  /**
   * @openapi
   * /api/staff/pr-office-visits:
   *   get:
   *     summary: List PR office visits with reasons (PR Office Executive only)
   *     description: Returns scroll-paginated PR office visits (20 on first load, 10 per subsequent scroll batch) with reason, voter details, search, and date/startDate/endDate filtering.
   *     tags: [Staff, Field Executives]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: query
   *         name: voterId
   *         schema:
   *           type: integer
   *         description: Optional voter ID filter
   *       - in: query
   *         name: search
   *         schema:
   *           type: string
   *         description: Search across reason, voter name, EPIC, mobile, family code, address, ward, or executive name
   *       - in: query
   *         name: date
   *         schema:
   *           type: string
   *           format: date
   *       - in: query
   *         name: startDate
   *         schema:
   *           type: string
   *           format: date
   *       - in: query
   *         name: endDate
   *         schema:
   *           type: string
   *           format: date
   *       - in: query
   *         name: mine
   *         schema:
   *           type: boolean
   *       - in: query
   *         name: page
   *         schema:
   *           type: integer
   *           default: 1
   *         description: Page 1 returns 20 visits; page 2+ returns batches of 10
   *       - in: query
   *         name: offset
   *         schema:
   *           type: integer
   *         description: Explicit scroll offset (0 returns 20; >= 20 defaults to batch of 10)
   *       - in: query
   *         name: limit
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: Scroll-paginated PR office visits list
   *       400:
   *         description: Invalid query parameter
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden (only pr_office_executive)
   * /api/field-executives/pr-office-visits:
   *   get:
   *     summary: List PR office visits with reasons (PR Office Executive only)
   *     tags: [Field Executives, Staff]
   *     security:
   *       - BearerAuth: []
   *     responses:
   *       200:
   *         description: Scroll-paginated PR office visits list
   */
  async function handleListPrOfficeVisits(req, res) {
    if (req.fieldExecutive?.role !== 'pr_office_executive') {
      return res.status(403).json({
        error: 'Access denied: only pr_office_executive can view PR office visits',
      });
    }

    const scroll = parseScrollPaginationParams(req, res);
    if (!scroll) return undefined;

    const filters = parseDateAndSearchQueryFilters(req, res);
    if (!filters) return undefined;

    let voterId;
    if (req.query.voterId !== undefined && String(req.query.voterId).trim() !== '') {
      voterId = parsePositiveInt(req.query.voterId);
      if (!voterId) {
        return res.status(400).json({ error: 'voterId must be a positive integer' });
      }
    }

    let mine;
    if (req.query.mine !== undefined && String(req.query.mine).trim() !== '') {
      mine = parseOptionalBoolean(req.query.mine);
      if (mine === null) {
        return res.status(400).json({ error: 'mine must be true or false' });
      }
    }

    const result = await voterRepo.listPrOfficeVisitsScroll({
      partyCode: req.fieldExecutive.partyCode,
      voterId,
      ...filters,
      executiveId: mine ? req.fieldExecutive.id : undefined,
      ...scroll,
    });
    return res.json(result);
  }

  router.get('/pr-office-visits', authenticateFieldExecutive, handleListPrOfficeVisits);
  router.get('/pr-visits', authenticateFieldExecutive, handleListPrOfficeVisits);

  /**
   * @openapi
   * /api/staff/voters/{id}/pr-office-visits:
   *   get:
   *     summary: Get PR office visit list for a voter by voter ID (PR Office Executive only)
   *     description: Returns scroll-paginated PR office visits (20 first, then batches of 10) with reasons for the specified voter ID, supporting search and date/startDate/endDate filters.
   *     tags: [Staff, Field Executives]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *       - in: query
   *         name: search
   *         schema:
   *           type: string
   *       - in: query
   *         name: date
   *         schema:
   *           type: string
   *           format: date
   *       - in: query
   *         name: startDate
   *         schema:
   *           type: string
   *           format: date
   *       - in: query
   *         name: endDate
   *         schema:
   *           type: string
   *           format: date
   *       - in: query
   *         name: page
   *         schema:
   *           type: integer
   *           default: 1
   *       - in: query
   *         name: offset
   *         schema:
   *           type: integer
   *       - in: query
   *         name: limit
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: Voter summary and scroll-paginated PR office visits with reasons
   *       400:
   *         description: Invalid voter ID or query parameter
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden (not pr_office_executive or cross-party voter)
   *       404:
   *         description: Voter not found
   * /api/field-executives/voters/{id}/pr-office-visits:
   *   get:
   *     summary: Get PR office visit list for a voter by voter ID (PR Office Executive only)
   *     tags: [Field Executives, Staff]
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
   *         description: Voter summary and scroll-paginated PR office visits with reasons
   */
  async function handleGetVoterPrOfficeVisits(req, res) {
    if (req.fieldExecutive?.role !== 'pr_office_executive') {
      return res.status(403).json({
        error: 'Access denied: only pr_office_executive can view voter PR office visits',
      });
    }

    const voterId = parsePositiveInt(req.params.id);
    if (!voterId) {
      return res.status(400).json({ error: 'Valid numeric voter ID is required' });
    }

    const scroll = parseScrollPaginationParams(req, res);
    if (!scroll) return undefined;

    const filters = parseDateAndSearchQueryFilters(req, res);
    if (!filters) return undefined;

    const existing = await voterRepo.findVoterById(voterId);
    if (!existing) {
      return res.status(404).json({ error: 'Voter not found' });
    }
    if (!ensureResourceMatchesActorParty(req, res, existing.partyCode)) {
      return undefined;
    }

    const result = await voterRepo.listPrOfficeVisitsScroll({
      partyCode: req.fieldExecutive.partyCode,
      voterId,
      ...filters,
      ...scroll,
    });

    return res.json({
      voterId: existing.id,
      epicNumber: existing.epicNumber,
      fullName: existing.fullName,
      total_pr_visit_count: existing.total_pr_visit_count ?? result.pagination.total,
      pr_visit_reasons: existing.pr_visit_reasons ?? [],
      visits: result.data,
      data: result.data,
      pagination: result.pagination,
    });
  }

  router.get('/voters/:id/pr-office-visits', authenticateFieldExecutive, handleGetVoterPrOfficeVisits);
  router.get('/voters/:id/pr-visits', authenticateFieldExecutive, handleGetVoterPrOfficeVisits);

  /**
   * @openapi
   * /api/staff/event-visits:
   *   get:
   *     summary: List event visits with voter and event details (Event Executive only)
   *     description: Returns scroll-paginated event visits (20 on first load, 10 per subsequent scroll batch) with eventName, voter details, search, and date/startDate/endDate filtering.
   *     tags: [Staff, Field Executives]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: query
   *         name: voterId
   *         schema:
   *           type: integer
   *         description: Optional voter ID filter
   *       - in: query
   *         name: search
   *         schema:
   *           type: string
   *         description: Search across event name, place, location, voter name, EPIC, mobile, family code, address, or ward
   *       - in: query
   *         name: eventId
   *         schema:
   *           type: integer
   *       - in: query
   *         name: date
   *         schema:
   *           type: string
   *           format: date
   *       - in: query
   *         name: startDate
   *         schema:
   *           type: string
   *           format: date
   *       - in: query
   *         name: endDate
   *         schema:
   *           type: string
   *           format: date
   *       - in: query
   *         name: page
   *         schema:
   *           type: integer
   *           default: 1
   *       - in: query
   *         name: offset
   *         schema:
   *           type: integer
   *       - in: query
   *         name: limit
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: Scroll-paginated event visits list
   *       400:
   *         description: Invalid query parameter
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden (only event_executive)
   * /api/field-executives/event-visits:
   *   get:
   *     summary: List event visits with voter and event details (Event Executive only)
   *     tags: [Field Executives, Staff]
   *     security:
   *       - BearerAuth: []
   *     responses:
   *       200:
   *         description: Scroll-paginated event visits list
   */
  async function handleListEventVisits(req, res) {
    if (req.fieldExecutive?.role !== 'event_executive') {
      return res.status(403).json({
        error: 'Access denied: only event_executive can view event visits',
      });
    }

    const scroll = parseScrollPaginationParams(req, res);
    if (!scroll) return undefined;

    const filters = parseDateAndSearchQueryFilters(req, res);
    if (!filters) return undefined;

    let voterId;
    if (req.query.voterId !== undefined && String(req.query.voterId).trim() !== '') {
      voterId = parsePositiveInt(req.query.voterId);
      if (!voterId) {
        return res.status(400).json({ error: 'voterId must be a positive integer' });
      }
    }

    let eventId;
    if (req.query.eventId !== undefined && String(req.query.eventId).trim() !== '') {
      eventId = parsePositiveInt(req.query.eventId);
      if (!eventId) {
        return res.status(400).json({ error: 'eventId must be a positive integer' });
      }
    }

    const result = await voterRepo.listEventVisitsScroll({
      partyCode: req.fieldExecutive.partyCode,
      voterId,
      ...filters,
      eventId,
      ...scroll,
    });
    return res.json(result);
  }

  router.get('/event-visits', authenticateFieldExecutive, handleListEventVisits);

  /**
   * @openapi
   * /api/staff/events:
   *   get:
   *     summary: Get event names with their IDs (Event Executive only)
   *     description: Returns [{ id, eventName }] for the authenticated event_executive's party, optionally filtered by search.
   *     tags: [Staff, Field Executives]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: query
   *         name: voterId
   *         schema:
   *           type: integer
   *         description: Optional voter ID filter
   *       - in: query
   *         name: search
   *         schema:
   *           type: string
   *         description: Optional search filter on eventName
   *     responses:
   *       200:
   *         description: List of event IDs and names
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 events:
   *                   type: array
   *                   items:
   *                     type: object
   *                     properties:
   *                       id:
   *                         type: integer
   *                         example: 1
   *                       eventName:
   *                         type: string
   *                         example: Delhi Sabha
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden (not event_executive)
   * /api/field-executives/events:
   *   get:
   *     summary: Get event names with their IDs (Event Executive only)
   *     tags: [Field Executives, Staff]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: query
   *         name: voterId
   *         schema:
   *           type: integer
   *         description: Optional voter ID filter
   *       - in: query
   *         name: search
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: List of event IDs and names
   */
  router.get('/events', authenticateFieldExecutive, async (req, res) => {
    if (req.fieldExecutive?.role !== 'event_executive') {
      return res.status(403).json({
        error: 'Access denied: only event_executive can view events',
      });
    }

    const events = await eventRepo.listEventNames({
      partyCode: req.fieldExecutive.partyCode,
      search: typeof req.query.search === 'string' && req.query.search.trim() ? req.query.search.trim() : undefined,
    });
    return res.json({ events, data: events });
  });

  /**
   * @openapi
   * /api/staff/events/{id}:
   *   get:
   *     summary: Get event name and details by ID (Event Executive only)
   *     tags: [Staff, Field Executives]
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
   *         description: Event ID, eventName, and details
   *       400:
   *         description: Invalid event ID
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden
   *       404:
   *         description: Event not found
   * /api/field-executives/events/{id}:
   *   get:
   *     summary: Get event name and details by ID (Event Executive only)
   *     tags: [Field Executives, Staff]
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
   *         description: Event ID, eventName, and details
   */
  router.get('/events/:id', authenticateFieldExecutive, async (req, res) => {
    if (req.fieldExecutive?.role !== 'event_executive') {
      return res.status(403).json({
        error: 'Access denied: only event_executive can view events',
      });
    }

    const eventId = parsePositiveInt(req.params.id);
    if (!eventId) {
      return res.status(400).json({ error: 'Valid numeric event ID is required' });
    }

    const event = await eventRepo.findById(eventId);
    if (!event) {
      return res.status(404).json({ error: 'Event not found' });
    }
    if (!ensureResourceMatchesActorParty(req, res, event.partyCode)) {
      return undefined;
    }

    return res.json({
      id: event.id,
      eventName: event.eventName,
      place: event.place ?? null,
      location: event.location ?? null,
      eventDate: event.eventDate ?? null,
      description: event.description ?? null,
    });
  });

  return router;
}

export default createFieldExecutiveRouter();
