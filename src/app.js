import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env.js';
import { buildSwaggerSpecForRequest } from './config/swagger.js';
import healthRouter from './routes/health.routes.js';
import pollsRouter from './routes/polls.routes.js';
import { createAdminRouter } from './routes/admin.routes.js';
import { createFieldExecutiveRouter } from './routes/fieldExecutive.routes.js';
import { createPartiesRouter } from './routes/parties.routes.js';
import { createBoothsRouter } from './routes/booths.routes.js';
import { createFamiliesRouter, createVotersRouter, createWardsRouter } from './routes/voters.routes.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';

export function createApp({ adminRepo, voterRepo, fieldExecRepo, boothRepo } = {}) {
  const app = express();

  // Allow Swagger UI assets and plain HTTP LAN access without origin-isolation errors.
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginOpenerPolicy: false,
      originAgentCluster: false,
    })
  );
  app.use(cors({ origin: env.corsOrigin }));
  if (env.nodeEnv !== 'test') {
    app.use(morgan('dev'));
  }
  app.use(express.json());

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

  app.use('/api/health', healthRouter);
  app.use('/api/admin', createAdminRouter(adminRepo, voterRepo, fieldExecRepo));
  app.use('/api/field-executives', createFieldExecutiveRouter(fieldExecRepo, voterRepo));
  app.use('/api/parties', createPartiesRouter(voterRepo, adminRepo, fieldExecRepo));
  app.use('/api/booths', createBoothsRouter(boothRepo, adminRepo, fieldExecRepo));
  app.use('/api/wards', createWardsRouter(voterRepo, adminRepo, fieldExecRepo));
  app.use('/api/families', createFamiliesRouter(voterRepo, adminRepo, fieldExecRepo));
  app.use('/api/voters', createVotersRouter(voterRepo, adminRepo, fieldExecRepo));
  app.use('/api/polls', pollsRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export default createApp();
