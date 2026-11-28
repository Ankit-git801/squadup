# SquadUp

Team builder and skill match for students, with an agentic AI concierge.
A hybrid mobile app (native shell + WebView) and a web app that share one web codebase and one API.

Built for the Microland hackathon challenge, scenario "Team Builder + Skill Match".

| Projects feed | Concierge: explained match |
|---|---|
| ![Feed](docs/screenshots/feed.png) | ![Match](docs/screenshots/concierge-match.png) |

```
squadup/
  api/      Node.js + Express REST API, PostgreSQL, the concierge agent
  web/      React + Vite web app (runs in a browser and inside the app's WebView)
  mobile/   Expo (React Native) shell: biometrics, QR scanner, voice, push, offline, native profile
  shared/   bridge.ts, the typed contract between the native shell and the web layer
  docs/     ARCHITECTURE.md (diagrams, decisions, scaling, security), PLAN.md
```

## Run it locally (about two minutes)

Needs Node.js 22 or newer. No database to install: the API uses an embedded Postgres for local development.

```bash
npm run setup        # installs api, web and mobile, then seeds demo data
npm run api          # terminal 1: API on http://localhost:4000
npm run web          # terminal 2: web app on http://localhost:5173
```

Open http://localhost:5173 and press **Use the demo account** (`demo@squadup.app` / `demo1234`; every seeded
student uses the same password, for example `riya@squadup.app`).

`npm run seed` resets the demo data at any time, including while the API is running (the running API reseeds
itself). After a reset, signed-in browsers are signed out, because the accounts are recreated.
`npm test` runs the API tests and typechecks both clients.

### The AI concierge without an API key

With no `ANTHROPIC_API_KEY`, the concierge runs in **fallback mode**: a keyword parser and message templates
replace the three LLM steps, and matching is unaffected because it never used the LLM. To use the LLM, put
`ANTHROPIC_API_KEY=...` in `api/.env` (see `api/.env.example`) and restart the API. The trace on the concierge
screen shows, per step, whether it ran as code, AI or rules.

## Run the mobile app

The native features (biometrics, camera, speech, push) need a **development build**; they do not run in Expo Go.

```bash
cd mobile
cp .env.example .env     # set EXPO_PUBLIC_API_URL and EXPO_PUBLIC_WEB_URL (LAN address or deployed URLs)
npx expo run:android     # builds and installs the dev build (needs Android Studio + a phone or emulator)
```

A phone cannot reach `localhost` on your computer. Either use your computer's LAN address (start the web app
with `npm run web`, which listens on all interfaces) or deploy the API and web app and use those URLs.

Remote push needs two things the repo cannot contain: an EAS project id (`npx eas init`) and, on Android, Firebase
credentials (`google-services.json`, see the Expo push notification setup guide). Without them the app uses the
built-in fallback: it polls for new notifications while open, and when reopened, and shows them as local
notifications. The profile screen says which mode is active.

## Deploy

| Part | Where | Notes |
|---|---|---|
| API + database | Render (`render.yaml`), or any Node host / the `api/Dockerfile` | Set `DATABASE_URL`, `JWT_SECRET`, `CORS_ORIGINS`. Migrations run on boot. For demo data run `npm run seed -- --force` once from `api/` with the production `DATABASE_URL` set. |
| Web | Vercel or Netlify, root `web/` | Build `npm run build`, output `dist`. Set `VITE_API_URL` to the API URL. SPA rewrites are included. |
| Mobile | `npx expo run:android`, or `eas build` | Set the two `EXPO_PUBLIC_*` URLs to the deployed API and web app. |

## What has been verified, and what has not

| Area | Status |
|---|---|
| API | 37 automated tests pass (scoring, goal parsing, approval gate, teams, auth, validation) against a real embedded Postgres |
| Web | Typechecks, production build succeeds, full demo flow exercised in headless Chrome at desktop and phone width, light and dark |
| Bridge (web side) | 17 checks pass in headless Chrome with a simulated native shell (auth, theme, voice text, QR result, navigation, cache, expired token) |
| Mobile | Typechecks, `expo-doctor` passes 20/20, Android JS bundle exports. **Not yet run on a device or emulator** (none was available on the build machine). Do the device checks in `docs/PLAN.md` section 2 before the demo. |
| LLM mode | Written against the current Anthropic SDK; the three structured-output schemas convert correctly offline, and the handling of model answers (sanitising, fallback) is tested with a stubbed model. **The real API call has never been made** (no key on the build machine). A failed call falls back to rules silently, so with a key set, check the concierge trace shows "AI" and watch the API log for `llm_call_failed`. |
| Hosted Postgres | Same SQL runs on the embedded Postgres used in tests. **Not run against a hosted database.** |

## Demo script

See `docs/PLAN.md` section 11. Short version: sign in → browse and filter projects → open a project →
concierge: speak or type "Build my team for a fintech hack (need React + backend + pitch)" → review the matches
and the "why" → edit a draft, swap a person → approve → open the new project, show the QR → sign in as an
invitee in another browser to accept → dashboard.
