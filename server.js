// Nigeria Oil & Gas Tax Intelligence — web app server.
// Zero dependencies: Node's built-in http, crypto and sqlite modules.
import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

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
await mkdir(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'app.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS subscribers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    company TEXT NOT NULL,
    tier TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    activated_at TEXT
  );
  CREATE TABLE IF NOT EXISTS briefs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    tier TEXT NOT NULL,
    body TEXT NOT NULL,
    published INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    kind TEXT NOT NULL,              -- 'admin' | 'subscriber'
    subscriber_id INTEGER REFERENCES subscribers(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
`);

if (db.prepare('SELECT COUNT(*) AS n FROM briefs').get().n === 0) {
  db.prepare('INSERT INTO briefs (title, tier, body, published, created_at) VALUES (?,?,?,1,?)').run(
    'Cost Recovery Disputes Under the Nigeria Tax Act',
    'individual',
    "Cost recovery has always been the most contested line item in a Production Sharing Contract. Two developments this year sharpen that friction: the consolidation of Nigeria's tax framework under the Nigeria Tax Act, and NUPRC's move to tie cost benchmarks directly to tax credits under the Upstream Petroleum Operations (Cost Efficiency Incentives) Order.\n\nWatch: stabilization clauses in existing PSCs, consistency between cost-recovery filings and CEI claims, and the unresolved NUPRC/NMDPRA jurisdictional boundary on midstream-adjacent facilities.\n\nNUPRC's Alternative Dispute Resolution Centre is increasingly the first stop for these disputes rather than a last resort — align escalation protocols accordingly.",
    new Date().toISOString()
  );
}
db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());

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

function createSession(res, kind, subscriberId = null) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = Date.now() + SESSION_DAYS * 864e5;
  db.prepare('INSERT INTO sessions (token_hash, kind, subscriber_id, expires_at) VALUES (?,?,?,?)')
    .run(sha256(token), kind, subscriberId, expires);
  appendCookie(res, `${COOKIE[kind]}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${IS_PROD ? '; Secure' : ''}`);
}
function readSession(req, kind) {
  const token = parseCookies(req)[COOKIE[kind]];
  if (!token) return null;
  const row = db.prepare('SELECT * FROM sessions WHERE token_hash = ? AND kind = ?').get(sha256(token), kind);
  if (!row || row.expires_at < Date.now()) return null;
  return row;
}
function destroySession(req, res, kind) {
  const token = parseCookies(req)[COOKIE[kind]];
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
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
async function readJson(req) {
  let size = 0; const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > 1_000_000) throw new HttpError(413, 'Request too large.');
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
const fullBrief = b => ({ id: b.id, title: b.title, tier: b.tier, body: b.body, published: !!b.published, createdAt: b.created_at });
function teaserBrief(b) {
  const first = b.body.split(/\n\s*\n/)[0];
  return { id: b.id, title: b.title, tier: b.tier, excerpt: first.length > 320 ? first.slice(0, 317).trimEnd() + '…' : first, createdAt: b.created_at };
}
function requireAdmin(req) {
  if (!readSession(req, 'admin')) throw new HttpError(401, 'Admin sign-in required.');
}
function currentSubscriber(req) {
  const sess = readSession(req, 'subscriber');
  if (!sess) return null;
  return db.prepare('SELECT * FROM subscribers WHERE id = ?').get(sess.subscriber_id) || null;
}

// ---------- API routes ----------
async function api(req, res, url) {
  const { pathname } = url;
  const m = req.method;

  if (m === 'GET' && pathname === '/api/config') {
    return send(res, 200, { tiers: TIERS, goal: MRR_GOAL });
  }

  if (m === 'GET' && pathname === '/api/briefs/latest') {
    const rows = db.prepare('SELECT * FROM briefs WHERE published = 1 ORDER BY created_at DESC, id DESC LIMIT 3').all();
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
    if (db.prepare('SELECT 1 FROM subscribers WHERE email = ?').get(email)) {
      throw new HttpError(409, 'A request already exists for this email. Sign in to the portal instead.');
    }
    const r = db.prepare('INSERT INTO subscribers (name, email, company, tier, status, password_hash, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(name, email, company, tier, 'pending', hashPassword(password), new Date().toISOString());
    createSession(res, 'subscriber', Number(r.lastInsertRowid));
    return send(res, 201, { ok: true, email });
  }

  if (m === 'POST' && pathname === '/api/login') {
    if (throttled(req, 'sub')) throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');
    const b = await readJson(req);
    const sub = db.prepare('SELECT * FROM subscribers WHERE email = ?').get(String(b.email || '').trim().toLowerCase());
    if (!sub || !verifyPassword(String(b.password || ''), sub.password_hash)) {
      recordFailure(req, 'sub');
      throw new HttpError(401, 'Email or password is incorrect.');
    }
    clearFailures(req, 'sub');
    createSession(res, 'subscriber', sub.id);
    return send(res, 200, { ok: true });
  }

  if (m === 'POST' && pathname === '/api/logout') {
    destroySession(req, res, 'subscriber');
    return send(res, 200, { ok: true });
  }

  if (m === 'GET' && pathname === '/api/me') {
    const sub = currentSubscriber(req);
    if (!sub) return send(res, 200, { subscriber: null });
    let briefs = [];
    if (sub.status === 'active') {
      const rank = TIER[sub.tier]?.rank || 0;
      const allowed = TIERS.filter(t => t.rank <= rank).map(t => t.id);
      briefs = db.prepare(`SELECT * FROM briefs WHERE published = 1 AND tier IN (${allowed.map(() => '?').join(',')}) ORDER BY created_at DESC, id DESC`)
        .all(...allowed).map(fullBrief);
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
    createSession(res, 'admin');
    return send(res, 200, { ok: true });
  }
  if (m === 'POST' && pathname === '/api/admin/logout') {
    destroySession(req, res, 'admin');
    return send(res, 200, { ok: true });
  }
  if (m === 'GET' && pathname === '/api/admin/session') {
    return send(res, 200, { admin: !!readSession(req, 'admin') });
  }

  if (pathname.startsWith('/api/admin/')) requireAdmin(req);

  if (m === 'GET' && pathname === '/api/admin/dashboard') {
    const subs = db.prepare('SELECT * FROM subscribers ORDER BY created_at DESC, id DESC').all();
    const active = subs.filter(s => s.status === 'active');
    const mrr = active.reduce((sum, s) => sum + (TIER[s.tier]?.value || 0), 0);
    const briefs = db.prepare('SELECT * FROM briefs ORDER BY created_at DESC, id DESC').all().map(fullBrief);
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
    const r = db.prepare(`UPDATE subscribers SET status = ?, activated_at = CASE WHEN ? = 'active' THEN ? ELSE activated_at END WHERE id = ?`)
      .run(b.status, b.status, new Date().toISOString(), Number(mm[1]));
    if (!r.changes) throw new HttpError(404, 'Subscriber not found.');
    return send(res, 200, { ok: true });
  }

  if (m === 'POST' && (mm = pathname.match(/^\/api\/admin\/subscribers\/(\d+)\/reset-password$/))) {
    const id = Number(mm[1]);
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
    const temp = Array.from(crypto.randomBytes(12), x => alphabet[x % alphabet.length]).join('');
    const r = db.prepare('UPDATE subscribers SET password_hash = ? WHERE id = ?').run(hashPassword(temp), id);
    if (!r.changes) throw new HttpError(404, 'Subscriber not found.');
    db.prepare("DELETE FROM sessions WHERE kind = 'subscriber' AND subscriber_id = ?").run(id);
    return send(res, 200, { temporaryPassword: temp });
  }

  if (m === 'POST' && pathname === '/api/admin/briefs') {
    const b = await readJson(req);
    const title = str(b.title, 'Title', { max: 240 });
    const body = str(b.body, 'Body', { max: 100_000 });
    if (!TIER[b.tier]) throw new HttpError(400, 'Choose a tier.');
    const r = db.prepare('INSERT INTO briefs (title, tier, body, published, created_at) VALUES (?,?,?,?,?)')
      .run(title, b.tier, body, b.published === false ? 0 : 1, new Date().toISOString());
    return send(res, 201, { id: Number(r.lastInsertRowid) });
  }

  if ((mm = pathname.match(/^\/api\/admin\/briefs\/(\d+)$/))) {
    const id = Number(mm[1]);
    if (m === 'DELETE') {
      const r = db.prepare('DELETE FROM briefs WHERE id = ?').run(id);
      if (!r.changes) throw new HttpError(404, 'Brief not found.');
      return send(res, 200, { ok: true });
    }
    if (m === 'PATCH') {
      const b = await readJson(req);
      if (typeof b.published !== 'boolean') throw new HttpError(400, 'published must be true or false.');
      const r = db.prepare('UPDATE briefs SET published = ? WHERE id = ?').run(b.published ? 1 : 0, id);
      if (!r.changes) throw new HttpError(404, 'Brief not found.');
      return send(res, 200, { ok: true });
    }
  }

  throw new HttpError(404, 'Not found.');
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
