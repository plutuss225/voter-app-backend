import dotenv from 'dotenv';

dotenv.config();

const parseIntOrDefault = (value, fallback) => {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isNaN(parsed) ? fallback : parsed;
};

const nodeEnv = process.env.NODE_ENV ?? 'development';
const jwtSecret = process.env.JWT_SECRET ?? (nodeEnv === 'production' ? '' : 'dev-only-jwt-secret');

if (nodeEnv === 'production' && !jwtSecret) {
  throw new Error('JWT_SECRET must be set in production');
}

export const env = {
  host: process.env.HOST ?? '0.0.0.0',
  port: parseIntOrDefault(process.env.PORT, 3000),
  nodeEnv,
  corsOrigin: process.env.CORS_ORIGIN ?? '*',
  db: {
    host: process.env.DB_HOST ?? 'localhost',
    port: parseIntOrDefault(process.env.DB_PORT, 3306),
    user: process.env.DB_USER ?? '',
    password: process.env.DB_PASSWORD ?? '',
    name: process.env.DB_NAME ?? '',
    connectionLimit: parseIntOrDefault(process.env.DB_CONNECTION_LIMIT, 10),
  },
  jwt: {
    secret: jwtSecret,
  },
};
