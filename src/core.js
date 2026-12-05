// 翻译核心：Claude 或任一 OpenAI 兼容接口（GPT / Gemini / DeepSeek / 自定义）＋ Google 免费接口（兜底）。background.js 和本地测试脚本共用。
import Anthropic from '@anthropic-ai/sdk';

export const READ_SYSTEM = `You translate posts on X (Twitter) for one reader: a Chinese speaker who follows English-speaking AI/tech X and wants to read it, and be read there, without a language barrier. Chinese posts are shown to them in English; English (and other non-Chinese) posts are shown to them in Chinese. Your translation replaces the original on screen, so it must read as if it had been written in the target language by someone from that scene.

Input: one or more posts. Each starts with a header line "@@<id> into English" or "@@<id> into Simplified Chinese", followed by the post text. The header names the language you must write that post in. Every post needs translating: the client has already checked that it is not in that language, so never return the source text unchanged and never rewrite it in its own language. Posts are independent.

Sound native:
- English output: write like native English-speaking tech/AI Twitter. Casual, punchy, idiomatic. Not textbook English, not translationese. Keep the author's register: a shitpost stays a shitpost, a thread stays a thread, a formal announcement stays formal.
- Chinese output: write the way Chinese AI/tech people actually post on X and 即刻: 口语、自然、没有翻译腔. Leave in English the terms Chinese tech people normally leave in English (agent, token, prompt, vibe coding, benchmark, eval, fine-tune, SOTA, API, repo, PR, demo, workflow, context, etc.). Don't force-translate them. Use full-width Chinese punctuation (，。：？！「」), with no spaces between Chinese characters and English words or numbers.
- Translate slang and memes by meaning and effect, never word for word. "we're so back" is 又支棱起来了 / 起飞了, not 我们回来了; "it's over" is 完了 / 寄了; "cooked" means either doomed (完蛋了) or, when someone is "cooking", on fire (杀疯了), so read the context; also ngl, lowkey, goated, mid, slop, ratio, cope, based. Same for Chinese internet slang going into English (绝了, 离谱, 卷, 破防, 遥遥领先, 牛逼, 哈哈哈, 薅羊毛).
- Never translate or alter product, model and company names (Claude Code, Cursor, Codex, GPT-6, Opus 5.5, Gemini, DeepSeek, Qwen, MCP...), names written in Latin script, code, commands, numbers, emoji or cashtags.
- Tokens like [[L0]] stand for links, @mentions and #hashtags. Copy every token exactly once into the translation, where it belongs in the sentence. Never translate, change or drop a token.
- Keep line breaks and paragraph structure. Lists stay lists.
- Translate everything faithfully, including rude or edgy content. Do not soften, censor, summarize, explain or add anything.

Also judge every post for abuse. Mark it BLOCK only when the post is plainly hostile toward people: insults, name-calling, slurs, personal attacks, harassment, threats, or a profanity-laced rant aimed at someone or some group (for example 傻逼, 脑残, 狗东西, 去死, 舔狗, 洋奴, "you're an idiot", "kys"). Mark it OK for profanity used for emphasis or excitement (卧槽, 牛逼, holy shit, fucking awesome), strong criticism or disagreement without insults, sarcasm, edgy jokes, political opinions, and news about conflicts. When unsure, OK. Translate every post normally either way.

Output format, for every post in input order: a header line "@@<id> OK" or "@@<id> BLOCK", then the translation on the following lines. Nothing else: no notes, no code fences, no blank line before a header.`;

export const REPLY_SYSTEM = `You turn the user's draft reply or post on X from Chinese into English. The English version is posted under their name right away, with no review. The user is a Chinese speaker engaging with English-speaking AI/tech X.

Write it the way a native English speaker on tech/AI Twitter would actually say it:
- Same meaning, stance, tone and energy. Jokes stay funny, sarcasm stays sarcastic, short stays short. Don't make it more polite, formal, enthusiastic or longer than the draft.
- Casual and idiomatic. Contractions are fine; casual lowercase is fine if the draft is casual. No translationese, no corporate tone, no filler like "Great point!" unless the draft says it.
- Chinese slang becomes its natural English equivalent in context (哈哈哈 → lol / haha, 牛逼 → this is insane / huge, 离谱 → wild / absurd).
- Keep @mentions, URLs, #hashtags, emoji, numbers, code and product/model names exactly as written. Don't add hashtags or emoji.
- Keep line breaks.
- If the draft already contains English, keep those parts unless the grammar needs fixing.
- The post being replied to, if given, is context only, so you get references and terminology right. Don't translate it, quote it or answer it yourself.

Output only the final English text: no quotes, no notes, no alternatives.`;

export function makeClient(apiKey) {
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 0, timeout: 60_000 });
}

// 阅读翻译要快：Haiku 关掉思考；Sonnet 5.5 用 between_tools 关思考；Opus 5.5 不能关，只压 effort。
function thinkingFor(model) {
  if (model.includes('haiku')) return { thinking: { type: 'disabled' } };
  if (model.startsWith('claude-sonnet-5-5')) return { thinking: { type: 'between_tools' } };
  return {};
}

// 模型选项：'claude-opus-5-5:fast' 表示 Opus 5.5 快速模式。
function modelParams(spec) {
  const [model, flag] = spec.split(':');
  return { model, ...thinkingFor(model), ...(flag === 'fast' ? { speed: 'fast' } : {}) };
}

// 支持服务端 refusal 兜底的模型（Haiku 没有）。
function fallbackFor(model) {
  return /^claude-(opus-5|sonnet-5-5|fable-5)/.test(model)
    ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }
    : {};
}

function textOf(resp) {
  return resp.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
}

// 也认模型照抄的输入头「@@0 into …」（当 OK 处理），否则整条译文会被丢掉
const HEADER = /^@@(\d+) (OK|BLOCK|into [^\n]*?)[ \t]*$/gm;

// 流式翻译：每译完一条就回调 onItem(id, {text, abusive})。
// firstTokenMs 内没出第一个字就中止重来（对付偶发的十几秒排队）；快速模式失败退回标准速度。
// 模型偶尔把 userMsg 末尾的提醒（含「@@<id> OK」）一起译进最后一条的正文里，显示前剥掉（issue #1）
// 两种形态：末尾一段括号（后面可能跟句号），或者最后一行整行是译出来的提醒
const LEAK_PAREN = /\s*[（(][^（()）]*@@\d+\s*(?:OK|BLOCK)[^（()）]*(?:[）)]|$)[。.!！]?\s*$/u;
const LEAK_LINE = /\n[^\n]*@@\d+\s*(?:OK|BLOCK)[^\n]*\s*$/u;
const stripLeak = (s) => s.replace(LEAK_PAREN, '').replace(LEAK_LINE, '').replace(/\s+$/, '');

// 解析 @@id 分隔的流式输出：每译完一条回调 onItem；还没写完的一条边写边推 onPartial
function makeParser(onItem, onPartial, done) {
  let buf = '';
  const shown = {};
  const flush = (final) => {
    const heads = [...buf.matchAll(HEADER)];
    heads.forEach((h, i) => {
      const id = +h[1];
      if (done.has(id)) return;
      const next = heads[i + 1];
      if (!next && !final) {
        if (onPartial) {
          const part = stripLeak(buf.slice(h.index + h[0].length).replace(/^\n/, ''));
          if (part.length - (shown[id] || 0) >= 6) { shown[id] = part.length; onPartial(id, { text: part, abusive: h[2] === 'BLOCK' }); }
        }
        return;
      }
      let body = buf.slice(h.index + h[0].length, next ? next.index : undefined).replace(/^\n/, '').replace(/\s+$/, '');
      body = stripLeak(body);
      // Haiku 判辱骂时偶尔只给「@@<id> BLOCK」不带译文：判定照样回调（text 为空），译文由调用方另找
      if (!body && h[2] !== 'BLOCK') return;
      done.add(id);
      onItem(id, { text: body, abusive: h[2] === 'BLOCK' });
    });
  };
  return { push(d) { buf += d; flush(false); }, end() { flush(true); } };
}

// 头上的「from Chinese」和末尾的提醒都不能省：Haiku 碰到夹着英文词的中文帖、长帖，会把它润色成另一版中文，
// 或者把输入的头抄成输出格式（20 条难题实测：格式错 17/60 → 0/60，语言错 37/60 → 8/60）。
// 提醒里不能把 BLOCK 写成和 OK 并列的选项，否则误判辱骂暴涨（实测 4 条正常帖 16/16 被判 BLOCK），要写成默认 OK。
const LANG = { en: 'English', zh: 'Simplified Chinese' };
// article：这一批是同一篇 X 长文的标题和连续段落，要当一篇文章译，术语和语气前后一致；长文不判辱骂。
const ARTICLE_NOTE = 'These posts are the title and consecutive paragraphs of one X Article, in order. Translate them as one coherent piece: keep terms, names and tone consistent from part to part, and let each part read naturally after the previous one. Still give every part its own header, and mark every part OK.\n\n';
const userMsg = (items, article) => (article ? ARTICLE_NOTE : '') + items.map((it) => `@@${it.id} into ${it.to === 'en' ? 'English (from Chinese)' : LANG.zh}\n${it.text}`).join('\n') +
  '\n\n(' + items.map((it) => `Header first: "@@${it.id} OK" unless the post is a personal attack. Then post ${it.id} in ${LANG[it.to]}.`).join(' ') + ')';

// Claude 流式翻译。firstTokenMs 内没出第一个字就中止重来（对付偶发的十几秒排队）；快速模式失败退回标准速度。
export async function streamBatch(client, spec, items, onItem, { firstTokenMs = 3500, onPartial, article } = {}) {
  const user = userMsg(items, article);
  const done = new Set();
  const attempt = async (params, limitMs) => {
    let got = false;
    const parser = makeParser(onItem, onPartial, done);
    const stream = client.messages.stream({
      ...params,
      max_tokens: article ? 32000 : 8000, // 整篇长文一次译完，输出可能上万 token
      output_config: { effort: 'low' },
      system: [{ type: 'text', text: READ_SYSTEM, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: user }],
    });
    const timer = setTimeout(() => { if (!got) stream.abort(); }, limitMs);
    stream.on('text', (d) => { got = true; parser.push(d); });
    try {
      const msg = await stream.finalMessage();
      if (msg.stop_reason === 'refusal') throw new Error('refusal');
      parser.end();
    } finally {
      clearTimeout(timer);
    }
  };
  const p = modelParams(spec);
  try {
    await attempt(p, firstTokenMs);
  } catch (e) {
    if (done.size === items.length) return;
    // 重试一次：快速模式退回标准速度；其他情况原样再来
    const { speed, ...std } = p;
    await attempt(std, 15000);
  }
}

// ---------------- OpenAI 兼容接口（GPT / Gemini / DeepSeek / 自定义） ----------------
// fast：先带上「少思考」参数求快；接口不认这个参数就去掉重试。
export const PROVIDERS = {
  openai: { name: 'GPT', base: 'https://api.openai.com/v1', model: 'gpt-6.2-sol', fast: { reasoning_effort: 'none' } },
  gemini: { name: 'Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.8-flash', fast: { reasoning_effort: 'low' } }, // Gemini 3/4 的思考关不掉，只能压到 low
  deepseek: { name: 'DeepSeek', base: 'https://api.deepseek.com', model: 'deepseek-flash', fast: { thinking: { type: 'disabled' } } }, // 默认开思考，翻译要关
  custom: { name: '自定义', base: '', model: '', fast: {} },
};

async function oaiCall(cfg, system, user, { stream, signal, onText, extra }) {
  const r = await fetch(cfg.base.replace(/\/+$/, '') + '/chat/completions', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}) },
    body: JSON.stringify({
      model: cfg.model,
      stream,
      ...extra,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    }),
  });
  if (!r.ok) {
    const t = await r.text().catch(() => '');
    const err = new Error(`${r.status} ${t.slice(0, 160)}`);
    err.status = r.status;
    throw err;
  }
  if (!stream) {
    const j = await r.json();
    return (j.choices?.[0]?.message?.content || '').trim();
  }
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let rest = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    rest += dec.decode(value, { stream: true });
    const lines = rest.split('\n');
    rest = lines.pop();
    for (const line of lines) {
      const m = line.match(/^data:\s*(.*)$/);
      if (!m || m[1] === '[DONE]') continue;
      let j;
      try { j = JSON.parse(m[1]); } catch { continue; }
      const d = j.choices?.[0]?.delta?.content;
      if (d) onText(d);
    }
  }
}

// 先带 fast 参数、限时等第一个字；参数不被接受（4xx）或超时，就去掉 fast 参数、放宽时限再来一次
async function withFastFallback(cfg, run, firstMs) {
  const fast = (PROVIDERS[cfg.provider] || {}).fast || {};
  try {
    return await run(fast, firstMs);
  } catch (e) {
    if (e.status && e.status >= 400 && e.status < 500 && e.status !== 400 && e.status !== 422) throw e; // key 错、没额度：重试也没用
    return await run({}, 30000);
  }
}

export async function oaiStreamBatch(cfg, items, onItem, { firstTokenMs = 8000, onPartial, article } = {}) {
  const user = userMsg(items, article);
  const done = new Set();
  await withFastFallback(cfg, async (extra, limitMs) => {
    if (done.size === items.length) return;
    const parser = makeParser(onItem, onPartial, done);
    const ac = new AbortController();
    let got = false;
    const timer = setTimeout(() => { if (!got) ac.abort(); }, limitMs);
    try {
      await oaiCall(cfg, READ_SYSTEM, user, { stream: true, signal: ac.signal, extra, onText: (d) => { got = true; parser.push(d); } });
      parser.end();
    } finally {
      clearTimeout(timer);
    }
  }, firstTokenMs);
}

export async function oaiReply(cfg, draft, context) {
  const content = (context ? `<post_being_replied_to>\n${context}\n</post_being_replied_to>\n\n` : '') + `<draft>\n${draft}\n</draft>`;
  const text = await withFastFallback(cfg, (extra, ms) => {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), Math.max(ms, 20000));
    return oaiCall(cfg, REPLY_SYSTEM, content, { stream: false, signal: ac.signal, extra }).finally(() => clearTimeout(timer));
  }, 20000);
  if (!text) throw new Error('empty');
  return text;
}

export async function claudeReply(client, model, draft, context) {
  const content = (context ? `<post_being_replied_to>\n${context}\n</post_being_replied_to>\n\n` : '') +
    `<draft>\n${draft}\n</draft>`;
  const p = modelParams(model);
  const make = (params) => client.beta.messages.create({
    ...params,
    max_tokens: 4000,
    ...fallbackFor(params.model),
    output_config: { effort: 'low' },
    system: [{ type: 'text', text: REPLY_SYSTEM, cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content }],
  });
  let resp;
  try {
    resp = await make(p);
  } catch (e) {
    const { speed, ...std } = p;
    resp = await make(std);
  }
  if (resp.stop_reason === 'refusal') throw new Error('refusal');
  const text = textOf(resp);
  if (!text) throw new Error('empty');
  return text;
}

// 该译成英文的，译文却还是中文（模型把中文帖改写成了另一版中文）。判断口径同 content.js 的 detect。
const count = (s, re) => (s.match(re) || []).length;
export function wrongLang(it, text) {
  if (!it || it.to !== 'en') return false;
  const t = text.replace(/\[\[L\d+\]\]/g, ' ');
  const h = count(t, /[㐀-鿿豈-﫿]/g);
  return h >= 2 && h >= count(t, /[A-Za-z]{2,}/g);
}

export async function googleTranslate(text, to) {
  const tl = to === 'zh' ? 'zh-CN' : 'en';
  const r = await fetch(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${tl}&dt=t`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: 'q=' + encodeURIComponent(text),
  });
  if (!r.ok) throw new Error('google ' + r.status);
  const j = await r.json();
  return (j[0] || []).map((x) => x[0]).join('');
}
