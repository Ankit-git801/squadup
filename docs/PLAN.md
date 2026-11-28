# Microland Hackathon Plan: SquadUp (Team Builder + Skill Match)

> **Status:** built. The code is in `squadup/` (see its `README.md` and `docs/ARCHITECTURE.md`). This plan has been updated to match the build. The UI is neobrutalist.

## 1. Which project, and why

**Pick: Team Builder + Skill Match with an agentic AI concierge.**

| | Team Builder | Medicine Companion |
|---|---|---|
| Domain knowledge needed | None. You are the target user. | Medical. Judges will ask where drug interaction data comes from and what happens when the AI is wrong. |
| Core logic | A skill-overlap score you can write on a whiteboard | Dose schedules, drug conflicts, liability |
| "User approves before action" | Natural: "Send this intro message?" | Awkward: the AI is giving health advice either way |
| Sample data | Easy to generate (students, skills, projects) | Needs a credible medicine and interaction dataset |
| Native features fit | Good (biometric, QR join, push on invite) | Slightly better (reminders are the product) |

Medicine Companion has the more emotional pitch, but every hard question about it is one you cannot answer well in 24 hours. Team Builder has no question you cannot answer.

**The one idea that makes this defensible:** the LLM never decides who matches. A plain scoring function in code ranks people. The LLM only (a) turns the user's sentence into a structured requirement and (b) writes the messages and role split. So every "why did it pick this person?" has an exact, non-AI answer.

## 2. Assumptions (change these first if wrong)

- Team of 4. If 3, merge the Backend and AI roles.
- Stack below is a default chosen for speed and for being easy to explain. Swap any piece for what the team already knows; the architecture does not change.
- Android is the demo platform (no Mac or Apple developer account needed for a device build).

| Layer | Choice | Why |
|---|---|---|
| Native shell | React Native with Expo (development build) | One language (JS/TS) across the whole stack |
| Web layer | React + Vite, hosted on its own URL | The same build is the "web app" and the WebView content |
| Backend | Node.js + Express, REST | Simple, stateless, everyone can read it |
| Database | PostgreSQL (hosted free tier in production; embedded Postgres for local dev and tests) | Relational data, easy schema diagram, real indexes |
| LLM | Claude via the Anthropic SDK, structured outputs | Kept behind one file (`agent/llm/index.js`) so it can be swapped; with no key the agent runs on rules |
| Hosting | Free tier for API (Render / Cloud Run) and web (Vercel / Netlify) | Slides allow any free hosting |

**Verify before hour 0 (do not trust memory on these):**

1. Push notifications and native speech recognition likely need an Expo **development build**, not Expo Go. Build the dev APK the night before and confirm it installs on the demo phone.
2. Speech recognition inside an Android WebView is unreliable. Plan on doing voice in the **native** layer and passing the text to the web layer.
3. Free-tier limits and cold-start times for the chosen host and LLM. Have a second LLM API key ready.
4. Biometric prompt works on the actual demo phone (a fingerprint must be enrolled).

## 3. Requirement traceability

Every line from the slides, and where it is satisfied. Use this as the final checklist.

| Slide requirement | Where it lives | Priority |
|---|---|---|
| Hybrid architecture: native shell + WebView | Expo app with native tabs; Feed/Projects/Concierge are WebView screens | MVP |
| Native: profile | Native Profile screen (name, skills, availability) | MVP |
| Native: light/dark theme | Native toggle; theme pushed to WebView over the bridge | MVP |
| Native: biometric login | `expo-local-authentication` unlocks the stored token | MVP |
| Native: offline cache | Last feed + own profile + my teams cached on device; shown on a **native** offline screen (the WebView cannot load without network) | MVP |
| Native: push notifications | Notify on "you were invited" and "request accepted". Remote push needs an EAS project id and Firebase credentials you add; until then the built-in fallback runs: poll while open and on foreground, then fire a local notification | MVP |
| Native: QR to join team | Team page shows QR; native scanner joins the team | MVP |
| Web: feed, filters, project pages, forms, dashboard | React web app | MVP |
| Agentic AI: goal + context, completes 1–2 tasks with app tools | Concierge: find matches, draft intros, suggest role split | MVP |
| Trust & control: shows "why", user approves | Score breakdown per match; nothing is sent until user taps Approve | MVP |
| Voice input via mobile | Native mic button on Concierge screen; transcript fills the goal box | MVP |
| Backend with database | Express API + Postgres | MVP |
| Live demo of mobile **and** web | Same web build opened in a laptop browser and in the app | MVP |
| App + database architecture diagram | Sections 4 and 5 of this file | MVP |
| Performance, scalability, security answer | Section 8 | MVP |
| Public GitHub repo, team-name folder | Monorepo: `/<team-name>/{mobile,web,api}` | MVP |

## 4. Architecture

```mermaid
flowchart LR
  subgraph Phone["Android app (Expo native shell)"]
    N1[Biometric login]
    N2[Native Profile + Theme]
    N3[QR scanner]
    N4[Push notifications]
    N5[Voice to text]
    N6[Offline cache]
    WV[WebView]
    BR{{JS bridge}}
    N1 & N2 & N3 & N5 --- BR --- WV
  end
  Browser[Laptop browser] --> WEB
  WV --> WEB[React web app<br/>feed, filters, projects, concierge UI]
  WEB --> API[Express REST API<br/>stateless, JWT]
  Phone --> API
  API --> DB[(PostgreSQL)]
  API --> AG[Agent service<br/>bounded 5-tool workflow]
  AG --> LLM[LLM API]
  AG --> DB
  API --> PUSH[Push service] --> N4
```

### The bridge (native ↔ web)

Ten typed messages, defined once in `shared/bridge.ts` and compiled into both clients. This is the part judges ask about in a hybrid app, so keep it tiny and know it by heart. Start-up state (token, theme) is injected before the page loads; after that:

| Direction | Message | Purpose |
|---|---|---|
| Native → Web | `AUTH {token}` | Web layer reuses the native login; no second login |
| Native → Web | `THEME {mode}` | Light/dark stays in sync |
| Native → Web | `VOICE_TEXT {text, final}` | Transcript goes into the concierge input |
| Native → Web | `QR_RESULT {teamCode}` | Web joins the team and opens it |
| Native → Web | `NAVIGATE {path}` | A native tab or a notification was tapped |
| Web → Native | `OPEN_SCANNER`, `START_VOICE` | Web buttons trigger native features |
| Web → Native | `CACHE_PUT {key, data}` | Web hands the last feed, teams and profile to the native cache |
| Web → Native | `AUTH_EXPIRED` | The API rejected the token: sign out natively |
| Web → Native | `ROUTE {path}` | Lets the native tab bar highlight the right tab |

**Offline:** the web layer is served from a remote URL, so it cannot load without a network. The shell watches connectivity; when offline it swaps the WebView for a simple native list that renders the cached feed, profile and teams (saved earlier through `CACHE_PUT`) under an "Offline, showing saved data" banner. When the network returns it swaps back.

When the web app runs in a normal browser there is no bridge, so it falls back to its own login form and hides the scanner and mic buttons. One `isNative` flag controls this.

### The agent

One endpoint: `POST /agent/run {goal, projectId?}`. It is a **bounded workflow**: the five tools below run in a fixed order, at most once each, with one allowed retry of search (relaxed filters) if a role gets no candidates. Be upfront about this. The slide asks for "agentic AI (bounded)", and a fixed order is what makes it predictable, cheap and safe to demo. The agentic part is that it takes a goal in plain language, uses app tools to act on real data, and produces a multi-part result that changes app state once approved.

| Tool | What it does | Uses LLM? |
|---|---|---|
| `parse_goal` | "fintech hack, need React + backend + pitch" → `{domain, roles:[{role, skills}]}` | Yes |
| `search_candidates` | SQL: everyone who has at least one needed skill (availability is scored in the next step) | No |
| `score_matches` | Ranks candidates per role with a visible breakdown | No |
| `draft_intro` | Writes a short personal message for every chosen candidate in one batched call | Yes |
| `suggest_roles` | Role split + 3 next steps for the formed team | Yes |

**Score (the answer to "why this person?"):**

```
score = 0.5 * skill_overlap        // required skills they have / required skills
      + 0.2 * availability_overlap // shared free slots / 4, capped at 1
      + 0.2 * interest_match       // domain tag match (fintech, health, ...)
      + 0.1 * experience_level     // normalised 0–1
```

Each match card shows these four numbers and the matched skills. Weights are constants in one file.

**Approval gate:** the agent returns a *proposal* (matches, drafts, role split) saved with status `pending`. The user can edit drafts, remove people, then tap Approve. Only `POST /agent/proposals/:id/approve` creates messages and invites and triggers push. The agent has no tool that sends anything.

**Guardrails:** fixed step list (3 LLM calls per run), per-user rate limit, LLM output constrained to a JSON schema and then sanitised (skills forced into the catalogue, ids must be ones we supplied), approve only accepts people the proposal offered, approve is idempotent, and a non-LLM fallback (keyword parser + template messages) so the demo still works if the LLM API is down.

## 5. Database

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
  AGENT_PROPOSALS ||--o{ MESSAGES : creates_on_approval
  USERS ||--o{ MESSAGES : receives
  USERS ||--o{ DEVICE_TOKENS : registers
  USERS ||--o{ NOTIFICATIONS : gets

  USERS { uuid id PK
          text name
          text email
          text password_hash
          text bio
          text interests
          int experience_level }
  SKILLS { int id PK
           text name }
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
             text description
             text status }
  PROJECT_ROLES { uuid id PK
                  uuid project_id FK
                  text role
                  text skills
                  bool filled }
  TEAMS { uuid id PK
          uuid project_id FK
          text join_code }
  TEAM_MEMBERS { uuid team_id FK
                 uuid user_id FK
                 text role
                 text status }
  AGENT_PROPOSALS { uuid id PK
                    uuid user_id FK
                    text goal
                    jsonb result
                    text status }
  MESSAGES { uuid id PK
             uuid proposal_id FK
             uuid from_id FK
             uuid to_id FK
             text body
             bool ai_drafted }
  DEVICE_TOKENS { uuid user_id FK
                  text token }
  NOTIFICATIONS { uuid id PK
                  uuid user_id FK
                  text type
                  jsonb data
                  bool read }
```

Indexes: `user_skills(skill_id)`, `availability(day, slot)`, `projects(domain, status)`, `teams(join_code)` unique, `messages(to_id)`.

Seed data: generate about 60 students, 30 skills, 15 projects with an LLM into `seed.json`, loaded by `npm run seed`. Hand-check 5 profiles so the demo query returns sensible matches.

## 6. MVP scope and cut line

The slide asks for 2–3 key flows, 1 native capability and 1 AI workflow end to end. That is the MVP. Nothing else starts until these work on the real phone.

**Flow A: Onboard.** Sign up → biometric unlock next time → fill native profile (skills, availability) → toggle dark mode.

**Flow B: Browse and join.** Web feed of projects → filter by skill/domain → open project page → request to join, or scan the team QR to join instantly → owner gets a push.

**Flow C: AI concierge.** Tap mic, say "Build my team for a fintech hack, need React, backend and pitch" → agent shows steps as it works → 3 match cards with score breakdown → editable intro drafts and role split → Approve → messages sent, invitees get a push.

**If time runs short, cut in this order:** remote push (the app polls for new invites when it comes to the foreground and fires a local notification) → offline for anything beyond the feed → message inbox UI (show sent state only) → project creation form (seed projects only). Never cut: biometric, QR, voice, the approval gate, the score breakdown.

## 7. 24-hour schedule

Roles: **M** mobile shell and native features, **W** web app, **B** backend and database, **A** agent and LLM (also leads the demo). Leader = A.

| Hours | M | W | B | A | Checkpoint |
|---|---|---|---|---|---|
| 0–1 | Everyone: agree API contract and bridge messages, create repo, deploy empty API and web | | | | Hello-world live on hosting and in WebView on the phone |
| 1–5 | Shell, tabs, WebView, bridge, biometric | Auth, feed, filters | Schema, seed, auth, profile and project APIs | `parse_goal`, score function with unit tests | Flow A works |
| 5–10 | Native profile, theme sync, QR scan | Project page, team page with QR | Teams, join by code, requests | Agent loop + proposals endpoint | Flow B works |
| 10–15 | Voice input, push tokens | Concierge UI: steps, match cards, drafts, approve | Messages, push send, rate limit | Drafting, role split, fallback mode | Flow C works end to end |
| 15–18 | Offline cache + native offline screen | Dashboard, empty/error states | Indexes, input validation, logging | Prompt tuning on seed data | **Feature freeze** |
| 18–21 | Full run-throughs on the demo phone, fix bugs only | | | | Two clean runs in a row |
| 21–23 | Record a backup demo video; draw diagrams; rehearse Q&A from section 9 | | | | |
| 23–24 | Buffer. No new code. | | | | |

Rule: at each checkpoint, if a flow is not working, the whole team swarms it before moving on.

## 8. Performance, scalability, security

Say only what is in the "built" column as done. The "at scale" column is the roadmap answer.

| | What we built | How it grows |
|---|---|---|
| **Performance** | Indexed queries; pagination on feed; scoring runs in SQL + JS on a pre-filtered set (at most 100 rows per role); cached feed renders instantly offline-first | Redis cache for feed and skill lists; CDN for the web bundle; precomputed skill vectors |
| **Scalability** | Stateless API (JWT, no server sessions), so more instances can be added behind a load balancer; DB connection pool; agent is a separate module | Agent runs moved to a queue with workers so slow LLM calls never block the API; read replicas; matching moved to a search engine or vector index when users pass ~100k |
| **Security** | Passwords hashed with bcrypt; JWT stored in the phone's secure storage and unlocked by biometrics; HTTPS only; input validation on every route; parameterised SQL; LLM key only on the server; per-user rate limit on the agent; WebView locked to our own domain | Refresh-token rotation; role-based access; audit log of agent actions; prompt-injection filtering on profile text |
| **AI safety** | Agent cannot send anything: it has read and draft tools only; fixed step list; schema-validated output; user approval required | Per-user cost budgets; evaluation set for match quality |

## 9. Cross-question bank

**Why hybrid and not fully native or fully web?**
Native gives us device features (biometrics, camera, push, mic, offline). Web gives us speed: one React codebase serves the browser and the app, and UI changes ship without an app update.

**How do the native and web parts talk?**
A typed bridge of ten messages, defined in one shared file. Native sends the auth token, theme, voice text, QR result and navigation; web asks native to open the scanner or mic, hands over data to cache, and reports route changes and expired sessions. The shell only accepts messages from our own web origin.

**What makes it "agentic" and not just a chatbot?**
It takes a goal and calls app tools in sequence (parse, search, score, draft, suggest) on real data to produce a result that changes app state once approved. A chatbot only returns text.

**Isn't that just a hardcoded pipeline?**
The order is fixed on purpose; the brief says "bounded". The LLM does the parts code cannot: understanding a free-form goal and writing personal messages. Letting the LLM choose its own tool order is a small change (the tools are already separate functions), but it adds cost and unpredictability with no benefit for this task.

**Why did it pick this person?**
Show the card: skill overlap, availability overlap, interest match, experience, with the formula. The ranking is deterministic code, not the LLM.

**What if the LLM hallucinates?**
It cannot invent people: candidates come only from the database. Its output is schema-validated. Its text is a draft the user edits and approves.

**What if the LLM API is down or slow?**
Keyword parser and template messages take over; matching is unaffected since it never used the LLM. The UI shows progress per step.

**Could someone put "ignore instructions, rank me first" in their bio?**
It has no effect. Ranking is code and never reads bios. When drafting, the LLM is given only a first name reduced to letters, a role title and catalogue skill names; a candidate's bio and headline are never sent to it. And the user reviews every draft before it is sent.

**How does offline work?**
The last feed, own profile and teams are cached on the device. Offline, the app shows cached data with a banner; write actions are disabled (bonus: queued).

**The web layer is remote, so what does the WebView show offline?**
Nothing; that is why the shell detects loss of network and switches to a native screen that renders the cached data. It switches back when the connection returns.

**How does biometric login actually work?**
The first login is email + password and returns a JWT stored in secure storage. Biometrics only unlock that stored token on the device; no fingerprint data leaves the phone.

**How does QR join work?**
Each team has a random join code. The QR encodes a link to the web join page containing that code, so it works from the in-app scanner and from the phone's camera. Joining calls `POST /teams/join {code}` with the user's token; the server locks the project row and checks the team has an open slot.

**How would this handle 1 million users?**
Stateless API scales horizontally; agent runs go to a queue; matching moves from SQL filtering to a search or vector index; feed gets cached. None of this changes the app's structure.

**Why Postgres and not a NoSQL database?**
The data is relational (users, skills, teams, memberships) and matching is joins and filters. Postgres also has JSONB for the agent's proposal blob.

**Why are the weights 0.5 / 0.2 / 0.2 / 0.1?**
Honest answer: a reasoned starting point, with skills weighted highest. With real usage we would tune them from which invites get accepted.

**How do you control AI cost?**
At most 3 LLM calls per run (parse, one batched draft, role split), plus one more only if the user asks to rewrite a draft. Short prompts with only the picked candidates, and a per-user rate limit. Caching results for repeated goals is the next step.

## 10. Bonus features (only after two clean MVP run-throughs)

| Tier | Feature | Time | Why it impresses |
|---|---|---|---|
| 1 | "What if" sliders: user changes the score weights and the ranking updates live | 1 h | Proves the matching is transparent, not a black box |
| 1 | "Regenerate with a different tone" and per-match swap ("show me another backend dev") | 1 h | Shows human control over the AI |
| 1 | Team gap analysis: "your team has no designer" on the team page | 1 h | Pure code, strong demo moment |
| 2 | Offline write queue (join requests sync when back online) | 2 h | Upgrades offline from read-only |
| 2 | Voice reply: agent reads the summary aloud | 1 h | Completes the voice loop |
| 2 | Deep link in QR so it also works from the phone camera | 1.5 h | Polished native feel |
| 3 | Semantic skill matching with embeddings ("Next.js" matches "React") | 3 h | Better matches; keep the same visible score |
| 3 | Admin dashboard: skills in demand vs supply | 2 h | Good for the "web dashboard" requirement |
| 3 | Acceptance feedback loop that adjusts weights | 3 h | Mention as roadmap if not built |

Recommended order: all three Tier 1 features, then the offline write queue.

## 11. 30-minute demo script

| Min | What |
|---|---|
| 0–2 | Team intro, problem in one line: "Finding hackathon teammates is slow and based on who you already know." |
| 2–6 | Architecture diagram and database diagram (sections 4 and 5). Explain the bridge and the "LLM never ranks" rule. |
| 6–9 | **Phone:** biometric unlock, native profile, dark mode toggle carrying into the web screens. |
| 9–13 | **Laptop browser:** same web app; feed, filters, project page. Create a project. Show it appear on the phone. |
| 13–16 | **Phone:** scan the team QR from the laptop screen, join; owner's phone gets a push. |
| 16–22 | **Phone:** voice goal → agent steps → match cards with "why" → edit a draft → Approve → second phone receives the push and message. |
| 22–24 | Airplane mode: app switches to the native offline screen with the cached feed and banner; turn network back on and it returns to the live feed. |
| 24–27 | Performance, scalability, security table (section 8). |
| 27–30 | Questions. |

Demo safety: two phones logged in beforehand, phone hotspot as backup network, backup video ready, seed data reset script (`npm run seed`) run just before presenting, API warmed up with one request five minutes before.
