const DEFAULTS = {
  readOn: true, replyOn: true, blockOn: true, replyLang: 'follow', keepAuthors: [], blockedCount: 0, translationColor: 'auto',
  provider: 'claude', readModel: 'claude-opus-5-5:fast', replyModel: 'claude-opus-5-5:fast', apiKey: '',
  openaiKey: '', openaiModel: 'gpt-6.2-sol', geminiKey: '', geminiModel: 'gemini-3.8-flash',
  deepseekKey: '', deepseekModel: 'deepseek-flash', customKey: '', customModel: '', customBase: '',
};
const $ = (id) => document.getElementById(id);
const set = (o) => chrome.storage.local.set(o);
const NAMES = { claude: 'Claude', openai: 'GPT', gemini: 'Gemini', deepseek: 'DeepSeek', custom: '自定义' };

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
  for (const id of ['readOn', 'replyOn', 'blockOn']) $(id).checked = s[id];
  showTop(s);
  showReplyLang(s.replyLang);
  $('translationColor').value = s.translationColor;
  showAuthors(s.keepAuthors);
  showProvider(s.provider);
  $('readModel').value = s.readModel;
  $('replyModel').value = s.replyModel;
  $('apiKey').value = s.apiKey;
  document.querySelectorAll('[data-key]').forEach((el) => { el.value = s[el.dataset.key] || ''; });
  let tab = 'main';
  try { tab = localStorage.getItem('xbtTab') || 'main'; } catch {}
  showTab(tab);
});

for (const id of ['readOn', 'replyOn', 'blockOn']) $(id).addEventListener('change', () => set({ [id]: $(id).checked }));
for (const id of ['readModel', 'replyModel', 'translationColor']) $(id).addEventListener('change', () => set({ [id]: $(id).value }));
$('apiKey').addEventListener('change', () => set({ apiKey: $('apiKey').value.trim() }));
document.querySelectorAll('[data-key]').forEach((el) => el.addEventListener('change', () => set({ [el.dataset.key]: el.value.trim() })));

chrome.storage.onChanged.addListener(() => chrome.storage.local.get(DEFAULTS, (s) => { showTop(s); showAuthors(s.keepAuthors); }));

// ---------- 测试连接 ----------
// 自定义接口不在预先声明的域名里，要在点按钮时（用户手势）申请这个域名的访问权限
async function grantCustom() {
  if (!$('tab-model').querySelector('[data-p="custom"]:not([hidden])')) return true;
  let origin;
  try { origin = new URL(document.querySelector('[data-key="customBase"]').value.trim()).origin + '/*'; } catch { status('接口地址格式不对', 'err'); return false; }
  if (await chrome.permissions.contains({ origins: [origin] })) return true;
  // 不等用户点弹窗：很多兼容接口本身允许跨域，没授权也能连；连不上时测试结果会说明
  chrome.permissions.request({ origins: [origin] }).catch(() => {});
  return true;
}

$('test').addEventListener('click', async () => {
  // 先把还没失焦的输入存进去
  const pending = {};
  document.querySelectorAll('[data-key]').forEach((el) => { pending[el.dataset.key] = el.value.trim(); });
  pending.apiKey = $('apiKey').value.trim();
  await set(pending);
  if (!(await grantCustom())) return;
  $('test').disabled = true;
  status('测试中…');
  const r = await chrome.runtime.sendMessage({ type: 'ping' }).catch((e) => ({ error: String(e.message || e) }));
  $('test').disabled = false;
  if (r && r.ok) status(`${r.engine} · ${(r.ms / 1000).toFixed(1)} 秒 · 「${r.sample}」`, 'ok');
  else status((r && r.error) || '未知错误', 'err');
});
