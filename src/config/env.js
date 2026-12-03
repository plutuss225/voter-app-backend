import crypto from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();

const parseIntOrDefault = (value, fallback) => {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isNaN(parsed) ? fallback : parsed;
};

const parseCorsOrigin = (value, nodeEnv) => {
  if (value === undefined || value.trim() === '') {
    return nodeEnv === 'production' ? false : '*';
  }
  const trimmed = value.trim();
  if (trimmed === '*') {
    return '*';
  }
  const origins = trimmed
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  return origins.length > 0 ? origins : false;
};

const parseTrustProxy = (value, fallback) => {
  if (value === undefined || value === '') return fallback;
  if (value === 'true') return true;
  if (value === 'false') return false;
  const num = Number.parseInt(value, 10);
  return Number.isNaN(num) ? value : num;
};

const nodeEnv = process.env.NODE_ENV ?? 'development';
let jwtSecret = process.env.JWT_SECRET?.trim() ?? '';

if (!jwtSecret) {
  if (nodeEnv === 'test') {
    jwtSecret = crypto.randomBytes(32).toString('hex');
  } else {
    throw new Error('JWT_SECRET environment variable must be set');
  }
}

if (nodeEnv === 'production' && jwtSecret.length < 32) {
  throw new Error('JWT_SECRET must be at least 32 characters in production');
}

if (nodeEnv !== 'production' && nodeEnv !== 'test' && jwtSecret.length < 32) {
  console.warn('[SECURITY WARNING] JWT_SECRET should be at least 32 characters long');
}

export const env = {
  host: process.env.HOST ?? '0.0.0.0',
  port: parseIntOrDefault(process.env.PORT, 3000),
  nodeEnv,
  corsOrigin: parseCorsOrigin(process.env.CORS_ORIGIN, nodeEnv),
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY, nodeEnv === 'production' ? 1 : false),
  skipSchemaInit: process.env.SKIP_DB_SCHEMA_INIT === 'true',
  db: {
    host: process.env.DB_HOST ?? 'localhost',
    port: parseIntOrDefault(process.env.DB_PORT, 3306),
    user: process.env.DB_USER ?? '',
    password: process.env.DB_PASSWORD ?? '',
    name: process.env.DB_NAME ?? '',
    connectionLimit: parseIntOrDefault(process.env.DB_CONNECTION_LIMIT, 10),
    ssl: process.env.DB_SSL === 'true',
    sslRejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false',
  },
  jwt: {
    secret: jwtSecret,
    expiresIn: process.env.JWT_EXPIRES_IN?.trim() || '8h',
  },
  rateLimit: {
    windowMs: parseIntOrDefault(process.env.RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000),
    apiMax: parseIntOrDefault(process.env.RATE_LIMIT_API_MAX, 300),
    authMax: parseIntOrDefault(process.env.RATE_LIMIT_AUTH_MAX, 20),
  },
};
