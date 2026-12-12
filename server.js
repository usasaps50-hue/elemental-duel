// カードゲーム サーバー（外部ライブラリ不要・Node.js 18以上）
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const CD = require('./shared/cards');
const { Game, GameError, cpuNextAction, makeCpuDeck } = require('./game');

const PORT = Number(process.env.PORT) || 3000;
const DATA_FILE = process.env.DATA_FILE || path.join(process.env.DATA_DIR || path.join(__dirname, 'data'), 'db.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

// ================= データ保存 =================
// SUPABASE_URL と SUPABASE_SERVICE_KEY があれば Supabase に、なければ data/db.json に保存する
const SB_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SB_KEY = process.env.SUPABASE_SERVICE_KEY || '';
const USE_SB = !!(SB_URL && SB_KEY);
const SB_ROW = process.env.SUPABASE_ROW_ID || 'main';
const sbHeaders = () => (SB_KEY.startsWith('sb_') ? { apikey: SB_KEY } : { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY });

let db = { users: {}, names: {}, sessions: {}, market: [], trades: [], seq: 1 };
const SESSION_MS = 60 * 864e5;

async function loadDb() {
  if (USE_SB) {
    // 読み込みに失敗したら起動しない（空のデータで上書きしてしまうのを防ぐ）
    const r = await fetch(`${SB_URL}/rest/v1/game_state?id=eq.${encodeURIComponent(SB_ROW)}&select=data`, { headers: sbHeaders() });
    if (!r.ok) throw new Error(`Supabase から読み込めません (${r.status}): ${await r.text()}`);
    const rows = await r.json();
    if (rows[0]) db = { ...db, ...rows[0].data };
    console.log(`💾 Supabase に保存します（ユーザー ${Object.keys(db.users).length} 人）`);
  } else {
    try { db = { ...db, ...JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) }; } catch (e) { /* 初回 */ }
    console.log(`💾 ${DATA_FILE} に保存します`);
  }
  // 60日以上前のログイン情報は削除
  Object.entries(db.sessions).forEach(([k, v]) => { if (Date.now() - v.at > SESSION_MS) delete db.sessions[k]; });
}

let saveTimer = null, writing = null, dirty = false;
async function writeRemote() {
  if (writing) { dirty = true; return writing; }
  writing = (async () => {
    do {
      dirty = false;
      try {
        const r = await fetch(`${SB_URL}/rest/v1/game_state`, {
          method: 'POST',
          headers: { ...sbHeaders(), 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify({ id: SB_ROW, data: db, updated_at: new Date().toISOString() }),
        });
        if (!r.ok) { console.error('Supabase への保存に失敗', r.status, await r.text()); dirty = true; await new Promise((ok) => setTimeout(ok, 3000)); }
      } catch (e) { console.error('Supabase への保存に失敗', e.message); dirty = true; await new Promise((ok) => setTimeout(ok, 3000)); }
    } while (dirty);
  })();
  try { await writing; } finally { writing = null; }
}
function writeNow() {
  clearTimeout(saveTimer); saveTimer = null;
  if (USE_SB) return writeRemote();
  const tmp = DATA_FILE + '.tmp';
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, DATA_FILE);
}
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(writeNow, USE_SB ? 1000 : 300);
}
// サーバー停止・再起動のときに必ず保存する
let stopping = false;
['SIGTERM', 'SIGINT'].forEach((sig) => process.on(sig, async () => {
  if (stopping) return; stopping = true;
  try { await Promise.race([writeNow(), new Promise((ok) => setTimeout(ok, 8000))]); } catch (e) { console.error(e); }
  process.exit(0);
}));
const nextId = (p) => p + (db.seq++).toString(36);

class ApiError extends Error { constructor(msg, code = 400) { super(msg); this.code = code; } }
const fail = (m, c) => { throw new ApiError(m, c); };

// ================= ユーザー =================
function hashPass(pass, salt) { return crypto.scryptSync(pass, salt, 32).toString('hex'); }

function newUser(name, pass) {
  const salt = crypto.randomBytes(16).toString('hex');
  const cards = {};
  CD.CARDS.filter((c) => c.rarity === 'N').forEach((c) => (cards[c.id] = 2));
  const starter = ['f1', 'f2', 'f3', 'w1', 'w2', 'w3', 'l1', 'l2', 'l3', 'd2'];
  const deck = [];
  starter.forEach((id) => deck.push(id, id));
  return {
    id: nextId('u'), name, salt, pass: hashPass(pass, salt), createdAt: Date.now(),
    coins: 500, xp: 0, wins: 0, losses: 0, rating: 1000,
    cards, deck, favorites: ['f2', 'w2', 'l2'], title: 'rookie', avatar: CD.AVATARS[Math.floor(Math.random() * 8)], bio: '',
    friends: [], reqIn: [], reqOut: [],
    stats: { sales: 0, trades: 0, packs: 0, everUR: false },
    history: [], lastDaily: '',
  };
}

const userById = (id) => db.users[id];
const userByName = (name) => db.users[db.names[String(name || '').toLowerCase()]];

function unlockedTitles(u) {
  const lv = CD.levelInfo(u.xp).level;
  const uniq = Object.keys(u.cards).filter((k) => u.cards[k] > 0).length;
  const ok = {
    rookie: true, win1: u.wins >= 1, win10: u.wins >= 10, win50: u.wins >= 50,
    level5: lv >= 5, level10: lv >= 10, collector: uniq >= 20, complete: uniq >= CD.CARDS.length,
    lucky: u.stats.everUR, merchant: u.stats.sales >= 3, trader: u.stats.trades >= 3,
    social: u.friends.length >= 5, rate1200: u.rating >= 1200,
  };
  return CD.TITLES.filter((t) => ok[t.id]).map((t) => t.id);
}

function uniqueCount(u) { return Object.keys(u.cards).filter((k) => u.cards[k] > 0).length; }

function publicProfile(u, viewer) {
  const lv = CD.levelInfo(u.xp);
  return {
    name: u.name, avatar: u.avatar, bio: u.bio, title: u.title, titleName: (CD.TITLE_MAP[u.title] || {}).name,
    level: lv.level, xp: lv.cur, xpNeed: lv.need, wins: u.wins, losses: u.losses, rating: u.rating,
    favorites: u.favorites, collection: uniqueCount(u), collectionTotal: CD.CARDS.length,
    titles: unlockedTitles(u), history: u.history.slice(0, 8), online: isOnline(u.id), inGame: !!userGame[u.id],
    friendCount: u.friends.length, createdAt: u.createdAt,
    isFriend: viewer ? viewer.friends.includes(u.id) : false, isMe: viewer ? viewer.id === u.id : false,
    cards: viewer && viewer.friends.includes(u.id) ? u.cards : undefined, // フレンドにはトレード用に所持カードを公開
  };
}

function meView(u) {
  const today = new Date().toISOString().slice(0, 10);
  return {
    ...publicProfile(u, u), id: u.id, coins: u.coins, cards: u.cards, deck: u.deck,
    dailyAvailable: u.lastDaily !== today, xpTotal: u.xp,
    counts: {
      friendReq: u.reqIn.length,
      trades: db.trades.filter((t) => t.status === 'pending' && t.to === u.id).length,
    },
    gameId: userGame[u.id] || null,
  };
}

function addCards(u, id, n) { u.cards[id] = (u.cards[id] || 0) + n; if (CD.CARD_MAP[id].rarity === 'UR') u.stats.everUR = true; }
function removeCards(u, id, n) {
  if ((u.cards[id] || 0) < n) return false;
  u.cards[id] -= n;
  if (!u.cards[id]) delete u.cards[id];
  // デッキが所持枚数を超えたら自動で外す
  const used = u.deck.filter((x) => x === id).length;
  let over = used - (u.cards[id] || 0);
  if (over > 0) { u.deck = u.deck.filter((x) => !(x === id && over-- > 0)); refillDeck(u); }
  return true;
}
// デッキが20枚未満になったら、所持カードから自動で補充する（対戦できない状態を防ぐ）
function refillDeck(u) {
  const cnt = {};
  u.deck.forEach((x) => (cnt[x] = (cnt[x] || 0) + 1));
  const pool = CD.CARDS.slice().sort((a, b) => a.cost - b.cost);
  for (const c of pool) {
    while (u.deck.length < CD.RULES.DECK_SIZE && (cnt[c.id] || 0) < Math.min(CD.maxCopies(c), u.cards[c.id] || 0)) {
      u.deck.push(c.id); cnt[c.id] = (cnt[c.id] || 0) + 1;
    }
  }
}

// ================= リアルタイム通知 (SSE) =================
const clients = new Map(); // userId -> Set<res>
const offlineTimers = new Map();
function isOnline(uid) { return clients.has(uid) && clients.get(uid).size > 0; }
function push(uid, event, data) {
  const set = clients.get(uid);
  if (!set) return;
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  set.forEach((res) => res.write(msg));
}
function notify(uid, text, extra) { push(uid, 'notify', { text, ...extra }); }
function refresh(uid) { const u = userById(uid); if (u) push(uid, 'me', meView(u)); }
function friendsPresence(u) { u.friends.forEach((fid) => push(fid, 'presence', { name: u.name, online: isOnline(u.id) })); }

setInterval(() => clients.forEach((set) => set.forEach((res) => res.write(': ping\n\n'))), 25000);

// ================= 対戦管理 =================
const games = new Map();
const userGame = {}; // userId -> gameId
let queue = []; // { userId, at }
const invites = new Map(); // id -> { from, to, at }

function deckFor(u) {
  if (u.deck.length < CD.RULES.DECK_SIZE) { refillDeck(u); save(); }
  const err = CD.validateDeck(u.deck, u.cards);
  if (err) fail('デッキが不完全です：' + err + '（カード画面で編集してください）');
  return u.deck.slice();
}
function playerFor(u) { return { userId: u.id, name: u.name, avatar: u.avatar, title: (CD.TITLE_MAP[u.title] || {}).name, rating: u.rating, deck: deckFor(u) }; }

function startGame(mode, a, b) {
  const g = new Game(nextId('g'), mode, a, b);
  games.set(g.id, g);
  g.players.forEach((p) => { if (!p.cpu) { userGame[p.userId] = g.id; queue = queue.filter((q) => q.userId !== p.userId); } });
  g.start();
  afterChange(g);
  g.players.forEach((p) => { if (!p.cpu) push(p.userId, 'match', { gameId: g.id }); });
  return g;
}

function broadcast(g) {
  g.seq++;
  g.players.forEach((p, i) => { if (!p.cpu) push(p.userId, 'game', g.view(i)); });
}

function afterChange(g) {
  if (g.winner !== null) { finish(g); return; }
  if (g.timerTurn !== g.turnNo) {
    clearTimeout(g.timer);
    g.timerTurn = g.turnNo;
    const turnNo = g.turnNo;
    g.timer = setTimeout(() => {
      if (g.turnNo === turnNo && g.winner === null) { try { g.endTurn(g.turn); } catch (e) {} afterChange(g); }
    }, g.turnEndsAt - Date.now() + 500);
  }
  broadcast(g);
  if (g.players[g.turn].cpu && !g.cpuBusy) runCpu(g);
}

function runCpu(g) {
  g.cpuBusy = true;
  setTimeout(() => {
    g.cpuBusy = false;
    if (g.winner !== null || !games.has(g.id) || !g.players[g.turn].cpu) return;
    const pi = g.turn;
    const act = cpuNextAction(g);
    try {
      if (act.type === 'play') g.play(pi, act.uid, act.target);
      else if (act.type === 'attack') g.attack(pi, act.uid, act.target);
      else g.endTurn(pi);
    } catch (e) { try { g.endTurn(pi); } catch (e2) {} }
    afterChange(g);
  }, 900);
}

function finish(g) {
  clearTimeout(g.timer);
  broadcast(g);
  games.delete(g.id);
  const [p0, p1] = g.players;
  g.players.forEach((p, i) => {
    if (p.cpu) return;
    delete userGame[p.userId];
    const u = userById(p.userId);
    if (!u) return;
    const opp = g.players[1 - i];
    const result = g.winner === 'draw' ? 'draw' : g.winner === i ? 'win' : 'lose';
    let coins = 0, xp = 0, rate = 0;
    if (g.mode === 'cpu') { coins = result === 'win' ? 30 : 10; xp = result === 'win' ? 50 : 20; }
    else { coins = result === 'win' ? 60 : 20; xp = result === 'win' ? 100 : 40; }
    if (g.mode === 'rank' && result !== 'draw') {
      const exp = 1 / (1 + Math.pow(10, (opp.rating - u.rating) / 400));
      rate = Math.round(32 * ((result === 'win' ? 1 : 0) - exp));
      u.rating = Math.max(0, u.rating + rate);
    }
    if (g.surrenderedBy === i && g.turnNo < 8) { coins = 0; xp = 0; } // 序盤の降参は報酬なし（報酬稼ぎ防止）
    if (result === 'win') u.wins++; else if (result === 'lose') u.losses++;
    const before = CD.levelInfo(u.xp).level;
    u.coins += coins; u.xp += xp;
    const after = CD.levelInfo(u.xp).level;
    if (after > before) u.coins += 100 * (after - before);
    u.history.unshift({ opp: opp.name, oppAvatar: opp.avatar, result, mode: g.mode, at: Date.now() });
    u.history = u.history.slice(0, 20);
    push(u.id, 'gameover', { result, coins, xp, rate, levelUp: after > before ? after : 0, reason: g.endReason });
    refresh(u.id);
  });
  save();
  void p0; void p1;
}

function matchmake() {
  while (queue.length >= 2) {
    const a = queue.shift(), b = queue.shift();
    const ua = userById(a.userId), ub = userById(b.userId);
    try { startGame('rank', playerFor(ua), playerFor(ub)); }
    catch (e) { [a, b].forEach((q) => notify(q.userId, '対戦を開始できませんでした')); }
  }
}

function currentGame(u) {
  const g = games.get(userGame[u.id]);
  if (!g) fail('対戦中ではありません');
  const pi = g.players.findIndex((p) => p.userId === u.id);
  return { g, pi };
}

// ================= API =================
const routes = {};
const on = (method, p, fn, auth = true) => (routes[method + ' ' + p] = { fn, auth });

const nameOk = (s) => typeof s === 'string' && /^[\p{L}\p{N}_\-ー・]{2,12}$/u.test(s);
const int = (v, min, max) => { const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) return null; return n; };

const isHttps = (req) => req.headers['x-forwarded-proto'] === 'https';
function setSession(req, res, u) {
  const sid = crypto.randomBytes(24).toString('hex');
  db.sessions[sid] = { userId: u.id, at: Date.now() };
  save();
  res.setHeader('Set-Cookie', `sid=${sid}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_MS / 1000}${isHttps(req) ? '; Secure' : ''}`);
}

// ログイン・登録の試行回数制限（パスワード総当たり・大量登録の防止）
const attempts = new Map();
function clientIp(req) { const xff = String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean); return xff.length ? xff[xff.length - 1] : req.socket.remoteAddress || ''; }
function limit(req, key, max, windowMs) {
  const k = key + ':' + clientIp(req), now = Date.now();
  const list = (attempts.get(k) || []).filter((t) => now - t < windowMs);
  if (list.length >= max) fail('試行回数が多すぎます。しばらく待ってからもう一度お試しください', 429);
  list.push(now); attempts.set(k, list);
}
setInterval(() => { const now = Date.now(); attempts.forEach((v, k) => { if (!v.some((t) => now - t < 3600e3)) attempts.delete(k); }); }, 600e3);

on('POST', '/api/register', ({ req, body, res }) => {
  limit(req, 'register', 5, 3600e3);
  const { name, pass } = body;
  if (!nameOk(name)) fail('名前は2〜12文字（記号は _ - ー ・ のみ）にしてください');
  if (typeof pass !== 'string' || pass.length < 6 || pass.length > 64) fail('パスワードは6文字以上にしてください');
  if (userByName(name)) fail('その名前はすでに使われています');
  const u = newUser(name, pass);
  db.users[u.id] = u;
  db.names[name.toLowerCase()] = u.id;
  setSession(req, res, u);
  return meView(u);
}, false);

on('POST', '/api/login', ({ req, body, res }) => {
  limit(req, 'login', 10, 600e3);
  const u = userByName(body.name);
  if (!u || typeof body.pass !== 'string') fail('名前かパスワードが違います');
  const h = hashPass(body.pass, u.salt);
  if (!crypto.timingSafeEqual(Buffer.from(h, 'hex'), Buffer.from(u.pass, 'hex'))) fail('名前かパスワードが違います');
  setSession(req, res, u);
  return meView(u);
}, false);

on('POST', '/api/logout', ({ sid, res }) => {
  delete db.sessions[sid]; save();
  res.setHeader('Set-Cookie', 'sid=; Path=/; Max-Age=0');
  return { ok: true };
});

on('GET', '/api/me', ({ user }) => meView(user));

on('POST', '/api/daily', ({ user }) => {
  const today = new Date().toISOString().slice(0, 10);
  if (user.lastDaily === today) fail('今日のボーナスは受け取り済みです');
  user.lastDaily = today; user.coins += 100; save();
  return { coins: 100, me: meView(user) };
});

// ---- パック ----
function rollRarity(minSR) {
  const r = Math.random() * 100;
  if (minSR) return r < 12 ? 'UR' : 'SR';
  if (r < 1) return 'UR';
  if (r < 8) return 'SR';
  if (r < 30) return 'R';
  return 'N';
}
on('POST', '/api/pack', ({ user, body }) => {
  const pack = CD.RULES.PACKS[body.type];
  if (!pack) fail('パックが見つかりません');
  if (user.coins < pack.price) fail('コインが足りません');
  user.coins -= pack.price;
  const got = [];
  for (let i = 0; i < pack.count; i++) {
    const rar = rollRarity(body.type === 'premium' && i === pack.count - 1);
    const pool = CD.CARDS.filter((c) => c.rarity === rar);
    const c = pool[Math.floor(Math.random() * pool.length)];
    got.push({ id: c.id, isNew: !user.cards[c.id] });
    addCards(user, c.id, 1);
  }
  user.stats.packs++;
  save();
  return { cards: got, me: meView(user) };
});

// ---- デッキ・プロフィール ----
on('POST', '/api/deck', ({ user, body }) => {
  const err = CD.validateDeck(body.deck, user.cards);
  if (err) fail(err);
  user.deck = body.deck.slice(); save();
  return meView(user);
});

on('POST', '/api/profile', ({ user, body }) => {
  if (body.bio !== undefined) { if (typeof body.bio !== 'string' || body.bio.length > 80) fail('ひとことは80文字までです'); user.bio = body.bio; }
  if (body.avatar !== undefined) { if (!CD.AVATARS.includes(body.avatar)) fail('アバターが不正です'); user.avatar = body.avatar; }
  if (body.title !== undefined) { if (!unlockedTitles(user).includes(body.title)) fail('その称号はまだ獲得していません'); user.title = body.title; }
  if (body.favorites !== undefined) {
    if (!Array.isArray(body.favorites) || body.favorites.length > 3) fail('お気に入りは3枚までです');
    if (body.favorites.some((id) => !CD.CARD_MAP[id] || !user.cards[id])) fail('持っていないカードは選べません');
    user.favorites = [...new Set(body.favorites)];
  }
  save();
  return meView(user);
});

on('GET', '/api/user', ({ user, query }) => {
  const u = userByName(query.name);
  if (!u) fail('ユーザーが見つかりません', 404);
  return publicProfile(u, user);
});

// ---- フレンド ----
function friendList(u) {
  const card = (id) => { const f = userById(id); return f && { name: f.name, avatar: f.avatar, level: CD.levelInfo(f.xp).level, titleName: (CD.TITLE_MAP[f.title] || {}).name, online: isOnline(f.id), inGame: !!userGame[f.id] }; };
  return {
    friends: u.friends.map(card).filter(Boolean).sort((a, b) => b.online - a.online),
    incoming: u.reqIn.map(card).filter(Boolean),
    outgoing: u.reqOut.map(card).filter(Boolean),
  };
}
function makeFriends(a, b) {
  a.reqIn = a.reqIn.filter((x) => x !== b.id); a.reqOut = a.reqOut.filter((x) => x !== b.id);
  b.reqIn = b.reqIn.filter((x) => x !== a.id); b.reqOut = b.reqOut.filter((x) => x !== a.id);
  if (!a.friends.includes(b.id)) a.friends.push(b.id);
  if (!b.friends.includes(a.id)) b.friends.push(a.id);
}
on('GET', '/api/friends', ({ user }) => friendList(user));
on('GET', '/api/users/search', ({ user, query }) => {
  const q = String(query.q || '').toLowerCase().trim();
  if (!q) return [];
  return Object.values(db.users)
    .filter((u) => u.id !== user.id && u.name.toLowerCase().includes(q)).slice(0, 15)
    .map((u) => ({ name: u.name, avatar: u.avatar, level: CD.levelInfo(u.xp).level, online: isOnline(u.id), isFriend: user.friends.includes(u.id), requested: user.reqOut.includes(u.id) }));
});
on('POST', '/api/friends/request', ({ user, body }) => {
  const t = userByName(body.name);
  if (!t) fail('ユーザーが見つかりません');
  if (t.id === user.id) fail('自分には申請できません');
  if (user.friends.includes(t.id)) fail('すでにフレンドです');
  if (user.friends.length >= 50) fail('フレンドは50人までです');
  if (user.reqIn.includes(t.id)) { makeFriends(user, t); notify(t.id, `${user.name} とフレンドになりました！`); refresh(t.id); save(); return friendList(user); }
  if (!user.reqOut.includes(t.id)) { user.reqOut.push(t.id); t.reqIn.push(user.id); }
  notify(t.id, `${user.name} からフレンド申請が届きました`, { go: 'friends' }); refresh(t.id); save();
  return friendList(user);
});
on('POST', '/api/friends/respond', ({ user, body }) => {
  const t = userByName(body.name);
  if (!t || !user.reqIn.includes(t.id)) fail('申請が見つかりません');
  if (body.accept) { makeFriends(user, t); notify(t.id, `${user.name} がフレンド申請を承認しました！`); }
  else { user.reqIn = user.reqIn.filter((x) => x !== t.id); t.reqOut = t.reqOut.filter((x) => x !== user.id); }
  refresh(t.id); save();
  return friendList(user);
});
on('POST', '/api/friends/remove', ({ user, body }) => {
  const t = userByName(body.name);
  if (!t) fail('ユーザーが見つかりません');
  user.friends = user.friends.filter((x) => x !== t.id); t.friends = t.friends.filter((x) => x !== user.id);
  user.reqOut = user.reqOut.filter((x) => x !== t.id); t.reqIn = t.reqIn.filter((x) => x !== user.id);
  save();
  return friendList(user);
});

// ---- マーケット ----
function listingView(l, viewer) {
  const s = userById(l.sellerId);
  return { id: l.id, cardId: l.cardId, price: l.price, at: l.at, seller: s ? s.name : '?', sellerAvatar: s ? s.avatar : '', mine: l.sellerId === viewer.id };
}
on('GET', '/api/market', ({ user, query }) => {
  let list = db.market;
  if (query.mine === '1') list = list.filter((l) => l.sellerId === user.id);
  if (query.card) list = list.filter((l) => l.cardId === query.card);
  const q = String(query.q || '').trim();
  if (q) list = list.filter((l) => CD.CARD_MAP[l.cardId].name.includes(q));
  if (query.el) list = list.filter((l) => CD.CARD_MAP[l.cardId].el === query.el);
  if (query.rarity) list = list.filter((l) => CD.CARD_MAP[l.cardId].rarity === query.rarity);
  list = list.slice();
  if (query.sort === 'cheap') list.sort((a, b) => a.price - b.price);
  else if (query.sort === 'expensive') list.sort((a, b) => b.price - a.price);
  else list.sort((a, b) => b.at - a.at);
  return list.slice(0, 100).map((l) => listingView(l, user));
});
on('GET', '/api/market/prices', () => {
  const lowest = {};
  db.market.forEach((l) => { if (!lowest[l.cardId] || l.price < lowest[l.cardId]) lowest[l.cardId] = l.price; });
  return lowest;
});
on('POST', '/api/market/sell', ({ user, body }) => {
  const card = CD.CARD_MAP[body.cardId];
  const price = int(body.price, 1, 999999);
  if (!card) fail('カードが見つかりません');
  if (price === null) fail('価格は1〜999999コインの整数で入力してください');
  if (db.market.filter((l) => l.sellerId === user.id).length >= 20) fail('出品は20件までです');
  if (!removeCards(user, card.id, 1)) fail('そのカードを持っていません');
  user.favorites = user.favorites.filter((id) => user.cards[id]);
  db.market.push({ id: nextId('m'), sellerId: user.id, cardId: card.id, price, at: Date.now() });
  save();
  return meView(user);
});
on('POST', '/api/market/buy', ({ user, body }) => {
  const l = db.market.find((x) => x.id === body.id);
  if (!l) fail('この出品はもうありません');
  if (l.sellerId === user.id) fail('自分の出品は買えません');
  if (user.coins < l.price) fail('コインが足りません');
  const seller = userById(l.sellerId);
  db.market = db.market.filter((x) => x !== l);
  user.coins -= l.price;
  addCards(user, l.cardId, 1);
  if (seller) {
    seller.coins += l.price; seller.stats.sales++;
    notify(seller.id, `「${CD.CARD_MAP[l.cardId].name}」が ${l.price} コインで売れました！`, { go: 'market' });
    refresh(seller.id);
  }
  save();
  return meView(user);
});
on('POST', '/api/market/cancel', ({ user, body }) => {
  const l = db.market.find((x) => x.id === body.id && x.sellerId === user.id);
  if (!l) fail('出品が見つかりません');
  db.market = db.market.filter((x) => x !== l);
  addCards(user, l.cardId, 1);
  save();
  return meView(user);
});

// ---- トレード ----
function cleanItems(x) {
  const out = { cards: {}, coins: 0 };
  if (!x || typeof x !== 'object') return out;
  out.coins = int(x.coins || 0, 0, 999999);
  if (out.coins === null) fail('コインの数が不正です');
  Object.entries(x.cards || {}).forEach(([id, n]) => {
    const k = int(n, 0, 99);
    if (!CD.CARD_MAP[id] || k === null) fail('カードの指定が不正です');
    if (k > 0) out.cards[id] = k;
  });
  return out;
}
function hasItems(u, items) {
  if (u.coins < items.coins) return false;
  return Object.entries(items.cards).every(([id, n]) => (u.cards[id] || 0) >= n);
}
function moveItems(from, to, items) {
  from.coins -= items.coins; to.coins += items.coins;
  Object.entries(items.cards).forEach(([id, n]) => { removeCards(from, id, n); addCards(to, id, n); });
  from.favorites = from.favorites.filter((id) => from.cards[id]);
}
function tradeView(t, viewer) {
  const f = userById(t.from), to = userById(t.to);
  return { ...t, fromName: f && f.name, fromAvatar: f && f.avatar, toName: to && to.name, toAvatar: to && to.avatar, incoming: t.to === viewer.id };
}
on('GET', '/api/trades', ({ user }) => db.trades
  .filter((t) => (t.from === user.id || t.to === user.id) && (t.status === 'pending' || Date.now() - t.at < 7 * 864e5))
  .sort((a, b) => b.at - a.at).slice(0, 40).map((t) => tradeView(t, user)));
on('POST', '/api/trades/propose', ({ user, body }) => {
  const to = userByName(body.to);
  if (!to || !user.friends.includes(to.id)) fail('トレードはフレンドとだけできます');
  const give = cleanItems(body.give), want = cleanItems(body.want);
  if (!Object.keys(give.cards).length && !Object.keys(want.cards).length) fail('カードを1枚以上選んでください');
  if (!hasItems(user, give)) fail('出すカードかコインが足りません');
  if (!hasItems(to, want)) fail('相手がそのカードを持っていません');
  if (db.trades.filter((t) => t.from === user.id && t.status === 'pending').length >= 10) fail('保留中のトレードが多すぎます');
  const msg = typeof body.msg === 'string' ? body.msg.slice(0, 60) : '';
  const t = { id: nextId('t'), from: user.id, to: to.id, give, want, msg, status: 'pending', at: Date.now() };
  db.trades.push(t);
  notify(to.id, `${user.name} からトレードの提案が届きました`, { go: 'trades' }); refresh(to.id); save();
  return tradeView(t, user);
});
on('POST', '/api/trades/respond', ({ user, body }) => {
  const t = db.trades.find((x) => x.id === body.id && x.to === user.id && x.status === 'pending');
  if (!t) fail('トレードが見つかりません');
  const from = userById(t.from);
  if (!body.accept) {
    t.status = 'declined'; t.at = Date.now();
    notify(from.id, `${user.name} がトレードを断りました`, { go: 'trades' });
  } else {
    if (!hasItems(from, t.give)) { t.status = 'failed'; save(); fail('相手が出すカードを持っていないため成立しませんでした'); }
    if (!hasItems(user, t.want)) fail('あなたが出すカードかコインが足りません');
    moveItems(from, user, t.give); moveItems(user, from, t.want);
    from.stats.trades++; user.stats.trades++;
    t.status = 'done'; t.at = Date.now();
    notify(from.id, `${user.name} とのトレードが成立しました！`, { go: 'trades' });
  }
  refresh(from.id); save();
  return meView(user);
});
on('POST', '/api/trades/cancel', ({ user, body }) => {
  const t = db.trades.find((x) => x.id === body.id && x.from === user.id && x.status === 'pending');
  if (!t) fail('トレードが見つかりません');
  t.status = 'canceled'; t.at = Date.now(); refresh(t.to); save();
  return { ok: true };
});

// ---- 対戦 ----
on('POST', '/api/match/queue', ({ user }) => {
  if (userGame[user.id]) fail('すでに対戦中です');
  deckFor(user);
  if (!queue.some((q) => q.userId === user.id)) queue.push({ userId: user.id, at: Date.now() });
  matchmake();
  return { queued: !userGame[user.id], waiting: queue.length };
});
on('POST', '/api/match/cancel', ({ user }) => { queue = queue.filter((q) => q.userId !== user.id); return { ok: true }; });
on('POST', '/api/match/cpu', ({ user, body }) => {
  if (userGame[user.id]) fail('すでに対戦中です');
  const cpuNames = ['見習いCPU', '熟練CPU', '達人CPU'];
  const lv = int(body.level || 0, 0, 2) || 0;
  const g = startGame('cpu', playerFor(user), { userId: 'cpu', cpu: true, name: cpuNames[lv], avatar: '🤖', title: 'コンピューター', deck: makeCpuDeck() });
  return { gameId: g.id };
});
on('POST', '/api/match/invite', ({ user, body }) => {
  const t = userByName(body.name);
  if (!t || !user.friends.includes(t.id)) fail('フレンドを選んでください');
  if (!isOnline(t.id)) fail('相手はオフラインです');
  if (userGame[t.id]) fail('相手は対戦中です');
  deckFor(user);
  const id = nextId('i');
  invites.set(id, { from: user.id, to: t.id, at: Date.now() });
  push(t.id, 'invite', { id, from: user.name, avatar: user.avatar });
  return { id };
});
on('POST', '/api/match/respond', ({ user, body }) => {
  const inv = invites.get(body.id);
  if (!inv || inv.to !== user.id || Date.now() - inv.at > 60000) { invites.delete(body.id); fail('招待の期限が切れました'); }
  invites.delete(body.id);
  const from = userById(inv.from);
  if (!body.accept) { notify(from.id, `${user.name} は対戦招待を断りました`, { inviteDeclined: true }); return { ok: true }; }
  if (userGame[from.id] || userGame[user.id]) fail('どちらかがすでに対戦中です');
  const g = startGame('friend', playerFor(from), playerFor(user));
  return { gameId: g.id };
});
on('POST', '/api/match/invite-cancel', ({ user, body }) => {
  const inv = invites.get(body.id);
  if (inv && inv.from === user.id) { invites.delete(body.id); push(inv.to, 'invite-cancel', { id: body.id }); }
  return { ok: true };
});

on('GET', '/api/game', ({ user }) => { const { g, pi } = currentGame(user); return g.view(pi); });
on('POST', '/api/game/action', ({ user, body }) => {
  const { g, pi } = currentGame(user);
  try {
    if (body.type === 'play') g.play(pi, body.uid, body.target);
    else if (body.type === 'attack') g.attack(pi, body.uid, body.target);
    else if (body.type === 'end') g.endTurn(pi);
    else if (body.type === 'surrender') g.surrender(pi);
    else fail('不明な操作です');
  } catch (e) {
    if (e instanceof GameError) fail(e.message);
    throw e;
  }
  afterChange(g);
  return { ok: true };
});

// ================= HTTP サーバー =================
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((p) => { const i = p.indexOf('='); if (i > 0) out[p.slice(0, i).trim()] = p.slice(i + 1).trim(); });
  return out;
}

function serveStatic(req, res, pathname) {
  let file;
  if (pathname === '/shared/cards.js') file = path.join(__dirname, 'shared', 'cards.js');
  else {
    const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
    file = path.join(PUBLIC_DIR, rel);
    if (!file.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end(); }
  }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  if (url.pathname === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
  const sid = parseCookies(req).sid;
  const sess = sid && db.sessions[sid];
  const user = sess && userById(sess.userId);

  if (url.pathname === '/api/events') {
    if (!user) { res.writeHead(401); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 2000\n\n');
    const wasOnline = isOnline(user.id);
    if (!clients.has(user.id)) clients.set(user.id, new Set());
    clients.get(user.id).add(res);
    clearTimeout(offlineTimers.get(user.id));
    if (!wasOnline) friendsPresence(user);
    const g = games.get(userGame[user.id]);
    if (g) res.write(`event: game\ndata: ${JSON.stringify(g.view(g.players.findIndex((p) => p.userId === user.id)))}\n\n`);
    req.on('close', () => {
      const set = clients.get(user.id);
      if (set) { set.delete(res); if (!set.size) clients.delete(user.id); }
      if (!isOnline(user.id)) {
        // クラウドでは接続が定期的に張り直されるので、少し待ってから待ち行列から外す
        setTimeout(() => { if (!isOnline(user.id)) queue = queue.filter((q) => q.userId !== user.id); }, 10000);
        offlineTimers.set(user.id, setTimeout(() => {
          if (isOnline(user.id)) return;
          friendsPresence(user);
          const gg = games.get(userGame[user.id]);
          if (gg && gg.winner === null) { gg.surrender(gg.players.findIndex((p) => p.userId === user.id)); gg.endReason = `${user.name} の接続が切れました`; afterChange(gg); }
        }, 60000));
      }
    });
    return;
  }

  if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, url.pathname);

  const route = routes[req.method + ' ' + url.pathname];
  const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
  if (!route) return send(404, { error: 'Not found' });
  if (route.auth && !user) return send(401, { error: 'ログインしてください' });

  let raw = '';
  req.on('data', (c) => { raw += c; if (raw.length > 100000) req.destroy(); });
  req.on('end', () => {
    let body = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch (e) { return send(400, { error: '不正なリクエストです' }); }
    try {
      const out = route.fn({ req, res, body, user, sid, query: Object.fromEntries(url.searchParams) });
      send(200, out);
    } catch (e) {
      if (e instanceof ApiError) send(e.code, { error: e.message });
      else { console.error(e); send(500, { error: 'サーバーエラーが発生しました' }); }
    }
  });
});

loadDb().then(() => server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n🃏 エレメンタル・デュエル サーバー起動！`);
  console.log(`  このPC:        http://localhost:${PORT}`);
  Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal)
    .forEach((i) => console.log(`  スマホ(同じWi-Fi): http://${i.address}:${PORT}`));
  console.log('');
})).catch((e) => { console.error('起動できませんでした:', e.message); process.exit(1); });
