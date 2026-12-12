// ================= 対戦の演出 =================
// サーバーから新しい状態が届いたら、まず「今の画面」の上で演出（弾が飛ぶ・体当たり）を再生し、
// 当たった瞬間に新しい状態を描き直してダメージ数字を出す。
(function () {
  const ELFX = {
    fire: { core: '#fff3c4', mid: '#ff8a1f', edge: '#ff3d00', glyph: '🔥' },
    water: { core: '#e6fbff', mid: '#38bdf8', edge: '#1d4ed8', glyph: '💧' },
    wind: { core: '#f0fff4', mid: '#4ade80', edge: '#059669', glyph: '🌪️' },
    light: { core: '#ffffff', mid: '#fde047', edge: '#f59e0b', glyph: '✨' },
    dark: { core: '#f5e8ff', mid: '#a855f7', edge: '#4c1d95', glyph: '🌑' },
  };
  const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
  let layer = null;
  function getLayer() {
    if (!layer || !layer.isConnected) { layer = document.createElement('div'); layer.className = 'fx-layer'; document.body.appendChild(layer); }
    return layer;
  }

  // 画面上の要素を探す（ユニット・手札・リーダー）
  function elOf(ref) {
    if (!ref) return null;
    if (ref === 'heroMe') return document.querySelector('[data-hero="me"]');
    if (ref === 'heroOpp') return document.querySelector('[data-hero="opp"]');
    return document.querySelector(`.unit[data-uid="${ref}"]`) || document.querySelector(`.b-hand [data-uid="${ref}"]`);
  }
  function center(el) {
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }

  // ---- 弾を飛ばす ----
  async function shoot(fromEl, toEl, el, opt = {}) {
    if (!fromEl || !toEl) return;
    const c = ELFX[el] || ELFX.fire, L = getLayer();
    const a = center(fromEl), b = center(toEl);
    const size = opt.big ? 46 : 34;
    const orb = document.createElement('div');
    orb.className = 'fx-orb' + (el === 'wind' ? ' spin' : '');
    orb.style.cssText = `--core:${c.core};--mid:${c.mid};--edge:${c.edge};width:${size}px;height:${size}px;left:${-size / 2}px;top:${-size / 2}px`;
    orb.innerHTML = `<span>${c.glyph}</span>`;
    L.appendChild(orb);
    const dx = b.x - a.x, dy = b.y - a.y, dist = Math.hypot(dx, dy);
    const arc = Math.min(120, dist * 0.35) * (opt.arcSign || (dx >= 0 ? -1 : 1)); // 少し弧を描いて飛ぶ
    const mx = a.x + dx / 2 + (dy / dist || 0) * arc * -1, my = a.y + dy / 2 + (dx / dist || 0) * arc;
    const dur = Math.max(320, Math.min(560, dist * 0.9));
    const anim = orb.animate([
      { transform: `translate(${a.x}px,${a.y}px) scale(.4)` },
      { transform: `translate(${mx}px,${my}px) scale(1)`, offset: 0.5 },
      { transform: `translate(${b.x}px,${b.y}px) scale(1.1)` },
    ], { duration: dur, easing: 'cubic-bezier(.45,.05,.8,.6)', fill: 'forwards' });
    // 尾を引く火の粉
    const trail = setInterval(() => {
      const m = orb.getBoundingClientRect();
      const p = document.createElement('i');
      p.className = 'fx-trail';
      p.style.cssText = `left:${m.left + m.width / 2}px;top:${m.top + m.height / 2}px;background:${c.mid};box-shadow:0 0 8px ${c.edge}`;
      L.appendChild(p);
      setTimeout(() => p.remove(), 450);
    }, 28);
    await anim.finished.catch(() => {});
    clearInterval(trail);
    orb.remove();
    impact(b, c, opt.big);
    hitShake(toEl);
  }

  // 当たったときの爆発
  function impact(p, c, big) {
    const L = getLayer();
    const ring = document.createElement('div');
    ring.className = 'fx-boom' + (big ? ' big' : '');
    ring.style.cssText = `left:${p.x}px;top:${p.y}px;--mid:${c.mid};--edge:${c.edge};--core:${c.core}`;
    L.appendChild(ring);
    setTimeout(() => ring.remove(), 600);
    const n = big ? 16 : 10;
    for (let i = 0; i < n; i++) {
      const s = document.createElement('i');
      s.className = 'fx-spark';
      const ang = Math.random() * Math.PI * 2, d = 30 + Math.random() * (big ? 70 : 45);
      s.style.cssText = `left:${p.x}px;top:${p.y}px;background:${i % 2 ? c.mid : c.core};--tx:${Math.cos(ang) * d}px;--ty:${Math.sin(ang) * d}px`;
      L.appendChild(s);
      setTimeout(() => s.remove(), 600);
    }
  }
  function hitShake(el) { if (!el) return; el.classList.remove('fx-hit'); void el.offsetWidth; el.classList.add('fx-hit'); }

  // 回復・強化：キラキラが上がる
  function sparkle(el, color) {
    if (!el) return;
    const L = getLayer(), p = center(el);
    for (let i = 0; i < 10; i++) {
      const s = document.createElement('i');
      s.className = 'fx-rise';
      s.style.cssText = `left:${p.x + (Math.random() - 0.5) * 60}px;top:${p.y + 20}px;background:${color};animation-delay:${Math.random() * 0.25}s`;
      L.appendChild(s);
      setTimeout(() => s.remove(), 1000);
    }
  }

  // ---- 体当たり（ユニットの攻撃） ----
  async function lunge(fromEl, toEl) {
    if (!fromEl || !toEl) return;
    const a = fromEl.getBoundingClientRect(), b = center(toEl), ca = center(fromEl);
    const clone = fromEl.cloneNode(true);
    clone.classList.add('fx-clone');
    clone.classList.remove('ready', 'sel', 'target');
    clone.style.cssText = `left:${a.left}px;top:${a.top}px;width:${a.width}px;height:${a.height}px`;
    getLayer().appendChild(clone);
    fromEl.style.visibility = 'hidden';
    const dx = (b.x - ca.x) * 0.82, dy = (b.y - ca.y) * 0.82;
    await clone.animate([
      { transform: 'translate(0,0) scale(1)' },
      { transform: `translate(${-dx * 0.08}px,${-dy * 0.08}px) scale(1.08)`, offset: 0.35 },
      { transform: `translate(${dx}px,${dy}px) scale(1.12) rotate(${dx > 0 ? 8 : -8}deg)` },
    ], { duration: 320, easing: 'cubic-bezier(.6,0,.9,.4)', fill: 'forwards' }).finished.catch(() => {});
    slash(b);
    hitShake(toEl);
    await clone.animate([
      { transform: `translate(${dx}px,${dy}px) scale(1.12)` },
      { transform: 'translate(0,0) scale(1)' },
    ], { duration: 220, easing: 'ease-out', fill: 'forwards' }).finished.catch(() => {});
    clone.remove();
    fromEl.style.visibility = '';
  }
  function slash(p) {
    const s = document.createElement('div');
    s.className = 'fx-slash';
    s.style.cssText = `left:${p.x}px;top:${p.y}px`;
    getLayer().appendChild(s);
    setTimeout(() => s.remove(), 450);
    impact(p, { core: '#ffffff', mid: '#ffe08a', edge: '#ff8a1f' });
  }

  // ---- コンボのカットイン ----
  async function cutIn(e) {
    const cb = CD.COMBO_MAP[e.id];
    if (!cb) return;
    const L = getLayer();
    const bg = cb.el === 'rainbow' ? 'linear-gradient(100deg,#ff6bd6,#ffd86b,#6bffde,#8b6bff)' : `linear-gradient(100deg,${CD.ELEMENTS[cb.el].dark},${CD.ELEMENTS[cb.el].color} 45%,${CD.ELEMENTS[cb.el].dark})`;
    const cards = (e.cards || []).map((id, i, a) => {
      const rot = (i - (a.length - 1) / 2) * 9;
      return `<div class="ci-card" style="--r:${rot}deg;--d:${i * 0.06}s">${cardHTML(id, { style: '--w:var(--ciw)' })}</div>`;
    }).join('');
    const box = document.createElement('div');
    box.className = 'ci ' + (e.mine ? 'mine' : 'opp');
    box.style.setProperty('--band', bg);
    box.innerHTML = `<div class="ci-dim"></div><div class="ci-lines"></div>
      <div class="ci-band"><div class="ci-band-shine"></div></div>
      <div class="ci-cards">${cards}</div>
      <div class="ci-text"><div class="ci-who">${e.mine ? 'COMBO!' : '相手のCOMBO!'}</div>
        <div class="ci-name"><span class="ci-icon">${cb.icon}</span>${esc(cb.name)}</div>
        <div class="ci-fx">${esc(CD.comboText(cb))}</div></div>`;
    L.appendChild(box);
    try { navigator.vibrate && navigator.vibrate([30, 40, 60]); } catch (er) { /* */ }
    await sleep(1500);
    box.classList.add('out');
    await sleep(280);
    box.remove();
  }

  // ---- 1回の更新ぶんの演出 ----
  async function playEvents(g) {
    const evs = g.events || [];
    const jobs = [];
    const ce = evs.find((e) => e.t === 'combo');
    if (ce) {
      await cutIn(ce);
      const cb = CD.COMBO_MAP[ce.id];
      const src = elOf(ce.mine ? 'heroMe' : 'heroOpp');
      const enemyHero = ce.mine ? 'heroOpp' : 'heroMe', myHero = ce.mine ? 'heroMe' : 'heroOpp';
      const el = cb.el === 'rainbow' ? 'light' : cb.el;
      const dmgUnits = evs.filter((x) => x.t === 'unit' && x.mine !== ce.mine).map((x) => x.uid);
      const buffed = evs.filter((x) => x.t === 'buff').map((x) => x.uid);
      for (const f of cb.fx) {
        if ((f.t === 'destroy' || f.t === 'dmg') && ce.to) jobs.push(shoot(src, elOf(ce.to), el, { big: true }));
        else if (f.t === 'face') jobs.push(shoot(src, elOf(enemyHero), el, { big: true }));
        else if (f.t === 'aoe') dmgUnits.forEach((uid, i) => jobs.push(sleep(i * 70).then(() => shoot(src, elOf(uid), el, { arcSign: i % 2 ? 1 : -1 }))));
        else if (f.t === 'heal' || f.t === 'manaFull' || f.t === 'draw') sparkle(elOf(myHero), f.t === 'heal' ? '#4ade80' : '#8be9ff');
        else if (f.t === 'buff' || f.t === 'rushAll' || f.t === 'shieldAll') buffed.forEach((uid) => sparkle(elOf(uid), f.t === 'shieldAll' ? '#fff3b0' : '#fde047'));
      }
      if (jobs.length) await Promise.all(jobs);
      return;
    }
    for (const e of evs) {
      if (e.t === 'attack') {
        jobs.push(lunge(elOf(e.from), elOf(e.to)));
        break; // 攻撃は1回の更新に1つだけ
      }
      if (e.t === 'play') {
        const card = CD.CARD_MAP[e.id];
        if (!card) continue;
        // 撃つ場所：自分の手札のカード（なければリーダー）、相手なら相手の手札あたり
        const src = e.mine ? (elOf(e.uid) || elOf('heroMe')) : (document.querySelector('.b-oppHand') || elOf('heroOpp'));
        const enemyHero = e.mine ? 'heroOpp' : 'heroMe', myHero = e.mine ? 'heroMe' : 'heroOpp';
        const dmgUnits = evs.filter((x) => x.t === 'unit' && x.mine !== e.mine).map((x) => x.uid);
        for (const f of card.fx) {
          if ((f.t === 'dmg' || f.t === 'destroy') && e.to) jobs.push(shoot(src, elOf(e.to), card.el, { big: f.t === 'destroy' }));
          else if (f.t === 'face') jobs.push(sleep(jobs.length ? 120 : 0).then(() => shoot(src, elOf(enemyHero), card.el)));
          else if (f.t === 'aoe') dmgUnits.forEach((uid, i) => jobs.push(sleep(i * 70).then(() => shoot(src, elOf(uid), card.el, { arcSign: i % 2 ? 1 : -1 }))));
          else if (f.t === 'buff' && e.to) jobs.push(shoot(src, elOf(e.to), 'light').then(() => sparkle(elOf(e.to), '#fde047')));
          else if (f.t === 'heal') sparkle(elOf(myHero), '#4ade80');
          else if (f.t === 'selfDmg') impact(center(elOf(myHero) || document.body), ELFX.dark);
        }
        break;
      }
    }
    if (jobs.length) await Promise.all(jobs);
  }

  window.BattleFx = { playEvents, hasFx: (g) => (g.events || []).some((e) => e.t === 'attack' || e.t === 'combo' || (e.t === 'play' && CD.CARD_MAP[e.id] && CD.CARD_MAP[e.id].fx.some((f) => ['dmg', 'destroy', 'face', 'aoe', 'buff', 'heal', 'selfDmg'].includes(f.t)))) };
})();
