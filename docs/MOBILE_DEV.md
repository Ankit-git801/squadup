# Building the mobile app against the live backend

The API, web app and database are already deployed and loaded with demo data, so you only need to build the
Expo app. You don't need a database, API keys or the backend running locally.

## Live services

| What | URL |
|---|---|
| API | https://squadup-api-1rk5.onrender.com (health check: `/health`) |
| Web app (also what the app shows inside its WebView) | https://squadup-web-5n1m.onrender.com |

Both run on free plans and sleep when idle. The first request after a quiet spell can take 30 to 60 seconds; open
the web URL once in a browser to wake everything up.

## Demo data

The database is filled by [`api/src/db/seed.js`](../api/src/db/seed.js): 30 skills, 61 students, 16 projects.
The data is deterministic, so the same people and matches appear every time.

| Account | Email | Password |
|---|---|---|
| Demo user (team lead, fintech) | `demo@squadup.app` | `demo1234` |
| Any seeded student | `<firstname>@squadup.app`, e.g. `riya@squadup.app`, `aman@squadup.app` | `demo1234` |

Try the concierge with: *"Build my team for a fintech hack (need React + backend + pitch)"*. It runs on a real
LLM (Groq), and the trace shows "AI" for the language steps.

The live data is shared: anything you create (projects, invites, messages) is visible to everyone using it.

## Run the app

Needs Node.js 22+, Android Studio, and a phone with USB debugging or an emulator. The native features
(biometrics, camera, voice, push) need a **development build**; they don't work in Expo Go.

```bash
git clone https://github.com/swinter-ctrl/squadup.git
cd squadup/mobile
npm install
cp .env.example .env        # already points at the live API and web app
npx expo run:android        # builds and installs the dev build
```

For a shareable APK instead, use EAS Build (needs a free Expo account). The repo has no `eas.json` yet, so run
`npx eas init` and `npx eas build:configure` once, then `npx eas build -p android --profile preview`.

## Where things are

| Path | What |
|---|---|
| `mobile/src/Shell.tsx` | Native shell: tabs, WebView, bridge wiring |
| `mobile/src/screens/` | Native screens: login, biometric lock, profile, offline |
| `mobile/src/components/ScannerModal.tsx` | QR scanner (camera) |
| `mobile/src/native/` | Biometrics, offline cache, notifications, voice |
| `mobile/src/bridge.ts` | Typed messages between the native shell and the web page (copied from `shared/bridge.ts` by `npm run sync:bridge`; edit the shared copy) |
| `mobile/src/config.ts` | Reads the two `EXPO_PUBLIC_*` URLs |
| `docs/ARCHITECTURE.md` | How the app, web layer and API fit together |
| `docs/PLAN.md` section 11 | Demo script |

Push notifications fall back to polling unless the app has an EAS project id and Firebase credentials; the
profile screen shows which mode is active.
