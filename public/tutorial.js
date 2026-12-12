// ================= チュートリアル =================
// 流れ：① ガイドつきの練習対戦 → ② 無料のチュートリアルパック（中身は固定）→ ③ デッキに入れて保存 → 完了報酬
(function () {
  const GUIDE = { name: 'ガイドのホー', face: '🦉' };
  let tutRoot = null, cur = null, placeTimer = null;

  // ---------- ガイド表示（吹き出し＋光る枠＋指） ----------
  function coach(o) {
    if (!tutRoot) { tutRoot = document.createElement('div'); tutRoot.id = 'tut-root'; document.body.appendChild(tutRoot); }
    const key = o.key || o.text;
    if (cur && cur.key === key) { cur.target = o.target; place(); return; }
    cur = { ...o, key };
    tutRoot.innerHTML = `<div class="tut-ring" style="display:none"></div><div class="tut-finger" style="display:none">👆</div>
      <div class="tut-bubble"><div class="who">${GUIDE.face}</div><div class="grow"><div class="name">${GUIDE.name}</div><div class="txt">${o.text}</div>
      ${o.buttons && o.buttons.length ? `<div class="btns">${o.buttons.map((b, i) => `<button class="btn ${b.cls || 'primary'}" data-i="${i}">${b.label}</button>`).join('')}</div>` : ''}</div></div>`;
    tutRoot.querySelectorAll('.tut-bubble .btn').forEach((el) => (el.onclick = () => o.buttons[+el.dataset.i].fn()));
    place();
    if (!placeTimer) placeTimer = setInterval(place, 250);
  }
  function coachOff() {
    cur = null;
    if (tutRoot) tutRoot.innerHTML = '';
    clearInterval(placeTimer); placeTimer = null;
  }
  function visible(el) { if (!el) return null; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 ? el : null; }
  function place() {
    if (!cur || !tutRoot) return;
    const ring = tutRoot.querySelector('.tut-ring'), finger = tutRoot.querySelector('.tut-finger'), bub = tutRoot.querySelector('.tut-bubble');
    if (!bub) return;
    const el = visible(typeof cur.target === 'function' ? cur.target() : null);
    const H = innerHeight;
    if (!el) {
      ring.style.display = finger.style.display = 'none';
      bub.style.top = ''; bub.style.bottom = (cur.low ? 90 : Math.round(H * 0.38)) + 'px';
      return;
    }
    const r = el.getBoundingClientRect(), pad = 6;
    Object.assign(ring.style, { display: 'block', left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px' });
    const below = r.top + r.height / 2 < H / 2;
    // 指：対象の下（下側にある対象なら上）から指す
    finger.style.display = 'block';
    finger.style.left = r.left + r.width / 2 + 'px';
    if (below) { finger.style.top = r.bottom + 2 + 'px'; finger.textContent = '👆'; }
    else { finger.style.top = r.top - 44 + 'px'; finger.textContent = '👇'; }
    const bh = bub.offsetHeight;
    if (below) { bub.style.bottom = ''; bub.style.top = Math.min(H - bh - 10, r.bottom + 50) + 'px'; }
    else if (document.querySelector('.b-preview')) { bub.style.bottom = ''; bub.style.top = '70px'; } // カードの詳細を隠さない
    else { bub.style.top = ''; bub.style.bottom = Math.min(H - bh - 10, H - r.top + 52) + 'px'; }
  }
  addEventListener('resize', place);

  // ---------- 対戦チュートリアル ----------
  const q = (s) => document.querySelector(s);
  const g = () => S.game;
  const handEl = (id) => { const c = g().me.hand.find((x) => x.id === id); return c && q(`.b-hand [data-uid="${c.uid}"]`); };
  const unitEl = (side, id) => { const u = (side === 'me' ? g().me : g().opp).field.find((x) => x.id === id); return u && q(`.unit[data-uid="${u.uid}"]`); };
  const onField = (side, id) => (side === 'me' ? g().me : g().opp).field.some((u) => u.id === id);
  const selIs = (kind, id) => S.sel && S.sel.kind === kind && (kind === 'hand' ? S.sel.id === id : unitId(S.sel.uid) === id);
  const unitId = (uid) => { const u = g().me.field.find((x) => x.uid === uid); return u && u.id; };
  const heroOpp = () => q('[data-hero="opp"]');
  const endBtn = () => q('.b-endbtn');
  const playBtn = () => q('.b-preview .btn');
  const myTurn = (n) => g().myTurn && g().turnNo >= n;

  // 各ステップ：text（説明）、hi（光らせる場所）、allow（その時に押してよい操作）、done（クリア条件）、next（「次へ」ボタンで進む説明だけのステップ）
  const STEPS = [
    { next: true, text: 'ようこそ！ここが<b>対戦画面</b>だよ。下があなた、上が相手（練習用かかし）。<br>相手リーダーの<b>HPを0にしたら勝ち</b>！かかしのHPは10だよ。', hi: heroOpp },
    { next: true, text: '💎 これが<b>マナ</b>。カードを出すのに使うエネルギーで、<b>毎ターン1ずつ増える</b>よ。<br>カードの<b>左上の青い数字</b>が、出すのに必要なマナ（コスト）だよ。', hi: () => document.querySelectorAll('.b-bar')[1]?.querySelector('.mana') },
    { text: '手札の「<b>火の子トカゲ</b>」（コスト1）を<b>タップ</b>してみよう！', hi: () => handEl('f1'), allow: ['hand:f1'], done: () => selIs('hand', 'f1') || onField('me', 'f1') },
    { text: 'カードの詳しい情報が出たね。<b>左下の数字が攻撃力</b>、<b>右下の数字が体力</b>。<br>「<b>▶ 使う</b>」を押して（もう一度タップでもOK）場に出そう！', hi: playBtn, allow: ['hand:f1', 'play'], done: () => onField('me', 'f1') },
    { text: 'ユニットが場に出た！<br>出したターンは<b>まだ攻撃できない</b>んだ。「<b>ターン終了</b>」を押そう。', hi: endBtn, allow: ['end'], done: () => g().turnNo >= 2 },
    { text: '相手のターン…かかしが動くのを待とう。', allow: [], done: () => myTurn(3) },
    { text: 'かかしが「<b>影のコウモリ</b>」を出した！<br>あなたのトカゲが<b>緑に光っている</b>＝攻撃できる合図。<b>トカゲをタップ</b>しよう。', hi: () => unitEl('me', 'f1'), allow: ['me:f1'], done: () => selIs('unit', 'f1') || !onField('opp', 'd1') },
    { text: '攻撃する相手を選ぼう。<b>コウモリをタップ</b>！', hi: () => unitEl('opp', 'd1'), allow: ['opp:d1'], done: () => !onField('opp', 'd1') },
    { next: true, text: 'ユニット同士で戦うと、<b>お互いに攻撃力ぶんのダメージ</b>を受けるよ。<br>トカゲ（攻2・体1）とコウモリ（攻2・体1）は<b>相打ち</b>になったね。' },
    { text: '次は「<b>疾風の鷹</b>」。⚡<b>速攻</b>を持つユニットは、<b>出したターンにすぐ攻撃できる</b>！<br>タップして場に出そう。', hi: () => (selIs('hand', 'n2') ? playBtn() : handEl('n2')), allow: ['hand:n2', 'play'], done: () => onField('me', 'n2') },
    { text: '鷹をタップ → 相手の<b>リーダー（🎯）をタップ</b>して、直接攻撃しよう！', hi: () => (selIs('unit', 'n2') ? heroOpp() : unitEl('me', 'n2')), allow: ['me:n2', 'hero'], done: () => g().opp.hp < 10 },
    { text: 'ナイス！かかしのHPが減った！<br>もう出せるカードはないので「<b>ターン終了</b>」。', hi: endBtn, allow: ['end'], done: () => g().turnNo >= 4 },
    { text: '相手のターン…', allow: [], done: () => myTurn(5) },
    { next: true, text: 'かかしが「<b>光の盾兵</b>」を出した。🛡マークは<b>守護</b>。<br>守護のユニットがいると、<b>先にそれを倒さないと</b>リーダーや他のユニットを攻撃できないんだ。', hi: () => unitEl('opp', 'l2') },
    { text: 'スペル「<b>祝福</b>」を使おう。スペルは<b>1回きりの魔法</b>だよ。<br>まずは<b>祝福をタップ</b>！', hi: () => handEl('l3'), allow: ['hand:l3'], done: () => selIs('hand', 'l3') || (g().me.field.find((u) => u.id === 'n2') || {}).atk >= 4 },
    { text: '対象をとるスペルは、<b>光っている対象をタップ</b>して使うよ。<br><b>鷹をタップ</b>して祝福をかけよう（攻撃力+2・体力+2）！', hi: () => unitEl('me', 'n2'), allow: ['me:n2'], done: () => (g().me.field.find((u) => u.id === 'n2') || {}).atk >= 4 },
    { text: 'パワーアップした鷹（攻4）で、<b>盾兵（体4）を攻撃</b>して倒そう！<br>鷹をタップ → 盾兵をタップ。', hi: () => (selIs('unit', 'n2') ? unitEl('opp', 'l2') : unitEl('me', 'n2')), allow: ['me:n2', 'opp:l2'], done: () => !onField('opp', 'l2') },
    { text: '守護を突破！残りのマナで「<b>潮騒の兵士</b>」（コスト2）を出そう。', hi: () => (selIs('hand', 'w2') ? playBtn() : handEl('w2')), allow: ['hand:w2', 'play'], done: () => onField('me', 'w2') },
    { text: '「<b>ターン終了</b>」！', hi: endBtn, allow: ['end'], done: () => g().turnNo >= 6 },
    { text: '相手のターン…', allow: [], done: () => myTurn(7) },
    { text: 'とどめの準備！「<b>火炎弾</b>」は敵1体（<b>リーダーもOK</b>）に3ダメージ。<br>火炎弾をタップ → <b>相手のリーダーをタップ</b>！', hi: () => (selIs('hand', 'f3') ? heroOpp() : handEl('f3')), allow: ['hand:f3', 'hero'], done: () => g().opp.hp <= 5 },
    { free: true, text: 'あとは自由にやってみよう！<b>緑に光るユニット</b>で相手のリーダーを攻撃して、HPを0にすれば勝ち！' },
  ];

  function stepNow() {
    if (!S.tutBattle) return null;
    let st = S.tutBattle;
    while (st.i < STEPS.length - 1) {
      const s = STEPS[st.i];
      if (s.next ? st.ack[st.i] : s.done && s.done()) { st.i++; continue; }
      // 台本どおりに進められない状態（カードが無いなど）が3秒続いたら自由モードへ
      // （操作した直後でサーバーの返事待ちのときは一瞬だけこの状態になるので、すぐには切り替えない）
      if (s.hi && !s.next && g().myTurn && !s.hi() && !S.sel && !S.preview) {
        if (!st.stuck) { st.stuck = Date.now(); setTimeout(tutBattleTick, 3100); }
        else if (Date.now() - st.stuck > 3000) { st.stuck = 0; st.i = STEPS.length - 1; continue; }
      } else st.stuck = 0;
      break;
    }
    return STEPS[st.i];
  }

  function tutBattleTick() {
    const G = g();
    if (!G || G.mode !== 'tutorial') { if (S.tutBattle) { S.tutBattle = null; coachOff(); } return; }
    if (!S.tutBattle || S.tutBattle.id !== G.id) S.tutBattle = { id: G.id, i: 0, ack: {} };
    if (S.result || G.result || S.tutBattle.hide) { coachOff(); return; }
    const s = stepNow();
    const i = S.tutBattle.i;
    coach({
      key: 'b' + i, text: s.text, target: s.hi, low: s.low,
      buttons: s.next ? [{ label: '次へ ▶', fn: () => { S.tutBattle.ack[i] = true; tutBattleTick(); } }]
        : s.free ? [{ label: 'OK！', fn: () => { S.tutBattle.hide = true; coachOff(); } }] : [],
    });
  }

  // 操作の制限：ガイドの指示と違う操作はさせない
  function tutGate(kind, uid) {
    const G = g();
    if (!G || G.mode !== 'tutorial' || !S.tutBattle || S.result) return true;
    const s = stepNow();
    if (!s || s.free) return true;
    let key = kind;
    if (kind === 'hand') { const c = G.me.hand.find((x) => x.uid === uid); key = 'hand:' + (c && c.id); }
    if (kind === 'me' || kind === 'opp') { const u = (kind === 'me' ? G.me : G.opp).field.find((x) => x.uid === uid); key = kind + ':' + (u && u.id); }
    if ((s.allow || []).includes(key)) return true;
    const b = document.querySelector('.tut-bubble');
    if (b) { b.classList.remove('tut-nudge'); void b.offsetWidth; b.classList.add('tut-nudge'); }
    return false;
  }

  // ---------- 対戦以外の流れ ----------
  const navBtn = (page) => [...document.querySelectorAll(`.navbtn[onclick="A.go('${page}')"]`)].find((e) => visible(e));
  let welcomeShown = false;

  function tutFlow() {
    const m = S.me;
    if (!m || S.game || m.gameId || document.querySelector('.po')) return;
    if (S.tutBattle) return;
    const step = m.tut || 'done';
    if (step === 'done') { if (cur && cur.flow) coachOff(); return; }
    if ($('#modal-root').innerHTML) return;

    if (step === 'start') {
      if (welcomeShown) {
        if (welcomeOff) return;
        return coach({ flow: true, key: 'f-start', low: true, text: 'チュートリアルの<b>練習対戦</b>がまだだよ。やってみよう！',
          buttons: [{ label: 'あとで', cls: 'ghost', fn: () => { welcomeOff = true; coachOff(); } }, { label: '⚔️ 練習対戦', fn: startBattle }] });
      }
      welcomeShown = true;
      coachOff();
      return modal(`<div class="col" style="align-items:center;text-align:center;gap:10px">
        <div style="font-size:64px">${GUIDE.face}</div>
        <h2>はじめまして！</h2>
        <p style="line-height:1.7;margin:0">ガイドの<b>ホー</b>だよ。<br>エレメンタル・デュエルは、ユニットや魔法のカードで戦う<b>対戦カードゲーム</b>。<br>まずは<b>実際に対戦しながら</b>ルールを覚えよう！</p>
        <div class="small muted">練習対戦 → カードパック → デッキ作り の順に進むよ（最後に 🪙${300} プレゼント）</div>
        <button class="btn primary block" onclick="A.closeModal();Tut.startBattle()">⚔️ 練習対戦をはじめる</button>
        <button class="btn ghost block small" onclick="Tut.skipAsk()">チュートリアルを飛ばす</button></div>`, { locked: true });
    }

    if (step === 'pack') {
      if (S.page !== 'shop') return coach({ flow: true, key: 'f-pack-nav', text: '練習対戦クリアおめでとう！🎉<br>次は<b>カードを手に入れよう</b>。「<b>ショップ</b>」へ行ってみて！', target: () => navBtn('shop') });
      return coach({ flow: true, key: 'f-pack', text: 'ここがショップ。コインでカードパックが買えるよ。<br>今回は特別に<b>無料のチュートリアルパック</b>を開けてみよう！', target: () => q('#tut-pack-btn') });
    }

    if (step === 'deck') {
      if (S.page !== 'cards') return coach({ flow: true, key: 'f-deck-nav', text: '手に入れたカードを<b>デッキに入れよう</b>！<br>「<b>カード</b>」を開いてね。', target: () => navBtn('cards') });
      if (S.sub.cards !== 'deck') return coach({ flow: true, key: 'f-deck-tab', text: 'ここは持っているカードの一覧（図鑑）。<br>「<b>🗂 デッキ編集</b>」を開こう。', target: () => [...document.querySelectorAll('.tab')].find((e) => e.textContent.includes('デッキ')) });
      const changed = S.deck && S.deck.slice().sort().join() !== m.deck.slice().sort().join();
      if (!changed) return coach({ flow: true, key: 'f-deck-auto', text: '対戦で使う<b>デッキは20枚</b>（同じカードは持っている枚数まで入れられる）。<br>「<b>おまかせ</b>」を押すと、<b>レアカードを優先</b>して自動で組んでくれるよ！', target: () => [...document.querySelectorAll('.deckbar .btn')].find((e) => e.textContent.includes('おまかせ')) });
      return coach({ flow: true, key: 'f-deck-save', text: 'さっき引いた<b>レアカード</b>が入ったね！<br>「<b>保存</b>」を押してデッキを完成させよう。', target: () => [...document.querySelectorAll('.deckbar .btn')].find((e) => e.textContent.includes('保存')) });
    }
  }
  let welcomeOff = false;

  const startBattle = () => run(async () => { coachOff(); await api('/api/tutorial/battle', {}); S.result = null; S.lastSeq = -1; applyGame(await api('/api/game')); });

  const openPack = () => run(async () => {
    coachOff();
    const r = await api('/api/tutorial/pack', {});
    setMe(r.me);
    PackFx.open(r.cards, {
      pack: 'tutorial',
      buttons: [{ label: '次へ ▶', cls: 'primary', fn: () => { renderPage(); setTimeout(() => {
        modal(`<div class="col" style="align-items:center;text-align:center;gap:10px"><div style="font-size:56px">${GUIDE.face}</div>
          <h3>レアカードが出たね！</h3><p style="line-height:1.7;margin:0">カードには <b>N（ノーマル）・R（レア）・SR・UR</b> の4種類のレアリティがあるよ。<br>レアなカードほど強い効果を持っているんだ。<br>同じカードがダブったら、<b>マーケットで売ったり</b>フレンドと<b>トレード</b>できるよ。</p>
          <button class="btn primary block" onclick="A.closeModal();Tut.flow()">次へ ▶</button></div>`, { locked: true });
      }, 50); } }],
    });
  });

  async function finish() {
    const r = await api('/api/tutorial/done', {});
    setMe(r.me); coachOff(); renderPage();
    modal(`<div class="col" style="align-items:center;text-align:center;gap:10px">
      <div style="font-size:56px">🎉</div><h2>チュートリアル完了！</h2>
      <p style="margin:0">お祝いに <b class="coin">${r.reward}</b> コインをプレゼント！</p>
      <div class="panel small" style="text-align:left;line-height:1.8;width:100%">
        ⚔️ <b>ランク対戦</b>：世界中のプレイヤーと対戦<br>
        🤖 <b>CPU対戦</b>：いつでも練習できる<br>
        🌟 <b>コンボ</b>：手札で役を揃えると、対戦画面の右の「COMBO」から必殺技が出せる<br>
        🎁 <b>ショップ</b>：コインでカードパックを開ける<br>
        🏪 <b>マーケット</b>：好きな値段でカードを売り買い<br>
        👥 <b>フレンド</b>：フレンド対戦・トレード・プロフィールを見る
      </div>
      <p class="small muted" style="margin:0">コインは対戦・レベルアップ・デイリーボーナスで手に入るよ。がんばってね！ ${GUIDE.face}</p>
      <button class="btn primary block" onclick="A.closeModal();A.go('home')">ホームへ</button></div>`, { locked: true });
  }

  function skipAsk() {
    modal(`<h3>チュートリアルを飛ばしますか？</h3><p class="muted small">飛ばすとチュートリアルの報酬（🪙300）はもらえません。練習対戦はホームの「遊び方」からいつでもできます。</p>
      <div class="row"><button class="btn ghost grow" onclick="A.closeModal();Tut.flow()">戻る</button><button class="btn ng grow" onclick="Tut.skip()">飛ばす</button></div>`, { locked: true });
  }
  const skip = () => run(async () => { const r = await api('/api/tutorial/done', { skip: true }); closeModal(); setMe(r.me); coachOff(); renderPage(); });

  window.Tut = { flow: tutFlow, battleTick: tutBattleTick, gate: tutGate, startBattle, openPack, finish, skipAsk, skip, off: coachOff };
})();
