// 扩展后台：收内容脚本的翻译请求，按用户排好的服务链依次调用翻译服务，
// 排在前面的失效时后面的自动顶替；整条链都不可用时退到 Google 翻译。
// 服务链（serviceOrder）里可以排：内置服务 claude / openai / gemini / deepseek，
// 以及任意多个自定义供应商 custom:<id>（customProviders 列表，每条自带地址/模型/key）。
import { makeClient, streamBatch, claudeReply, googleTranslate, PROVIDERS, oaiStreamBatch, oaiReply, wrongLang } from './core.js';

export const BUILTIN_ORDER = ['claude', 'openai', 'gemini', 'deepseek'];

const DEFAULTS = {
  readOn: true,
  readZhEn: true, // 中文帖 → 英文，独立开关
  readEnZh: true, // 英文（及其他非中文）帖 → 中文，独立开关
  replyOn: true,
  blockOn: true,
  readModel: 'claude-opus-5-5:fast',
  replyModel: 'claude-opus-5-5:fast',
  apiKey: '',
  provider: 'claude', // 旧版单选，仅作迁移来源
  openaiKey: '', openaiModel: PROVIDERS.openai.model,
  geminiKey: '', geminiModel: PROVIDERS.gemini.model,
  deepseekKey: '', deepseekModel: PROVIDERS.deepseek.model,
  customKey: '', customModel: '', customBase: '', // 旧版单个自定义，仅作迁移来源
  customProviders: [], // [{id, name, base, model, key}]
  serviceOrder: null, // ['claude','openai',...,'custom:<id>']，null 表示还没迁移过
};

// 旧版单个自定义配置 → customProviders 列表的第一条（有任何一项填过才迁移）
export function migrateCustomProviders(s) {
  const list = Array.isArray(s.customProviders) ? s.customProviders.filter((c) => c && c.id) : [];
  if (list.length) return list;
  if (s.customBase || s.customModel || s.customKey) {
    return [{ id: 'c1', name: '自定义 1', base: s.customBase || '', model: s.customModel || '', key: s.customKey || '' }];
  }
  return [];
}

// 服务链：以保存的 serviceOrder 为准，过滤掉已删除的供应商，再把没排过的
// （内置服务、后来新增的自定义供应商）按默认顺序补到末尾。
// 旧用户没有 serviceOrder 时，把旧版单选的 provider 排第一，其余按默认顺序。
export function buildServiceOrder(s, customs) {
  const all = [...BUILTIN_ORDER, ...customs.map((c) => 'custom:' + c.id)];
  let saved = Array.isArray(s.serviceOrder) ? s.serviceOrder.filter((id) => all.includes(id)) : null;
  if (!saved) {
    const first = s.provider && BUILTIN_ORDER.includes(s.provider) ? s.provider
      : (s.provider === 'custom' && customs.length ? 'custom:' + customs[0].id : null);
    saved = first ? [first] : [];
  }
  return [...saved, ...all.filter((id) => !saved.includes(id))];
}

// 把设置展开成排好序的可用引擎列表。未配好的（缺 key/地址/模型）跳过，不进链。
// 每个引擎：{id, name, p: 'claude'|'oai', cfg?}
export function buildEngines(s) {
  const customs = migrateCustomProviders(s);
  const order = buildServiceOrder(s, customs);
  const engines = [];
  for (const id of order) {
    if (id === 'claude') {
      if (s.apiKey) engines.push({ id, name: 'Claude', p: 'claude' });
    } else if (id.startsWith('custom:')) {
      const c = customs.find((x) => 'custom:' + x.id === id);
      // key 允许为空：本机 Ollama 等本地接口不需要 key
      if (c && c.base && c.model) engines.push({ id, name: c.name || c.model, p: 'oai', cfg: { provider: 'custom', apiKey: c.key || '', model: c.model, base: c.base } });
    } else {
      const def = PROVIDERS[id];
      if (!def) continue;
      const cfg = { provider: id, apiKey: s[id + 'Key'], model: s[id + 'Model'] || def.model, base: def.base };
      if (cfg.apiKey) engines.push({ id, name: def.name, p: 'oai', cfg });
    }
  }
  return engines;
}

async function settings() {
  return chrome.storage.local.get(DEFAULTS);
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
const notReady = (s) => (buildEngines(s).length ? '' : '没有可用的翻译服务：请在设置里给至少一个服务填上 API key（自定义供应商需填接口地址和模型）');
const retrySettings = (s, e) => (e.p === 'claude' && s.readModel.includes('haiku') ? { ...s, readModel: 'claude-sonnet-5-5' } : s);
const readWith = (s, e, items, emit, opts) => (e.p === 'claude' ? streamBatch(getClient(s.apiKey), s.readModel, items, emit, opts) : oaiStreamBatch(e.cfg, items, emit, opts));
const replyWith = (s, e, text, ctx) => (e.p === 'claude' ? claudeReply(getClient(s.apiKey), s.replyModel, text, ctx) : oaiReply(e.cfg, text, ctx));

// 方向开关：to='en' 是中文→英文，to='zh' 是英文→中文。关掉的方向不翻译。
export const dirAllowed = (s, to) => (to === 'en' ? s.readZhEn !== false : s.readEnZh !== false);

async function handle(msg) {
  const s = await settings();
  const engines = buildEngines(s);

  if (msg.type === 'reply') {
    let firstErr = null;
    let firstName = '';
    for (const e of engines) { // 按链顺序逐个试，前一个失败下一个顶替
      try {
        const text = await replyWith(s, e, msg.text, msg.context);
        return firstErr ? { text, engine: e.name, failed: firstName, error: firstErr } : { text, engine: e.name };
      } catch (err) {
        if (!firstErr) { firstErr = errMsg(err); firstName = e.name; }
      }
    }
    const text = await googleTranslate(msg.text, 'en');
    return { text, engine: 'google', failed: firstName || undefined, error: firstErr || notReady(s) };
  }

  if (msg.type === 'ping') {
    // 设置页「测试连接」：按链顺序测第一个可用服务
    if (!engines.length) return { ok: false, error: notReady(s) };
    const e = engines[0];
    try {
      const t0 = Date.now();
      let sample = '';
      await readWith(s, e, [{ id: 0, to: 'zh', text: "we're so back" }], (_id, r) => { sample = r.text; });
      return { ok: !!sample, ms: Date.now() - t0, sample, engine: e.name, error: sample ? undefined : '没有返回' };
    } catch (err) {
      return { ok: false, error: `${e.name}：${errMsg(err)}` };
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
    // 方向过滤（内容脚本已先过滤一层，这里兜底）：关掉的方向直接不译，页面保留原文
    const items = (msg.items || []).filter((it) => dirAllowed(s, it.to));
    const sent = new Set();
    const byId = new Map(items.map((it) => [it.id, it]));
    const bad = new Set();
    const post = (type, id, r) => { try { port.postMessage({ type, req: msg.req, id, ...r }); } catch {} };
    const emit = (id, r) => {
      if (sent.has(id)) return;
      if (wrongLang(byId.get(id), r.text)) { bad.add(id); return; } // 不推到页面，留给下一个服务重译
      sent.add(id);
      post('item', id, r);
    };
    const partial = (id, r) => {
      if (sent.has(id) || wrongLang(byId.get(id), r.text)) return;
      post('partial', id, r);
    };
    let error;
    const engines = buildEngines(s);
    if (!engines.length) error = notReady(s);
    // 服务链兜底：按顺序逐个服务尝试，只把还没译出的帖子交给下一个服务顶替
    for (const e of engines) {
      const todo = items.filter((it) => !sent.has(it.id));
      if (!todo.length) break;
      bad.clear();
      try { await readWith(s, e, todo, emit, { onPartial: partial }); } catch (err) { error = `${e.name}：${errMsg(err)}`; }
      // 本服务译文语言不对的再译一次：Claude Haiku 换 Sonnet 5.5（同模型重译基本还是错），其他情况交给链上下一个服务
      const retry = todo.filter((it) => bad.has(it.id) && !sent.has(it.id));
      if (retry.length && e.p === 'claude') { try { await readWith(retrySettings(s, e), e, retry, emit, { onPartial: partial }); } catch {} }
    }
    const missing = items.filter((it) => !sent.has(it.id));
    await Promise.all(missing.map(async (it) => {
      try { emit(it.id, { text: await googleTranslate(it.text, it.to), abusive: false }); } catch {}
    }));
    try { port.postMessage({ type: 'done', req: msg.req, error: missing.length ? error : undefined }); } catch {}
  });
});
