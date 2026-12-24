// math.js - small vector/number helpers + seeded RNG. No dependencies.

const TAU = Math.PI * 2;

function v(x, y) { return { x: x, y: y }; }
function vadd(a, b) { return { x: a.x + b.x, y: a.y + b.y }; }
function vsub(a, b) { return { x: a.x - b.x, y: a.y - b.y }; }
function vmul(a, s) { return { x: a.x * s, y: a.y * s }; }
function vlen(a) { return Math.hypot(a.x, a.y); }
function vdist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
function vnorm(a) { const l = vlen(a) || 1; return { x: a.x / l, y: a.y / l }; }
function vdot(a, b) { return a.x * b.x + a.y * b.y; }
function clamp(x, lo, hi) { return x < lo ? lo : (x > hi ? hi : x); }
function lerp(a, b, t) { return a + (b - a) * t; }
// Framerate-independent smoothing: pass damp(rate, dt) as lerp's t.
function damp(rate, dt) { return 1 - Math.exp(-rate * dt); }

// Deterministic seeded RNG (mulberry32). One stream per run; seed resets
// per run so spawn behaviour is reproducible when needed.
function makeRng(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Stable 2D hash -> [0,1). Used for water speckles that must not flicker.
function hash2(x, y) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
