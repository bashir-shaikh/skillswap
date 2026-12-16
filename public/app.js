'use strict';
/* SkillSwap frontend — vanilla JS talking to the REST API in src/app.js. */

const state = {
  token: localStorage.getItem('skillswap_token') || null,
  me: null,
  connections: [],
  chatWith: null,
  config: { demoEnabled: false },
};

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const title = (s) => String(s || '').replace(/\b\w/g, (c) => c.toUpperCase());
const initials = (name) => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
const csv = (v) => v.split(',').map((s) => s.trim()).filter(Boolean);

function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  setTimeout(() => el.classList.add('hidden'), 3200);
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    method: options.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

// ---------- views ----------
function showView(name) {
  document.querySelectorAll('.view').forEach((v) => v.classList.add('hidden'));
  $('landingView').classList.toggle('hidden', Boolean(state.me));
  if (!state.me) return;
  $(`${name}View`).classList.remove('hidden');
  document.querySelectorAll('.nav-btn').forEach((b) =>
    b.classList.toggle('active', b.dataset.view === name));
  ({ matches: loadMatches, explore: loadExplore, connections: loadConnections,
     messages: loadConversations, sessions: loadSessions, progress: loadProgress,
     profile: loadProfile }[name] || (() => {}))();
}

function updateVerifyBanner() {
  $('verifyBanner').classList.toggle('hidden', !state.me || state.me.emailVerified);
}

function setLoggedIn(user, token) {
  state.me = user;
  updateVerifyBanner();
  if (token) { state.token = token; localStorage.setItem('skillswap_token', token); }
  $('mainNav').classList.remove('hidden');
  $('logoutBtn').classList.remove('hidden');
  $('whoami').textContent = `Hi, ${user.name.split(' ')[0]}`;
  refreshConnectionBadge();
  showView('matches');
}

function setLoggedOut() {
  state.me = null; state.token = null; state.chatWith = null;
  updateVerifyBanner();
  localStorage.removeItem('skillswap_token');
  $('mainNav').classList.add('hidden');
  $('logoutBtn').classList.add('hidden');
  $('whoami').textContent = '';
  showView('landing');
  loadStats();
}

// ---------- person cards ----------
function personCard(user) {
  const m = user.match;
  const chips = (list, kind) => list.map((s) =>
    `<span class="chip ${kind}">${esc(title(s.skill))}${s.level ? ` · ${esc(s.level)}` : ''}</span>`).join('') || '<span class="chip">—</span>';
  return `
  <article class="person">
    <div class="person-head">
      <div class="avatar">${esc(initials(user.name))}</div>
      <div>
        <h3>${esc(user.name)}${user.isDemo ? ' <small class="pill">demo</small>' : ''}</h3>
        <div class="person-meta">${esc(user.location || 'Anywhere')}
          ${user.languages ? ` · ${esc(user.languages)}` : ''}
          ${user.timezone ? ` · ${esc(user.timezone)}` : ''}
          ${user.emailVerified ? ' · ✓ email verified' : ''}
          ${user.rating ? ` · ★ ${user.rating} (${user.reviewCount} review${user.reviewCount === 1 ? '' : 's'})` : ' · No reviews yet'}</div>
        ${user.availability ? `<div class="person-meta">Available: ${esc(user.availability)}</div>` : ''}
      </div>
      ${m ? `<div class="score ${m.isMutual ? 'mutual' : ''}">${m.score}<small>${m.isMutual ? 'mutual match' : 'match score'}</small></div>` : ''}
    </div>
    <p class="bio">${esc(user.bio || '')}</p>
    <div class="chips"><em>Teaches</em>${chips(user.teach, 'teach')}</div>
    <div class="chips"><em>Learns</em>${chips(user.learn, 'learn')}</div>
    ${m ? `<ul class="reasons">${m.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
    <div class="person-actions">
      <button class="btn primary small" data-connect="${user.id}">Send connection request</button>
      <button class="btn small" data-report="${user.id}" data-name="${esc(user.name)}">Report</button>
      <button class="btn small" data-block="${user.id}" data-name="${esc(user.name)}">Block</button>
    </div>
  </article>`;
}

function bindSafetyButtons(container) {
  container.querySelectorAll('[data-report]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const reason = prompt(
        `Report ${btn.dataset.name}. Reason — type one of: spam, harassment, inappropriate, scam, fake-profile, other`, 'spam');
      if (!reason) return;
      const details = prompt('Anything we should know? (optional)', '') || '';
      try {
        const { message } = await api('/api/reports', { method: 'POST',
          body: { userId: Number(btn.dataset.report), reason: reason.trim().toLowerCase(), details } });
        toast(message);
      } catch (e) { toast(e.message); }
    });
  });
  container.querySelectorAll('[data-block]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm(`Block ${btn.dataset.name}? They will no longer see your profile or contact you.`)) return;
      try {
        const { message } = await api('/api/blocks', { method: 'POST',
          body: { userId: Number(btn.dataset.block) } });
        toast(message);
        showView(document.querySelector('.nav-btn.active')?.dataset.view || 'matches');
      } catch (e) { toast(e.message); }
    });
  });
}

function bindConnectButtons(container) {
  bindSafetyButtons(container);
  container.querySelectorAll('[data-connect]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        await api('/api/connections', { method: 'POST', body: { toUserId: Number(btn.dataset.connect),
          message: `Hi! I think we could swap skills — check my profile.` } });
        toast('Connection request sent.');
        btn.textContent = 'Request sent';
        refreshConnectionBadge();
      } catch (e) { toast(e.message); btn.disabled = false; }
    });
  });
}

async function loadMatches() {
  const { matches } = await api('/api/matches');
  $('matchesGrid').innerHTML = matches.length
    ? matches.map(personCard).join('')
    : '<p class="sub">No other users yet. Add skills to your profile to improve matching.</p>';
  bindConnectButtons($('matchesGrid'));
}

async function loadExplore() {
  const params = new URLSearchParams({
    search: $('searchInput').value, skill: $('skillInput').value, location: $('locationInput').value,
  });
  const { users } = await api(`/api/users?${params}`);
  $('exploreGrid').innerHTML = users.length
    ? users.map(personCard).join('')
    : '<p class="sub">Nobody matches those filters yet. Try a broader search.</p>';
  bindConnectButtons($('exploreGrid'));
}

// ---------- connections ----------
async function refreshConnectionBadge() {
  if (!state.me) return;
  const { connections } = await api('/api/connections');
  state.connections = connections;
  const pending = connections.filter((c) => c.direction === 'incoming' && c.status === 'pending').length;
  $('connBadge').textContent = pending;
  $('connBadge').classList.toggle('hidden', pending === 0);
}

async function loadConnections() {
  await refreshConnectionBadge();
  const list = state.connections;
  $('connectionsList').innerHTML = list.length ? list.map((c) => `
    <div class="list-item">
      <div class="avatar">${esc(initials(c.otherUser.name))}</div>
      <div class="grow">
        <strong>${esc(c.otherUser.name)}</strong> <span class="pill ${c.status}">${c.status}</span>
        <p>${c.direction === 'incoming' ? 'Wants to connect with you' : 'You sent this request'}
           ${c.message ? `· “${esc(c.message)}”` : ''}</p>
        <p>Teaches: ${c.otherUser.teach.map((s) => esc(title(s.skill))).join(', ') || '—'} ·
           Learns: ${c.otherUser.learn.map((s) => esc(title(s.skill))).join(', ') || '—'}</p>
      </div>
      ${c.direction === 'incoming' && c.status === 'pending' ? `
        <button class="btn primary small" data-accept="${c.id}">Accept</button>
        <button class="btn small" data-decline="${c.id}">Decline</button>` : ''}
      ${c.status === 'accepted' ? `
        <button class="btn small" data-message="${c.otherUser.id}">Message</button>
        <button class="btn small" data-review="${c.otherUser.id}" data-name="${esc(c.otherUser.name)}">Review</button>` : ''}
    </div>`).join('')
    : '<p class="sub">No connections yet — send a request from Matches or Explore.</p>';

  const respond = async (id, status) => {
    await api(`/api/connections/${id}`, { method: 'PATCH', body: { status } });
    toast(status === 'accepted' ? 'Connected! You can now message each other.' : 'Request declined.');
    loadConnections();
  };
  $('connectionsList').querySelectorAll('[data-accept]').forEach((b) =>
    b.addEventListener('click', () => respond(b.dataset.accept, 'accepted')));
  $('connectionsList').querySelectorAll('[data-decline]').forEach((b) =>
    b.addEventListener('click', () => respond(b.dataset.decline, 'declined')));
  $('connectionsList').querySelectorAll('[data-message]').forEach((b) =>
    b.addEventListener('click', () => { showView('messages'); openChat(Number(b.dataset.message)); }));
  $('connectionsList').querySelectorAll('[data-review]').forEach((b) =>
    b.addEventListener('click', async () => {
      const rating = Number(prompt(`Rate ${b.dataset.name} (1–5 stars):`, '5'));
      if (!rating) return;
      const comment = prompt('Short review (optional):', '') || '';
      try {
        await api('/api/reviews', { method: 'POST',
          body: { toUserId: Number(b.dataset.review), rating, comment } });
        toast('Thanks — review saved.');
      } catch (e) { toast(e.message); }
    }));
}

const acceptedPartners = () =>
  state.connections.filter((c) => c.status === 'accepted').map((c) => c.otherUser);

// ---------- messages ----------
async function loadConversations() {
  await refreshConnectionBadge();
  const partners = acceptedPartners();
  $('conversationList').innerHTML = partners.length
    ? partners.map((u) => `<button data-chat="${u.id}" class="${state.chatWith === u.id ? 'active' : ''}">${esc(u.name)}</button>`).join('')
    : '<p class="sub">Connect with someone first — messaging unlocks after they accept.</p>';
  $('conversationList').querySelectorAll('[data-chat]').forEach((b) =>
    b.addEventListener('click', () => openChat(Number(b.dataset.chat))));
  if (state.chatWith) openChat(state.chatWith);
}

async function openChat(userId) {
  state.chatWith = userId;
  document.querySelectorAll('[data-chat]').forEach((b) =>
    b.classList.toggle('active', Number(b.dataset.chat) === userId));
  const { messages, otherUser } = await api(`/api/messages/${userId}`);
  $('chatHeader').textContent = `Chat with ${otherUser.name}`;
  $('chatForm').classList.remove('hidden');
  $('chatMessages').innerHTML = messages.length
    ? messages.map((m) => `<div class="bubble ${m.from_user_id === state.me.id ? 'mine' : ''}">${esc(m.body)}</div>`).join('')
    : '<p class="sub">Say hello and plan your first swap session.</p>';
  $('chatMessages').scrollTop = $('chatMessages').scrollHeight;
}

// ---------- sessions ----------
async function loadSessions() {
  await refreshConnectionBadge();
  const partners = acceptedPartners();
  $('sessionPartner').innerHTML = partners.length
    ? partners.map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join('')
    : '<option value="">Connect with someone first</option>';
  const { sessions } = await api('/api/sessions');
  $('sessionsList').innerHTML = sessions.length ? sessions.map((s) => `
    <div class="list-item">
      <div class="grow">
        <strong>${esc(s.title)}</strong> <span class="pill ${s.status}">${s.status}</span>
        <p>With ${esc(s.otherUser.name)} · ${esc(title(s.skill))} · ${new Date(s.starts_at).toLocaleString()}
           · ${s.duration_minutes} min · ${esc(s.mode)}</p>
        ${s.notes ? `<p>${esc(s.notes)}</p>` : ''}
      </div>
      ${s.status === 'scheduled' ? `
        <button class="btn primary small" data-complete="${s.id}">Mark completed</button>
        <button class="btn small" data-cancel="${s.id}">Cancel</button>` : ''}
    </div>`).join('')
    : '<p class="sub">No sessions yet. Schedule your first learning session above.</p>';
  const setStatus = async (id, status) => {
    await api(`/api/sessions/${id}`, { method: 'PATCH', body: { status } });
    toast(`Session ${status}.`);
    loadSessions();
  };
  $('sessionsList').querySelectorAll('[data-complete]').forEach((b) =>
    b.addEventListener('click', () => setStatus(b.dataset.complete, 'completed')));
  $('sessionsList').querySelectorAll('[data-cancel]').forEach((b) =>
    b.addEventListener('click', () => setStatus(b.dataset.cancel, 'cancelled')));
}

// ---------- progress ----------
async function loadProgress() {
  const { progress } = await api('/api/progress');
  $('progressList').innerHTML = progress.length ? progress.map((p) => `
    <div class="list-item"><div class="grow">
      <strong>${esc(title(p.skill))}</strong> — ${p.percent}%
      ${p.goal ? `<p>Goal: ${esc(p.goal)}</p>` : ''}
      ${p.notes ? `<p>${esc(p.notes)}</p>` : ''}
      <div class="progress-bar"><div style="width:${p.percent}%"></div></div>
    </div></div>`).join('')
    : '<p class="sub">No progress tracked yet. Add a skill above and update it after each session.</p>';
}

// ---------- profile ----------
async function loadProfile() {
  const { user } = await api('/api/me');
  state.me = user;
  $('profileName').value = user.name;
  $('profileLocation').value = user.location || '';
  $('profileLanguages').value = user.languages || '';
  $('profileTimezone').value = user.timezone || '';
  $('profileAvailability').value = user.availability || '';
  updateVerifyBanner();
  $('profileBio').value = user.bio || '';
  $('profileTeach').value = user.teach.map((s) => title(s.skill)).join(', ');
  $('profileLearn').value = user.learn.map((s) => title(s.skill)).join(', ');
  const { reviews } = await api(`/api/users/${user.id}/reviews`);
  $('myReviews').innerHTML = reviews.length ? reviews.map((r) => `
    <p>★ ${r.rating} from <strong>${esc(r.fromUser.name)}</strong>
       ${r.skill ? `for ${esc(title(r.skill))}` : ''} — ${esc(r.comment || '')}</p>`).join('')
    : '<p class="sub">No reviews yet. Complete a session and ask your partner to review you.</p>';
}

// ---------- landing ----------
async function loadStats() {
  try {
    const s = await api('/api/stats');
    $('statsLine').textContent =
      `${s.users} people · ${s.skills} skills · ${s.connections} swaps connected · ${s.sessions} sessions scheduled`;
  } catch { /* stats are decorative */ }
}

// ---------- wiring ----------
document.querySelectorAll('.nav-btn').forEach((b) =>
  b.addEventListener('click', () => showView(b.dataset.view)));
$('logoutBtn').addEventListener('click', async () => {
  try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* already signed out */ }
  setLoggedOut();
});
$('resendVerifyBtn').addEventListener('click', async () => {
  try {
    const { message } = await api('/api/auth/resend-verification', { method: 'POST' });
    toast(message);
  } catch (e) { toast(e.message); }
});
$('exportDataBtn').addEventListener('click', async () => {
  const res = await fetch('/api/me/export', {
    headers: { Authorization: `Bearer ${state.token}` },
  });
  if (!res.ok) { toast('Could not export your data. Please try again.'); return; }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'skillswap-my-data.json'; a.click();
  URL.revokeObjectURL(url);
});
$('deleteAccountBtn').addEventListener('click', async () => {
  if (!confirm('Permanently delete your SkillSwap account and all your data? This cannot be undone.')) return;
  const password = prompt('Enter your password to confirm account deletion:');
  if (!password) return;
  try {
    await api('/api/me', { method: 'DELETE', body: { password } });
    toast('Your account has been deleted.');
    setLoggedOut();
  } catch (e) { toast(e.message); }
});
$('searchBtn').addEventListener('click', loadExplore);
['searchInput', 'skillInput', 'locationInput'].forEach((id) =>
  $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') loadExplore(); }));

function showAuthForm(which) {
  for (const id of ['loginForm', 'registerForm', 'forgotForm', 'resetForm']) {
    $(id).classList.toggle('hidden', id !== which);
  }
  $('tabLogin').classList.toggle('active', which === 'loginForm');
  $('tabRegister').classList.toggle('active', which === 'registerForm');
  $('authError').textContent = '';
}
$('tabLogin').addEventListener('click', () => showAuthForm('loginForm'));
$('tabRegister').addEventListener('click', () => showAuthForm('registerForm'));
$('forgotLink').addEventListener('click', (e) => { e.preventDefault(); showAuthForm('forgotForm'); });
$('backToLoginLink').addEventListener('click', (e) => { e.preventDefault(); showAuthForm('loginForm'); });

$('forgotForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const { message } = await api('/api/auth/forgot-password', { method: 'POST',
      body: { email: $('forgotEmail').value } });
    $('authMessage').textContent = message;
    showAuthForm('loginForm');
  } catch (err) { $('authError').textContent = err.message; }
});

$('resetForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const token = new URLSearchParams(location.search).get('token');
  try {
    const { message } = await api('/api/auth/reset-password', { method: 'POST',
      body: { token, password: $('resetPassword').value } });
    history.replaceState(null, '', '/');
    $('authMessage').textContent = message;
    showAuthForm('loginForm');
  } catch (err) { $('authError').textContent = err.message; }
});

async function doLogin(email, password) {
  const { token, user } = await api('/api/auth/login', { method: 'POST', body: { email, password } });
  setLoggedIn(user, token);
  toast(`Welcome back, ${user.name.split(' ')[0]}!`);
}

$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try { await doLogin($('loginEmail').value, $('loginPassword').value); }
  catch (err) { $('authError').textContent = err.message; }
});
$('demoLoginBtn').addEventListener('click', async () => {
  try { await doLogin('aarav@demo.skillswap.app', 'demo1234'); }
  catch (err) { $('authError').textContent = err.message; }
});
$('registerForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const result = await api('/api/auth/register', { method: 'POST', body: {
      name: $('regName').value, email: $('regEmail').value, password: $('regPassword').value,
      location: $('regLocation').value, bio: $('regBio').value,
      languages: $('regLanguages').value, timezone: $('regTimezone').value,
      availability: $('regAvailability').value,
      teach: csv($('regTeach').value), learn: csv($('regLearn').value),
    } });
    if (result.verificationRequired) {
      $('authMessage').textContent =
        'Profile created. Please check your email and click the verification link, then log in.';
      showAuthForm('loginForm');
      return;
    }
    setLoggedIn(result.user, result.token);
    toast('Profile created — check your email to verify your address. Here are your matches.');
  } catch (err) { $('authError').textContent = err.message; }
});

$('chatForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = $('chatInput').value.trim();
  if (!body || !state.chatWith) return;
  $('chatInput').value = '';
  await api('/api/messages', { method: 'POST', body: { toUserId: state.chatWith, body } });
  openChat(state.chatWith);
});

$('sessionForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/sessions', { method: 'POST', body: {
      withUserId: Number($('sessionPartner').value), skill: $('sessionSkill').value,
      title: $('sessionTitle').value, startsAt: new Date($('sessionWhen').value).toISOString(),
      durationMinutes: Number($('sessionDuration').value), mode: $('sessionMode').value,
      notes: $('sessionNotes').value,
    } });
    toast('Session scheduled.');
    loadSessions();
  } catch (err) { toast(err.message); }
});

$('progressPercent').addEventListener('input', (e) => {
  $('progressPercentLabel').textContent = `${e.target.value}%`;
});
$('progressForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await api('/api/progress', { method: 'POST', body: {
    skill: $('progressSkill').value, goal: $('progressGoal').value,
    percent: Number($('progressPercent').value), notes: $('progressNotes').value,
  } });
  toast('Progress saved.');
  loadProgress();
});

$('profileForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const { user } = await api('/api/me/profile', { method: 'PUT', body: {
    name: $('profileName').value, location: $('profileLocation').value, bio: $('profileBio').value,
    languages: $('profileLanguages').value, timezone: $('profileTimezone').value,
    availability: $('profileAvailability').value,
    teach: csv($('profileTeach').value), learn: csv($('profileLearn').value),
  } });
  state.me = user;
  $('profileSaved').textContent = 'Saved. Your matches have been recalculated.';
  toast('Profile updated.');
});

// ---------- boot ----------
(async () => {
  loadStats();
  try {
    state.config = await api('/api/config');
    if (state.config.demoEnabled) {
      $('demoLoginBtn').classList.remove('hidden');
      $('demoHint').classList.remove('hidden');
      $('demoFooterNote').classList.remove('hidden');
    }
  } catch { /* demo stays hidden if config cannot load */ }

  const params = new URLSearchParams(location.search);
  if (location.pathname === '/verify-email' && params.get('token')) {
    try {
      const { message } = await api('/api/auth/verify-email', { method: 'POST',
        body: { token: params.get('token') } });
      $('authMessage').textContent = message;
    } catch (err) {
      $('authError').textContent = err.message;
    }
    history.replaceState(null, '', '/');
    showAuthForm('loginForm');
  }
  if (location.pathname === '/reset-password') {
    showAuthForm(params.get('token') ? 'resetForm' : 'forgotForm');
    if (!params.get('token')) {
      $('authError').textContent = 'That reset link is missing its token. Request a new one below.';
    }
  }
  // Default the timezone fields to the visitor's own timezone.
  const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  if (localTz) {
    if (!$('regTimezone').value) $('regTimezone').value = localTz;
  }
  if (state.token) {
    try {
      const { user } = await api('/api/me');
      setLoggedIn(user);
      return;
    } catch { state.token = null; localStorage.removeItem('skillswap_token'); }
  }
  showView('landing');
})();
