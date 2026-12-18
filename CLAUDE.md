# AI会議室（ai-kaigi）— 開発メモ

アキト（エアコン工事の一人親方・職人）が自分で使う、複数のAIがキャラクターとして議論するWebアプリ。
アキトとのやりとりは日本語。説明は専門用語を避けて、スマホで読みやすく短めに。

## 構成
- `public/index.html` … アプリ本体（画面）。1ファイルにHTML・CSS・JSを全部入れている。外部ライブラリなし。
- `worker.js` … 中継サーバー（Cloudflare Worker）。OpenRouter経由で各社のAIを呼ぶ。記憶・設定・記録・資料はKV（`MEMORY`）に保存。
- `wrangler.jsonc` … Cloudflareの設定。`public/` を静的ファイルとして配信し、それ以外のパスは `worker.js` が受ける。
- URL：https://ai-kaigi.wada114aki.workers.dev

## デプロイ
- `main` に push すると Cloudflare Workers Builds が自動でデプロイする（1〜2分）。
- アキトの希望：修正は確認なしで毎回 `main` に push してよい。
- シークレット（`OPENROUTER_API_KEY`・`APP_PASS`）はCloudflare側にだけある。リポジトリやチャットに絶対に書かない。

## 画面の仕組み（public/index.html）
- キャラは4人：`claude`（進行役）・`gpt`（チャッピー）・`gem`（Gemini）・`grok`（Grok）。配列 `C` に定義。
- 顔はインラインSVGを `face(c)` で生成。髪型は `back` / `front`（bob・twin・long・spiky）、表情は `E`（normal・happy・think・angry・surprise・pout）で、目 `.ey`・眉 `.br`・口 `.m`・効果 `.fx` を差し替える。
- 動き：`setEx`（表情）、`mouth`（口パク）、`anim`（hop・shake・tilt・jolt・glow）、CSSのまばたき `blink`、待機中のゆらゆら `sway`。発言中は `say()` が口パクしながら1文字ずつ表示。
- モード：会議・現場・評価・わちゃわちゃ＋自分で作るモード（`c:ID`）。会議系は「意見→（検証ラウンド：オン時）→進行役のまとめ」。
- ⚙パネル：会議の記録、資料（現場ルール）、自分で作るモード、キャラの性格、設定。
- 端末に残すのは接続設定などの小さなものだけ（localStorage、try/catchで囲む）。会話の記録・設定はサーバー（KV）。

## サーバーのAPI（worker.js、すべて `x-pass` ヘッダー必須）
`/speak` 発言、`/end` 記憶と要約の更新、`/state`、`/page` URL読み込み、`/chars` 性格設定、`/research` キャラを調べて性格文、`/modes` 自作モード、`/logs` `/log` `/save` `/dellog` 会議の記録、`/docs` `/doc/get` `/doc/save` `/doc/read` `/doc/del` 資料。

## 守ること
- キャラの見た目はオリジナルだけ。アニメ・映画など版権キャラの絵や、それと分かる見た目は作らない（性格・話し方を参考にするのはOK）。
- アキトを「社長」と呼ばない。
- 料金を抑える：ネット検索はGeminiだけ、検証ラウンドはオン時だけ。新機能でAI呼び出しを増やすときは料金の目安を伝える。
- 性的な内容にしない。実在の人物をキャラのモデルにしない。
- 変更したらJSの構文チェック（`node --check`）と、可能ならモックで `worker.js` の動作確認をしてから push。
