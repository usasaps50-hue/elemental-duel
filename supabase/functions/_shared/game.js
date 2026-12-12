// 対戦エンジン（サーバー側で全ルールを判定する）
import './cards.js';
const { CARD_MAP, RULES, COMBOS, COMBO_MAP, comboPick } = globalThis.CardData;

const newUid = () => 'c' + crypto.randomUUID().replace(/-/g, '').slice(0, 10);

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

class GameError extends Error {}

class Game {
  constructor(id, mode, a, b) {
    this.id = id;
    this.mode = mode; // rank | friend | cpu
    this.players = [a, b].map((p) => ({
      userId: p.userId, name: p.name, avatar: p.avatar, title: p.title, cpu: !!p.cpu, rating: p.rating || 0,
      hp: RULES.MAX_HP, mana: 0, maxMana: 0, fatigue: 0, timeouts: 0,
      deck: shuffle(p.deck.map((id) => ({ uid: newUid(), id }))),
      hand: [], field: [],
    }));
    this.turn = Math.random() < 0.5 ? 0 : 1;
    this.turnNo = 0;
    this.log = [];
    this.events = [];
    this.seq = 0;
    this.winner = null; // 0 | 1 | 'draw'
    this.endReason = '';
    this.startedAt = Date.now();
    this.turnEndsAt = 0;
  }

  // データベースに保存した状態から復元する
  static from(state) { return Object.assign(Object.create(Game.prototype), state); }

  start() {
    const first = this.turn;
    for (let i = 0; i < 3; i++) { this.draw(0, true); this.draw(1, true); }
    this.draw(1 - first, true); // 後攻は1枚多く引く
    this.addLog(`${this.players[first].name} の先攻で開始！`);
    this.startTurn();
  }

  addLog(t) { this.log.push(t); if (this.log.length > 40) this.log.shift(); }
  ev(e) { this.events.push(e); }

  draw(pi, quiet) {
    const p = this.players[pi];
    if (!p.deck.length) {
      p.fatigue++;
      p.hp -= p.fatigue;
      this.ev({ t: 'hero', side: pi, v: -p.fatigue });
      this.addLog(`${p.name} は山札切れで${p.fatigue}ダメージ`);
      return;
    }
    const c = p.deck.pop();
    if (p.hand.length >= RULES.MAX_HAND) {
      if (!quiet) this.addLog(`${p.name} の手札があふれて「${CARD_MAP[c.id].name}」が破棄された`);
      return;
    }
    p.hand.push(c);
  }

  startTurn() {
    const p = this.players[this.turn];
    this.turnNo++;
    p.maxMana = Math.min(RULES.MAX_MANA, p.maxMana + 1);
    p.mana = p.maxMana;
    p.field.forEach((u) => (u.canAttack = true));
    this.draw(this.turn);
    // チュートリアルは時間制限なし
    this.turnEndsAt = Date.now() + (this.mode === 'tutorial' ? 86400 : RULES.TURN_SECONDS) * 1000;
    this.checkWin();
  }

  findUnit(uid) {
    for (let s = 0; s < 2; s++) {
      const u = this.players[s].field.find((x) => x.uid === uid);
      if (u) return { u, side: s };
    }
    return null;
  }

  damageUnit(u, side, v) {
    if (v <= 0) return;
    if (u.shield) { u.shield = false; this.ev({ t: 'shield', uid: u.uid }); return; }
    u.hp -= v;
    this.ev({ t: 'unit', uid: u.uid, side, v: -v });
  }

  damageHero(side, v) {
    this.players[side].hp -= v;
    this.ev({ t: 'hero', side, v: -v });
  }

  healHero(side, v) {
    const p = this.players[side];
    const before = p.hp;
    p.hp = Math.min(RULES.MAX_HP, p.hp + v);
    if (p.hp > before) this.ev({ t: 'hero', side, v: p.hp - before });
  }

  cleanup() {
    for (let s = 0; s < 2; s++) {
      const p = this.players[s];
      p.field = p.field.filter((u) => {
        if (u.hp <= 0) { this.addLog(`「${CARD_MAP[u.id].name}」が倒された`); this.ev({ t: 'die', uid: u.uid }); return false; }
        return true;
      });
    }
  }

  checkWin() {
    if (this.winner !== null) return;
    const d0 = this.players[0].hp <= 0, d1 = this.players[1].hp <= 0;
    if (d0 && d1) { this.winner = 'draw'; this.endReason = '相打ち'; }
    else if (d0) { this.winner = 1; this.endReason = 'リーダー撃破'; }
    else if (d1) { this.winner = 0; this.endReason = 'リーダー撃破'; }
  }

  assertTurn(pi) {
    if (this.winner !== null) throw new GameError('対戦は終了しています');
    if (this.turn !== pi) throw new GameError('相手のターンです');
  }

  validTarget(pi, card, target) {
    const me = pi, op = 1 - pi;
    if (card.target === 'enemyAny') {
      if (target === 'hero') return { kind: 'hero', side: op };
      const f = this.findUnit(target);
      if (f && f.side === op) return { kind: 'unit', ...f };
    } else if (card.target === 'enemyUnit') {
      const f = this.findUnit(target);
      if (f && f.side === op) return { kind: 'unit', ...f };
    } else if (card.target === 'allyUnit') {
      const f = this.findUnit(target);
      if (f && f.side === me) return { kind: 'unit', ...f };
    }
    return null;
  }

  play(pi, uid, target) {
    this.assertTurn(pi);
    this.events = [];
    this.players[pi].timeouts = 0;
    const p = this.players[pi];
    const idx = p.hand.findIndex((c) => c.uid === uid);
    if (idx < 0) throw new GameError('そのカードは手札にありません');
    const card = CARD_MAP[p.hand[idx].id];
    if (card.cost > p.mana) throw new GameError('マナが足りません');
    let tgt = null;
    if (card.target) {
      tgt = this.validTarget(pi, card, target);
      if (!tgt) throw new GameError('対象を選んでください');
    }
    if (card.type === 'unit' && p.field.length >= RULES.MAX_FIELD) throw new GameError('場がいっぱいです');

    p.mana -= card.cost;
    p.hand.splice(idx, 1);
    this.ev({ t: 'play', side: pi, id: card.id, uid, to: tgt ? (tgt.kind === 'hero' ? 'hero' + tgt.side : tgt.u.uid) : null });
    if (card.type === 'unit') {
      p.field.push({
        uid, id: card.id, atk: card.atk, hp: card.hp, maxHp: card.hp,
        kw: card.kw.slice(), shield: card.kw.includes('shield'), canAttack: card.kw.includes('rush'),
      });
      this.addLog(`${p.name} は「${card.name}」を召喚`);
    } else {
      this.addLog(`${p.name} は「${card.name}」を使用`);
    }
    this.applyFx(pi, card.fx, tgt);
    this.cleanup();
    this.checkWin();
  }

  applyFx(pi, fxList, tgt) {
    const op = 1 - pi;
    for (const f of fxList) {
      switch (f.t) {
        case 'face': this.damageHero(op, f.v); break;
        case 'selfDmg': this.damageHero(pi, f.v); break;
        case 'heal': this.healHero(pi, f.v); break;
        case 'draw': for (let i = 0; i < f.v; i++) this.draw(pi); break;
        case 'aoe': this.players[op].field.forEach((u) => this.damageUnit(u, op, f.v)); break;
        case 'dmg':
          if (tgt.kind === 'hero') this.damageHero(tgt.side, f.v);
          else this.damageUnit(tgt.u, tgt.side, f.v);
          break;
        case 'destroy':
          if (tgt && tgt.kind === 'unit') { tgt.u.hp = 0; this.ev({ t: 'unit', uid: tgt.u.uid, side: tgt.side, v: 0 }); }
          break;
        case 'buff':
          if (tgt && tgt.kind === 'unit') { tgt.u.atk += f.a; tgt.u.hp += f.h; tgt.u.maxHp += f.h; this.ev({ t: 'buff', uid: tgt.u.uid }); }
          break;
        case 'rushAll':
          this.players[pi].field.forEach((u) => { u.atk += f.a; u.canAttack = true; this.ev({ t: 'buff', uid: u.uid }); });
          break;
        case 'shieldAll':
          this.players[pi].field.forEach((u) => { u.shield = true; this.ev({ t: 'buff', uid: u.uid }); });
          break;
        case 'manaFull':
          this.players[pi].mana = this.players[pi].maxMana;
          break;
        case 'buffAll':
          this.players[pi].field.forEach((u) => { u.atk += f.a; u.hp += f.h; u.maxHp += f.h; this.ev({ t: 'buff', uid: u.uid }); });
          break;
      }
    }
  }

  // コンボ：手札の役を使い切って効果を出す（1ターンに1回・マナ不要）
  combo(pi, comboId, target) {
    this.assertTurn(pi);
    this.events = [];
    const p = this.players[pi];
    p.timeouts = 0;
    const cb = COMBO_MAP[comboId];
    if (!cb) throw new GameError('そのコンボはありません');
    if (p.comboTurn === this.turnNo) throw new GameError('コンボは1ターンに1回までです');
    const uids = comboPick(p.hand, cb);
    if (!uids) throw new GameError('役が揃っていません');
    let tgt = null;
    if (cb.target) {
      tgt = this.validTarget(pi, cb, target);
      if (!tgt) throw new GameError('対象を選んでください');
    }
    const ids = uids.map((u) => p.hand.find((c) => c.uid === u).id);
    p.hand = p.hand.filter((c) => !uids.includes(c.uid));
    p.comboTurn = this.turnNo;
    this.ev({ t: 'combo', side: pi, id: cb.id, cards: ids, to: tgt ? (tgt.kind === 'hero' ? 'hero' + tgt.side : tgt.u.uid) : null });
    this.addLog(`${p.name} のコンボ「${cb.name}」！`);
    this.applyFx(pi, cb.fx, tgt);
    this.cleanup();
    this.checkWin();
  }

  attack(pi, attackerUid, target) {
    this.assertTurn(pi);
    this.events = [];
    this.players[pi].timeouts = 0;
    const p = this.players[pi], op = 1 - pi, o = this.players[op];
    const a = p.field.find((u) => u.uid === attackerUid);
    if (!a) throw new GameError('攻撃するユニットを選んでください');
    if (!a.canAttack) throw new GameError('このユニットはまだ攻撃できません');
    if (a.atk <= 0) throw new GameError('攻撃力が0です');
    const guards = o.field.filter((u) => u.kw.includes('guard'));
    if (target === 'hero') {
      if (guards.length) throw new GameError('守護を持つユニットを先に攻撃してください');
      a.canAttack = false;
      this.ev({ t: 'attack', from: a.uid, to: 'hero' + op });
      this.damageHero(op, a.atk);
      this.addLog(`「${CARD_MAP[a.id].name}」がリーダーに${a.atk}ダメージ`);
    } else {
      const d = o.field.find((u) => u.uid === target);
      if (!d) throw new GameError('攻撃対象が見つかりません');
      if (guards.length && !d.kw.includes('guard')) throw new GameError('守護を持つユニットを先に攻撃してください');
      a.canAttack = false;
      this.ev({ t: 'attack', from: a.uid, to: d.uid });
      this.addLog(`「${CARD_MAP[a.id].name}」が「${CARD_MAP[d.id].name}」を攻撃`);
      this.damageUnit(d, op, a.atk);
      this.damageUnit(a, pi, d.atk);
    }
    this.cleanup();
    this.checkWin();
  }

  endTurn(pi, timeout) {
    this.assertTurn(pi);
    this.events = [];
    const p = this.players[pi];
    if (timeout) {
      p.timeouts = (p.timeouts || 0) + 1;
      if (p.timeouts >= 3 && !p.cpu) { this.surrender(pi); this.endReason = `${p.name} が3ターン操作しなかったため終了`; return; }
      this.addLog(`${p.name} は時間切れ`);
    } else p.timeouts = 0;
    this.addLog(`${this.players[pi].name} のターン終了`);
    this.players[pi].field.forEach((u) => (u.canAttack = false));
    this.turn = 1 - pi;
    this.startTurn();
  }

  surrender(pi) {
    if (this.winner !== null) return;
    this.winner = 1 - pi;
    this.surrenderedBy = pi;
    this.endReason = `${this.players[pi].name} が降参`;
    this.addLog(this.endReason);
  }

  view(pi) {
    const pub = (p) => ({
      name: p.name, avatar: p.avatar, title: p.title, cpu: p.cpu, hp: p.hp, mana: p.mana, maxMana: p.maxMana,
      deckCount: p.deck.length, handCount: p.hand.length, field: p.field,
    });
    const me = this.players[pi], op = this.players[1 - pi];
    return {
      id: this.id, mode: this.mode, seq: this.seq, turnNo: this.turnNo, now: Date.now(),
      myTurn: this.turn === pi, turnEndsAt: this.turnEndsAt,
      me: { ...pub(me), hand: me.hand, comboUsed: me.comboTurn === this.turnNo }, opp: pub(op),
      log: this.log.slice(-12), events: this.events.map((e) => {
        const o = 'side' in e ? { ...e, mine: e.side === pi } : { ...e };
        if (typeof o.to === 'string' && o.to.startsWith('hero')) o.to = Number(o.to.slice(4)) === pi ? 'heroMe' : 'heroOpp';
        return o;
      }),
      result: this.winner === null ? null : this.winner === 'draw' ? 'draw' : this.winner === pi ? 'win' : 'lose',
      endReason: this.endReason,
    };
  }
}

// ---- CPU の思考 ----
function cpuNextAction(g) {
  const pi = g.turn, me = g.players[pi], op = g.players[1 - pi];
  // 役が揃っていたらコンボを使う（強い役を優先）
  if (me.comboTurn !== g.turnNo) {
    for (const cb of COMBOS.slice().reverse()) {
      if (!comboPick(me.hand, cb)) continue;
      if (cb.target === 'allyUnit') { if (!me.field.length) continue; return { type: 'combo', id: cb.id, target: me.field.slice().sort((a, b) => b.atk - a.atk)[0].uid }; }
      if (cb.target === 'enemyUnit') { if (!op.field.length) continue; return { type: 'combo', id: cb.id, target: op.field.slice().sort((a, b) => b.atk + b.hp - (a.atk + a.hp))[0].uid }; }
      if (cb.fx.some((f) => f.t === 'aoe') && !op.field.length) continue;
      if (cb.fx.some((f) => f.t === 'rushAll' || f.t === 'shieldAll') && me.field.length < 2) continue;
      return { type: 'combo', id: cb.id };
    }
  }
  const playable = me.hand
    .map((c) => ({ c, card: CARD_MAP[c.id] }))
    .filter((x) => x.card.cost <= me.mana)
    .sort((a, b) => b.card.cost - a.card.cost);

  for (const { c, card } of playable) {
    if (card.type === 'unit') {
      if (me.field.length < RULES.MAX_FIELD) return { type: 'play', uid: c.uid };
      continue;
    }
    const fx = card.fx[0];
    if (card.target === 'allyUnit') {
      if (!me.field.length) continue;
      const t = me.field.slice().sort((a, b) => b.atk - a.atk)[0];
      return { type: 'play', uid: c.uid, target: t.uid };
    }
    if (card.target) {
      const units = op.field.slice();
      if (fx.t === 'destroy') {
        if (!units.length) continue;
        const t = units.sort((a, b) => b.atk + b.hp - (a.atk + a.hp))[0];
        if (t.atk + t.hp < 6) continue;
        return { type: 'play', uid: c.uid, target: t.uid };
      }
      const killable = units.filter((u) => !u.shield && u.hp <= fx.v).sort((a, b) => b.atk - a.atk);
      if (killable.length) return { type: 'play', uid: c.uid, target: killable[0].uid };
      if (card.target === 'enemyAny') return { type: 'play', uid: c.uid, target: 'hero' };
      if (units.length) return { type: 'play', uid: c.uid, target: units.sort((a, b) => b.atk - a.atk)[0].uid };
      continue;
    }
    if (fx.t === 'aoe' && op.field.length < 2) continue;
    if (fx.t === 'heal' && card.fx.length === 1 && me.hp > RULES.MAX_HP - 5) continue;
    return { type: 'play', uid: c.uid };
  }

  const guards = op.field.filter((u) => u.kw.includes('guard'));
  for (const a of me.field) {
    if (!a.canAttack || a.atk <= 0) continue;
    if (guards.length) {
      const t = guards.slice().sort((x, y) => x.hp - y.hp)[0];
      return { type: 'attack', uid: a.uid, target: t.uid };
    }
    const good = op.field
      .filter((e) => !e.shield && a.atk >= e.hp && e.atk < a.hp && e.atk >= 2)
      .sort((x, y) => y.atk - x.atk);
    if (good.length && op.hp > a.atk) return { type: 'attack', uid: a.uid, target: good[0].uid };
    return { type: 'attack', uid: a.uid, target: 'hero' };
  }
  return { type: 'end' };
}

// ---- チュートリアル ----
// 山札は上から引く順番どおりに並べる（draw は配列の末尾から取るので逆順で積む）
const TUT_PLAYER = ['f1', 'n2', 'f3', 'w2', 'l3', 'f2', 'd2', 'w1', 'n1', 'l1', 'f1', 'n2', 'w2', 'd1', 'l2', 'f2', 'n1', 'w1', 'd2', 'l1'];
const TUT_DUMMY = ['d1', 'l2', 'w1', 'l1', 'w1', 'd1', 'l1', 'w1', 'd1', 'l1', 'w1', 'd1', 'l1', 'w1', 'd1', 'l1', 'w1', 'd1', 'l1', 'w1'];
function setupTutorial(g) {
  g.players[0].deck = TUT_PLAYER.slice().reverse().map((id) => ({ uid: newUid(), id }));
  g.players[1].deck = TUT_DUMMY.slice().reverse().map((id) => ({ uid: newUid(), id }));
  g.players[1].hp = 10;
  g.turn = 0;
}
// 練習相手は攻撃しない。手札の先頭から出せるユニットを1ターンに1体だけ出す
function tutorialCpuAction(g) {
  const me = g.players[g.turn];
  if (me.playedThisTurn !== g.turnNo && me.field.length < 3) {
    const c = me.hand.find((x) => CARD_MAP[x.id].type === 'unit' && CARD_MAP[x.id].cost <= me.mana);
    if (c) { me.playedThisTurn = g.turnNo; return { type: 'play', uid: c.uid }; }
  }
  return { type: 'end' };
}

function makeCpuDeck() {
  const ids = Object.keys(CARD_MAP).filter((id) => !CARD_MAP[id].custom && !CARD_MAP[id].foil);
  const pool = shuffle(ids.slice()).slice(0, 14);
  const deck = [];
  for (const id of pool) {
    const n = CARD_MAP[id].rarity === 'UR' ? 1 : 2;
    for (let i = 0; i < n && deck.length < RULES.DECK_SIZE; i++) deck.push(id);
  }
  while (deck.length < RULES.DECK_SIZE) deck.push('w2');
  return deck;
}

export { Game, GameError, cpuNextAction, makeCpuDeck, setupTutorial, tutorialCpuAction };
