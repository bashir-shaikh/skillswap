# ⇄ SkillSwap — Teach what you know. Learn what you love.

SkillSwap is a web-based **mutual skill-exchange platform**. People create a
profile listing the skills they can **teach** and the skills they want to
**learn**; SkillSwap intelligently matches people who can teach *each other*,
and gives them connection requests, messaging, session scheduling, reviews and
progress tracking to make the exchange happen.

> **Example:** Aarav can teach **Python** but wants to learn **Graphic Design**.
> Priya teaches **Graphic Design** and wants to learn **Python**. SkillSwap
> ranks them as each other's top match and explains why: *"Perfect two-way
> swap — you can teach each other."*

The goal: make learning more **accessible, affordable, collaborative and
community-driven** — no course fees, just people learning from one another.

<!-- TODO(owner): after deploying (docs/DEPLOYMENT.md), replace this line with
     the live link, e.g. **Live app:** https://skillswap.onrender.com -->
**Live app:** _deployment-ready — see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)
for the free-tier launch guide (Render + Neon Postgres + Resend)._

<!-- Screenshots: add real screenshots here once you run the app.
     Suggested shots (save under docs/screenshots/):
       1. Landing page with the swap example
       2. Matches page showing match scores + reasons
       3. Messages / session scheduling
     Then replace this comment with e.g.
       ![Matches](docs/screenshots/matches.png)
-->

## ✨ Features

- **Profiles** — name, location, bio, languages, timezone, availability,
  skills you can teach (with level) and skills you want to learn.
  Register/login with scrypt-hashed passwords, expiring session tokens,
  email verification and password reset (via Resend).
- **Intelligent mutual matching** — an explainable 0–100 match score with a
  per-factor breakdown and human-readable reasons (see
  [Matching algorithm](#-matching-algorithm)).
- **Explore** — search and filter people by name, skill or city; results are
  ranked by match score when you're logged in.
- **Connection requests** — send, accept or decline requests with a message.
- **Integrated messaging** — chat with your swap partners (only after a
  connection is accepted, so there's no cold-spam).
- **Session scheduling** — schedule online/in-person learning sessions with a
  partner, mark them completed or cancelled.
- **Reviews & ratings** — reviews unlock only after a *completed* session
  together (one per session), so ratings can't be faked; they feed back into
  matching as a trust signal.
- **Trust & safety** — block users (hidden both ways, can't contact you),
  report abuse, rate-limited auth/connection requests, and messaging only
  between accepted connections. Other users never see your email address.
- **Your data** — download a full JSON export, or permanently delete your
  account, from your profile page. [Privacy policy](public/privacy.html) and
  [terms](public/terms.html) are built in.
- **Progress tracking** — set a goal per skill and track your % progress with
  notes after each session.
- **Demo data (local only)** — 8 fictional demo users are seeded on first run
  in development so every feature is explorable immediately (clearly labelled
  "demo"). Seeding is **off by default in production** (`SEED_DEMO`), and the
  demo-login button disappears with it.

## 🛠 Tech stack

| Layer | Choice | Why |
|---|---|---|
| Backend | **Node.js + Express** | Small, well-understood REST API |
| Database | **PostgreSQL** in production (Neon), **SQLite** (`node:sqlite`) for local dev/tests | One parameterised SQL layer, two backends: persistent hosted data in production, zero-config locally |
| Frontend | **Vanilla HTML/CSS/JS** | No build step; runs anywhere |
| Auth | Expiring bearer tokens (stored hashed) + **scrypt** password hashing | Email verification + password reset via Resend |
| Hosting | **Render** free web service + **Neon** free Postgres | Shareable public link, data survives restarts — see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) |
| Tests | Node's built-in **test runner** (`node:test`) + `pg-mem` | Matching unit tests, API journeys, production-flow tests, Postgres-path tests |

Runtime dependencies are just Express and `pg`.

## 🚀 Quick start

Requires **Node.js ≥ 22.5** (for the built-in SQLite module).

```bash
git clone <your-repo-url>
cd skillswap
npm install
npm start
```

Open <http://localhost:3000> and click **"Try the demo account"**
(`aarav@demo.skillswap.app` / `demo1234`), or create your own profile.
Locally, verification/reset email links are printed to the server console
instead of being emailed.

Useful scripts:

```bash
npm run dev    # auto-restart on file changes
npm test       # run the test suite (matching unit tests + API journey test)
npm run seed   # initialise/seed the database without starting the server
```

Configuration is via environment variables — every variable is documented in
[`.env.example`](.env.example). The important ones:

| Variable | Default | Purpose |
|---|---|---|
| `NODE_ENV` | `development` | `production` turns demo seeding off, enables HSTS, hides error details |
| `DATABASE_URL` | _(unset)_ | Postgres connection string. When set, Postgres is used (production); unset = local SQLite |
| `DB_PATH` | `data/skillswap.db` | SQLite file for local dev |
| `SEED_DEMO` | on in dev, **off in production** | Seed the fictional demo users |
| `APP_URL` | `http://localhost:3000` | Public URL used in email links |
| `RESEND_API_KEY` / `EMAIL_FROM` | _(unset)_ | Transactional email (verification, password reset) |
| `PORT` | `3000` | HTTP port (set automatically by Render) |

Delete `data/skillswap.db` to reset local dev back to the seeded demo state.

## 🌍 Deploying it for real

SkillSwap is production-ready: schema auto-creates on boot, demo data is off
in production, and [`render.yaml`](render.yaml) describes the deployment.
**[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)** is the exact step-by-step:
push to GitHub → create a free Neon Postgres → create the Render web service
→ set environment variables → verify registration from a second browser.
Free-tier honesty: Render's free service sleeps after ~15 idle minutes
(~1 minute wake-up); Neon's free database is 1 GB and permanent.

## 🧠 Matching algorithm

Matching is a pure, unit-tested module ([`src/matching.js`](src/matching.js)).
For each candidate it computes an **explainable** score:

| Signal | Points |
|---|---|
| They teach a skill you want to learn (proportional to wishlist coverage) | up to 40 |
| You teach a skill they want to learn (proportional) | up to 40 |
| Perfect two-way swap bonus (both directions present) | 10 |
| Same location (easier in-person sessions) | 5 |
| Community rating (trust signal) | up to 5 |
| **Total** | **0–100** |

Skills are normalised before comparison, including a synonym map, so `JS`,
`JavaScript` and `java script` all match, as do `UI/UX` and `UI UX Design`.
Every result includes a `breakdown` and `reasons` array, which the UI shows
on each match card — users always see *why* someone was suggested.

## 🏗 Architecture

```
skillswap/
├── server.js            # entry point (0.0.0.0:PORT, graceful shutdown)
├── render.yaml          # Render deployment blueprint
├── src/
│   ├── app.js           # Express app factory + REST API routes
│   ├── matching.js      # pure matching engine (scoring, ranking, synonyms)
│   ├── db.js            # Postgres/SQLite data layer, schema + auto-migration, seeding
│   ├── config.js        # environment configuration (safe production defaults)
│   ├── email.js         # Resend transactional email (verify / reset)
│   ├── rate-limit.js    # in-memory rate limiting
│   └── seed-data.js     # fictional demo users (local dev only)
├── public/              # frontend (no build step)
│   ├── index.html  styles.css  app.js
│   └── privacy.html  terms.html
├── tests/
│   ├── matching.test.js   # unit tests for the matching engine
│   ├── api.test.js        # end-to-end API journey (demo data)
│   └── production.test.js # production flows + Postgres path (pg-mem)
└── docs/
    ├── DEPLOYMENT.md        # free-tier launch guide (Render + Neon + Resend)
    ├── RESUME_AND_GITHUB.md
    └── WORLDWIDE_ROADMAP.md
```

Request flow: the vanilla-JS frontend calls the JSON REST API; `app.js`
validates input and enforces rules (messaging/sessions require an accepted
connection, reviews require a completed session, blocked users are hidden and
cannot make contact); `matching.js` ranks candidates; `db.js` persists
everything through one parameterised SQL layer — PostgreSQL when
`DATABASE_URL` is set, SQLite otherwise — with schema creation/migration on
boot.

## 🔌 API overview

All responses are JSON. Authenticated routes need
`Authorization: Bearer <token>` (returned by register/login).

| Method | Route | Description |
|---|---|---|
| `GET` | `/api/health` | Health check |
| `GET` | `/api/stats` | Community stats (users, skills, swaps, sessions) |
| `POST` | `/api/auth/register` | Create profile (teach/learn skills included); sends verification email |
| `POST` | `/api/auth/login` / `/api/auth/logout` | Log in / revoke session |
| `POST` | `/api/auth/verify-email`, `/api/auth/resend-verification` | Email verification |
| `POST` | `/api/auth/forgot-password`, `/api/auth/reset-password` | Password reset (generic responses, single-use tokens) |
| `GET` / `PUT` | `/api/me`, `/api/me/profile` | View / update your profile |
| `GET` | `/api/me/export` | Download all your data (JSON) |
| `DELETE` | `/api/me` | Delete your account (password-confirmed) |
| `GET` | `/api/users?search=&skill=&location=` | Explore & filter people |
| `GET` | `/api/users/:id` | Public profile (+ match vs. you, if logged in) |
| `GET` | `/api/matches` | Your ranked matches with score breakdown + reasons |
| `POST` / `GET` | `/api/connections` | Send / list connection requests |
| `PATCH` | `/api/connections/:id` | Accept or decline (recipient only) |
| `GET` | `/api/messages/:userId` | Conversation thread (connected users only) |
| `POST` | `/api/messages` | Send a message (connected users only) |
| `POST` / `GET` | `/api/sessions` | Schedule / list learning sessions |
| `PATCH` | `/api/sessions/:id` | Mark completed / cancelled |
| `POST` | `/api/reviews` | Review a partner after a completed session (1–5 stars, once per session) |
| `POST` / `GET` / `DELETE` | `/api/blocks`, `/api/blocks/:userId` | Block / list / unblock users |
| `POST` | `/api/reports` | Report a user for abuse |
| `GET` | `/api/users/:id/reviews` | Reviews about a user |
| `GET` / `POST` | `/api/progress` | List / upsert per-skill learning progress |

## 🧪 Tests

```bash
npm test
```

15 tests, all passing:

- **Matching unit tests** — normalisation/synonyms, perfect-swap scoring,
  one-way vs. mutual, proportional wishlist coverage, ranking order.
- **API integration test** — the full user journey against a real server with
  an in-memory database: register → mutual match ranked first → messaging
  blocked before connecting → connection request/accept → messaging →
  schedule + complete a session → review → progress tracking, plus auth guards.
- **Production tests** — production mode seeds no demo data and hides the demo
  login; security headers/CORS; a two-real-user journey covering email
  verification, review gating, report/block, data export, password reset
  (session revocation, token expiry) and account deletion; auth rate
  limiting; and the full Postgres code path against `pg-mem`.

## ⚠️ Honest limitations

The app is production-ready to deploy (see
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)), with these known limits:

- There is **no real user base yet** — a skill-exchange marketplace needs
  enough people per skill/language to make good matches, so launch with one
  community first. Demo users exist only in local development.
- Messaging is request/response (refresh to see new messages), not realtime
  WebSockets; there are no push/email notifications for messages or sessions.
- Matching is a transparent rule-based scorer, not ML — deliberately, so every
  match can be explained. Languages/timezone/availability are stored and
  shown, but not yet part of the score.
- Reports are stored for the operator to review in the database; there is no
  admin/moderation UI yet. Rate limiting is per-process (fine for a single
  instance; move to a shared store if you scale out).
- Free-tier hosting sleeps when idle (Render) — the first visit after a quiet
  period takes about a minute. A paid instance removes that.

## 🗺 Roadmap

- [x] Postgres production database + deployment blueprint (Render/Neon)
- [x] Email verification, password reset, rate limiting, token expiry
- [x] Report/block, privacy/terms, data export + account deletion
- [ ] Deploy publicly and link the live app here (docs/DEPLOYMENT.md)
- [ ] Realtime messaging (WebSockets) + notifications
- [ ] Availability/language-aware matching; skill taxonomy with categories
- [ ] Group swaps and community circles (3-way exchanges), skill credits
- [ ] Admin/moderation UI for reports

## 📄 License

[MIT](LICENSE) — built by **Bashir Shaikh**.
