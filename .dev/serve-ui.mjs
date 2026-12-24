// Tiny static server for UI testing (dev only — does NOT touch port 8901).
// Mirrors the game server's path map: /babylon-c/* → game/client-babylon-c/*,
// /shared/* → game/shared/*, / → client index.html.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.glb': 'model/gltf-binary', '.exr': 'application/octet-stream', '.env': 'application/octet-stream', '.wgsl': 'text/plain', '.hdr': 'application/octet-stream' };

http.createServer(async (req, res) => {
  try {
    let urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let file;
    if (urlPath.startsWith('/babylon-c/')) file = path.join(ROOT, 'game', 'client-babylon-c', urlPath.slice('/babylon-c/'.length));
    else if (urlPath.startsWith('/shared/')) file = path.join(ROOT, 'game', 'shared', urlPath.slice('/shared/'.length));
    else if (urlPath === '/' || urlPath === '/index.html') file = path.join(ROOT, 'game', 'client-babylon-c', 'index.html');
    else { res.writeHead(404); res.end('nf'); return; }
    if (!file.startsWith(path.join(ROOT, 'game'))) { res.writeHead(403); res.end('no'); return; }
    const buf = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(buf);
  } catch { res.writeHead(404); res.end('nf'); }
}).listen(8923, () => console.log('dev static server on http://localhost:8923'));