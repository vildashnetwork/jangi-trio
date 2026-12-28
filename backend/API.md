# Jangi Management API

Base URL: `/api`

## Authentication

- `POST /auth/google` — verify a Google identity token and identify or create a member.
- `POST /auth/register` — complete registration with a verified Google identity token.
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

Copy `backend/.env.example` to `.env` and configure MongoDB, JWT secrets, Google client IDs, and CORS origins.
