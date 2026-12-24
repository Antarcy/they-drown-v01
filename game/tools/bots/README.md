# They Drown — bot load-test harness (M3c)

Multi-bot client harness for load-testing the They Drown server. Foundation for
the M9 10,000-bot load tests (owner directive: many bots, never one).

## Files

| File | Purpose |
|---|---|
| `bot.mjs` | One bot client. Runs standalone or is imported by `fleet.mjs`. |
| `fleet.mjs` | Fleet runner: spawns N staggered bots, aggregates metrics, writes `last-run.json`. |
| `last-run.json` | Written by every fleet run (timestamp, url, bots, seconds, results, per-bot metrics). |

## Running

No npm dependencies were added. `ws` is imported from `game/node_modules` —
Node resolves bare specifiers relative to the importing file, so the scripts
work from any cwd:

```powershell
# auth mode (default) — register/login, fetch ticket, join via ws?ticket=
node game/tools/bots/fleet.mjs --url http://localhost:8901 --bots 20 --seconds 30

# single bot, standalone
node game/tools/bots/bot.mjs --url http://localhost:8901 --seconds 30

# guest mode (legacy name-only join) — REJECTED on the M3a auth server (close 4001);
# only works against a pre-auth build
node game/tools/bots/fleet.mjs --url http://localhost:8901 --bots 50 --seconds 60 --guest
```

### fleet.mjs flags

| Flag | Meaning | Default |
|---|---|---|
| `--url` | Server base URL (`http://host:port`) | `http://localhost:8901` |
| `--bots` | Number of bots | `10` |
| `--seconds` | Run duration per bot | `30` |
| `--guest` | Legacy name-only join (no auth) | off (auth mode) |
| `--max` | Cap on concurrent connections (ephemeral-port safety on a dev machine) | `200` |
| `--stagger` | Milliseconds between bot starts | `100` |
| `--faction` | Force faction 0/1/2 (default: round-robin) | round-robin |
| `--quiet` | Suppress per-bot status lines | off |

Exit code: `0` if every bot joined, `1` otherwise. `SIGINT` stops all bots
cleanly and still prints the summary + writes `last-run.json`.

## Auth vs guest mode

- **Guest (`--guest`)** — connects `ws://host/ws` and sends
  `{t:'join', name, faction}` directly. **Rejected on the M3a auth server**: the
  server closes the socket with code `4001` (`auth-required`) before any join is
  accepted. Verified 2026-12-24 — a `--guest` fleet against the auth build gets
  0 joins, every bot closed with 4001. Guest mode only works against a pre-auth
  build. Bot names are unique per run (`Bot<i>-<tag>`), so guest joins never
  collide with a saved account.
- **Auth (default)** — implements the M3a ticket contract (final spec):
  1. `POST /api/register {captain, email, password}` → 201 + `Set-Cookie: td_sess=<token>`.
     On HTTP 409 (account exists) falls back to `POST /api/login {user, password}` → 200 + cookie.
  2. `POST /api/ticket` — **no body**; the session is sent as `Cookie: td_sess=<token>`.
     Node's fetch does not persist cookies, so the bot captures `td_sess` from the
     register/login response and replays it manually. A 401 on the ticket call
     triggers one re-login + retry.
  3. Connect `ws://host/ws?ticket=<t>` (ticket is one-time, 30 s TTL; the server
     closes with code 4001 if the ticket is missing/invalid), then join with the
     account captain name. Join success = receiving `{t:'init',...}`.
  4. On reconnect, a fresh session + ticket are fetched (tickets are single-use).

  **Integration-tested 2026-12-24** against the M3a auth build: a 20-bot auth
  fleet reached **20/20 joins, 0 errors, 0 disconnects** (see `last-run.json`).
  Because the server rate-limits register/login (below), the fleet paces its auth
  calls so the whole run takes ~60 s longer than `--seconds`.

## Auth rate limits & M9 implication

The M3a server rate-limits the auth endpoints **per IP, per route**: `register`,
`login`, and `reset` each get a sliding-window bucket of **10 requests / 60 s**
(`game/server/auth.js:107`, `rateLimited(ip, route, limit=10, windowMs=60e3)`).
Two details matter for the harness:

- The limiter **pushes every request timestamp — including rejected ones — into
  the window before checking the limit** (`auth.js:111`). So a burst of 429s
  keeps the window full; short retries cannot drain it. Backoff alone is not
  enough once a bucket is exhausted.
- `/api/ticket` is **not** rate-limited, so only register/login are the bottleneck.

How the harness copes (both implemented, both verified 2026-12-24):

1. **Fleet-level auth pacing** (`fleet.mjs` `AuthGate`) — a client-side mirror of
   the server's sliding window (10 calls / 61 s, slightly conservative). Each
   bot acquires a slot before it registers, so the fleet stays under the limit
   and 429s are avoided at the source. Cost: a 20-bot run takes ~60 s longer
   than `--seconds` (the second batch waits out the window).
2. **Bot-level 429 backoff** (`bot.mjs` `establishSession`) — on HTTP 429 from
   register/login, retry with exponential backoff (1 s, 2 s, 4 s, 8 s) before
   giving up. A safety net for edge cases / clock drift; with the gate in place
   it should rarely fire.

**M9 implication (do NOT register 10,000 bots through this endpoint).** At 10
registrations / 60 s per IP, provisioning 10,000 unique accounts would take
~10,000 / 10 × 60 s ≈ **16.7 hours** — and that is one IP. The M9 load tests
will need **pre-provisioned accounts + tickets** (or a load-test exemption /
allow-list for the driver IP). This is intentionally **not implemented** here;
noted for the M9 milestone per coordinator direction.

## Bot behavior

- Joins, then cruises forward (`{t:'input', th:1, ru}` at 10 Hz) with random
  heading changes every 6–12 s.
- When a hostile entity (PvE `ty>0` or another faction's player) is within
  cannon range, it presents a broadside and fires
  `{t:'fire', dx, dz, side, cannon}` (Long Gun, local cooldown just over the
  server's 3 s reload).
- Tracks own position/heading from 15 Hz `snap` messages.
- One reconnect attempt per bot on disconnect (re-auths in auth mode).
- Metrics per bot: bytes in/out (message-level), snapshots received, messages
  sent, errors, disconnects, connect time. One status line every 5 s; final
  metrics line on shutdown.

## Design notes

- **In-process bots**: `fleet.mjs` runs every bot as a `Bot` instance inside
  its own process. Simpler, no spawn overhead, fine up to ~500 bots. The M9
  10,000-bot tests will need child processes / multiple driver machines — a
  separate milestone; the aggregation logic carries over unchanged.
- **Server rate limits**: two separate limits. (1) WS message rate — the server
  drops sockets sending >100 msgs/s (server.js:295-300); bots send ~10 msgs/s,
  far under. (2) Auth HTTP rate — 10 register/login per 60 s per IP; see
  **Auth rate limits & M9 implication**.
- **Safety**: `--max` (default 200) caps concurrent sockets; bots beyond the
  cap queue and start as slots free. Per-bot failures are caught and counted —
  one bad bot never kills the run.

## Known gaps

- Bytes counted at message level (JSON string length), not raw frame bytes —
  close enough for load metrics, not a wire-accurate capture.
- No ping/pong or stats endpoint exists on the server, so liveness is judged
  from snapshot freshness (3 s stale ⇒ bot idles its control loop).
- In-process only; ≥1000 bots needs the M9 multi-process driver.
- Auth provisioning is rate-limited (10 register/login per 60 s per IP) and the
  limiter counts rejected requests too — see **Auth rate limits & M9
  implication**. A 10k-bot test cannot register through this endpoint and needs
  pre-provisioned accounts + tickets (not implemented; M9 scope).