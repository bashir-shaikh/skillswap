# SkillSwap — Resume & GitHub Kit

Everything you need to present SkillSwap on your resume, LinkedIn and GitHub.
Pick the version that fits the space; don't paste all of it everywhere.

---

## GitHub repository setup

- **Repo name:** `skillswap`
- **Description (paste into the repo's About section):**
  > Mutual skill-exchange platform — list skills you can teach and want to learn, get matched with people who can teach you back, then connect, chat and schedule learning sessions. Node.js + Express + PostgreSQL, explainable matching engine, tested, deployment-ready (Render + Neon).
- **Topics:** `skill-exchange`, `learning-platform`, `matching-algorithm`,
  `nodejs`, `express`, `postgresql`, `sqlite`, `rest-api`, `javascript`, `full-stack`
- **Website field:** add your live URL once deployed (step-by-step in `docs/DEPLOYMENT.md` — Render free tier + Neon Postgres). Until then, do not claim a live demo.
- After pushing, pin the repo on your GitHub profile and add 2–3 screenshots
  to the README (instructions are in a comment near the top of `README.md`).

### Suggested first commit flow (run these yourself when ready)

```bash
cd skillswap
git init
git add .
git commit -m "SkillSwap: mutual skill-exchange platform with explainable matching"
git branch -M main
git remote add origin https://github.com/bashir-shaikh/skillswap.git
git push -u origin main
```

(Create the empty `skillswap` repo on GitHub first, without a README, so the
push doesn't conflict. `node_modules/` and the local database are already
gitignored.)

---

## Resume bullets

**SkillSwap — Mutual Skill-Exchange Platform** · Node.js, Express, PostgreSQL/SQLite, Vanilla JS
`github.com/bashir-shaikh/skillswap`

- Built a full-stack web platform where users list skills they can teach and
  want to learn, and are matched with people who can teach them back
  (e.g. Python teacher ↔ graphic designer).
- Designed an **explainable matching algorithm** (0–100 score from two-way
  skill fit, wishlist coverage, location and community rating, with skill
  synonym normalisation) that shows users *why* each match was suggested.
- Implemented profiles, connection requests, partner messaging, session
  scheduling, reviews/ratings (unlocked only after a completed session) and
  per-skill progress tracking behind a REST API with scrypt-hashed passwords,
  expiring session tokens, email verification and password reset.
- Productionised it for real users: PostgreSQL in production with SQLite for
  local dev behind one parameterised data layer, report/block, rate limiting,
  privacy/terms pages, data export and account deletion, plus a Render
  deployment blueprint.
- Wrote 15 automated tests (matching unit tests, API journeys, production
  flows, and the Postgres code path via pg-mem) using Node's built-in test
  runner; runs locally with just `npm install && npm start`.

*Shorter 2-bullet version (if space is tight):*

- Built SkillSwap, a mutual skill-exchange platform (Node.js/Express/PostgreSQL)
  that matches people who can teach each other, with connection requests,
  messaging, session scheduling, reviews and progress tracking.
- Designed an explainable 0–100 matching score with per-factor reasons and
  skill-synonym normalisation; covered by 15 automated unit/API/production tests.

**One-line version (project list / LinkedIn headline area):**

> SkillSwap — full-stack skill-exchange platform with an explainable mutual-matching engine (Node.js, Express, PostgreSQL).

---

## LinkedIn / project description

> **SkillSwap — Teach what you know. Learn what you love.**
>
> I built SkillSwap to make learning more accessible and community-driven.
> Instead of paying for courses, users create a profile with skills they can
> teach and skills they want to learn, and the platform matches people who can
> teach *each other* — for example, someone who teaches Python and wants to
> learn graphic design matched with a designer who wants to learn Python.
>
> Features: explainable match scores with reasons, explore/search, connection
> requests, in-app messaging, learning-session scheduling, reviews (unlocked
> only after a completed session), progress tracking, report/block and email
> verification. Built with Node.js and Express, PostgreSQL in production
> (SQLite for local dev), a vanilla-JS frontend, and an automated test suite
> covering the matching engine, API and production flows.
>
> Code: github.com/bashir-shaikh/skillswap

---

## 30-second interview pitch

> "SkillSwap is a skill-exchange platform I built end to end. The idea is
> mutual learning: you list what you can teach and what you want to learn, and
> the system matches you with someone who fits both directions — like a Python
> teacher who wants design lessons matched with a designer who wants Python.
> The interesting part is the matching engine: instead of a black-box score, I
> built a transparent 0-to-100 scorer — two-way skill fit, wishlist coverage,
> location, community rating — and the UI explains every match. Around that I
> built the full product flow: profiles, connection requests, messaging that's
> only unlocked after connecting, session scheduling, reviews and progress
> tracking, with a REST API on Express and Postgres, and tests covering the
> matching logic, the full user journey and production flows like email
> verification, blocking and password reset."

---

## Likely interview Q&A

**Q: How does your matching algorithm work?**
A: It's a weighted, explainable scorer. Up to 40 points if they teach what you
want to learn, up to 40 if you teach what they want — both proportional to how
much of the wishlist is covered — plus 10 for a perfect two-way swap, 5 for
same location, and up to 5 from community rating. Skills are normalised first,
including synonyms, so "JS" matches "JavaScript". Every score returns a
breakdown and human-readable reasons, which the UI displays.

**Q: Why rule-based scoring instead of ML?**
A: At MVP scale there's no training data, and explainability matters more:
users trust a match they can understand ("she teaches design, wants Python").
The scorer is a pure module, so an ML ranker could replace or augment it later
without changing the API.

**Q: Why Postgres in production and SQLite locally?**
A: The hosted app needs data that survives restarts, so production runs on
Postgres (Neon). Locally, SQLite via `node:sqlite` is zero-config with no
native compilation, so anyone can clone and run it. Both sit behind one
parameterised SQL layer in `src/db.js` — same queries, two backends — and the
Postgres path is covered by tests using pg-mem.

**Q: How do you prevent spam/abuse?**
A: Layered: you can only message or schedule with someone after they accept
your connection request; reviews unlock only after a completed session, so
ratings can't be faked; users can block (hidden both ways) and report each
other; auth and connection requests are rate-limited; and email addresses are
never shown to other users. All enforced server-side and covered by tests.

**Q: How is auth handled?**
A: Passwords are hashed with scrypt (Node's crypto) with per-user salts and
compared in constant time; login timing is equalised so it doesn't reveal
registered emails. Session tokens are random, stored only as SHA-256 hashes,
and expire (30 days by default). Email verification and password reset use
single-use hashed tokens emailed via Resend; a reset revokes all sessions.

**Q: How did you test it?**
A: 15 tests with Node's built-in runner: unit tests for the matching engine;
API journey tests that boot the real server against an in-memory database
(register, match, connect, message, schedule, review, progress); production
tests (no demo data in production, verification/reset flows, block/report,
export/delete, rate limiting, security headers); and the Postgres code path
exercised end-to-end with pg-mem.

**Q: What would you build next?**
A: Deploy publicly and launch with one community first — a marketplace needs
enough people per skill to match well. Then realtime messaging with
WebSockets and notifications, availability/language-aware matching, a skill
taxonomy instead of free text, and 3-way group swaps for when no perfect
two-way match exists.

**Q: What was the hardest part?**
A: *(Answer honestly with your own experience — a good default:)* Making
matching feel fair: a naive "any overlap" score ranked one-way matches too
highly, so I made scoring proportional to wishlist coverage and added the
mutual-swap bonus, then verified the ranking with unit tests.
