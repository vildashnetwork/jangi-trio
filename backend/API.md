# Jangi Management API

Base URL: `/api`

## Authentication

- `GET /auth/google/start?state=<40-char-state>&redirectUri=<app-callback>` — begin server-side Google OAuth. Expo Go uses its runtime `exp://` callback URI.
- `GET /google/callback` — Render callback configured in the Google OAuth client; returns to the app with a one-use code.
- `POST /auth/google/exchange` — exchange the one-use callback code and state for an app session or registration token.
- `POST /auth/google` — legacy identity-token sign-in.
- `POST /auth/register` — complete registration with a short-lived registration token.
- `POST /auth/refresh` — rotate an access token using a refresh token.

Protected routes require `Authorization: Bearer <accessToken>`.

## Core routes

- Jangi: `/jangi/plans`, `/jangi/cycles/current`, `/jangi/dashboard`, `/jangi/cycles`
- Contributions: `GET|POST /contributions`, `POST /contributions/:id/verify`
- Savings: `/savings/dashboard`, `/savings/transactions`, `/savings/assistance`, `/savings/assistance/:id/review`
- Ballots: `/ballots`, `/ballots/:id/conduct`, `/ballots/:id/publish`, `/ballots/:id/lock`
- Payouts: `/payouts`, `/payouts/:id/disburse`
- Meetings: `/meetings`, `PATCH /meetings/:id/minutes`
- Announcements: `/announcements`
- Notifications: `/notifications`, `/notifications/:id/read`
- Admin: `/admin/members`, `/admin/members/:id/approve`, `/admin/plans/:code`, `/admin/settings/:key`, `/admin/audit`
- Reports: `/reports/overview`

## Financial rules

- Monetary values are integer FCFA amounts.
- Contribution verification requires `payments:verify` and cannot be performed by the member who submitted or is receiving the payment.
- Savings mutations and withdrawals require `savings:manage`.
- Assistance approvals require `assistance:review`.
- Ballots must be conducted, published, and locked before payout scheduling.
- Locking and disbursement operations create audit records.

## Environment

Copy `backend/.env.example` to `.env` and configure MongoDB, JWT secrets, Google web OAuth client ID and secret, Google callback URI, and CORS origins. In production, the backend uses Render's `RENDER_EXTERNAL_URL` to ping `/api/health` every 10 minutes with `node-cron`. This is best-effort only; Render can still suspend a free service, so an external uptime monitor or an always-on service plan is needed for reliable availability. If the mobile app starts sign-in against a local backend while Google returns to Render, configure both backends with the same MongoDB database so the one-time login code can be exchanged. The client secret belongs only in the backend environment, never in the mobile app.
