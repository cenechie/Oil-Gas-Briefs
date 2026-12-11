// Nigeria Oil & Gas Tax Intelligence — client.
// Hash routes: #/  #/subscribe[?tier=x]  #/portal  #/admin

import { mountEditor, toolbarHtml } from './editor.js';

const view = document.getElementById('view');
let config = { tiers: [], goal: 0 };

// ---------- helpers ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const naira = n => '₦' + Number(n || 0).toLocaleString('en-NG');
const fmtDate = iso => new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
const tierName = id => config.tiers.find(t => t.id === id)?.name || id;

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body !== undefined || method !== 'GET' ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'same-origin'
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status });
  return data;
}

// Header reflects whether a subscriber is signed in.
function refreshNav(subscriber) {
  document.getElementById('nav-portal').textContent = subscriber ? 'My briefs' : 'Sign in';
  document.getElementById('nav-signup').hidden = !!subscriber;
}

function notice(el, kind, text) { el.className = `notice ${kind}`; el.textContent = text; }

function formData(form) { return Object.fromEntries(new FormData(form).entries()); }

async function withBusy(form, fn) {
  const btn = form.querySelector('button[type=submit]');
  if (btn) btn.disabled = true;
  try { await fn(); } finally { if (btn) btn.disabled = false; }
}

function briefCard(b, { excerpt = false, admin = false } = {}) {
  return `
    <article class="brief-card${b.published === false ? ' draft' : ''}">
      <div class="brief-stamp">No. ${String(b.id).padStart(4, '0')} &middot; ${b.published === false
        ? `UNPUBLISHED &middot; ${b.publishedAt ? `first published ${fmtDate(b.publishedAt)}` : `draft started ${fmtDate(b.createdAt)}`}`
        : fmtDate(b.publishedAt || b.createdAt)}</div>
      <h3 class="brief-title">${esc(b.title)}<span class="tier-flag">${esc(tierName(b.tier))}</span></h3>
      <div class="brief-body${excerpt ? ' excerpt' : ''}">${excerpt ? esc(b.excerpt) : b.body /* cleaned by the server */}</div>
      ${admin ? `<div class="brief-actions">
        ${b.published === false ? `<button class="small-btn" data-action="edit-brief" data-id="${b.id}">Edit</button>` : ''}
        <button class="small-btn" data-action="toggle-brief" data-id="${b.id}" data-published="${b.published ? '1' : '0'}">${b.published ? 'Unpublish' : 'Publish'}</button>
        <button class="small-btn danger" data-action="delete-brief" data-id="${b.id}">Delete</button>
      </div>` : ''}
    </article>`;
}

function tierOptions(selected) {
  return config.tiers.map(t => `<option value="${t.id}"${t.id === selected ? ' selected' : ''}>${esc(t.name)} — ${esc(t.price)}</option>`).join('');
}

// ---------- views ----------
async function renderHome() {
  const { briefs } = await api('/api/briefs/latest');
  view.innerHTML = `
    <section class="hero">
      <div class="eyebrow">NIGERIA OIL &amp; GAS TAX INTELLIGENCE</div>
      <h1>The technical briefing for teams operating in the Nigerian oil and gas industry.</h1>
      <p class="lede">What changed, what it means for your numbers, and what the tax authority is likely to flag next — delivered as clear, written analysis.</p>
    </section>
    <section class="section">
      <h2 class="section-head">The Problem</h2>
      <div class="prose"><p>Nigeria's oil and gas tax landscape has shifted substantially with the Nigeria Tax Act, active PSC cost-recovery disputes, and heightened transfer pricing scrutiny. Most finance and compliance teams learn about these changes after they've already affected a filing, an audit, or a contract position.</p></div>
    </section>
    <section class="section">
      <h2 class="section-head">Pricing &amp; Tiers</h2>
      <div class="tier-grid">${config.tiers.map(t => `
        <div class="tier-card${t.featured ? ' featured' : ''}">
          <div class="tier-name">${esc(t.name)}</div>
          <div class="tier-price">${esc(t.price)}</div>
          <div class="tier-desc">${esc(t.desc)}</div>
          <a class="btn secondary" href="#/subscribe?tier=${t.id}">Request this tier</a>
        </div>`).join('')}
      </div>
    </section>
    <section class="section">
      <h2 class="section-head">Latest Briefs</h2>
      ${briefs.length ? briefs.map(b => briefCard(b, { excerpt: true })).join('') : '<div class="empty">No briefs published yet.</div>'}
      <div class="btn-row">
        <a class="btn" href="#/subscribe">Sign up</a>
        <a class="btn secondary" href="#/portal">Sign in</a>
      </div>
    </section>`;
}

function renderSubscribe(params) {
  const tier = params.get('tier') || 'corporate';
  view.innerHTML = `
    <h2 class="section-head">Sign Up</h2>
    <div class="prose"><p>Create your subscriber account: enter your details and choose a password. You'll use your email and this password to sign in whenever you come back. A member of the team will follow up to arrange payment; your briefs unlock as soon as your subscription is activated.</p>
      <p>Already subscribed? <a href="#/portal">Sign in</a>.</p></div>
    <form class="stack" id="subscribe-form" novalidate>
      <div><label for="s-name">Full name</label><input id="s-name" required name="name" autocomplete="name"></div>
      <div><label for="s-email">Work email</label><input id="s-email" required name="email" type="email" autocomplete="email"></div>
      <div><label for="s-company">Company</label><input id="s-company" required name="company" autocomplete="organization"></div>
      <div><label for="s-tier">Tier</label><select id="s-tier" name="tier">${tierOptions(tier)}</select></div>
      <div><label for="s-pw">Portal password</label><input id="s-pw" required name="password" type="password" minlength="8" autocomplete="new-password"><div class="hint">At least 8 characters.</div></div>
      <button class="btn" type="submit">Create account</button>
    </form>
    <div id="msg" class="notice" role="status"></div>`;

  const form = document.getElementById('subscribe-form');
  const msg = document.getElementById('msg');
  form.addEventListener('submit', e => {
    e.preventDefault();
    withBusy(form, async () => {
      try {
        await api('/api/subscribe', { method: 'POST', body: formData(form) });
        location.hash = '#/portal?welcome=1';
      } catch (err) { notice(msg, 'error', err.message); }
    });
  });
}

async function renderPortal(params) {
  const me = await api('/api/me');
  refreshNav(me.subscriber);
  if (!me.subscriber) {
    view.innerHTML = `
      <h2 class="section-head">Sign In</h2>
      <div class="prose"><p>Sign in with the email and password you chose when you signed up.</p></div>
      <form class="stack" id="login-form">
        <div><label for="l-email">Email</label><input id="l-email" required name="email" type="email" autocomplete="email"></div>
        <div><label for="l-pw">Password</label><input id="l-pw" required name="password" type="password" autocomplete="current-password"></div>
        <button class="btn" type="submit">Sign in</button>
      </form>
      <div id="msg" class="notice" role="status"></div>
      <p class="muted">New here? <a href="#/subscribe">Sign up</a>.</p>
      <p class="muted">Forgotten your password? Contact the team and we'll reset it for you.</p>`;
    const form = document.getElementById('login-form');
    form.addEventListener('submit', e => {
      e.preventDefault();
      withBusy(form, async () => {
        try { await api('/api/login', { method: 'POST', body: formData(form) }); location.hash = '#/portal'; route(); }
        catch (err) { notice(document.getElementById('msg'), 'error', err.message); }
      });
    });
    return;
  }

  const s = me.subscriber;
  const welcome = params.get('welcome') === '1';
  view.innerHTML = `
    ${welcome ? `<div class="notice success">Your account is created. We'll follow up at <strong>${esc(s.email)}</strong> to arrange payment. Next time, sign in with this email and your password.</div>` : ''}
    <h2 class="section-head">${welcome ? 'Welcome' : 'Welcome back'}, ${esc(s.name.split(' ')[0])}</h2>
    <div class="prose">
      <p>${esc(s.company)} &middot; Tier: <strong>${esc(tierName(s.tier))}</strong> &middot; Status: <span class="pill ${s.status === 'active' ? 'active' : 'pending'}">${esc(s.status)}</span></p>
    </div>
    <div class="btn-row"><button class="btn secondary" id="logout">Sign out</button></div>
    <section class="section">
      <h2 class="section-head">Your Briefs</h2>
      ${s.status !== 'active'
        ? '<div class="notice">Your subscription is pending activation. Your briefs will appear here once payment is confirmed.</div>'
        : me.briefs.length ? me.briefs.map(b => briefCard(b)).join('') : '<div class="empty">No briefs for your tier yet.</div>'}
    </section>`;
  document.getElementById('logout').addEventListener('click', async () => { await api('/api/logout', { method: 'POST' }); location.hash = '#/portal'; route(); });
}

let adminFilter = { q: '', status: 'all' };
let editingBrief = null; // draft currently loaded into the brief form
let briefEditor = null;  // the mounted formatting editor

// Re-rendering the admin page (filters, activating subscribers, …) must not wipe a brief being written.
function snapshotBriefForm() {
  const form = document.getElementById('brief-form');
  if (!form || !briefEditor) return null;
  return {
    title: form.elements.title.value, tier: form.elements.tier.value, draft: form.elements.draft.checked,
    body: briefEditor.isBlank() ? '' : briefEditor.getHTML()
  };
}

async function renderAdmin({ keepForm = true } = {}) {
  const saved = keepForm ? snapshotBriefForm() : null;
  const { admin } = await api('/api/admin/session');
  if (!admin) {
    view.innerHTML = `
      <h2 class="section-head">Admin</h2>
      <form class="stack" id="admin-login">
        <div><label for="a-pw">Passcode</label><input id="a-pw" required name="passcode" type="password" autocomplete="current-password"></div>
        <button class="btn" type="submit">Unlock</button>
      </form>
      <div id="msg" class="notice" role="status"></div>`;
    const form = document.getElementById('admin-login');
    form.addEventListener('submit', e => {
      e.preventDefault();
      withBusy(form, async () => {
        try { await api('/api/admin/login', { method: 'POST', body: formData(form) }); route(); }
        catch (err) { notice(document.getElementById('msg'), 'error', err.message); }
      });
    });
    return;
  }

  const d = await api('/api/admin/dashboard');
  const pct = Math.min(100, Math.round((d.mrr / d.goal) * 100));
  const q = adminFilter.q.toLowerCase();
  const subs = d.subscribers.filter(s =>
    (adminFilter.status === 'all' || s.status === adminFilter.status) &&
    (!q || [s.name, s.company, s.email].some(v => v.toLowerCase().includes(q))));

  view.innerHTML = `
    <div class="btn-row"><button class="btn secondary" id="admin-logout">Lock admin</button></div>
    <section class="section">
      <h2 class="section-head">Revenue Gauge</h2>
      <div class="gauge-wrap">
        ${gaugeSvg(pct)}
        <div class="gauge-readout">
          <div class="big">${naira(d.mrr)}</div>
          <div class="label">of ${naira(d.goal)} monthly goal &middot; ${d.activeCount} active &middot; ${d.pendingCount} pending</div>
        </div>
      </div>
    </section>

    <section class="section">
      <h2 class="section-head">Requests &amp; Subscribers (${d.subscribers.length})</h2>
      <div class="filter-row">
        <input id="f-q" type="search" placeholder="Search name, company, email" value="${esc(adminFilter.q)}" aria-label="Search subscribers">
        <select id="f-status" aria-label="Filter by status">
          ${['all', 'pending', 'active'].map(v => `<option value="${v}"${adminFilter.status === v ? ' selected' : ''}>${v === 'all' ? 'All statuses' : v}</option>`).join('')}
        </select>
      </div>
      ${subs.length === 0 ? '<div class="empty">No matching requests.</div>' : `
      <div class="table-wrap"><table>
        <thead><tr><th>Name</th><th>Company</th><th>Email</th><th>Tier</th><th>Requested</th><th>Status</th><th>Action</th></tr></thead>
        <tbody>${subs.map(s => `
          <tr>
            <td>${esc(s.name)}</td>
            <td>${esc(s.company)}</td>
            <td><a href="mailto:${esc(s.email)}">${esc(s.email)}</a></td>
            <td>${esc(tierName(s.tier))}</td>
            <td>${fmtDate(s.createdAt)}</td>
            <td><span class="pill ${s.status === 'active' ? 'active' : 'pending'}">${esc(s.status)}</span></td>
            <td class="row-actions"><button class="small-btn" data-action="set-status" data-id="${s.id}" data-status="${s.status === 'active' ? 'pending' : 'active'}">${s.status === 'active' ? 'Pause' : 'Activate'}</button>
              <button class="small-btn" data-action="reset-password" data-id="${s.id}" data-email="${esc(s.email)}">Reset password</button></td>
          </tr>`).join('')}
        </tbody>
      </table></div>`}
    </section>

    <section class="section">
      <h2 class="section-head" id="brief-form-head">${editingBrief ? `Edit Draft No. ${String(editingBrief.id).padStart(4, '0')}` : 'Publish a Brief'}</h2>
      <form class="stack wide" id="brief-form">
        <div><label for="b-title">Title</label><input id="b-title" required name="title" value="${esc(editingBrief?.title ?? '')}"></div>
        <div><label for="b-tier">Minimum tier required to read</label>
          <select id="b-tier" name="tier">${config.tiers.map(t => `<option value="${t.id}"${editingBrief?.tier === t.id ? ' selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div>
        <div>
          <label id="b-body-label">Body</label>
          <div class="editor" id="b-editor">
            <div class="editor-toolbar" role="toolbar" aria-label="Formatting" aria-controls="b-body">${toolbarHtml()}</div>
            <div class="editor-area brief-body" id="b-body" contenteditable="true" role="textbox" aria-multiline="true" aria-labelledby="b-body-label" spellcheck="true"></div>
          </div>
          <div class="hint">Select words, then use the toolbar (or Ctrl+B, Ctrl+I, Ctrl+U). The first paragraph is shown as the public teaser.</div>
        </div>
        <label class="check"><input type="checkbox" name="draft"${editingBrief ? ' checked' : ''}> ${editingBrief ? 'Keep as unpublished draft' : 'Save as unpublished draft'}</label>
        <div class="btn-row tight">
          <button class="btn" type="submit">${editingBrief ? 'Save changes' : 'Publish brief'}</button>
          ${editingBrief ? '<button class="btn secondary" type="button" id="cancel-edit">Cancel editing</button>' : ''}
        </div>
      </form>
      <div id="brief-msg" class="notice" role="status"></div>
    </section>

    <section class="section">
      <h2 class="section-head">Backup</h2>
      <div class="prose">
        <p>Download a copy of every subscriber and brief. Do this regularly (weekly is a good habit) and keep the files somewhere safe, such as a company drive. The file includes subscribers' contact details and scrambled passwords, so treat it as confidential.</p>
        <p class="muted" id="last-backup"></p>
      </div>
      <div class="btn-row">
        <a class="btn" href="/api/admin/backup" id="backup-download" download>Download backup</a>
        <label class="btn secondary file-btn">Restore from backup…<input type="file" id="restore-file" accept="application/json,.json"></label>
      </div>
      <div id="backup-msg" class="notice" role="status"></div>
    </section>

    <section class="section">
      <h2 class="section-head">All Briefs (${d.briefs.length})</h2>
      ${d.briefs.length ? d.briefs.map(b => briefCard(b, { admin: true })).join('') : '<div class="empty">No briefs yet.</div>'}
    </section>`;

  const last = localStorage.getItem('ogti-last-backup');
  document.getElementById('last-backup').textContent = last
    ? `Last downloaded on this device: ${fmtDate(last)}.`
    : 'No backup downloaded on this device yet.';
  document.getElementById('backup-download').addEventListener('click', () => {
    localStorage.setItem('ogti-last-backup', new Date().toISOString());
    setTimeout(() => { document.getElementById('last-backup').textContent = `Last downloaded on this device: ${fmtDate(new Date().toISOString())}.`; }, 0);
  });
  document.getElementById('restore-file').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const msg = document.getElementById('backup-msg');
    let data;
    try { data = JSON.parse(await file.text()); }
    catch { return notice(msg, 'error', 'That file could not be read as a backup.'); }
    const n = { s: data?.subscribers?.length ?? '?', b: data?.briefs?.length ?? '?' };
    const when = data?.exportedAt ? fmtDate(data.exportedAt) : 'an unknown date';
    if (!confirm(`Restore the backup from ${when}?\n\nThis REPLACES everything now on the site with the backup's ${n.s} subscriber(s) and ${n.b} brief(s). Anything added since that backup will be lost, and subscribers will need to sign in again.\n\nTip: download a fresh backup first.`)) return;
    try {
      const r = await api('/api/admin/restore', { method: 'POST', body: data });
      await renderAdmin();
      notice(document.getElementById('backup-msg'), 'success', `Restored ${r.subscribers} subscriber(s) and ${r.briefs} brief(s).`);
    } catch (err) { notice(msg, 'error', err.message); }
  });

  document.getElementById('admin-logout').addEventListener('click', async () => { await api('/api/admin/logout', { method: 'POST' }); route(); });

  const fq = document.getElementById('f-q');
  fq.addEventListener('input', debounce(() => { adminFilter.q = fq.value; renderAdmin().then(() => {
    const el = document.getElementById('f-q'); el.focus(); el.setSelectionRange(el.value.length, el.value.length);
  }); }, 250));
  document.getElementById('f-status').addEventListener('change', e => { adminFilter.status = e.target.value; renderAdmin(); });

  briefEditor = mountEditor(document.getElementById('b-editor'), saved ? saved.body : (editingBrief?.body ?? ''));
  document.getElementById('b-body-label').addEventListener('click', () => briefEditor.focus());
  if (saved) {
    const form = document.getElementById('brief-form');
    form.elements.title.value = saved.title; form.elements.tier.value = saved.tier; form.elements.draft.checked = saved.draft;
  }

  document.getElementById('cancel-edit')?.addEventListener('click', async () => { editingBrief = null; await renderAdmin({ keepForm: false }); });

  const bf = document.getElementById('brief-form');
  bf.addEventListener('submit', e => {
    e.preventDefault();
    withBusy(bf, async () => {
      const f = formData(bf);
      try {
        if (briefEditor.isBlank()) { notice(document.getElementById('brief-msg'), 'error', 'Write the body of the brief first.'); briefEditor.focus(); return; }
        const payload = { title: f.title, tier: f.tier, body: briefEditor.getHTML(), published: !f.draft };
        const wasEditing = !!editingBrief;
        if (editingBrief) await api(`/api/admin/briefs/${editingBrief.id}`, { method: 'PUT', body: payload });
        else await api('/api/admin/briefs', { method: 'POST', body: payload });
        editingBrief = null;
        await renderAdmin({ keepForm: false });
        notice(document.getElementById('brief-msg'), 'success',
          f.draft ? (wasEditing ? 'Draft updated.' : 'Draft saved.') : 'Brief published.');
      } catch (err) { notice(document.getElementById('brief-msg'), 'error', err.message); }
    });
  });
}

function gaugeSvg(pct) {
  const angle = -90 + (pct / 100) * 180;
  return `
    <svg width="160" height="100" viewBox="0 0 160 100" role="img" aria-label="${pct}% of monthly revenue goal">
      <path class="gauge-track" d="M 15 90 A 65 65 0 0 1 145 90"/>
      <path class="gauge-fill" d="M 15 90 A 65 65 0 0 1 145 90" stroke-dasharray="${(pct / 100) * 204.2} 204.2"/>
      <g transform="translate(80,90) rotate(${angle})"><line class="gauge-needle" x1="0" y1="0" x2="0" y2="-58"/></g>
      <circle class="gauge-hub" cx="80" cy="90" r="5"/>
      <text class="gauge-pct" x="80" y="78" text-anchor="middle">${pct}%</text>
    </svg>`;
}

function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

// Admin row/brief actions (event delegation; CSP forbids inline handlers).
view.addEventListener('click', async e => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const { action, id } = btn.dataset;
  let dropForm = false;
  btn.disabled = true;
  try {
    if (action === 'set-status') {
      await api(`/api/admin/subscribers/${id}/status`, { method: 'POST', body: { status: btn.dataset.status } });
    } else if (action === 'reset-password') {
      if (!confirm(`Reset the password for ${btn.dataset.email}? Their current password will stop working and they will be signed out.`)) { btn.disabled = false; return; }
      const r = await api(`/api/admin/subscribers/${id}/reset-password`, { method: 'POST' });
      prompt(`Temporary password for ${btn.dataset.email}. Copy it and send it to them; it will not be shown again.`, r.temporaryPassword);
    } else if (action === 'edit-brief') {
      const d = await api('/api/admin/dashboard');
      editingBrief = d.briefs.find(b => b.id === Number(id)) || null;
      await renderAdmin({ keepForm: false });
      document.getElementById('brief-form-head')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      document.getElementById('b-title')?.focus({ preventScroll: true });
      return;
    } else if (action === 'toggle-brief') {
      await api(`/api/admin/briefs/${id}`, { method: 'PATCH', body: { published: btn.dataset.published !== '1' } });
      if (editingBrief?.id === Number(id)) { editingBrief = null; dropForm = true; }
    } else if (action === 'delete-brief') {
      if (!confirm('Delete this brief permanently? This cannot be undone.')) { btn.disabled = false; return; }
      await api(`/api/admin/briefs/${id}`, { method: 'DELETE' });
      if (editingBrief?.id === Number(id)) { editingBrief = null; dropForm = true; }
    }
    await renderAdmin({ keepForm: !dropForm });
  } catch (err) {
    alert(err.message);
    if (err.status === 401) route(); else btn.disabled = false;
  }
});

// ---------- router ----------
async function route() {
  const [p, qs] = (location.hash.replace(/^#/, '') || '/').split('?');
  const params = new URLSearchParams(qs || '');
  const tab = p.startsWith('/subscribe') ? 'subscribe' : p.startsWith('/portal') ? 'portal' : p.startsWith('/admin') ? 'admin' : 'home';
  document.querySelectorAll('nav.tabs a').forEach(a => {
    const on = a.dataset.tab === tab;
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  try {
    if (tab === 'subscribe') renderSubscribe(params);
    else if (tab === 'portal') await renderPortal(params);
    else if (tab === 'admin') await renderAdmin();
    else await renderHome();
  } catch (err) {
    view.innerHTML = `<div class="notice error">${esc(err.message)}</div>`;
  }
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', route);
config = await api('/api/config');
if (!location.hash.startsWith('#/portal')) api('/api/me').then(m => refreshNav(m.subscriber)).catch(() => {});
route();
