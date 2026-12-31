# Jangi & Savings Management

## Structure
    mobile/            Expo app (app/ routes, src/{components,features,services,theme})
    backend/src/       config, middleware, models, routes, services (business logic), validators
    backend/test/

## Plan (each phase ends with passing tests)
1. Backend foundation (done)
2. Models, Google token verification, invite/approval, JWT refresh rotation
3. Mobile Google and email/password sign-in, plus biometric unlock (needs an Expo development build, not Expo Go)
4. Onboarding, registration, plan choice
5. Jangi and contributions (submitted -> confirmed by a different person)
6. Savings and assistance: separate append-only ledgers per fund, MongoDB transactions
7. Ballot (secure random, locked, audited) and payouts
8. Admin, meetings, notifications, PDF/Excel reports
9. Connect all screens
10. Security, Android and iOS testing, EAS Build, deployment

## Run the backend
    cd backend
    copy .env.example .env
    npm install
    npm test
    npm run dev
MongoDB must be a replica set (Atlas is one) so transactions work.

The backend listens on all network interfaces by default. On Windows, allow port `4000` through the firewall, then access it from mobile devices on the same Wi-Fi network:

    netsh advfirewall firewall add rule name="Jangi Backend" dir=in action=allow protocol=TCP localport=4000
    http://192.168.1.154:4000/api/health

## Run the mobile app
    cd mobile
    npm install
    npm run start

Google sign-in uses the backend authorization-code flow. Set `GOOGLE_REDIRECT_URI=https://auth.trio.vildashnetwork.com/api/google/callback` and register that exact URL as an authorized redirect URI in Google Cloud. Set `GOOGLE_APP_REDIRECT_URI=jangi://auth/callback` for installed mobile builds, and include the web app origin in `CORS_ORIGIN`; its `/auth/callback` URI is then allowed automatically. Expo Go callbacks on local/private-network hosts are also supported. Add the same Google client ID to `GOOGLE_CLIENT_IDS`. Keep the client secret off the client app.

The onboarding screen also supports email/password registration and sign-in. The first account receives the `president_admin` role, full permissions, and automatic approval; the backend records this claim once and promotes the oldest existing account at startup if no admin has been assigned yet. **The first-signup rule is an open race on a public service, so make sure your intended account signs in first.** Other new members still submit their phone number and plan and wait for administrator approval. Existing Google members can add an email password from Profile after signing in with Google. Passwords are stored as scrypt hashes and email auth is rate-limited. No email sender is configured, so email verification and self-service password reset are not available; email-only members who lose their password will need administrator assistance. The backend updates the Google-subject unique index to sparse on startup so email-only users can be stored safely. Deploy the updated backend to Render before testing; use a development build for stable production-style callbacks and biometric testing.

## Build with EAS
Install and authenticate with EAS, then run:

    cd mobile
    npx eas-cli build:configure
    npx eas-cli build --platform android --profile preview
    npx eas-cli build --platform ios
