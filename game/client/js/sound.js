// sound.js — dependency-free procedural WebAudio SFX (Age of Sail naval game).
// ES module. Exports a single `sound` object. All methods no-op safely when
// audio is blocked/suspended or disabled. Concurrent one-shot voices are capped.

let ctx = null;        // AudioContext (created lazily in init)
let master = null;     // master gain
let noiseBuf = null;   // shared white-noise buffer
let windGain = null;   // ambient wind gain node
let voices = 0;        // active one-shot voices
const MAX_VOICES = 8;

function ready() {
  return sound.enabled && ctx && ctx.state === 'running';
}

function makeNoise() {
  const len = ctx.sampleRate; // 1s
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

// Count a one-shot against the voice cap; releases when its source ends.
function takeVoice(src) {
  if (voices >= MAX_VOICES) { try { src.stop(); } catch (_) {} return false; }
  voices++;
  src.onended = () => { voices--; };
  return true;
}

function startWind() {
  const src = ctx.createBufferSource();
  src.buffer = makeNoise();
  src.loop = true;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 600;
  windGain = ctx.createGain();
  windGain.gain.value = 0;
  src.connect(lp).connect(windGain).connect(master);
  src.start();
}

function tone(freq, type, t0, dur, peak) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(master);
  o.start(t0);
  o.stop(t0 + dur + 0.05);
  return o;
}

function noiseBurst(t0, dur, filterType, freq, peak) {
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = filterType;
  f.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.setValueAtTime(peak, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  s.connect(f).connect(g).connect(master);
  s.start(t0);
  s.stop(t0 + dur + 0.05);
  return s;
}

export const sound = {
  enabled: true,

  init() {
    try {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        ctx = new AC();
        master = ctx.createGain();
        master.gain.value = 0.9;
        master.connect(ctx.destination);
        noiseBuf = makeNoise();
        startWind(); // silent until wind(level) is called
      }
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    } catch (_) {
      ctx = null; // audio unavailable; stay silent forever
    }
  },

  cannon() {
    try {
      if (!ready()) return;
      const t = ctx.currentTime;
      const n = noiseBurst(t, 0.4, 'lowpass', 300, 0.8);
      const o = ctx.createOscillator(); // pitch-drop thump
      o.type = 'sine';
      o.frequency.setValueAtTime(160, t);
      o.frequency.exponentialRampToValueAtTime(40, t + 0.25);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.6, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
      o.connect(g).connect(master);
      o.start(t); o.stop(t + 0.45);
      takeVoice(n);
    } catch (_) {}
  },

  hit() {
    try {
      if (!ready()) return;
      const t = ctx.currentTime;
      const o = tone(90, 'sine', t, 0.25, 0.5);
      const n = noiseBurst(t, 0.03, 'lowpass', 900, 0.25); // tiny click
      takeVoice(o); takeVoice(n);
    } catch (_) {}
  },

  splash() {
    try {
      if (!ready()) return;
      const t = ctx.currentTime;
      const s = ctx.createBufferSource();
      s.buffer = noiseBuf;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.setValueAtTime(1800, t);
      f.frequency.exponentialRampToValueAtTime(400, t + 0.3);
      f.Q.value = 0.8;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.4, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      s.connect(f).connect(g).connect(master);
      s.start(t); s.stop(t + 0.35);
      takeVoice(s);
    } catch (_) {}
  },

  pickup() {
    try {
      if (!ready()) return;
      const t = ctx.currentTime;
      const a = tone(880, 'sine', t, 0.35, 0.25);
      const b = tone(1320, 'sine', t, 0.25, 0.12);
      takeVoice(a); takeVoice(b);
    } catch (_) {}
  },

  // Ambient wind; level 0..1 (sail/wind intensity).
  wind(level) {
    try {
      if (!windGain || !ctx) return;
      const v = Math.max(0, Math.min(1, level || 0));
      windGain.gain.setTargetAtTime(v * 0.35, ctx.currentTime, 0.4);
    } catch (_) {}
  },

  zoneSafe() {
    try {
      if (!ready()) return;
      const t = ctx.currentTime;
      const a = tone(523.25, 'sine', t, 0.3, 0.2);          // C5
      const b = tone(783.99, 'sine', t + 0.18, 0.45, 0.2);  // G5 rising chime
      takeVoice(a); takeVoice(b);
    } catch (_) {}
  },

  zoneHostile() {
    try {
      if (!ready()) return;
      const t = ctx.currentTime;
      const a = tone(196, 'triangle', t, 0.3, 0.25);        // G3
      const b = tone(155.56, 'triangle', t + 0.2, 0.5, 0.25); // Eb3 descending minor
      takeVoice(a); takeVoice(b);
    } catch (_) {}
  },
};

export default sound;