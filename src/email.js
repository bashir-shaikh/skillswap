'use strict';

/**
 * Transactional email via the Resend HTTP API (no SDK dependency).
 *
 * Behaviour:
 *  - RESEND_API_KEY set  -> send for real via Resend.
 *  - Not set, development -> log the action link server-side so the flow
 *    can be tested locally. The link is never returned in an API response.
 *  - Not set, production  -> log an error WITHOUT the link/token; the
 *    operator must configure Resend for verification/reset to reach users.
 *
 * Every message is also kept in an in-memory outbox (app.locals.outbox)
 * which tests use to complete the flows. It is never exposed over HTTP.
 */
function createMailer(config) {
  const outbox = [];

  async function send({ to, subject, text, actionUrl }) {
    const message = { to, subject, text, actionUrl, at: new Date().toISOString() };
    outbox.push(message);
    if (outbox.length > 100) outbox.shift();

    if (config.resendApiKey) {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ from: config.emailFrom, to: [to], subject, text }),
      });
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new Error(`Resend API error (${res.status}): ${detail.slice(0, 200)}`);
      }
      return { delivered: true };
    }

    if (config.env === 'development') {
      console.log(`[email:dev] To ${to} — ${subject}\n[email:dev] Link: ${actionUrl}`);
    } else if (config.isProduction) {
      console.error(
        `[email] RESEND_API_KEY is not configured; cannot deliver "${subject}" to ${to}. ` +
        'Set RESEND_API_KEY and EMAIL_FROM (see docs/DEPLOYMENT.md).'
      );
    }
    return { delivered: false };
  }

  function actionUrl(path, token) {
    const base = config.appUrl || 'http://localhost:3000';
    return `${base}/${path}?token=${encodeURIComponent(token)}`;
  }

  return {
    outbox,
    async sendVerification(email, name, token) {
      const url = actionUrl('verify-email', token);
      return send({
        to: email,
        subject: 'Verify your SkillSwap email',
        text: `Hi ${name},\n\nWelcome to SkillSwap! Confirm your email address by opening this link (valid for 24 hours):\n${url}\n\nIf you did not create a SkillSwap account, you can ignore this email.`,
        actionUrl: url,
      });
    },
    async sendPasswordReset(email, name, token) {
      const url = actionUrl('reset-password', token);
      return send({
        to: email,
        subject: 'Reset your SkillSwap password',
        text: `Hi ${name},\n\nWe received a request to reset your SkillSwap password. Open this link to choose a new one (valid for 1 hour):\n${url}\n\nIf you did not request this, you can ignore this email — your password will not change.`,
        actionUrl: url,
      });
    },
  };
}

module.exports = { createMailer };
