# Deploying SkillSwap for real (shareable link, real registrations)

This guide takes SkillSwap from your laptop to a public website where anyone
can register, and their data is saved permanently. It uses only free tiers:

| Piece | Service | Why |
|---|---|---|
| Web app hosting | **Render** free web service | Runs the Node server from your GitHub repo |
| Database | **Neon** free Postgres | Permanent storage (1 GB). Render's own free Postgres expires after 30 days, and a local SQLite file on Render would be wiped on every restart — so the database lives on Neon |
| Email | **Resend** free tier | Sends email-verification and password-reset emails |

You need accounts on GitHub, Neon, Render and Resend. Everything below is
done in the browser; no credit card is needed for the free tiers.

> **Honest free-tier limits:** Render's free web service sleeps after about
> 15 minutes without visitors, so the first person to open the link after a
> quiet period waits roughly a minute while it wakes up. Neon's free
> database is 1 GB (plenty for thousands of users) and also pauses when
> idle, waking in a second or two. This is fine for launching and sharing;
> see [Upgrading](#upgrading-when-you-outgrow-free) when it starts to hurt.

---

## Step 1 — Push the code to GitHub

1. On GitHub, create a new **empty** repository named `skillswap`
   (no README, no .gitignore — the project already has them).
2. In the project folder, run:

```bash
cd skillswap
git init
git add .
git commit -m "SkillSwap: mutual skill-exchange platform"
git branch -M main
git remote add origin https://github.com/bashir-shaikh/skillswap.git
git push -u origin main
```

Check on GitHub that `render.yaml`, `src/`, `public/` and `package.json` are
there, and that there is **no** `.env` file and no `data/` folder (both are
gitignored on purpose — secrets and local databases never go to GitHub).

## Step 2 — Create the Neon Postgres database

1. Sign up at [neon.tech](https://neon.tech) (GitHub login works).
2. **Create project**: name it `skillswap`, choose the region closest to your
   users (for India, AWS `ap-southeast-1` / Singapore if offered).
3. On the project dashboard, open **Connect** / **Connection string**.
   Choose the **pooled** connection (the hostname contains `-pooler`) and
   copy the full URL. It looks like:

   ```
   postgresql://neondb_owner:••••••@ep-xxxx-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require
   ```

4. Keep this URL private — it is the password to your database. You will
   paste it into Render in the next step. Never commit it to GitHub.

You do **not** need to create any tables. SkillSwap creates its schema
automatically the first time it starts.

## Step 3 — Create the Render web service

1. Sign up at [render.com](https://render.com) (GitHub login works) and
   allow Render to access your `skillswap` repository.
2. **New → Blueprint**, select the `skillswap` repo. Render reads
   `render.yaml` and proposes one free web service named `skillswap`.
   (Alternative: **New → Web Service**, runtime **Node**, build command
   `npm ci --omit=dev`, start command `npm start`, plan **Free** — then set
   the environment variables from the table below yourself.)
3. When prompted for environment variables, fill in:

   | Variable | Value |
   |---|---|
   | `DATABASE_URL` | The Neon pooled connection string from Step 2 |
   | `APP_URL` | Leave blank for now — you will set it in Step 5 |
   | `RESEND_API_KEY` | Leave blank for now — Step 4 |
   | `SUPPORT_EMAIL` | An email you actually read, e.g. your Gmail |
   | `SEED_DEMO` | `false` (already set by the blueprint — demo users must never appear on the public site) |
   | `REQUIRE_EMAIL_VERIFICATION` | `false` for now (see Step 4) |

4. Click **Apply / Create** and wait for the first deploy. The logs should
   end with `SkillSwap running on port … (production)` and
   `Database: postgres`.
5. Open your service URL (something like `https://skillswap.onrender.com`).
   You should see the SkillSwap landing page **without** a demo-login button.
   Also open `https://<your-url>/api/health` — it should show
   `{"ok":true,"service":"skillswap","database":"postgres","demoEnabled":false}`.

If the logs say `Database: sqlite`, `DATABASE_URL` is missing or wrong —
fix it in Render → your service → **Environment**, then redeploy. Do not
share the link until health shows `postgres`, or registrations will be lost
on the next restart.

## Step 4 — Set up email (Resend)

Without this, verification and password-reset emails cannot be delivered
(registration and login still work).

1. Sign up at [resend.com](https://resend.com), then **API Keys → Create
   API Key** (sending permission is enough). Copy the key.
2. In Render → your service → **Environment**, set
   `RESEND_API_KEY` to that key. Keep
   `EMAIL_FROM=SkillSwap <onboarding@resend.dev>` for now.
3. **Important limitation:** `onboarding@resend.dev` only delivers email to
   *your own* Resend account address. To email real users you must verify a
   domain you own: Resend → **Domains → Add Domain**, add the DNS records
   Resend shows you at your domain registrar, wait for "Verified", then set
   `EMAIL_FROM=SkillSwap <hello@yourdomain.com>` in Render.
4. Only after domain email works end-to-end, optionally set
   `REQUIRE_EMAIL_VERIFICATION=true` so new users must verify before
   logging in. Leave it `false` until then, or people will be locked out.

## Step 5 — Set APP_URL and redeploy

Email links are built from `APP_URL`, so it must be your real public URL:

1. Render → your service → **Environment** → set
   `APP_URL=https://skillswap.onrender.com` (your actual URL, no trailing
   slash; later, your custom domain).
2. **Manual Deploy → Deploy latest commit** (or just push any commit —
   auto-deploy is on).

## Step 6 — Verify like a real user (do not skip)

Test the public site exactly as a stranger would:

1. Open your URL in a **private/incognito window**. Register as User A
   (teach Python, learn Graphic Design, add languages/timezone/availability,
   accept the terms). Check the verification email arrives and the link
   verifies your account.
2. In a **second browser** (or another incognito window / your phone),
   register as User B (teach Graphic Design, learn Python).
3. As User A, open **Matches** — User B should be a mutual match. Send a
   connection request; accept it as User B; exchange messages; schedule a
   session; mark it completed; then leave a review (reviews only unlock
   after a completed session — try reviewing before completing to see the
   guard work).
4. Test **Forgot password** for User A and reset it from the email link.
5. Restart/redeploy the Render service (Manual Deploy), wait for it to come
   back, and log in again — your users, messages and sessions must still be
   there. That proves data is really saved in Neon.
6. In Neon → **Tables**, peek at `users` to see the registered accounts.

If all six pass, the link is safe to share.

## Step 7 — Before inviting the public

- [ ] Replace the placeholder support email in `public/privacy.html` and
      `public/terms.html` (`support@example.com`) with your real one, and set
      `SUPPORT_EMAIL` in Render to match. Push the change (auto-deploys).
- [ ] Verify a sending domain in Resend (Step 4) so verification/reset
      emails reach everyone, then consider `REQUIRE_EMAIL_VERIFICATION=true`.
- [ ] Invite a first small community (college friends) rather than the whole
      internet — a skill-exchange app needs enough people per skill to make
      good matches. An empty app feels broken; a busy small one feels magic.
- [ ] Know how reports reach you: there is no admin screen yet. Reports are
      stored in the `reports` table — check them in Neon → **SQL Editor**:

      ```sql
      SELECT r.id, r.reason, r.details, r.created_at,
             reporter.name AS reporter, reported.name AS reported
      FROM reports r
      JOIN users reporter ON reporter.id = r.reporter_id
      JOIN users reported ON reported.id = r.reported_id
      WHERE r.status = 'open'
      ORDER BY r.created_at DESC;
      ```

      To remove an abusive account, delete its row from `users` in the SQL
      editor (related data cascades). Mark handled reports with
      `UPDATE reports SET status = 'actioned' WHERE id = …;`

## Custom domain (optional, later)

1. Buy a domain (any registrar), then Render → your service →
   **Settings → Custom Domains → Add** and follow the DNS instructions
   (a `CNAME` for `www`, or the records Render shows for the root domain).
   Render provisions HTTPS automatically. Note: custom domains need a paid
   Render plan at the time of writing — check Render's pricing page.
2. Update `APP_URL` to `https://yourdomain.com` and redeploy, so email
   links use the new domain.
3. Verify the same domain in Resend and update `EMAIL_FROM`.

## Upgrading when you outgrow free

In the order you will feel the pain:

1. **Render Starter web service** (around US$7/month at the time of
   writing — check current pricing): no sleeping, so the link always opens
   instantly. This is the first upgrade worth paying for.
2. **Neon paid plan** (usage-based): more storage/compute and longer
   point-in-time restore if the free 1 GB or compute limits start to bite.
3. **Resend paid plan**: higher email volume once registrations grow past
   the free tier's daily/monthly caps.
4. A custom domain + verified email domain (above) for trust.

## Troubleshooting

| Symptom | Likely cause / fix |
|---|---|
| First load takes ~1 minute | Render free service was asleep. Normal on free tier. |
| `/api/health` shows `"database":"sqlite"` | `DATABASE_URL` missing/wrong in Render. Fix and redeploy before sharing the link. |
| Registrations disappear after redeploy | Same as above — data was in a local SQLite file, not Neon. |
| Verification/reset emails never arrive | `RESEND_API_KEY` unset, or still sending from `onboarding@resend.dev` to other people. See Step 4. Check Render logs for `[email]` warnings. |
| Email links point to `localhost` | `APP_URL` not set in Render. See Step 5. |
| "Too many attempts" when testing logins | Rate limiting is working (30 auth attempts / 15 min / IP). Wait, or raise `RATE_LIMIT_AUTH_MAX`. |
| Deploy fails on `npm ci` | `package-lock.json` must be committed and in sync with `package.json`. Run `npm install` locally and commit both files. |
| App crashes at boot with a database error | Check the Neon connection string is the **pooled** one and ends with `?sslmode=require`; confirm the Neon project is not suspended. |
