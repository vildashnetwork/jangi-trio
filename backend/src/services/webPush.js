import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const webPush = require('web-push');

export function isWebPushConfigured(env) {
  return Boolean(env.WEB_PUSH_VAPID_PUBLIC_KEY && env.WEB_PUSH_VAPID_PRIVATE_KEY);
}

export async function sendWebPushNotification(subscription, payload, {
  env,
  webPushClient = webPush,
} = {}) {
  if (!isWebPushConfigured(env || {})) {
    throw new Error('Web Push is not configured on this server.');
  }
  webPushClient.setVapidDetails(
    env.WEB_PUSH_SUBJECT,
    env.WEB_PUSH_VAPID_PUBLIC_KEY,
    env.WEB_PUSH_VAPID_PRIVATE_KEY,
  );
  return webPushClient.sendNotification(subscription, JSON.stringify(payload), {
    TTL: 60,
    urgency: 'high',
  });
}
