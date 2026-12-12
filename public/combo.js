// ================= コンボ（役）の画面 =================
// 対戦画面の右側にコンボボタン。押すと役の一覧が開き、選んだ役を揃えるのをアシストする。
(function () {
  const EL_COLOR = (el) => (el === 'rainbow' ? 'linear-gradient(135deg,#ff6bd6,#ffd86b,#6bffde,#8b6bff)' : `linear-gradient(135deg,${CD.ELEMENTS[el].color},${CD.ELEMENTS[el].dark})`);
  const EL_NAME = (el) => CD.ELEMENTS[el].name;

  function progressAll() {
    const g = S.game;
    return CD.COMBOS.map((cb) => ({ cb, p: CD.comboProgress(g.me.hand, cb) }));
  }
  function readyList() {
    const g = S.game;
    if (!g) return [];
    return progressAll().filter((x) => x.p.ready);
  }
  function canUseNow(cb) {
    const g = S.game;
    if (!g.myTurn) return '相手のターンです';
    if (g.me.comboUsed) return 'コンボは1ターンに1回までです';
    if (cb.target === 'allyUnit' && !g.me.field.length) return '味方ユニットがいません';
    if (cb.target === 'enemyUnit' && !g.opp.field.length) return '敵ユニットがいません';
    return '';
  }

  // 枠（必要なカード）を1つ描く
  function slotHTML(cb, s) {
    if (cb.cards) {
      const c = CD.CARD_MAP[s.key];
      return `<div class="cb-slot ${s.uid ? 'on' : ''}" style="--slot:${CD.ELEMENTS[c.el].color}" title="${esc(c.name)}"><span class="e">${c.emoji}</span><span class="n">${esc(c.name)}</span>${s.uid ? '<i>✓</i>' : ''}</div>`;
    }
    const e = CD.ELEMENTS[s.key];
    return `<div class="cb-slot ${s.uid ? 'on' : ''}" style="--slot:${e.color}"><span class="e">${e.icon || '◆'}</span><span class="n">${EL_NAME(s.key)}のカード</span>${s.uid ? '<i>✓</i>' : ''}</div>`;
  }

  // 右側のボタン＋アシスト表示＋一覧（renderBattle から呼ばれる）
  function battleHTML() {
    const g = S.game;
    if (!g || S.result) return '';
    const all = progressAll();
    const ready = all.filter((x) => x.p.ready);
    const usable = ready.filter((x) => !canUseNow(x.cb));
    let html = `<button class="cb-btn ${usable.length ? 'hot' : ready.length ? 'warm' : ''}" onclick="event.stopPropagation();Combo.toggle()">
      <span class="cb-btn-ic">⚡</span><span class="cb-btn-tx">COMBO</span>${ready.length ? `<span class="cb-btn-n">${ready.length}</span>` : ''}</button>`;
    // アシスト中の役
    if (S.comboAssist && !S.comboOpen) {
      const cb = CD.COMBO_MAP[S.comboAssist], p = CD.comboProgress(g.me.hand, cb);
      const miss = p.slots.filter((s) => !s.uid).map((s) => (cb.cards ? CD.CARD_MAP[s.key].name : EL_NAME(s.key) + 'のカード'));
      html += `<div class="cb-assist ${p.ready ? 'ready' : ''}" onclick="event.stopPropagation();Combo.toggle()">
        <div class="cb-assist-top"><span class="cb-ic sm" style="--bg:${EL_COLOR(cb.el)}">${cb.icon}</span><b>${esc(cb.name)}</b><span class="cb-frac">${p.have}/${p.size}</span>
          <button class="cb-x" onclick="event.stopPropagation();Combo.assist(null)">×</button></div>
        <div class="cb-bar"><div style="width:${(p.have / p.size) * 100}%"></div></div>
        <div class="cb-assist-msg">${p.ready ? '⚡ 揃った！タップして発動' : 'あと：' + miss.map(esc).join('・')}</div></div>`;
    }
    if (S.comboOpen) html += drawerHTML(all);
    return html;
  }

  function drawerHTML(all) {
    const g = S.game;
    const list = all.slice().sort((a, b) => (b.p.ready - a.p.ready) || (b.p.have / b.p.size - a.p.have / a.p.size) || (a.p.size - b.p.size));
    const rows = list.map(({ cb, p }) => {
      const why = p.ready ? canUseNow(cb) : '';
      const pinned = S.comboAssist === cb.id;
      return `<div class="cb-row ${p.ready ? 'ready' : ''} ${pinned ? 'pinned' : ''}" style="--bg:${EL_COLOR(cb.el)}" onclick="Combo.assist('${cb.id}')">
        <div class="cb-row-head">
          <span class="cb-ic" style="--bg:${EL_COLOR(cb.el)}">${cb.icon}</span>
          <div class="grow"><div class="cb-name">${esc(cb.name)}<span class="cb-size">${'◆'.repeat(p.size)}</span></div><div class="cb-fx">${esc(CD.comboText(cb))}</div></div>
          ${p.ready
            ? `<button class="cb-go" ${why ? 'disabled' : ''} onclick="event.stopPropagation();Combo.fire('${cb.id}')">${why ? '準備OK' : '発動'}</button>`
            : `<span class="cb-frac big">${p.have}<small>/${p.size}</small></span>`}
        </div>
        <div class="cb-slots">${p.slots.map((s) => slotHTML(cb, s)).join('')}</div>
        ${p.ready && why ? `<div class="cb-why">${why}</div>` : ''}
        ${pinned && !p.ready ? '<div class="cb-pin">📌 アシスト中：手札の役のカードが光ります</div>' : ''}
      </div>`;
    }).join('');
    return `<div class="cb-scrim" onclick="event.stopPropagation();Combo.toggle(false)"></div>
      <aside class="cb-drawer" onclick="event.stopPropagation()">
        <div class="cb-head"><div><div class="cb-title">⚡ COMBO</div><div class="cb-sub">手札で役を揃えて、一発逆転！ ${g.me.comboUsed ? '<b>（このターンは使用済み）</b>' : '<b>1ターンに1回・マナ不要</b>'}</div></div>
          <button class="cb-close" onclick="Combo.toggle(false)">×</button></div>
        <div class="cb-list">${rows}</div>
        <div class="cb-foot">役をタップすると、揃えるのをアシストします</div>
      </aside>`;
  }

  // 手札で光らせるカード
  function assistUids() {
    const g = S.game;
    if (!g || !S.comboAssist) return new Set();
    const p = CD.comboProgress(g.me.hand, CD.COMBO_MAP[S.comboAssist]);
    return new Set(p.slots.filter((s) => s.uid).map((s) => s.uid));
  }

  function toggle(v) {
    if (!Tut.gate('combo')) return;
    S.comboOpen = v === undefined ? !S.comboOpen : v;
    S.sel = null; S.preview = null;
    renderBattle();
  }
  function assist(id) {
    S.comboAssist = S.comboAssist === id ? null : id;
    renderBattle();
  }
  function fire(id) {
    const cb = CD.COMBO_MAP[id], why = canUseNow(cb);
    if (why) return toast(why, 'err');
    S.comboOpen = false;
    if (cb.target) { S.sel = { kind: 'combo', id }; S.preview = null; renderBattle(); return; }
    A.act({ type: 'combo', id });
  }

  // デッキ編集用：役のカードをデッキに入れる
  function deckPanelHTML() {
    const own = S.me.cards, deck = S.deck || [];
    const cnt = {}; deck.forEach((id) => (cnt[id] = (cnt[id] || 0) + 1));
    const items = CD.COMBOS.map((cb) => {
      let ownAll = true, inDeck = 0;
      const chips = (cb.cards || cb.elements).map((k) => {
        if (cb.cards) {
          const c = CD.CARD_MAP[k], have = (own[k] || 0) + (own[k + 'k'] || 0) > 0, ind = (cnt[k] || 0) + (cnt[k + 'k'] || 0) > 0;
          if (!have) ownAll = false; if (ind) inDeck++;
          return `<span class="cbd-chip ${ind ? 'in' : have ? 'own' : 'no'}" title="${esc(c.name)}${have ? '' : '（未所持）'}">${c.emoji}</span>`;
        }
        const ind = deck.some((id) => CD.CARD_MAP[id].el === k); if (ind) inDeck++;
        return `<span class="cbd-chip ${ind ? 'in' : 'own'}">${CD.ELEMENTS[k].icon || '◆'}</span>`;
      }).join('');
      const size = CD.comboSize(cb), done = inDeck === size;
      return `<div class="cbd-item" style="--bg:${EL_COLOR(cb.el)}">
        <div class="row" style="gap:8px"><span class="cb-ic sm" style="--bg:${EL_COLOR(cb.el)}">${cb.icon}</span><b class="grow small">${esc(cb.name)}</b></div>
        <div class="cbd-chips">${chips}</div><div class="cbd-fx">${esc(CD.comboText(cb))}</div>
        <button class="btn sm ${done ? 'ghost' : 'primary'}" ${done || !ownAll ? 'disabled' : ''} onclick="Combo.toDeck('${cb.id}')">${done ? '✓ デッキに入っている' : ownAll ? 'デッキに入れる' : 'カードが足りない'}</button></div>`;
    }).join('');
    return `<div class="cbd"><div class="cbd-h"><b>⚡ コンボ</b><span>役のカードをデッキに入れておくと、対戦で揃えやすくなるよ</span></div><div class="cbd-scroll">${items}</div></div>`;
  }
  function toDeck(id) {
    const cb = CD.COMBO_MAP[id];
    if (!cb.cards) return;
    const deck = S.deck;
    const keep = new Set(cb.cards.flatMap((x) => [x, x + 'k']));
    for (const base of cb.cards) {
      if (deck.some((x) => CD.baseId(x) === base)) continue;
      const cid = (S.me.cards[base + 'k'] || 0) > 0 ? base + 'k' : base; // キラ版を持っていればそっちを入れる
      if (deck.length >= CD.RULES.DECK_SIZE) {
        // 役に関係ないカードのうち、レアリティが低くコストの高いものから外す
        const out = deck.map((x, i) => ({ x, i })).filter((o) => !keep.has(o.x))
          .sort((a, b) => CD.RARITY[CD.CARD_MAP[a.x].rarity].order - CD.RARITY[CD.CARD_MAP[b.x].rarity].order || CD.CARD_MAP[b.x].cost - CD.CARD_MAP[a.x].cost)[0];
        if (!out) return toast('入れ替えられるカードがありません', 'err');
        deck.splice(out.i, 1);
      }
      deck.push(cid);
    }
    renderPage();
    toast(`「${cb.name}」のカードをデッキに入れました。保存を押してね`, 'ok');
  }
  // カード詳細に「このカードを使うコンボ」
  function combosOf(cardId) {
    return CD.COMBOS.filter((cb) => cb.cards && cb.cards.includes(CD.baseId(cardId)));
  }

  window.Combo = { battleHTML, assistUids, toggle, assist, fire, deckPanelHTML, toDeck, combosOf, readyList };
})();
