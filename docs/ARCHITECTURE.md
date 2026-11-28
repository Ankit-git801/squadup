# SquadUp architecture

## 1. System overview

```mermaid
flowchart LR
  subgraph Phone["Android / iOS app (Expo native shell)"]
    direction TB
    N1[Biometric lock<br/>token in keystore]
    N2[Native profile + theme]
    N3[QR scanner]
    N4[Push + polling fallback]
    N5[Voice to text]
    N6[Offline cache + offline screen]
    BR{{Typed bridge<br/>shared/bridge.ts}}
    WV[WebView<br/>locked to our origin]
    N1 & N2 & N3 & N5 & N6 --- BR --- WV
  end
  Browser[Desktop / mobile browser] --> WEB
  WV --> WEB[React web app<br/>feed, project, concierge, teams, inbox, dashboard]
  WEB -->|REST + JWT| API
  Phone -->|REST + JWT| API
  subgraph Server["API (stateless Node.js + Express)"]
    direction TB
    API[Routes -> Services -> Repositories]
    AG[Concierge workflow<br/>5 tools, max 3 LLM calls]
    API --> AG
  end
  API --> DB[(PostgreSQL)]
  AG --> DB
  AG -.->|optional| LLM[Claude API]
  API -.-> PUSH[Expo push service] -.-> N4
```

Three deployables, one contract between each pair:

| Boundary | Contract | Where it lives |
|---|---|---|
| Web/mobile ↔ API | REST + JSON, JWT bearer auth, zod-validated input, one error shape | `api/src/modules/*/*.routes.js` |
| Native shell ↔ web page | 10 typed bridge messages | `shared/bridge.ts` (copied into both clients by `npm run sync:bridge`) |
| API ↔ database | SQL migrations | `api/src/db/migrations/` |

## 2. Why hybrid

The slides ask for a native shell with WebView screens. The split used here:

| Native (needs the device) | Web (needs to ship fast and also run in a browser) |
|---|---|
| Sign-in, biometric lock, secure token storage | Project feed, search and filters |
| Profile editing, theme switch | Project page, team QR code, join flow |
| QR scanner (camera) | Concierge UI: trace, match cards, drafts, approval |
| Voice input (speech recogniser) | Teams, inbox, dashboard |
| Push notifications, offline cache, offline screen | |

The same web build is the public website and the content of the WebView. In a browser there is no bridge, so the
web app shows its own login, navigation and profile page; inside the app those are native and the web layer hides
its own (`isNative` in `web/src/lib/native.ts`).

## 3. The bridge

Start-up state is injected before the page loads (`window.__SQUADUP_NATIVE__ = { token, theme }`), so the first
paint is already signed in and themed. After that, messages flow both ways:

| Direction | Message | Purpose |
|---|---|---|
| Native → Web | `AUTH { token }` | Sign-in / sign-out result from the native screens |
| Native → Web | `THEME { mode }` | Native theme switch changed |
| Native → Web | `VOICE_TEXT { text, final }` | Speech recognised on the device |
| Native → Web | `QR_RESULT { teamCode }` | The camera read a team code |
| Native → Web | `NAVIGATE { path }` | A native tab or a notification was tapped |
| Web → Native | `OPEN_SCANNER` | Open the camera scanner |
| Web → Native | `START_VOICE` | Start listening |
| Web → Native | `CACHE_PUT { key, data }` | Save data for the native offline screen |
| Web → Native | `AUTH_EXPIRED` | API rejected the token: sign out |
| Web → Native | `ROUTE { path }` | Route changed: highlight the right native tab |

Both sides validate incoming messages with a runtime guard and ignore anything unknown. The shell only accepts
messages whose page URL is on the configured web origin, and the WebView refuses to navigate anywhere else
(other links open in the system browser).

## 4. API structure

```
api/src
  config.js              environment parsed and validated once at start-up; refuses unsafe production config
  app.js / server.js     Express wiring; graceful shutdown
  db/                    driver adapter (pg | embedded PGlite), migrations, seed
  middleware/            auth (JWT), validate (zod), rate limits, single error handler
  lib/                   AppError, logger, pagination
  modules/
    auth  users  projects  teams  messages  notifications  dashboard
      *.routes.js        HTTP: parse and validate input, call a service, shape the response
      *.service.js       business rules, authorisation, transactions
      *.repo.js          SQL only
    agent/
      workflow.js        the fixed 5-step sequence
      scoring.js         the match score (pure functions)
      tools/             parseGoal, searchCandidates, scoreMatches, draftIntro, suggestRoles
      llm/index.js       the only file that knows about the LLM provider
      agent.service.js   run, approve (the gate), reject, redraft, rescore
```

Rules that keep it easy to reason about:

- **Routes never contain SQL; repositories never contain rules.** A rule such as "only the owner can approve a
  request" lives in exactly one service function.
- **Every write that touches more than one table runs in a transaction**, and repositories accept the transaction
  as an argument, so the same repository code works inside and outside one.
- **Push is sent only after commit.** Services return the notifications they created; the caller delivers them
  after the transaction succeeds, so nobody is notified about something that was rolled back.
- **One error shape.** Code throws `AppError(status, code, message)`; one middleware turns it into JSON.
  Anything else becomes a generic 500 and is logged with its stack.

## 5. The concierge (agentic AI, bounded)

```mermaid
sequenceDiagram
  actor U as User
  participant W as Web / app
  participant A as API (agent.service)
  participant F as Workflow
  participant L as LLM
  participant D as PostgreSQL
  U->>W: "Build my team for a fintech hack (need React + backend + pitch)"
  W->>A: POST /agent/run
  A->>F: runConcierge()
  F->>L: 1. parse_goal (or keyword parser)
  F->>D: 2. search_candidates (SQL by skill)
  F->>F: 3. score_matches (code)
  par
    F->>L: 4. draft_intro (one batched call, or templates)
  and
    F->>L: 5. suggest_roles (or templates)
  end
  A->>D: INSERT agent_proposals (status = pending)
  A-->>W: proposal: matches + why + drafts + role split + trace
  U->>W: edits drafts, swaps a person, taps Approve
  W->>A: POST /agent/proposals/:id/approve
  A->>D: BEGIN, pending -> approved, messages, invites, notifications, COMMIT
  A-->>U: push / notification to each invitee
```

Design decisions, and the question each one answers:

| Decision | Why |
|---|---|
| Fixed order of five tools | The brief says "bounded". Predictable cost (3 LLM calls), predictable latency, easy to demo and to test. |
| The LLM never ranks people | "Why this person?" has an exact answer: four numbers and a formula in `scoring.js`. Same input, same output. |
| The agent has read and draft tools only | It cannot send anything. `approve` is the only code path that writes messages, invites or notifications. |
| `pending → approved` is a conditional UPDATE | A double tap, a retry, or two devices cannot send twice: the second update matches zero rows. |
| Approve only accepts people the proposal offered, one per role | The endpoint cannot be abused to message arbitrary users. |
| LLM output is schema-constrained, then sanitised | Skills are forced into the catalogue, user ids must be ones we supplied, lengths are capped. |
| Candidate free text never reaches the LLM | The model sees a first name reduced to letters, a role title and catalogue skill names only, so a bio or a crafted name saying "ignore instructions" has no path in. |
| Every LLM step has a non-LLM fallback | No key, timeout, refusal or malformed answer: the workflow still completes. The trace says which mode ran. |

### The score

```
score = 0.5 * skill_overlap         matched required skills / required skills
      + 0.2 * availability_overlap  shared free slots / 4, capped at 1 (0.5 if you posted no availability)
      + 0.2 * interest_match        1 if the project's domain is in their interests, else 0
      + 0.1 * experience            (level - 1) / 4
```

Roles are filled in order; each role takes its best-ranked person not already picked; the next two become swap
options. Ties break by name, so results are reproducible.

## 6. Data model

```mermaid
erDiagram
  USERS ||--o{ USER_SKILLS : has
  SKILLS ||--o{ USER_SKILLS : tagged
  USERS ||--o{ AVAILABILITY : posts
  USERS ||--o{ PROJECTS : owns
  PROJECTS ||--o{ PROJECT_ROLES : needs
  PROJECTS ||--|| TEAMS : forms
  TEAMS ||--o{ TEAM_MEMBERS : includes
  USERS ||--o{ TEAM_MEMBERS : joins
  USERS ||--o{ AGENT_PROPOSALS : requests
  AGENT_PROPOSALS ||--o{ MESSAGES : "creates on approval"
  USERS ||--o{ MESSAGES : receives
  USERS ||--o{ NOTIFICATIONS : gets
  USERS ||--o{ DEVICE_TOKENS : registers

  USERS { uuid id PK
          text name
          text email UK
          text password_hash
          text headline
          text bio
          text_array interests
          int experience_level }
  SKILLS { int id PK
           text name UK
           text category }
  USER_SKILLS { uuid user_id FK
                int skill_id FK
                int level }
  AVAILABILITY { uuid user_id FK
                 int day
                 int slot }
  PROJECTS { uuid id PK
             uuid owner_id FK
             text title
             text domain
             text status
             int team_size }
  PROJECT_ROLES { uuid id PK
                  uuid project_id FK
                  text role
                  text_array skills
                  bool filled }
  TEAMS { uuid id PK
          uuid project_id FK
          text join_code UK }
  TEAM_MEMBERS { uuid team_id FK
                 uuid user_id FK
                 text role
                 text status }
  AGENT_PROPOSALS { uuid id PK
                    uuid user_id FK
                    uuid project_id FK
                    text goal
                    jsonb result
                    text status }
  MESSAGES { uuid id PK
             uuid proposal_id FK
             uuid from_id FK
             uuid to_id FK
             text body
             bool ai_drafted }
  NOTIFICATIONS { uuid id PK
                  uuid user_id FK
                  text type
                  jsonb data
                  bool read }
  DEVICE_TOKENS { text token PK
                  uuid user_id FK }
```

Indexes follow the queries: `user_skills(skill_id)` for candidate search, a GIN index on `project_roles.skills`
for the feed's skill filter, `projects(domain, status)` and `projects(created_at)` for the feed,
`teams(join_code)` unique for QR joins, `(user_id, created_at)` on messages, notifications and proposals.

`team_members.status` is a small state machine: `requested → active | declined` (owner decides) and
`invited → active | declined` (invitee decides). Activation takes a row lock on the project
(`SELECT ... FOR UPDATE`), re-counts members, and only then inserts, so a team cannot exceed its size even when
two people scan the QR at the same moment.

## 7. Performance, scalability, security

| | Built | How it grows |
|---|---|---|
| **Performance** | Indexed queries; feed pagination without COUNT (fetch limit + 1); candidate search narrowed in SQL (most matching skills first), ranking in memory on at most 100 rows per role; the two independent LLM steps run in parallel; cached data renders instantly when offline | Redis for feed and skill catalogue; CDN for the web bundle; precomputed skill vectors |
| **Scalability** | Stateless API (JWT, no server sessions): run any number of instances behind a load balancer; connection pool; agent isolated in its own module behind one function | Move agent runs to a queue with workers so slow LLM calls never hold HTTP connections; read replicas; a search or vector index for matching beyond roughly 100k users; rate limits moved to a shared store |
| **Security** | bcrypt password hashes; JWT with pinned algorithm; token in the device keystore, released by biometrics; helmet headers; CORS allow-list (enforced in production config); zod validation on every route; parameterised SQL only; body size limit; rate limits on auth, messaging and the agent; LLM key only on the server; WebView locked to our exact origin, and the token is only injected into a page on that origin; join code visible to team members only; ownership checks in services | Refresh-token rotation and revocation; httpOnly cookies for the browser session; audit log of agent actions; role-based access |
| **AI safety** | Read/draft tools only; human approval gate; idempotent approve; schema-constrained and sanitised output; candidate free text never sent to the model; per-user rate limit; deterministic fallback | Per-user cost budgets; an evaluation set for match quality; weights tuned from invite acceptance |

Known limits, stated plainly: rate limits are in-memory (per instance); the browser session token is in
`localStorage`; there is no email verification or password reset; remote push needs an EAS project id and
Firebase credentials; the biometric lock is enforced by the app rather than bound to the keystore entry; push
delivery is awaited inside the request (a queue is the fix at scale).

## 8. Testing

`api/test` runs against the real Express app and a real (embedded, in-memory) PostgreSQL:

- `scoring.test.js`: the formula, tie-breaks, no person picked twice.
- `parseGoal.test.js`: keyword parser, catalogue sanitising of LLM output, fallback when the LLM fails.
- `agent.test.js`: nothing is sent before approval; approve is idempotent; strangers cannot be messaged;
  one person per role; other users cannot touch a proposal; invites, notifications and push happen only after
  approval; re-weighting reproduces the stored score.
- `teams.test.js`: auth, validation, join by code, team size limit, owner-only decisions, role checks on join
  requests, pending counts hidden from non-owners, deleted accounts get 401, notification polling cursor,
  feed filters.

The web side of the bridge was exercised in headless Chrome with a simulated native shell (17 checks, every
message type). The native shell itself typechecks, passes `expo-doctor` and bundles, but has not been run on a
device; see the README for the exact status.
