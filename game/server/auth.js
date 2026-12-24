// They Drown — M3a accounts (SPEC §9.1, decisions D-006/D-007)
// Account registration/login, sessions, single-use WS tickets, email
// verification, password reset, Discord OAuth2 (gated), dev-mail sink.
// Zero dependencies beyond node builtins. The server passes in its db
// handle, readBody() and the dev-mail directory via ctx.
import { scrypt, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';

const scryptAsync = promisify(scrypt);

export const COOKIE_NAME = 'td_sess';
const SESSION_TTL_MS = 7 * 24 * 3600e3; // 7 days
const VERIFY_TTL_MS = 24 * 3600e3;      // email verify link: 24h
const RESET_TTL_MS = 30 * 60e3;         // password reset: 30 min
export const TICKET_TTL_MS = parseInt(process.env.TICKET_TTL_MS || '30000', 10) || 30000;

// ---------- passwords (D-006: crypto.scrypt, built-in) ----------
// Stored as: scrypt$32768$8$1$<saltB64>$<hashB64>  (16-byte salt, 64-byte key)
export async function hashPassword(pw) {
  const salt = randomBytes(16);
  // maxmem must exceed 128*N*r (=32 MiB here) or Node throws
  const key = await scryptAsync(pw, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$32768$8$1$${salt.toString('base64')}$${key.toString('base64')}`;
}
export async function verifyPassword(pw, stored) {
  try {
    const parts = String(stored || '').split('$');
    // scrypt$32768$8$1$<saltB64>$<hashB64> → 6 parts
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const [, N, r, p, saltB64, hashB64] = parts;
    const salt = Buffer.from(saltB64, 'base64');
    const want = Buffer.from(hashB64, 'base64');
    if (!salt.length || !want.length) return false;
    const key = await scryptAsync(pw, salt, want.length, { N: +N, r: +r, p: +p, maxmem: 128 * 1024 * 1024 });
    return key.length === want.length && timingSafeEqual(key, want);
  } catch { return false; }
}

// ---------- tokens ----------
export const sha256hex = (s) => createHash('sha256').update(String(s)).digest('hex');
export const newToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

// ---------- sessions ----------
export function createSession(db, accountId) {
  const token = newToken(32);
  const now = Date.now();
  db.prepare(`INSERT INTO sessions(token_hash,account_id,created_at,expires_at,revoked) VALUES(?,?,?,?,0)`)
    .run(sha256hex(token), accountId, now, now + SESSION_TTL_MS);
  return token;
}
export function getSession(db, token) {
  if (!token) return null;
  const r = db.prepare(`SELECT * FROM sessions WHERE token_hash=?`).get(sha256hex(token));
  if (!r || r.revoked || r.expires_at < Date.now()) return null;
  return r;
}
export function revokeSession(db, token) {
  if (!token) return;
  db.prepare(`UPDATE sessions SET revoked=1 WHERE token_hash=?`).run(sha256hex(token));
}
export function revokeAllSessions(db, accountId) {
  db.prepare(`UPDATE sessions SET revoked=1 WHERE account_id=?`).run(accountId);
}

// ---------- tickets ----------
// Token formats (all stored as sha256 hashes, single-use, TTL'd):
//   WS ticket : bare random base64url (24 bytes)
//   verify    : "<identityId>.v.<random>"
//   reset     : "<accountId>.r.<random>"
export function issueTicket(db, accountId, token, ttl) {
  db.prepare(`INSERT INTO tickets(token_hash,account_id,expires_at,used) VALUES(?,?,?,0)`)
    .run(sha256hex(token), accountId, Date.now() + ttl);
  return token;
}
export function createWsTicket(db, accountId) {
  return issueTicket(db, accountId, newToken(24), TICKET_TTL_MS);
}
export function createVerifyToken(db, identityId, accountId) {
  return issueTicket(db, accountId, `${identityId}.v.${newToken(24)}`, VERIFY_TTL_MS);
}
export function createResetToken(db, accountId) {
  return issueTicket(db, accountId, `${accountId}.r.${newToken(24)}`, RESET_TTL_MS);
}
// Validate + consume (single-use). Returns the tickets row or null.
export function consumeTicket(db, token) {
  if (!token || typeof token !== 'string') return null;
  const h = sha256hex(token);
  const r = db.prepare(`SELECT * FROM tickets WHERE token_hash=?`).get(h);
  if (!r || r.used || r.expires_at < Date.now()) return null;
  db.prepare(`UPDATE tickets SET used=1 WHERE token_hash=?`).run(h);
  return r;
}

// ---------- accounts / identities helpers ----------
export function getAccountById(db, id) {
  return db.prepare(`SELECT * FROM accounts WHERE id=?`).get(id) || null;
}
export function getAccountByEmail(db, email) {
  const ident = db.prepare(`SELECT * FROM identities WHERE type='email' AND identifier=?`).get(String(email).toLowerCase());
  return ident ? getAccountById(db, ident.account_id) : null;
}

// ---------- rate limiting (per-IP sliding window) ----------
const rlBuckets = new Map(); // "route|ip" -> [timestamps]
export function rateLimited(ip, route, limit = 10, windowMs = 60e3) {
  const key = `${route}|${ip}`;
  const now = Date.now();
  let arr = (rlBuckets.get(key) || []).filter((t) => now - t < windowMs);
  arr.push(now);
  rlBuckets.set(key, arr);
  return arr.length > limit;
}
export function clientIp(req) {
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

// ---------- validation ----------
// Small built-in profanity list (~50 words) — exact match, case-insensitive.
const PROFANITY = new Set([
  'fuck', 'fucker', 'fucking', 'fucks', 'shit', 'shits', 'bitch', 'bitches',
  'ass', 'asses', 'asshole', 'assholes', 'bastard', 'bastards', 'damn',
  'dammit', 'dick', 'dicks', 'cunt', 'cunts', 'nigger', 'niggers', 'nigga',
  'niggas', 'fag', 'fags', 'faggot', 'faggots', 'retard', 'retards',
  'whore', 'whores', 'slut', 'sluts', 'prick', 'pricks', 'twat', 'twats',
  'wanker', 'wankers', 'arse', 'arsehole', 'piss', 'pissed', 'penis',
  'vagina', 'cocksucker', 'bullshit', 'jackass', 'dipshit', 'shithead',
]);
export function validCaptain(c) {
  return typeof c === 'string' && c.length >= 3 && c.length <= 16 &&
    /^[A-Za-z0-9_ -]+$/.test(c) && !PROFANITY.has(c.toLowerCase());
}
export function validEmail(e) {
  return typeof e === 'string' && e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
}

// ---------- cookies ----------
export function parseCookies(req) {
  const out = {};
  const h = req.headers && req.headers.cookie;
  if (!h) return out;
  for (const part of String(h).split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}
export const sessionCookie = (token) => `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Lax; Path=/`;
export const clearCookie = () => `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;

// ---------- dev mail sink (D-007) ----------
export function writeDevMail(dir, captain, content) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const safe = String(captain).replace(/[^A-Za-z0-9_-]/g, '_');
    const f = path.join(dir, `${Date.now()}-${safe}.txt`);
    fs.writeFileSync(f, content);
    return f;
  } catch (e) {
    console.log('[auth] dev-mail write failed:', e.message);
    return null;
  }
}

// ---------- Discord OAuth2 (D-007: honest 503 when unconfigured) ----------
const oauthStates = new Map(); // state -> { verifier, exp }
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of oauthStates) if (v.exp < now) oauthStates.delete(k);
}, 60e3).unref();

// ---------- HTTP handlers ----------
const AUTH_PATHS = ['/api/register', '/api/logout', '/api/me', '/api/ticket', '/api/verify', '/api/reset', '/api/reset/confirm'];
export { AUTH_PATHS };

// Account login (POST /api/login {user,password}). server.js routes here
// when the body has no `token` field (the old admin login keeps {token}).
export async function handleAccountLogin(req, res, u, ctx, b) {
  const { db, readBody } = ctx;
  const json = (code, o) => { res.writeHead(code); res.end(JSON.stringify(o)); };
  if (!db) return json(503, { ok: false, error: 'db-unavailable' });
  if (rateLimited(clientIp(req), 'login')) return json(429, { ok: false, error: 'rate-limited' });
  const body = b || await readBody(req);
  const user = String(body.user || '').trim();
  const password = String(body.password || '');
  const bad = () => json(401, { ok: false, error: 'bad-credentials' }); // no enumeration
  if (!user || !password) return bad();
  let account = null, secret = null;
  if (user.includes('@')) {
    const ident = db.prepare(`SELECT * FROM identities WHERE type='email' AND identifier=?`).get(user.toLowerCase());
    if (ident) { account = getAccountById(db, ident.account_id); secret = ident.secret; }
  } else {
    account = db.prepare(`SELECT * FROM accounts WHERE captain=?`).get(user); // NOCASE collate
    if (account) {
      const ident = db.prepare(`SELECT secret FROM identities WHERE account_id=? AND type='email'`).get(account.id);
      secret = ident ? ident.secret : null;
    }
  }
  if (!account || !secret) return bad();
  if (!(await verifyPassword(password, secret))) return bad();
  const token = createSession(db, account.id);
  res.setHeader('Set-Cookie', sessionCookie(token));
  return json(200, { ok: true, account: { id: account.id, captain: account.captain } });
}

// Handles all M3a account routes. Returns true when the route was handled.
export async function handleAuthApi(req, res, u, ctx, preReadBody) {
  const { db, readBody, devMailDir } = ctx;
  const p = u.pathname;
  const json = (code, o) => { res.writeHead(code); res.end(JSON.stringify(o)); };
  const needsDb = ['/api/register', '/api/logout', '/api/me', '/api/ticket', '/api/verify', '/api/reset', '/api/reset/confirm'];
  if (!db && needsDb.includes(p)) { json(503, { ok: false, error: 'db-unavailable' }); return true; }

  const sessionAccount = () => {
    const sess = getSession(db, parseCookies(req)[COOKIE_NAME]);
    return sess ? getAccountById(db, sess.account_id) : null;
  };

  // ----- register -----
  if (req.method === 'POST' && p === '/api/register') {
    if (rateLimited(clientIp(req), 'register')) return json(429, { ok: false, error: 'rate-limited' }), true;
    const b = preReadBody || await readBody(req);
    const captain = typeof b.captain === 'string' ? b.captain.trim() : '';
    const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
    const password = typeof b.password === 'string' ? b.password : '';
    if (!validCaptain(captain)) return json(400, { ok: false, error: 'bad-captain' }), true;
    if (!validEmail(email)) return json(400, { ok: false, error: 'bad-email' }), true;
    if (password.length < 8) return json(400, { ok: false, error: 'bad-password' }), true;
    if (db.prepare(`SELECT id FROM accounts WHERE captain=?`).get(captain)) return json(409, { ok: false, error: 'captain-taken' }), true;
    if (db.prepare(`SELECT id FROM identities WHERE type='email' AND identifier=?`).get(email)) return json(409, { ok: false, error: 'email-taken' }), true;
    const secret = await hashPassword(password);
    const r = db.prepare(`INSERT INTO accounts(captain,created_at) VALUES(?,?)`).run(captain, Date.now());
    const accountId = Number(r.lastInsertRowid);
    const ir = db.prepare(`INSERT INTO identities(account_id,type,identifier,secret,verified) VALUES(?,?,?,?,0)`)
      .run(accountId, 'email', email, secret);
    const identityId = Number(ir.lastInsertRowid);
    const vtoken = createVerifyToken(db, identityId, accountId);
    writeDevMail(devMailDir, captain,
      `Welcome aboard, Captain ${captain}!\n\nVerify your email (${email}):\nhttp://localhost:${process.env.PORT || 8901}/api/verify?token=${vtoken}\n\nThis link is single-use.\n`);
    const token = createSession(db, accountId);
    res.setHeader('Set-Cookie', sessionCookie(token));
    return json(201, { ok: true, account: { id: accountId, captain } }), true;
  }

  // ----- logout -----
  if (req.method === 'POST' && p === '/api/logout') {
    const tok = parseCookies(req)[COOKIE_NAME];
    revokeSession(db, tok);
    res.setHeader('Set-Cookie', clearCookie());
    return json(200, { ok: true }), true;
  }

  // ----- me -----
  if (req.method === 'GET' && p === '/api/me') {
    const sess = getSession(db, parseCookies(req)[COOKIE_NAME]);
    if (!sess) return json(401, { ok: false, error: 'no-session' }), true;
    const account = getAccountById(db, sess.account_id);
    if (!account) return json(401, { ok: false, error: 'no-session' }), true;
    const ident = db.prepare(`SELECT verified FROM identities WHERE account_id=? AND type='email'`).get(account.id);
    return json(200, { ok: true, account: { id: account.id, captain: account.captain, emailVerified: !!(ident && ident.verified) } }), true;
  }

  // ----- ticket (WS auth) -----
  if (req.method === 'POST' && p === '/api/ticket') {
    const account = sessionAccount();
    if (!account) return json(401, { ok: false, error: 'no-session' }), true;
    const ticket = createWsTicket(db, account.id);
    return json(200, { ok: true, ticket }), true;
  }

  // ----- email verify -----
  if (req.method === 'GET' && p === '/api/verify') {
    const token = u.searchParams.get('token') || '';
    const m = /^(\d+)\.v\./.exec(token);
    if (!m) return json(400, { ok: false, error: 'bad-token' }), true;
    const row = consumeTicket(db, token);
    if (!row) return json(400, { ok: false, error: 'bad-token' }), true;
    const identityId = Number(m[1]);
    const ident = db.prepare(`SELECT * FROM identities WHERE id=? AND account_id=?`).get(identityId, row.account_id);
    if (!ident) return json(400, { ok: false, error: 'bad-token' }), true;
    db.prepare(`UPDATE identities SET verified=1 WHERE id=?`).run(identityId);
    return json(200, { ok: true }), true;
  }

  // ----- password reset request (always 200 — no enumeration) -----
  if (req.method === 'POST' && p === '/api/reset') {
    if (rateLimited(clientIp(req), 'reset')) return json(429, { ok: false, error: 'rate-limited' }), true;
    const b = preReadBody || await readBody(req);
    const email = String(b.email || '').trim().toLowerCase();
    const account = validEmail(email) ? getAccountByEmail(db, email) : null;
    if (account) {
      const rtoken = createResetToken(db, account.id);
      writeDevMail(devMailDir, account.captain,
        `Password reset requested for ${email}.\n\nReset link (single-use, valid 30 minutes):\nhttp://localhost:${process.env.PORT || 8901}/api/reset/confirm  (POST {token:"${rtoken}", password:"<new>"})\n\ntoken=${rtoken}\n`);
    }
    return json(200, { ok: true }), true;
  }

  // ----- password reset confirm -----
  if (req.method === 'POST' && p === '/api/reset/confirm') {
    const b = preReadBody || await readBody(req);
    const token = String(b.token || '');
    const password = String(b.password || '');
    const m = /^(\d+)\.r\./.exec(token);
    if (!m || password.length < 8) return json(400, { ok: false, error: 'bad-token' }), true;
    const row = consumeTicket(db, token);
    if (!row || Number(m[1]) !== row.account_id) return json(400, { ok: false, error: 'bad-token' }), true;
    const account = getAccountById(db, row.account_id);
    if (!account) return json(400, { ok: false, error: 'bad-token' }), true;
    const secret = await hashPassword(password);
    db.prepare(`UPDATE identities SET secret=? WHERE account_id=? AND type='email'`).run(secret, account.id);
    revokeAllSessions(db, account.id);
    return json(200, { ok: true }), true;
  }

  // ----- Discord OAuth2 start -----
  if (req.method === 'GET' && p === '/api/discord/start') {
    const cid = process.env.DISCORD_CLIENT_ID, csec = process.env.DISCORD_CLIENT_SECRET;
    if (!cid || !csec) return json(503, { ok: false, error: 'discord-not-configured' }), true;
    const state = newToken(16);
    const verifier = newToken(48); // 64 chars — valid PKCE verifier
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    oauthStates.set(state, { verifier, exp: Date.now() + 10 * 60e3 });
    const redirectUri = `http://${req.headers.host}/api/discord/callback`;
    const qs = new URLSearchParams({
      client_id: cid, redirect_uri: redirectUri, response_type: 'code',
      scope: 'identify email', state, code_challenge: challenge, code_challenge_method: 'S256',
    });
    res.writeHead(302, { Location: `https://discord.com/api/oauth2/authorize?${qs}` });
    return res.end(), true;
  }

  // ----- Discord OAuth2 callback -----
  if (req.method === 'GET' && p === '/api/discord/callback') {
    const cid = process.env.DISCORD_CLIENT_ID, csec = process.env.DISCORD_CLIENT_SECRET;
    if (!cid || !csec) return json(503, { ok: false, error: 'discord-not-configured' }), true;
    const code = u.searchParams.get('code') || '';
    const state = u.searchParams.get('state') || '';
    const st = oauthStates.get(state);
    oauthStates.delete(state); // single-use
    if (!code || !st || st.exp < Date.now()) return json(400, { ok: false, error: 'bad-state' }), true;
    const redirectUri = `http://${req.headers.host}/api/discord/callback`;
    let tokRes;
    try {
      tokRes = await fetch('https://discord.com/api/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: cid, client_secret: csec, grant_type: 'authorization_code',
          code, redirect_uri: redirectUri, code_verifier: st.verifier,
        }),
      });
    } catch { return json(502, { ok: false, error: 'discord-unreachable' }), true; }
    if (!tokRes.ok) return json(502, { ok: false, error: 'discord-token-exchange-failed' }), true;
    const tok = await tokRes.json().catch(() => null);
    if (!tok || !tok.access_token) return json(502, { ok: false, error: 'discord-token-exchange-failed' }), true;
    let me = null;
    try {
      const meRes = await fetch('https://discord.com/api/users/@me', { headers: { Authorization: `Bearer ${tok.access_token}` } });
      if (meRes.ok) me = await meRes.json();
    } catch { /* fall through */ }
    if (!me || !me.id) return json(502, { ok: false, error: 'discord-user-fetch-failed' }), true;
    // create-or-link: existing discord identity → that account; else link by
    // VERIFIED email only if that email identity is already verified; else new account.
    const ident = db.prepare(`SELECT * FROM identities WHERE type='discord' AND identifier=?`).get(String(me.id));
    let account = ident ? getAccountById(db, ident.account_id) : null;
    if (!account) {
      const email = String(me.verified_email || me.email || '').toLowerCase();
      if (email) {
        const eIdent = db.prepare(`SELECT * FROM identities WHERE type='email' AND identifier=? AND verified=1`).get(email);
        if (eIdent) account = getAccountById(db, eIdent.account_id);
      }
      if (!account) {
        let captain = String(me.global_name || me.username || 'Sailor').replace(/[^A-Za-z0-9_ -]/g, '').slice(0, 16);
        if (captain.length < 3 || PROFANITY.has(captain.toLowerCase())) captain = 'Sailor' + randomBytes(3).toString('hex');
        while (db.prepare(`SELECT 1 FROM accounts WHERE captain=?`).get(captain)) captain = captain.slice(0, 12) + '_' + randomBytes(2).toString('hex');
        const r = db.prepare(`INSERT INTO accounts(captain,created_at) VALUES(?,?)`).run(captain, Date.now());
        account = { id: Number(r.lastInsertRowid), captain };
      }
      db.prepare(`INSERT INTO identities(account_id,type,identifier,secret,verified) VALUES(?,?,?,?,'1')`)
        .run(account.id, 'discord', String(me.id), '');
    }
    const token = createSession(db, account.id);
    res.setHeader('Set-Cookie', sessionCookie(token));
    res.writeHead(302, { Location: '/' });
    return res.end(), true;
  }

  return false;
}