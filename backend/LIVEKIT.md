# Group video calls

The chat uses LiveKit as a three-participant SFU. LiveKit is open-source and includes STUN/ICE connectivity plus an authenticated TURN relay, so the app does not depend on shared public TURN credentials. The server software is free; a publicly reachable host and its bandwidth may cost money.

## Deploy the LiveKit server

1. Provide a Linux host with a public IPv4 address, Docker Compose, and DNS A records for `livekit.example.com` and `turn.example.com`.
2. Copy `deploy/livekit/.env.example` to `deploy/livekit/.env`. Set the two domain names, a unique API key, and a cryptographically random API secret of at least 32 characters (for example, generate the secret with `openssl rand -hex 32`). Keep `.env` private.
3. Obtain a trusted TLS certificate for the TURN name and place its `fullchain.pem` and `privkey.pem` in `LIVEKIT_CERT_DIR`. Caddy in the Compose file obtains and renews the signaling certificate for `LIVEKIT_DOMAIN`, and proxies its WebSocket/HTTP traffic to LiveKit on port 7880.
4. Start from `backend/deploy/livekit` with `docker compose --env-file .env up -d`. Allow inbound TCP 80/443 for Caddy, TCP 7881, TCP 5349, UDP 3478, and UDP 30000-40000 plus 50000-60000 in both host and provider firewalls. The LiveKit service uses host networking so it can advertise and receive its public media ports.
5. Configure the backend with the same API key and secret and `LIVEKIT_URL=wss://livekit.example.com`. All three backend values are required together. Never put the API secret in the mobile app.

The `LIVEKIT_CONFIG` in the Compose file enables LiveKit's embedded TURN over UDP and TLS, its TCP ICE fallback, and public-IP discovery via STUN. LiveKit clients use Google's public STUN service by default. TURN/TLS requires the certificate files above. LiveKit supplies per-participant, time-limited relay credentials after signaling authentication; do not substitute a public demo TURN server or hard-code shared relay credentials.

The chat's active-call admission state is held in the backend process. Run one backend instance for the chat until call state is moved to a shared store; deploying multiple API replicas without shared state can prevent participants from receiving valid room tokens.

## Build and run the mobile app

The chat continues to work in Expo Go, but its native WebRTC module is not present there, so video calls require a development or production native build. Expo Go displays a build-required message when someone opens a call. After configuring the backend, create and install a build, for example:

```powershell
npx expo run:android
```

For iOS, use `npx expo run:ios` on macOS or create an EAS iOS build. Then start Metro with `npx expo start --dev-client`. Rebuild after changing native dependencies or permissions. The web chat intentionally reports that video calls require the native app.

The client publishes 720p camera video and uses adaptive streaming and dynacast to reduce bandwidth for the three-person room. Actual quality depends on device cameras, network conditions, host capacity, and available bandwidth.
