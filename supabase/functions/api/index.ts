// @ts-nocheck
// エレメンタル・デュエル API（Supabase Edge Function）
// 画面（GitHub Pages）からのリクエストを受けて、すべてのルール判定・保存をここで行う。
// リアルタイム通知は Supabase Realtime の Broadcast で各プレイヤー専用チャンネルに送る。
import postgres from 'npm:postgres@3.4.5';
import '../_shared/cards.js';
import { Game, GameError, cpuNextAction, makeCpuDeck, setupTutorial, tutorialCpuAction } from '../_shared/game.js';

const CD = globalThis.CardData;
const sql = postgres(Deno.env.get('SUPABASE_DB_URL'), { prepare: false, max: 4, idle_timeout: 20, connect_timeout: 10 });

// ================= テーブル作成（初回だけ実行される） =================
const SCHEMA = `
create table if not exists ed_users (id text primary key, name_lower text unique not null, data jsonb not null,
  last_seen timestamptz not null default now(), created_at timestamptz not null default now());
create table if not exists ed_sessions (token text primary key, user_id text not null references ed_users(id) on delete cascade,
  created_at timestamptz not null default now());
create index if not exists ed_sessions_user on ed_sessions(user_id);
create table if not exists ed_market (id text primary key, seller_id text not null, card_id text not null, price int not null,
  created_at timestamptz not null default now());
create index if not exists ed_market_seller on ed_market(seller_id);
create table if not exists ed_trades (id text primary key, from_id text not null, to_id text not null, give jsonb not null,
  want jsonb not null, msg text not null default '', status text not null default 'pending',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create index if not exists ed_trades_to on ed_trades(to_id, status);
create index if not exists ed_trades_from on ed_trades(from_id, status);
create table if not exists ed_games (id text primary key, state jsonb not null, active boolean not null default true,
  updated_at timestamptz not null default now());
create table if not exists ed_queue (user_id text primary key, at timestamptz not null default now());
create table if not exists ed_invites (id text primary key, from_id text not null, to_id text not null,
  created_at timestamptz not null default now());
create table if not exists ed_attempts (key text not null, at timestamptz not null default now());
create index if not exists ed_attempts_key on ed_attempts(key, at);
create table if not exists ed_cards (id text primary key, data jsonb not null, created_by text, created_at timestamptz not null default now());
do $$ declare t text; begin
  foreach t in array array['ed_users','ed_sessions','ed_market','ed_trades','ed_games','ed_queue','ed_invites','ed_attempts','ed_cards'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;
`;
let ready = null;
function migrate() {
  if (!ready) ready = sql.begin(async (t) => { await t`select pg_advisory_xact_lock(81723)`; await t.unsafe(SCHEMA); }).catch((e) => { ready = null; throw e; });
  return ready;
}

// ================= 管理者が作ったカード =================
let customList = [];
async function loadCustom(t) {
  const r = await t`select data from ed_cards order by created_at`;
  customList = r.map((x) => x.data);
  CD.registerCustom(customList);
}

// ================= 共通 =================
class ApiError extends Error { constructor(msg, code = 400) { super(msg); this.code = code; } }
const fail = (m, c) => { throw new ApiError(m, c); };
const rid = (p) => p + crypto.randomUUID().replace(/-/g, '').slice(0, 12);
const randHex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const int = (v, min, max) => { const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) return null; return n; };
const nameOk = (s) => typeof s === 'string' && /^[\p{L}\p{N}_\-ー・]{2,12}$/u.test(s);
const today = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); // 日本時間の日付
const ONLINE_MS = 70000;

async function hashPass(pass, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 100000 }, key, 256);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function safeEq(a, b) { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }

// ================= ユーザー =================
function newUser(name, salt, pass) {
  const cards = {};
  CD.CARDS.filter((c) => c.rarity === 'N').forEach((c) => (cards[c.id] = 2));
  const deck = [];
  ['f1', 'f2', 'f3', 'w1', 'w2', 'w3', 'l1', 'l2', 'l3', 'd2'].forEach((id) => deck.push(id, id));
  return {
    id: rid('u'), name, salt, pass, chan: randHex(16), createdAt: Date.now(),
    coins: 500, xp: 0, wins: 0, losses: 0, rating: 1000,
    cards, deck, favorites: ['f2', 'w2', 'l2'], title: 'rookie', avatar: CD.AVATARS[Math.floor(Math.random() * 8)], bio: '',
    friends: [], reqIn: [], reqOut: [], stats: { sales: 0, trades: 0, packs: 0, everUR: false },
    history: [], lastDaily: '', gameId: null, tut: 'start',
  };
}
async function getUsers(t, ids, lock) {
  ids = [...new Set(ids.filter(Boolean))].sort();
  if (!ids.length) return {};
  const rows = lock
    ? await t`select id, data, last_seen from ed_users where id in ${t(ids)} order by id for update`
    : await t`select id, data, last_seen from ed_users where id in ${t(ids)}`;
  const m = {};
  rows.forEach((r) => { r.data._seen = new Date(r.last_seen).getTime(); m[r.id] = r.data; });
  return m;
}
async function getUser(t, id, lock) { return (await getUsers(t, [id], lock))[id] || null; }
async function userByName(t, name, lock) {
  const r = await t`select id from ed_users where name_lower = ${String(name || '').toLowerCase()}`;
  return r[0] ? getUser(t, r[0].id, lock) : null;
}
async function putUser(t, u) { const { _seen, ...data } = u; await t`update ed_users set data = ${t.json(data)} where id = ${u.id}`; }
const isOnline = (u) => u && Date.now() - (u._seen || 0) < ONLINE_MS;

function unlockedTitles(u) {
  const lv = CD.levelInfo(u.xp).level;
  const uniq = uniqueCount(u);
  const ok = {
    rookie: true, win1: u.wins >= 1, win10: u.wins >= 10, win50: u.wins >= 50, level5: lv >= 5, level10: lv >= 10,
    collector: uniq >= 20, complete: CD.CARDS.slice(0, CD.BASE_COUNT).every((c) => u.cards[c.id]), lucky: u.stats.everUR, merchant: u.stats.sales >= 3,
    trader: u.stats.trades >= 3, social: u.friends.length >= 5, rate1200: u.rating >= 1200,
  };
  return CD.TITLES.filter((x) => ok[x.id]).map((x) => x.id);
}
const uniqueCount = (u) => Object.keys(u.cards).filter((k) => u.cards[k] > 0).length;

function publicProfile(u, viewer) {
  const lv = CD.levelInfo(u.xp);
  const friend = viewer ? viewer.friends.includes(u.id) : false;
  return {
    name: u.name, avatar: u.avatar, bio: u.bio, title: u.title, titleName: (CD.TITLE_MAP[u.title] || {}).name,
    level: lv.level, xp: lv.cur, xpNeed: lv.need, wins: u.wins, losses: u.losses, rating: u.rating,
    favorites: u.favorites, collection: CD.CARDS.slice(0, CD.BASE_COUNT).filter((c) => u.cards[c.id]).length, collectionTotal: CD.BASE_COUNT, titles: unlockedTitles(u),
    history: u.history.slice(0, 8), online: viewer && viewer.id === u.id ? true : isOnline(u), inGame: !!u.gameId,
    friendCount: u.friends.length, createdAt: u.createdAt, isFriend: friend, isMe: viewer ? viewer.id === u.id : false,
    cards: friend ? u.cards : undefined,
  };
}
async function meView(t, u) {
  const tr = await t`select count(*)::int as n from ed_trades where to_id = ${u.id} and status = 'pending'`;
  return {
    ...publicProfile(u, u), id: u.id, chan: u.chan, coins: u.coins, cards: u.cards, deck: u.deck,
    dailyAvailable: u.lastDaily !== today(), xpTotal: u.xp,
    counts: { friendReq: u.reqIn.length, trades: tr[0].n }, gameId: u.gameId || null,
    tut: u.tut || 'start', tutPack: !!u.tutPack, admin: !!u.admin, customCards: customList,
  };
}

function addCards(u, id, n) { u.cards[id] = (u.cards[id] || 0) + n; if (CD.CARD_MAP[id].rarity === 'UR') u.stats.everUR = true; }
function removeCards(u, id, n) {
  if ((u.cards[id] || 0) < n) return false;
  u.cards[id] -= n;
  if (!u.cards[id]) delete u.cards[id];
  const used = u.deck.filter((x) => x === id).length;
  let over = used - (u.cards[id] || 0);
  if (over > 0) { u.deck = u.deck.filter((x) => !(x === id && over-- > 0)); refillDeck(u); }
  u.favorites = u.favorites.filter((f) => u.cards[f]);
  return true;
}
function refillDeck(u) {
  const cnt = {};
  u.deck.forEach((x) => (cnt[x] = (cnt[x] || 0) + 1));
  for (const c of CD.CARDS.slice().sort((a, b) => a.cost - b.cost)) {
    while (u.deck.length < CD.RULES.DECK_SIZE && (cnt[c.id] || 0) < Math.min(CD.maxCopies(c), u.cards[c.id] || 0)) { u.deck.push(c.id); cnt[c.id] = (cnt[c.id] || 0) + 1; }
  }
}

// ================= リアルタイム通知 =================
async function push(t, u, event, data) { if (u && u.chan) await t`select realtime.send(${t.json(data)}, ${event}, ${'ed:' + u.chan}, false)`; }
async function pushId(t, id, event, data) {
  await t`select realtime.send(${t.json(data)}, ${event}, 'ed:' || (data->>'chan'), false) from ed_users where id = ${id}`;
}
const notify = (t, id, text, extra) => pushId(t, id, 'notify', { text, ...extra });
async function refresh(t, id) { const u = await getUser(t, id); if (u) await push(t, u, 'me', await meView(t, u)); }

// ================= 対戦 =================
function deckFor(u) {
  if (u.deck.length < CD.RULES.DECK_SIZE) refillDeck(u);
  const err = CD.validateDeck(u.deck, u.cards);
  if (err) fail('デッキが不完全です：' + err + '（カード画面で編集してください）');
  return u.deck.slice();
}
const playerFor = (u) => ({ userId: u.id, name: u.name, avatar: u.avatar, title: (CD.TITLE_MAP[u.title] || {}).name, rating: u.rating, deck: deckFor(u) });

async function loadGame(t, id, lock) {
  if (!id) return null;
  const r = lock ? await t`select state from ed_games where id = ${id} for update` : await t`select state from ed_games where id = ${id}`;
  return r[0] ? Game.from(r[0].state) : null;
}
async function saveGame(t, g) { await t`update ed_games set state = ${t.json({ ...g })}, active = ${g.winner === null}, updated_at = now() where id = ${g.id}`; }
async function broadcastGame(t, g) {
  g.seq++;
  for (let i = 0; i < 2; i++) if (!g.players[i].cpu) await pushId(t, g.players[i].userId, 'game', g.view(i));
}

async function startGame(t, mode, a, b, users) {
  const g = new Game(rid('g'), mode, a, b);
  if (mode === 'tutorial') setupTutorial(g);
  g.start();
  await t`insert into ed_games (id, state) values (${g.id}, ${t.json({ ...g })})`;
  for (const p of g.players) {
    if (p.cpu) continue;
    const u = users[p.userId];
    u.gameId = g.id;
    await putUser(t, u);
    await t`delete from ed_queue where user_id = ${u.id}`;
  }
  const needCpu = await afterChange(t, g);
  for (const p of g.players) if (!p.cpu) await pushId(t, p.userId, 'match', { gameId: g.id });
  if (needCpu) scheduleCpu(g.id);
  return g;
}

// 状態が変わったあとの共通処理。CPU の番になったら true を返す
async function afterChange(t, g) {
  if (g.winner !== null) { await finish(t, g); return false; }
  await broadcastGame(t, g);
  await saveGame(t, g);
  return g.players[g.turn].cpu;
}

async function finish(t, g) {
  await broadcastGame(t, g);
  await saveGame(t, g);
  const ids = g.players.filter((p) => !p.cpu).map((p) => p.userId);
  const users = await getUsers(t, ids, true);
  for (let i = 0; i < 2; i++) {
    const p = g.players[i];
    if (p.cpu) continue;
    const u = users[p.userId];
    if (!u || u.gameId !== g.id) continue;
    u.gameId = null;
    const opp = g.players[1 - i];
    const result = g.winner === 'draw' ? 'draw' : g.winner === i ? 'win' : 'lose';
    if (g.mode === 'tutorial') {
      // チュートリアル戦は戦績に数えない。勝ったら次のステップ（パック）へ
      if (result === 'win' && (u.tut || 'start') === 'start') u.tut = 'pack';
      await putUser(t, u);
      await push(t, u, 'gameover', { result, coins: 0, xp: 0, rate: 0, levelUp: 0, reason: g.endReason, tutorial: true });
      await push(t, u, 'me', await meView(t, u));
      continue;
    }
    let coins, xp, rate = 0;
    if (g.mode === 'cpu') { coins = result === 'win' ? 30 : 10; xp = result === 'win' ? 50 : 20; }
    else { coins = result === 'win' ? 60 : 20; xp = result === 'win' ? 100 : 40; }
    if (g.mode === 'rank' && result !== 'draw') {
      const exp = 1 / (1 + Math.pow(10, (opp.rating - u.rating) / 400));
      rate = Math.round(32 * ((result === 'win' ? 1 : 0) - exp));
      u.rating = Math.max(0, u.rating + rate);
    }
    if (g.surrenderedBy === i && g.turnNo < 8) { coins = 0; xp = 0; }
    if (result === 'win') u.wins++; else if (result === 'lose') u.losses++;
    const before = CD.levelInfo(u.xp).level;
    u.coins += coins; u.xp += xp;
    const after = CD.levelInfo(u.xp).level;
    if (after > before) u.coins += 100 * (after - before);
    u.history.unshift({ opp: opp.name, oppAvatar: opp.avatar, result, mode: g.mode, at: Date.now() });
    u.history = u.history.slice(0, 20);
    await putUser(t, u);
    await push(t, u, 'gameover', { result, coins, xp, rate, levelUp: after > before ? after : 0, reason: g.endReason });
    await push(t, u, 'me', await meView(t, u));
  }
}

// CPU はレスポンスを返したあとにバックグラウンドで1手ずつ動く
function scheduleCpu(gameId) {
  const job = runCpu(gameId).catch((e) => console.error('cpu', e));
  try { EdgeRuntime.waitUntil(job); } catch (e) { /* ローカル実行時 */ }
}
async function runCpu(gameId) {
  const me = rid('r');
  for (let step = 0; step < 30; step++) {
    await sleep(850);
    const more = await sql.begin(async (t) => {
      const g = await loadGame(t, gameId, true);
      if (!g || g.winner !== null || !g.players[g.turn].cpu) return false;
      if (g.cpuRunner && g.cpuRunner !== me && Date.now() - (g.cpuAt || 0) < 5000) return false;
      g.cpuRunner = me; g.cpuAt = Date.now();
      const pi = g.turn, act = g.mode === 'tutorial' ? tutorialCpuAction(g) : cpuNextAction(g);
      try {
        if (act.type === 'play') g.play(pi, act.uid, act.target);
        else if (act.type === 'combo') g.combo(pi, act.id, act.target);
        else if (act.type === 'attack') g.attack(pi, act.uid, act.target);
        else g.endTurn(pi);
      } catch (e) { try { g.endTurn(pi); } catch (e2) { /* */ } }
      return afterChange(t, g);
    });
    if (!more) return;
  }
}

// ================= API =================
const routes = {};
const on = (method, p, fn, auth = true) => (routes[method + ' ' + p] = { fn, auth });

async function limit(t, req, key, max, windowSec) {
  const ip = String(req.headers.get('cf-connecting-ip') || req.headers.get('x-real-ip') || req.headers.get('x-forwarded-for') || 'x').split(',')[0].trim();
  const k = key + ':v2:' + ip;
  const r = await t`select count(*)::int as n from ed_attempts where key = ${k} and at > now() - make_interval(secs => ${windowSec})`;
  if (r[0].n >= max) fail('試行回数が多すぎます。しばらく待ってからもう一度お試しください', 429);
  await t`insert into ed_attempts (key) values (${k})`;
  if (Math.random() < 0.02) await t`delete from ed_attempts where at < now() - interval '1 day'`;
}
async function newSession(t, u) {
  const token = randHex(24);
  await t`insert into ed_sessions (token, user_id) values (${token}, ${u.id})`;
  return token;
}

on('POST', '/register', async ({ t, req, body }) => {
  await limit(t, req, 'register', 20, 3600);
  const { name, pass } = body;
  if (!nameOk(name)) fail('名前は2〜12文字（記号は _ - ー ・ のみ）にしてください');
  if (typeof pass !== 'string' || pass.length < 6 || pass.length > 64) fail('パスワードは6文字以上にしてください');
  if ((await t`select 1 from ed_users where name_lower = ${name.toLowerCase()}`).length) fail('その名前はすでに使われています');
  const salt = randHex(16);
  const u = newUser(name, salt, await hashPass(pass, salt));
  // 「admin」という名前で最初に登録した人だけが管理者になる
  if (name.toLowerCase() === 'admin') {
    await t`select pg_advisory_xact_lock(81724)`;
    if (!(await t`select 1 from ed_users where data->>'admin' = 'true'`).length) u.admin = true;
  }
  await t`insert into ed_users (id, name_lower, data) values (${u.id}, ${name.toLowerCase()}, ${t.json(u)})`;
  return { ...(await meView(t, u)), token: await newSession(t, u) };
}, false);

on('POST', '/login', async ({ t, req, body }) => {
  await limit(t, req, 'login', 20, 600);
  const u = await userByName(t, body.name);
  if (!u || typeof body.pass !== 'string') fail('名前かパスワードが違います');
  if (!safeEq(await hashPass(body.pass, u.salt), u.pass)) fail('名前かパスワードが違います');
  return { ...(await meView(t, u)), token: await newSession(t, u) };
}, false);

on('POST', '/logout', async ({ t, token }) => { await t`delete from ed_sessions where token = ${token}`; return { ok: true }; });
on('GET', '/me', async ({ t, user }) => meView(t, user));
on('POST', '/ping', async ({ user }) => ({ ok: true, gameId: user.gameId || null }));

// ================= 管理者 =================
const needAdmin = (u) => { if (!u.admin) fail('管理者だけが使えます', 403); };
on('GET', '/cards/custom', async () => ({ cards: customList }), false);
on('POST', '/admin/card', async ({ t, user, body }) => {
  needAdmin(user);
  const old = body.id ? customList.find((c) => c.id === body.id) : null;
  if (body.id && !old) fail('カードが見つかりません');
  const c = CD.normalizeCustom({ ...body, id: old ? old.id : 'x' + randHex(5) });
  if (typeof c === 'string') fail(c);
  if (old) await t`update ed_cards set data = ${t.json(c)} where id = ${c.id}`;
  else await t`insert into ed_cards (id, data, created_by) values (${c.id}, ${t.json(c)}, ${user.id})`;
  await loadCustom(t);
  return { card: c, cards: customList };
});
on('POST', '/admin/give', async ({ t, user, body }) => {
  needAdmin(user);
  const c = CD.CARD_MAP[body.cardId];
  if (!c) fail('カードが見つかりません');
  const n = int(body.count, 1, 99);
  if (!n) fail('枚数は1〜99にしてください');
  const target = body.name ? await userByName(t, body.name, true) : null;
  if (!target) fail('そのプレイヤーは見つかりません');
  const to = target.id === user.id ? user : target;
  addCards(to, c.id, n);
  await putUser(t, to);
  if (to.id !== user.id) {
    await notify(t, to.id, `🎁 運営から「${c.name}」が${n}枚届きました！`, { kind: 'gift' });
    await refresh(t, to.id);
  }
  return { ok: true, to: to.name, me: await meView(t, user) };
});

on('POST', '/daily', async ({ t, user }) => {
  if (user.lastDaily === today()) fail('今日のボーナスは受け取り済みです');
  user.lastDaily = today(); user.coins += 100; await putUser(t, user);
  return { coins: 100, me: await meView(t, user) };
});

function rollRarity(minSR) {
  const r = Math.random() * 100;
  if (minSR) return r < 12 ? 'UR' : 'SR';
  if (r < 1) return 'UR'; if (r < 8) return 'SR'; if (r < 30) return 'R'; return 'N';
}
on('POST', '/pack', async ({ t, user, body }) => {
  const pack = CD.RULES.PACKS[body.type];
  if (!pack) fail('パックが見つかりません');
  if (user.coins < pack.price) fail('コインが足りません');
  user.coins -= pack.price;
  const got = [];
  for (let i = 0; i < pack.count; i++) {
    const pool = CD.CARDS.slice(0, CD.BASE_COUNT).filter((c) => c.rarity === rollRarity(body.type === 'premium' && i === pack.count - 1));
    let c = pool[Math.floor(Math.random() * pool.length)];
    if (Math.random() < CD.FOIL_RATE) c = CD.CARD_MAP[c.id + 'k']; // たまにキラカード
    got.push({ id: c.id, isNew: !user.cards[c.id], foil: !!c.foil });
    addCards(user, c.id, 1);
  }
  user.stats.packs++;
  await putUser(t, user);
  return { cards: got, me: await meView(t, user) };
});

on('POST', '/deck', async ({ t, user, body }) => {
  const err = CD.validateDeck(body.deck, user.cards);
  if (err) fail(err);
  user.deck = body.deck.slice(); await putUser(t, user);
  return meView(t, user);
});

on('POST', '/profile', async ({ t, user, body }) => {
  if (body.bio !== undefined) { if (typeof body.bio !== 'string' || body.bio.length > 80) fail('ひとことは80文字までです'); user.bio = body.bio; }
  if (body.avatar !== undefined) { if (!CD.AVATARS.includes(body.avatar)) fail('アバターが不正です'); user.avatar = body.avatar; }
  if (body.title !== undefined) { if (!unlockedTitles(user).includes(body.title)) fail('その称号はまだ獲得していません'); user.title = body.title; }
  if (body.favorites !== undefined) {
    if (!Array.isArray(body.favorites) || body.favorites.length > 3) fail('お気に入りは3枚までです');
    if (body.favorites.some((id) => !CD.CARD_MAP[id] || !user.cards[id])) fail('持っていないカードは選べません');
    user.favorites = [...new Set(body.favorites)];
  }
  await putUser(t, user);
  return meView(t, user);
});

on('GET', '/user', async ({ t, user, query }) => {
  const u = await userByName(t, query.name);
  if (!u) fail('ユーザーが見つかりません', 404);
  return publicProfile(u, user);
});

// ---- フレンド ----
async function friendList(t, u) {
  const all = await getUsers(t, [...u.friends, ...u.reqIn, ...u.reqOut]);
  const card = (id) => { const f = all[id]; return f && { name: f.name, avatar: f.avatar, level: CD.levelInfo(f.xp).level, titleName: (CD.TITLE_MAP[f.title] || {}).name, online: isOnline(f), inGame: !!f.gameId }; };
  return {
    friends: u.friends.map(card).filter(Boolean).sort((a, b) => b.online - a.online),
    incoming: u.reqIn.map(card).filter(Boolean), outgoing: u.reqOut.map(card).filter(Boolean),
  };
}
function makeFriends(a, b) {
  for (const [x, y] of [[a, b], [b, a]]) {
    x.reqIn = x.reqIn.filter((i) => i !== y.id); x.reqOut = x.reqOut.filter((i) => i !== y.id);
    if (!x.friends.includes(y.id)) x.friends.push(y.id);
  }
}
on('GET', '/friends', async ({ t, user }) => friendList(t, user));
on('GET', '/users/search', async ({ t, user, query }) => {
  const q = String(query.q || '').toLowerCase().trim();
  if (!q) return [];
  const rows = await t`select data, last_seen from ed_users where name_lower like ${'%' + q.replace(/[%_\\]/g, '') + '%'} and id <> ${user.id} limit 15`;
  return rows.map((r) => { const u = r.data; u._seen = new Date(r.last_seen).getTime(); return { name: u.name, avatar: u.avatar, level: CD.levelInfo(u.xp).level, online: isOnline(u), isFriend: user.friends.includes(u.id), requested: user.reqOut.includes(u.id) }; });
});
on('POST', '/friends/request', async ({ t, user, body }) => {
  const target = await userByName(t, body.name, true);
  if (!target) fail('ユーザーが見つかりません');
  if (target.id === user.id) fail('自分には申請できません');
  if (user.friends.includes(target.id)) fail('すでにフレンドです');
  if (user.friends.length >= 50) fail('フレンドは50人までです');
  if (user.reqIn.includes(target.id)) {
    makeFriends(user, target);
    await notify(t, target.id, `${user.name} とフレンドになりました！`);
  } else {
    if (!user.reqOut.includes(target.id)) { user.reqOut.push(target.id); target.reqIn.push(user.id); }
    await notify(t, target.id, `${user.name} からフレンド申請が届きました`, { go: 'friends' });
  }
  await putUser(t, user); await putUser(t, target);
  await push(t, target, 'me', await meView(t, target));
  return friendList(t, user);
});
on('POST', '/friends/respond', async ({ t, user, body }) => {
  const target = await userByName(t, body.name, true);
  if (!target || !user.reqIn.includes(target.id)) fail('申請が見つかりません');
  if (body.accept) { makeFriends(user, target); await notify(t, target.id, `${user.name} がフレンド申請を承認しました！`); }
  else { user.reqIn = user.reqIn.filter((x) => x !== target.id); target.reqOut = target.reqOut.filter((x) => x !== user.id); }
  await putUser(t, user); await putUser(t, target);
  await push(t, target, 'me', await meView(t, target));
  return friendList(t, user);
});
on('POST', '/friends/remove', async ({ t, user, body }) => {
  const target = await userByName(t, body.name, true);
  if (!target) fail('ユーザーが見つかりません');
  user.friends = user.friends.filter((x) => x !== target.id); target.friends = target.friends.filter((x) => x !== user.id);
  user.reqOut = user.reqOut.filter((x) => x !== target.id); target.reqIn = target.reqIn.filter((x) => x !== user.id);
  await putUser(t, user); await putUser(t, target);
  return friendList(t, user);
});

// ---- マーケット ----
on('GET', '/market', async ({ t, user, query }) => {
  let rows = query.mine === '1'
    ? await t`select m.*, u.data->>'name' as seller, u.data->>'avatar' as seller_avatar from ed_market m join ed_users u on u.id = m.seller_id where m.seller_id = ${user.id} order by m.created_at desc`
    : await t`select m.*, u.data->>'name' as seller, u.data->>'avatar' as seller_avatar from ed_market m join ed_users u on u.id = m.seller_id order by m.created_at desc limit 1000`;
  const q = String(query.q || '').trim();
  rows = rows.filter((l) => {
    const c = CD.CARD_MAP[l.card_id];
    return c && (!query.card || l.card_id === query.card) && (!q || c.name.includes(q)) && (!query.el || c.el === query.el) && (!query.rarity || c.rarity === query.rarity);
  });
  if (query.sort === 'cheap') rows.sort((a, b) => a.price - b.price);
  else if (query.sort === 'expensive') rows.sort((a, b) => b.price - a.price);
  return rows.slice(0, 100).map((l) => ({ id: l.id, cardId: l.card_id, price: l.price, at: new Date(l.created_at).getTime(), seller: l.seller, sellerAvatar: l.seller_avatar, mine: l.seller_id === user.id }));
});
on('GET', '/market/prices', async ({ t }) => {
  const rows = await t`select card_id, min(price)::int as p from ed_market group by card_id`;
  const out = {}; rows.forEach((r) => (out[r.card_id] = r.p)); return out;
});
on('POST', '/market/sell', async ({ t, user, body }) => {
  const card = CD.CARD_MAP[body.cardId];
  const price = int(body.price, 1, 999999);
  if (!card) fail('カードが見つかりません');
  if (price === null) fail('価格は1〜999999コインの整数で入力してください');
  const n = await t`select count(*)::int as n from ed_market where seller_id = ${user.id}`;
  if (n[0].n >= 20) fail('出品は20件までです');
  if (!removeCards(user, card.id, 1)) fail('そのカードを持っていません');
  await t`insert into ed_market (id, seller_id, card_id, price) values (${rid('m')}, ${user.id}, ${card.id}, ${price})`;
  await putUser(t, user);
  return meView(t, user);
});
on('POST', '/market/buy', async ({ t, user, body }) => {
  const r = await t`select * from ed_market where id = ${String(body.id || '')} for update`;
  const l = r[0];
  if (!l) fail('この出品はもうありません');
  if (l.seller_id === user.id) fail('自分の出品は買えません');
  if (user.coins < l.price) fail('コインが足りません');
  await t`delete from ed_market where id = ${l.id}`;
  user.coins -= l.price; addCards(user, l.card_id, 1);
  await putUser(t, user);
  const seller = await getUser(t, l.seller_id, true);
  if (seller) {
    seller.coins += l.price; seller.stats.sales++;
    await putUser(t, seller);
    await notify(t, seller.id, `「${CD.CARD_MAP[l.card_id].name}」が ${l.price} コインで売れました！`, { go: 'market' });
    await push(t, seller, 'me', await meView(t, seller));
  }
  return meView(t, user);
});
on('POST', '/market/cancel', async ({ t, user, body }) => {
  const r = await t`delete from ed_market where id = ${String(body.id || '')} and seller_id = ${user.id} returning card_id`;
  if (!r.length) fail('出品が見つかりません');
  addCards(user, r[0].card_id, 1);
  await putUser(t, user);
  return meView(t, user);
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
const hasItems = (u, it) => u.coins >= it.coins && Object.entries(it.cards).every(([id, n]) => (u.cards[id] || 0) >= n);
function moveItems(from, to, it) {
  from.coins -= it.coins; to.coins += it.coins;
  Object.entries(it.cards).forEach(([id, n]) => { removeCards(from, id, n); addCards(to, id, n); });
}
on('GET', '/trades', async ({ t, user }) => {
  const rows = await t`select tr.*, f.data->>'name' as from_name, f.data->>'avatar' as from_avatar, o.data->>'name' as to_name, o.data->>'avatar' as to_avatar
    from ed_trades tr join ed_users f on f.id = tr.from_id join ed_users o on o.id = tr.to_id
    where (tr.from_id = ${user.id} or tr.to_id = ${user.id}) and (tr.status = 'pending' or tr.updated_at > now() - interval '7 days')
    order by tr.updated_at desc limit 40`;
  return rows.map((r) => ({ id: r.id, give: r.give, want: r.want, msg: r.msg, status: r.status, at: new Date(r.updated_at).getTime(), fromName: r.from_name, fromAvatar: r.from_avatar, toName: r.to_name, toAvatar: r.to_avatar, incoming: r.to_id === user.id }));
});
on('POST', '/trades/propose', async ({ t, user, body }) => {
  const to = await userByName(t, body.to);
  if (!to || !user.friends.includes(to.id)) fail('トレードはフレンドとだけできます');
  const give = cleanItems(body.give), want = cleanItems(body.want);
  if (!Object.keys(give.cards).length && !Object.keys(want.cards).length) fail('カードを1枚以上選んでください');
  if (!hasItems(user, give)) fail('出すカードかコインが足りません');
  if (!hasItems(to, want)) fail('相手がそのカードを持っていません');
  const n = await t`select count(*)::int as n from ed_trades where from_id = ${user.id} and status = 'pending'`;
  if (n[0].n >= 10) fail('保留中のトレードが多すぎます');
  const msg = typeof body.msg === 'string' ? body.msg.slice(0, 60) : '';
  await t`insert into ed_trades (id, from_id, to_id, give, want, msg) values (${rid('t')}, ${user.id}, ${to.id}, ${t.json(give)}, ${t.json(want)}, ${msg})`;
  await notify(t, to.id, `${user.name} からトレードの提案が届きました`, { go: 'trades' });
  await refresh(t, to.id);
  return { ok: true };
});
on('POST', '/trades/respond', async ({ t, user, body }) => {
  const r = await t`select * from ed_trades where id = ${String(body.id || '')} and to_id = ${user.id} and status = 'pending' for update`;
  const tr = r[0];
  if (!tr) fail('トレードが見つかりません');
  const from = await getUser(t, tr.from_id, true);
  if (!body.accept) {
    await t`update ed_trades set status = 'declined', updated_at = now() where id = ${tr.id}`;
    await notify(t, from.id, `${user.name} がトレードを断りました`, { go: 'trades' });
  } else {
    if (!hasItems(from, tr.give)) { await t`update ed_trades set status = 'failed', updated_at = now() where id = ${tr.id}`; return { failed: '相手が出すカードを持っていないため成立しませんでした', me: await meView(t, user) }; }
    if (!hasItems(user, tr.want)) fail('あなたが出すカードかコインが足りません');
    moveItems(from, user, tr.give); moveItems(user, from, tr.want);
    from.stats.trades++; user.stats.trades++;
    await putUser(t, from); await putUser(t, user);
    await t`update ed_trades set status = 'done', updated_at = now() where id = ${tr.id}`;
    await notify(t, from.id, `${user.name} とのトレードが成立しました！`, { go: 'trades' });
  }
  await push(t, from, 'me', await meView(t, from));
  return meView(t, user);
});
on('POST', '/trades/cancel', async ({ t, user, body }) => {
  const r = await t`update ed_trades set status = 'canceled', updated_at = now() where id = ${String(body.id || '')} and from_id = ${user.id} and status = 'pending' returning to_id`;
  if (!r.length) fail('トレードが見つかりません');
  await refresh(t, r[0].to_id);
  return { ok: true };
});

// ---- 対戦 ----
async function clearStaleGame(t, u) {
  if (!u.gameId) return;
  const g = await loadGame(t, u.gameId);
  if (!g || g.winner !== null) { u.gameId = null; await putUser(t, u); }
}
on('POST', '/match/queue', async ({ t, user }) => {
  await clearStaleGame(t, user);
  if (user.gameId) fail('すでに対戦中です');
  deckFor(user);
  await t`insert into ed_queue (user_id, at) values (${user.id}, now()) on conflict (user_id) do update set at = now()`;
  const others = await t`select user_id from ed_queue where user_id <> ${user.id} and at > now() - interval '40 seconds' order by at limit 1 for update skip locked`;
  if (!others.length) return { queued: true };
  const opp = await getUser(t, others[0].user_id, true);
  if (!opp || opp.gameId) { await t`delete from ed_queue where user_id = ${others[0].user_id}`; return { queued: true }; }
  let oppPlayer;
  try { oppPlayer = playerFor(opp); } catch (e) { await t`delete from ed_queue where user_id = ${opp.id}`; return { queued: true }; }
  const g = await startGame(t, 'rank', oppPlayer, playerFor(user), { [opp.id]: opp, [user.id]: user });
  return { queued: false, gameId: g.id };
});
on('POST', '/match/cancel', async ({ t, user }) => { await t`delete from ed_queue where user_id = ${user.id}`; return { ok: true }; });
on('POST', '/match/cpu', async ({ t, user }) => {
  await clearStaleGame(t, user);
  if (user.gameId) fail('すでに対戦中です');
  const g = await startGame(t, 'cpu', playerFor(user), { userId: 'cpu', cpu: true, name: '見習いCPU', avatar: '🤖', title: 'コンピューター', deck: makeCpuDeck() }, { [user.id]: user });
  return { gameId: g.id };
});
on('POST', '/match/invite', async ({ t, user, body }) => {
  const target = await userByName(t, body.name);
  if (!target || !user.friends.includes(target.id)) fail('フレンドを選んでください');
  if (!isOnline(target)) fail('相手はオフラインです');
  if (target.gameId) fail('相手は対戦中です');
  await clearStaleGame(t, user);
  if (user.gameId) fail('すでに対戦中です');
  deckFor(user);
  const id = rid('i');
  await t`insert into ed_invites (id, from_id, to_id) values (${id}, ${user.id}, ${target.id})`;
  await push(t, target, 'invite', { id, from: user.name, avatar: user.avatar });
  return { id };
});
on('POST', '/match/respond', async ({ t, user, body }) => {
  const r = await t`delete from ed_invites where id = ${String(body.id || '')} and to_id = ${user.id} returning from_id, created_at`;
  if (!r.length || Date.now() - new Date(r[0].created_at).getTime() > 60000) fail('招待の期限が切れました');
  const from = await getUser(t, r[0].from_id, true);
  if (!body.accept) { await notify(t, from.id, `${user.name} は対戦招待を断りました`, { inviteDeclined: true }); return { ok: true }; }
  await clearStaleGame(t, user); await clearStaleGame(t, from);
  if (from.gameId || user.gameId) fail('どちらかがすでに対戦中です');
  const g = await startGame(t, 'friend', playerFor(from), playerFor(user), { [from.id]: from, [user.id]: user });
  return { gameId: g.id };
});
on('POST', '/match/invite-cancel', async ({ t, user, body }) => {
  const r = await t`delete from ed_invites where id = ${String(body.id || '')} and from_id = ${user.id} returning to_id`;
  if (r.length) await pushId(t, r[0].to_id, 'invite-cancel', { id: body.id });
  return { ok: true };
});

// ---- チュートリアル ----
const TUT_PACK = ['f2', 'n3', 'd3', 'l4', 'f4']; // ノーマル3枚 → レア2枚の順で出る（中身は固定）
const TUT_REWARD = 300;
on('POST', '/tutorial/battle', async ({ t, user }) => {
  await clearStaleGame(t, user);
  if (user.gameId) fail('すでに対戦中です');
  const g = await startGame(t, 'tutorial', { userId: user.id, name: user.name, avatar: user.avatar, title: '', deck: ['f1'] },
    { userId: 'cpu', cpu: true, name: '練習用かかし', avatar: '🎯', title: 'トレーニング', deck: ['d1'] }, { [user.id]: user });
  return { gameId: g.id };
});
on('POST', '/tutorial/pack', async ({ t, user }) => {
  if (user.tutPack) fail('チュートリアルパックは受け取り済みです');
  user.tutPack = true;
  const cards = TUT_PACK.map((id) => ({ id, isNew: !user.cards[id] }));
  TUT_PACK.forEach((id) => addCards(user, id, 1));
  user.stats.packs++;
  if ((user.tut || 'start') !== 'done') user.tut = 'deck';
  await putUser(t, user);
  return { cards, me: await meView(t, user) };
});
on('POST', '/tutorial/done', async ({ t, user, body }) => {
  let reward = 0;
  if ((user.tut || 'start') !== 'done') { user.tut = 'done'; if (!body.skip) { reward = TUT_REWARD; user.coins += reward; } }
  await putUser(t, user);
  return { reward, me: await meView(t, user) };
});

async function myGame(t, user, lock) {
  const g = await loadGame(t, user.gameId, lock);
  if (!g) fail('対戦中ではありません');
  const pi = g.players.findIndex((p) => p.userId === user.id);
  if (pi < 0) fail('対戦中ではありません');
  return { g, pi };
}
on('GET', '/game', async ({ t, user }) => {
  const { g, pi } = await myGame(t, user);
  if (g.winner !== null) { user.gameId = null; await putUser(t, user); fail('対戦中ではありません'); }
  return g.view(pi);
});
on('POST', '/game/action', async ({ t, user, body }) => {
  const { g, pi } = await myGame(t, user, true);
  try {
    if (body.type === 'play') g.play(pi, body.uid, body.target);
    else if (body.type === 'attack') g.attack(pi, body.uid, body.target);
    else if (body.type === 'combo') g.combo(pi, String(body.id || ''), body.target);
    else if (body.type === 'end') g.endTurn(pi);
    else if (body.type === 'surrender') g.surrender(pi);
    else fail('不明な操作です');
  } catch (e) { if (e instanceof GameError) fail(e.message); throw e; }
  if (await afterChange(t, g)) scheduleCpu(g.id);
  return { ok: true };
});
// 時間切れの処理（サーバーに常駐タイマーがないので、画面側が締め切りを過ぎたら呼ぶ）
on('POST', '/game/tick', async ({ t, user }) => {
  const { g } = await myGame(t, user, true);
  if (g.winner !== null) return { ok: true };
  const cur = g.players[g.turn];
  if (cur.cpu) {
    if (Date.now() - (g.cpuAt || g.turnEndsAt - CD.RULES.TURN_SECONDS * 1000) > 6000) scheduleCpu(g.id);
    return { ok: true };
  }
  if (Date.now() >= g.turnEndsAt) {
    g.endTurn(g.turn, true);
    if (await afterChange(t, g)) scheduleCpu(g.id);
  }
  return { ok: true };
});

// ================= HTTP =================
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, x-session',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
};
const json = (code, obj) => new Response(JSON.stringify(obj), { status: code, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const url = new URL(req.url);
  const path = url.pathname.replace(/^.*?\/api(?=\/|$)/, '') || '/';
  if (path === '/health') return json(200, { ok: true });
  const route = routes[req.method + ' ' + path];
  if (!route) return json(404, { error: 'Not found' });
  let body = {};
  if (req.method === 'POST') {
    const raw = await req.text();
    if (raw.length > 100000) return json(413, { error: 'リクエストが大きすぎます' });
    try { body = raw ? JSON.parse(raw) : {}; } catch (e) { return json(400, { error: '不正なリクエストです' }); }
  }
  const token = req.headers.get('x-session') || '';
  const query = Object.fromEntries(url.searchParams);
  try {
    await migrate();
    for (let attempt = 0; ; attempt++) {
      try {
        const out = await sql.begin(async (t) => {
          let user = null;
          if (token) {
            // ログイン中のユーザーを取得しつつ、最終アクセス時刻を更新（この行はトランザクション終了までロックされる）
            const r = await t`update ed_users u set last_seen = now() from ed_sessions s
              where s.token = ${token} and u.id = s.user_id and s.created_at > now() - interval '60 days'
              returning u.data`;
            if (r[0]) { user = r[0].data; user._seen = Date.now(); }
          }
          if (route.auth && !user) fail('ログインしてください', 401);
          await loadCustom(t);
          return route.fn({ t, req, body, user, token, query });
        });
        return json(200, out);
      } catch (e) {
        if ((e.code === '40P01' || e.code === '40001') && attempt < 3) { await sleep(50 + Math.random() * 150); continue; }
        throw e;
      }
    }
  } catch (e) {
    if (e instanceof ApiError) return json(e.code, { error: e.message });
    console.error(e);
    return json(500, { error: 'サーバーエラーが発生しました' });
  }
});
