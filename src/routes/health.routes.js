import { Router } from 'express';
import { testDbConnection } from '../config/db.js';

const router = Router();

/**
 * @openapi
 * /api/health:
 *   get:
 *     summary: Health check
 *     description: Returns service status, database connectivity status, uptime in seconds, and current ISO timestamp.
 *     tags: [Health]
 *     responses:
 *       200:
 *         description: Service is running
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/HealthResponse'
 */
router.get('/', async (_req, res) => {
  let database = 'connected';
  try {
    await testDbConnection();
  } catch {
    database = 'disconnected';
  }

  res.json({
    status: 'ok',
    database,
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
  });
});

/**
 * @openapi
 * /api/health/db:
 *   get:
 *     summary: Database health check
 *     description: Verifies live connectivity to the MySQL/MariaDB database.
 *     tags: [Health]
 *     responses:
 *       200:
 *         description: Database connection is healthy
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/DbHealthResponse'
 *       503:
 *         description: Database connection failed
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.get('/db', async (_req, res) => {
  try {
    await testDbConnection();
    return res.json({
      status: 'ok',
      database: 'connected',
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error('Database health check failed:', err.message);
    return res.status(503).json({
      error: 'Database connection failed',
    });
  }
});

export default router;
