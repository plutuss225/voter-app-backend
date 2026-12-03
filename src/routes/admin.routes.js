import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { adminRepository, toPublicAdmin } from '../repositories/admin.repository.js';
import { fieldExecutiveRepository } from '../repositories/fieldExecutive.repository.js';
import { normalizePartyCode, voterRepository } from '../repositories/voter.repository.js';
import { createAuthenticateAdmin } from '../middleware/auth.js';
import {
  ensureResourceMatchesActorParty,
  parseOptionalBoolean,
  parsePaginationParams,
  parsePositiveInt,
  resolveScopedPartyCode,
} from '../utils/partyScope.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 8;
const BCRYPT_ROUNDS = 12;

function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

function validatePassword(password) {
  return typeof password === 'string' && password.length >= MIN_PASSWORD_LENGTH;
}

function signAdminToken(admin) {
  return jwt.sign(
    {
      sub: String(admin.id),
      email: admin.email,
      role: admin.role,
      partyId: admin.partyId ?? admin.party_id ?? null,
      partyCode: admin.partyCode ?? admin.party_code ?? null,
      type: 'admin',
    },
    env.jwt.secret
  );
}

/**
 * Builds the /api/admin router with injectable repository for testing.
 */
export function createAdminRouter(
  adminRepo = adminRepository,
  voterRepo = voterRepository,
  fieldExecRepo = fieldExecutiveRepository
) {
  const router = Router();
  const authenticateAdmin = createAuthenticateAdmin(adminRepo);

  /**
   * @openapi
   * /api/admin/register:
   *   post:
   *     summary: Register an admin account
   *     description: Creates the first admin openly when none exist; afterwards requires an authenticated admin Bearer token.
   *     tags: [Admin]
   *     security:
   *       - {}
   *       - BearerAuth: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             $ref: '#/components/schemas/AdminRegisterRequest'
   *     responses:
   *       201:
   *         description: Admin account created
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 admin:
   *                   $ref: '#/components/schemas/AdminUser'
   *       400:
   *         description: Invalid email or password
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/ErrorResponse'
   *       401:
   *         description: Bearer token required once an admin already exists
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/ErrorResponse'
   *       409:
   *         description: Email already registered
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/ErrorResponse'
   */
  router.post(
    '/register',
    async (req, res, next) => {
      const total = await adminRepo.countAdmins();
      if (total === 0) {
        return next();
      }
      return authenticateAdmin(req, res, next);
    },
    async (req, res) => {
      const email = normalizeEmail(req.body?.email);
      const password = req.body?.password;
      const name = typeof req.body?.name === 'string' && req.body.name.trim() ? req.body.name.trim() : 'Admin';

      if (!EMAIL_REGEX.test(email)) {
        return res.status(400).json({ error: 'A valid email address is required' });
      }
      if (!validatePassword(password)) {
        return res
          .status(400)
          .json({ error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters long` });
      }

      const existing = await adminRepo.findByEmail(email);
      if (existing) {
        return res.status(409).json({ error: 'An admin with this email already exists' });
      }

      let partyId = null;
      const partyCode = normalizePartyCode(req.body?.partyCode);
      if (partyCode) {
        const party = await voterRepo.findPartyByCode(partyCode);
        if (!party) {
          return res.status(404).json({ error: `Party not found for partyCode ${partyCode}` });
        }
        partyId = party.id;
      }

      const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
      const admin = await adminRepo.create({ partyId, name, email, passwordHash });
      return res.status(201).json({ admin });
    }
  );

  /**
   * @openapi
   * /api/admin/login:
   *   post:
   *     summary: Admin login
   *     description: Authenticates an admin with email and password and returns a JWT Bearer token.
   *     tags: [Admin]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             $ref: '#/components/schemas/AdminLoginRequest'
   *     responses:
   *       200:
   *         description: Login successful
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/AdminLoginResponse'
   *       400:
   *         description: Missing or invalid credentials payload
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/ErrorResponse'
   *       401:
   *         description: Invalid email or password
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/ErrorResponse'
   *       403:
   *         description: Admin account is disabled
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/ErrorResponse'
   */
  router.post('/login', async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const password = req.body?.password;

    if (!EMAIL_REGEX.test(email) || typeof password !== 'string' || password.length === 0) {
      return res.status(400).json({ error: 'Valid email and password are required' });
    }

    const admin = await adminRepo.findByEmail(email);
    if (!admin) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const passwordMatches = await bcrypt.compare(password, admin.password_hash);
    if (!passwordMatches) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    if (!admin.is_active) {
      return res.status(403).json({ error: 'Admin account is disabled' });
    }

    await adminRepo.updateLastLogin(admin.id);
    const updatedAdmin = await adminRepo.findById(admin.id);
    const publicAdmin = toPublicAdmin(updatedAdmin ?? admin);
    const token = signAdminToken(publicAdmin);

    return res.json({
      token,
      tokenType: 'Bearer',
      expiresIn: null,
      admin: publicAdmin,
    });
  });

  /**
   * @openapi
   * /api/admin/me:
   *   get:
   *     summary: Get current authenticated admin
   *     tags: [Admin]
   *     security:
   *       - BearerAuth: []
   *     responses:
   *       200:
   *         description: Current admin profile
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 admin:
   *                   $ref: '#/components/schemas/AdminUser'
   *       401:
   *         description: Unauthorized
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/ErrorResponse'
   */
  router.get('/me', authenticateAdmin, (req, res) => {
    res.json({ admin: req.admin });
  });

  /**
   * @openapi
   * /api/admin/change-password:
   *   post:
   *     summary: Change authenticated admin password
   *     tags: [Admin]
   *     security:
   *       - BearerAuth: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             $ref: '#/components/schemas/ChangePasswordRequest'
   *     responses:
   *       200:
   *         description: Password updated
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/MessageResponse'
   *       400:
   *         description: Invalid password payload
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/ErrorResponse'
   *       401:
   *         description: Current password incorrect or unauthorized
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/ErrorResponse'
   */
  router.post('/change-password', authenticateAdmin, async (req, res) => {
    const currentPassword = req.body?.currentPassword;
    const newPassword = req.body?.newPassword;

    if (typeof currentPassword !== 'string' || !validatePassword(newPassword)) {
      return res.status(400).json({
        error: `currentPassword and newPassword (min ${MIN_PASSWORD_LENGTH} characters) are required`,
      });
    }

    const admin = await adminRepo.findById(req.admin.id);
    if (!admin) {
      return res.status(401).json({ error: 'Admin account not found' });
    }

    const matches = await bcrypt.compare(currentPassword, admin.password_hash);
    if (!matches) {
      return res.status(401).json({ error: 'Current password is incorrect' });
    }

    const newHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
    await adminRepo.updatePasswordHash(admin.id, newHash);
    return res.json({ message: 'Password updated successfully' });
  });

  function parseReportFilters(req, res) {
    const partyCode = resolveScopedPartyCode(req, res, req.query.partyCode);
    if (partyCode === null) return null;

    let boothId;
    if (req.query.boothId !== undefined) {
      boothId = parsePositiveInt(req.query.boothId);
      if (!boothId) {
        res.status(400).json({ error: 'boothId must be a positive integer' });
        return null;
      }
    }

    const hasVoted = parseOptionalBoolean(req.query.hasVoted);
    if (hasVoted === null) {
      res.status(400).json({ error: 'hasVoted must be true or false' });
      return null;
    }

    const wardParam = req.query.wardNo ?? req.query.ward;
    return {
      partyCode,
      wardNo: typeof wardParam === 'string' ? wardParam.trim() : undefined,
      boothId,
      state: typeof req.query.state === 'string' ? req.query.state.trim() : undefined,
      city: typeof req.query.city === 'string' ? req.query.city.trim() : undefined,
      hasVoted,
    };
  }

  /**
   * @openapi
   * /api/admin/reports/stats:
   *   get:
   *     summary: Get summary statistics for the admin report page
   *     description: Returns totalVoters, visitedVoters, pendingVoters, and totalBooths for the admin report page, scoped to the signed-in admin's partyCode.
   *     tags: [Admin]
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
   *         description: Alias for wardNo
   *       - in: query
   *         name: boothId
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
   *         name: hasVoted
   *         schema:
   *           type: boolean
   *     responses:
   *       200:
   *         description: Admin report summary statistics
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/ReportStatsResponse'
   *       400:
   *         description: Invalid query parameter
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden for another party
   */
  router.get('/reports/stats', authenticateAdmin, async (req, res) => {
    const filters = parseReportFilters(req, res);
    if (!filters) return undefined;

    const stats = await voterRepo.getReportStats(filters);
    return res.json(stats);
  });

  /**
   * @openapi
   * /api/admin/reports/status-colors:
   *   get:
   *     summary: Get status color code counts for the admin report page
   *     description: Returns total/visited/pending voter counts, counts & percentages for every color code (green, red, yellow, white, chocolate, orange, blue, violet, pink, plus pending), and a ward-by-ward breakdown, scoped to the signed-in admin's partyCode.
   *     tags: [Admin]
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
   *         description: Alias for wardNo
   *       - in: query
   *         name: boothId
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
   *         name: hasVoted
   *         schema:
   *           type: boolean
   *     responses:
   *       200:
   *         description: Status color code count report
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/StatusColorReportResponse'
   *       400:
   *         description: Invalid query parameter
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden for another party
   */
  router.get('/reports/status-colors', authenticateAdmin, async (req, res) => {
    const filters = parseReportFilters(req, res);
    if (!filters) return undefined;

    const report = await voterRepo.getStatusColorReport(filters);
    return res.json(report);
  });

  /**
   * @openapi
   * /api/admin/field-executives:
   *   get:
   *     summary: List field executives of the admin's party with visited voter counts
   *     tags: [Admin]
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
   *         description: Search by executive name, email, phone, or partyCode
   *       - in: query
   *         name: isActive
   *         schema:
   *           type: boolean
   *       - in: query
   *         name: page
   *         schema:
   *           type: integer
   *           default: 1
   *       - in: query
   *         name: limit
   *         schema:
   *           type: integer
   *           default: 10
   *     responses:
   *       200:
   *         description: Paginated list of field executives with visit summaries
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/FieldExecutiveListResponse'
   *       400:
   *         description: Invalid query parameter
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden for another party
   */
  router.get('/field-executives', authenticateAdmin, async (req, res) => {
    const partyCode = resolveScopedPartyCode(req, res, req.query.partyCode);
    if (partyCode === null) return undefined;

    const isActive = parseOptionalBoolean(req.query.isActive);
    if (isActive === null) {
      return res.status(400).json({ error: 'isActive must be true or false' });
    }

    const pagination = parsePaginationParams(req, res);
    if (!pagination) return undefined;

    const result = await fieldExecRepo.listByPartyPaginated({
      partyCode,
      search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined,
      isActive,
      ...pagination,
    });
    return res.json(result);
  });

  /**
   * @openapi
   * /api/admin/field-executives/{id}:
   *   get:
   *     summary: Get full details of a field executive with status and visit breakdown
   *     tags: [Admin]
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
   *         description: Field executive profile, account status, visit counts/color breakdown, and visited voters
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/FieldExecutiveDetailResponse'
   *       400:
   *         description: Invalid executive ID
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden for another party
   *       404:
   *         description: Field executive not found
   */
  router.get('/field-executives/:id', authenticateAdmin, async (req, res) => {
    const executiveId = parsePositiveInt(req.params.id);
    if (!executiveId) {
      return res.status(400).json({ error: 'Valid numeric field executive ID is required' });
    }

    const details = await fieldExecRepo.findDetailsWithVisits(executiveId);
    if (!details) {
      return res.status(404).json({ error: 'Field executive not found' });
    }

    if (!ensureResourceMatchesActorParty(req, res, details.partyCode)) {
      return undefined;
    }

    return res.json(details);
  });

  return router;
}

export default createAdminRouter();
