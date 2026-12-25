// They Drown — M6 progression core (WS-A): ship-upgrade effects + trading
// supply/demand stock model. All balance constants live here as exported data
// (SPEC §13: data configurable, not hard-coded). Zero dependencies.
import { CARGO_CAP, buyPrice, sellPrice, ISLANDS } from '../shared/world.js';

// ---------- ship upgrade effects ----------
// Snapshot `up` array order (server sends up:[hull,sails,cannons,hold,crew]).
export const UPGRADE_ORDER = ['hull', 'sails', 'cannons', 'hold', 'crew'];
export const EFFECTS = {
  baseHp: 100,          // hull level 0 max HP
  hullHpPerLv: 15,      // +15 max HP per hull level
  sailsSpeedPerLv: 0.05, // +5% sailing speed per sails level
  cannonsDmgPerLv: 0.08, // +8% cannon damage per cannons level
  holdCapPerLv: 5,      // +5 cargo boxes per hold level
  crewHealPerLv: 0.25,  // +25% repair heal per crew level
  crewRegenPerLv: 0.2,  // +0.2 HP/s passive regen per crew level
};
const lvAt = (up, i) => (Array.isArray(up) && up[i] > 0 ? up[i] : 0);
export const maxHpOf = (up) => EFFECTS.baseHp + EFFECTS.hullHpPerLv * lvAt(up, 0);
export const speedMultOf = (up) => 1 + EFFECTS.sailsSpeedPerLv * lvAt(up, 1);
export const dmgMultOf = (up) => 1 + EFFECTS.cannonsDmgPerLv * lvAt(up, 2);
export const cargoCapOf = (up) => CARGO_CAP + EFFECTS.holdCapPerLv * lvAt(up, 3);
export const repairMultOf = (up) => 1 + EFFECTS.crewHealPerLv * lvAt(up, 4);
export const regenPerSecOf = (up) => EFFECTS.crewRegenPerLv * lvAt(up, 4);

// ---------- supply/demand stock (per island, per good) ----------
// Baseline stock 100. Buy q → stock −q; sell q → stock +q. Both buy AND sell
// prices scale by f = clamp(1 + (100−stock)/100·0.5, 0.7, 1.5): a scarce port
// is dearer to buy AND better to sell; a glut is cheaper both ways. Stock
// drifts 1 step per good per 10 s back toward the baseline (both directions).
export const STOCK = { base: 100, driftStep: 1, driftMs: 10000, k: 0.5, fMin: 0.7, fMax: 1.5 };
const stocks = new Map(); // islandIdx -> Map(goodId -> stock) — only touched goods are stored

function stockMapFor(islIdx) {
  let m = stocks.get(islIdx);
  if (!m) { m = new Map(); stocks.set(islIdx, m); }
  return m;
}
export function getStock(islIdx, g) {
  const m = stocks.get(islIdx);
  const s = m ? m.get(g) : undefined;
  return s === undefined ? STOCK.base : s;
}
export function demandFactor(stock) {
  const f = 1 + ((STOCK.base - stock) / STOCK.base) * STOCK.k;
  return Math.max(STOCK.fMin, Math.min(STOCK.fMax, f));
}
export function adjustStock(islIdx, g, delta) {
  stockMapFor(islIdx).set(g, getStock(islIdx, g) + delta);
}
// Called every STOCK.driftMs: move every touched good 1 step toward baseline.
export function driftStocks() {
  for (const [, m] of stocks) {
    for (const [g, s] of m) {
      if (s === STOCK.base) { m.delete(g); continue; }
      const ns = s < STOCK.base
        ? Math.min(STOCK.base, s + STOCK.driftStep)
        : Math.max(STOCK.base, s - STOCK.driftStep);
      if (ns === STOCK.base) m.delete(g); else m.set(g, ns);
    }
  }
}
// Price pack for the docked island's goods: [[g, buy, sell, stock], …]
export function pricePack(islIdx) {
  const isl = ISLANDS[islIdx];
  if (!isl) return [];
  return isl.goods.map((g) => {
    const s = getStock(islIdx, g);
    const f = demandFactor(s);
    return [g, Math.round(buyPrice(g, isl) * f), Math.round(sellPrice(g, isl.zone) * f), s];
  });
}

// ---------- persistence helpers (players.coins / cargo / upgrades columns) ----------
export function parseCargo(s) {
  try {
    const o = s ? JSON.parse(s) : null;
    return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
  } catch { return {}; }
}
export function parseUpgrades(s) {
  const out = [0, 0, 0, 0, 0];
  try {
    const a = s ? JSON.parse(s) : null;
    if (Array.isArray(a)) for (let i = 0; i < 5; i++) out[i] = Math.max(0, Math.min(5, a[i] | 0));
  } catch { /* defaults */ }
  return out;
}