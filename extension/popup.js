const DEFAULTS = {
  readOn: true, readZhEn: true, readEnZh: true, replyOn: true, blockOn: true, replyLang: 'follow', keepAuthors: [], blockedCount: 0,
  provider: 'claude', readModel: 'claude-opus-5-5:fast', replyModel: 'claude-opus-5-5:fast', apiKey: '',
  openaiKey: '', openaiModel: 'gpt-6.2-sol', geminiKey: '', geminiModel: 'gemini-3.8-flash',
  deepseekKey: '', deepseekModel: 'deepseek-flash', customKey: '', customModel: '', customBase: '',
  customProviders: [], serviceOrder: null,
};
const BUILTINS = ['claude', 'openai', 'gemini', 'deepseek'];
const $ = (id) => document.getElementById(id);
const set = (o) => chrome.storage.local.set(o);
const NAMES = { claude: 'Claude', openai: 'GPT', gemini: 'Gemini', deepseek: 'DeepSeek', custom: '自定义' };
let cur = { ...DEFAULTS }; // 当前设置快照，渲染顺序/供应商列表时用

// ---- 与 background 相同的迁移/排序口径（popup 不能直接 import 后台模块，这里保持一致） ----
function migrateCustoms(s) {
  const list = Array.isArray(s.customProviders) ? s.customProviders.filter((c) => c && c.id) : [];
  if (list.length) return list;
  if (s.customBase || s.customModel || s.customKey) return [{ id: 'c1', name: '自定义 1', base: s.customBase || '', model: s.customModel || '', key: s.customKey || '' }];
  return [];
}
function buildOrder(s, customs) {
  const all = [...BUILTINS, ...customs.map((c) => 'custom:' + c.id)];
  let saved = Array.isArray(s.serviceOrder) ? s.serviceOrder.filter((id) => all.includes(id)) : null;
  if (!saved) {
    const first = BUILTINS.includes(s.provider) ? s.provider : (s.provider === 'custom' && customs.length ? 'custom:' + customs[0].id : null);
    saved = first ? [first] : [];
  }
  return [...saved, ...all.filter((id) => !saved.includes(id))];
}
function serviceName(id, customs) {
  if (id.startsWith('custom:')) {
    const c = customs.find((x) => 'custom:' + x.id === id);
    return c ? (c.name || c.model || '自定义') : '自定义';
  }
  return NAMES[id] || id;
}
function serviceReady(id, s, customs) {
  if (id === 'claude') return !!s.apiKey;
  if (id.startsWith('custom:')) {
    const c = customs.find((x) => 'custom:' + x.id === id);
    return !!(c && c.base && c.model);
  }
  return !!s[id + 'Key'];
}
function serviceSub(id, s, customs) {
  if (id.startsWith('custom:')) {
    const c = customs.find((x) => 'custom:' + x.id === id);
    return c ? (c.model || '还没填模型') : '';
  }
  if (id === 'claude') return s.readModel;
  return s[id + 'Model'] || '';
}

// 保存供应商列表时，顺带把第一条同步回旧版单字段（旧版本回退时不丢配置）
function saveCustoms(customs, order) {
  const first = customs[0] || { base: '', model: '', key: '' };
  const o = { customProviders: customs, customBase: first.base || '', customModel: first.model || '', customKey: first.key || '' };
  if (order) o.serviceOrder = order;
  cur = { ...cur, ...o };
  set(o);
}

function status(text, kind) {
  const el = $('status');
  el.textContent = '';
  if (kind) {
    const b = document.createElement('b');
    b.textContent = kind === 'ok' ? '正常' : '没连上';
    if (kind !== 'ok') b.className = 'err';
    el.append(b);
  }
  el.append(text || '');
}

// ---------- 顶部状态 ----------
function showTop(s) {
  $('blocked').textContent = s.blockedCount || 0;
  $('keepN').textContent = (s.keepAuthors || []).length;
  $('pill').textContent = s.readOn ? '翻译开着' : '翻译关着';
  $('pill').classList.toggle('off', !s.readOn);
}

// ---------- 两页切换 ----------
function showTab(name) {
  document.querySelectorAll('[role=tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === name)));
  $('tab-main').hidden = name !== 'main';
  $('tab-model').hidden = name !== 'model';
  try { localStorage.setItem('xbtTab', name); } catch {}
}
document.querySelectorAll('[role=tab]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));

// ---------- 分段选择 ----------
function showSeg(box, v) {
  box.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === v)));
}
function showReplyLang(v) {
  showSeg($('replyLang'), v);
  $('replyLangHint').textContent = v === 'follow' ? '对方写中文就回中文' : '一律翻成英文再发';
}
$('replyLang').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  showReplyLang(b.dataset.v); set({ replyLang: b.dataset.v });
});

function showProvider(p) {
  showSeg($('provider'), p);
  document.querySelectorAll('[data-p]').forEach((el) => { el.hidden = el.dataset.p !== p; });
  status('');
}
$('provider').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  showProvider(b.dataset.v); set({ provider: b.dataset.v });
});

// ---------- 翻译服务顺序（只列已配好的；没配好的配好后自动进来） ----------
function showChain() {
  const customs = migrateCustoms(cur);
  const order = buildOrder(cur, customs);
  const visible = order.filter((id) => serviceReady(id, cur, customs));
  const box = $('chain');
  box.textContent = '';
  if (!visible.length) {
    const e = document.createElement('div');
    e.className = 'hint';
    e.style.padding = '8px 0';
    e.textContent = '还没有配好的服务。先给任意一个服务填上 key（自定义供应商填好接口地址和模型），它就会出现在这里排序。';
    box.append(e);
    return;
  }
  visible.forEach((id, i) => {
    const row = document.createElement('div');
    row.className = 'chain-row';
    const nm = document.createElement('span');
    nm.className = 'nm';
    nm.textContent = `${i + 1}. ${serviceName(id, customs)}`;
    const sub = document.createElement('small');
    sub.textContent = serviceSub(id, cur, customs);
    nm.append(sub);
    const st = document.createElement('span');
    st.className = 'st ok';
    st.textContent = '已配好';
    const up = document.createElement('button');
    up.className = 'mv'; up.textContent = '↑'; up.disabled = i === 0; up.title = '上移';
    up.addEventListener('click', () => move(id, -1));
    const dn = document.createElement('button');
    dn.className = 'mv'; dn.textContent = '↓'; dn.disabled = i === visible.length - 1; dn.title = '下移';
    dn.addEventListener('click', () => move(id, 1));
    const cfg = document.createElement('button');
    cfg.className = 'mv'; cfg.textContent = '✎'; cfg.title = '改这个服务的配置'; cfg.style.width = 'auto'; cfg.style.padding = '0 7px';
    cfg.addEventListener('click', () => showProvider(id.startsWith('custom:') ? 'custom' : id));
    row.append(nm, st, up, dn, cfg);
    box.append(row);
  });
}
function move(id, d) {
  const customs = migrateCustoms(cur);
  const order = buildOrder(cur, customs);
  const i = order.indexOf(id);
  if (i < 0) return;
  // 与相邻的「已配好」服务交换位置，中间没配好的不占位
  let j = i + d;
  while (j >= 0 && j < order.length && !serviceReady(order[j], cur, customs)) j += d;
  if (j < 0 || j >= order.length) return;
  [order[i], order[j]] = [order[j], order[i]];
  cur = { ...cur, serviceOrder: order };
  set({ serviceOrder: order });
  showChain();
}

// ---------- 自定义供应商列表 ----------
function fld(label, value, field, cid, opts = {}) {
  const w = document.createElement('div');
  w.className = 'fld';
  const l = document.createElement('label');
  l.textContent = label;
  const inp = document.createElement('input');
  inp.value = value || '';
  if (opts.type) inp.type = opts.type;
  if (opts.placeholder) inp.placeholder = opts.placeholder;
  if (opts.list) inp.setAttribute('list', opts.list);
  inp.autocomplete = 'off';
  inp.addEventListener('change', () => {
    const customs = migrateCustoms(cur).map((c) => (c.id === cid ? { ...c, [field]: inp.value.trim() } : c));
    saveCustoms(customs);
    showChain();
  });
  w.append(l, inp);
  return w;
}
function showCustoms() {
  const customs = migrateCustoms(cur);
  const box = $('customList');
  box.textContent = '';
  if (!customs.length) {
    const e = document.createElement('div');
    e.className = 'hint';
    e.style.padding = '8px 0';
    e.textContent = '还没有自定义供应商，点下面按钮添加。';
    box.append(e);
  }
  for (const c of customs) {
    const w = document.createElement('div');
    w.className = 'cust';
    const hd = document.createElement('div');
    hd.className = 'hd';
    const b = document.createElement('b');
    b.textContent = c.name || '自定义供应商';
    const del = document.createElement('button');
    del.className = 'del'; del.textContent = '删除'; del.type = 'button';
    del.addEventListener('click', () => {
      const left = migrateCustoms(cur).filter((x) => x.id !== c.id);
      const order = buildOrder(cur, left).filter((id) => id !== 'custom:' + c.id);
      saveCustoms(left, order);
      showCustoms(); showChain();
    });
    hd.append(b, del);
    w.append(hd,
      fld('名称', c.name, 'name', c.id, { placeholder: '比如 硅基流动' }),
      fld('接口地址', c.base, 'base', c.id, { placeholder: 'https://…/v1' }),
      fld('模型', c.model, 'model', c.id, { placeholder: '比如 qwen-plus' }),
      fld('API key', c.key, 'key', c.id, { type: 'password', placeholder: 'sk-…（本地接口可空）' }));
    box.append(w);
  }
}
const addedIds = new Set(); // 本次打开设置后手动添加的，填完之前不被空栏清理误删
$('addCustom').addEventListener('click', () => {
  const customs = migrateCustoms(cur);
  const c = { id: 'c' + Date.now().toString(36), name: `自定义 ${customs.length + 1}`, base: '', model: '', key: '' };
  addedIds.add(c.id);
  const next = [...customs, c];
  saveCustoms(next, [...buildOrder(cur, next)]);
  showCustoms(); showChain();
});

// ---------- 「不翻译」名单 ----------
function showAuthors(list) {
  const box = $('authors');
  box.querySelectorAll('.tag, .empty').forEach((n) => n.remove());
  for (const a of list) {
    const t = document.createElement('span');
    t.className = 'tag';
    t.textContent = '@' + a;
    const x = document.createElement('button');
    x.textContent = '×';
    x.title = `移出名单，恢复翻译 @${a}`;
    x.addEventListener('click', () => chrome.storage.local.get({ keepAuthors: [] }, (v) => set({ keepAuthors: v.keepAuthors.filter((h) => h !== a) })));
    t.append(x);
    box.insertBefore(t, $('addAuthor'));
  }
}
$('addAuthor').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const a = $('addAuthor').value.trim().replace(/^@/, '').toLowerCase();
  if (!/^[a-z0-9_]{1,15}$/.test(a)) { $('addAuthor').value = ''; $('addAuthor').placeholder = '格式不对'; return; }
  chrome.storage.local.get({ keepAuthors: [] }, (v) => { if (!v.keepAuthors.includes(a)) set({ keepAuthors: [...v.keepAuthors, a] }); });
  $('addAuthor').value = '';
  $('addAuthor').placeholder = '＋ @handle 回车';
});

// ---------- 读入设置 ----------
chrome.storage.local.get(DEFAULTS, (s) => {
  cur = { ...DEFAULTS, ...s };
  // 旧版单自定义配置首次打开设置时落盘迁移，后台也会做同样的迁移
  let customs = migrateCustoms(s);
  if (customs.length && !(Array.isArray(s.customProviders) && s.customProviders.length)) saveCustoms(customs, buildOrder(cur, customs));
  // 空栏清理：接口/模型/key 全空的供应商不保留，需要时点「添加」再建（避免配完一个后自动多出一栏空白）
  const kept = customs.filter((c) => c.base || c.model || c.key || addedIds.has(c.id));
  if (kept.length !== customs.length) {
    customs = kept;
    saveCustoms(customs, buildOrder(cur, customs));
  }
  for (const id of ['readOn', 'readZhEn', 'readEnZh', 'replyOn', 'blockOn']) $(id).checked = s[id] !== false;
  showTop(s);
  showReplyLang(s.replyLang);
  showAuthors(s.keepAuthors);
  showProvider(s.provider);
  $('readModel').value = s.readModel;
  $('replyModel').value = s.replyModel;
  $('apiKey').value = s.apiKey;
  document.querySelectorAll('[data-key]').forEach((el) => { el.value = s[el.dataset.key] || ''; });
  showCustoms();
  showChain();
  let tab = 'main';
  try { tab = localStorage.getItem('xbtTab') || 'main'; } catch {}
  showTab(tab);
});

for (const id of ['readOn', 'readZhEn', 'readEnZh', 'replyOn', 'blockOn']) $(id).addEventListener('change', () => { cur = { ...cur, [id]: $(id).checked }; set({ [id]: $(id).checked }); showChain(); });
for (const id of ['readModel', 'replyModel']) $(id).addEventListener('change', () => { cur = { ...cur, [id]: $(id).value }; set({ [id]: $(id).value }); showChain(); });
$('apiKey').addEventListener('change', () => { cur = { ...cur, apiKey: $('apiKey').value.trim() }; set({ apiKey: $('apiKey').value.trim() }); showChain(); });
document.querySelectorAll('[data-key]').forEach((el) => el.addEventListener('change', () => { cur = { ...cur, [el.dataset.key]: el.value.trim() }; set({ [el.dataset.key]: el.value.trim() }); showChain(); }));

chrome.storage.onChanged.addListener(() => chrome.storage.local.get(DEFAULTS, (s) => { cur = { ...DEFAULTS, ...s }; showTop(s); showAuthors(s.keepAuthors); }));

// ---------- 测试连接 ----------
// 自定义接口不在预先声明的域名里，要在点按钮时（用户手势）申请这些域名的访问权限
async function grantCustom() {
  const customs = migrateCustoms(cur);
  for (const c of customs) {
    if (!c.base) continue;
    let origin;
    try { origin = new URL(c.base).origin + '/*'; } catch { status(`「${c.name || c.model}」接口地址格式不对`, 'err'); return false; }
    if (await chrome.permissions.contains({ origins: [origin] })) continue;
    chrome.permissions.request({ origins: [origin] }).catch(() => {});
  }
  return true;
}

$('test').addEventListener('click', async () => {
  // 先把还没失焦的输入存进去（自定义供应商的字段在 change 时已存，这里只处理内置字段）
  const pending = {};
  document.querySelectorAll('[data-key]').forEach((el) => { pending[el.dataset.key] = el.value.trim(); });
  pending.apiKey = $('apiKey').value.trim();
  cur = { ...cur, ...pending };
  await set(pending);
  if (!(await grantCustom())) return;
  $('test').disabled = true;
  status('测试中（测顺序里的第一个可用服务）…');
  const r = await chrome.runtime.sendMessage({ type: 'ping' }).catch((e) => ({ error: String(e.message || e) }));
  $('test').disabled = false;
  if (r && r.ok) status(`${r.engine} · ${(r.ms / 1000).toFixed(1)} 秒 · 「${r.sample}」`, 'ok');
  else status((r && r.error) || '未知错误', 'err');
});
