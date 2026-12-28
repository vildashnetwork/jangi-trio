# Jangi & Savings Management

## Structure
    mobile/            Expo app (app/ routes, src/{components,features,services,theme})
    backend/src/       config, middleware, models, routes, services (business logic), validators
    backend/test/

## Plan (each phase ends with passing tests)
1. Backend foundation (done)
2. Models, Google token verification, invite/approval, JWT refresh rotation
3. Mobile Google sign-in and biometric unlock (needs an Expo development build, not Expo Go)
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

Mobile app distribution settings live in [mobile/src/config.js](./mobile/src/config.js). Change `apiBaseUrl` there to select the API host before building; do not put secrets in this client-side file. Google sign-in uses the backend authorization-code flow and the current runtime callback: Expo Go uses an `exp://` URL, while installed builds use `jangi://auth/callback`. Configure `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI=https://jangi-trio.onrender.com/api/google/callback`, and `GOOGLE_APP_REDIRECT_URI=jangi://auth/callback` in the backend environment. Add the same Google client ID to `GOOGLE_CLIENT_IDS`. If sign-in starts on a local backend and returns to Render, both must use the same MongoDB database for the one-time login-code exchange. Keep the client secret off the mobile app. Deploy the updated backend to Render before testing; use a development build for stable production-style callbacks and biometric testing.

## Build with EAS
Install and authenticate with EAS, then run:

    cd mobile
    npx eas-cli build:configure
    npx eas-cli build --platform android
    npx eas-cli build --platform ios
