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
    copy .env.example .env
    npm install
    npm run start

Configure Google OAuth client IDs and set `EXPO_PUBLIC_API_URL` to the backend LAN/host URL. Expo Go is sufficient for UI testing; Google authentication and SecureStore biometrics should be validated in an EAS development build.

## Build with EAS
Install and authenticate with EAS, then run:

    cd mobile
    npx eas-cli build:configure
    npx eas-cli build --platform android
    npx eas-cli build --platform ios
