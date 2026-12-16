# SkillSwap — From Portfolio MVP to Worldwide Product

**Honest starting point (2026-12-16):** SkillSwap works end-to-end as an MVP
(profiles, explainable mutual matching, connections, messaging, sessions,
reviews, progress) with clearly-labelled demo users. Making it usable by
people worldwide is not mainly about adding features. It is about four things,
in this order: **real users, trust & safety, match liquidity, and reliability.**

## The one insight that decides success

A skill-exchange app is a marketplace. It only works when, for a given
skill + language + timezone, there are enough people on both sides. An empty
worldwide app feels broken; a busy app in one college/city feels magical.
**Launch narrow, then expand:** e.g. students in one city/college network
first (Python, English speaking, design, Excel, guitar…), prove swaps happen,
then open city by city / language by language.

## Phase 1 — Real users (must-have before any public launch)

- [ ] Deploy publicly (frontend + API + database) with HTTPS and a real domain
- [ ] Production database (Postgres) instead of single-file SQLite
- [ ] Email verification, password reset, token expiry, rate limiting
- [ ] Profile photos, bio, languages spoken, timezone, availability windows
- [ ] Skill taxonomy (categories + synonyms, e.g. JS = JavaScript) instead of
      free text only, so matching works across countries and spellings
- [ ] Onboarding that gets a new user to their first match in under 2 minutes
- [ ] Privacy policy, terms, account deletion, data export (GDPR-style basics)

## Phase 2 — Trust & safety (non-negotiable worldwide)

- [ ] Report / block users; moderation queue and admin tools
- [ ] Reviews only after a completed session (prevents fake ratings)
- [ ] Anti-spam: connection-request limits, message filters, new-account limits
- [ ] Optional identity/skill verification badges (portfolio links, short
      skill quizzes, certificates) — "verified Python teacher" beats a claim
- [ ] Safety guidance for in-person meetups; default to online sessions
- [ ] Age policy and content rules, enforced consistently

## Phase 3 — Matching that feels intelligent

- [ ] Use availability + timezone overlap, language, skill level, and learning
      goal in the score (keep the explainable breakdown — it is a feature)
- [ ] **3-way swap chains** — the differentiator: when no perfect 2-way swap
      exists, match A→B→C→A (A teaches B, B teaches C, C teaches A). This
      multiplies possible matches in a young marketplace.
- [ ] **Skill Credits (time bank):** teach 1 hour, earn 1 credit, spend it
      learning anything — so exchanges don't need to be perfectly mutual.
- [ ] Cold-start handling: suggest popular skills to learn/teach, waitlists
      per skill ("12 people want a Spanish teacher in your timezone")
- [ ] Later, ML ranking from successful-session data — only after real usage
      data exists; rule-based + explainable is right for now

## Phase 4 — Sessions people actually attend

- [ ] Calendar integration + reminders (email/push) in each user's timezone
- [ ] Built-in video link per session (e.g. Jitsi) — no exchanging numbers
- [ ] Reschedule / no-show handling that feeds the trust score
- [ ] Session plans: agenda templates, notes, homework, progress auto-update
- [ ] Realtime messaging (WebSockets) + notifications

## Phase 5 — Truly global

- [ ] Multiple UI languages + right-to-left support; chat auto-translation
- [ ] Low-bandwidth / PWA mode and an installable mobile experience
- [ ] Accessibility (screen readers, keyboard navigation, contrast)
- [ ] Local discovery (same-city, in-person) alongside online worldwide
- [ ] Community circles / group swaps (one teacher, small group)

## Phase 6 — Growth & sustainability

- [ ] Referral loops ("invite a friend who can teach what you want to learn")
- [ ] Public skill pages for search discovery ("Learn Python from peers")
- [ ] Analytics: match rate, session completion rate, repeat-swap rate —
      the three numbers that prove the product works
- [ ] Sustainability options that keep learning affordable: optional premium
      (priority matching, verified badge), institutional plans for colleges —
      never paywalling the basic swap

## What NOT to do yet

- Don't build ML matching, native mobile apps, or payments before real users
  complete real swaps. Each is expensive and none fixes an empty marketplace.
- Don't launch "worldwide" on day one. Liquidity in one community first.

## Suggested order for Bashir

1. **Now:** push the MVP to GitHub + resume (portfolio value today).
2. **Next build:** Phase 1 essentials + deploy a public demo link.
3. **Then:** invite one real community (college friends) and measure swaps.
4. **Differentiator build:** 3-way swap chains + Skill Credits.
5. **Then:** trust/safety hardening before opening to the public internet.
