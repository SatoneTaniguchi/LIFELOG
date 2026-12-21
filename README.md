# 持ち物チェック

食材・調味料・持ち物を管理するアプリ。Notionと同期。Cloudflare Workersで公開。

## しくみ
- `public/` … アプリ本体(ホーム画面に追加できるPWA)
- `src/worker.js` … Notionとの中継。トークンはここだけが持つ
- 合言葉(`APP_KEY`)を知っている人だけがNotionを読み書きできる

## 設定(1回だけ)
1. Notion: https://www.notion.so/profile/integrations で内部インテグレーションを作り、トークンをコピー。
   「持ち物チェック」ページの「…」→接続→そのインテグレーションを追加。
2. Cloudflare: Workers & Pages → 作成 → このGitHubリポジトリをインポート。
3. 設定 → 変数とシークレットに追加(種類はシークレット)
   - `NOTION_TOKEN` : 1のトークン
   - `APP_KEY` : 自分で決めた合言葉
4. 発行されたURLをSafariで開き、合言葉を入力 → 共有 → ホーム画面に追加。
