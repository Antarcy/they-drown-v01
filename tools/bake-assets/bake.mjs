#!/usr/bin/env node
// bake.mjs — They Drown asset bake pipeline
// Turns a raw .glb/.gltf scan into game-ready runtime meshes:
//   1. Blender headless decimation -> LOD0/1/2 (targets: 30k / 8k / 2k tris)
//   2. gltfpack: meshopt compression (-cc) + KTX2 texture encode (-tc, <=2K via -tl)
//   3. impostor metadata + JSON sidecar (tri counts, sizes, source hash)
// Usage: node tools/bake-assets/bake.mjs <source.glb|source.gltf> [--out assets/runtime] [--name X]
//        [--lod0 30000] [--lod1 8000] [--lod2 2000] [--texmax 2048] [--blender <path>]
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..", "..");
const BLENDER_DEFAULTS = [
  "C:\\Program Files\\Blender Foundation\\Blender 5.3\\blender.exe",
  "C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe",
];

function parseArgs(argv) {
  const args = { lod0: 30000, lod1: 8000, lod2: 2000, texmax: 2048, out: "assets/runtime" };
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--out") args.out = argv[++i];
    else if (a === "--name") args.name = argv[++i];
    else if (a === "--lod0") args.lod0 = +argv[++i];
    else if (a === "--lod1") args.lod1 = +argv[++i];
    else if (a === "--lod2") args.lod2 = +argv[++i];
    else if (a === "--texmax") args.texmax = +argv[++i];
    else if (a === "--blender") args.blender = argv[++i];
    else if (a === "--keep-intermediate") args.keepIntermediate = true;
    else if (a === "-h" || a === "--help") { usage(); process.exit(0); }
    else pos.push(a);
  }
  args.source = pos[0];
  return args;
}
function usage() {
  console.log(`bake.mjs — They Drown asset bake pipeline\n\nUsage: node tools/bake-assets/bake.mjs <source.glb|source.gltf> [options]\n\nOptions:\n  --out <dir>      output root (default: assets/runtime)\n  --name <name>    asset name (default: source file basename)\n  --lod0/1/2 <n>   triangle targets (default 30000/8000/2000)\n  --texmax <px>    max texture dimension (default 2048)\n  --blender <path> Blender executable override\n  --keep-intermediate  keep pre-gltfpack GLBs in _intermediate/`);
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024, ...opts });
  if (r.error) throw new Error(`spawn failed: ${cmd}: ${r.error.message}`);
  return r;
}
function findBlender(override) {
  if (override) {
    if (!fs.existsSync(override)) throw new Error(`--blender not found: ${override}`);
    return override;
  }
  for (const p of BLENDER_DEFAULTS) if (fs.existsSync(p)) return p;
  throw new Error("Blender not found. Pass --blender <path> (looked in: " + BLENDER_DEFAULTS.join(", ") + ")");
}
function findGltfpack() {
  const local = path.join(HERE, "bin", "gltfpack.exe");
  if (fs.existsSync(local)) return local;
  const r = run("where.exe", ["gltfpack"]); // PATH fallback
  if (r.status === 0 && r.stdout.trim()) return r.stdout.trim().split(/\r?\n/)[0];
  throw new Error("gltfpack not found. Put gltfpack.exe in tools/bake-assets/bin/ (see docs/RESEARCH.md for download URL).");
}
function sha256(file) {
  const h = createHash("sha256");
  h.update(fs.readFileSync(file));
  return h.digest("hex");
}
// Parse the last JSON object printed by the blender script.
function parseBlenderJson(stdout) {
  const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    try { const j = JSON.parse(lines[i]); if (j && typeof j === "object") return j; } catch {}
  }
  throw new Error("Blender script produced no JSON. Output tail:\n" + lines.slice(-5).join("\n"));
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.source) { usage(); process.exit(2); }
  const src = path.resolve(args.source);
  if (!fs.existsSync(src)) throw new Error(`Source not found: ${src}`);
  if (!/\.(glb|gltf)$/i.test(src)) throw new Error("Source must be .glb or .gltf");

  const name = args.name || path.basename(src).replace(/\.(glb|gltf)$/i, "");
  const outDir = path.resolve(REPO, args.out, name);
  const tmpDir = path.join(outDir, "_intermediate");
  fs.mkdirSync(tmpDir, { recursive: true });

  const blender = findBlender(args.blender);
  const gltfpack = findGltfpack();
  const tBake = Date.now();
  console.log(`[bake] ${path.basename(src)} -> ${path.relative(REPO, outDir)}\\`);
  console.log(`[bake] blender: ${blender}\n[bake] gltfpack: ${gltfpack}`);

  const sourceHash = sha256(src);
  const lods = [
    { lod: 0, target: args.lod0 },
    { lod: 1, target: args.lod1 },
    { lod: 2, target: args.lod2 },
  ];

  const report = {
    name,
    source: path.relative(REPO, src).replace(/\\/g, "/"),
    sourceBytes: fs.statSync(src).size,
    sourceSha256: sourceHash,
    generatedAt: new Date().toISOString(),
    texmax: args.texmax,
    blender,
    gltfpack,
    lods: [],
  };

  // --- Stage 1: decimation via headless Blender ---
  for (const { lod, target } of lods) {
    const inter = path.join(tmpDir, `${name}_lod${lod}.glb`);
    console.log(`[bake] LOD${lod}: decimating to <=${target} tris ...`);
    const r = run(blender, ["--background", "--python", path.join(HERE, "decimate.py"), "--",
      "--in", src, "--out", inter, "--target", String(target)]);
    if (r.status !== 0) throw new Error(`Blender decimation failed (LOD${lod}):\n${r.stdout}\n${r.stderr}`);
    const d = parseBlenderJson(r.stdout);
    d.lod = lod; d.target = target; d.intermediate = inter;
    d.targetMet = d.trisAfter <= Math.ceil(target * 1.05); // 5% tolerance
    report.lods.push(d);
    console.log(`[bake] LOD${lod}: ${d.trisBefore} -> ${d.trisAfter} tris (target ${target}, ${d.targetMet ? "OK" : "OVER"}, ${d.timeS}s)`);
  }

  // --- Stage 2: gltfpack meshopt + KTX2 (textures capped at --texmax) ---
  for (const d of report.lods) {
    const finalGlb = path.join(outDir, `${name}_lod${d.lod}.glb`);
    const gpReport = path.join(tmpDir, `gltfpack_lod${d.lod}.json`);
    const gpArgs = ["-i", d.intermediate, "-o", finalGlb, "-cc", "-tc",
      "-tl", String(args.texmax), "-r", gpReport];
    console.log(`[bake] LOD${d.lod}: gltfpack meshopt+KTX2 ...`);
    const r = run(gltfpack, gpArgs);
    if (r.status !== 0) throw new Error(`gltfpack failed (LOD${d.lod}):\n${r.stdout}\n${r.stderr}`);
    d.finalGlb = path.relative(REPO, finalGlb).replace(/\\/g, "/");
    d.finalBytes = fs.statSync(finalGlb).size;
    d.intermediateBytes = fs.statSync(d.intermediate).size;
    try { d.gltfpackReport = JSON.parse(fs.readFileSync(gpReport, "utf8")); } catch { d.gltfpackReport = null; }
    fs.rmSync(gpReport);
    console.log(`[bake] LOD${d.lod}: ${(d.intermediateBytes / 1048576).toFixed(2)} MB -> ${(d.finalBytes / 1048576).toFixed(2)} MB`);
  }

  // --- Stage 3: impostor metadata (rendering sprites = stretch goal) ---
  const impostor = {
    name,
    frames: 8,               // yaw frames, 45 deg apart
    frameAngleDeg: 45,
    texture: null,           // atlas slot — filled when impostor sprites are rendered
    textureSlot: `${name}_impostor_atlas`,
    sourceLod: 2,            // impostors rendered from LOD2 geometry
    status: "metadata-only", // stretch goal: render 8-frame atlas + wire into runtime
  };
  fs.writeFileSync(path.join(outDir, `${name}_impostor.json`), JSON.stringify(impostor, null, 2));

  // --- Sidecar + cleanup bookkeeping ---
  report.totalCpuMs = Date.now() - tBake;
  fs.writeFileSync(path.join(outDir, `${name}_bake-report.json`), JSON.stringify(report, null, 2));

  if (!args.keepIntermediate) fs.rmSync(tmpDir, { recursive: true, force: true });

  console.log(`\n[bake] DONE in ${(report.totalCpuMs / 1000).toFixed(1)}s — artifacts in ${path.relative(REPO, outDir)}\\`);
  for (const d of report.lods) {
    console.log(`  LOD${d.lod}: ${d.trisBefore} -> ${d.trisAfter} tris | ${(d.finalBytes / 1048576).toFixed(2)} MB | ${d.finalGlb}`);
  }
  console.log(`  sidecar: ${name}_bake-report.json | impostor: ${name}_impostor.json`);
}

try { main(); } catch (e) { console.error("[bake] ERROR:", e.message); process.exit(1); }