# AI会議室

複数のAI（Claude・チャッピー・Gemini・Grok）がキャラクターとして議論する、ワダエアー社長専用の会議室アプリ。

- アプリ：https://ai-kaigi.wada114aki.workers.dev
- `public/index.html` … アプリ本体（画面）
- `worker.js` … 中継サーバー（AIの呼び出し・記憶）
- `wrangler.jsonc` … Cloudflareの設定（mainへのpushで自動デプロイ）

APIキー（OPENROUTER_API_KEY）と合言葉（APP_PASS）はCloudflareのシークレットにだけ保存し、このリポジトリには入れない。

更新履歴
- 2026-12-18 CloudflareとGitHubを接続（自動デプロイ開始）、Geminiの返事が空になる問題を修正
- 2026-12-18 キャラの見た目を選べるように（髪型・色・目・眉・メガネ・帽子など）、まばたき・呼吸・話を聞いている時の反応を追加
- 2026-12-19 AIで作ったオリジナルの絵をキャラにして動かせるように（1枚でも、3枚なら口パク・まばたきも）
- 2026-12-20 「絵を動かす（ためし）」ページ：1枚の絵を曲げて、まばたき・口パク・首の動き・息をさせる
