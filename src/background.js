// 扩展后台：收内容脚本的翻译请求，调所选的模型（Claude / GPT / Gemini / DeepSeek / 自定义），失败时退到 Google。
import { makeClient, streamBatch, claudeReply, googleTranslate, PROVIDERS, oaiStreamBatch, oaiReply, wrongLang } from './core.js';

const DEFAULTS = {
  readOn: true,
  replyOn: true,
  blockOn: true,
  readModel: 'claude-opus-5-5:fast',
  replyModel: 'claude-opus-5-5:fast',
  apiKey: '',
  provider: 'claude',
  openaiKey: '', openaiModel: PROVIDERS.openai.model,
  geminiKey: '', geminiModel: PROVIDERS.gemini.model,
  deepseekKey: '', deepseekModel: PROVIDERS.deepseek.model,
  customKey: '', customModel: '', customBase: '',
};

async function settings() {
  const s = await chrome.storage.local.get(DEFAULTS);
  return s;
}

let client = null;
let clientKey = '';
function getClient(key) {
  if (!client || clientKey !== key) {
    client = makeClient(key);
    clientKey = key;
  }
  return client;
}

const errMsg = (e) => String(e?.message || e).slice(0, 200);

// ---------------- 译文落盘缓存 ----------------
// 同一条帖子（按「方向＋正文骨架」认，键由内容脚本算好传来）模型译过一次就存进本机 IndexedDB：
// 刷新页面、换标签页、重启浏览器再看到，直接用存的译文，不再调模型，前后读到的也是同一版。
// Google 兜底的译文不存（质量不稳，下次还让模型来）。按写入先后只留最近 CACHE_MAX 条。
const CACHE_MAX = 30000;
let dbp = null;
const done = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
function db() {
  if (!dbp) {
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open('xbt-cache', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('tr').createIndex('t', 't');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }).catch((e) => { dbp = null; throw e; });
  }
  return dbp;
}
async function cacheGet(keys) {
  try {
    const st = (await db()).transaction('tr').objectStore('tr');
    return await Promise.all(keys.map((k) => (k ? done(st.get(k)) : undefined)));
  } catch {
    return keys.map(() => undefined);
  }
}
let writes = 0;
async function cachePut(key, text, abusive) {
  if (!key || !text) return;
  try {
    (await db()).transaction('tr', 'readwrite').objectStore('tr').put({ text, abusive: !!abusive, t: Date.now() }, key);
    if (++writes % 300 === 0) prune();
  } catch {}
}
async function prune() {
  try {
    const st = (await db()).transaction('tr', 'readwrite').objectStore('tr');
    let extra = (await done(st.count())) - CACHE_MAX;
    if (extra <= 0) return;
    st.index('t').openKeyCursor().onsuccess = (e) => {
      const c = e.target.result;
      if (!c || extra-- <= 0) return;
      st.delete(c.primaryKey);
      c.continue();
    };
  } catch {}
}

// 当前选的模型：返回 null 表示没配好（没 key / 自定义缺地址或模型名），直接用 Google
function engine(s) {
  const p = s.provider || 'claude';
  if (p === 'claude') return s.apiKey ? { p, name: 'Claude' } : null;
  const def = PROVIDERS[p];
  if (!def) return null;
  const cfg = { provider: p, apiKey: s[p + 'Key'], model: s[p + 'Model'] || def.model, base: p === 'custom' ? s.customBase : def.base };
  if (!cfg.apiKey || !cfg.model || !cfg.base) return null;
  return { p, name: p === 'custom' ? cfg.model : def.name, cfg };
}
const notReady = (s) => ((s.provider || 'claude') === 'custom' ? '自定义模型还没填全（地址、模型名、key）' : '没有 API key');
const retrySettings = (s, e) => (e.p === 'claude' && s.readModel.includes('haiku') ? { ...s, readModel: 'claude-sonnet-5-5' } : s);
const readWith = (s, e, items, emit, opts) => (e.p === 'claude' ? streamBatch(getClient(s.apiKey), s.readModel, items, emit, opts) : oaiStreamBatch(e.cfg, items, emit, opts));
const replyWith = (s, e, text, ctx) => (e.p === 'claude' ? claudeReply(getClient(s.apiKey), s.replyModel, text, ctx) : oaiReply(e.cfg, text, ctx));

async function handle(msg) {
  const s = await settings();

  const e = engine(s);
  if (msg.type === 'reply') {
    if (e) {
      try {
        return { text: await replyWith(s, e, msg.text, msg.context), engine: e.name };
      } catch (err) {
        const text = await googleTranslate(msg.text, 'en');
        return { text, engine: 'google', failed: e.name, error: errMsg(err) };
      }
    }
    return { text: await googleTranslate(msg.text, 'en'), engine: 'google', error: notReady(s) };
  }

  if (msg.type === 'ping') {
    // 设置页「测试连接」：真调一次阅读模型。
    if (!e) return { ok: false, error: notReady(s) };
    try {
      const t0 = Date.now();
      let sample = '';
      await readWith(s, e, [{ id: 0, to: 'zh', text: "we're so back" }], (_id, r) => { sample = r.text; });
      return { ok: !!sample, ms: Date.now() - t0, sample, engine: e.name, error: sample ? undefined : '没有返回' };
    } catch (e) {
      return { ok: false, error: errMsg(e) };
    }
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, send) => {
  handle(msg).then(send, (e) => send({ error: errMsg(e) }));
  return true;
});

// 阅读翻译走长连接：流式，每译完一条立刻推回页面。
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'xbt') return;
  port.onMessage.addListener(async (msg) => {
    if (msg.type !== 'batch') return;
    const s = await settings();
    const sent = new Set();
    const byId = new Map(msg.items.map((it) => [it.id, it]));
    const bad = new Set();
    const flagged = new Set(); // 判了辱骂的：之后不论谁译出来（重译、Google），都按辱骂推
    const post = (type, id, r) => { try { port.postMessage({ type, req: msg.req, id, ...r, abusive: r.abusive || flagged.has(id) }); } catch {} };
    const emit = (id, r, store = true) => {
      if (sent.has(id)) return;
      if (!r.text) { if (r.abusive) flagged.add(id); bad.add(id); return; } // 只有判定没有译文：记下判定，下面重译
      if (wrongLang(byId.get(id), r.text)) { bad.add(id); return; } // 不推到页面，下面重译
      sent.add(id);
      post('item', id, r);
      if (store) cachePut(byId.get(id).key, r.text, r.abusive || flagged.has(id));
    };
    // 先查落盘缓存：译过的直接回，剩下的才调模型
    const hits = await cacheGet(msg.items.map((it) => it.key));
    msg.items.forEach((it, i) => { const h = hits[i]; if (h && h.text) { sent.add(it.id); post('item', it.id, { text: h.text, abusive: h.abusive }); } });
    const todo = msg.items.filter((it) => !sent.has(it.id));
    const opts = msg.article ? { article: true, firstTokenMs: 8000 } : {};
    let error;
    const e = todo.length ? engine(s) : null;
    if (e) {
      const partial = (id, r) => {
        if (sent.has(id) || wrongLang(byId.get(id), r.text)) return;
        post('partial', id, r);
      };
      try { await readWith(s, e, todo, emit, { ...opts, onPartial: partial }); } catch (err) { error = `${e.name}：${errMsg(err)}`; }
      // 译文语言不对的再译一次：Haiku 换 Sonnet 5.5（同模型重译基本还是错），其他模型原样再来；还不对就交给下面的 Google
      const retry = todo.filter((it) => bad.has(it.id) && !sent.has(it.id));
      if (retry.length) { try { await readWith(retrySettings(s, e), e, retry, emit, { ...opts, onPartial: partial }); } catch {} }
    } else if (todo.length) {
      error = notReady(s);
    }
    const missing = msg.items.filter((it) => !sent.has(it.id));
    await Promise.all(missing.map(async (it) => {
      try { emit(it.id, { text: await googleTranslate(it.text, it.to), abusive: flagged.has(it.id) }, false); } catch {}
    }));
    // 判了辱骂但谁都没译出来（重译和 Google 都失败）：照样推一条按辱骂隐藏，正文用原文
    for (const id of flagged) if (!sent.has(id)) { sent.add(id); post('item', id, { text: byId.get(id).text, abusive: true }); }
    try { port.postMessage({ type: 'done', req: msg.req, error: missing.length ? error : undefined }); } catch {}
  });
});
