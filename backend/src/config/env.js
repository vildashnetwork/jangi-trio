import { z } from 'zod';

const optionalConfigString = (schema) => z.preprocess(
  (value) => typeof value === 'string' && !value.trim() ? undefined : value,
  schema.optional(),
);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  HOST: z.string().default('0.0.0.0'),
  RENDER_EXTERNAL_URL: z.string().url().optional(),
  MONGODB_URI: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32).optional(),
  GOOGLE_CLIENT_IDS: z.string().default(''),
  GOOGLE_CLIENT_ID: z.string().default(''),
  GOOGLE_CLIENT_SECRET: z.string().default(''),
  GOOGLE_REDIRECT_URI: z.string().default('https://auth.trio.vildashnetwork.com/api/google/callback'),
  GOOGLE_APP_REDIRECT_URI: z.string().default('jangi://auth/callback'),
  BREVO_API_KEY: optionalConfigString(z.string().trim().min(1)),
  BREVO_SENDER_EMAIL: z.string().email().default('wicikimedia@gmail.com'),
  BREVO_SENDER_NAME: z.string().trim().min(1).default('Trio Jangi'),
  PASSWORD_RESET_URL: z.string().trim().min(1).default('jangi://password-reset'),
  GROQ_API_KEY: optionalConfigString(z.string().trim().min(1)),
  GROQ_TRANSCRIPTION_MODEL: z.string().trim().min(1).default('whisper-large-v3-turbo'),
  GROQ_TEXT_MODEL: z.string().trim().min(1).default('openai/gpt-oss-120b'),
  EXPO_ACCESS_TOKEN: z.preprocess(
    (value) => typeof value === 'string' && !value.trim() ? undefined : value,
    z.string().trim().min(1).optional(),
  ),
  WEB_PUSH_VAPID_PUBLIC_KEY: optionalConfigString(z.string().trim().min(80)),
  WEB_PUSH_VAPID_PRIVATE_KEY: optionalConfigString(z.string().trim().min(40)),
  WEB_PUSH_SUBJECT: z.string().trim().min(1).default('mailto:wicikimedia@gmail.com'),
  LIVEKIT_URL: optionalConfigString(z.string().url().refine(
    (value) => /^wss?:\/\//i.test(value),
    'LIVEKIT_URL must use ws:// or wss://.',
  )),
  LIVEKIT_API_KEY: optionalConfigString(z.string().trim().min(1)),
  LIVEKIT_API_SECRET: optionalConfigString(z.string().trim().min(32)),
  CORS_ORIGIN: z.string().default('http://localhost:8081'),
}).superRefine((config, context) => {
  const liveKitSettings = [config.LIVEKIT_URL, config.LIVEKIT_API_KEY, config.LIVEKIT_API_SECRET];
  if (liveKitSettings.some(Boolean) && !liveKitSettings.every(Boolean)) {
    context.addIssue({
      code: 'custom',
      path: ['LIVEKIT_URL'],
      message: 'LIVEKIT_URL, LIVEKIT_API_KEY, and LIVEKIT_API_SECRET must be configured together.',
    });
  }
  const webPushSettings = [config.WEB_PUSH_VAPID_PUBLIC_KEY, config.WEB_PUSH_VAPID_PRIVATE_KEY];
  if (webPushSettings.some(Boolean) && !webPushSettings.every(Boolean)) {
    context.addIssue({
      code: 'custom',
      path: ['WEB_PUSH_VAPID_PUBLIC_KEY'],
      message: 'WEB_PUSH_VAPID_PUBLIC_KEY and WEB_PUSH_VAPID_PRIVATE_KEY must be configured together.',
    });
  }
});

export const loadEnv = (source = process.env) => schema.parse(source);
