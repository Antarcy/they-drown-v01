// They Drown — client auth API wrapper (M3b login gate, SPEC §9.1).
// Pure fetch helpers + honest error mapping. No DOM access here — main.js
// wires the overlay UI. Code against the server contract:
//   POST /api/register {captain,email,password} → 201 {ok:true,account:{id,captain}} | 400/409 {ok:false,error}
//   POST /api/login    {user,password}          → 200 {ok:true,account:{id,captain}} | 401 {ok:false,error:"bad-credentials"}
//   POST /api/logout                            → 200 {ok:true}
//   GET  /api/me                                → 200 {ok:true,account:{id,captain,emailVerified}} | 401 {ok:false,error:"no-session"}
//   POST /api/ticket                            → 200 {ok:true,ticket} (session cookie required)
//   GET  /api/discord/start                     → 302 redirect | 503 {ok:false,error:"discord-not-configured"}
// All requests are same-origin (credentials: 'same-origin' so the HttpOnly
// td_sess cookie rides along).

const JSON_HEADERS = { 'Content-Type': 'application/json' };

// Low-level request: never throws on HTTP status — returns {status, data}.
// Throws only on network failure (status 0) so callers can distinguish
// "server said no" from "server unreachable".
async function req(method, path, body) {
  let r;
  try {
    r = await fetch(path, {
      method,
      headers: body !== undefined ? JSON_HEADERS : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
  } catch (e) {
    const err = new Error('Cannot reach the auth server — is it running?');
    err.status = 0;
    err.network = true;
    throw err;
  }
  let data = null;
  try { data = await r.json(); } catch (_) { /* non-JSON body (old server, proxy error page…) */ }
  return { status: r.status, data: data || {} };
}

// Map an HTTP failure to a human sentence. Never claims success that didn't
// happen — every branch below corresponds to a real server response.
export function errMsg(status, data) {
  const e = (data && typeof data.error === 'string') ? data.error : '';
  switch (status) {
    case 0:   return 'Cannot reach the auth server — is it running?';
    case 400: return e || 'Please check your details and try again.';
    case 401:
      if (e === 'bad-credentials') return 'Wrong captain name or password.';
      if (e === 'no-session') return 'You are not signed in.';
      return e || 'Not signed in (401).';
    case 403: return 'The server refused the request (403) — the auth API may not be available on this server.';
    case 404: return 'Auth API not found on this server (404) — it may not be deployed yet.';
    case 409: return e || 'That captain name is already taken.';
    case 429: return 'Too many attempts — wait a moment and try again.';
    case 503:
      if (e === 'discord-not-configured') return 'Discord is not configured on this server.';
      return 'Service unavailable (503).';
    default:  return e || ('Request failed (HTTP ' + status + ').');
  }
}

function fail(status, data) {
  const err = new Error(errMsg(status, data));
  err.status = status;
  err.data = data;
  throw err;
}

// POST /api/login {user,password} → account. 200 = success.
export async function apiLogin(user, password) {
  const { status, data } = await req('POST', '/api/login', { user, password });
  if (status !== 200 || !data.ok) fail(status, data);
  return data.account;
}

// POST /api/register {captain,email,password} → account. 201 = success.
export async function apiRegister(captain, email, password) {
  const { status, data } = await req('POST', '/api/register', { captain, email, password });
  if (status !== 201 || !data.ok) fail(status, data);
  return data.account;
}

// POST /api/logout — best effort; the caller reloads regardless.
export async function apiLogout() {
  const { status, data } = await req('POST', '/api/logout', {});
  if (status !== 200 || !data.ok) fail(status, data);
}

// GET /api/me → account, or throws (401 = no session).
export async function apiMe() {
  const { status, data } = await req('GET', '/api/me');
  if (status !== 200 || !data.ok) fail(status, data);
  return data.account;
}

// POST /api/ticket → one-time WS ticket string (30 s TTL).
export async function apiTicket() {
  const { status, data } = await req('POST', '/api/ticket', {});
  if (status !== 200 || !data.ok || typeof data.ticket !== 'string') fail(status, data);
  return data.ticket;
}

// GET /api/discord/start with redirect:'manual'.
// Returns {redirected:true} when the server answered with a redirect (the
// caller then navigates), or throws with an honest message otherwise
// (503 discord-not-configured, 401/404 old server, network…).
export async function apiDiscordStart() {
  let r;
  try {
    r = await fetch('/api/discord/start', { redirect: 'manual', credentials: 'same-origin' });
  } catch (e) {
    const err = new Error('Cannot reach the auth server — is it running?');
    err.status = 0; err.network = true;
    throw err;
  }
  // redirect:'manual' surfaces a 3xx as an opaque redirect (status 0, type opaqueredirect)
  if (r.type === 'opaqueredirect' || (r.status >= 300 && r.status < 400)) return { redirected: true };
  let data = null;
  try { data = await r.json(); } catch (_) {}
  fail(r.status, data || {});
  return { redirected: false }; // unreachable — fail() always throws
}