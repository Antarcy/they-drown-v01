// They Drown — quest log panel (M6, SPEC §6.5): the Voyage 1–5 main chain.
// Created dynamically from js/ — no index.html markup. Styled to match the
// top-left quest tracker (#quest in index.html) and the trade panel: dark
// translucent panels, gold accents, Segoe UI.
// Contract (docs/M6-PLAN.md): snapshot `q:[qIdx,qProg]` — qIdx = the active
// quest id (0-based), qProg = kill/progress counter. Status: done (qIdx > id),
// active (qIdx === id, show progress for kill types), locked (qIdx < id).
// Quest data comes from QUESTS in shared/world.js; skill names from SKILLS.
import { QUESTS, SKILLS, LAYERS } from '/shared/world.js';

export function createQuestLog() {
  const css = document.createElement('style');
  css.textContent = `
#questlog{position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);z-index:9;width:580px;max-height:78vh;display:none;flex-direction:column;background:#0b1c2cee;border:1px solid #ffffff33;border-radius:12px;padding:12px 14px;font-size:12px;box-shadow:0 8px 30px #000a}
#questlog.on{display:flex}
#questlog .qhead{display:flex;align-items:baseline;gap:10px;border-bottom:1px solid #ffffff22;padding-bottom:8px;margin-bottom:8px}
#questlog .qhead b{font-size:16px;color:#ffd76a;letter-spacing:1px}
#questlog .qhead .qcount{opacity:.8}
#questlog .qclose{margin-left:auto;background:none;border:1px solid #ffffff2a;color:#e8eef5;border-radius:6px;cursor:pointer;font-size:12px;padding:2px 8px}
#questlog .qclose:hover{background:#00000088}
#questlog .qlist{overflow-y:auto;min-height:0;display:flex;flex-direction:column;gap:6px}
#questlog .qrow{display:flex;gap:10px;background:#00000055;border:1px solid #ffffff1a;border-radius:8px;padding:8px 10px}
#questlog .qrow.active{border-color:#c9a22766;background:#c9a22714}
#questlog .qrow.locked{opacity:.45}
#questlog .qst{flex:none;width:22px;text-align:center;font-size:14px}
#questlog .qrow.done .qst{color:#8ce99a}
#questlog .qrow.active .qst{color:#ffd76a}
#questlog .qbody{flex:1;min-width:0}
#questlog .qtitle{font-weight:700;color:#ffe9a8}
#questlog .qrow.locked .qtitle{color:#e8eef5}
#questlog .qdesc{opacity:.8;margin-top:2px;line-height:1.35}
#questlog .qprog{margin-top:4px;color:#9ecbff}
#questlog .qbar{display:inline-block;vertical-align:middle;width:120px;height:6px;background:#00000088;border:1px solid #ffffff2a;border-radius:3px;margin-right:6px}
#questlog .qbar i{display:block;height:100%;background:#c9a227;border-radius:3px}
#questlog .qrew{margin-top:4px;opacity:.75}
#questlog .qrew b{color:#ffd76a;font-weight:600}
`;
  document.head.appendChild(css);

  const el = document.createElement('div');
  el.id = 'questlog';
  document.body.appendChild(el);

  let open = false;
  let qIdx = 0, qProg = 0; // mirrored from snap.q
  let lastKey = '';

  function rewardText(q) {
    const parts = [];
    const r = q.reward || {};
    if (r.gold) parts.push(`⛁ ${r.gold}`);
    if (r.unlockSkill) {
      const sk = SKILLS.find((s) => s.id === r.unlockSkill);
      parts.push('unlocks ' + (sk ? sk.icon + ' ' + sk.name : 'skill ' + r.unlockSkill));
    }
    if (r.title) parts.push('title “' + r.title + '”');
    return parts.length ? 'Reward: <b>' + parts.join(' · ') + '</b>' : '';
  }

  function progressText(q) {
    if (q.type === 'kill' || q.type === 'killKind') {
      const pct = Math.max(0, Math.min(100, (qProg / Math.max(1, q.count)) * 100));
      return `<span class="qbar"><i style="width:${pct}%"></i></span>${Math.min(qProg, q.count)} / ${q.count}`;
    }
    if (q.type === 'reachLayer' && LAYERS[q.layer]) return `Head for ${LAYERS[q.layer].name}.`;
    return '';
  }

  function render() {
    const done = QUESTS.filter((q) => q.id < qIdx).length;
    let rows = '';
    for (const q of QUESTS) {
      const status = q.id < qIdx ? 'done' : q.id === qIdx ? 'active' : 'locked';
      const icon = status === 'done' ? '✔' : status === 'active' ? '▶' : '🔒';
      rows += `<div class="qrow ${status}">` +
        `<div class="qst">${icon}</div>` +
        `<div class="qbody">` +
        `<div class="qtitle">Voyage ${q.id + 1} — ${q.title}</div>` +
        `<div class="qdesc">${q.desc}</div>` +
        (status === 'active' && progressText(q) ? `<div class="qprog">${progressText(q)}</div>` : '') +
        (rewardText(q) ? `<div class="qrew">${rewardText(q)}</div>` : '') +
        `</div></div>`;
    }
    el.innerHTML =
      `<div class="qhead"><b>⚑ VOYAGES</b><span class="qcount">${done} / ${QUESTS.length} complete</span>` +
      `<button class="qclose" title="Close (J / ESC)">✕</button></div>` +
      `<div class="qlist">${rows}</div>`;
  }

  el.addEventListener('click', (e) => {
    if (e.target.closest('.qclose')) setOpen(false);
  });

  function setOpen(v) {
    open = v;
    el.classList.toggle('on', open);
    if (open) { lastKey = ''; render(); }
  }

  return {
    // Called whenever the quest state changes (snapshot q, questDone, quest ev).
    update(idx, prog) {
      if (Number.isFinite(+idx)) qIdx = +idx;
      if (Number.isFinite(+prog)) qProg = +prog;
      if (!open) return;
      const key = qIdx + '|' + qProg;
      if (key === lastKey) return;
      lastKey = key;
      render();
    },
    toggle() { setOpen(!open); },
    close() { if (open) setOpen(false); },
    isOpen() { return open; },
  };
}