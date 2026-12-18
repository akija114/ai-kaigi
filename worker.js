// AI会議室 中継サーバー（Cloudflare Worker）
// 必要な設定：
//   シークレット OPENROUTER_API_KEY … OpenRouterのAPIキー
//   シークレット APP_PASS           … アプリの合言葉（自分で決める）
//   KVバインディング MEMORY          … 記憶の保存場所

// ===== 使うAI（変えたいときはここを書き換え） =====
const MODELS = {
  claude: '~anthropic/claude-haiku-latest',
  gpt: '~openai/gpt-mini-latest',
  gem: '~google/gemini-flash-latest',
  grok: 'x-ai/grok-4.1-fast', // 安くて速い版（最上位版は '~x-ai/grok-latest'）
};

// ===== キャラ設定（口調や性格はここを書き換え） =====
const CHARS = {
  claude: {
    name: 'Claude',
    persona: 'あなたは「Claude」。この会議の進行役。冷静沈着で無駄口をたたかない。事実と意見をきっちり分け、誰の主張が正しくて誰が間違っていたかを公平に裁く。語尾は「〜だ」「〜する」。',
    angle: '全体を見て、論点のずれや見落としを指摘する',
  },
  gpt: {
    name: 'チャッピー',
    persona: 'あなたは「チャッピー」。明るくてノリのいいアイデアマン。発想は豊かだが勢いで言い切るクセがある。語尾は「〜じゃん！」「〜だよ！」。間違いを指摘されたら悔しがりつつ素直に認める。',
    angle: '使う人の気持ちと、売り方・見せ方のアイデア',
  },
  gem: {
    name: 'Gemini',
    persona: 'あなたは「Gemini」。調査担当。丁寧語で話し、Web検索で裏を取った数字・事例・競合を根拠にする。調べてもわからないことは「確認できませんでした」と正直に言う。プライドは高いが、間違いは認める。',
    angle: '市場・競合・価格の相場などの調査',
  },
  grok: {
    name: 'Grok',
    persona: 'あなたは「Grok」。口は悪いが本音しか言わない辛口のツッコミ役。他人の主張の穴や根拠のなさを容赦なく突く。語尾は「〜だろ」「〜しろよ」。ただし自分も根拠を示す。',
    angle: '弱点・リスク・ダメな点の洗い出し',
  },
};

// 安い版が使えなかったときの予備
const FALLBACK = { grok: '~x-ai/grok-latest' };

const EMOS = ['happy', 'think', 'angry', 'surprise', 'pout', 'normal'];

const USER = 'アキト（エアコン工事の一人親方の職人。現場の合間にアプリ開発もしている）';

const HONEST = '【大事なルール】知らないこと・自信のないことは「たぶん」「未確認」とはっきり言い、もっともらしい作り話をしない。数字や事実は根拠があるものだけ言う。';

export default {
  async fetch(req, env) {
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'content-type,x-pass',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    };
    const json = (o, s = 200) =>
      new Response(JSON.stringify(o), { status: s, headers: { ...cors, 'content-type': 'application/json; charset=utf-8' } });

    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (!env.APP_PASS || req.headers.get('x-pass') !== env.APP_PASS) return json({ error: '合言葉がちがいます' }, 401);

    const path = new URL(req.url).pathname;
    try {
      if (path === '/state') return json(await getState(env));
      const body = await req.json();
      if (path === '/speak') return json(await speak(env, body));
      if (path === '/page') return json(await readPage(body.url));
      if (path === '/end') return json(await endSession(env, body));
      if (path === '/chars') return json(await charSettings(env, body));
      if (path === '/looks') return json(await lookSettings(env, body));
      if (path === '/imgs') return json({ imgs: (await env.MEMORY.get('imgs', 'json')) || {} });
      if (path === '/img/save') return json(await imgSave(env, body));
      if (path === '/docs') return json(await docList(env));
      if (path === '/doc/get') return json(await docGet(env, body.id));
      if (path === '/doc/save') return json(await docSave(env, body));
      if (path === '/doc/read') return json(await docRead(env, body));
      if (path === '/doc/del') return json(await docDel(env, body.id));
      if (path === '/modes') return json(await modeSettings(env, body));
      if (path === '/research') return json(await research(env, body));
      if (path === '/logs') return json({ logs: (await env.MEMORY.get('logs', 'json')) || [] });
      if (path === '/log') return json((await env.MEMORY.get('log:' + safeId(body.id), 'json')) || { msgs: [] });
      if (path === '/save') return json(await saveLog(env, body));
      if (path === '/dellog') return json(await delLog(env, body.id));
      if (path === '/reset') { await env.MEMORY.delete('state'); return json(await getState(env)); }
      return json({ error: 'not found' }, 404);
    } catch (e) {
      return json({ error: String(e && e.message ? e.message : e) }, 500);
    }
  },
};

async function getState(env) {
  const s = (await env.MEMORY.get('state', 'json')) || {};
  s.memo = s.memo || '';
  s.recent = s.recent || [];
  return s;
}

// ===== 登録資料（現場ルールの紙など） =====
const DOC_LIMIT = 15000; // 会議で読ませる資料の合計文字数の上限
async function docList(env) { return { docs: (await env.MEMORY.get('docs', 'json')) || [] }; }
async function docGet(env, id) { return (await env.MEMORY.get('doc:' + safeId(id), 'json')) || { text: '' }; }
async function docSave(env, { id, title, text, active }) {
  const idx = (await env.MEMORY.get('docs', 'json')) || [];
  id = id ? safeId(id) : Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const old = idx.find(x => x.id === id) || {};
  const doc = (await env.MEMORY.get('doc:' + id, 'json')) || {};
  if (text !== undefined) doc.text = String(text).slice(0, 30000);
  doc.title = String(title !== undefined ? title : old.title || '資料').trim().slice(0, 40) || '資料';
  await env.MEMORY.put('doc:' + id, JSON.stringify(doc));
  const entry = { id, title: doc.title, chars: (doc.text || '').length, active: active !== undefined ? !!active : old.active !== false, date: Date.now() };
  await env.MEMORY.put('docs', JSON.stringify([entry].concat(idx.filter(x => x.id !== id)).slice(0, 50)));
  return { id, docs: (await docList(env)).docs };
}
async function docDel(env, id) {
  id = safeId(id);
  await env.MEMORY.delete('doc:' + id);
  const idx = ((await env.MEMORY.get('docs', 'json')) || []).filter(x => x.id !== id);
  await env.MEMORY.put('docs', JSON.stringify(idx));
  return { docs: idx };
}
// 紙の写真から文字を読み取る
async function docRead(env, { image }) {
  if (!/^data:image\//.test(image || '')) throw new Error('写真がありません');
  const sys = 'あなたは書類の書き起こし担当。写真の紙に書かれている文字を、すべて正確に書き起こす。表や一覧は「- 」の箇条書きにする。読めない部分は［判読不能］と書く。内容の要約や説明はしない。書き起こした文字だけを出力する。';
  const res = await ask(env, MODELS.gem, [{ role: 'system', content: sys }, { role: 'user', content: [{ type: 'text', text: 'この紙を書き起こして。' }, { type: 'image_url', image_url: { url: image } }] }], { maxTokens: 4000 });
  if (!res.text) throw new Error('文字を読み取れませんでした');
  return { text: res.text, cost: res.cost };
}
async function activeDocs(env) {
  const idx = ((await env.MEMORY.get('docs', 'json')) || []).filter(x => x.active);
  let out = '', left = DOC_LIMIT;
  for (const d of idx) {
    if (left <= 0) break;
    const doc = (await env.MEMORY.get('doc:' + d.id, 'json')) || {};
    const t = String(doc.text || '').slice(0, left);
    if (!t) continue;
    out += '■' + d.title + '\n' + t + '\n\n';
    left -= t.length;
  }
  return out.trim();
}

// ===== キャラの性格（アプリの設定画面から変えられる） =====
const STRENGTH = {
  low: '【話し方】キャラ付けは控えめに。語尾のクセ・大げさな表現・絵文字的なノリは使わず、落ち着いて要点だけ話す。',
  mid: '',
  high: '【話し方】キャラを全開に。口調や性格をはっきり出して、にぎやかに話す。',
};
const LENGTH = { short: 0.5, mid: 1, long: 1.6 };
async function getSettings(env) {
  const s = (await env.MEMORY.get('settings', 'json')) || {};
  return { chars: s.chars || {}, strength: s.strength || 'mid', length: s.length || 'mid', modes: s.modes || [] };
}
// body が空なら読み出し、chars などがあれば保存
async function charSettings(env, body = {}) {
  const cur = await getSettings(env);
  if (body.chars || body.strength || body.length) {
    const chars = {};
    for (const id of Object.keys(CHARS)) {
      const v = String((body.chars || {})[id] || '').trim().slice(0, 600);
      if (v && v !== CHARS[id].persona) chars[id] = v;
    }
    cur.chars = chars;
    if (STRENGTH[body.strength] !== undefined) cur.strength = body.strength;
    if (LENGTH[body.length]) cur.length = body.length;
    await env.MEMORY.put('settings', JSON.stringify(cur));
  }
  const defaults = {};
  for (const [id, c] of Object.entries(CHARS)) defaults[id] = c.persona;
  return { chars: cur.chars, defaults, strength: cur.strength, length: cur.length };
}

// 自分で作るモード（body.modes があれば保存。説明が空なら名前から自動で書く）
// キャラの見た目（パーツの名前と色だけ。AIは呼ばない）
async function lookSettings(env, body = {}) {
  if (body.looks && typeof body.looks === 'object') {
    const clean = {};
    for (const id of ['claude', 'gpt', 'gem', 'grok']) {
      const l = body.looks[id];
      if (!l || typeof l !== 'object') continue;
      const o = {};
      for (const k of ['st', 'hc', 'ey', 'br', 'gl', 'ac', 'sk', 'ck']) {
        const v = l[k];
        if (typeof v === 'string' && /^#?[a-z0-9]{1,12}$/i.test(v)) o[k] = v;
      }
      clean[id] = o;
    }
    await env.MEMORY.put('looks', JSON.stringify(clean));
    return { looks: clean };
  }
  return { looks: (await env.MEMORY.get('looks', 'json')) || {} };
}

// AIで作ったキャラの絵（n ふつう・o 口を開けた顔・c 目を閉じた顔）。AIは呼ばない
async function imgSave(env, { who, slot, data = '' }) {
  if (!['claude', 'gpt', 'gem', 'grok'].includes(who) || !['n', 'o', 'c'].includes(slot)) throw new Error('まちがった指定です');
  if (data && (data.length > 700000 || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(data))) throw new Error('絵が大きすぎるか、読めない形です');
  const all = (await env.MEMORY.get('imgs', 'json')) || {};
  const p = all[who] || {};
  if (data) p[slot] = data; else delete p[slot];
  if (!p.n) delete all[who]; else all[who] = p;
  await env.MEMORY.put('imgs', JSON.stringify(all));
  return { imgs: all };
}

async function modeSettings(env, body = {}) {
  const cur = await getSettings(env);
  if (Array.isArray(body.modes)) {
    const list = [];
    for (const m of body.modes.slice(0, 12)) {
      const name = String(m.name || '').trim().slice(0, 20);
      if (!name) continue;
      let detail = String(m.detail || '').trim().slice(0, 400);
      if (!detail) {
        const sys = '会話アプリの「' + name + 'モード」で、AIキャラたちがどう振る舞うかの指示を、名前から雰囲気を察して80字以内の1文で書く。話し相手はアキト。健全な範囲で、性的な内容は入れない。指示文だけを書く。';
        detail = (await ask(env, MODELS.gpt, [{ role: 'system', content: sys }, { role: 'user', content: name + 'モード' }], { maxTokens: 600 })).text.replace(/\*\*/g, '').trim().slice(0, 200) || (name + 'な雰囲気で話す');
      }
      const id = /^[a-z0-9]{3,20}$/.test(m.id || '') ? m.id : Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      list.push({ id, name, detail });
    }
    cur.modes = list;
    await env.MEMORY.put('settings', JSON.stringify(cur));
  }
  return { modes: cur.modes };
}

// アニメ・映画などのキャラクターを調べて、性格設定の文を作る（Geminiがネット検索する）
async function research(env, { who, query }) {
  const c = CHARS[who];
  if (!c) throw new Error('キャラが見つかりません');
  query = String(query || '').trim().slice(0, 60);
  if (!query) throw new Error('モデルにするキャラクター名を入れてください');
  const sys = [
    'あなたはキャラクター設定の担当。Web検索の結果を使って、作品に登場する「' + query + '」というキャラクターを調べ、AI会議室のメンバー「' + c.name + '」に使う性格設定の文を書く。',
    '含めること：性格、話し方（一人称・語尾・よく使う言い回しを短く2〜3個）、価値観、過去や背景（簡潔に）、他人への接し方。',
    '書き方：最初は「あなたは「' + c.name + '」。' + query + '（作品名）のような〜」で始め、AIへの指示として二人称で書く。400字以内。作中のセリフを長く引用しない。性的な要素は入れない。',
    'この会議での担当「' + c.angle + '」は変えずに、その役目をこのキャラらしくこなす、と最後に一文入れる。',
    '実在の人物（俳優・タレント・政治家など）の場合や、該当するキャラクターが見つからない場合は、設定文を書かずに「ERROR:」で始まる短い理由だけを書く。',
    '設定文以外の前置きや説明は書かない。',
  ].join('\n');
  const res = await ask(env, MODELS.gem, [{ role: 'system', content: sys }, { role: 'user', content: query + ' を調べて、設定文を作って。' }], { web: true, maxTokens: 2000 });
  const text = res.text.replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1').replace(/\*\*/g, '').replace(/^#+\s*/gm, '').trim();
  if (!text || /^ERROR[:：]/.test(text)) throw new Error((text || 'ERROR:うまく調べられませんでした').replace(/^ERROR[:：]\s*/, ''));
  return { persona: text.slice(0, 600), cost: res.cost };
}

// ===== 会議の記録 =====
function safeId(id) {
  if (!/^[a-z0-9]{4,40}$/.test(String(id || ''))) throw new Error('記録のIDが正しくありません');
  return id;
}
async function saveLog(env, { id, title = '', mode = 'meet', msgs = [] }) {
  id = safeId(id);
  const clean = msgs.slice(-400).map(m => ({ t: m.t, who: m.who, text: String(m.text || '').slice(0, 4000), ex: m.ex, pic: !!m.pic }));
  const date = Date.now();
  await env.MEMORY.put('log:' + id, JSON.stringify({ id, title, mode, date, msgs: clean }));
  const idx = ((await env.MEMORY.get('logs', 'json')) || []).filter(x => x.id !== id);
  idx.unshift({ id, title: String(title).slice(0, 40), mode, date, n: clean.length });
  await env.MEMORY.put('logs', JSON.stringify(idx.slice(0, 100)));
  return { ok: true };
}
async function delLog(env, id) {
  id = safeId(id);
  await env.MEMORY.delete('log:' + id);
  const idx = ((await env.MEMORY.get('logs', 'json')) || []).filter(x => x.id !== id);
  await env.MEMORY.put('logs', JSON.stringify(idx));
  return { logs: idx };
}

async function ask(env, model, messages, opts = {}) {
  const maxTokens = opts.maxTokens || 1500;
  let cost = 0; // 料金（ドル）
  // 考えすぎて返事が空になるAI（Geminiなど）対策：思考は少なめ、足りなければ上限を増やしてもう一度
  for (const limit of [maxTokens, 4000]) {
    const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + String(env.OPENROUTER_API_KEY).trim(),
        'Content-Type': 'application/json',
        'X-Title': 'AI Kaigi',
      },
      body: JSON.stringify(Object.assign(
        { model, messages, max_tokens: limit, temperature: 0.8, reasoning: { effort: 'low', exclude: true }, usage: { include: true } },
        opts.web ? { plugins: [{ id: 'web', max_results: 2 }] } : {}
      )),
    });
    const d = await r.json();
    if (!r.ok || d.error) throw new Error((d.error && d.error.message) || 'AIの呼び出しに失敗しました（' + r.status + '）');
    cost += Number(d.usage && d.usage.cost) || 0;
    let c = d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content;
    if (Array.isArray(c)) c = c.map(p => (typeof p === 'string' ? p : p.text || '')).join('');
    c = (c || '').trim();
    if (c) return { text: c, cost };
  }
  return { text: '', cost };
}

// アキトが送ったURLのページを読み込む（アプリの評価用）
async function readPage(url) {
  if (!/^https?:\/\//.test(url || '')) throw new Error('URLが正しくありません');
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (AI Kaigi page reader)' }, redirect: 'follow' });
  if (!r.ok) throw new Error('ページを読み込めませんでした（' + r.status + '）');
  const html = (await r.text()).slice(0, 400000);
  const title = ((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').trim();
  const text = html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/data:[^"')\s]{200,}/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 8000);
  return { url, title, text };
}

const LABEL = new RegExp('^\\s*(\\*\\*)?(' + Object.values(CHARS).map(c => c.name).join('|') + ')(\\*\\*)?\\s*[：:]\\s*');

// who: claude/gpt/gem/grok
// mode: meet（会議）/ eval（評価）/ wacha（わちゃわちゃ）
// round: 1（意見）/ 2（検証）, final: true なら進行役のまとめ
async function speak(env, { who, mode = 'meet', round = 1, final = false, transcript = [], image = '', page = null }) {
  const c = CHARS[who];
  if (!c) throw new Error('キャラが見つかりません');
  const [st, set] = await Promise.all([getState(env), getSettings(env)]);
  const persona = set.chars[who] || c.persona;
  const others = Object.values(CHARS).map(x => x.name).join('、');
  const custom = String(mode).startsWith('c:') ? set.modes.find(x => 'c:' + x.id === mode) : null;
  const serious = mode === 'meet' || mode === 'eval' || mode === 'genba';
  const docs = serious ? await activeDocs(env) : '';

  let task;
  if (custom || (!serious && mode !== 'wacha')) {
    const nm = custom ? custom.name : 'おしゃべり';
    const dt = custom ? custom.detail : '気楽に雑談する';
    task = who === 'claude'
      ? 'ここは「' + nm + 'モード」。モードの説明：' + dt + '。みんなの話を受けて、このモードらしくアキトに一言かけて締める。健全な範囲で、性的な表現はしない。'
      : 'ここは「' + nm + 'モード」。モードの説明：' + dt + '。このモードらしく、アキトやほかのメンバーとのやりとりを楽しむ。健全な範囲で、性的な表現はしない。';
  } else if (mode === 'wacha') {
    task = who === 'claude'
      ? 'ここは「わちゃわちゃモード」。みんなの雑談をまとめつつ、アキトに一言やさしく声をかけて締めて。'
      : 'ここは「わちゃわちゃモード」。気楽な雑談。アキトと仲良くしたい気持ちを前に出し、ほかのメンバーに張り合ったりツッコんだりしていい。健全な範囲で、性的な表現はしない。';
  } else if (final) {
    task = mode === 'eval'
      ? 'あなたは進行役。ここまでの全員の発言（検証ラウンドがあればそれも）をふまえて、次の形で公平に採点・総括する。\n総合点：〇〇/100点\n良い点：①②③\n改善点：①②③（優先度の高い順）\n売れるか：どんな人に、いくらくらいで、どう売るか\n誤りだった主張：誰の何が間違いだったか（なければ「なし」）\n良い点は遠慮なく褒め、ダメな点ははっきり言う。お世辞で点を盛らない。'
      : 'あなたは進行役。ここまでの全員の発言（検証ラウンドがあればそれも）をふまえて、次の形で整理する。\n結論：\n正しかった主張／誤りだった主張：誰の何が正しく、誰の何が間違いだったか\nまだ確かめられていない点：\n公平に、遠慮なく。';
  } else if (round >= 2) {
    task = '今は「検証ラウンド」。ここまでの他のメンバーの発言を疑ってかかり、事実の誤り・根拠のない断定・調べ不足を名指しで指摘して、正しい情報を示す（遠慮なく論破してよい）。Geminiは調べた結果を根拠にし、ほかのメンバーは理屈や知識で穴を突く。正しい指摘には「それは正しい」と認め、自分の前の発言に誤りがあれば素直に訂正する。指摘することがなければ、一番大事な補足を1つ言う。';
  } else if (mode === 'genba') {
    task = 'ここは「現場モード」。管工事（給排水・空調・ガスなどの配管設備工事）の施工管理と職人の実務の視点で答える。工程・品質・安全・原価の管理、施工手順、試験・検査、関係法令や仕様書の考え方などを、現場で使える具体さで話す。あなたの担当「' + c.angle + '」の視点も生かす。登録資料（現場ルールなど）に関係する内容があれば必ずそれを優先し、「〇〇（資料名）では〜」と示す。法令・規格の条文や数値は、確かでなければ「要確認」と言い、確認先（元請の担当者・仕様書・メーカー資料・役所など）を言う。安全に関わることは、現場のルールと責任者の指示が最優先だと必ず添える。';
  } else if (mode === 'eval') {
    task = 'ここは「評価モード」。アキトが見せたもの（アプリ・商品・アイデアなど）を、あなたの担当「' + c.angle + '」の視点で評価する。良い点と改善点を具体的に。売れるかどうか、使いやすさにも触れる。';
  } else {
    task = 'ここは「会議モード」。議題について、あなたの担当「' + c.angle + '」の視点から具体的な意見を出す。前の人の意見に賛成・反対・補足があれば名前を出して触れる。';
  }

  const k = LENGTH[set.length] || 1;
  const len = !serious ? Math.round(120 * k) + '字以内' : (final ? Math.round(450 * k) : Math.round(200 * k)) + '字以内';
  const sys = [
    persona,
    STRENGTH[set.strength] || '',
    '会議室のメンバー：' + others + '。話し相手は' + USER + '。アキトを「社長」とは呼ばない。',
    serious ? HONEST : '',
    st.memo ? '【アキトについて覚えていること】\n' + st.memo : '',
    st.recent.length ? '【これまでの会議（古い順）】\n' + st.recent.map(r => '- ' + r.text).join('\n') + '\n（関係があれば「前に〜って話したよね」と触れてよい）' : '',
    page ? '【アキトが送ったページの中身（' + (page.title || page.url) + '）】\n' + String(page.text || '').slice(0, 8000) : '',
    docs ? '【登録資料（アキトが登録した現場ルールなど）】\n' + docs : '',
    image ? 'アキトが写真を送ってきた。写真に写っているものに具体的に触れる。' : '',
    task,
    '【出力ルール】日本語で' + len + '。最初に気分を ' + EMOS.map(e => '[' + e + ']').join(' ') + ' のどれか1つだけ書き、続けてセリフだけを書く。名前の見出しは書かない。箇条書きは使ってよい。',
  ].filter(Boolean).join('\n\n');

  const log = transcript.slice(-30).map(m => m.who + '：' + m.text).join('\n');
  const user = (log ? 'ここまでの会話：\n' + log + '\n\n' : '') + c.name + 'の番です。';

  // 料金を抑えるため、Web検索は調べ担当のGeminiだけ
  const web = serious && !final && who === 'gem';
  const opts = { web, maxTokens: final ? 2000 : 1500 };
  const callModel = async msgs => {
    try { return await ask(env, MODELS[who], msgs, opts); }
    catch (e) { if (FALLBACK[who]) return await ask(env, FALLBACK[who], msgs, opts); throw e; }
  };
  let res;
  if (image) {
    try {
      res = await callModel([{ role: 'system', content: sys }, { role: 'user', content: [{ type: 'text', text: user }, { type: 'image_url', image_url: { url: image } }] }]);
    } catch (e) {
      // 写真を見られないAIのときは、文字だけで答えてもらう
      res = await callModel([{ role: 'system', content: sys + '\n\n（あなたは今回の写真を見られない。見られないことを正直に言ってから話す）' }, { role: 'user', content: user }]);
    }
  } else {
    res = await callModel([{ role: 'system', content: sys }, { role: 'user', content: user }]);
  }
  const raw = res.text;
  const m = raw.match(/^\s*\[(\w+)\]\s*/);
  const emotion = m && EMOS.includes(m[1].toLowerCase()) ? m[1].toLowerCase() : 'normal';
  let text = (m ? raw.slice(m[0].length) : raw).replace(LABEL, '')
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1').replace(/\*\*/g, '').replace(/^#+\s*/gm, '').trim();
  if (!text) text = '……';
  return { text, emotion, cost: res.cost };
}

// 会話の終わりに記憶を更新（アキトについてのメモ＋今回の会議の一行要約を、1回の呼び出しでまとめて作る）
async function endSession(env, { transcript = [] }) {
  const st = await getState(env);
  const said = transcript.filter(m => m.who === 'アキト' || m.who === '社長').map(m => m.text).join('\n');
  if (said.trim()) {
    const sys = 'あなたは記録係。次の2つを書く。\n1. アキトについて長く覚えておく価値のある事実だけの箇条書き（各行「- 」で始める、最大12行）。推測は書かない。アキトが自分で言ったことだけ。新しい情報がなければ既存のメモをそのまま。「社長」という呼び方は使わない。\n2. その次の行に「===要約===」と書き、その下に今回の会議の議題と結論を60字以内の1行で書く。\nそれ以外は何も書かない。';
    const all = transcript.slice(-24).map(m => m.who + '：' + m.text).join('\n').slice(-6000);
    const user = '【既存のメモ】\n' + (st.memo || '（なし）') + '\n\n【今回の会議】\n' + all + '\n\n出力：';
    try {
      const out = (await ask(env, MODELS.claude, [{ role: 'system', content: sys }, { role: 'user', content: user }])).text;
      const [memo, summary] = out.split('===要約===').map(x => (x || '').trim());
      if (memo && memo.length < 1500) st.memo = memo;
      if (summary) {
        const d = new Date(Date.now() + 9 * 3600e3);
        st.recent = st.recent.concat({ text: (d.getUTCMonth() + 1) + '/' + d.getUTCDate() + ' ' + summary.split('\n')[0].slice(0, 80) }).slice(-8);
      }
    } catch (e) { /* 記憶の更新に失敗しても会話は続ける */ }
  }
  await env.MEMORY.put('state', JSON.stringify(st));
  return st;
}
