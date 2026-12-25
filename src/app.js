import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env.js';
import { buildSwaggerSpecForRequest } from './config/swagger.js';
import healthRouter from './routes/health.routes.js';
import { createAdminRouter } from './routes/admin.routes.js';
import { createFieldExecutiveRouter } from './routes/fieldExecutive.routes.js';
import { createPartiesRouter } from './routes/parties.routes.js';
import { createBoothsRouter } from './routes/booths.routes.js';
import { createEventsRouter } from './routes/events.routes.js';
import { createPollsRouter } from './routes/polls.routes.js';
import { createFamiliesRouter, createVotersRouter, createWardsRouter } from './routes/voters.routes.js';
import { createApiRateLimiter } from './middleware/rateLimiter.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { languageMiddleware } from './utils/i18n.js';

export function createApp({ adminRepo, voterRepo, fieldExecRepo, boothRepo, eventRepo, rateLimit } = {}) {
  const app = express();
  const isProduction = env.nodeEnv === 'production';

  if (env.trustProxy !== false) {
    app.set('trust proxy', env.trustProxy);
  }

  // Use strict Helmet on API routes; relax CSP/COOP only on /api-docs for Swagger UI assets.
  const strictHelmet = helmet();
  const docsHelmet = helmet({
    contentSecurityPolicy: false,
    crossOriginOpenerPolicy: false,
    originAgentCluster: false,
  });
  app.use((req, res, next) => {
    if (req.path.startsWith('/api-docs')) {
      return docsHelmet(req, res, next);
    }
    return isProduction ? strictHelmet(req, res, next) : docsHelmet(req, res, next);
  });
  const capacitorOrigins = ['https://localhost', 'http://localhost', 'capacitor://localhost'];
  const corsOptions = Array.isArray(env.corsOrigin)
    ? {
        origin(origin, callback) {
          if (!origin || env.corsOrigin.includes(origin) || capacitorOrigins.includes(origin)) {
            return callback(null, true);
          }
          return callback(null, false);
        },
        credentials: true,
      }
    : { origin: env.corsOrigin };

  app.use(cors(corsOptions));
  if (env.nodeEnv !== 'test') {
    app.use(morgan(isProduction ? 'combined' : 'dev'));
  }
  app.use(express.json({ limit: '100kb' }));

  if (process.env.DISABLE_SWAGGER !== 'true') {
    app.get('/', (_req, res) => {
      res.redirect('/api-docs');
    });

    app.get('/api-docs.json', (req, res) => {
      res.json(buildSwaggerSpecForRequest(req));
    });

    app.use(
      '/api-docs',
      swaggerUi.serve,
      swaggerUi.setup(null, {
        explorer: true,
        swaggerUrl: '/api-docs.json',
      })
    );
  }

  app.use('/api', createApiRateLimiter(rateLimit?.apiMax, rateLimit?.windowMs));
  app.use('/api', languageMiddleware);
  app.use('/api/health', healthRouter);
  app.use('/api/admin', createAdminRouter(adminRepo, voterRepo, fieldExecRepo, rateLimit, eventRepo));
  const staffRouter = createFieldExecutiveRouter(fieldExecRepo, voterRepo, adminRepo, rateLimit, eventRepo);
  app.use('/api/field-executives', staffRouter);
  app.use('/api/staff', staffRouter);
  app.use('/api/parties', createPartiesRouter(voterRepo, adminRepo, fieldExecRepo));
  app.use('/api/booths', createBoothsRouter(boothRepo, adminRepo, fieldExecRepo));
  app.use('/api/wards', createWardsRouter(voterRepo, adminRepo, fieldExecRepo));
  app.use('/api/families', createFamiliesRouter(voterRepo, adminRepo, fieldExecRepo));
  app.use('/api/voters', createVotersRouter(voterRepo, adminRepo, fieldExecRepo, eventRepo));
  app.use('/api/events', createEventsRouter(adminRepo, fieldExecRepo));
  app.use('/api/polls', createPollsRouter(adminRepo, fieldExecRepo));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export default createApp();
