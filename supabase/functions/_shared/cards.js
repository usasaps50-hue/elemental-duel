// カードデータとルール（サーバーとブラウザの両方で使う）
(function (root) {
  const ELEMENTS = {
    fire:  { name: '火', icon: '🔥', color: '#ff6b4a', dark: '#8a1f0f' },
    water: { name: '水', icon: '💧', color: '#46a8ff', dark: '#0f3d7a' },
    wind:  { name: '風', icon: '🍃', color: '#3fd69a', dark: '#0e5a3d' },
    light: { name: '光', icon: '✨', color: '#ffd24a', dark: '#7a5a0a' },
    dark:  { name: '闇', icon: '🌙', color: '#a774ff', dark: '#3a1a70' },
  };

  const RARITY = {
    N:  { name: 'ノーマル', rate: 70, order: 0 },
    R:  { name: 'レア', rate: 22, order: 1 },
    SR: { name: 'スーパーレア', rate: 7, order: 2 },
    UR: { name: 'ウルトラレア', rate: 1, order: 3 },
    LT: { name: '限定', rate: 0, order: 4, custom: true },
    AD: { name: 'アドミン', rate: 0, order: 5, custom: true },
  };

  const KEYWORDS = {
    rush:   { name: '速攻', desc: '場に出したターンに攻撃できる' },
    guard:  { name: '守護', desc: '相手は守護を持つユニットから攻撃しなければならない' },
    shield: { name: '聖盾', desc: '最初に受けるダメージを1回だけ無効にする' },
  };

  const TARGETS = {
    enemyAny:  '敵1体（リーダー可）',
    enemyUnit: '敵ユニット1体',
    allyUnit:  '味方ユニット1体',
  };

  function C(id, name, el, rarity, type, cost, atk, hp, emoji, o) {
    o = o || {};
    return { id, name, el, rarity, type, cost, atk, hp, emoji, kw: o.kw || [], fx: o.fx || [], target: o.target || null };
  }

  const CARDS = [
    // 火
    C('f1', '火の子トカゲ', 'fire', 'N', 'unit', 1, 2, 1, '🦎'),
    C('f2', '炎の剣士', 'fire', 'N', 'unit', 2, 3, 2, '🗡️'),
    C('f3', '火炎弾', 'fire', 'N', 'spell', 2, 0, 0, '☄️', { target: 'enemyAny', fx: [{ t: 'dmg', v: 3 }] }),
    C('f4', '爆炎狼', 'fire', 'R', 'unit', 3, 3, 2, '🐺', { kw: ['rush'] }),
    C('f5', '溶岩巨人', 'fire', 'R', 'unit', 5, 6, 5, '🌋'),
    C('f6', '紅蓮の魔導士', 'fire', 'SR', 'unit', 4, 3, 3, '🧙', { fx: [{ t: 'aoe', v: 1 }] }),
    C('f7', 'インフェルノ', 'fire', 'SR', 'spell', 6, 0, 0, '🔥', { fx: [{ t: 'aoe', v: 3 }] }),
    C('f8', '炎帝ヴォルカノス', 'fire', 'UR', 'unit', 8, 8, 7, '🐉', { kw: ['rush'], fx: [{ t: 'face', v: 3 }] }),
    C('f9', '火花の小鬼', 'fire', 'N', 'unit', 1, 2, 1, '👺', { fx: [{ t: 'face', v: 1 }] }),
    C('f10', '鍛冶屋の弟子', 'fire', 'N', 'unit', 3, 3, 4, '🔨'),
    C('f11', '炎の矢', 'fire', 'R', 'spell', 1, 0, 0, '🎯', { target: 'enemyAny', fx: [{ t: 'dmg', v: 2 }] }),
    C('f12', '不死鳥', 'fire', 'R', 'unit', 4, 3, 3, '🪽', { kw: ['rush', 'shield'] }),
    C('f13', '大噴火', 'fire', 'SR', 'spell', 4, 0, 0, '💥', { fx: [{ t: 'face', v: 4 }, { t: 'aoe', v: 1 }] }),
    C('f14', '炎獄の魔神イフリート', 'fire', 'UR', 'unit', 7, 6, 6, '👹', { kw: ['rush'], fx: [{ t: 'aoe', v: 2 }] }),
    // 水
    C('w1', '小さなクラゲ', 'water', 'N', 'unit', 1, 1, 3, '🪼'),
    C('w2', '潮騒の兵士', 'water', 'N', 'unit', 2, 2, 3, '🔱'),
    C('w3', '癒しの泉', 'water', 'N', 'spell', 2, 0, 0, '⛲', { fx: [{ t: 'heal', v: 5 }] }),
    C('w4', '氷結の騎士', 'water', 'R', 'unit', 3, 2, 5, '🧊', { kw: ['guard'] }),
    C('w5', '深海の賢者', 'water', 'R', 'unit', 4, 3, 4, '🐙', { fx: [{ t: 'draw', v: 1 }] }),
    C('w6', '大津波', 'water', 'SR', 'spell', 5, 0, 0, '🌊', { fx: [{ t: 'aoe', v: 2 }, { t: 'draw', v: 1 }] }),
    C('w7', '人魚の歌姫', 'water', 'SR', 'unit', 5, 4, 5, '🧜', { fx: [{ t: 'heal', v: 4 }, { t: 'draw', v: 1 }] }),
    C('w8', '海神リヴァイア', 'water', 'UR', 'unit', 9, 7, 9, '🐋', { kw: ['guard'], fx: [{ t: 'aoe', v: 2 }] }),
    C('w9', 'カニの番兵', 'water', 'N', 'unit', 2, 1, 4, '🦀', { kw: ['guard'] }),
    C('w10', '水しぶき', 'water', 'N', 'spell', 1, 0, 0, '💦', { target: 'enemyUnit', fx: [{ t: 'dmg', v: 1 }, { t: 'draw', v: 1 }] }),
    C('w11', 'イルカの群れ', 'water', 'R', 'unit', 3, 3, 3, '🐬', { fx: [{ t: 'heal', v: 3 }] }),
    C('w12', '氷の牢獄', 'water', 'R', 'spell', 3, 0, 0, '❄️', { target: 'enemyUnit', fx: [{ t: 'dmg', v: 5 }] }),
    C('w13', '深海の守護亀', 'water', 'SR', 'unit', 6, 3, 8, '🐢', { kw: ['guard', 'shield'] }),
    C('w14', '氷の女王セルシア', 'water', 'UR', 'unit', 8, 6, 8, '👸', { fx: [{ t: 'aoe', v: 2 }, { t: 'draw', v: 2 }] }),
    // 風
    C('n1', '風の妖精', 'wind', 'N', 'unit', 1, 1, 1, '🧚', { kw: ['rush'] }),
    C('n2', '疾風の鷹', 'wind', 'N', 'unit', 2, 2, 1, '🦅', { kw: ['rush'] }),
    C('n3', '追い風', 'wind', 'N', 'spell', 1, 0, 0, '💨', { fx: [{ t: 'draw', v: 1 }] }),
    C('n4', '風刃の忍者', 'wind', 'R', 'unit', 3, 3, 3, '🥷', { kw: ['rush'] }),
    C('n5', '嵐の射手', 'wind', 'R', 'unit', 4, 4, 3, '🏹', { fx: [{ t: 'face', v: 2 }] }),
    C('n6', '竜巻', 'wind', 'SR', 'spell', 4, 0, 0, '🌪️', { target: 'enemyUnit', fx: [{ t: 'destroy' }] }),
    C('n7', '天空の竜騎士', 'wind', 'SR', 'unit', 6, 5, 5, '🐲', { kw: ['rush', 'shield'] }),
    C('n8', '風神ゼファー', 'wind', 'UR', 'unit', 7, 6, 6, '🌬️', { kw: ['rush'], fx: [{ t: 'draw', v: 2 }] }),
    C('n9', 'そよ風の子リス', 'wind', 'N', 'unit', 1, 1, 2, '🐿️', { kw: ['rush'] }),
    C('n10', '突風', 'wind', 'N', 'spell', 1, 0, 0, '🍃', { target: 'enemyAny', fx: [{ t: 'dmg', v: 1 }, { t: 'draw', v: 1 }] }),
    C('n11', '雷鳥', 'wind', 'R', 'unit', 3, 3, 2, '🐦', { kw: ['rush', 'shield'] }),
    C('n12', '雷撃', 'wind', 'R', 'spell', 3, 0, 0, '⚡', { target: 'enemyUnit', fx: [{ t: 'dmg', v: 4 }] }),
    C('n13', '嵐の巨鳥ロック', 'wind', 'SR', 'unit', 5, 5, 4, '🦉', { kw: ['rush'], fx: [{ t: 'face', v: 2 }] }),
    C('n14', '雷神ライジン', 'wind', 'UR', 'unit', 8, 7, 7, '🌩️', { kw: ['rush', 'shield'], fx: [{ t: 'aoe', v: 1 }, { t: 'face', v: 2 }] }),
    // 光
    C('l1', '見習い僧侶', 'light', 'N', 'unit', 1, 1, 3, '🙏'),
    C('l2', '光の盾兵', 'light', 'N', 'unit', 2, 1, 4, '🛡️', { kw: ['guard'] }),
    C('l3', '祝福', 'light', 'N', 'spell', 1, 0, 0, '🌟', { target: 'allyUnit', fx: [{ t: 'buff', a: 2, h: 2 }] }),
    C('l4', '聖騎士', 'light', 'R', 'unit', 3, 3, 3, '⚔️', { kw: ['shield'] }),
    C('l5', '天使の守護者', 'light', 'R', 'unit', 4, 3, 5, '👼', { kw: ['guard'], fx: [{ t: 'heal', v: 3 }] }),
    C('l6', '聖なる光', 'light', 'SR', 'spell', 3, 0, 0, '🔆', { target: 'enemyUnit', fx: [{ t: 'dmg', v: 4 }, { t: 'heal', v: 2 }] }),
    C('l7', '大天使ミカエラ', 'light', 'SR', 'unit', 6, 5, 6, '😇', { kw: ['shield'], fx: [{ t: 'buffAll', a: 1, h: 1 }] }),
    C('l8', '光神アマテラス', 'light', 'UR', 'unit', 8, 7, 8, '☀️', { kw: ['shield', 'guard'], fx: [{ t: 'heal', v: 5 }] }),
    C('l9', '小さな天使', 'light', 'N', 'unit', 1, 1, 2, '🕊️', { kw: ['shield'] }),
    C('l10', '癒しの光', 'light', 'N', 'spell', 1, 0, 0, '💫', { fx: [{ t: 'heal', v: 3 }, { t: 'draw', v: 1 }] }),
    C('l11', 'ユニコーン', 'light', 'R', 'unit', 4, 3, 5, '🦄', { kw: ['shield'], fx: [{ t: 'heal', v: 2 }] }),
    C('l12', '聖なる鐘', 'light', 'R', 'spell', 3, 0, 0, '🔔', { fx: [{ t: 'buffAll', a: 1, h: 1 }, { t: 'heal', v: 2 }] }),
    C('l13', '聖剣の勇者', 'light', 'SR', 'unit', 5, 4, 5, '🤺', { kw: ['rush', 'shield'] }),
    C('l14', '創世神ルミナス', 'light', 'UR', 'unit', 8, 8, 9, '👑', { kw: ['shield'], fx: [{ t: 'buffAll', a: 2, h: 2 }, { t: 'heal', v: 3 }] }),
    // 闇
    C('d1', '影のコウモリ', 'dark', 'N', 'unit', 1, 2, 1, '🦇'),
    C('d2', '骸骨兵', 'dark', 'N', 'unit', 2, 2, 2, '💀', { fx: [{ t: 'face', v: 1 }] }),
    C('d3', '呪い', 'dark', 'N', 'spell', 2, 0, 0, '🕯️', { target: 'enemyUnit', fx: [{ t: 'dmg', v: 2 }, { t: 'draw', v: 1 }] }),
    C('d4', '闇の暗殺者', 'dark', 'R', 'unit', 3, 4, 2, '🗡️', { kw: ['rush'] }),
    C('d5', '吸血鬼の貴族', 'dark', 'R', 'unit', 5, 4, 5, '🧛', { fx: [{ t: 'face', v: 2 }, { t: 'heal', v: 2 }] }),
    C('d6', '冥府の門', 'dark', 'SR', 'spell', 5, 0, 0, '🚪', { target: 'enemyUnit', fx: [{ t: 'destroy' }, { t: 'draw', v: 1 }] }),
    C('d7', '死霊術師', 'dark', 'SR', 'unit', 4, 3, 4, '🧟', { fx: [{ t: 'draw', v: 2 }, { t: 'selfDmg', v: 2 }] }),
    C('d8', '魔王ディアボロス', 'dark', 'UR', 'unit', 9, 9, 8, '👿', { fx: [{ t: 'aoe', v: 3 }] }),
    C('d9', 'ゴースト', 'dark', 'N', 'unit', 2, 3, 1, '👻'),
    C('d10', '闇の契約', 'dark', 'N', 'spell', 1, 0, 0, '📜', { fx: [{ t: 'draw', v: 2 }, { t: 'selfDmg', v: 2 }] }),
    C('d11', '毒蜘蛛', 'dark', 'R', 'unit', 2, 2, 3, '🕷️', { fx: [{ t: 'face', v: 2 }] }),
    C('d12', '死神の鎌', 'dark', 'R', 'spell', 4, 0, 0, '🪦', { target: 'enemyUnit', fx: [{ t: 'dmg', v: 5 }, { t: 'face', v: 1 }] }),
    C('d13', '闇の騎士団長', 'dark', 'SR', 'unit', 6, 6, 6, '🦹', { kw: ['guard'], fx: [{ t: 'face', v: 2 }] }),
    C('d14', '冥王ハデス', 'dark', 'UR', 'unit', 8, 8, 8, '🌑', { fx: [{ t: 'aoe', v: 2 }, { t: 'face', v: 3 }, { t: 'heal', v: 3 }] }),
  ];

  const CARD_MAP = {};
  CARDS.forEach((c) => (CARD_MAP[c.id] = c));
  const BASE_COUNT = CARDS.length;

  // ---- キラカード：すべてのカードにキラ版がある。ユニットは攻撃力・体力が+1 ----
  // ID は元のカードの後ろに k を付けたもの（f1 → f1k）
  const FOIL_RATE = 0.1; // パックで出たカードがキラになる確率
  function foilOf(c) {
    const unit = c.type === 'unit';
    return { ...c, id: c.id + 'k', base: c.id, foil: true, atk: unit ? c.atk + 1 : c.atk, hp: unit ? c.hp + 1 : c.hp, kw: c.kw.slice(), fx: c.fx.slice() };
  }
  CARDS.slice(0, BASE_COUNT).forEach((c) => { const f = foilOf(c); CARDS.push(f); CARD_MAP[f.id] = f; });
  // キラ版でも元のカードIDを返す（コンボ判定などで使う）
  const baseId = (id) => (CARD_MAP[id] && CARD_MAP[id].base) || id;

  // ---- 管理者が作ったカード（限定 / アドミン） ----
  const CUSTOM_LIMITS = { name: 12, emoji: 8, cost: [0, 10], atk: [0, 20], hp: [1, 30] };
  // 入力をチェックして、正しいカードの形にする。おかしければ文字列（エラー文）を返す
  function normalizeCustom(o) {
    if (!o || typeof o !== 'object') return '不正なカードです';
    const name = String(o.name || '').trim(), emoji = String(o.emoji || '').trim();
    if (!name || [...name].length > CUSTOM_LIMITS.name) return `名前は1〜${CUSTOM_LIMITS.name}文字にしてください`;
    if (!emoji || [...emoji].length > CUSTOM_LIMITS.emoji) return '絵文字を入れてください';
    if (!ELEMENTS[o.el]) return '属性を選んでください';
    if (o.rarity !== 'LT' && o.rarity !== 'AD') return '種類を選んでください';
    const num = (v, [a, b], label) => { const n = Number(v); return Number.isInteger(n) && n >= a && n <= b ? n : `${label}は${a}〜${b}にしてください`; };
    const cost = num(o.cost, CUSTOM_LIMITS.cost, 'マナ'), atk = num(o.atk, CUSTOM_LIMITS.atk, '攻撃力'), hp = num(o.hp, CUSTOM_LIMITS.hp, '体力');
    for (const v of [cost, atk, hp]) if (typeof v === 'string') return v;
    const kw = Array.isArray(o.kw) ? [...new Set(o.kw.filter((k) => KEYWORDS[k]))] : [];
    return { id: o.id, name, el: o.el, rarity: o.rarity, type: 'unit', cost, atk, hp, emoji, kw, fx: [], target: null, custom: true };
  }
  // カード一覧に追加（同じIDなら上書き）
  function registerCustom(list) {
    for (const raw of list || []) {
      const c = normalizeCustom(raw);
      if (typeof c === 'string' || !/^x[0-9a-z]{4,16}$/.test(String(c.id))) continue;
      for (const x of [c, foilOf(c)]) {
        if (CARD_MAP[x.id]) Object.assign(CARD_MAP[x.id], x);
        else { CARDS.push(x); CARD_MAP[x.id] = x; }
      }
    }
  }

  function fxText(f) {
    switch (f.t) {
      case 'face': return `敵リーダーに${f.v}ダメージ`;
      case 'heal': return `自分のリーダーを${f.v}回復`;
      case 'draw': return `カードを${f.v}枚引く`;
      case 'aoe': return `敵ユニット全体に${f.v}ダメージ`;
      case 'dmg': return `${f.v}ダメージ`;
      case 'destroy': return '破壊する';
      case 'buff': return `+${f.a}/+${f.h}する`;
      case 'buffAll': return `味方ユニット全体を+${f.a}/+${f.h}`;
      case 'selfDmg': return `自分のリーダーに${f.v}ダメージ`;
      case 'rushAll': return `味方全員の攻撃力+${f.a}、すぐ攻撃できる`;
      case 'shieldAll': return '味方全員に聖盾';
      case 'manaFull': return 'マナが全回復';
    }
    return '';
  }

  function describe(card) {
    const parts = [];
    if (card.kw.length) parts.push(card.kw.map((k) => KEYWORDS[k].name).join('・'));
    if (card.fx.length) {
      let t = card.fx.map(fxText).join('。');
      if (card.target) t = `${TARGETS[card.target]}に${t}`;
      parts.push((card.type === 'unit' ? '登場時：' : '') + t);
    }
    return parts.join('\n');
  }

  // ---- コンボ（手札で役を揃えると発動できる） ----
  // cards：揃えるカード / elements：その属性のカードを1枚ずつ（カードは何でもよい）
  const COMBOS = [
    { id: 'swordshield', name: '剣と盾', icon: '🗡️', el: 'fire', cards: ['f2', 'l2'], target: 'allyUnit', fx: [{ t: 'buff', a: 2, h: 2 }] },
    { id: 'night', name: '夜の使い', icon: '🦇', el: 'dark', cards: ['d1', 'd5'], fx: [{ t: 'face', v: 3 }, { t: 'heal', v: 3 }] },
    { id: 'dragon', name: '竜の盟約', icon: '🐉', el: 'wind', cards: ['n7', 'f8'], target: 'enemyUnit', fx: [{ t: 'destroy' }, { t: 'draw', v: 1 }] },
    { id: 'flame3', name: '炎の三銃士', icon: '🔥', el: 'fire', cards: ['f1', 'f2', 'f4'], fx: [{ t: 'aoe', v: 2 }] },
    { id: 'sea3', name: '海の守り', icon: '🌊', el: 'water', cards: ['w1', 'w2', 'w4'], fx: [{ t: 'heal', v: 8 }] },
    { id: 'gale3', name: '疾風迅雷', icon: '🌪️', el: 'wind', cards: ['n1', 'n2', 'n4'], fx: [{ t: 'rushAll', a: 1 }] },
    { id: 'holy3', name: '聖なる誓い', icon: '✨', el: 'light', cards: ['l1', 'l2', 'l4'], fx: [{ t: 'shieldAll' }] },
    { id: 'dark3', name: '闇夜の宴', icon: '🌑', el: 'dark', cards: ['d1', 'd2', 'd4'], fx: [{ t: 'face', v: 5 }] },
    { id: 'four', name: '四天の集い', icon: '👑', el: 'light', cards: ['f6', 'w5', 'n5', 'd7'], fx: [{ t: 'aoe', v: 3 }, { t: 'draw', v: 2 }] },
    { id: 'five', name: '五行の調べ', icon: '🌈', el: 'rainbow', elements: ['fire', 'water', 'wind', 'light', 'dark'], fx: [{ t: 'draw', v: 3 }, { t: 'manaFull' }] },
  ];
  const COMBO_MAP = {};
  COMBOS.forEach((c) => (COMBO_MAP[c.id] = c));
  const comboSize = (cb) => (cb.cards || cb.elements).length;
  function comboText(cb) {
    const t = cb.fx.map(fxText).join('、');
    return cb.target ? `${TARGETS[cb.target]}に${t}` : t;
  }
  // 手札（[{uid,id}]）から役に使うカードを選ぶ。揃っていなければ null
  function comboPick(hand, cb) {
    const used = new Set(), out = [];
    if (cb.cards) {
      for (const id of cb.cards) {
        const c = hand.find((x) => baseId(x.id) === id && !used.has(x.uid));
        if (!c) return null;
        used.add(c.uid); out.push(c.uid);
      }
    } else {
      for (const el of cb.elements) {
        // その属性でいちばんコストの低いカードを使う
        const c = hand.filter((x) => CARD_MAP[x.id].el === el && !used.has(x.uid)).sort((a, b) => CARD_MAP[a.id].cost - CARD_MAP[b.id].cost)[0];
        if (!c) return null;
        used.add(c.uid); out.push(c.uid);
      }
    }
    return out;
  }
  // 画面用：役の各枠が埋まっているか
  function comboProgress(hand, cb) {
    const used = new Set();
    const slots = (cb.cards || cb.elements).map((key) => {
      const c = cb.cards
        ? hand.find((x) => baseId(x.id) === key && !used.has(x.uid))
        : hand.filter((x) => CARD_MAP[x.id].el === key && !used.has(x.uid)).sort((a, b) => CARD_MAP[a.id].cost - CARD_MAP[b.id].cost)[0];
      if (c) used.add(c.uid);
      return { key, uid: c ? c.uid : null };
    });
    const have = slots.filter((x) => x.uid).length;
    return { slots, have, size: slots.length, ready: have === slots.length };
  }

  const RULES = {
    DECK_SIZE: 20,
    MAX_HP: 25,
    MAX_MANA: 10,
    MAX_FIELD: 5,
    MAX_HAND: 9,
    TURN_SECONDS: 75,
    PACKS: {
      normal:  { name: 'スタンダードパック', price: 100, count: 5, desc: '5枚入り' },
      premium: { name: 'プレミアムパック', price: 300, count: 5, desc: '5枚入り・SR以上1枚確定' },
    },
  };

  // 同じカードの枚数制限はなし（持っている枚数までならいくつでも入れられる）
  function maxCopies(card) { return Infinity; }

  // デッキの検証。collection は {cardId: 枚数}
  function validateDeck(deck, collection) {
    if (!Array.isArray(deck)) return 'デッキの形式が不正です';
    if (deck.length !== RULES.DECK_SIZE) return `デッキはちょうど${RULES.DECK_SIZE}枚にしてください`;
    const counts = {};
    for (const id of deck) {
      const c = CARD_MAP[id];
      if (!c) return '存在しないカードがあります';
      counts[id] = (counts[id] || 0) + 1;
      if (counts[id] > maxCopies(c)) return `「${c.name}」は${maxCopies(c)}枚までです`;
      if (collection && counts[id] > (collection[id] || 0)) return `「${c.name}」の所持枚数が足りません`;
    }
    return null;
  }

  const TITLES = [
    { id: 'rookie', name: '駆け出しの決闘者', desc: '最初から持っている称号' },
    { id: 'win1', name: '初勝利', desc: '対戦で1勝する' },
    { id: 'win10', name: '歴戦の戦士', desc: '対戦で10勝する' },
    { id: 'win50', name: '伝説の決闘者', desc: '対戦で50勝する' },
    { id: 'level5', name: '成長株', desc: 'レベル5に到達する' },
    { id: 'level10', name: 'ベテラン', desc: 'レベル10に到達する' },
    { id: 'collector', name: 'コレクター', desc: '20種類のカードを集める' },
    { id: 'complete', name: '図鑑マスター', desc: '全種類のカードを集める' },
    { id: 'lucky', name: '幸運の持ち主', desc: 'ウルトラレアを手に入れる' },
    { id: 'merchant', name: '商人', desc: 'マーケットで3回売る' },
    { id: 'trader', name: '交渉人', desc: 'トレードを3回成立させる' },
    { id: 'social', name: '人気者', desc: 'フレンドを5人つくる' },
    { id: 'rate1200', name: 'ランカー', desc: 'レート1200に到達する' },
  ];
  const TITLE_MAP = {};
  TITLES.forEach((t) => (TITLE_MAP[t.id] = t));

  const AVATARS = ['🧙', '🧝', '🧛', '🧜', '🥷', '🤴', '👸', '🦸', '🐲', '🦊', '🐱', '🐻', '🦁', '🐼', '🤖', '👻'];

  function levelInfo(xp) {
    // レベルnからn+1に必要な経験値は 100 + 50*(n-1)
    let level = 1, rest = xp;
    while (rest >= 100 + 50 * (level - 1)) { rest -= 100 + 50 * (level - 1); level++; }
    return { level, cur: rest, need: 100 + 50 * (level - 1) };
  }

  const api = { BASE_COUNT, FOIL_RATE, foilOf, baseId, CUSTOM_LIMITS, normalizeCustom, registerCustom, ELEMENTS, RARITY, KEYWORDS, TARGETS, CARDS, CARD_MAP, COMBOS, COMBO_MAP, comboSize, comboText, comboPick, comboProgress, RULES, TITLES, TITLE_MAP, AVATARS, describe, maxCopies, validateDeck, levelInfo };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CardData = api;
})(typeof window !== 'undefined' ? window : globalThis);
