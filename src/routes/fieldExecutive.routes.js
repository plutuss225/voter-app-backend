import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import {
  fieldExecutiveRepository,
  toPublicFieldExecutive,
} from '../repositories/fieldExecutive.repository.js';
import { normalizePartyCode, voterRepository } from '../repositories/voter.repository.js';
import { createAuthenticateFieldExecutive } from '../middleware/auth.js';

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
      type: 'field_executive',
    },
    env.jwt.secret
  );
}

export function createFieldExecutiveRouter(
  fieldExecRepo = fieldExecutiveRepository,
  voterRepo = voterRepository
) {
  const router = Router();
  const authenticateFieldExecutive = createAuthenticateFieldExecutive(fieldExecRepo);

  /**
   * @openapi
   * /api/field-executives/signup:
   *   post:
   *     summary: Field executive signup
   *     description: Registers a field executive with name, phone, email, password, and an existing partyCode.
   *     tags: [Field Executives]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             $ref: '#/components/schemas/FieldExecutiveSignupRequest'
   *     responses:
   *       201:
   *         description: Field executive registered and signed in
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/FieldExecutiveAuthResponse'
   *       400:
   *         description: Validation error
   *       404:
   *         description: Party not found for partyCode
   *       409:
   *         description: Email or phone already registered
   */
  router.post('/signup', async (req, res) => {
    const body = req.body ?? {};
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const phone = normalizePhone(body.phone ?? body.phoneNo);
    const email = normalizeEmail(body.email ?? body.emailId);
    const password = body.password;
    const partyCode = normalizePartyCode(body.partyCode);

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
    const token = signFieldExecutiveToken(fieldExecutive);

    return res.status(201).json({
      token,
      tokenType: 'Bearer',
      expiresIn: null,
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
  router.post('/signin', async (req, res) => {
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
    const publicExec = toPublicFieldExecutive(updatedExecutive ?? executive);
    const token = signFieldExecutiveToken(publicExec);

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

  return router;
}

export default createFieldExecutiveRouter();
