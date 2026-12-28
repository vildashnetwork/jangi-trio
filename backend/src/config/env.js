import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  HOST: z.string().default('0.0.0.0'),
  MONGODB_URI: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32).optional(),
  GOOGLE_CLIENT_IDS: z.string().default(''),
  CORS_ORIGIN: z.string().default('http://localhost:8081'),
});

export const loadEnv = (source = process.env) => schema.parse(source);
