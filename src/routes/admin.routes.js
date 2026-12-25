import express, { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { adminRepository, toPublicAdmin } from '../repositories/admin.repository.js';
import { eventRepository } from '../repositories/event.repository.js';
import { fieldExecutiveRepository } from '../repositories/fieldExecutive.repository.js';
import { normalizePartyCode, normalizeWardList, voterRepository } from '../repositories/voter.repository.js';
import { STAFF_ROLES, STAFF_ROLE_DEFINITIONS, resolveStaffRole } from '../constants/staffRoles.js';
import { createAuthenticateAdmin } from '../middleware/auth.js';
import { createAuthRateLimiter } from '../middleware/rateLimiter.js';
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
      tokenVersion: Number(admin.token_version ?? admin.tokenVersion ?? 1),
      type: 'admin',
    },
    env.jwt.secret,
    {
      algorithm: 'HS256',
    }
  );
}

/**
 * Builds the /api/admin router with injectable repository for testing.
 */
export function createAdminRouter(
  adminRepo = adminRepository,
  voterRepo = voterRepository,
  fieldExecRepo = fieldExecutiveRepository,
  rateLimitConfig,
  eventRepo = eventRepository
) {
  const router = Router();
  const authenticateAdmin = createAuthenticateAdmin(adminRepo);
  const authLimiter = createAuthRateLimiter(rateLimitConfig?.authMax, rateLimitConfig?.windowMs);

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
    authLimiter,
    async (req, res, next) => {
      const total = await adminRepo.countAdmins();
      if (total === 0) {
        req.isBootstrapRegistration = true;
        return next();
      }
      req.isBootstrapRegistration = false;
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
      const requestedPartyCode = normalizePartyCode(req.body?.partyCode);

      if (!req.isBootstrapRegistration && req.admin?.partyCode) {
        // Party-scoped admins may only register admins within their own party and cannot escalate to global admin.
        if (requestedPartyCode && requestedPartyCode !== req.admin.partyCode) {
          return res.status(403).json({
            error: `Access denied: your account is restricted to party ${req.admin.partyCode}`,
          });
        }
        partyId = req.admin.partyId;
      } else if (requestedPartyCode) {
        const party = await voterRepo.findPartyByCode(requestedPartyCode);
        if (!party) {
          return res.status(404).json({ error: `Party not found for partyCode ${requestedPartyCode}` });
        }
        partyId = party.id;
      }

      const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

      if (req.isBootstrapRegistration) {
        if (typeof adminRepo.createBootstrapAdmin === 'function') {
          const bootstrapResult = await adminRepo.createBootstrapAdmin({
            partyId,
            name,
            email,
            passwordHash,
            role: 'admin',
          });
          if (bootstrapResult.conflict) {
            return res.status(401).json({ error: 'Authentication token required' });
          }
          return res.status(201).json({ admin: bootstrapResult.admin });
        }
        if ((await adminRepo.countAdmins()) > 0) {
          return res.status(401).json({ error: 'Authentication token required' });
        }
      }

      const admin = await adminRepo.create({ partyId, name, email, passwordHash, role: 'admin' });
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
  router.post('/login', authLimiter, async (req, res) => {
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
    const adminRecord = updatedAdmin ?? admin;
    const publicAdmin = toPublicAdmin(adminRecord);
    const token = signAdminToken(adminRecord);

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
   * /api/admin/me:
   *   patch:
   *     summary: Edit authenticated admin profile (name, email)
   *     tags: [Admin]
   *     security:
   *       - BearerAuth: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               name:
   *                 type: string
   *                 example: Updated Admin Name
   *               email:
   *                 type: string
   *                 format: email
   *                 example: updated.admin@voterapp.com
   *     responses:
   *       200:
   *         description: Updated admin profile
   *       400:
   *         description: Validation error
   *       401:
   *         description: Unauthorized
   *       409:
   *         description: Email already in use
   */
  router.patch('/me', authenticateAdmin, async (req, res) => {
    const hasName = req.body?.name !== undefined;
    const hasEmail = req.body?.email !== undefined;

    if (!hasName && !hasEmail) {
      return res.status(400).json({ error: 'At least one of name or email is required' });
    }

    let name;
    if (hasName) {
      name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
      if (!name) {
        return res.status(400).json({ error: 'name must be a non-empty string' });
      }
    }

    let email;
    if (hasEmail) {
      email = normalizeEmail(req.body.email);
      if (!EMAIL_REGEX.test(email)) {
        return res.status(400).json({ error: 'A valid email address is required' });
      }
      const existing = await adminRepo.findByEmail(email);
      if (existing && existing.id !== req.admin.id) {
        return res.status(409).json({ error: 'An admin with this email already exists' });
      }
    }

    const updated = await adminRepo.updateProfile(req.admin.id, { name, email });
    return res.json({ admin: updated });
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
  router.post('/change-password', authLimiter, authenticateAdmin, async (req, res) => {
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

  function parseDateFilterParam(rawValue, fieldName, res) {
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

  function parseReportFilters(req, res) {
    const partyCode = resolveScopedPartyCode(req, res, req.query.partyCode);
    if (partyCode === null) return null;

    const wardNos = normalizeWardList(req.query.wards ?? req.query.wardNo ?? req.query.ward);

    const exactDate = parseDateFilterParam(req.query.date, 'date', res);
    if (exactDate === null) return null;

    let startDate = parseDateFilterParam(req.query.startDate ?? req.query.fromDate, 'startDate', res);
    if (startDate === null) return null;

    let endDate = parseDateFilterParam(req.query.endDate ?? req.query.toDate, 'endDate', res);
    if (endDate === null) return null;

    if (exactDate) {
      startDate = exactDate;
      endDate = exactDate;
    }

    if (startDate && endDate && startDate > endDate) {
      res.status(400).json({ error: 'startDate must be on or before endDate' });
      return null;
    }

    return {
      partyCode,
      wardNos,
      startDate,
      endDate,
    };
  }

  /**
   * @openapi
   * /api/admin/reports/stats:
   *   get:
   *     summary: Get summary statistics for the admin report page
   *     description: Returns totalVoters, visitedVoters, pendingVoters, and totalBooths for the signed-in admin's party, filterable by wards and date only.
   *     tags: [Admin]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: query
   *         name: wards
   *         schema:
   *           type: string
   *         description: Filter by one or more ward numbers (comma-separated, e.g. 24 or 24,25)
   *       - in: query
   *         name: date
   *         schema:
   *           type: string
   *           format: date
   *         description: Filter for a single date (YYYY-MM-DD)
   *       - in: query
   *         name: startDate
   *         schema:
   *           type: string
   *           format: date
   *         description: Range start date (YYYY-MM-DD)
   *       - in: query
   *         name: endDate
   *         schema:
   *           type: string
   *           format: date
   *         description: Range end date (YYYY-MM-DD)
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
   *     description: Returns total/visited/pending voter counts, counts & percentages for every color code (green, red, yellow, white, chocolate, orange, blue, violet, pink, plus pending), and a ward-by-ward breakdown for the signed-in admin's party, filterable by wards and date only.
   *     tags: [Admin]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: query
   *         name: wards
   *         schema:
   *           type: string
   *         description: Filter by one or more ward numbers (comma-separated, e.g. 24 or 24,25)
   *       - in: query
   *         name: date
   *         schema:
   *           type: string
   *           format: date
   *         description: Filter for a single date (YYYY-MM-DD)
   *       - in: query
   *         name: startDate
   *         schema:
   *           type: string
   *           format: date
   *         description: Range start date (YYYY-MM-DD)
   *       - in: query
   *         name: endDate
   *         schema:
   *           type: string
   *           format: date
   *         description: Range end date (YYYY-MM-DD)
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
   * /api/admin/dashboard/stats:
   *   get:
   *     summary: Get admin dashboard summary stats (total voters, number of wards, number of booths)
   *     tags: [Admin]
   *     security:
   *       - BearerAuth: []
   *     responses:
   *       200:
   *         description: Dashboard summary stats scoped to the signed-in admin's partyCode
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/AdminDashboardStatsResponse'
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden for another party
   */
  router.get('/dashboard/stats', authenticateAdmin, async (req, res) => {
    const partyCode = resolveScopedPartyCode(req, res, req.query.partyCode);
    if (partyCode === null) return undefined;

    const stats = await voterRepo.getDashboardStats({ partyCode });
    return res.json(stats);
  });

  /**
   * @openapi
   * /api/admin/dashboard/wards:
   *   get:
   *     summary: Get admin dashboard ward definitions array
   *     description: Returns ward-level dashboard metrics matching the WardDefinition format (id, wardNo, name, zone, totalElectors, pendingBloAudit, boothsCount, amfCompliantBooths, slaCompliance, eroOfficer).
   *     tags: [Admin]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: query
   *         name: search
   *         schema:
   *           type: string
   *       - in: query
   *         name: zone
   *         schema:
   *           type: string
   *           enum: ['Zone A', 'Zone B', 'Zone C', 'Zone D']
   *     responses:
   *       200:
   *         description: Array of dashboard ward definitions
   *         content:
   *           application/json:
   *             schema:
   *               type: array
   *               items:
   *                 $ref: '#/components/schemas/DashboardWardDefinition'
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden for another party
   */
  router.get('/dashboard/wards', authenticateAdmin, async (req, res) => {
    const partyCode = resolveScopedPartyCode(req, res, req.query.partyCode);
    if (partyCode === null) return undefined;

    const wards = await voterRepo.getDashboardWards({
      partyCode,
      search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined,
      zone: typeof req.query.zone === 'string' ? req.query.zone.trim() : undefined,
    });
    return res.json(wards);
  });

  /**
   * @openapi
   * /api/admin/dashboard/ward-verification-chart:
   *   get:
   *     summary: Get ward-wise roll and verification graph data for admin dashboard home page
   *     description: Lightweight party-scoped endpoint returning verifiedRoll, pendingBloAudit, totalElectors, code, zone, slaCompliance, and eroOfficer per ward for the home page verification chart.
   *     tags: [Admin]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: query
   *         name: search
   *         schema:
   *           type: string
   *       - in: query
   *         name: zone
   *         schema:
   *           type: string
   *           enum: ['Zone A', 'Zone B', 'Zone C', 'Zone D']
   *     responses:
   *       200:
   *         description: Ward verification chart data
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/DashboardWardVerificationChartResponse'
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden for another party
   */
  router.get('/dashboard/ward-verification-chart', authenticateAdmin, async (req, res) => {
    const partyCode = resolveScopedPartyCode(req, res, req.query.partyCode);
    if (partyCode === null) return undefined;

    const chart = await voterRepo.getDashboardWardVerificationChart({
      partyCode,
      search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined,
      zone: typeof req.query.zone === 'string' ? req.query.zone.trim() : undefined,
    });
    return res.json(chart);
  });

  /**
   * @openapi
   * /api/admin/dashboard/voter-distribution:
   *   get:
   *     summary: Get admin dashboard voter distribution segments
   *     description: Returns Loyal, Opposition, Neutral, and Others voter distribution segments with percentages and UI color styling metadata.
   *     tags: [Admin]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: query
   *         name: wards
   *         schema:
   *           type: string
   *         description: Optional comma-separated ward numbers (e.g. 24 or 24,25)
   *     responses:
   *       200:
   *         description: Voter distribution segments for the dashboard chart
   *         content:
   *           application/json:
   *             schema:
   *               type: array
   *               items:
   *                 $ref: '#/components/schemas/VoterDistributionSegment'
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden for another party
   */
  router.get('/dashboard/voter-distribution', authenticateAdmin, async (req, res) => {
    const partyCode = resolveScopedPartyCode(req, res, req.query.partyCode);
    if (partyCode === null) return undefined;

    const wardNos = normalizeWardList(req.query.wards ?? req.query.wardNo ?? req.query.ward);
    const segments = await voterRepo.getDashboardVoterDistribution({ partyCode, wardNos });
    return res.json(segments);
  });

  async function listStaffHandler(req, res) {
    const partyCode = resolveScopedPartyCode(req, res, req.query.partyCode);
    if (partyCode === null) return undefined;

    const isActive = parseOptionalBoolean(req.query.isActive);
    if (isActive === null) {
      return res.status(400).json({ error: 'isActive must be true or false' });
    }

    let role;
    const rawRole = req.query.role ?? req.query.staffRole;
    if (rawRole !== undefined && String(rawRole).trim() !== '') {
      role = resolveStaffRole(String(rawRole));
      if (!role) {
        return res.status(400).json({
          error: `Invalid role filter. Allowed: ${STAFF_ROLES.join(', ')}`,
        });
      }
    }

    const pagination = parsePaginationParams(req, res);
    if (!pagination) return undefined;

    const result = await fieldExecRepo.listByPartyPaginated({
      partyCode,
      search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined,
      isActive,
      role,
      ...pagination,
    });
    return res.json(result);
  }

  async function getStaffDetailsHandler(req, res) {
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
  }

  async function updateStaffRoleHandler(req, res) {
    const executiveId = parsePositiveInt(req.params.id);
    if (!executiveId) {
      return res.status(400).json({ error: 'Valid numeric staff ID is required' });
    }

    const resolvedRole = resolveStaffRole(req.body?.role ?? req.body?.staffRole);
    if (!resolvedRole) {
      return res.status(400).json({
        error: `Invalid role. Allowed: ${STAFF_ROLES.join(', ')}`,
      });
    }

    const existing = await fieldExecRepo.findById(executiveId);
    if (!existing) {
      return res.status(404).json({ error: 'Staff member not found' });
    }

    const existingPartyCode = existing.partyCode ?? existing.party_code ?? null;
    if (!ensureResourceMatchesActorParty(req, res, existingPartyCode)) {
      return undefined;
    }

    const updated = await fieldExecRepo.updateRole(executiveId, resolvedRole);
    return res.json({ staff: updated, fieldExecutive: updated });
  }

  /**
   * @openapi
   * /api/admin/staff/roles:
   *   get:
   *     summary: List available staff roles
   *     tags: [Admin, Staff]
   *     security:
   *       - BearerAuth: []
   *     responses:
   *       200:
   *         description: Supported staff roles
   */
  router.get('/staff/roles', authenticateAdmin, (_req, res) => {
    return res.json({ roles: STAFF_ROLE_DEFINITIONS });
  });

  /**
   * @openapi
   * /api/admin/staff:
   *   get:
   *     summary: List staff members of the admin's party with role filter and visit counts
   *     tags: [Admin, Staff]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: query
   *         name: partyCode
   *         schema:
   *           type: string
   *       - in: query
   *         name: role
   *         schema:
   *           type: string
   *           enum: [field_executive, event_executive, pr_office_executive]
   *       - in: query
   *         name: search
   *         schema:
   *           type: string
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
   *         description: Paginated list of staff members with visit summaries
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/FieldExecutiveListResponse'
   * /api/admin/field-executives:
   *   get:
   *     summary: List field executives / staff of the admin's party with visited voter counts
   *     tags: [Admin]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: query
   *         name: partyCode
   *         schema:
   *           type: string
   *       - in: query
   *         name: role
   *         schema:
   *           type: string
   *           enum: [field_executive, event_executive, pr_office_executive]
   *         description: Filter by staff role
   *       - in: query
   *         name: search
   *         schema:
   *           type: string
   *         description: Search by staff name, email, phone, role, or partyCode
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
  router.get('/field-executives', authenticateAdmin, listStaffHandler);
  router.get('/staff', authenticateAdmin, listStaffHandler);

  /**
   * @openapi
   * /api/admin/staff/{id}:
   *   get:
   *     summary: Get full details of a staff member with status and visit breakdown
   *     tags: [Admin, Staff]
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
   *         description: Staff profile, role, account status, visit stats, and visited voters
   *         content:
   *           application/json:
   *             schema:
   *               $ref: '#/components/schemas/FieldExecutiveDetailResponse'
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
  router.get('/field-executives/:id', authenticateAdmin, getStaffDetailsHandler);
  router.get('/staff/:id', authenticateAdmin, getStaffDetailsHandler);

  /**
   * @openapi
   * /api/admin/staff/{id}/role:
   *   patch:
   *     summary: Update a staff member's role
   *     tags: [Admin, Staff]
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
   *             required: [role]
   *             properties:
   *               role:
   *                 type: string
   *                 enum: [field_executive, event_executive, pr_office_executive]
   *     responses:
   *       200:
   *         description: Updated staff role
   * /api/admin/field-executives/{id}/role:
   *   patch:
   *     summary: Update a field executive / staff member's role
   *     tags: [Admin]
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
   *             required: [role]
   *             properties:
   *               role:
   *                 type: string
   *                 enum: [field_executive, event_executive, pr_office_executive]
   *     responses:
   *       200:
   *         description: Updated staff role
   */
  router.patch('/field-executives/:id/role', authenticateAdmin, updateStaffRoleHandler);
  router.patch('/staff/:id/role', authenticateAdmin, updateStaffRoleHandler);

  /**
   * @openapi
   * /api/admin/events:
   *   get:
   *     summary: List events for the admin's party
   *     tags: [Admin]
   *     security:
   *       - BearerAuth: []
   *     responses:
   *       200:
   *         description: Paginated list of events
   */
  router.get('/events', authenticateAdmin, async (req, res) => {
    const partyCode = resolveScopedPartyCode(req, res, req.query.partyCode);
    if (partyCode === null) return undefined;

    const pagination = parsePaginationParams(req, res);
    if (!pagination) return undefined;

    const result = await eventRepo.listPaginated({
      partyCode,
      search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined,
      ...pagination,
    });
    return res.json(result);
  });

  /**
   * @openapi
   * /api/admin/events:
   *   post:
   *     summary: Create a new event (eventName, place, location)
   *     tags: [Admin]
   *     security:
   *       - BearerAuth: []
   *     responses:
   *       201:
   *         description: Event created
   */
  function parseEventImageInput(body) {
    const raw = body?.imageBase64 ?? body?.image;
    if (raw === undefined) return { provided: false };
    if (raw === null || raw === '') {
      return { provided: true, imageData: null, imageMimeType: null };
    }
    if (typeof raw !== 'string') {
      return { error: 'imageBase64 must be a base64 string or data URL' };
    }

    let mimeType = typeof body?.imageMimeType === 'string' ? body.imageMimeType.trim().toLowerCase() : 'image/png';
    let base64Str = raw.trim();
    const dataUrlMatch = base64Str.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (dataUrlMatch) {
      mimeType = dataUrlMatch[1].toLowerCase();
      base64Str = dataUrlMatch[2];
    }

    const allowedMimes = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif']);
    if (!allowedMimes.has(mimeType)) {
      return { error: 'Unsupported image format. Allowed: jpeg, png, webp, gif' };
    }

    const buffer = Buffer.from(base64Str, 'base64');
    if (buffer.length === 0) {
      return { error: 'Invalid base64 image data' };
    }
    if (buffer.length > 4 * 1024 * 1024) {
      return { error: 'Event image must be 4 MB or smaller' };
    }
    return { provided: true, imageData: buffer, imageMimeType: mimeType };
  }

  const eventJsonParser = express.json({ limit: '6mb' });

  router.post('/events', eventJsonParser, authenticateAdmin, async (req, res) => {
    const body = req.body ?? {};
    const eventName = typeof (body.eventName ?? body.name) === 'string' ? (body.eventName ?? body.name).trim() : '';
    const place = typeof body.place === 'string' ? body.place.trim() : '';
    const location = typeof body.location === 'string' ? body.location.trim() : '';
    const description = typeof body.description === 'string' && body.description.trim() ? body.description.trim() : null;
    const eventDate = typeof body.eventDate === 'string' && body.eventDate.trim() ? body.eventDate.trim() : null;

    if (!eventName || !place || !location) {
      return res.status(400).json({ error: 'eventName, place, and location are required' });
    }

    const parsedImage = parseEventImageInput(body);
    if (parsedImage.error) {
      return res.status(400).json({ error: parsedImage.error });
    }

    const scopedPartyCode = resolveScopedPartyCode(req, res, body.partyCode);
    if (scopedPartyCode === null) return undefined;

    let partyId = req.admin.partyId ?? null;
    if (scopedPartyCode && scopedPartyCode !== req.admin.partyCode) {
      const party = await voterRepo.findPartyByCode(scopedPartyCode);
      if (!party) {
        return res.status(404).json({ error: `Party not found for partyCode ${scopedPartyCode}` });
      }
      partyId = party.id;
    }

    const created = await eventRepo.create({
      partyId,
      createdByAdminId: req.admin.id,
      eventName,
      place,
      location,
      eventDate,
      description,
      imageData: parsedImage.imageData ?? null,
      imageMimeType: parsedImage.imageMimeType ?? null,
    });
    return res.status(201).json(created);
  });

  router.get('/events/voter-frequency', authenticateAdmin, async (req, res) => {
    const partyCode = resolveScopedPartyCode(req, res, req.query.partyCode);
    if (partyCode === null) return undefined;

    const pagination = parsePaginationParams(req, res);
    if (!pagination) return undefined;

    const result = await eventRepo.listVoterFrequencyPaginated({
      partyCode,
      search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined,
      page: pagination.page,
      limit: pagination.limit,
    });
    return res.json(result);
  });

  router.get('/events/:id/image', authenticateAdmin, async (req, res) => {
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

  /**
   * @openapi
   * /api/admin/events/frequent-visitors:
   *   get:
   *     summary: Get voters who frequently visit events (sorted by visit count)
   *     tags: [Admin]
   *     security:
   *       - BearerAuth: []
   */
  router.get('/events/frequent-visitors', authenticateAdmin, async (req, res) => {
    const partyCode = resolveScopedPartyCode(req, res, req.query.partyCode);
    if (partyCode === null) return undefined;

    const pagination = parsePaginationParams(req, res);
    if (!pagination) return undefined;

    let minVisits = 1;
    if (req.query.minVisits !== undefined) {
      const parsed = parsePositiveInt(req.query.minVisits);
      if (!parsed) {
        return res.status(400).json({ error: 'minVisits must be a positive integer' });
      }
      minVisits = parsed;
    }

    const result = await eventRepo.listFrequentVisitorsPaginated({
      partyCode,
      minVisits,
      search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined,
      ...pagination,
    });
    return res.json(result);
  });

  /**
   * @openapi
   * /api/admin/events/{id}:
   *   get:
   *     summary: Get event details by ID with paginated list of visited voters
   *     tags: [Admin]
   *     security:
   *       - BearerAuth: []
   */
  router.get('/events/:id', authenticateAdmin, async (req, res) => {
    const eventId = parsePositiveInt(req.params.id);
    if (!eventId) {
      return res.status(400).json({ error: 'Valid numeric event ID is required' });
    }

    const pagination = parsePaginationParams(req, res);
    if (!pagination) return undefined;

    const details = await eventRepo.findDetailsWithVisitorsPaginated(eventId, pagination);
    if (!details) {
      return res.status(404).json({ error: 'Event not found' });
    }
    if (!ensureResourceMatchesActorParty(req, res, details.partyCode)) {
      return undefined;
    }

    return res.json(details);
  });

  /**
   * @openapi
   * /api/admin/events/frequent-visitors:
   *   get:
   *     summary: Get voters who frequently visit events (sorted by visit count)
   *     tags: [Admin]
   *     security:
   *       - BearerAuth: []
   */
  router.get('/events/frequent-visitors', authenticateAdmin, async (req, res) => {
    const partyCode = resolveScopedPartyCode(req, res, req.query.partyCode);
    if (partyCode === null) return undefined;

    const pagination = parsePaginationParams(req, res);
    if (!pagination) return undefined;

    let minVisits = 1;
    if (req.query.minVisits !== undefined) {
      const parsed = parsePositiveInt(req.query.minVisits);
      if (!parsed) {
        return res.status(400).json({ error: 'minVisits must be a positive integer' });
      }
      minVisits = parsed;
    }

    const result = await eventRepo.listFrequentVisitorsPaginated({
      partyCode,
      minVisits,
      search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined,
      ...pagination,
    });
    return res.json(result);
  });

  /**
   * @openapi
   * /api/admin/events/{id}:
   *   patch:
   *     summary: Update an event
   *     tags: [Admin]
   *     security:
   *       - BearerAuth: []
   */
  router.patch('/events/:id', eventJsonParser, authenticateAdmin, async (req, res) => {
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

    const body = req.body ?? {};
    const fields = {};
    if ((body.eventName ?? body.name) !== undefined) {
      const val = typeof (body.eventName ?? body.name) === 'string' ? (body.eventName ?? body.name).trim() : '';
      if (!val) return res.status(400).json({ error: 'eventName must be a non-empty string' });
      fields.eventName = val;
    }
    if (body.place !== undefined) {
      const val = typeof body.place === 'string' ? body.place.trim() : '';
      if (!val) return res.status(400).json({ error: 'place must be a non-empty string' });
      fields.place = val;
    }
    if (body.location !== undefined) {
      const val = typeof body.location === 'string' ? body.location.trim() : '';
      if (!val) return res.status(400).json({ error: 'location must be a non-empty string' });
      fields.location = val;
    }
    if (body.eventDate !== undefined) {
      fields.eventDate = typeof body.eventDate === 'string' && body.eventDate.trim() ? body.eventDate.trim() : null;
    }
    if (body.description !== undefined) {
      fields.description = typeof body.description === 'string' && body.description.trim() ? body.description.trim() : null;
    }

    const parsedImage = parseEventImageInput(body);
    if (parsedImage.error) {
      return res.status(400).json({ error: parsedImage.error });
    }
    if (parsedImage.provided) {
      fields.imageData = parsedImage.imageData;
      fields.imageMimeType = parsedImage.imageMimeType;
    }

    const updated = await eventRepo.update(eventId, fields);
    return res.json(updated);
  });

  /**
   * @openapi
   * /api/admin/events/frequent-visitors:
   *   get:
   *     summary: Get voters who frequently visit events (sorted by visit count)
   *     tags: [Admin]
   *     security:
   *       - BearerAuth: []
   */
  router.get('/events/frequent-visitors', authenticateAdmin, async (req, res) => {
    const partyCode = resolveScopedPartyCode(req, res, req.query.partyCode);
    if (partyCode === null) return undefined;

    const pagination = parsePaginationParams(req, res);
    if (!pagination) return undefined;

    let minVisits = 1;
    if (req.query.minVisits !== undefined) {
      const parsed = parsePositiveInt(req.query.minVisits);
      if (!parsed) {
        return res.status(400).json({ error: 'minVisits must be a positive integer' });
      }
      minVisits = parsed;
    }

    const result = await eventRepo.listFrequentVisitorsPaginated({
      partyCode,
      minVisits,
      search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined,
      ...pagination,
    });
    return res.json(result);
  });

  /**
   * @openapi
   * /api/admin/events/{id}:
   *   delete:
   *     summary: Delete an event
   *     tags: [Admin]
   *     security:
   *       - BearerAuth: []
   */
  router.delete('/events/:id', authenticateAdmin, async (req, res) => {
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

    await eventRepo.remove(eventId);
    return res.json({ message: 'Event deleted successfully', id: eventId });
  });

  /**
   * @openapi
   * /api/admin/mismatch-records:
   *   get:
   *     summary: Get voter data mismatch records submitted by field executives
   *     tags: [Admin]
   *     security:
   *       - BearerAuth: []
   */
  router.get('/mismatch-records', authenticateAdmin, async (req, res) => {
    const partyCode = resolveScopedPartyCode(req, res, req.query.partyCode);
    if (partyCode === null) return undefined;

    const pagination = parsePaginationParams(req, res);
    if (!pagination) return undefined;

    let voterId;
    if (req.query.voterId !== undefined) {
      voterId = parsePositiveInt(req.query.voterId);
      if (!voterId) {
        return res.status(400).json({ error: 'voterId must be a positive integer' });
      }
    }

    const result = await voterRepo.listMismatchRecordsPaginated({
      partyCode,
      voterId,
      search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined,
      ...pagination,
    });
    return res.json(result);
  });

  router.get('/assemblies', authenticateAdmin, async (req, res) => {
    const partyCode = resolveScopedPartyCode(req, res, req.query.partyCode);
    if (partyCode === null) return undefined;

    const assemblies = await voterRepo.listAssemblies({
      partyCode,
      search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined,
    });
    return res.json({ data: assemblies });
  });

  router.post('/assemblies', authenticateAdmin, async (req, res) => {
    const body = req.body ?? {};
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const assemblyCode = typeof body.assemblyCode === 'string' ? body.assemblyCode.trim().toUpperCase() : '';
    const assemblyNo = typeof body.assemblyNo === 'string' && body.assemblyNo.trim() ? body.assemblyNo.trim() : null;
    if (!name || !assemblyCode) {
      return res.status(400).json({ error: 'name and assemblyCode are required' });
    }

    const scopedPartyCode = resolveScopedPartyCode(req, res, body.partyCode);
    if (scopedPartyCode === null) return undefined;

    let partyId = req.admin.partyId ?? null;
    if (!partyId && scopedPartyCode) {
      const party = await voterRepo.findPartyByCode(scopedPartyCode);
      if (!party) return res.status(404).json({ error: `Party not found for partyCode ${scopedPartyCode}` });
      partyId = party.id;
    }
    if (!partyId) {
      return res.status(400).json({ error: 'partyCode is required for global admins' });
    }

    const created = await voterRepo.createAssembly({
      partyId,
      assemblyCode,
      assemblyNo,
      name,
      city: typeof body.city === 'string' && body.city.trim() ? body.city.trim() : null,
      state: typeof body.state === 'string' && body.state.trim() ? body.state.trim() : null,
    });
    return res.status(201).json(created);
  });

  router.get('/assemblies/:id', authenticateAdmin, async (req, res) => {
    const assemblyId = parsePositiveInt(req.params.id);
    if (!assemblyId) return res.status(400).json({ error: 'Valid numeric assembly ID is required' });

    const assembly = await voterRepo.findAssemblyById(assemblyId);
    if (!assembly) return res.status(404).json({ error: 'Assembly not found' });
    if (!ensureResourceMatchesActorParty(req, res, assembly.partyCode)) return undefined;

    return res.json(assembly);
  });

  router.post('/assemblies/:id/wards', authenticateAdmin, async (req, res) => {
    const assemblyId = parsePositiveInt(req.params.id);
    if (!assemblyId) return res.status(400).json({ error: 'Valid numeric assembly ID is required' });

    const assembly = await voterRepo.findAssemblyById(assemblyId);
    if (!assembly) return res.status(404).json({ error: 'Assembly not found' });
    if (!ensureResourceMatchesActorParty(req, res, assembly.partyCode)) return undefined;

    const wardNo = typeof req.body?.wardNo === 'string' || typeof req.body?.wardNo === 'number'
      ? String(req.body.wardNo).trim()
      : '';
    const wardName = typeof req.body?.wardName === 'string' ? req.body.wardName.trim() : '';
    const pollingBooth = typeof req.body?.pollingBooth === 'string' && req.body.pollingBooth.trim()
      ? req.body.pollingBooth.trim()
      : `${wardName} Booth`;
    const constituency = typeof req.body?.constituency === 'string' && req.body.constituency.trim()
      ? req.body.constituency.trim()
      : assembly.name;
    const city = typeof req.body?.city === 'string' && req.body.city.trim() ? req.body.city.trim() : (assembly.city || 'Pune');
    const state = typeof req.body?.state === 'string' && req.body.state.trim() ? req.body.state.trim() : (assembly.state || 'Maharashtra');
    const pincode = typeof req.body?.pincode === 'string' && req.body.pincode.trim() ? req.body.pincode.trim() : '411001';

    if (!wardNo || !wardName) {
      return res.status(400).json({ error: 'wardNo and wardName are required' });
    }

    const created = await voterRepo.createWard(assembly.partyCode, {
      wardNo,
      wardName,
      pollingBooth,
      constituency,
      city,
      state,
      pincode,
      assemblyId,
    });
    return res.status(201).json(created);
  });

  function createAdminVisitedVotersHandler(visitType) {
    return async function handleAdminVisitedVoters(req, res) {
      const partyCode = resolveScopedPartyCode(req, res, req.query.partyCode);
      if (partyCode === null) return undefined;

      const pagination = parsePaginationParams(req, res);
      if (!pagination) return undefined;

      const wardNos = normalizeWardList(req.query.wards ?? req.query.wardNo ?? req.query.ward);
      const result = await voterRepo.listVotersByVisitTypePaginated({
        visitType,
        partyCode,
        wardNos,
        search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined,
        ...pagination,
      });
      return res.json(result);
    };
  }

  /**
   * @openapi
   * /api/admin/voters/event-visits:
   *   get:
   *     summary: List voters who have visited at least one event (event_visit_count > 0)
   *     description: Returns paginated voter details for voters with event_visit_count > 0 within the admin's party; voters with count 0 are excluded.
   *     tags: [Admin]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: query
   *         name: wards
   *         schema:
   *           type: string
   *       - in: query
   *         name: search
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
   *           default: 10
   *     responses:
   *       200:
   *         description: Paginated list of voters with event_visit_count > 0
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden for another party
   */
  router.get('/voters/event-visits', authenticateAdmin, createAdminVisitedVotersHandler('event'));

  /**
   * @openapi
   * /api/admin/voters/pr-visits:
   *   get:
   *     summary: List voters who have at least one PR visit (total_pr_visit_count > 0)
   *     description: Returns paginated voter details for voters with total_pr_visit_count > 0 within the admin's party; voters with count 0 are excluded.
   *     tags: [Admin]
   *     security:
   *       - BearerAuth: []
   *     parameters:
   *       - in: query
   *         name: wards
   *         schema:
   *           type: string
   *       - in: query
   *         name: search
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
   *           default: 10
   *     responses:
   *       200:
   *         description: Paginated list of voters with total_pr_visit_count > 0
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden for another party
   * /api/admin/voters/pr-office-visits:
   *   get:
   *     summary: Alias to list voters who have at least one PR visit (total_pr_visit_count > 0)
   *     tags: [Admin]
   *     security:
   *       - BearerAuth: []
   *     responses:
   *       200:
   *         description: Paginated list of voters with total_pr_visit_count > 0
   */
  const handleAdminPrVisits = createAdminVisitedVotersHandler('pr');
  router.get('/voters/pr-visits', authenticateAdmin, handleAdminPrVisits);
  router.get('/voters/pr-office-visits', authenticateAdmin, handleAdminPrVisits);

  return router;
}

export default createAdminRouter();
