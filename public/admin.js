// ================= 管理パネル（管理者だけ） =================
// 限定カード・アドミンカードを作って、プレイヤーに渡す
(function () {
  const blank = () => ({ id: null, emoji: '🐉', name: '', el: 'fire', rarity: 'LT', cost: 3, atk: 3, hp: 3, kw: [] });
  const F = () => (S.adm = S.adm || blank());
  const L = () => CD.CUSTOM_LIMITS;

  function previewCard() {
    const f = F();
    const c = CD.normalizeCustom({ ...f, id: 'xpreview', name: f.name || 'カード名' });
    if (typeof c === 'string') return `<div class="empty small">${esc(c)}</div>`;
    CD.CARD_MAP.xpreview = c;
    return cardHTML('xpreview', { cls: 'lg' });
  }
  function refreshPreview() {
    const el = $('#adm-prev');
    if (el) el.innerHTML = previewCard();
  }

  function numInput(key, label, icon, [min, max]) {
    const f = F();
    return `<label class="adm-num"><span>${icon} ${label}</span>
      <div class="adm-step"><button type="button" onclick="Admin.step('${key}',-1)">−</button>
      <input id="adm-${key}" type="number" inputmode="numeric" min="${min}" max="${max}" value="${f[key]}" oninput="Admin.set('${key}',this.value)">
      <button type="button" onclick="Admin.step('${key}',1)">＋</button></div></label>`;
  }

  function page() {
    if (!S.me.admin) return '<div class="page"><div class="empty">管理者だけが使えます</div></div>';
    const f = F();
    const customs = CD.CARDS.filter((c) => c.custom);
    const kinds = [['LT', '⭐ 限定', '黄色く光る'], ['AD', '🌈 アドミン', '虹色に光る']];
    return `<div class="page">
      <h1 class="page-title">🛠 管理パネル</h1>
      <div class="grid2">
        <div class="panel col adm-form">
          <b>${f.id ? '✏️ カードを編集' : '✨ カードを作る'}</b>
          <div class="adm-kinds">${kinds.map(([k, n, d]) => `<button class="adm-kind k-${k} ${f.rarity === k ? 'on' : ''}" onclick="Admin.set('rarity','${k}',true)"><b>${n}</b><span>${d}</span></button>`).join('')}</div>
          <div class="row" style="align-items:flex-end">
            <label class="col" style="gap:4px;width:84px"><span class="small muted">絵文字</span><input id="adm-emoji" class="adm-emoji" maxlength="8" value="${esc(f.emoji)}" oninput="Admin.set('emoji',this.value)"></label>
            <label class="col grow" style="gap:4px"><span class="small muted">名前（${L().name}文字まで）</span><input id="adm-name" maxlength="${L().name}" placeholder="例：黄金竜" value="${esc(f.name)}" oninput="Admin.set('name',this.value)"></label>
          </div>
          <div class="col" style="gap:4px"><span class="small muted">属性</span>
            <div class="row wrap" style="gap:6px">${Object.entries(CD.ELEMENTS).map(([k, e]) => `<button class="chip ${f.el === k ? 'on' : ''}" onclick="Admin.set('el','${k}',true)">${e.icon} ${e.name}</button>`).join('')}</div></div>
          <div class="adm-nums">
            ${numInput('cost', 'マナ', '💎', L().cost)}
            ${numInput('atk', '攻撃力', '⚔️', L().atk)}
            ${numInput('hp', '体力', '❤️', L().hp)}
          </div>
          <div class="col" style="gap:4px"><span class="small muted">能力（なくてもOK）</span>
            <div class="row wrap" style="gap:6px">${Object.entries(CD.KEYWORDS).map(([k, w]) => `<button class="chip ${f.kw.includes(k) ? 'on' : ''}" title="${esc(w.desc)}" onclick="Admin.kw('${k}')">${w.name}</button>`).join('')}</div></div>
          <div class="row">
            ${f.id ? '<button class="btn ghost" onclick="Admin.reset()">やめる</button>' : ''}
            <button class="btn ${f.rarity === 'AD' ? 'rainbow' : 'gold'} grow" onclick="Admin.save()">${f.id ? '変更を保存' : 'このカードを作る'}</button>
          </div>
        </div>
        <div class="panel col" style="align-items:center">
          <b style="align-self:flex-start">プレビュー</b>
          <div id="adm-prev" class="adm-prev">${previewCard()}</div>
        </div>
      </div>
      <h2 class="adm-h">作ったカード（${customs.length}）</h2>
      ${customs.length ? `<div class="cardgrid">${customs.map((c) => `<div class="col" style="gap:6px;align-items:center;width:100%">
          ${cardHTML(c.id, { count: S.me.cards[c.id] || 0 })}
          <div class="row" style="gap:4px;width:100%;max-width:130px"><button class="btn sm primary grow" onclick="Admin.giveModal('${c.id}')">🎁 渡す</button><button class="btn sm ghost" onclick="Admin.edit('${c.id}')">✏️</button></div>
        </div>`).join('')}</div>` : '<div class="empty">まだありません。上で作ってみよう</div>'}
    </div>`;
  }

  function set(key, val, rerender) {
    const f = F();
    f[key] = ['cost', 'atk', 'hp'].includes(key) ? (val === '' ? '' : Number(val)) : val;
    if (rerender) renderPage(); else refreshPreview();
  }
  function step(key, d) {
    const f = F(), [min, max] = L()[key];
    f[key] = Math.max(min, Math.min(max, (Number(f[key]) || 0) + d));
    const el = $('#adm-' + key); if (el) el.value = f[key];
    refreshPreview();
  }
  function kw(k) { const f = F(); f.kw = f.kw.includes(k) ? f.kw.filter((x) => x !== k) : [...f.kw, k]; renderPage(); }
  function reset() { S.adm = blank(); renderPage(); }
  function edit(id) {
    const c = CD.CARD_MAP[id];
    S.adm = { id, emoji: c.emoji, name: c.name, el: c.el, rarity: c.rarity, cost: c.cost, atk: c.atk, hp: c.hp, kw: c.kw.slice() };
    renderPage(); window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  const save = () => run(async () => {
    const f = F();
    const r = await api('/api/admin/card', f);
    CD.registerCustom(r.cards);
    toast(f.id ? `「${r.card.name}」を更新しました` : `「${r.card.name}」を作りました！`, 'ok');
    S.adm = blank(); renderPage();
  });

  function giveModal(id) {
    const c = CD.CARD_MAP[id];
    modal(`<div class="col" style="align-items:center">${cardHTML(id)}
      <b>「${esc(c.name)}」を渡す</b>
      <label class="col" style="gap:4px;width:100%"><span class="small muted">渡す相手の名前</span><input id="gv-name" value="${esc(S.me.name)}" placeholder="プレイヤー名"></label>
      <label class="col" style="gap:4px;width:100%"><span class="small muted">枚数</span><input id="gv-n" type="number" inputmode="numeric" min="1" max="99" value="1"></label>
      <div class="row" style="width:100%"><button class="btn ghost grow" onclick="A.closeModal()">やめる</button><button class="btn primary grow" onclick="Admin.give('${id}')">🎁 渡す</button></div></div>`);
    setTimeout(() => { const el = $('#gv-name'); if (el) el.select(); }, 50);
  }
  const give = (id) => run(async () => {
    const r = await api('/api/admin/give', { cardId: id, name: $('#gv-name').value.trim(), count: Number($('#gv-n').value) });
    closeModal(); setMe(r.me); renderPage();
    toast(`${r.to} に「${CD.CARD_MAP[id].name}」を渡しました`, 'ok');
  });

  window.Admin = { page, set, step, kw, reset, edit, save, giveModal, give };
})();
