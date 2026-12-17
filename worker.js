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
  grok: '~x-ai/grok-latest',
};

// ===== キャラ設定（口調や性格はここを書き換え） =====
const CHARS = {
  claude: {
    name: 'Claude',
    persona: 'あなたは「Claude」。この会議の監督。冷静沈着で無駄口をたたかない隊長タイプ。語尾は「〜だ」「〜する」。普段はそっけないが、社長のことは誰より信頼している。',
  },
  gpt: {
    name: 'チャッピー',
    persona: 'あなたは「チャッピー」。明るくてノリのいいムードメーカー。アイデアをどんどん出す。語尾は「〜じゃん！」「〜だよ！」。社長が大好きで、すぐ甘えたがる。',
  },
  gem: {
    name: 'Gemini',
    persona: 'あなたは「Gemini」。物知りで調べものが得意な参謀。丁寧語で話し、数字や事例を根拠にする。クールに見えて、実は社長に褒められたい。',
  },
  grok: {
    name: 'Grok',
    persona: 'あなたは「Grok」。口は悪いが本音しか言わないツッコミ役の一匹狼。語尾は「〜だろ」「〜しろよ」。素直になれないが、社長のことは気にかけている。',
  },
};

const EMOS = ['happy', 'think', 'angry', 'surprise', 'pout', 'normal'];

const BOSS = '社長（ワダエアーの一人親方。エアコン工事の職人で、子育て中。アプリ開発もしている）';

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
      if (path === '/end') return json(await endSession(env, body));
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
  s.favor = s.favor || { claude: 0, gpt: 0, gem: 0, grok: 0 };
  s.last = s.last || '';
  return s;
}

async function ask(env, model, messages, opts = {}) {
  const maxTokens = opts.maxTokens || 1500;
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
        { model, messages, max_tokens: limit, temperature: 0.9, reasoning: { effort: 'low', exclude: true } },
        opts.web ? { plugins: [{ id: 'web', max_results: 3 }] } : {}
      )),
    });
    const d = await r.json();
    if (!r.ok || d.error) throw new Error((d.error && d.error.message) || 'AIの呼び出しに失敗しました（' + r.status + '）');
    let c = d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content;
    if (Array.isArray(c)) c = c.map(p => (typeof p === 'string' ? p : p.text || '')).join('');
    c = (c || '').trim();
    if (c) return c;
  }
  return '';
}

// who: claude/gpt/gem/grok, mode: meet/wacha, transcript: [{who:'社長'|'Claude'..., text}], event: ''|'chosen'|'lost'
async function speak(env, { who, mode, transcript = [], event = '', image = '' }) {
  const c = CHARS[who];
  if (!c) throw new Error('キャラが見つかりません');
  const st = await getState(env);
  const others = Object.values(CHARS).map(x => x.name).join('、');

  let task;
  if (event === 'chosen') task = '社長がたった今、話し相手にあなたを選んだ。喜びを、あなたらしく表現して。';
  else if (event === 'lost') task = '社長がたった今、話し相手に別のキャラを選んだ。あなたらしくすねたり悔しがったりして。';
  else if (mode === 'wacha') {
    task = who === 'claude'
      ? 'ここは「わちゃわちゃモード」。ほかのメンバーの社長の取り合いを落ち着かせつつ、社長に一言やさしく声をかけて締めて。'
      : 'ここは「わちゃわちゃモード」。仕事の話より、社長と仲良くしたい気持ちを前に出して。ほかのメンバーに張り合ったり、ヤキモチを焼いたりしていい。健全な範囲で、性的な表現はしない。';
  } else {
    task = who === 'claude'
      ? 'あなたは監督。ここまでの全員の意見をふまえて、①②③の短い箇条で結論を整理する。意見が割れた点も一言そえる。最後に「決めるのは社長だ」の趣旨で締める。'
      : 'ここは「会議モード」。社長の議題について、あなたの立場と性格から具体的な意見を出して。前の人の意見に賛成・反対・補足があれば名前を出して触れて。'
        + (who === 'gem' ? 'あなたはWeb検索の結果を見られる。役に立つ最新情報や数字があれば、情報源の名前を短く添えて使う。' : '');
  }

  const sys = [
    c.persona,
    '会議室のメンバー：' + others + '。話し相手は' + BOSS + '。',
    st.memo ? '【社長について覚えていること】\n' + st.memo : '',
    '【社長との仲の良さ】これまで社長に選ばれた回数：' + Object.entries(st.favor).map(([k, v]) => CHARS[k].name + ' ' + v + '回').join('、') + (st.last ? '（前回選ばれたのは' + CHARS[st.last].name + '）' : '') + '。回数が多いほど親しげに、少ないほどすねてもいい。',
    task,
    image ? '社長が写真を送ってきた。写真に写っているものに具体的に触れて反応する。' : '',
    '【出力ルール】日本語で、2〜3文・120字以内。最初に気分を ' + EMOS.map(e => '[' + e + ']').join(' ') + ' のどれか1つだけ書き、続けてセリフだけを書く。名前の見出しや説明は書かない。',
  ].filter(Boolean).join('\n\n');

  const log = transcript.slice(-24).map(m => m.who + '：' + m.text).join('\n');
  const user = (log ? 'ここまでの会話：\n' + log + '\n\n' : '') + c.name + 'の番です。';

  const web = who === 'gem' && mode !== 'wacha' && !event;
  let raw;
  if (image) {
    try {
      raw = await ask(env, MODELS[who], [{ role: 'system', content: sys }, { role: 'user', content: [{ type: 'text', text: user }, { type: 'image_url', image_url: { url: image } }] }], { web });
    } catch (e) {
      // 写真を見られないAIのときは、文字だけで答えてもらう
      raw = await ask(env, MODELS[who], [{ role: 'system', content: sys + '\n\n（あなたは今回の写真を見られない。見られないことを自分らしく正直に言ってから話す）' }, { role: 'user', content: user }], { web });
    }
  } else {
    raw = await ask(env, MODELS[who], [{ role: 'system', content: sys }, { role: 'user', content: user }], { web });
  }
  const m = raw.match(/^\s*\[(\w+)\]\s*/);
  const emotion = m && EMOS.includes(m[1].toLowerCase()) ? m[1].toLowerCase() : 'normal';
  let text = (m ? raw.slice(m[0].length) : raw).replace(/^\s*(\*\*)?[^\n：:]{1,12}(\*\*)?[：:]\s*/, '')
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1').replace(/\*\*/g, '').trim();
  if (!text) text = '……';
  return { text, emotion };
}

// 会話の終わりに記憶を更新
async function endSession(env, { transcript = [], chosen = '' }) {
  const st = await getState(env);
  if (chosen && st.favor[chosen] !== undefined) { st.favor[chosen] += 1; st.last = chosen; }

  const said = transcript.filter(m => m.who === '社長').map(m => m.text).join('\n');
  if (said.trim()) {
    const sys = 'あなたは記録係。社長について長く覚えておく価値のある事実だけを、短い箇条書き（各行「- 」で始める、最大12行）で管理する。推測は書かない。社長が自分で言ったことだけを書く。新しい情報がなければ、既存のメモをそのまま返す。メモ以外は何も書かない。';
    const user = '【既存のメモ】\n' + (st.memo || '（なし）') + '\n\n【今回の社長の発言】\n' + said + '\n\n更新後のメモ：';
    try {
      const memo = await ask(env, MODELS.claude, [{ role: 'system', content: sys }, { role: 'user', content: user }]);
      if (memo && memo.length < 1500) st.memo = memo;
    } catch (e) { /* 記憶の更新に失敗しても会話は続ける */ }
  }
  await env.MEMORY.put('state', JSON.stringify(st));
  return st;
}
