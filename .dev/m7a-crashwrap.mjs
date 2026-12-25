// M7A diagnostic wrapper: installs exit/signal/exception handlers with
// timestamps, THEN starts the real server (same process). If the server dies
// from a JS-level cause we get the reason in the log; if it dies from an
// external kill (TerminateProcess), none of these handlers fire and the
// child's exit code is all we see — that distinction is the point.
// Usage: node .dev\m7a-crashwrap.mjs   (with PORT/ADMIN_TOKEN/TD_DB env)
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const t = () => new Date().toISOString();
process.on('exit', (code) => console.error(`[wrap ${t()}] exit event code=${code}`));
process.on('beforeExit', () => console.error(`[wrap ${t()}] beforeExit (event loop drained)`));
process.on('uncaughtException', (e) => console.error(`[wrap ${t()}] uncaughtException:`, e && e.stack || e));
process.on('unhandledRejection', (r) => console.error(`[wrap ${t()}] unhandledRejection:`, r));
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) {
  process.on(sig, () => { console.error(`[wrap ${t()}] signal ${sig} received`); /* keep running */ });
}

const here = path.dirname(fileURLToPath(import.meta.url));
const serverJs = path.join(here, '..', 'game', 'server', 'server.js');
console.error(`[wrap ${t()}] starting ${serverJs}`);
await import(pathToFileURL(serverJs).href);