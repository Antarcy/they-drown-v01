// They Drown — ship yard panel (M6, SPEC §6.4): docked-only ship upgrades.
// Created dynamically from js/ — no index.html markup. Styled to match the
// HUD / trade panel: dark translucent panels, gold accents, Segoe UI.
// Contract (docs/M6-PLAN.md): snapshot `up:[hull,sails,cannons,hold,crew]`
// (ints, may be missing → treated as all-zero), event `{k:'upg',up,lv,m}`,
// C→S `{t:'upgrade', up:<id>}`. Costs via upgradeCost(L) from shared/world.js.
// Degrades gracefully: missing `up` → 0s; UPGRADES/upgradeCost are imported
// from shared/world.js (already exported there — no local hard-coding needed).
import { UPGRADES, upgradeCost, ISLANDS } from '/shared/world.js';

export function createShipyardPanel({ send, toast }) {
  const css = document.createElement('style');
  css.textContent = `
#shipyard{position:fixed;top:50%;left:16px;transform:translateY(-50%);z-index:9;width:430px;max-height:78vh;display:none;flex-direction:column;background:#0b1c2cee;border:1px solid #ffffff33;border-radius:12px;padding:12px 14px;font-size:12px;box-shadow:0 8px 30px #000a}
#shipyard.on{display:flex}
#shipyard .thead{border-bottom:1px solid #ffffff22;padding-bottom:8px;margin-bottom:8px}
#shipyard .tname{font-size:16px;font-weight:700;color:#ffd76a;letter-spacing:1px}
#shipyard .tzone{opacity:.85;margin-top:3px}
#shipyard .slist{overflow-y:auto;min-height:0;display:flex;flex-direction:column;gap:6px}
#shipyard .srow{display:flex;align-items:center;gap:10px;background:#00000055;border:1px solid #ffffff1a;border-radius:8px;padding:7px 9px}
#shipyard .srow.flash{animation:sflash 1.2s ease-out}
@keyframes sflash{0%{border-color:#ffd76a;box-shadow:0 0 12px #ffd76a88}100%{border-color:#ffffff1a;box-shadow:none}}
#shipyard .sicon{font-size:20px;width:26px;text-align:center;flex:none}
#shipyard .sbody{flex:1;min-width:0}
#shipyard .sname{font-weight:700;color:#ffe9a8}
#shipyard .slv{opacity:.75;font-weight:400;margin-left:6px}
#shipyard .spips{margin:3px 0 2px}
#shipyard .pip{display:inline-block;width:9px;height:9px;border-radius:50%;background:#ffffff22;margin-right:4px;border:1px solid #ffffff2a}
#shipyard .pip.on{background:#ffd76a;border-color:#ffd76a}
#shipyard .sdesc{opacity:.75;line-height:1.35}
#shipyard .sbuy{flex:none;text-align:right;display:flex;flex-direction:column;align-items:flex-end;gap:4px}
#shipyard .scost{color:#ffd76a;white-space:nowrap}
#shipyard .smax{color:#8ce99a;font-weight:700;letter-spacing:1px}
#shipyard button{background:#0b1c2c;border:1px solid #c9a22766;color:#ffe9a8;border-radius:6px;padding:3px 10px;font-size:11px;cursor:pointer;white-space:nowrap}
#shipyard button:hover:not(:disabled){background:#16324c;border-color:#c9a227}
#shipyard button:disabled{opacity:.35;cursor:default}
#shipyard .tfoot{opacity:.6;margin-top:8px;font-size:11px}
`;
  document.head.appendChild(css);

  const el = document.createElement('div');
  el.id = 'shipyard';
  document.body.appendChild(el);
  const yardBtn = document.getElementById('yardBtn'); // HUD button (index.html)

  let open = false;
  let dk = -1;            // docked island index (-1 = not docked) — mirrored from snap.dk
  let coins = 0;          // mirrored from snap.co
  let up = [0, 0, 0, 0, 0]; // [hull,sails,cannons,hold,crew] — mirrored from snap.up
  let lastKey = '';       // re-render only when the visible state actually changes

  function lvAt(i) {
    const v = +up[i];
    return Number.isFinite(v) ? Math.max(0, Math.min(5, Math.round(v))) : 0;
  }

  function render() {
    const isl = dk >= 0 ? ISLANDS[dk] : null;
    let rows = '';
    UPGRADES.forEach((u, i) => {
      const lv = lvAt(i);
      const maxed = lv >= u.max;
      const cost = maxed ? 0 : upgradeCost(lv);
      const canBuy = dk >= 0 && !maxed && coins >= cost;
      let pips = '';
      for (let p = 0; p < u.max; p++) pips += `<span class="pip${p < lv ? ' on' : ''}"></span>`;
      rows += `<div class="srow" data-up="${u.id}">` +
        `<div class="sicon">${u.icon}</div>` +
        `<div class="sbody"><div class="sname">${u.name}<span class="slv">Lv ${lv}/${u.max}</span></div>` +
        `<div class="spips">${pips}</div><div class="sdesc">${u.desc}</div></div>` +
        `<div class="sbuy">` +
        (maxed ? '<span class="smax">MAX</span>'
               : `<span class="scost">⛁ ${cost}</span><button data-a="buy" data-up="${u.id}" ${canBuy ? '' : 'disabled'}>Buy</button>`) +
        `</div></div>`;
    });
    el.innerHTML =
      `<div class="thead"><div class="tname">⚓ SHIP YARD</div>` +
      `<div class="tzone">${isl ? isl.name + ' dockyard' : 'Dock at an island'} · coins ⛁ ${coins}</div></div>` +
      `<div class="slist">${rows}</div>` +
      `<div class="tfoot">Upgrades apply immediately and are saved. Docked only.</div>`;
  }

  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    send({ t: 'upgrade', up: b.dataset.up });
  });

  function setOpen(v) {
    open = v;
    el.classList.toggle('on', open);
    if (open) { lastKey = ''; render(); }
  }

  return {
    // Called from the snapshot handler with (dk, coins, up). dk < 0 closes the
    // panel (ship undocked) and resets the cache. `up` may be missing/garbage —
    // degrades to all-zero levels.
    update(d, c, u) {
      if (typeof d === 'number') dk = d;
      if (typeof c === 'number') coins = c;
      if (Array.isArray(u)) up = u;
      if (yardBtn) yardBtn.classList.toggle('off', dk < 0);
      if (dk < 0) {
        if (open) setOpen(false);
        lastKey = '';
        return;
      }
      const key = dk + '|' + coins + '|' + up.map((v) => +v || 0).join(',');
      if (key === lastKey) return;
      lastKey = key;
      if (open) render();
    },
    toggle() {
      if (dk < 0) { toast('⚓ You must be docked at an island to use the ship yard.', 2000); return; }
      setOpen(!open);
    },
    close() { if (open) setOpen(false); },
    isOpen() { return open; },
    // React to {k:'upg', up, lv, m}: toast + flash the upgraded track row.
    flash(e) {
      if (!open || !e || typeof e.up !== 'string') return;
      const row = el.querySelector(`.srow[data-up="${e.up}"]`);
      if (!row) return;
      row.classList.remove('flash');
      void row.offsetWidth; // restart the CSS animation
      row.classList.add('flash');
    },
  };
}