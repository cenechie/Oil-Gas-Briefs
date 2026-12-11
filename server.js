// Nigeria Oil & Gas Tax Intelligence — web app server.
// Data lives in Postgres (see db.js).
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './db.js';
import { cleanHtml, textToHtml, teaserText, isBlank } from './richtext.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname, 'data');
const TRUST_PROXY = !!process.env.RAILWAY_ENVIRONMENT || process.env.TRUST_PROXY === '1';
const PUBLIC_DIR = path.join(__dirname, 'public');
const IS_PROD = process.env.NODE_ENV === 'production';
const SESSION_DAYS = 14;

let ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
if (!ADMIN_PASSWORD) {
  if (IS_PROD) {
    console.warn('ADMIN_PASSWORD is not set: the admin console is locked until it is.');
  } else {
    ADMIN_PASSWORD = 'admin-dev-only';
    console.warn('ADMIN_PASSWORD not set: using the development password "admin-dev-only".');
  }
}

// ---------- Business constants ----------
export const TIERS = [
  { id: 'individual', rank: 1, name: 'Individual', price: '₦25,000 – ₦40,000/mo', value: 32500,
    desc: 'For tax and finance professionals working independently. Monthly written briefing plus quarterly deep-dive.' },
  { id: 'corporate', rank: 2, name: 'Corporate Team', price: '₦200,000 – ₦350,000/mo', value: 275000, featured: true,
    desc: 'For finance/tax departments, up to 5 users. Adds PPT/PSC templates and priority written Q&A.' },
  { id: 'enterprise', rank: 3, name: 'Enterprise', price: '₦500,000 – ₦1,000,000/mo', value: 750000,
    desc: 'For IOCs, large indigenous producers, and law firms. Adds custom alerts and a quarterly review call.' }
];
const TIER = Object.fromEntries(TIERS.map(t => [t.id, t]));
const MRR_GOAL = 10_000_000;

// ---------- Database ----------
const db = await openDatabase({ dataDir: DATA_DIR });
console.log(`Database: ${db.kind}`);
const one = async (sql, p) => (await db.query(sql, p)).rows[0] || null;
const all = async (sql, p) => (await db.query(sql, p)).rows;
const run = async (sql, p) => (await db.query(sql, p)).count;

// ---------- Crypto helpers ----------
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
function verifyPassword(pw, stored) {
  const [, saltHex, hashHex] = String(stored).split('$');
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(pw, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}
const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');

// ---------- Sessions ----------
const COOKIE = { admin: 'ogti_admin', subscriber: 'ogti_sub' };

async function createSession(res, kind, subscriberId = null) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = Date.now() + SESSION_DAYS * 864e5;
  await run('INSERT INTO sessions (token_hash, kind, subscriber_id, expires_at) VALUES ($1,$2,$3,$4)',
    [sha256(token), kind, subscriberId, expires]);
  appendCookie(res, `${COOKIE[kind]}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${IS_PROD ? '; Secure' : ''}`);
}
async function readSession(req, kind) {
  const token = parseCookies(req)[COOKIE[kind]];
  if (!token) return null;
  return one('SELECT * FROM sessions WHERE token_hash = $1 AND kind = $2 AND expires_at > $3', [sha256(token), kind, Date.now()]);
}
async function destroySession(req, res, kind) {
  const token = parseCookies(req)[COOKIE[kind]];
  if (token) await run('DELETE FROM sessions WHERE token_hash = $1', [sha256(token)]);
  appendCookie(res, `${COOKIE[kind]}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}
function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function appendCookie(res, c) {
  const prev = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', prev ? [].concat(prev, c) : c);
}

// Per-IP throttle for login endpoints: 10 failed attempts per 15 minutes.
const attempts = new Map();
function attemptKey(req, key) {
  const fwd = TRUST_PROXY ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() : '';
  return `${key}:${fwd || req.socket.remoteAddress}`;
}
function throttled(req, key) {
  const rec = attempts.get(attemptKey(req, key));
  if (rec && Date.now() > rec.reset) { attempts.delete(attemptKey(req, key)); return false; }
  return !!rec && rec.n >= 10;
}
function recordFailure(req, key) {
  const id = attemptKey(req, key);
  const rec = attempts.get(id) || { n: 0, reset: Date.now() + 15 * 60e3 };
  rec.n++;
  attempts.set(id, rec);
}
const clearFailures = (req, key) => attempts.delete(attemptKey(req, key));

// ---------- HTTP helpers ----------
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

function send(res, status, body) {
  const json = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(json);
}
async function readJson(req, limit = 1_000_000) {
  let size = 0; const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new HttpError(413, 'Request too large.');
    chunks.push(c);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new HttpError(400, 'Invalid JSON.'); }
}
function str(v, field, { max = 200, min = 1 } = {}) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (s.length < min) throw new HttpError(400, `${field} is required.`);
  if (s.length > max) throw new HttpError(400, `${field} is too long.`);
  return s;
}
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ---------- Data shaping ----------
const publicSub = s => s && ({
  id: s.id, name: s.name, email: s.email, company: s.company, tier: s.tier,
  status: s.status, createdAt: s.created_at, activatedAt: s.activated_at
});
// Bodies are cleaned on the way in and again on the way out.
const fullBrief = b => ({ id: b.id, title: b.title, tier: b.tier, body: cleanHtml(b.body), published: !!b.published, createdAt: b.created_at, publishedAt: b.published_at });
function briefBody(raw) {
  if (typeof raw !== 'string' || raw.length > 400_000) throw new HttpError(400, 'Body is missing or too long.');
  const html = cleanHtml(raw);
  if (isBlank(html)) throw new HttpError(400, 'Body is required.');
  if (html.length > 200_000) throw new HttpError(400, 'Body is too long.');
  return html;
}
function teaserBrief(b) {
  return { id: b.id, title: b.title, tier: b.tier, excerpt: teaserText(cleanHtml(b.body)), createdAt: b.created_at, publishedAt: b.published_at };
}
async function requireAdmin(req) {
  if (!(await readSession(req, 'admin'))) throw new HttpError(401, 'Admin sign-in required.');
}
async function currentSubscriber(req) {
  const sess = await readSession(req, 'subscriber');
  if (!sess) return null;
  return one('SELECT * FROM subscribers WHERE id = $1', [sess.subscriber_id]);
}

// ---------- API routes ----------
async function api(req, res, url) {
  const { pathname } = url;
  const m = req.method;

  if (m === 'GET' && pathname === '/api/config') {
    return send(res, 200, { tiers: TIERS, goal: MRR_GOAL });
  }

  if (m === 'GET' && pathname === '/api/briefs/latest') {
    const rows = await all('SELECT * FROM briefs WHERE published ORDER BY published_at DESC NULLS LAST, id DESC LIMIT 3');
    return send(res, 200, { briefs: rows.map(teaserBrief) });
  }

  if (m === 'POST' && pathname === '/api/subscribe') {
    const b = await readJson(req);
    const name = str(b.name, 'Full name');
    const email = str(b.email, 'Work email', { max: 254 }).toLowerCase();
    if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Enter a valid email address.');
    const company = str(b.company, 'Company');
    const tier = TIER[b.tier] ? b.tier : null;
    if (!tier) throw new HttpError(400, 'Choose a tier.');
    const password = typeof b.password === 'string' ? b.password : '';
    if (password.length < 8) throw new HttpError(400, 'Password must be at least 8 characters.');
    const row = await one(`INSERT INTO subscribers (name, email, company, tier, status, password_hash)
                           VALUES ($1,$2,$3,$4,'pending',$5) ON CONFLICT (email) DO NOTHING RETURNING id`,
      [name, email, company, tier, hashPassword(password)]);
    if (!row) throw new HttpError(409, 'An account already exists for this email. Sign in instead.');
    await createSession(res, 'subscriber', row.id);
    return send(res, 201, { ok: true, email });
  }

  if (m === 'POST' && pathname === '/api/login') {
    if (throttled(req, 'sub')) throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');
    const b = await readJson(req);
    const sub = await one('SELECT * FROM subscribers WHERE email = $1', [String(b.email || '').trim().toLowerCase()]);
    if (!sub || !verifyPassword(String(b.password || ''), sub.password_hash)) {
      recordFailure(req, 'sub');
      throw new HttpError(401, 'Email or password is incorrect.');
    }
    clearFailures(req, 'sub');
    await createSession(res, 'subscriber', sub.id);
    return send(res, 200, { ok: true });
  }

  if (m === 'POST' && pathname === '/api/logout') {
    await destroySession(req, res, 'subscriber');
    return send(res, 200, { ok: true });
  }

  if (m === 'GET' && pathname === '/api/me') {
    const sub = await currentSubscriber(req);
    if (!sub) return send(res, 200, { subscriber: null });
    let briefs = [];
    if (sub.status === 'active') {
      const rank = TIER[sub.tier]?.rank || 0;
      const allowed = TIERS.filter(t => t.rank <= rank).map(t => t.id);
      briefs = (await all('SELECT * FROM briefs WHERE published AND tier = ANY($1) ORDER BY published_at DESC NULLS LAST, id DESC', [allowed])).map(fullBrief);
    }
    return send(res, 200, { subscriber: publicSub(sub), briefs });
  }

  // ---- Admin ----
  if (m === 'POST' && pathname === '/api/admin/login') {
    if (throttled(req, 'admin')) throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');
    const b = await readJson(req);
    if (!ADMIN_PASSWORD) throw new HttpError(503, 'Admin access is not configured yet. Set ADMIN_PASSWORD on the server.');
    if (!safeEqual(String(b.passcode || ''), ADMIN_PASSWORD)) { recordFailure(req, 'admin'); throw new HttpError(401, 'Incorrect passcode.'); }
    clearFailures(req, 'admin');
    await createSession(res, 'admin');
    return send(res, 200, { ok: true });
  }
  if (m === 'POST' && pathname === '/api/admin/logout') {
    await destroySession(req, res, 'admin');
    return send(res, 200, { ok: true });
  }
  if (m === 'GET' && pathname === '/api/admin/session') {
    return send(res, 200, { admin: !!(await readSession(req, 'admin')) });
  }

  if (pathname.startsWith('/api/admin/')) await requireAdmin(req);

  if (m === 'GET' && pathname === '/api/admin/dashboard') {
    const subs = await all('SELECT * FROM subscribers ORDER BY created_at DESC, id DESC');
    const active = subs.filter(s => s.status === 'active');
    const mrr = active.reduce((sum, s) => sum + (TIER[s.tier]?.value || 0), 0);
    const briefs = (await all('SELECT * FROM briefs ORDER BY published ASC, COALESCE(published_at, created_at) DESC, id DESC')).map(fullBrief);
    return send(res, 200, {
      mrr, goal: MRR_GOAL, activeCount: active.length,
      pendingCount: subs.length - active.length,
      subscribers: subs.map(publicSub), briefs
    });
  }

  let mm;
  if (m === 'POST' && (mm = pathname.match(/^\/api\/admin\/subscribers\/(\d+)\/status$/))) {
    const b = await readJson(req);
    if (!['active', 'pending'].includes(b.status)) throw new HttpError(400, 'Invalid status.');
    const n = await run(`UPDATE subscribers SET status = $1, activated_at = CASE WHEN $1 = 'active' THEN now() ELSE activated_at END WHERE id = $2`,
      [b.status, Number(mm[1])]);
    if (!n) throw new HttpError(404, 'Subscriber not found.');
    return send(res, 200, { ok: true });
  }

  if (m === 'POST' && (mm = pathname.match(/^\/api\/admin\/subscribers\/(\d+)\/reset-password$/))) {
    const id = Number(mm[1]);
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
    const temp = Array.from(crypto.randomBytes(12), x => alphabet[x % alphabet.length]).join('');
    const n = await run('UPDATE subscribers SET password_hash = $1 WHERE id = $2', [hashPassword(temp), id]);
    if (!n) throw new HttpError(404, 'Subscriber not found.');
    await run("DELETE FROM sessions WHERE kind = 'subscriber' AND subscriber_id = $1", [id]);
    return send(res, 200, { temporaryPassword: temp });
  }

  if (m === 'POST' && pathname === '/api/admin/briefs') {
    const b = await readJson(req);
    const title = str(b.title, 'Title', { max: 240 });
    const body = briefBody(b.body);
    if (!TIER[b.tier]) throw new HttpError(400, 'Choose a tier.');
    const row = await one(`INSERT INTO briefs (title, tier, body, body_format, published, published_at)
                           VALUES ($1,$2,$3,'html',$4, CASE WHEN $4 THEN now() END) RETURNING id`,
      [title, b.tier, body, b.published !== false]);
    return send(res, 201, { id: row.id });
  }

  if ((mm = pathname.match(/^\/api\/admin\/briefs\/(\d+)$/))) {
    const id = Number(mm[1]);
    if (m === 'DELETE') {
      const n = await run('DELETE FROM briefs WHERE id = $1', [id]);
      if (!n) throw new HttpError(404, 'Brief not found.');
      return send(res, 200, { ok: true });
    }
    if (m === 'PUT') {
      // Full edit: drafts only, so published content never changes under readers.
      const b = await readJson(req);
      const title = str(b.title, 'Title', { max: 240 });
      const body = briefBody(b.body);
      if (!TIER[b.tier]) throw new HttpError(400, 'Choose a tier.');
      if (typeof b.published !== 'boolean') throw new HttpError(400, 'published must be true or false.');
      const n = await run(`UPDATE briefs SET title = $1, tier = $2, body = $3, body_format = 'html', published = $4,
                      published_at = CASE WHEN $4 THEN COALESCE(published_at, now()) ELSE published_at END
       WHERE id = $5 AND NOT published`,
        [title, b.tier, body, b.published, id]);
      if (!n) {
        if (await one('SELECT 1 FROM briefs WHERE id = $1', [id])) throw new HttpError(409, 'Only unpublished briefs can be edited. Unpublish it first.');
        throw new HttpError(404, 'Brief not found.');
      }
      return send(res, 200, { ok: true });
    }
    if (m === 'PATCH') {
      const b = await readJson(req);
      if (typeof b.published !== 'boolean') throw new HttpError(400, 'published must be true or false.');
      const n = await run('UPDATE briefs SET published = $1, published_at = CASE WHEN $1 THEN COALESCE(published_at, now()) ELSE published_at END WHERE id = $2', [b.published, id]);
      if (!n) throw new HttpError(404, 'Brief not found.');
      return send(res, 200, { ok: true });
    }
  }

  // ---- Backup & restore ----
  if (m === 'GET' && pathname === '/api/admin/backup') {
    const subscribers = await all('SELECT * FROM subscribers ORDER BY id');
    const briefs = await all('SELECT * FROM briefs ORDER BY id');
    const stamp = new Date().toISOString();
    const body = JSON.stringify({ format: BACKUP_FORMAT, version: 1, exportedAt: stamp, subscribers, briefs }, null, 2);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="tax-intelligence-backup-${stamp.slice(0, 10)}.json"`,
      'Cache-Control': 'no-store'
    });
    return res.end(body);
  }

  if (m === 'POST' && pathname === '/api/admin/restore') {
    const b = await readJson(req, 50_000_000);
    const result = await restoreBackup(b);
    return send(res, 200, { ok: true, ...result });
  }

  throw new HttpError(404, 'Not found.');
}

const BACKUP_FORMAT = 'ogti-backup';

// Replaces all subscribers and briefs with the contents of a backup file, in one transaction.
async function restoreBackup(b) {
  if (!b || b.format !== BACKUP_FORMAT || b.version !== 1 || !Array.isArray(b.subscribers) || !Array.isArray(b.briefs)) {
    throw new HttpError(400, 'This is not a Tax Intelligence backup file.');
  }
  const bad = msg => { throw new HttpError(400, `Backup file is damaged: ${msg}`); };
  for (const s of b.subscribers) {
    if (!Number.isInteger(s.id) || typeof s.email !== 'string' || typeof s.password_hash !== 'string' || !TIER[s.tier] || !['active', 'pending'].includes(s.status)) bad(`subscriber ${s.id ?? '?'}`);
  }
  for (const x of b.briefs) {
    if (!Number.isInteger(x.id) || typeof x.title !== 'string' || typeof x.body !== 'string' || !TIER[x.tier]) bad(`brief ${x.id ?? '?'}`);
  }
  await db.withClient(async c => {
    await c.query('BEGIN');
    try {
      await c.query("DELETE FROM sessions WHERE kind = 'subscriber'");
      await c.query('DELETE FROM subscribers');
      await c.query('DELETE FROM briefs');
      for (const s of b.subscribers) {
        await c.query(`INSERT INTO subscribers (id, name, email, company, tier, status, password_hash, created_at, activated_at)
                       VALUES ($1,$2,lower($3),$4,$5,$6,$7,$8,$9)`,
          [s.id, s.name ?? '', s.email, s.company ?? '', s.tier, s.status, s.password_hash, s.created_at ?? new Date(), s.activated_at ?? null]);
      }
      for (const x of b.briefs) {
        const published = x.published !== false;
        const body = cleanHtml(x.body_format === 'html' ? x.body : textToHtml(x.body));
        await c.query(`INSERT INTO briefs (id, title, tier, body, body_format, published, created_at, published_at)
                       VALUES ($1,$2,$3,$4,'html',$5,$6,$7)`,
          [x.id, x.title, x.tier, body, published, x.created_at ?? new Date(), x.published_at ?? (published ? (x.created_at ?? new Date()) : null)]);
      }
      for (const t of ['subscribers', 'briefs']) {
        await c.query(`SELECT setval(pg_get_serial_sequence('${t}','id'), COALESCE((SELECT MAX(id) FROM ${t}), 0) + 1, false)`);
      }
      await c.query('COMMIT');
    } catch (err) {
      await c.query('ROLLBACK');
      if (err.code === '23505') throw new HttpError(400, 'Backup file is damaged: it contains duplicate entries.');
      throw err;
    }
  });
  return { subscribers: b.subscribers.length, briefs: b.briefs.length };
}

// ---------- Static files ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };

async function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || !path.extname(rel)) rel = '/index.html'; // SPA fallback
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep) || !existsSync(file)) { res.writeHead(404); return res.end('Not found'); }
  const data = await readFile(file);
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
    'Cache-Control': rel === '/index.html' ? 'no-cache' : 'public, max-age=300' });
  res.end(data);
}

// ---------- Server ----------
const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; frame-ancestors 'none'");
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) {
      // CSRF guard: state-changing requests must be same-origin JSON.
      if (req.method !== 'GET' && !String(req.headers['content-type'] || '').includes('application/json') && req.method !== 'DELETE') {
        throw new HttpError(415, 'Expected JSON.');
      }
      const origin = req.headers.origin;
      if (req.method !== 'GET' && origin && new URL(origin).host !== req.headers.host) throw new HttpError(403, 'Cross-origin request refused.');
      return await api(req, res, url);
    }
    return await serveStatic(req, res, url);
  } catch (err) {
    if (err instanceof HttpError) return send(res, err.status, { error: err.message });
    console.error(err);
    return send(res, 500, { error: 'Something went wrong.' });
  }
});

server.listen(PORT, () => console.log(`Tax Intelligence app running at http://localhost:${PORT}`));

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => { server.close(() => db.close().finally(() => process.exit(0))); setTimeout(() => process.exit(0), 5000).unref(); });
}
