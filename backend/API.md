# Jangi Management API

Base URL: `/api`

## Authentication

- `GET /auth/google/start?state=<40-char-state>&redirectUri=<app-callback>` — begin server-side Google OAuth. Expo Go uses its runtime `exp://` callback URI.
- `GET /google/callback` — Render callback configured in the Google OAuth client; returns to the app with a one-use code.
- `POST /auth/google/exchange` — exchange the one-use callback code and state for an app session or registration token.
- `POST /auth/google` — legacy identity-token sign-in.
- `POST /auth/register` — complete registration with a short-lived registration token.
- `POST /auth/refresh` — rotate an access token using a refresh token.
- `GET /auth/me` — return the signed-in member's current public profile and roles.

Protected routes require `Authorization: Bearer <accessToken>`.

## Core routes

- Jangi: `/jangi/plans`, `/jangi/cycles/current`, `/jangi/dashboard`, `/jangi/cycles`
- Contributions: `GET|POST /contributions`, `GET /contributions?cycleId=<id>` for cycle payment history, `POST /contributions/:id/verify`
- Savings: `GET /savings/dashboard`, `POST /savings/transactions`, `GET /savings/admin`, `POST /savings/transactions/:id/review`, `POST /savings/payouts`, `/savings/assistance`, `/savings/assistance/:id/review`
- Ballots: `/ballots`, `/ballots/:id/conduct`, `/ballots/:id/publish`, `/ballots/:id/lock`
- Payouts: `/payouts`, `/payouts/:id/confirm-receipt`, `/payouts/:id/disburse`
- Gallery: `GET /gallery?before=<postId>`, `POST /gallery`, `PATCH|DELETE /gallery/:postId`
- Community chat: `GET /chat/members`, `GET /chat/messages?before=<messageId>`, `GET /chat/media?before=<messageId>`, `POST /chat/link-preview`, `POST /chat/calls/token`
- Meetings: `/meetings`, `PATCH /meetings/:id/minutes`
- Announcements: `/announcements`
- Notifications: `/notifications`, `/notifications/:id/read`, `PUT|DELETE /notifications/push-token`, `POST /notifications/push-test`
- Admin: `GET /admin/members?status=pending`, `POST /admin/members/:id/approve`, `/admin/plans/:code`, `/admin/settings/:key`, `/admin/audit`
- Reports: `/reports/overview`

## Jangi cycles and payout draws

- Full/Half membership plans can be selected during registration even when no cycle exists. The backend provisions missing default plans without replacing admin-edited rates; the selected plan is shown on the member's Home screen. The plan does not reserve a payout position.
- `GET /jangi/cycles` lists cycles and draw results to approved members, with the admin-selected cycle marked `isCurrent`.
- `PUT /jangi/cycles/:id/select` sets the member-facing Jangi shown on Home and the Jangi tab (president administrator only); planned and active cycles may be selected.
- `POST /jangi/cycles` creates a future six-month cycle and automatically adds its creator to the participant roster (president administrator only).
- `PATCH /jangi/cycles/:id` edits the name and/or dates of a planned or active cycle (president administrator only). Dates are locked after draws, draw resets, payments, payouts, or ballots exist; active-cycle dates must continue to include today.
- `DELETE /jangi/cycles/:id` deletes a planned or active cycle only when it has no draws, draw history, payments, payouts, or ballots (president administrator only).
- `GET /jangi/eligible-members`, `PUT /jangi/cycles/:id/participants`, and `POST /jangi/cycles/:id/lock-roster` manage the approved-member roster (president administrator only).
- `POST /jangi/cycles/:id/join-as-creator` lets the cycle's creator add themselves before the first draw or payout, to repair older rosters (president administrator only).
- `POST /jangi/cycles/:id/draw` assigns the caller's provisional payout position after the cycle is active and its roster is locked.
- `POST /jangi/cycles/:id/draw/keep` finalizes the caller's first position.
- `POST /jangi/cycles/:id/draw/reroll` uses the caller's one optional second attempt. It assigns a different unoccupied position and finalizes it; when no unoccupied position remains, the first position remains provisional for the member to keep.
- `POST /jangi/cycles/:id/reset-draws` resets an existing legacy draw round for the admin-selected active cycle, preserving the old positions in draw history (president administrator only). Resets are blocked after a payout or ballot exists.
- `POST /jangi/cycles/:id/activate` activates a scheduled cycle after its start date and after its roster is locked (president administrator only).
- Only the president administrator can create a six-month cycle, add approved members with a Jangi plan, lock its roster, and activate it.
- Activating a cycle schedules the next six-month cycle to begin on the current cycle's end date unless another planned or active cycle already covers that period; the administrator triggering activation is added to the new cycle's roster.
- Approved members can view the admin-selected planned or active cycle. Contributions and draws are only accepted for that selected cycle, and remain unavailable until it is active; only a member on its locked roster can draw.
- Each member gets a provisional position and may keep it or use exactly one reroll. Rerolls can only take an unoccupied position; the initial draw and reroll use server-side cryptographic randomness, and unique position assignment is protected against concurrent requests. Draw and keep actions are audited.
- Draw positions are the payout order. Submitted contributions still require the existing admin verification flow before they count as confirmed.
- Admins can view a cycle's contribution records, amounts, dates, references, review status, and verifier in the control room.
- `POST /payouts` can schedule a finalized Jangi draw position with an amount and date; Jangi payouts must be scheduled in position order, starting at position 1. A locked-ballot payout remains supported. `GET /payouts?cycleId=<id>` returns that cycle's schedule.
- Members see their scheduled payouts on Home. `POST /payouts/:id/confirm-receipt` lets only the recipient acknowledge funds received on or after the scheduled date.
- `POST /payouts/:id/disburse` requires the recipient's acknowledgement and records an admin confirmation with a transfer reference. Only after admin confirmation does the next Jangi position unlock for scheduling.

## Financial rules

- Monetary values are integer FCFA amounts.
- Contribution verification requires `payments:verify`; an administrator who is also a Jangi member may verify their own contribution.
- Gallery posts are available to all approved members. Authenticated members can post albums of up to 10 Cloudinary-hosted images/videos with an optional caption and soundtrack; owners can edit an album's caption/media or delete the album. Old single-media posts remain supported. Albums are returned newest-first in pages of 24.
- The member lounge is one shared group chat for approved members. `GET /chat/members` returns the approved-member directory with public profile fields only. `GET /chat/messages` returns up to 50 messages in chronological order; use the returned `nextCursor` as `before` to load older messages. Message read receipts include the reader IDs and first-read timestamps when available. `GET /chat/media` returns paged images/videos from visible, undeleted messages, newest-first, with the sender and message timestamp. `POST /chat/link-preview` accepts `{ "url": "<http-or-https-url>" }` and returns Open Graph metadata when available; the service blocks private/reserved IP addresses, non-standard ports, and unsafe redirects. The Socket.IO `/chat` namespace requires an access token in the connection `auth` object. Clients emit `chat:message` (up to 2,000 text characters, five Cloudinary images/videos, or a poll), `chat:typing`, and `chat:activity`; supported actions include reply previews, reactions, poll voting/closing, read receipts, delete-for-me/delete-for-everyone, and group-call signaling (`chat:call:start`, `chat:call:join`, `chat:call:leave`, and `chat:call:end`). Group calls are limited to three approved members. `POST /chat/calls/token` accepts `{ "roomName": "<active-room>" }` and returns a short-lived participant token only to a member currently admitted to that active call. Configure `LIVEKIT_URL`, `LIVEKIT_API_KEY`, and `LIVEKIT_API_SECRET` on the backend; the secret is never returned to the app. A self-hosted LiveKit SFU provides WebRTC signaling, STUN, and embedded TURN relay. See [LiveKit deployment](./LIVEKIT.md). The server broadcasts message updates, presence, typing, read receipts, and call state.
- `PUT /notifications/push-token` registers the authenticated member's Expo device token (`token`, `platform`); `DELETE /notifications/push-token` removes only that member's token. `POST /notifications/push-test` sends a test notification to the member's registered devices. New group messages create in-app notifications and are sent through Expo Push Service to members who are not currently viewing the chat. The backend checks Expo delivery receipts and removes unregistered device tokens.
- Members submit savings deposits through `POST /savings/transactions`; submissions remain pending and do not increase the balance until an administrator with `savings:manage` confirms them through `/savings/transactions/:id/review`.
- Administrators with `savings:manage` can monitor approved members at `GET /savings/admin` and record a savings payout through `POST /savings/payouts`. The payout must not exceed the member’s available balance and is debited atomically when recorded.
- Assistance approvals require `assistance:review`.
- Jangi payout scheduling and disbursement follow finalized draw positions sequentially. Recipient acknowledgement and admin confirmation are both required before advancing; the legacy locked-ballot flow remains supported.
- Locking and disbursement operations create audit records.

## Environment

Copy `backend/.env.example` to `.env` and configure MongoDB, JWT secrets, Google web OAuth client ID and secret, Google callback URI, and CORS origins. `EXPO_ACCESS_TOKEN` is optional and can be set to enable Expo Push Service access-token authentication. Remote notifications require Android FCM v1 credentials or iOS APNs credentials in the EAS project and an installed development/production build; Expo Go does not support remote push. In production, the backend uses Render's `RENDER_EXTERNAL_URL` to ping `/api/health` every 10 minutes with `node-cron`. This is best-effort only; Render can still suspend a free service, so an external uptime monitor or an always-on service plan is needed for reliable availability. If the mobile app starts sign-in against a local backend while Google returns to Render, configure both backends with the same MongoDB database so the one-time login code can be exchanged. The client secret belongs only in the backend environment, never in the mobile app.
