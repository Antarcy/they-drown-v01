// They Drown — trade panel (docked-at-island buy/sell UI).
// Created dynamically from js/ — no index.html markup. Styled to match the
// HUD: dark translucent panels, gold accents, Segoe UI.
// Contract: snap.dk = island index the player is docked at (-1 = not docked),
// snap.co = coins, snap.cg = [[goodId, qty], …] (nonzero only),
// snap.up = [hull,sails,cannons,hold,crew] (hold level raises the cap).
// M6 supply/demand: event {k:'prices', p:[[g,buy,sell,stock],…]} feeds live
// prices (setPrices below) — trend arrows compare against the static baseline
// from shared/world.js. Degrades gracefully: no prices event → static prices.
// Buttons send {t:'buy'|'sell', g, q} through the main.js send helper.
import { GOODS, ISLANDS, LAYERS, CARGO_CAP, buyPrice, sellPrice } from '/shared/world.js';

export function createTradePanel({ send }) {
  const css = document.createElement('style');
  css.textContent = `
#trade{position:fixed;top:50%;right:16px;transform:translateY(-50%);z-index:9;width:500px;max-height:76vh;display:none;flex-direction:column;background:#0b1c2cee;border:1px solid #ffffff33;border-radius:12px;padding:12px 14px;font-size:12px;box-shadow:0 8px 30px #000a}
#trade.on{display:flex}
#trade .thead{border-bottom:1px solid #ffffff22;padding-bottom:8px;margin-bottom:8px}
#trade .tname{font-size:16px;font-weight:700;color:#ffd76a;letter-spacing:1px}
#trade .tzone{opacity:.85;margin-top:3px}
#trade .tcols{display:flex;gap:12px;min-height:0}
#trade .tcol{flex:1;min-width:0;display:flex;flex-direction:column}
#trade .tcap{font-size:10px;letter-spacing:2px;color:#c9a227;font-weight:700;margin-bottom:6px}
#trade .tlist{overflow-y:auto;min-height:0;max-height:46vh;display:flex;flex-direction:column;gap:4px}
#trade .trow{display:flex;align-items:center;gap:6px;background:#00000055;border:1px solid #ffffff1a;border-radius:7px;padding:4px 7px}
#trade .tn{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#trade .tn i{opacity:.6;font-style:normal}
#trade .tp{color:#ffd76a;white-space:nowrap}
#trade .tarrow{font-size:10px;white-space:nowrap}
#trade .tarrow.good{color:#8ce99a}
#trade .tarrow.bad{color:#ff8f8a}
#trade .tarrow.flat{opacity:.55}
#trade .tst{opacity:.55;font-style:normal;font-size:10px;white-space:nowrap}
#trade button{background:#0b1c2c;border:1px solid #c9a22766;color:#ffe9a8;border-radius:6px;padding:3px 8px;font-size:11px;cursor:pointer;white-space:nowrap}
#trade button:hover:not(:disabled){background:#16324c;border-color:#c9a227}
#trade button:disabled{opacity:.35;cursor:default}
#trade .tempty{opacity:.6;padding:8px 4px}
`;
  document.head.appendChild(css);

  const el = document.createElement('div');
  el.id = 'trade';
  document.body.appendChild(el);
  let lastKey = ''; // re-render only when dk / coins / cargo / prices change
  let live = null;  // Map goodId → {buy, sell, stock} from {k:'prices'} — null = static fallback
  let liveStamp = 0; // bumped on every setPrices so the render key notices

  // M6 supply/demand feed: p = [[g, buy, sell, stock], …] for the docked
  // island. Garbage rows are skipped; a missing/garbage feed falls back to the
  // static buyPrice/sellPrice baseline (live stays null).
  function setPrices(p) {
    if (!Array.isArray(p)) return;
    const m = new Map();
    for (const row of p) {
      if (!Array.isArray(row) || row.length < 3) continue;
      const g = +row[0], buy = +row[1], sell = +row[2], stock = +row[3];
      if (!Number.isFinite(g) || !Number.isFinite(buy) || !Number.isFinite(sell)) continue;
      m.set(g, { buy: Math.round(buy), sell: Math.round(sell), stock: Number.isFinite(stock) ? Math.round(stock) : null });
    }
    live = m;
    liveStamp++;
  }

  // Trend arrow vs the static baseline. goodWhenUp: true on the sell side
  // (dearer = better for us), false on the buy side (dearer = worse).
  function arrow(cur, base, goodWhenUp) {
    if (cur > base) return `<span class="tarrow ${goodWhenUp ? 'good' : 'bad'}">▲</span>`;
    if (cur < base) return `<span class="tarrow ${goodWhenUp ? 'bad' : 'good'}">▼</span>`;
    return '<span class="tarrow flat">—</span>';
  }

  function render(dk, coins, cargo, up) {
    const isl = ISLANDS[dk];
    if (!isl) return;
    const zone = LAYERS[isl.zone] || { name: '?' };
    const used = cargo.reduce((a, p) => a + p[1], 0);
    // hold upgrade (snap.up[3]) raises the cap: 20 + 5/level (server: cargoCapOf)
    const holdLv = up && Number.isFinite(+up[3]) ? Math.max(0, Math.min(5, Math.round(+up[3]))) : 0;
    const cap = CARGO_CAP + 5 * holdLv;
    let buyRows = '', sellRows = '';
    for (const g of isl.goods) {
      const gd = GOODS[g];
      const base = buyPrice(g, isl);
      const lp = live && live.get(g);
      const bp = lp ? lp.buy : base;
      const can1 = coins >= bp, can10 = coins >= bp * 10;
      buyRows += `<div class="trow"><span class="tn">${gd.name}</span><span class="tp">⛁ ${bp}</span>` +
        (lp ? arrow(lp.buy, base, false) + (lp.stock != null ? `<span class="tst">stock ${lp.stock}</span>` : '') : '') +
        `<button data-a="buy" data-g="${g}" data-q="1" ${can1 ? '' : 'disabled'}>Buy</button>` +
        `<button data-a="buy" data-g="${g}" data-q="10" ${can10 ? '' : 'disabled'}>×10</button></div>`;
    }
    for (const [g, q] of cargo) {
      const gd = GOODS[g];
      const base = sellPrice(g, isl.zone);
      const lp = live && live.get(g);
      const sp = lp ? lp.sell : base;
      sellRows += `<div class="trow"><span class="tn">${gd.name} <i>×${q}</i></span><span class="tp">⛁ ${sp}</span>` +
        (lp ? arrow(lp.sell, base, true) + (lp.stock != null ? `<span class="tst">stock ${lp.stock}</span>` : '') : '') +
        `<button data-a="sell" data-g="${g}" data-q="1" ${q >= 1 ? '' : 'disabled'}>Sell</button>` +
        `<button data-a="sell" data-g="${g}" data-q="10" ${q >= 10 ? '' : 'disabled'}>×10</button></div>`;
    }
    if (!sellRows) sellRows = '<div class="tempty">Hold is empty — buy wares to trade.</div>';
    el.innerHTML =
      `<div class="thead"><div class="tname">⚓ ${isl.name}</div>` +
      `<div class="tzone">${zone.name} · coins ⛁ ${coins} · hold ${used}/${cap}</div></div>` +
      `<div class="tcols">` +
      `<div class="tcol"><div class="tcap">BUY</div><div class="tlist">${buyRows}</div></div>` +
      `<div class="tcol"><div class="tcap">SELL</div><div class="tlist">${sellRows}</div></div>` +
      `</div>`;
  }

  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    send({ t: b.dataset.a, g: +b.dataset.g, q: +b.dataset.q });
  });

  return {
    setPrices,
    // Called from the snapshot handler with (dk, coins, cargo, up). dk < 0
    // closes the panel, drops the live price feed (the next dock sends a fresh
    // pack) and resets the cache so reopening always re-renders.
    update(dk, coins, cargo, up) {
      if (typeof dk !== 'number' || dk < 0 || dk >= ISLANDS.length) {
        el.classList.remove('on');
        lastKey = '';
        live = null;
        return;
      }
      const key = dk + '|' + coins + '|' + cargo.map((p) => p.join(':')).join(',') + '|' + liveStamp;
      if (key === lastKey) return;
      lastKey = key;
      render(dk, coins, cargo, up);
      el.classList.add('on');
    },
  };
}