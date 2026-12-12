'use strict';
const CD = window.CardData;
const $ = (s) => document.querySelector(s);
const app = $('#app');
const S = {
  me: null, page: 'home', sub: { cards: 'collection', market: 'buy', friends: 'list' },
  filter: { el: '', rarity: '', owned: false }, mk: { q: '', el: '', rarity: '', sort: 'new' },
  deck: null, game: null, sel: null, preview: null, result: null, lastSeq: -1, deadline: 0,
  profileName: null, profile: null, friends: null, trades: null, market: null, prices: {}, tc: null,
  inviteId: null, searchTimer: null, modalClose: null, lastGameAt: 0, lastSync: 0,
};

// ================= 共通 =================
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const js = (v) => esc(JSON.stringify(v));
const fmt = (n) => Number(n).toLocaleString();
const ago = (t) => { const s = (Date.now() - t) / 1000; if (s < 60) return 'たった今'; if (s < 3600) return Math.floor(s / 60) + '分前'; if (s < 86400) return Math.floor(s / 3600) + '時間前'; return Math.floor(s / 86400) + '日前'; };

// ---- サーバー（Supabase Edge Function）との通信 ----
const CFG = window.ED_CONFIG;
const TOKEN_KEY = 'ed_session';
const getToken = () => localStorage.getItem(TOKEN_KEY) || '';
async function api(path, body) {
  const headers = { 'x-session': getToken() };
  const opt = { headers };
  if (body !== undefined) { opt.method = 'POST'; headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  let r;
  try { r = await fetch(CFG.api + path.replace(/^\/api/, ''), opt); }
  catch (e) { throw new Error('サーバーに接続できません。通信環境を確認してください'); }
  let d = {};
  try { d = await r.json(); } catch (e) {}
  if (!r.ok) {
    if (r.status === 401 && S.me) { signOut(); }
    throw new Error(d.error || '通信エラーが発生しました');
  }
  if (d && d.token) localStorage.setItem(TOKEN_KEY, d.token);
  return d;
}
function signOut() {
  localStorage.removeItem(TOKEN_KEY);
  stopRealtime();
  S.me = null; S.game = null; S.result = null;
  renderAuth();
}
async function run(fn) { try { return await fn(); } catch (e) { toast(e.message, 'err'); } }
function regCards(m) { if (m && m.customCards) CD.registerCustom(m.customCards); return m; }
function setMe(m) { if (m && m.name) { S.me = regCards(m); renderChrome(); } }
// 知らないカード（あとから作られた限定カードなど）が出てきたら取り寄せる
async function ensureCards(ids) {
  if (ids.every((id) => !id || CD.CARD_MAP[id])) return;
  try { CD.registerCustom((await api('/api/cards/custom')).cards); } catch (e) { /* */ }
}

function toast(text, kind = '', go) {
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.textContent = text;
  el.onclick = () => { el.remove(); if (go) A.go(go === 'trades' ? 'friends' : go, go === 'trades' ? 'trades' : undefined); };
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

function modal(html, opts = {}) {
  S.modalClose = opts.onClose || null;
  $('#modal-root').innerHTML = `<div class="modal-bg" onclick="if(event.target===this && !${!!opts.locked})A.closeModal()"><div class="modal">${html}</div></div>`;
}
function closeModal() {
  $('#modal-root').innerHTML = '';
  const f = S.modalClose; S.modalClose = null;
  if (f) f();
}

const LEGEND = `<div class="legend"><span><i style="background:linear-gradient(#4fb2ff,#1d4ed8)">💎</i>マナ（出すのに必要）</span><span><i style="background:linear-gradient(#ffa53a,#d9480f)">⚔️</i>攻撃力</span><span><i style="background:linear-gradient(#ff5c7a,#b4123a)">❤️</i>体力</span></div>`;
function cardHTML(id, o = {}) {
  const c = CD.CARD_MAP[id];
  if (!c) return '';
  const e = CD.ELEMENTS[c.el];
  const atk = o.atk ?? c.atk, hp = o.hp ?? c.hp;
  // 元の数値より上がった→緑、ダメージを受けている→赤
  const atkCls = atk > c.atk ? 'up' : atk < c.atk ? 'down' : '';
  const hpCls = o.maxHp != null && hp < o.maxHp ? 'down' : hp > c.hp ? 'up' : '';
  return `<div class="card r-${c.rarity} ${c.foil ? 'foil' : ''} ${o.cls || ''}" style="--ec:${e.color};--ed:${e.dark};${o.style || ''}" ${o.attrs || ''}>
    <div class="cost" title="必要なマナ"><i>💎</i><b>${c.cost}</b></div><div class="rar">${c.foil ? '✦' : ''}${c.rarity}</div>${c.foil ? '<div class="holo"></div>' : ''}
    <div class="art">${c.emoji}<span class="elm">${e.icon}</span></div><div class="nm">${esc(c.name)}</div><div class="tx">${esc(CD.describe(c))}</div>
    ${c.type === 'unit' ? `<div class="stats"><div class="atk ${atkCls}" title="攻撃力"><i>⚔️</i><b>${atk}</b></div><div class="hp ${hpCls}" title="体力"><i>❤️</i><b>${hp}</b></div></div>` : '<div class="spell">スペル</div>'}
    ${o.count != null ? `<div class="cnt">×${o.count}</div>` : ''}${o.isNew ? '<div class="new">NEW</div>' : ''}
  </div>`;
}

function filterBar(f, key) {
  const els = [['', 'すべて'], ...Object.entries(CD.ELEMENTS).map(([k, v]) => [k, v.icon + v.name])];
  const rars = [['', '全レア'], ...Object.keys(CD.RARITY).map((k) => [k, k])];
  return `<div class="filters">${els.map(([k, l]) => `<button class="chip ${f.el === k ? 'on' : ''}" onclick="A.setF('${key}','el','${k}')">${l}</button>`).join('')}</div>
  <div class="filters">${rars.map(([k, l]) => `<button class="chip ${f.rarity === k ? 'on' : ''}" onclick="A.setF('${key}','rarity','${k}')">${l}</button>`).join('')}
  ${key === 'filter' ? `<button class="chip ${f.owned ? 'on' : ''}" onclick="A.setF('filter','owned',${!f.owned})">所持のみ</button>` : ''}</div>`;
}
const matchF = (c, f) => (!f.el || c.el === f.el) && (!f.rarity || c.rarity === f.rarity);

function historyHTML(list) {
  if (!list || !list.length) return '<div class="empty"><span class="ic">⚔️</span>まだ対戦していません</div>';
  const R = { win: ['勝利', 'var(--ok)'], lose: ['敗北', 'var(--ng)'], draw: ['引分', 'var(--sub)'] };
  const M = { rank: 'ランク', friend: 'フレンド', cpu: 'CPU' };
  return `<div class="list">${list.map((h) => `<div class="item"><b style="color:${R[h.result][1]};width:40px">${R[h.result][0]}</b>
    <span class="avatar">${h.oppAvatar || '❔'}</span><div class="grow"><b>${esc(h.opp)}</b><div class="small muted">${M[h.mode]}対戦・${ago(h.at)}</div></div></div>`).join('')}</div>`;
}

// ================= ログイン =================
function renderAuth(mode = 'login') {
  const fan = ['f8', 'w8', 'n8', 'l8', 'd8'].map((id, i) => cardHTML(id, { style: `transform:rotate(${(i - 2) * 8}deg) translateY(${Math.abs(i - 2) * 8}px)` })).join('');
  app.innerHTML = `<div class="auth"><div class="box">
    <div class="hero"><div class="fan">${fan}</div><h1>エレメンタル・デュエル</h1><p class="muted">5つの属性で戦うオンラインカードバトル</p></div>
    <div class="panel col">
      <div class="seg"><button class="${mode === 'login' ? 'on' : ''}" onclick="renderAuth('login')">ログイン</button><button class="${mode === 'register' ? 'on' : ''}" onclick="renderAuth('register')">新規登録</button></div>
      <input id="au-name" placeholder="プレイヤー名（2〜12文字）" autocomplete="username" maxlength="12">
      <input id="au-pass" type="password" placeholder="パスワード（6文字以上）" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}">
      <button class="btn primary block" id="au-go">${mode === 'login' ? 'ログイン' : 'はじめる'}</button>
      ${mode === 'register' ? '<p class="small muted center" style="margin:0">登録するとスターターデッキと🪙500コインがもらえます</p>' : ''}
    </div></div></div>`;
  const submit = () => run(async () => {
    const me = await api('/api/' + mode, { name: $('#au-name').value.trim(), pass: $('#au-pass').value });
    S.me = regCards(me); startApp();
    if (mode === 'register') toast('ようこそ！まずはCPU対戦で遊んでみよう', 'ok');
  });
  $('#au-go').onclick = submit;
  $('#au-pass').onkeydown = (e) => { if (e.key === 'Enter') submit(); };
}

// ================= 画面の骨組み =================
const NAV = [['home', '🏠', 'ホーム'], ['cards', '🃏', 'カード'], ['shop', '🎁', 'ショップ'], ['market', '🏪', 'マーケット'], ['friends', '👥', 'フレンド']];

function startApp() {
  connectRealtime();
  app.innerHTML = `<div class="shell"><nav class="side" id="side"></nav><div class="main"><header class="topbar" id="topbar"></header><div id="page"></div></div></div><nav class="bottomnav" id="bnav"></nav><div id="battle-root"></div>`;
  renderChrome();
  A.go(S.page);
}

function renderChrome() {
  if (!$('#side') || !S.me) return;
  const c = S.me.counts;
  const badge = (id) => { const n = id === 'friends' ? c.friendReq + c.trades : 0; return n ? `<span class="badge">${n}</span>` : ''; };
  const nav = (S.me.admin ? [...NAV, ['admin', '🛠', '管理']] : NAV).map(([id, ic, label]) => `<button class="navbtn ${S.page === id ? 'on' : ''}" onclick="A.go('${id}')"><span class="ic">${ic}</span>${label}${badge(id)}</button>`).join('');
  $('#side').innerHTML = `<div class="logo">⚔️ エレメンタル・デュエル</div>${nav}
    <div class="grow"></div><button class="navbtn ${S.page === 'profile' && S.profileName === S.me.name ? 'on' : ''}" onclick="A.profile()"><span class="ic">${S.me.avatar}</span>プロフィール</button>`;
  $('#bnav').innerHTML = nav;
  $('#topbar').innerHTML = `<div class="logo">⚔️ E・デュエル</div><div class="grow"></div>
    <span class="chip coin" style="font-weight:800">${fmt(S.me.coins)}</span>
    <button class="me" onclick="A.profile()"><span class="avatar">${S.me.avatar}</span><b class="small">Lv.${S.me.level}</b></button>`;
}

function renderPage() {
  const el = $('#page');
  if (!el) return;
  const P = { home: pageHome, cards: pageCards, shop: pageShop, market: pageMarket, friends: pageFriends, profile: pageProfile, admin: () => Admin.page() };
  el.innerHTML = (P[S.page] || pageHome)();
  if (S.page === 'market') loadMarket();
  setTimeout(Tut.flow, 0);
}

// ================= ホーム =================
function pageHome() {
  const m = S.me, total = m.wins + m.losses;
  const notices = [];
  if (m.counts.friendReq) notices.push(`<button class="item clickable" style="width:100%" onclick="A.go('friends','requests')">📨<span class="grow" style="text-align:left">フレンド申請が <b>${m.counts.friendReq}</b> 件あります</span>›</button>`);
  if (m.counts.trades) notices.push(`<button class="item clickable" style="width:100%" onclick="A.go('friends','trades')">🔄<span class="grow" style="text-align:left">トレードの提案が <b>${m.counts.trades}</b> 件届いています</span>›</button>`);
  return `<div class="page col" style="gap:14px">
    ${m.gameId ? `<div class="panel row"><span class="grow">⚔️ 対戦中のゲームがあります</span><button class="btn primary sm" onclick="A.resume()">戻る</button></div>` : ''}
    <div class="panel hero-card clickable" onclick="A.profile()">
      <div class="avatar lg">${m.avatar}</div>
      <div class="grow col" style="gap:6px">
        <h2>${esc(m.name)}</h2>
        <div><span class="title-tag">🏅 ${esc(m.titleName)}</span></div>
        <div class="row small"><b>Lv.${m.level}</b><div class="xpbar grow"><div style="width:${(m.xp / m.xpNeed) * 100}%"></div></div><span class="muted">${m.xp}/${m.xpNeed}</span></div>
      </div>
    </div>
    ${m.dailyAvailable ? `<button class="btn gold block" onclick="A.daily()">🎁 デイリーボーナス 🪙100 を受け取る</button>` : ''}
    ${notices.join('')}
    <div class="battle-btns">
      <button class="big-btn rank" onclick="A.rank()"><b>⚔️ ランク対戦</b><span>世界中のプレイヤーとオンライン対戦・レート変動あり</span><span class="ic">🏆</span></button>
      <button class="big-btn cpu" onclick="A.cpu()"><b>🤖 CPU対戦</b><span>練習にぴったり</span><span class="ic">🎯</span></button>
      <button class="big-btn friend" onclick="A.go('friends')"><b>👥 フレンド対戦</b><span>フレンドを招待して対戦</span><span class="ic">🤝</span></button>
    </div>
    <div class="stat-row">
      <div class="stat"><b>${m.rating}</b><span>レート</span></div>
      <div class="stat"><b>${m.wins}</b><span>勝利</span></div>
      <div class="stat"><b>${m.losses}</b><span>敗北</span></div>
      <div class="stat"><b>${total ? Math.round((m.wins / total) * 100) : 0}%</b><span>勝率</span></div>
    </div>
    <div class="grid2">
      <div class="panel"><h3 style="margin-bottom:10px">最近の対戦</h3>${historyHTML(m.history.slice(0, 5))}</div>
      <div class="panel"><h3 style="margin-bottom:10px">📖 遊び方</h3>
        <div class="small col" style="gap:8px;line-height:1.6">
          <div>🎯 相手リーダーのHP（${CD.RULES.MAX_HP}）を0にしたら勝ち！</div>
          <div>💎 マナは毎ターン1ずつ増える（最大${CD.RULES.MAX_MANA}）。カード左上の数字がコスト。</div>
          <div>👆 手札をタップ → もう一度タップ（または「使う」）でプレイ。</div>
          <div>⚔️ 緑に光るユニットをタップ → 赤く光る相手をタップで攻撃。</div>
          <div>⚡速攻：出したターンに攻撃可 / 🛡守護：先に倒す必要あり / ✨聖盾：1回だけダメージ無効</div>
          <div>🌟 <b>コンボ</b>：手札で役（決まったカードの組み合わせ）を揃えると、右の「COMBO」から発動できる。1ターンに1回・マナ不要</div>
          <div>⏱ 1ターン${CD.RULES.TURN_SECONDS}秒。デッキは${CD.RULES.DECK_SIZE}枚（同じカードは持っている枚数まで何枚でもOK）。</div>
          <button class="btn sm" style="margin-top:4px" onclick="Tut.startBattle()">🦉 練習対戦（チュートリアル）をもう一度</button>
        </div></div>
    </div>
  </div>`;
}

// ================= カード（コレクション／デッキ） =================
function pageCards() {
  const sub = S.sub.cards;
  const owned = CD.CARDS.slice(0, CD.BASE_COUNT).filter((c) => S.me.cards[c.id]).length;
  return `<div class="page">
    <div class="row"><h1 class="page-title grow">カード</h1><span class="muted small">図鑑 ${owned}/${CD.BASE_COUNT}</span></div>
    <div class="tabs"><button class="tab ${sub === 'collection' ? 'on' : ''}" onclick="A.sub('cards','collection')">📚 コレクション</button><button class="tab ${sub === 'deck' ? 'on' : ''}" onclick="A.sub('cards','deck')">🗂 デッキ編集</button></div>
    ${sub === 'collection' ? collectionHTML() : deckHTML()}</div>`;
}

function collectionHTML() {
  const f = S.filter;
  // キラ版・独自カードは持っているときだけ表示。キラ版は元のカードのすぐ後ろに並べる
  const order = (c) => CD.CARDS.indexOf(CD.CARD_MAP[CD.baseId(c.id)]) * 2 + (c.foil ? 1 : 0) - (c.custom ? 1e6 : 0);
  const list = CD.CARDS.filter((c) => matchF(c, f) && ((!f.owned && !c.custom && !c.foil) || S.me.cards[c.id]))
    .sort((a, b) => order(a) - order(b));
  return `${LEGEND}${filterBar(f, 'filter')}
    <div class="cardgrid">${list.map((c) => { const n = S.me.cards[c.id] || 0; return cardHTML(c.id, { count: n, cls: 'clickable ' + (n ? '' : 'dim'), attrs: `onclick="A.cardDetail('${c.id}')"` }); }).join('')}</div>
    ${list.length ? '' : '<div class="empty">該当するカードがありません</div>'}`;
}

function deckCounts(deck) { const m = {}; deck.forEach((id) => (m[id] = (m[id] || 0) + 1)); return m; }

function deckHTML() {
  if (!S.deck) S.deck = S.me.deck.slice();
  const d = S.deck, cnt = deckCounts(d), f = S.filter;
  const curve = [0, 0, 0, 0, 0, 0, 0];
  d.forEach((id) => curve[Math.min(6, CD.CARD_MAP[id].cost - 1)]++);
  const maxC = Math.max(1, ...curve);
  const changed = d.slice().sort().join() !== S.me.deck.slice().sort().join();
  const strip = Object.keys(cnt).sort((a, b) => CD.CARD_MAP[a].cost - CD.CARD_MAP[b].cost)
    .map((id) => { const c = CD.CARD_MAP[id]; return `<div class="deckslot" style="--c:${CD.ELEMENTS[c.el].color}" onclick="A.deckRemove('${id}')"><b>${c.cost}</b>${esc(c.name)} ×${cnt[id]}</div>`; }).join('');
  const list = CD.CARDS.filter((c) => S.me.cards[c.id] && matchF(c, f));
  return `<div class="deckbar">
      <div class="row"><div class="grow"><b style="font-size:18px;color:${d.length === CD.RULES.DECK_SIZE ? 'var(--ok)' : 'var(--gold)'}">${d.length}</b><span class="muted"> / ${CD.RULES.DECK_SIZE}枚</span></div>
        <div class="curve" title="マナカーブ">${curve.map((n) => `<div style="height:${(n / maxC) * 100}%"></div>`).join('')}</div>
        <button class="btn sm ghost" onclick="A.deckAuto()">おまかせ</button>
        <button class="btn sm primary" ${changed && d.length === CD.RULES.DECK_SIZE ? '' : 'disabled'} onclick="A.deckSave()">保存</button></div>
      <div class="deckstrip">${strip || '<span class="muted small" style="padding:10px">下のカードをタップしてデッキに追加</span>'}</div>
      ${changed ? '<div class="small muted">未保存の変更があります・<a href="#" onclick="A.deckReset();return false" style="color:var(--sub)">元に戻す</a></div>' : '<div class="small muted">デッキのカードをタップで外せます</div>'}
    </div>
    ${Combo.deckPanelHTML()}
    ${LEGEND}
    ${filterBar(f, 'filter')}
    <div class="cardgrid">${list.map((c) => {
      const left = S.me.cards[c.id] - (cnt[c.id] || 0);
      const full = (cnt[c.id] || 0) >= CD.maxCopies(c) || left <= 0;
      return cardHTML(c.id, { count: left, cls: 'clickable ' + (full ? 'dim' : ''), attrs: `onclick="A.deckAdd('${c.id}')"` });
    }).join('')}</div>`;
}

// ================= ショップ =================
function pageShop() {
  const P = CD.RULES.PACKS;
  return `<div class="page col" style="gap:16px">
    <h1 class="page-title">ショップ</h1>
    ${S.me.tut === 'pack' && !S.me.tutPack ? `<div class="tut-panel"><div class="pack" style="width:70px;height:96px;font-size:34px;background:linear-gradient(155deg,#34d399,#0f6b73)">🎓</div>
      <div class="grow col" style="gap:6px"><b>チュートリアルパック</b><span class="small">初回限定・無料！レアカード入り</span>
      <button class="btn gold" id="tut-pack-btn" onclick="Tut.openPack()">🎁 無料で開封</button></div></div>` : ''}
    ${S.me.dailyAvailable ? `<button class="btn gold block" onclick="A.daily()">🎁 デイリーボーナス 🪙100 を受け取る</button>` : ''}
    <div class="pack-row">
      ${['normal', 'premium'].map((k) => `<div class="panel col" style="align-items:center;width:230px">
        <div class="pack ${k}">${k === 'normal' ? '🃏' : '💎'}</div>
        <b>${P[k].name}</b><span class="small muted">${P[k].desc}</span>
        <button class="btn ${k === 'normal' ? 'primary' : 'pink'} block" ${S.me.coins < P[k].price ? 'disabled' : ''} onclick="A.openPack('${k}')">🪙 ${P[k].price} で開封</button>
      </div>`).join('')}
    </div>
    <div class="panel small muted" style="line-height:1.7">
      <b style="color:var(--text)">排出率</b><br>ノーマル 70% / レア 22% / スーパーレア 7% / ウルトラレア 1%<br>
      プレミアムパックは最後の1枚が SR以上（UR 12%）確定。<br>ダブったカードはマーケットで売ったりトレードに使えます。<br>
      💡 コインは対戦（勝利60・敗北20）、レベルアップ（100）、デイリーボーナスで手に入ります。
    </div>
  </div>`;
}

// ================= マーケット =================
function pageMarket() {
  const sub = S.sub.market, m = S.mk;
  const tabs = `<div class="tabs"><button class="tab ${sub === 'buy' ? 'on' : ''}" onclick="A.sub('market','buy')">🛒 購入</button><button class="tab ${sub === 'sell' ? 'on' : ''}" onclick="A.sub('market','sell')">💰 出品する</button><button class="tab ${sub === 'mine' ? 'on' : ''}" onclick="A.sub('market','mine')">📦 出品中</button></div>`;
  let body = '';
  if (sub === 'buy') {
    body = `<div class="row" style="margin-bottom:10px"><input id="mk-q" class="grow" placeholder="🔍 カード名で検索" value="${esc(m.q)}" oninput="A.mkSearch(this.value)">
      <select style="width:auto" onchange="A.setF('mk','sort',this.value)">${[['new', '新着順'], ['cheap', '安い順'], ['expensive', '高い順']].map(([k, l]) => `<option value="${k}" ${m.sort === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      ${filterBar(m, 'mk')}<div id="mk-list"><div class="empty">読み込み中…</div></div>`;
  } else if (sub === 'sell') {
    const list = CD.CARDS.filter((c) => S.me.cards[c.id]);
    body = `<p class="small muted" style="margin-top:0">出品するカードを選んでください。好きな価格で出品でき、売れるとコインが届きます（手数料なし）。</p>
      <div class="cardgrid">${list.map((c) => cardHTML(c.id, { count: S.me.cards[c.id], cls: 'clickable', attrs: `onclick="A.sellModal('${c.id}')"` })).join('')}</div>`;
  } else {
    body = `<div id="mk-list"><div class="empty">読み込み中…</div></div>`;
  }
  return `<div class="page"><h1 class="page-title">マーケット</h1>${tabs}${body}</div>`;
}

let mkTimer = null;
async function loadMarket() {
  const sub = S.sub.market;
  if (sub === 'sell') return;
  const m = S.mk;
  const qs = sub === 'mine' ? 'mine=1' : new URLSearchParams({ q: m.q, el: m.el, rarity: m.rarity, sort: m.sort }).toString();
  const list = await run(() => api('/api/market?' + qs));
  const el = $('#mk-list');
  if (!el || !list) return;
  if (!list.length) { el.innerHTML = `<div class="empty"><span class="ic">🏪</span>${sub === 'mine' ? '出品中のカードはありません' : '出品されているカードがありません'}</div>`; return; }
  el.innerHTML = `<div class="mk-grid">${list.map((l) => { const c = CD.CARD_MAP[l.cardId]; return `<div class="mk-item">
    ${cardHTML(l.cardId, { cls: 'clickable', attrs: `onclick="A.cardDetail('${l.cardId}')"` })}
    <div class="grow col" style="gap:3px"><b>${esc(c.name)}</b><span class="small muted">${CD.RARITY[c.rarity].name}・${CD.ELEMENTS[c.el].icon}${CD.ELEMENTS[c.el].name}</span>
      <a class="small" style="color:var(--sub);cursor:pointer" onclick="A.profile(${js(l.seller)})">${l.sellerAvatar} ${esc(l.seller)}・${ago(l.at)}</a>
      <span class="price coin">${fmt(l.price)}</span></div>
    ${l.mine ? `<button class="btn ng sm" onclick="A.mkCancel('${l.id}')">取り消し</button>` : `<button class="btn primary sm" ${S.me.coins < l.price ? 'disabled' : ''} onclick="A.mkBuy('${l.id}',${l.price},'${l.cardId}')">購入</button>`}
  </div>`; }).join('')}</div>`;
}

// ================= フレンド =================
function pageFriends() {
  const sub = S.sub.friends, c = S.me.counts;
  const tabs = [['list', '👥 フレンド', 0], ['requests', '📨 申請', c.friendReq], ['trades', '🔄 トレード', c.trades], ['search', '🔍 さがす', 0]];
  setTimeout(loadFriendsData, 0);
  return `<div class="page"><h1 class="page-title">フレンド</h1>
    <div class="tabs">${tabs.map(([k, l, n]) => `<button class="tab ${sub === k ? 'on' : ''}" onclick="A.sub('friends','${k}')">${l}${n ? `<span class="badge">${n}</span>` : ''}</button>`).join('')}</div>
    ${sub === 'search' ? `<div class="panel col" style="margin-bottom:12px"><div class="small muted">プレイヤー名で検索してフレンド申請しよう。あなたの名前は <b style="color:var(--text)">${esc(S.me.name)}</b> です。</div>
      <input id="fr-q" placeholder="🔍 プレイヤー名" oninput="A.searchUsers(this.value)"></div>` : ''}
    <div id="fr-body"><div class="empty">読み込み中…</div></div></div>`;
}

function friendRow(f, extra) {
  const st = f.inGame ? '<span style="color:var(--gold)">対戦中</span>' : f.online ? '<span style="color:var(--ok)">オンライン</span>' : 'オフライン';
  return `<div class="item"><button class="avatar md" onclick="A.profile(${js(f.name)})">${f.avatar}<span class="dot ${f.online ? 'on' : ''}"></span></button>
    <div class="grow clickable" onclick="A.profile(${js(f.name)})"><b>${esc(f.name)}</b> <span class="small muted">Lv.${f.level}</span><div class="small muted">${f.titleName ? '🏅' + esc(f.titleName) + '・' : ''}${st}</div></div>${extra}</div>`;
}

async function loadFriendsData() {
  const sub = S.sub.friends, el = $('#fr-body');
  if (!el || sub === 'search') { if (el) el.innerHTML = ''; return; }
  if (sub === 'trades') {
    const list = await run(() => api('/api/trades'));
    if (!list || !$('#fr-body')) return;
    S.trades = list;
    $('#fr-body').innerHTML = list.length ? `<div class="list">${list.map(tradeHTML).join('')}</div>` : '<div class="empty"><span class="ic">🔄</span>トレードはまだありません<br><span class="small">フレンドのプロフィールから提案できます</span></div>';
    return;
  }
  const d = await run(() => api('/api/friends'));
  if (!d || !$('#fr-body')) return;
  S.friends = d;
  if (sub === 'list') {
    $('#fr-body').innerHTML = d.friends.length ? `<div class="list">${d.friends.map((f) => friendRow(f, `<div class="row" style="gap:6px">
      <button class="btn sm pink" ${f.online && !f.inGame ? '' : 'disabled'} onclick="A.invite(${js(f.name)})" title="対戦">⚔️</button>
      <button class="btn sm" onclick="A.tradeWith(${js(f.name)})" title="トレード">🔄</button></div>`)).join('')}</div>`
      : `<div class="empty"><span class="ic">👥</span>フレンドがいません<br><button class="btn primary sm" style="margin-top:12px" onclick="A.sub('friends','search')">フレンドをさがす</button></div>`;
  } else {
    $('#fr-body').innerHTML = `<h3 style="margin:6px 0 10px">届いた申請</h3>
      ${d.incoming.length ? `<div class="list">${d.incoming.map((f) => friendRow(f, `<div class="row" style="gap:6px"><button class="btn ok sm" onclick="A.respondFriend(${js(f.name)},true)">承認</button><button class="btn ng sm" onclick="A.respondFriend(${js(f.name)},false)">拒否</button></div>`)).join('')}</div>` : '<div class="empty small">届いた申請はありません</div>'}
      <h3 style="margin:18px 0 10px">送った申請</h3>
      ${d.outgoing.length ? `<div class="list">${d.outgoing.map((f) => friendRow(f, `<button class="btn ghost sm" onclick="A.removeFriend(${js(f.name)},true)">取り消し</button>`)).join('')}</div>` : '<div class="empty small">送った申請はありません</div>'}`;
  }
}

function itemsHTML(items) {
  const cards = Object.entries(items.cards).map(([id, n]) => cardHTML(id, { count: n, cls: 'clickable', attrs: `onclick="A.cardDetail('${id}')"` })).join('');
  return `<div class="mini-cards">${cards}${items.coins ? `<span class="chip coin" style="align-self:center">${fmt(items.coins)}</span>` : ''}${!cards && !items.coins ? '<span class="small muted">なし</span>' : ''}</div>`;
}

function tradeHTML(t) {
  const ST = { pending: ['保留中', 'var(--gold)'], done: ['成立', 'var(--ok)'], declined: ['拒否', 'var(--ng)'], canceled: ['取消', 'var(--sub)'], failed: ['不成立', 'var(--ng)'] };
  const [sl, sc] = ST[t.status];
  let btns = '';
  if (t.status === 'pending') btns = t.incoming
    ? `<div class="row" style="justify-content:flex-end"><button class="btn ng sm" onclick="A.respondTrade('${t.id}',false)">断る</button><button class="btn ok sm" onclick="A.respondTrade('${t.id}',true)">承認する</button></div>`
    : `<div class="row" style="justify-content:flex-end"><button class="btn ghost sm" onclick="A.cancelTrade('${t.id}')">取り消す</button></div>`;
  return `<div class="panel col" style="gap:10px">
    <div class="row"><span class="avatar">${t.incoming ? t.fromAvatar : t.toAvatar}</span><div class="grow"><b>${t.incoming ? esc(t.fromName) + ' からの提案' : esc(t.toName) + ' への提案'}</b><div class="small muted">${ago(t.at)}</div></div><b style="color:${sc}" class="small">${sl}</b></div>
    ${t.msg ? `<div class="small" style="background:var(--bg2);padding:8px 12px;border-radius:10px">💬 ${esc(t.msg)}</div>` : ''}
    <div class="grid2" style="gap:8px">
      <div class="trade-side"><div class="small muted" style="margin-bottom:6px">${t.incoming ? 'あなたがもらう' : 'あなたが出す'}</div>${itemsHTML(t.give)}</div>
      <div class="trade-side"><div class="small muted" style="margin-bottom:6px">${t.incoming ? 'あなたが出す' : 'あなたがもらう'}</div>${itemsHTML(t.want)}</div>
    </div>${btns}</div>`;
}

// ================= プロフィール =================
function pageProfile() {
  const p = S.profile;
  if (!p || p.name !== S.profileName) return '<div class="page"><div class="empty">読み込み中…</div></div>';
  const total = p.wins + p.losses;
  const favs = p.favorites.length ? p.favorites.map((id) => cardHTML(id, { cls: 'clickable', attrs: `onclick="A.cardDetail('${id}')"` })).join('') : '<div class="muted small">お気に入りカードが未設定です</div>';
  let actions = '';
  if (p.isMe) actions = `<button class="btn primary" onclick="A.editProfile()">✏️ プロフィール編集</button><button class="btn ghost" onclick="A.logout()">ログアウト</button>`;
  else if (p.isFriend) actions = `<button class="btn pink" ${p.online && !p.inGame ? '' : 'disabled'} onclick="A.invite(${js(p.name)})">⚔️ 対戦する</button><button class="btn primary" onclick="A.tradeWith(${js(p.name)})">🔄 トレード</button><button class="btn ghost sm" onclick="A.removeFriend(${js(p.name)})">フレンド解除</button>`;
  else actions = `<button class="btn primary" onclick="A.requestFriend(${js(p.name)})">➕ フレンド申請</button>`;
  return `<div class="page col" style="gap:14px">
    ${!p.isMe ? `<button class="btn ghost sm" style="align-self:flex-start" onclick="history.length>1?A.back():A.go('friends')">‹ もどる</button>` : ''}
    <div class="prof-head">
      <div class="avatar lg" style="margin:0 auto">${p.avatar}${!p.isMe ? `<span class="dot ${p.online ? 'on' : ''}" style="width:18px;height:18px"></span>` : ''}</div>
      <div class="name">${esc(p.name)}</div>
      <span class="title-tag">🏅 ${esc(p.titleName)}</span>
      ${p.bio ? `<p style="margin:12px 0 0">${esc(p.bio)}</p>` : ''}
      <div class="row small" style="max-width:300px;margin:14px auto 0"><b>Lv.${p.level}</b><div class="xpbar grow"><div style="width:${(p.xp / p.xpNeed) * 100}%"></div></div><span class="muted">${p.xp}/${p.xpNeed}</span></div>
      <div class="row wrap" style="justify-content:center;margin-top:14px">${actions}</div>
    </div>
    <div class="stat-row">
      <div class="stat"><b>${p.rating}</b><span>レート</span></div>
      <div class="stat"><b>${p.wins}</b><span>勝利</span></div>
      <div class="stat"><b>${total ? Math.round((p.wins / total) * 100) : 0}%</b><span>勝率</span></div>
      <div class="stat"><b>${p.collection}/${p.collectionTotal}</b><span>図鑑</span></div>
    </div>
    <div class="panel"><h3 style="margin-bottom:12px">⭐ お気に入りカード</h3><div class="favs">${favs}</div></div>
    <div class="grid2">
      <div class="panel"><h3 style="margin-bottom:10px">🏅 称号 <span class="small muted">${p.titles.length}/${CD.TITLES.length}</span></h3>
        <div class="titles">${CD.TITLES.map((t) => `<span class="tchip ${p.titles.includes(t.id) ? 'got' : 'lock'}" title="${esc(t.desc)}" onclick="toast(${js((p.titles.includes(t.id) ? '🏅 ' : '🔒 ') + t.name + '：' + t.desc)})">${p.titles.includes(t.id) ? '' : '🔒'}${esc(t.name)}</span>`).join('')}</div>
        <div class="small muted" style="margin-top:12px">📊 進行度：図鑑 ${Math.round((p.collection / p.collectionTotal) * 100)}%・フレンド ${p.friendCount}人・${new Date(p.createdAt).toLocaleDateString()} から参加</div>
        <div class="xpbar" style="margin-top:6px"><div style="width:${(p.collection / p.collectionTotal) * 100}%"></div></div>
      </div>
      <div class="panel"><h3 style="margin-bottom:10px">最近の対戦</h3>${historyHTML(p.history.slice(0, 5))}</div>
    </div>
  </div>`;
}

// ================= 対戦画面 =================
function canPlay(c) {
  const g = S.game, card = CD.CARD_MAP[c.id];
  if (!g.myTurn || card.cost > g.me.mana) return false;
  if (card.type === 'unit') return g.me.field.length < CD.RULES.MAX_FIELD;
  if (card.target === 'allyUnit') return g.me.field.length > 0;
  if (card.target === 'enemyUnit') return g.opp.field.length > 0;
  return true;
}

function validTargets() {
  const g = S.game, set = new Set();
  if (!g || !S.sel || !g.myTurn) return set;
  if (S.sel.kind === 'combo') {
    const cb = CD.COMBO_MAP[S.sel.id];
    if (cb.target === 'allyUnit') g.me.field.forEach((u) => set.add(u.uid));
    else if (cb.target === 'enemyUnit') g.opp.field.forEach((u) => set.add(u.uid));
    return set;
  }
  if (S.sel.kind === 'hand') {
    const card = CD.CARD_MAP[S.sel.id];
    if (!card.target || card.cost > g.me.mana) return set;
    if (card.target === 'allyUnit') g.me.field.forEach((u) => set.add(u.uid));
    else { g.opp.field.forEach((u) => set.add(u.uid)); if (card.target === 'enemyAny') set.add('hero'); }
  } else {
    const guards = g.opp.field.filter((u) => u.kw.includes('guard'));
    if (guards.length) guards.forEach((u) => set.add(u.uid));
    else { g.opp.field.forEach((u) => set.add(u.uid)); set.add('hero'); }
  }
  return set;
}

function renderBattle() {
  const root = $('#battle-root');
  if (!root) return;
  const g = S.game;
  if (!g) { root.innerHTML = ''; document.body.style.overflow = ''; Tut.battleTick(); return; }
  document.body.style.overflow = 'hidden';
  const T = validTargets();
  const KW = { rush: '⚡', guard: '🛡', shield: '✨' };
  const unit = (u, side) => {
    const cls = ['unit'];
    if (side === 'me' && g.myTurn && u.canAttack && u.atk > 0) cls.push('ready');
    if (S.sel && S.sel.uid === u.uid) cls.push('sel');
    if (T.has(u.uid)) cls.push('target', side === 'me' ? 'ally' : '');
    if (u.kw.includes('guard')) cls.push('guard');
    if (u.shield) cls.push('shielded');
    if (u.hp < u.maxHp) cls.push('hurt');
    const icons = u.kw.filter((k) => k !== 'shield' || u.shield).map((k) => `<span>${KW[k]}</span>`).join('');
    return `<div class="${cls.join(' ')}" data-uid="${u.uid}" onclick="event.stopPropagation();A.tapUnit('${u.uid}','${side}')"><div class="kwicons">${icons}</div>${cardHTML(u.id, { atk: u.atk, hp: u.hp, maxHp: u.maxHp })}</div>`;
  };
  const mana = (p) => `<div><div class="mana">${Array.from({ length: p.maxMana }, (_, i) => `<i class="${i < p.mana ? 'f' : ''}"></i>`).join('')}</div><div class="small" style="font-weight:800;color:#8fd3ff">💎 ${p.mana}/${p.maxMana}</div></div>`;
  const hero = (p, side) => `<div class="b-hero ${side === 'opp' && T.has('hero') ? 'target' : ''}" data-hero="${side}" onclick="event.stopPropagation();A.tapHero('${side}')">
      <span class="avatar md">${p.avatar}</span><div><div class="small" style="max-width:96px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><b>${esc(p.name)}</b></div><div class="b-hp">${p.hp}</div></div></div>`;
  const anyAction = g.myTurn && (g.me.hand.some(canPlay) || g.me.field.some((u) => u.canAttack && u.atk > 0));
  const hl = Combo.assistUids();
  const hand = g.me.hand.map((c) => cardHTML(c.id, { cls: [S.sel && S.sel.uid === c.uid ? 'sel' : '', canPlay(c) ? 'can' : g.myTurn ? 'no' : '', hl.has(c.uid) ? 'combo-hl' : ''].join(' '), attrs: `data-uid="${c.uid}" onclick="event.stopPropagation();A.tapHand('${c.uid}')"` })).join('');
  let hint = '';
  if (S.sel && S.sel.kind === 'unit') hint = '攻撃する相手をタップ';
  else if (S.sel && S.sel.kind === 'combo') hint = `⚡ ${CD.COMBO_MAP[S.sel.id].name}：対象をタップ`;
  else if (S.sel && S.sel.kind === 'hand' && CD.CARD_MAP[S.sel.id].target && canPlay({ id: S.sel.id })) hint = '対象をタップして使用';
  let preview = '';
  if (S.preview) {
    const pv = S.preview;
    const aim = S.sel && S.sel.kind === 'hand' && CD.CARD_MAP[pv.id].target && canPlay({ id: pv.id });
    preview = `<div class="b-preview ${aim ? 'aim' : ''}" onclick="event.stopPropagation()">${cardHTML(pv.id, pv.unit ? { atk: pv.unit.atk, hp: pv.unit.hp } : {})}
      ${pv.play ? `<button class="btn primary" onclick="A.playSel()">▶ 使う</button>` : ''}
      ${pv.unit ? '' : `<div class="small muted" style="background:#000a;padding:4px 10px;border-radius:8px">${pv.play ? 'もう一度タップでも使えます' : pv.reason || ''}</div>`}</div>`;
  }
  let result = '';
  if (S.result) {
    const r = S.result, L = { win: ['WIN!', 'win'], lose: ['LOSE...', 'lose'], draw: ['DRAW', 'lose'] }[r.result];
    result = `<div class="result" onclick="event.stopPropagation()"><div class="box"><h1 class="${L[1]}">${L[0]}</h1><p class="muted">${esc(r.reason || '')}</p>
      <div class="row" style="justify-content:center;gap:16px;margin:16px 0;font-weight:800;${r.tutorial ? 'display:none' : ''}"><span class="coin">+${r.coins}</span><span>⭐ +${r.xp} XP</span>${r.rate ? `<span>📈 ${r.rate > 0 ? '+' : ''}${r.rate}</span>` : ''}</div>
      ${r.levelUp ? `<p style="color:var(--gold);font-weight:900;font-size:18px">🎉 レベル${r.levelUp}に上がった！（+🪙100）</p>` : ''}
      ${r.tutorial ? (r.result === 'win'
        ? `<p style="font-weight:800">🦉 練習対戦クリア！ルールはばっちりだね！</p><div class="row" style="justify-content:center"><button class="btn primary" onclick="A.leaveGame()">次へ ▶</button></div>`
        : `<p style="font-weight:800">🦉 もう一度やってみよう！</p><div class="row" style="justify-content:center"><button class="btn" onclick="A.leaveGame()">ホームへ</button><button class="btn primary" onclick="A.leaveGame();Tut.startBattle()">もう一度</button></div>`)
      : `<div class="row" style="justify-content:center"><button class="btn primary" onclick="A.leaveGame()">ホームへ</button>${g.mode === 'cpu' ? '<button class="btn" onclick="A.leaveGame(true)">もう一度</button>' : ''}</div>`}</div></div>`;
  }
  const backs = Array.from({ length: Math.min(g.opp.handCount, 9) }, () => '<div class="b-cardback"></div>').join('');
  root.innerHTML = `<div class="battle" onclick="A.bgTap()">
    <div class="b-bar">${hero(g.opp, 'opp')}${mana(g.opp)}<div class="grow"></div>
      <div class="col" style="gap:4px;align-items:flex-end"><div class="b-oppHand">${backs}</div><div class="b-info">🂠 手札${g.opp.handCount}・山札${g.opp.deckCount}</div></div>
      <button class="btn sm ghost" onclick="event.stopPropagation();A.battleMenu()">⋯</button></div>
    <div class="b-field">${g.opp.field.map((u) => unit(u, 'opp')).join('') || '<span class="muted small">相手の場</span>'}</div>
    <div class="b-mid"><span class="b-turn ${g.myTurn ? 'me' : 'op'}">${g.myTurn ? 'あなたのターン' : '相手のターン'}</span>
      <div class="b-log" onclick="event.stopPropagation();A.showLog()">📜 ${esc(g.log[g.log.length - 1] || '')}</div><span class="b-timer">⏱</span></div>
    <div class="b-field">${g.me.field.map((u) => unit(u, 'me')).join('') || '<span class="muted small">あなたの場（手札からユニットを出そう）</span>'}</div>
    <div class="b-bar">${hero(g.me, 'me')}${mana(g.me)}<div class="grow"></div><span class="b-info">山札${g.me.deckCount}</span>
      <button class="b-endbtn ${g.myTurn ? (anyAction ? '' : 'hot') : 'idle'}" ${g.myTurn ? '' : 'disabled'} onclick="event.stopPropagation();A.endTurn()">${g.myTurn ? 'ターン終了' : '相手の番…'}</button></div>
    <div class="b-hand">${hand}</div>
    ${hint ? `<div class="b-hint">${hint}</div>` : ''}${preview}${Combo.battleHTML()}${result}
  </div>`;
  fitHand();
  tickTimer();
  Tut.battleTick();
}

// 手札の枚数に合わせて重なり具合を調整し、画面からはみ出さないようにする
function fitHand() {
  const hand = $('.b-hand'); if (!hand) return;
  const cards = hand.querySelectorAll('.card'); if (!cards.length) return;
  const cw = cards[0].offsetWidth, W = hand.clientWidth - 16, n = cards.length;
  const gap = n > 1 ? Math.min(6, (W - n * cw) / (n - 1)) : 0;
  cards.forEach((c, i) => { c.style.margin = '0'; if (i) c.style.marginLeft = gap + 'px'; });
}
window.addEventListener('resize', fitHand);

function animateEvents(g) {
  for (const e of g.events || []) {
    let el = null, text = '', cls = 'dmg';
    if (e.t === 'unit') { el = document.querySelector(`.unit[data-uid="${e.uid}"]`); text = e.v === 0 ? '💥' : String(e.v); }
    else if (e.t === 'hero') { el = document.querySelector(`[data-hero="${e.mine ? 'me' : 'opp'}"]`); text = e.v > 0 ? '+' + e.v : String(e.v); if (e.v > 0) cls = 'heal'; }
    else if (e.t === 'shield') { el = document.querySelector(`.unit[data-uid="${e.uid}"]`); text = '🛡'; cls = 'heal'; }
    else if (e.t === 'buff') { el = document.querySelector(`.unit[data-uid="${e.uid}"]`); text = '⬆'; cls = 'heal'; }
    if (!el) continue;
    const f = document.createElement('div');
    f.className = 'floater ' + cls;
    f.textContent = text;
    f.style.left = '50%'; f.style.top = '10%'; f.style.transform = 'translateX(-50%)';
    el.appendChild(f);
    if (cls === 'dmg') { el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); }
    setTimeout(() => f.remove(), 1000);
  }
}

function tickTimer() {
  const el = $('.b-timer');
  if (!el || !S.game) return;
  if (S.game.mode === 'tutorial') { el.textContent = ''; return; }
  const s = Math.max(0, Math.ceil((S.deadline - Date.now()) / 1000));
  el.textContent = '⏱ ' + s;
  el.classList.toggle('warn', s <= 15);
}
setInterval(tickTimer, 250);

// サーバーには常駐タイマーがないので、時間切れやCPUの停止を画面側から知らせる
let lastTick = 0;
setInterval(() => {
  const g = S.game;
  if (!g || g.result || S.result) return;
  const now = Date.now();
  const overdue = now > S.deadline + 1500;
  const cpuStuck = !g.myTurn && g.opp.cpu && now - S.lastGameAt > 6000;
  if ((overdue || cpuStuck) && now - lastTick > 4000) { lastTick = now; api('/api/game/tick', {}).catch(() => {}); }
  // リアルタイム通知が届かなかった場合の保険
  if (now - S.lastGameAt > 8000 && now - S.lastSync > 8000) {
    S.lastSync = now;
    api('/api/game').then(applyGame).catch(() => {
      // 終了の通知を取りこぼしたとき
      if (S.game && !S.result) { S.result = { result: S.game.result || 'draw', coins: 0, xp: 0, reason: '対戦が終了しました', tutorial: S.game.mode === 'tutorial' }; renderBattle(); }
    });
  }
}, 1000);

// ================= リアルタイム（Supabase Realtime） =================
let sb = null, channel = null, pingTimer = null;
function stopRealtime() {
  if (channel) { sb.removeChannel(channel); channel = null; }
  clearInterval(pingTimer); pingTimer = null;
}
// 届いた更新は順番に処理する（演出の途中で次の更新が来ても、終わってから描き直す）
let fxQueue = Promise.resolve();
function applyGame(g) {
  if (!g || !g.id) return;
  S.lastGameAt = Date.now();
  fxQueue = fxQueue.then(() => applyGameNow(g)).catch(() => {});
}
async function applyGameNow(g) {
  await ensureCards([...(g.me ? g.me.hand.map((c) => c.id) : []), ...(g.me ? g.me.field.map((u) => u.id) : []), ...(g.opp ? g.opp.field.map((u) => u.id) : []), ...(g.events || []).map((e) => e.id)]);
  if (S.game && g.seq < S.lastSeq && g.id === S.game.id) return; // 古い更新は捨てる
  const fresh = g.seq !== S.lastSeq;
  // 演出は「今の画面」の上で再生する（倒されるユニットもまだ画面にある）
  if (fresh && S.game && S.game.id === g.id && !document.hidden && BattleFx.hasFx(g)) {
    S.sel = null; S.preview = null; renderBattle();
    await BattleFx.playEvents(g);
  }
  S.game = g; S.deadline = Date.now() + (g.turnEndsAt - g.now); S.lastGameAt = Date.now();
  if (fresh) { S.sel = null; S.preview = null; }
  S.lastSeq = g.seq;
  renderBattle();
  if (fresh) animateEvents(g);
}
function connectRealtime() {
  stopRealtime();
  if (!sb) sb = window.supabase.createClient(CFG.supabaseUrl, CFG.publishableKey, { auth: { persistSession: false } });
  const handlers = {};
  const on = (name, fn) => (handlers[name] = fn);
  channel = sb.channel('ed:' + S.me.chan, { config: { broadcast: { self: false } } });
  channel.on('broadcast', { event: '*' }, (msg) => { const f = handlers[msg.event]; if (f) f(msg.payload); });
  channel.subscribe((status) => {
    // つながった（つなぎ直した）ときは最新の状態を取り直す
    if (status === 'SUBSCRIBED') syncNow();
  });
  // オンライン表示用の合図（30秒ごと）
  pingTimer = setInterval(() => api('/api/ping', {}).then((r) => { if (r.gameId && !S.game) A.resume(); }).catch(() => {}), 30000);
  on('me', (m) => { setMe(m); if (S.page === 'home') renderPage(); });
  on('notify', (d) => {
    toast(d.text, '', d.go);
    if (d.inviteDeclined && S.inviteId) { S.inviteId = null; S.modalClose = null; closeModal(); }
    if (S.page === 'friends') loadFriendsData();
    if (S.page === 'market') loadMarket();
  });
  on('presence', () => { if (S.page === 'friends' && S.sub.friends === 'list') loadFriendsData(); });
  on('game', (g) => { if (!S.result || g.result) applyGame(g); });
  on('match', () => { S.inviteId = null; stopSearching(); S.modalClose = null; closeModal(); S.result = null; });
  on('gameover', (r) => { fxQueue = fxQueue.then(() => { S.result = r; renderBattle(); }); });
  on('invite', (d) => {
    modal(`<div class="center col" style="align-items:center"><div class="avatar lg">${d.avatar}</div>
      <h3 style="margin-top:12px">${esc(d.from)} から対戦の招待！</h3><p class="muted small">フレンド対戦を受けますか？</p>
      <div class="row" style="width:100%"><button class="btn ng grow" onclick="A.respondInvite('${d.id}',false)">断る</button><button class="btn pink grow" onclick="A.respondInvite('${d.id}',true)">⚔️ 受ける</button></div></div>`, { locked: true });
    S.pendingInvite = d.id;
  });
  on('invite-cancel', (d) => { if (S.pendingInvite === d.id) { S.pendingInvite = null; closeModal(); toast('招待が取り消されました'); } });
}

function syncNow() {
  api('/api/me').then((m) => { setMe(m); if (S.page === 'home') renderPage(); if (m.gameId && !S.result) api('/api/game').then(applyGame).catch(() => {}); }).catch(() => {});
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.me) syncNow(); });

function stopSearching() { clearInterval(S.searchTimer); S.searchTimer = null; }

// ================= 操作 =================
const A = {
  closeModal,
  go(page, sub) {
    if (sub) S.sub[page] = sub;
    if (S.page !== page) history.pushState({ page }, '', '#' + page);
    S.page = page; renderChrome(); renderPage(); window.scrollTo(0, 0);
  },
  back() { history.back(); },
  sub(page, sub) { S.sub[page] = sub; renderPage(); },
  setF(key, field, val) { S[key][field] = val; renderPage(); },
  mkSearch(v) { S.mk.q = v; clearTimeout(mkTimer); mkTimer = setTimeout(loadMarket, 300); },

  daily: () => run(async () => { const r = await api('/api/daily', {}); setMe(r.me); renderPage(); toast('🪙100 コインを受け取りました！', 'ok'); }),
  logout: () => run(async () => { await api('/api/logout', {}).catch(() => {}); signOut(); }),

  // --- 対戦 ---
  rank: () => run(async () => {
    const r = await api('/api/match/queue', {});
    if (!r.queued) return A.resume();
    const start = Date.now();
    modal(`<div class="searching"><div class="spinner"></div><h3>対戦相手をさがしています…</h3><p class="muted" id="sr-time">0秒</p>
      <div class="col"><button class="btn block hidden" id="sr-cpu" onclick="A.closeModal();A.cpu()">🤖 待つ間にCPUと対戦</button><button class="btn ghost block" onclick="A.closeModal()">キャンセル</button></div></div>`,
      { onClose: () => { stopSearching(); api('/api/match/cancel', {}).catch(() => {}); } });
    S.searchTimer = setInterval(() => {
      const s = Math.floor((Date.now() - start) / 1000);
      const t = $('#sr-time'); if (t) t.textContent = s + '秒';
      if (s >= 8) { const b = $('#sr-cpu'); if (b) b.classList.remove('hidden'); }
      // 待っていることをサーバーに知らせ続ける（15秒ごと）
      if (s > 0 && s % 15 === 0) api('/api/match/queue', {}).catch(() => {});
    }, 1000);
  }),
  cpu: () => run(async () => { await api('/api/match/cpu', {}); await A.resume(); }),
  resume: () => run(async () => { S.result = null; S.lastSeq = -1; applyGame(await api('/api/game')); }),
  invite: (name) => run(async () => {
    const r = await api('/api/match/invite', { name });
    S.inviteId = r.id;
    modal(`<div class="searching"><div class="spinner"></div><h3>${esc(name)} を招待中…</h3><p class="muted small">相手が承認すると対戦が始まります（60秒で期限切れ）</p>
      <button class="btn ghost block" onclick="A.closeModal()">招待を取り消す</button></div>`,
      { onClose: () => { if (S.inviteId) api('/api/match/invite-cancel', { id: S.inviteId }).catch(() => {}); S.inviteId = null; } });
    setTimeout(() => { if (S.inviteId === r.id) { S.inviteId = null; S.modalClose = null; closeModal(); toast('招待の期限が切れました'); } }, 60000);
  }),
  respondInvite: (id, accept) => { S.pendingInvite = null; closeModal(); run(async () => { const r = await api('/api/match/respond', { id, accept }); if (r.gameId) A.resume(); }); },

  tapHand(uid) {
    const g = S.game; if (!g || S.result || !Tut.gate('hand', uid)) return;
    const c = g.me.hand.find((x) => x.uid === uid); if (!c) return;
    const card = CD.CARD_MAP[c.id];
    if (S.sel && S.sel.uid === uid) {
      if (!card.target && canPlay(c)) return A.act({ type: 'play', uid });
      S.sel = null; S.preview = null; return renderBattle();
    }
    let reason = '';
    if (!g.myTurn) reason = '相手のターンです';
    else if (card.cost > g.me.mana) reason = 'マナが足りません';
    else if (!canPlay(c)) reason = card.type === 'unit' ? '場がいっぱいです' : '対象がいません';
    S.sel = { kind: 'hand', uid, id: c.id };
    S.preview = { id: c.id, play: canPlay(c) && !card.target, reason: reason || (card.target ? '光っている対象をタップ' : '') };
    renderBattle();
  },
  tapUnit(uid, side) {
    const g = S.game; if (!g || S.result || !Tut.gate(side, uid)) return;
    if (S.sel && validTargets().has(uid)) {
      if (S.sel.kind === 'combo') return A.act({ type: 'combo', id: S.sel.id, target: uid });
      if (S.sel.kind === 'hand') return A.act({ type: 'play', uid: S.sel.uid, target: uid });
      return A.act({ type: 'attack', uid: S.sel.uid, target: uid });
    }
    const u = (side === 'me' ? g.me : g.opp).field.find((x) => x.uid === uid);
    if (!u) return;
    if (S.sel && S.sel.uid === uid) { S.sel = null; S.preview = null; }
    else if (side === 'me' && g.myTurn && u.canAttack && u.atk > 0) { S.sel = { kind: 'unit', uid }; S.preview = null; }
    else { S.sel = null; S.preview = { id: u.id, unit: u }; }
    renderBattle();
  },
  tapHero(side) {
    if (!Tut.gate(side === 'opp' ? 'hero' : 'myhero')) return;
    if (side === 'opp' && S.sel && validTargets().has('hero')) {
      if (S.sel.kind === 'hand') return A.act({ type: 'play', uid: S.sel.uid, target: 'hero' });
      return A.act({ type: 'attack', uid: S.sel.uid, target: 'hero' });
    }
    if (S.sel) { S.sel = null; S.preview = null; renderBattle(); }
  },
  bgTap() { if (!Tut.gate('bg')) return; if (S.sel || S.preview) { S.sel = null; S.preview = null; renderBattle(); } },
  playSel() { if (!Tut.gate('play')) return; if (S.sel) A.act({ type: 'play', uid: S.sel.uid }); },
  endTurn() { if (Tut.gate('end')) A.act({ type: 'end' }); },
  act(body) { S.sel = null; S.preview = null; renderBattle(); run(() => api('/api/game/action', body)); },
  battleMenu() {
    modal(`<h3>メニュー</h3><div class="col"><button class="btn block" onclick="A.closeModal();A.showLog()">📜 ログを見る</button>
      <button class="btn ng block" onclick="A.closeModal();A.act({type:'surrender'})">🏳 降参する</button><button class="btn ghost block" onclick="A.closeModal()">閉じる</button></div>`);
  },
  showLog() { if (S.game) modal(`<h3>バトルログ</h3><div class="list small">${S.game.log.slice().reverse().map((l) => `<div class="item">${esc(l)}</div>`).join('')}</div><button class="btn block" style="margin-top:12px" onclick="A.closeModal()">閉じる</button>`); },
  leaveGame(again) {
    const mode = S.game && S.game.mode;
    S.game = null; S.result = null; S.sel = null; S.preview = null; S.comboOpen = false; S.comboAssist = null; renderBattle();
    run(async () => { setMe(await api('/api/me')); if (mode === 'tutorial' && S.me.tut === 'pack') S.page = 'home'; renderPage(); if (again && mode === 'cpu') A.cpu(); });
  },

  // --- カード ---
  cardDetail: (id) => run(async () => {
    const c = CD.CARD_MAP[id], e = CD.ELEMENTS[c.el], n = S.me.cards[id] || 0, fav = S.me.favorites.includes(id);
    modal(`<div class="col" style="align-items:center">${cardHTML(id, { cls: 'lg' })}
      <div class="row wrap" style="justify-content:center"><span class="chip">${e.icon} ${e.name}属性</span>${c.foil ? '<span class="chip foil-chip">✨ キラ（攻撃力・体力+1）</span>' : ''}<span class="chip">${CD.RARITY[c.rarity].name}</span><span class="chip">${c.type === 'unit' ? 'ユニット' : 'スペル'}</span></div>
      <div class="small" style="white-space:pre-line;text-align:center">${esc(CD.describe(c)) || '特殊能力なし'}</div>
      ${c.kw.map((k) => `<div class="small muted">${CD.KEYWORDS[k].name}：${CD.KEYWORDS[k].desc}</div>`).join('')}
      ${Combo.combosOf(id).map((cb) => `<div class="cbd-tag">⚡ コンボ「${cb.icon} ${esc(cb.name)}」：${cb.cards.map((x) => esc(CD.CARD_MAP[x].name)).join('＋')} → ${esc(CD.comboText(cb))}</div>`).join('')}
      <div class="row" style="gap:16px"><span>所持 <b>${n}</b> 枚</span><span id="cd-price" class="muted small">マーケット最安：…</span></div>
      <div class="col" style="width:100%">
        ${n ? `<button class="btn block ${fav ? 'ghost' : 'gold'}" onclick="A.toggleFav('${id}')">${fav ? '★ お気に入りから外す' : '☆ お気に入りに設定（プロフィールに表示）'}</button>
        <button class="btn block primary" onclick="A.sellModal('${id}')">💰 マーケットに出品</button>` : ''}
        <button class="btn block" onclick="A.closeModal();S.mk={q:${js(c.name)},el:'',rarity:'',sort:'cheap'};A.go('market','buy')">🏪 マーケットで探す</button>
        <button class="btn block ghost" onclick="A.closeModal()">閉じる</button></div></div>`);
    const prices = await api('/api/market/prices');
    const el = $('#cd-price'); if (el) el.innerHTML = prices[id] ? `マーケット最安：<b class="coin" style="color:var(--gold)">${fmt(prices[id])}</b>` : 'マーケット出品なし';
  }),
  toggleFav: (id) => run(async () => {
    let favs = S.me.favorites.slice();
    if (favs.includes(id)) favs = favs.filter((x) => x !== id);
    else { if (favs.length >= 3) favs.shift(); favs.push(id); }
    setMe(await api('/api/profile', { favorites: favs }));
    closeModal(); toast('お気に入りを更新しました', 'ok');
  }),
  deckAdd(id) {
    const c = CD.CARD_MAP[id], cnt = deckCounts(S.deck);
    if (S.deck.length >= CD.RULES.DECK_SIZE) return toast(`デッキは${CD.RULES.DECK_SIZE}枚までです`, 'err');
    if ((cnt[id] || 0) >= CD.maxCopies(c)) return toast(`「${c.name}」は${CD.maxCopies(c)}枚までです`, 'err');
    if ((cnt[id] || 0) >= S.me.cards[id]) return toast('所持枚数が足りません', 'err');
    S.deck.push(id); renderPage();
  },
  deckRemove(id) { const i = S.deck.indexOf(id); if (i >= 0) S.deck.splice(i, 1); renderPage(); },
  deckReset() { S.deck = S.me.deck.slice(); renderPage(); },
  deckAuto() {
    const pool = [];
    CD.CARDS.forEach((c) => { const n = Math.min(S.me.cards[c.id] || 0, CD.maxCopies(c)); for (let i = 0; i < n; i++) pool.push(c); });
    pool.sort((a, b) => CD.RARITY[b.rarity].order - CD.RARITY[a.rarity].order || a.cost - b.cost);
    const pick = [], hi = pool.filter((c) => c.cost >= 5).slice(0, 6);
    hi.forEach((c) => pick.push(c));
    pool.forEach((c) => { if (pick.length < CD.RULES.DECK_SIZE && !hi.includes(c)) pick.push(c); });
    S.deck = pick.slice(0, CD.RULES.DECK_SIZE).map((c) => c.id);
    renderPage(); toast('おすすめデッキを組みました。保存を押してね');
  },
  deckSave: () => run(async () => {
    setMe(await api('/api/deck', { deck: S.deck })); S.deck = S.me.deck.slice(); renderPage(); toast('デッキを保存しました', 'ok');
    if (S.me.tut === 'deck') await Tut.finish();
  }),

  openPack: (type) => run(async () => {
    const r = await api('/api/pack', { type });
    setMe(r.me); renderPage();
    const P = CD.RULES.PACKS[type];
    PackFx.open(r.cards, { pack: type, buttons: [
      { label: '閉じる', cls: 'ghost' },
      { label: `もう1パック（🪙${P.price}）`, cls: 'primary', disabled: S.me.coins < P.price, fn: () => A.openPack(type) },
    ] });
  }),

  // --- マーケット ---
  sellModal: (id) => run(async () => {
    const c = CD.CARD_MAP[id], prices = await api('/api/market/prices');
    const sug = prices[id] || { N: 20, R: 60, SR: 200, UR: 800 }[c.rarity];
    const inDeck = S.me.deck.filter((x) => x === id).length;
    modal(`<h3>マーケットに出品</h3><div class="row" style="align-items:flex-start">${cardHTML(id)}<div class="col grow">
      <b>${esc(c.name)}</b><span class="small muted">所持 ${S.me.cards[id] || 0} 枚・${prices[id] ? `現在の最安 🪙${fmt(prices[id])}` : '出品なし'}</span>
      ${inDeck >= (S.me.cards[id] || 0) ? '<span class="small" style="color:var(--gold)">⚠ 出品するとデッキから1枚外れます</span>' : ''}</div></div>
      <label class="small muted" style="display:block;margin:14px 0 6px">販売価格（コイン）</label>
      <input id="sell-price" type="number" inputmode="numeric" min="1" max="999999" value="${sug}">
      <div class="row wrap" style="margin-top:8px">${[-50, -10, 10, 50, 100].map((d) => `<button class="chip" onclick="const i=$('#sell-price');i.value=Math.max(1,(+i.value||0)+${d})">${d > 0 ? '+' : ''}${d}</button>`).join('')}</div>
      <div class="row" style="margin-top:16px"><button class="btn ghost grow" onclick="A.closeModal()">やめる</button><button class="btn primary grow" onclick="A.sell('${id}')">出品する</button></div>`);
  }),
  sell: (id) => run(async () => {
    const price = Number($('#sell-price').value);
    setMe(await api('/api/market/sell', { cardId: id, price }));
    S.deck = null; closeModal(); renderPage(); toast(`🪙${fmt(price)} で出品しました`, 'ok');
  }),
  mkBuy(id, price, cardId) {
    const c = CD.CARD_MAP[cardId];
    modal(`<h3>購入の確認</h3><div class="row">${cardHTML(cardId)}<div class="col"><b>${esc(c.name)}</b><span class="price coin">${fmt(price)}</span><span class="small muted">購入後の残高：🪙${fmt(S.me.coins - price)}</span></div></div>
      <div class="row" style="margin-top:16px"><button class="btn ghost grow" onclick="A.closeModal()">やめる</button><button class="btn primary grow" onclick="A.doBuy('${id}')">購入する</button></div>`);
  },
  doBuy: (id) => run(async () => { setMe(await api('/api/market/buy', { id })); closeModal(); loadMarket(); toast('購入しました！', 'ok'); }),
  mkCancel: (id) => run(async () => { setMe(await api('/api/market/cancel', { id })); loadMarket(); toast('出品を取り消しました'); }),

  // --- フレンド ---
  searchUsers(q) {
    clearTimeout(this._st);
    this._st = setTimeout(() => run(async () => {
      const list = await api('/api/users/search?q=' + encodeURIComponent(q));
      const el = $('#fr-body'); if (!el) return;
      el.innerHTML = list.length ? `<div class="list">${list.map((u) => friendRow(u, u.isFriend ? '<span class="small muted">フレンド</span>' : u.requested ? '<span class="small muted">申請中</span>' : `<button class="btn primary sm" onclick="A.requestFriend(${js(u.name)})">申請</button>`)).join('')}</div>` : (q ? '<div class="empty">見つかりませんでした</div>' : '');
    }), 250);
  },
  requestFriend: (name) => run(async () => {
    await api('/api/friends/request', { name }); toast(`${name} にフレンド申請しました`, 'ok');
    if (S.page === 'profile') A.profile(name); else { const q = $('#fr-q'); if (q) A.searchUsers(q.value); }
  }),
  respondFriend: (name, accept) => run(async () => { await api('/api/friends/respond', { name, accept }); setMe(await api('/api/me')); renderPage(); toast(accept ? `${name} とフレンドになりました！` : '申請を拒否しました', accept ? 'ok' : ''); }),
  removeFriend(name, isCancel) {
    modal(`<h3>${isCancel ? '申請を取り消しますか？' : `${esc(name)} をフレンドから外しますか？`}</h3><div class="row"><button class="btn ghost grow" onclick="A.closeModal()">やめる</button>
      <button class="btn ng grow" onclick="A.doRemoveFriend(${js(name)})">${isCancel ? '取り消す' : '解除する'}</button></div>`);
  },
  doRemoveFriend: (name) => run(async () => { await api('/api/friends/remove', { name }); closeModal(); setMe(await api('/api/me')); if (S.page === 'profile') A.profile(name); else renderPage(); }),

  // --- プロフィール ---
  profile: (name) => run(async () => {
    name = name || S.me.name;
    S.profileName = name;
    closeModal();
    if (S.page !== 'profile') history.pushState({ page: 'profile' }, '', '#profile');
    S.page = 'profile'; renderChrome(); renderPage(); window.scrollTo(0, 0);
    S.profile = await api('/api/user?name=' + encodeURIComponent(name));
    if (S.page === 'profile' && S.profileName === name) renderPage();
  }),
  editProfile() {
    const m = S.me;
    S.edit = { avatar: m.avatar, favorites: m.favorites.slice() };
    const owned = CD.CARDS.filter((c) => m.cards[c.id]);
    modal(`<h3>プロフィール編集</h3>
      <label class="small muted">アバター</label>
      <div class="row wrap" id="ed-av" style="gap:6px;margin:6px 0 14px">${CD.AVATARS.map((a) => `<button class="avatar md" style="${a === m.avatar ? 'box-shadow:0 0 0 3px var(--accent)' : ''}" onclick="A.edAvatar('${a}')">${a}</button>`).join('')}</div>
      <label class="small muted">称号</label>
      <select id="ed-title" style="margin:6px 0 14px">${m.titles.map((t) => `<option value="${t}" ${t === m.title ? 'selected' : ''}>${esc(CD.TITLE_MAP[t].name)}</option>`).join('')}</select>
      <label class="small muted">ひとこと（80文字まで）</label>
      <textarea id="ed-bio" rows="2" maxlength="80" style="margin:6px 0 14px">${esc(m.bio)}</textarea>
      <label class="small muted">お気に入りカード（3枚まで・<span id="ed-fn">${m.favorites.length}</span>/3）</label>
      <div class="pick" id="ed-fav" style="margin-top:6px">${owned.map((c) => cardHTML(c.id, { cls: 'clickable ' + (m.favorites.includes(c.id) ? 'picked' : ''), attrs: `data-id="${c.id}" onclick="A.edFav('${c.id}')"` })).join('')}</div>
      <div class="row" style="margin-top:16px"><button class="btn ghost grow" onclick="A.closeModal()">キャンセル</button><button class="btn primary grow" onclick="A.saveProfile()">保存</button></div>`);
  },
  edAvatar(a) { S.edit.avatar = a; document.querySelectorAll('#ed-av .avatar').forEach((b) => (b.style.boxShadow = b.textContent === a ? '0 0 0 3px var(--accent)' : '')); },
  edFav(id) {
    const f = S.edit.favorites;
    if (f.includes(id)) f.splice(f.indexOf(id), 1);
    else { if (f.length >= 3) return toast('お気に入りは3枚までです', 'err'); f.push(id); }
    document.querySelectorAll('#ed-fav .card').forEach((el) => el.classList.toggle('picked', f.includes(el.dataset.id)));
    $('#ed-fn').textContent = f.length;
  },
  saveProfile: () => run(async () => {
    setMe(await api('/api/profile', { avatar: S.edit.avatar, title: $('#ed-title').value, bio: $('#ed-bio').value, favorites: S.edit.favorites }));
    closeModal(); toast('プロフィールを保存しました', 'ok'); A.profile();
  }),

  // --- トレード ---
  tradeWith: (name) => run(async () => {
    const p = await api('/api/user?name=' + encodeURIComponent(name));
    if (!p.isFriend) return toast('トレードはフレンドとだけできます', 'err');
    S.tc = { to: name, avatar: p.avatar, their: p.cards || {}, give: { cards: {}, coins: 0 }, want: { cards: {}, coins: 0 }, side: 'give', msg: '' };
    modal(`<div class="row" style="margin-bottom:12px"><span class="avatar md">${p.avatar}</span><div class="grow"><h3 style="margin:0">${esc(name)} とトレード</h3><span class="small muted">相手が承認すると交換されます</span></div></div>
      <div id="tc-sum"></div>
      <div class="seg" style="margin:14px 0 8px" id="tc-seg"></div>
      <div class="pick" id="tc-pick"></div>
      <input id="tc-msg" placeholder="💬 メッセージ（任意）" maxlength="60" style="margin-top:12px" oninput="S.tc.msg=this.value">
      <div class="row" style="margin-top:14px"><button class="btn ghost grow" onclick="A.closeModal()">やめる</button><button class="btn primary grow" onclick="A.sendTrade()">提案を送る</button></div>`);
    A.tcRender();
  }),
  tcRender() {
    const t = S.tc; if (!t) return;
    const side = (key, label) => {
      const it = t[key];
      const cards = Object.entries(it.cards).map(([id, n]) => cardHTML(id, { count: n, cls: 'clickable', attrs: `onclick="A.tcRemove('${key}','${id}')"` })).join('');
      return `<div class="trade-side"><div class="row small" style="margin-bottom:6px"><b class="grow">${label}</b><span class="muted">🪙</span>
        <input type="number" inputmode="numeric" min="0" value="${it.coins || ''}" placeholder="0" style="width:90px;padding:6px 8px" oninput="S.tc.${key}.coins=Math.max(0,parseInt(this.value)||0)"></div>
        <div class="mini-cards" style="min-height:40px">${cards || '<span class="small muted">下から選んでね</span>'}</div></div>`;
    };
    $('#tc-sum').innerHTML = `<div class="grid2" style="gap:8px">${side('give', '⬆ あなたが出す')}${side('want', '⬇ 相手からもらう')}</div><div class="small muted" style="margin-top:4px">カードをタップで外せます</div>`;
    $('#tc-seg').innerHTML = `<button class="${t.side === 'give' ? 'on' : ''}" onclick="S.tc.side='give';A.tcRender()">自分のカード</button><button class="${t.side === 'want' ? 'on' : ''}" onclick="S.tc.side='want';A.tcRender()">相手のカード</button>`;
    const src = t.side === 'give' ? S.me.cards : t.their;
    const sel = t[t.side].cards;
    const list = CD.CARDS.filter((c) => src[c.id]);
    $('#tc-pick').innerHTML = list.length ? list.map((c) => cardHTML(c.id, { count: src[c.id] - (sel[c.id] || 0), cls: 'clickable ' + (sel[c.id] ? 'picked' : ''), attrs: `onclick="A.tcAdd('${c.id}')"` })).join('') : '<div class="empty small">カードがありません</div>';
  },
  tcAdd(id) {
    const t = S.tc, src = t.side === 'give' ? S.me.cards : t.their, sel = t[t.side].cards;
    if ((sel[id] || 0) >= (src[id] || 0)) return toast('これ以上選べません', 'err');
    sel[id] = (sel[id] || 0) + 1; A.tcRender();
  },
  tcRemove(key, id) { const sel = S.tc[key].cards; if (--sel[id] <= 0) delete sel[id]; A.tcRender(); },
  sendTrade: () => run(async () => {
    const t = S.tc;
    await api('/api/trades/propose', { to: t.to, give: t.give, want: t.want, msg: t.msg });
    closeModal(); S.tc = null; toast('トレードを提案しました！', 'ok');
    A.go('friends', 'trades');
  }),
  respondTrade: (id, accept) => run(async () => {
    if (accept) {
      const t = (S.trades || []).find((x) => x.id === id);
      const wantDeck = t && Object.keys(t.want.cards).some((cid) => S.me.deck.filter((x) => x === cid).length > (S.me.cards[cid] || 0) - t.want.cards[cid]);
      if (wantDeck && !confirm('出すカードの一部がデッキから外れます。承認しますか？')) return;
    }
    const r = await api('/api/trades/respond', { id, accept });
    if (r.failed) { setMe(r.me); renderPage(); return toast(r.failed, 'err'); }
    setMe(r);
    S.deck = null; toast(accept ? 'トレードが成立しました！' : 'トレードを断りました', accept ? 'ok' : ''); renderPage();
  }),
  cancelTrade: (id) => run(async () => { await api('/api/trades/cancel', { id }); toast('トレードを取り消しました'); renderPage(); }),
};
window.A = A;
window.S = S;
window.renderAuth = renderAuth;
window.toast = toast;

window.addEventListener('popstate', (e) => {
  if (!S.me) return;
  if ($('#modal-root').innerHTML) { closeModal(); }
  const page = (e.state && e.state.page) || 'home';
  S.page = page; renderChrome(); renderPage();
});

(async function boot() {
  if (!getToken()) return renderAuth();
  try {
    S.me = regCards(await api('/api/me'));
    const h = location.hash.slice(1);
    if (['home', 'cards', 'shop', 'market', 'friends', 'admin'].includes(h)) S.page = h;
    history.replaceState({ page: S.page }, '', '#' + S.page);
    startApp();
    if (S.me.gameId) A.resume();
  } catch (e) { renderAuth(); }
})();
