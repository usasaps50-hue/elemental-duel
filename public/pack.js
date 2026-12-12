// ================= パック開封の演出 =================
// 1) パックの上部を横にスワイプして開ける
// 2) カードの束を1枚ずつスワイプ（またはタップ）してめくる。レア以上は裏向きで光り、タップで表になる
// 3) 最後に引いたカードを一覧で表示
(function () {
  const PACK_LOOK = {
    normal: { name: 'スタンダードパック', emblem: '🃏', bg: 'linear-gradient(155deg,#5b8cff,#7c5cff 55%,#4b2fb8)' },
    premium: { name: 'プレミアムパック', emblem: '💎', bg: 'linear-gradient(155deg,#ffcf4a,#ff5cad 55%,#b02f86)' },
    tutorial: { name: 'チュートリアルパック', emblem: '🎓', bg: 'linear-gradient(155deg,#34d399,#14b8a6 55%,#0f6b73)' },
  };
  const RANK = { N: 0, R: 1, SR: 2, UR: 3 };
  const RLABEL = { R: 'RARE', SR: 'SUPER RARE', UR: 'ULTRA RARE' };

  let root = null;

  function openPackFx(cards, opts = {}) {
    const look = PACK_LOOK[opts.pack] || PACK_LOOK.normal;
    // 低レアから順に出す（いちばん良いカードが最後）
    const list = cards.map((c, i) => ({ ...c, i, r: CD.CARD_MAP[c.id].rarity, foil: !!CD.CARD_MAP[c.id].foil })).sort((a, b) => RANK[a.r] - RANK[b.r] || a.i - b.i);
    const best = list[list.length - 1].r;
    close();
    root = document.createElement('div');
    root.className = 'po';
    root.innerHTML = `<div class="po-bg r-${best}"></div>
      <button class="po-skip" onclick="PackFx.skip()">スキップ ⏭</button>
      <div class="po-stage">
        <div class="po-pack" style="--pk:${look.bg}">
          <div class="po-top"><div class="po-crimp"></div></div>
          <div class="po-body"><div class="po-crimp b"></div>
            <div class="po-shine"></div>
            <div class="po-logo">ELEMENTAL<br>DUEL</div>
            <div class="po-emblem">${look.emblem}</div>
            <div class="po-name">${look.name}</div>
            <div class="po-count">${cards.length}枚入り</div>
          </div>
          <div class="po-cut"><i></i></div>
        </div>
        <div class="po-hint">👉 パックの上を<b>横にスワイプ</b>して開けよう</div>
      </div>`;
    document.body.appendChild(root);
    root._st = { list, idx: 0, opts, opened: false };
    bindTear();
  }

  // ---- 1) パックを開ける ----
  function bindTear() {
    const pack = root.querySelector('.po-pack'), cut = root.querySelector('.po-cut i');
    let x0 = null, maxP = 0;
    const W = () => pack.getBoundingClientRect().width;
    const rel = (e) => e.clientX - pack.getBoundingClientRect().left;
    pack.addEventListener('pointerdown', (e) => { x0 = rel(e); maxP = 0; pack.setPointerCapture(e.pointerId); });
    pack.addEventListener('pointermove', (e) => {
      if (x0 === null) return;
      const p = Math.min(1, Math.abs(rel(e) - x0) / (W() * 0.75));
      maxP = Math.max(maxP, p);
      cut.style.width = maxP * 100 + '%';
      if (maxP >= 1) { x0 = null; tear(); }
    });
    const up = () => {
      if (x0 === null) return;
      x0 = null;
      if (maxP < 0.08) { // タップだけのとき
        const h = root.querySelector('.po-hint'); h.classList.remove('nudge'); void h.offsetWidth; h.classList.add('nudge');
      }
      if (maxP < 1) cut.style.width = '0%';
    };
    pack.addEventListener('pointerup', up);
    pack.addEventListener('pointercancel', up);
  }

  function tear() {
    const st = root._st;
    if (st.opened) return;
    st.opened = true;
    buzz(30);
    const pack = root.querySelector('.po-pack');
    pack.classList.add('torn');
    root.querySelector('.po-hint').remove();
    flash();
    setTimeout(() => { pack.classList.add('drop'); showStack(); }, 650);
  }

  // ---- 2) 1枚ずつめくる ----
  function showStack() {
    const st = root._st;
    const stage = root.querySelector('.po-stage');
    const stack = document.createElement('div');
    stack.className = 'po-stack';
    // 上に来るカードほど後ろに描く
    stack.innerHTML = st.list.map((c, n) => {
      const hidden = RANK[c.r] >= 1 || c.foil; // キラカードも裏向きで出す
      return `<div class="po-card ${hidden ? 'facedown' : ''} r-${c.r}" data-n="${n}" style="z-index:${100 - n};--n:${Math.min(n, 4)}">
        <div class="po-flip"><div class="po-face">${cardHTML(c.id, { isNew: c.isNew, style: '--w:var(--pw)' })}<div class="po-holo"></div></div>
        <div class="po-back"><div class="po-back-in">⚔️</div></div></div>
        ${hidden ? `<div class="po-aura"></div>` : ''}</div>`;
    }).join('');
    stage.appendChild(stack);
    const counter = document.createElement('div');
    counter.className = 'po-counter';
    stage.appendChild(counter);
    requestAnimationFrame(() => stack.classList.add('in'));
    setTimeout(() => activate(), 500);
  }

  function topCard() { return root && root.querySelector(`.po-card[data-n="${root._st.idx}"]`); }

  function activate() {
    const st = root._st, el = topCard();
    const counter = root.querySelector('.po-counter');
    if (!el) return summary();
    counter.innerHTML = `${st.idx + 1} / ${st.list.length}<span>${el.classList.contains('facedown') ? 'タップして表にしよう' : 'スワイプ（タップ）で次へ'}</span>`;
    el.classList.add('top');
    let x0 = null, y0 = 0, dx = 0, moved = false;
    el.onpointerdown = (e) => { x0 = e.clientX; y0 = e.clientY; dx = 0; moved = false; el.setPointerCapture(e.pointerId); el.style.transition = 'none'; };
    el.onpointermove = (e) => {
      const r = el.getBoundingClientRect();
      // 傾き＆ホロの光（指やマウスの位置に合わせる）
      const px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
      el.style.setProperty('--mx', px); el.style.setProperty('--my', py);
      if (x0 === null) return;
      dx = e.clientX - x0;
      if (Math.abs(dx) > 6 || Math.abs(e.clientY - y0) > 6) moved = true;
      if (!el.classList.contains('facedown')) el.style.transform = `translateX(${dx}px) rotate(${dx / 14}deg)`;
    };
    const up = () => {
      if (x0 === null) return;
      x0 = null;
      el.style.transition = '';
      if (el.classList.contains('facedown')) { if (!moved || Math.abs(dx) < 40) reveal(el); return; }
      if (Math.abs(dx) > 70 || !moved) next(el, dx >= 0 ? 1 : -1);
      else el.style.transform = '';
    };
    el.onpointerup = up;
    el.onpointercancel = up;
  }

  function reveal(el) {
    const c = root._st.list[root._st.idx];
    el.classList.remove('facedown');
    el.classList.add('flipping');
    buzz(c.r === 'UR' ? [40, 60, 80] : 40);
    setTimeout(() => {
      flash(c.r);
      burst(el, c.r);
      const tag = document.createElement('div');
      tag.className = 'po-rtag r-' + c.r;
      tag.textContent = c.foil ? (RLABEL[c.r] ? RLABEL[c.r] + ' ✨キラ!' : '✨ キラカード!') : RLABEL[c.r] + '!';
      if (c.foil) tag.classList.add('foil');
      el.appendChild(tag);
      el.classList.add('shown');
      activate();
    }, 380);
  }

  function next(el, dir) {
    el.onpointerdown = el.onpointermove = el.onpointerup = null;
    el.classList.remove('top');
    el.style.transform = `translateX(${dir * 130}vw) rotate(${dir * 30}deg)`;
    el.style.opacity = '0';
    root._st.idx++;
    setTimeout(() => el.remove(), 450);
    activate();
  }

  // ---- 3) まとめ ----
  function summary() {
    const st = root._st;
    if (st.done) return;
    st.done = true;
    root.querySelector('.po-skip')?.remove();
    const stage = root.querySelector('.po-stage');
    const o = st.opts;
    stage.innerHTML = `<div class="po-sum"><h2>GET!</h2>
      <div class="po-grid">${st.list.map((c, n) => `<div class="po-sumcard r-${c.r}" style="animation-delay:${n * 0.08}s">${cardHTML(c.id, { isNew: c.isNew, cls: 'clickable', attrs: `onclick="A.cardDetail('${c.id}')"` })}</div>`).join('')}</div>
      <div class="row" style="margin-top:18px;justify-content:center;flex-wrap:wrap">
        ${(o.buttons || [{ label: '閉じる', cls: 'primary' }]).map((b, i) => `<button class="btn ${b.cls || ''}" ${b.disabled ? 'disabled' : ''} onclick="PackFx.btn(${i})">${b.label}</button>`).join('')}
      </div></div>`;
  }

  function skip() {
    if (!root) return;
    const st = root._st;
    if (!st.opened) { st.opened = true; root.querySelector('.po-pack')?.remove(); root.querySelector('.po-hint')?.remove(); }
    summary();
  }
  function btn(i) {
    if (!root) return;
    const o = root._st.opts, b = (o.buttons || [])[i];
    close();
    if (b && b.fn) b.fn();
    if (o.onClose) o.onClose();
  }
  function close() { if (root) { root.remove(); root = null; } }

  // ---- 演出の小物 ----
  function flash(r) {
    const f = document.createElement('div');
    f.className = 'po-flash ' + (r ? 'r-' + r : '');
    root.appendChild(f);
    setTimeout(() => f.remove(), 700);
  }
  function burst(el, r) {
    const colors = { R: ['#8fd3ff', '#ffffff'], SR: ['#ffd86b', '#fff4c2', '#ffffff'], UR: ['#ff6bd6', '#ffd86b', '#6bffde', '#8b6bff'] }[r] || ['#fff'];
    const n = r === 'UR' ? 40 : r === 'SR' ? 28 : 18;
    const rect = el.getBoundingClientRect();
    for (let i = 0; i < n; i++) {
      const p = document.createElement('i');
      p.className = 'po-spark';
      const a = Math.random() * Math.PI * 2, d = 120 + Math.random() * 160;
      p.style.left = rect.left + rect.width / 2 + 'px';
      p.style.top = rect.top + rect.height / 2 + 'px';
      p.style.background = colors[i % colors.length];
      p.style.setProperty('--tx', Math.cos(a) * d + 'px');
      p.style.setProperty('--ty', Math.sin(a) * d + 'px');
      p.style.animationDelay = Math.random() * 0.1 + 's';
      root.appendChild(p);
      setTimeout(() => p.remove(), 1100);
    }
  }
  function buzz(p) { try { navigator.vibrate && navigator.vibrate(p); } catch (e) { /* */ } }

  window.PackFx = { open: openPackFx, skip, btn, close: () => { close(); } };
})();
