import User from '../models/User.js';

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';
let missingKeyWarningLogged = false;

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

export async function sendNotificationEmail(env, recipients, { subject, title, message }, fetchImpl = fetch) {
  if (!env.BREVO_API_KEY) {
    throw new Error('Brevo email notifications are not configured; set BREVO_API_KEY on the backend.');
  }
  const deliver = async (recipient) => {
    const response = await fetchImpl(BREVO_URL, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'api-key': env.BREVO_API_KEY,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        sender: { name: env.BREVO_SENDER_NAME, email: env.BREVO_SENDER_EMAIL },
        to: [{ email: recipient.email, name: recipient.name }],
        subject,
        textContent: `Hello ${recipient.name},\n\n${message}`,
        htmlContent: `<main style="font-family:Arial,sans-serif;line-height:1.6;color:#241824"><h2>${escapeHtml(title)}</h2><p>Hello ${escapeHtml(recipient.name)},</p><p>${escapeHtml(message)}</p><p>— ${escapeHtml(env.BREVO_SENDER_NAME)}</p></main>`,
      }),
    });
    if (!response.ok) throw new Error(`Brevo rejected an email notification (HTTP ${response.status}).`);
  };
  const results = await Promise.allSettled(
    recipients.filter((recipient) => recipient.email).map(deliver),
  );
  const failures = results.filter((result) => result.status === 'rejected');
  if (failures.length) {
    throw new Error(`${failures.length} of ${results.length} email notifications could not be sent: ${failures[0].reason.message}`);
  }
}

export function createEmailNotifier(env, {
  users = User,
  fetchImpl = fetch,
} = {}) {
  return async ({ recipientIds, excludeIds = [], subject, title, message }) => {
    if (!env.BREVO_API_KEY) {
      if (!missingKeyWarningLogged) {
        console.error('Email notifications are disabled; set BREVO_API_KEY on the backend.');
        missingKeyWarningLogged = true;
      }
      return false;
    }
    const filter = { status: 'approved' };
    const ids = {};
    if (recipientIds) ids.$in = [...new Set(recipientIds.map(String))];
    if (excludeIds.length) ids.$nin = [...new Set(excludeIds.map(String))];
    if (Object.keys(ids).length) filter._id = ids;
    const recipients = await users.find(filter).select('email name').lean();
    if (!recipients.length) return;
    await sendNotificationEmail(env, recipients, { subject, title, message }, fetchImpl);
    return true;
  };
}
