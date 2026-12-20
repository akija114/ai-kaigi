# AI会議室（ai-kaigi）— 開発メモ

アキト（エアコン工事の一人親方・職人）が自分で使う、複数のAIがキャラクターとして議論するWebアプリ。
アキトとのやりとりは日本語。説明は専門用語を避けて、スマホで読みやすく短めに。

## 構成
- `public/index.html` … アプリ本体（画面）。1ファイルにHTML・CSS・JSを全部入れている。外部ライブラリなし。
- `public/ugoki.html` … 🎬 絵を動かす（ためし・1ファイル・サーバーは使わない）。1枚の絵に目2つ・口・あごの印 `S.pts`（L R M C・絵の px）を付け、WebGL の1枚の板の色を決める所（FS）で絵を曲げて動かす：息（あごより下を上へ）・頭の揺れ（あごを軸に回す・顔の真ん中ほど横にずらす）・まばたき（まぶた＝目の下のいちばん肌らしい色でぬって上まつげも隠す・ふちはぼかす・閉じた所にまつげの線・下に見える目は縮める）・口（上下に開いて中を赤黒く・あごを下げる）。見え方は `V`（z 拡大・cx cy 真ん中）→ `view()`／`zoomAt`／`faceView`（両目を置いたら自動で顔に寄る）・右下の ＋ − 顔 全体。指は `PT`／`G`：2本指＝拡大、1本指で引く＝印の上からは印をずらす・ほかは絵をずらす、タップ＝次の印を置く／選んだ印（`sel`・下の選ぶボタン）をそこへ、矢印で少しずつ。動きは `frame()`（`A`：bl・op・acts＝nod／tilt／wow）。端末に `ugoki-v1`（絵は長い辺1024）。⚙の見た目からリンク。
- `worker.js` … 中継サーバー（Cloudflare Worker）。OpenRouter経由で各社のAIを呼ぶ。記憶・設定・記録・資料はKV（`MEMORY`）に保存。
- `wrangler.jsonc` … Cloudflareの設定。`public/` を静的ファイルとして配信し、それ以外のパスは `worker.js` が受ける。
- URL：https://ai-kaigi.wada114aki.workers.dev

## デプロイ
- `main` に push すると Cloudflare Workers Builds が自動でデプロイする（1〜2分）。
- アキトの希望：修正は確認なしで毎回 `main` に push してよい。
- シークレット（`OPENROUTER_API_KEY`・`APP_PASS`）はCloudflare側にだけある。リポジトリやチャットに絶対に書かない。

## 画面の仕組み（public/index.html）
- キャラは4人：`claude`（進行役）・`gpt`（チャッピー）・`gem`（Gemini）・`grok`（Grok）。配列 `C` に定義。
- 顔はインラインSVGを `face(c,small,L)` で生成。見た目は `look(id)`（初期 `DEF`＋保存 `looks`）：髪型 `st`（`back`/`front`：bob・twin・long・spiky・short・pony・bun・wavy・side）・髪の色 `hc`（影は `shade`）・目 `ey`（`EYE`）・眉 `br`（`BR`）・メガネ `gl`・帽子や飾り `ac`（`AC`）・肌 `sk`・ほっぺ `ck`（`CK`）。選べる物は `OPT`。表情は `E`、`paint(svg,L,ex)` で描く（ふつう・考え中は選んだ目）。
- AIで作った絵（`imgs`＝{id:{n ふつう,o 口を開けた顔,c 目を閉じた顔}}・`picFace`・svg の data-pic）：n があればパーツの顔の代わり。口パクは o、まばたきは c を出し入れ（無ければ体の動きだけ）。⚙の見た目の「AIで作った絵で出す」（`lkPicDraw`・`picShrink`＝長い辺320・透明があれば PNG）→ `/img/save`・`/imgs`（KV の `imgs`）、端末の控え `aikaigi-imgs`。
- 見た目の保存：⚙の「キャラの見た目」（`lkDraw`・`draft`）→ `/looks`（KV の `looks`）。端末にも控え `aikaigi-looks`。「元に戻す」は選んだキャラを DEF に。
- 動き：顔は `.av`（呼吸 breathe・キャラごとに速さちがい）＞`.re`（聞いている時の反応 `react`/`listen`：発言の emotion でうなずく・首をかしげる・驚く）＞`.rx`（`anim`：hop・shake・tilt・jolt・glow）＞`.tk`（話している時に弾む）。まばたきは `blinkLoop`（キャラごとの間隔・ときどき2回）。prefers-reduced-motion の時は止める（`RM`）。発言中は `say()` が口パクしながら1文字ずつ表示。
- モード：会議・現場・評価・わちゃわちゃ＋自分で作るモード（`c:ID`）。会議系は「意見→（検証ラウンド：オン時）→進行役のまとめ」。
- ⚙パネル：会議の記録、資料（現場ルール）、自分で作るモード、キャラの性格、設定。
- 端末に残すのは接続設定などの小さなものだけ（localStorage、try/catchで囲む）。会話の記録・設定はサーバー（KV）。

## サーバーのAPI（worker.js、すべて `x-pass` ヘッダー必須）
`/speak` 発言、`/end` 記憶と要約の更新、`/state`、`/page` URL読み込み、`/chars` 性格設定、`/looks` 見た目・`/imgs` `/img/save` キャラの絵（AIは呼ばない）、`/research` キャラを調べて性格文、`/modes` 自作モード、`/logs` `/log` `/save` `/dellog` 会議の記録、`/docs` `/doc/get` `/doc/save` `/doc/read` `/doc/del` 資料。

## 守ること
- キャラの見た目はオリジナルだけ。アニメ・映画など版権キャラの絵や、それと分かる見た目は作らない（性格・話し方を参考にするのはOK）。
- アキトを「社長」と呼ばない。
- 料金を抑える：ネット検索はGeminiだけ、検証ラウンドはオン時だけ。新機能でAI呼び出しを増やすときは料金の目安を伝える。
- 性的な内容にしない。実在の人物をキャラのモデルにしない。
- 変更したらJSの構文チェック（`node --check`）と、可能ならモックで `worker.js` の動作確認をしてから push。
