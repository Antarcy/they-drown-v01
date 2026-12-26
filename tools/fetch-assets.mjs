#!/usr/bin/env node
// fetch-assets.mjs — download verified CC0 Poly Haven island/reef assets for They Drown.
// Node built-ins only. Idempotent. Fails loudly on non-200.
// Usage: node tools/fetch-assets.mjs [--ids id1,id2,...]
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_BASE = path.join(ROOT, 'game', 'client-babylon-c', 'assets', 'source');
const LOG_FILE = path.join(ROOT, 'assets-fetched.json');
const API = 'https://api.polyhaven.com';
const UA = 'TheyDrown/0.1 (local repo; naval game island/reef assets)';

// Verified CC0 asset manifest (licenses checked live 2026-12-25, see docs/ASSETS.md).
// Only CC0 assets belong here. Never add NonCommercial/NoDerivs/unverified assets.
const ASSETS = {
  coastal_cliff_02:    { name: 'Coastal Cliff 02',     license: 'CC0 1.0 Universal (public domain)', use: 'primary large island cliffs' },
  coastal_cliff_01:    { name: 'Coastal Cliff 01',     license: 'CC0 1.0 Universal (public domain)', use: 'secondary cliff variation' },
  rock_face_01:        { name: 'Rock Face 01',         license: 'CC0 1.0 Universal (public domain)', use: 'rock face detail' },
  sand_rocks_small_01: { name: 'Sand Rocks Small 01',  license: 'CC0 1.0 Universal (public domain)', use: 'small beach/shallow rocks' },
  coast_sand_rocks_02: { name: 'Coast Sand Rocks 02',  license: 'CC0 1.0 Universal (public domain)', use: 'sand-rock transition zones' },
  cliff_side:          { name: 'Cliff Side',           license: 'CC0 1.0 Universal (public domain)', use: 'cliff-side island rims' },
};

// Resolution preference: 2K first; if absent, 1K is the largest reasonable
// non-4K option (4K/8K deliberately skipped per task rules). glb is preferred
// when the API offers it, else gltf.
const RES_PREF = ['2k', '1k'];

async function getJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText} for ${url}`);
  return res.json();
}

function sha256(buf) { return createHash('sha256').update(buf).digest('hex'); }

function safeJoin(dir, rel) {
  const p = path.normalize(rel).replace(/^([/\\])+/, '');
  const full = path.join(dir, p);
  if (!full.startsWith(dir + path.sep) && full !== dir) throw new Error(`unsafe path in API response: ${rel}`);
  return full;
}

// Download one file; returns {bytes, sha256}. Idempotent: skips when the file
// already exists with the expected size and a recorded sha256 in .hashes.json,
// after re-verifying the stored hash against the file on disk.
async function downloadFile(url, dest, expectedSize, hashesFile, relKey, log) {
  const { stat } = await import('node:fs/promises');
  if (existsSync(dest)) {
    const st = await stat(dest);
    const existing = JSON.parse(await readFile(hashesFile, 'utf8').catch(() => '{}'));
    const rec = existing[relKey];
    if (rec?.sha256 && st.size === expectedSize) {
      const actual = sha256(await readFile(dest));
      if (actual === rec.sha256) {
        log(`  skip (present, sha256 verified): ${relKey}`);
        return { bytes: st.size, sha256: actual };
      }
      log(`  re-download (hash mismatch on disk): ${relKey}`);
    }
  }
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText} downloading ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (expectedSize != null && buf.length !== expectedSize) {
    throw new Error(`size mismatch for ${url}: expected ${expectedSize}, got ${buf.length}`);
  }
  const hash = sha256(buf);
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(dest, buf);
  log(`  ok: ${relKey} (${buf.length} bytes, sha256 ${hash.slice(0, 12)}…)`);
  return { bytes: buf.length, sha256: hash };
}

async function fetchAsset(id) {
  const meta = ASSETS[id];
  if (!meta) throw new Error(`unknown asset id: ${id} (refusing: only verified CC0 assets are in the manifest)`);
  const log = (m) => console.log(`[${id}] ${m}`);
  log(`fetching file list…`);
  const files = await getJson(`${API}/files/${id}`);

  // Prefer glb when present, else gltf.
  const fmt = files.glb ? 'glb' : (files.gltf ? 'gltf' : null);
  if (!fmt) throw new Error(`no glb/gltf format available for ${id}`);
  const resKey = RES_PREF.find((r) => files[fmt][r]);
  if (!resKey) throw new Error(`no ${RES_PREF.join('/')} variant for ${id} gltf/glb; available: ${Object.keys(files[fmt]).join(', ')}`);
  const entry = files[fmt][resKey][fmt];
  if (!entry?.url) throw new Error(`malformed /files response for ${id} ${fmt} ${resKey}`);

  const outDir = path.join(OUT_BASE, id);
  await mkdir(outDir, { recursive: true });
  log(`format=${fmt} resolution=${resKey} -> ${path.relative(ROOT, outDir)}`);

  const hashes = {};
  const results = [];
  const hashesFile = path.join(outDir, '.hashes.json');
  // Main .gltf/.glb file
  const mainKey = path.basename(new URL(entry.url).pathname);
  const mainDest = safeJoin(outDir, mainKey);
  const main = await downloadFile(entry.url, mainDest, entry.size, hashesFile, mainKey, log);
  hashes[mainKey] = { sha256: main.sha256, url: entry.url, size: entry.size };
  results.push({ path: mainKey, size: entry.size, sha256: main.sha256 });

  // Included .bin / texture files
  for (const [rel, info] of Object.entries(entry.include ?? {})) {
    const dest = safeJoin(outDir, rel);
    const r = await downloadFile(info.url, dest, info.size, hashesFile, rel, log);
    hashes[rel] = { sha256: r.sha256, url: info.url, size: info.size, md5: info.md5 };
    results.push({ path: rel, size: info.size, sha256: r.sha256, md5: info.md5 });
  }

  // Per-asset manifest.json
  const manifest = {
    asset: id, name: meta.name, license: meta.license, use: meta.use,
    source: `https://polyhaven.com/a/${id}`,
    format: fmt, resolution: resKey,
    note: resKey !== '2k' ? `2K variant unavailable; used largest reasonable non-4K option (${resKey})` : undefined,
    fetchedAt: new Date().toISOString(),
    files: results,
  };
  await writeFile(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  await writeFile(path.join(outDir, '.hashes.json'), JSON.stringify(hashes, null, 2));
  log(`done: ${results.length} files, ${results.reduce((a, f) => a + (f.size || 0), 0)} bytes`);
  return { asset: id, name: meta.name, format: fmt, resolution: resKey, license: meta.license,
           files: results.length, totalBytes: results.reduce((a, f) => a + (f.size || 0), 0),
           at: manifest.fetchedAt };
}

async function appendLog(entries) {
  let prev = [];
  try { prev = JSON.parse(await readFile(LOG_FILE, 'utf8')); } catch { /* first run */ }
  if (!Array.isArray(prev)) prev = [];
  await writeFile(LOG_FILE, JSON.stringify([...prev, ...entries], null, 2));
}

async function main() {
  const args = process.argv.slice(2);
  let ids = Object.keys(ASSETS);
  const i = args.indexOf('--ids');
  if (i !== -1 && args[i + 1]) ids = args[i + 1].split(',').map((s) => s.trim()).filter(Boolean);
  console.log(`Poly Haven CC0 fetcher — ids: ${ids.join(', ')}`);
  const entries = [];
  for (const id of ids) {
    try {
      entries.push(await fetchAsset(id));
    } catch (err) {
      console.error(`[${id}] FAILED: ${err.message}`);
      throw err; // fail loudly
    }
  }
  await appendLog(entries);
  console.log(`\nAll done. ${entries.length} asset(s) logged to ${path.relative(ROOT, LOG_FILE)}`);
}

main().catch((e) => { console.error(e); process.exit(1); });