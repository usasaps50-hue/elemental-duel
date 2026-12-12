# 🌐 インターネットに公開する手順（GitHub + Supabase + Google Cloud Run）

全体の流れ：**GitHub にコードを置く → Supabase に保存場所を作る → Cloud Run で起動する**
一度設定すれば、以降は GitHub にコードを送るだけで自動的に更新されます。

---

## ① GitHub：コードを置く

1. https://github.com/new を開く
2. Repository name に `elemental-duel` と入力
3. **Private**（非公開）を選ぶ
4. 「Add a README」などのチェックは **すべて外したまま**「Create repository」
5. 表示されたページの URL（例 `https://github.com/あなたの名前/elemental-duel`）を Claude に伝える
   → Claude がコードを送ります（push）

---

## ② Supabase：セーブデータの保存場所を作る

1. https://supabase.com/dashboard で「New project」
   - Name：`elemental-duel`
   - Database Password：自動生成でOK（この手順では使いません）
   - Region：**Northeast Asia (Tokyo)**
2. 作成が終わったら左メニュー「**SQL Editor**」→ このフォルダの `supabase/schema.sql` の中身を貼り付けて「**Run**」
   → 「Success」と出ればOK
3. 左下「**Project Settings**」→「**API Keys**」（または「Data API」）で次の2つをメモ
   - **Project URL**（`https://xxxx.supabase.co`）
   - **secret キー**（`sb_secret_...`）または旧形式の **service_role キー**
   > ⚠️ secret キーは「何でもできる鍵」です。チャットやGitHubには貼らず、次の Cloud Run の画面に直接入力してください。

---

## ③ Google Cloud Run：ゲームサーバーを起動する

1. https://console.cloud.google.com/run を開く（初回はプロジェクト作成と請求先アカウントの登録が必要です）
2. 「**サービスを作成**」（Create service）
3. 「**リポジトリから継続的にデプロイする**」→「**Cloud Build を設定**」
   - GitHub と連携し、`elemental-duel` リポジトリを選ぶ
   - ブランチ：`^main$`
   - ビルドタイプ：**Dockerfile**（ソースの場所 `/Dockerfile`）
4. 設定項目
   | 項目 | 値 |
   |---|---|
   | サービス名 | `elemental-duel` |
   | リージョン | `asia-northeast1`（東京） |
   | 認証 | **未認証の呼び出しを許可**（誰でもアクセスできる） |
   | 課金 | リクエストベース |
   | 最小インスタンス数 | `0`（常時起動したいなら `1`。月数千円かかります） |
   | **最大インスタンス数** | **`1`**（必須：対戦の状態をサーバー1台で管理しているため） |
5. 「コンテナ、ボリューム、ネットワーキング、セキュリティ」を開く
   - **リクエストのタイムアウト**：`3600` 秒
   - 「変数とシークレット」に環境変数を追加
     | 名前 | 値 |
     |---|---|
     | `SUPABASE_URL` | ②でメモした Project URL |
     | `SUPABASE_SERVICE_KEY` | ②でメモした secret キー |
6. 「作成」→ 数分でビルドが終わると `https://elemental-duel-xxxxx.a.run.app` のURLが出ます 🎉
   このURLを友達に送れば、スマホでもPCでも遊べます。

---

## 費用の目安

- **GitHub**：無料
- **Supabase**：無料プラン（500MBまで）で十分です。ただし**1週間アクセスがないと一時停止**します（ダッシュボードから再開可能）
- **Cloud Run**：最小インスタンス0なら、少人数で遊ぶ程度は無料枠内に収まることが多いです
  （遊んでいない間はサーバーが止まり、最初のアクセスで数秒かけて起動します）

## 更新のしかた

コードを直したら GitHub に push するだけで、Cloud Run が自動で作り直します。

```bash
git add -A && git commit -m "更新内容" && git push
```

## うまくいかないとき

- Cloud Run の「ログ」に `Supabase から読み込めません` → URL・キーの入力ミスか、schema.sql の実行忘れ
- 対戦がときどき途切れる → 最大インスタンス数が `1` になっているか確認
