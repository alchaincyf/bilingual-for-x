// 反转X：页面上中文→英文、英文→中文；回复/发帖里的中文发出前翻成英文。
(() => {
  if (window.__xbtLoaded) return;
  window.__xbtLoaded = true;

  const S = { readOn: true, readZhEn: true, readEnZh: true, replyOn: true, blockOn: true, keepOrig: false, replyLang: 'follow', keepAuthors: new Set() };

  // ---------------- 语言判断 ----------------
  const HAN = /[㐀-鿿豈-﫿]/g;
  const KANA = /[぀-ヿ]/g;
  const WORD = /[A-Za-z]{2,}/g;
  const NO_LANG = new Set(['', 'und', 'qme', 'qam', 'qht', 'qct', 'qst', 'zxx']);

  function counts(text) {
    const t = text
      .replace(/\[\[L\d+\]\]/g, ' ')
      .replace(/https?:\/\/\S+/g, ' ')
      .replace(/[@#$][\w一-鿿]+/g, ' ');
    return {
      h: (t.match(HAN) || []).length,
      k: (t.match(KANA) || []).length,
      w: (t.match(WORD) || []).length,
    };
  }
  const isJapanese = ({ h, k }) => k >= 2 && k >= h * 0.15;

  // 返回 'en'（这段是中文，要翻成英文）/ 'zh'（非中文，要翻成中文）/ null（不动）
  function detect(text) {
    const c = counts(text);
    if (isJapanese(c)) return null;
    if (c.h >= 2 && c.h >= c.w) return 'en';
    if (c.w >= 2) return 'zh';
    return null;
  }
  // 方向开关过滤：to='en' 是中文→英文，to='zh' 是英文→中文；关掉的方向返回 null（不翻译）
  function gated(to) {
    if (to === 'en' && !S.readZhEn) return null;
    if (to === 'zh' && !S.readEnZh) return null;
    return to;
  }
  function direction(el, text) {
    return gated(directionFor((el.getAttribute('lang') || '').toLowerCase(), text));
  }
  function directionFor(lang, text) {
    if (lang.startsWith('ja') || lang.startsWith('ko')) return null;
    if (lang.startsWith('zh')) return 'en';
    const d = detect(text);
    if (!NO_LANG.has(lang)) return d === 'en' ? 'en' : 'zh'; // X 标了具体语言（en/es/…）
    return d;
  }
  function needsReplyTr(text) {
    if (!text.trim()) return false;
    const c = counts(text);
    return c.h >= 1 && !isJapanese(c);
  }

  // ---------------- 抽取正文（链接/@/# 换成占位符） ----------------
  function extract(el) {
    const links = [];
    let s = '';
    const walk = (n) => {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) s += c.nodeValue;
        else if (c.nodeType === 1) {
          if (c.dataset && c.dataset.xbt) continue;
          if (c.tagName === 'A') { s += `[[L${links.length}]]`; links.push(c); }
          else if (c.tagName === 'IMG') s += c.alt || '';
          else if (c.tagName === 'BR') s += '\n';
          else walk(c);
        }
      }
    };
    walk(el);
    return { text: s.trim(), links };
  }

  // ---------------- 作者与「不翻译」名单 ----------------
  // 两路认作者，任一路说「在名单里」就不翻：
  // 1. 页面：从正文所在的帖子容器（帖子/通知 article、引用卡片 div[role=link]）往外，逐层找「属于这一层」的作者栏。
  //    嵌在里面的引用帖、长文里嵌的帖子各有自己的容器，不会被认成外层的作者；长文阅读区是一层没有作者栏的 article，会接着往外找到发长文的人。
  // 2. 接口：bridge 把 X 接口里每条帖子的「正文骨架 → 作者」交过来。通知页「赞了你的帖子」这类卡片页面上没有作者栏，靠这一路。
  // 2026-12-05 在真实页面对照：旧做法（往上找第一个作者栏、碰到 article 就停）通知页 8/13 认错、长文 81/86 认错（认成文中嵌入帖的作者）。
  const POST = 'article, div[role="link"]';
  function handleIn(u) {
    for (const a of u.querySelectorAll('a[href^="/"]')) { const m = a.getAttribute('href').match(/^\/([A-Za-z0-9_]{1,15})$/); if (m) return m[1].toLowerCase(); }
    for (const s of u.querySelectorAll('span')) { const m = s.textContent.trim().match(/^@([A-Za-z0-9_]{1,15})$/); if (m) return m[1].toLowerCase(); }
    const m = u.textContent.match(/@([A-Za-z0-9_]{1,15})/); // 昵称里带 @ 时会认错，只作最后的退路
    return m ? m[1].toLowerCase() : '';
  }
  function authorOf(el) {
    for (let c = el.closest(POST); c; c = c.parentElement && c.parentElement.closest(POST)) {
      for (const u of c.querySelectorAll('[data-testid="User-Name"]')) if (u.closest(POST) === c) return handleIn(u);
    }
    return '';
  }
  const apiAuthor = new Map(); // 正文骨架 → 作者 handle
  function keepOf(el, text) {
    if (!S.keepAuthors.size) return false;
    const a = authorOf(el);
    if (a && S.keepAuthors.has(a)) return true;
    const b = apiAuthor.get(skeleton(text));
    return !!b && S.keepAuthors.has(b);
  }
  // 接口数据可能比页面晚到：新认出名单里的人时，把已经翻了或正在翻的再查一遍
  function recheckKeep() {
    const els = new Set(document.querySelectorAll('.xbt-pending'));
    document.querySelectorAll('[data-xbt="tr"]').forEach((o) => { if (o.__xbtFor) els.add(o.__xbtFor); });
    els.forEach((el) => { if (el.__xbtJob && keepOf(el, el.__xbtSrc || '')) unrender(el); });
  }
  // 插件刷新/自动更新后，已打开页面里的旧脚本和插件断开，chrome.* 调用会直接报错。点之前先查，断了就明说。
  const alive = () => { try { return !!chrome.runtime.id; } catch { return false; } };
  const staleToast = () => toast('反转X刚更新过，这个页面还连着旧版本。刷新一下页面再点。', 'err', 8000);
  function toggleKeepAuthor(a) {
    if (!alive()) return staleToast();
    chrome.storage.local.get({ keepAuthors: [] }, (v) => {
      const on = v.keepAuthors.includes(a);
      chrome.storage.local.set({ keepAuthors: on ? v.keepAuthors.filter((h) => h !== a) : [...v.keepAuthors, a] });
      toast(on ? `@${a} 的帖子恢复翻译` : `以后 @${a} 的帖子都看原文`, 'ok', 2500);
    });
  }

  // 个人主页：名字下面放一个小入口，切换「这个账号的帖子看原文」
  function profileEntry() {
    const u = document.querySelector('[data-testid="primaryColumn"] [data-testid="UserName"]');
    const old = document.querySelector('[data-xbt="author"]');
    if (!u || !S.readOn) { if (old) old.remove(); return; }
    const a = handleIn(u);
    if (!a) return;
    let c = u.nextElementSibling;
    if (!(c && c.dataset && c.dataset.xbt === 'author')) {
      if (old) old.remove();
      c = chip('', '', () => toggleKeepAuthor(c.dataset.h));
      c.dataset.xbt = 'author';
      c.classList.add('xbt-author');
      u.after(c);
    }
    const on = S.keepAuthors.has(a);
    if (c.dataset.h === a && c.dataset.on === String(on)) return;
    c.dataset.h = a;
    c.dataset.on = String(on);
    c.textContent = on ? '这个账号看原文中 · 恢复翻译' : '⇄ 这个账号的帖子都看原文';
    c.title = on ? `@${a} 的帖子现在不翻译，点一下恢复` : `以后 @${a} 的帖子都不翻译`;
  }
  function unrender(el) {
    el.__xbtJob = null;
    el.__xbtShowOrig = false; // 以后移出名单时直接回到译文
    el.classList.remove('xbt-hide', 'xbt-pending');
    const sib = el.nextElementSibling;
    if (sib && sib.dataset && sib.dataset.xbt === 'tr') sib.remove();
    if (el.__xbtOut) { el.__xbtOut.remove(); el.__xbtOut = null; }
  }

  // ---------------- 渲染 ----------------
  function cloneLink(a) {
    const c = a.cloneNode(true);
    c.dataset.xbt = 'link';
    c.addEventListener('click', (e) => {
      if (!a.isConnected) return; // 原链接已被 X 重渲染掉，走浏览器默认跳转
      e.preventDefault();
      e.stopPropagation();
      a.click(); // 让 X 自己的路由处理，保持站内跳转
    });
    return c;
  }

  function outFor(el) {
    let out = el.__xbtOut;
    if (out && out.isConnected) return out;
    const sib = el.nextElementSibling;
    if (sib && sib.dataset && sib.dataset.xbt === 'tr') out = sib; // X 换了元素，复用旧的译文节点
    else {
      out = document.createElement(el.tagName);
      out.dataset.xbt = 'tr';
      el.after(out);
    }
    out.__xbtFor = el;
    el.__xbtOut = out;
    return out;
  }

  function chip(label, title, onClick) {
    const b = document.createElement('span');
    b.dataset.xbt = 'chip';
    b.className = 'xbt-chip';
    b.textContent = label;
    b.title = title;
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); onClick(); }, true);
    return b;
  }

  function render(el) {
    const job = el.__xbtJob;
    if (!job || !el.isConnected) return;
    const out = outFor(el);
    out.className = el.className;
    out.classList.remove('xbt-hide', 'xbt-pending'); // 流式译文会多次 render，此时原文已带隐藏类，不能抄过来
    // X 把字色（和通知里的三行截断）写在原文节点的行内 style 上，只抄 class 会变成默认黑字，深色模式下看不见（PR #6 #7 报的就是这个）
    out.setAttribute('style', el.getAttribute('style') || '');
    out.setAttribute('dir', 'auto');
    out.setAttribute('lang', job.to === 'en' ? 'en' : 'zh-CN');
    out.classList.add('xbt-out');
    out.textContent = '';
    if (el.__xbtShowOrig) {
      el.classList.remove('xbt-hide');
      if (el.__xbtGrp) { out.classList.add('xbt-gone'); return; } // 长文段落：整篇只有一个开关，段落里不放按钮
      out.classList.add('xbt-only-chip');
      out.append(chip('⇄ 译文', '切回译文', () => { el.__xbtShowOrig = false; render(el); }));
      return;
    }
    out.classList.remove('xbt-only-chip', 'xbt-gone');
    const used = new Set();
    for (const part of job.tr.split(/(\[\[L\d+\]\])/)) {
      const m = part.match(/^\[\[L(\d+)\]\]$/);
      if (m) {
        const i = +m[1];
        const useLink = job.links[i] && (!job.ents || job.links.length === job.ents.length);
        if (useLink && !used.has(i)) { used.add(i); out.append(cloneLink(job.links[i])); }
        else if (job.ents && job.ents[i]) out.append(document.createTextNode(job.ents[i]));
      } else if (part) out.append(document.createTextNode(part));
    }
    if (!job.ents || job.links.length === job.ents.length) job.links.forEach((a, i) => { if (!used.has(i)) out.append(' ', cloneLink(a)); });
    if (!el.__xbtGrp) out.append(chip('⇄', '看原文', () => { el.__xbtShowOrig = true; render(el); }));
    el.classList.add('xbt-hide');
    if (el.__xbtGrp && !artBtn) articleButton();
  }

  // ---------------- 翻译队列（长连接流式） ----------------
  const cache = new Map(); // key → {text, abusive}
  const waiting = new Map(); // key → {to, text, els:Set, sent}
  const reqs = new Map(); // req → [[key, w], ...]
  let inflight = 0;
  let flushTimer = 0;
  let reqSeq = 0;
  let warnedEngine = false;
  const MAX_INFLIGHT = 10;
  const MAX_ITEMS = 1;
  const MAX_CHARS = 2500;
  // 长文一次送翻的上限，按「汉字记 1、其他字符记 1/3」折算：约 8000 个汉字，或约 24000 个英文字符（四千词上下）。
  // 一般长文都在一次请求以内；超出的按段落顺序切成几次并行送。
  const ARTICLE_COST = 8000;
  const costOf = (t) => { const h = (t.match(HAN) || []).length; return h + (t.length - h) / 3; };

  function cacheSet(k, v) {
    cache.set(k, v);
    if (cache.size > 4000) cache.delete(cache.keys().next().value);
  }

  let port = null;
  function getPort() {
    if (port) return port;
    port = chrome.runtime.connect({ name: 'xbt' });
    port.onMessage.addListener(onPortMsg);
    port.onDisconnect.addListener(() => {
      port = null;
      // 后台被回收：把没回来的重新排队
      for (const batch of reqs.values()) for (const [, w] of batch) w.sent = false;
      reqs.clear();
      inflight = 0;
      scheduleFlush();
    });
    return port;
  }

  const blockedKeys = new Set();
  function block(el, key) {
    const art = el.closest('article');
    if (!art) return;
    art.classList.add('xbt-blocked');
    if (!blockedKeys.has(key)) {
      blockedKeys.add(key);
      chrome.storage.local.get({ blockedCount: 0 }, (v) => chrome.storage.local.set({ blockedCount: v.blockedCount + 1 }));
    }
  }

  function apply(el, key, r) {
    el.classList.remove('xbt-pending');
    if (!el.__xbtJob || el.__xbtJob.key !== key) return;
    el.__xbtJob.tr = r.text;
    el.__xbtJob.ents = r.ents;
    render(el);
    if (r.abusive && !el.__xbtGrp) block(el, key); // 长文段落不按辱骂隐藏（会把整篇连同外层帖子一起藏掉）
  }

  function onPortMsg(m) {
    const batch = reqs.get(m.req);
    if (!batch) return;
    if (m.type === 'partial') {
      const pair = batch[m.id];
      if (!pair || pair.got) return;
      const [k, w] = pair;
      const text = m.text.replace(/\[\[?L?\d*\]?$/, ''); // 去掉写了一半的链接占位符
      w.els.forEach((el) => apply(el, k, { text, abusive: !!m.abusive, ents: w.ents }));
      return;
    }
    if (m.type === 'item') {
      const pair = batch[m.id];
      if (!pair || pair.got) return;
      pair.got = true;
      const [k, w] = pair;
      const r = { text: m.text, abusive: !!m.abusive, ents: w.ents };
      cacheSet(k, r);
      waiting.delete(k);
      w.els.forEach((el) => apply(el, k, r));
    } else if (m.type === 'done') {
      reqs.delete(m.req);
      inflight--;
      for (const pair of batch) if (!pair.got) { waiting.delete(pair[0]); pair[1].els.forEach((el) => el.classList.remove('xbt-pending')); }
      if (m.error && !warnedEngine) {
        warnedEngine = true;
        toast(`翻译模型暂时不可用，先用 Google 翻译顶上（${m.error}）`, 'err', 6000);
      }
      scheduleFlush();
    }
  }

  function scheduleFlush() {
    if (!flushTimer) flushTimer = setTimeout(flush, 30);
  }

  function flush() {
    flushTimer = 0;
    while (inflight < MAX_INFLIGHT) {
      const batch = [];
      let chars = 0;
      const order = [...waiting].filter(([, w]) => !w.sent);
      order.sort((a, b) => (b[1].prio ? 1 : 0) - (a[1].prio ? 1 : 0));
      for (const [k, w] of order) {
        const grp = batch.length ? batch[0][1].grp : 0;
        if (grp) {
          if (w.grp !== grp) continue; // 长文：同一篇的段落按顺序装进同一个请求
          if (chars + costOf(w.text) > ARTICLE_COST) break;
        } else if (batch.length && (batch.length >= MAX_ITEMS || chars + w.text.length > MAX_CHARS)) break;
        w.sent = true;
        batch.push([k, w]);
        chars += batch[0][1].grp ? costOf(w.text) : w.text.length;
      }
      if (!batch.length) return;
      const req = ++reqSeq;
      reqs.set(req, batch);
      inflight++;
      try {
        getPort().postMessage({ type: 'batch', req, article: !!batch[0][1].grp, items: batch.map(([k, w], i) => ({ id: i, key: k, to: w.to, text: w.text })) });
      } catch {
        port = null;
        reqs.delete(req);
        inflight--;
        batch.forEach(([, w]) => { w.sent = false; });
        return scheduleFlush();
      }
    }
  }

  // 缓存键用「骨架」：去掉链接占位符、@、#、网址和空白。页面上的文字和接口里的原文骨架一致，就能共用一份译文。
  const skeleton = (t) => t
    .replace(/\[\[L\d+\]\]/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[@#$][\w\u4e00-\u9fff]+/g, '')
    .replace(/[\s\u200b\ufe0f]+/g, '');
  const keyOf = (to, text) => to + '\u0001' + skeleton(text);

  // 接口预取：X 的数据一到就排队翻译（优先级低于眼前的帖子）。顺带记下每条的作者，给「不翻译」名单用。
  // 设置读出来之前不收（这时名单还是空的，名单里的人会被白翻一遍），bridge 会先攒着，等 xbt:ready 再补发。
  document.addEventListener('xbt:pre', (e) => {
    let list;
    try { list = JSON.parse(e.detail); } catch { return; }
    let keepHit = false;
    for (const it of list) {
      if (!it.text || it.text.length < 2) continue;
      const a = (it.author || '').toLowerCase();
      if (a) {
        const sk = skeleton(it.text);
        if (sk) { apiAuthor.delete(sk); apiAuthor.set(sk, a); if (apiAuthor.size > 20000) apiAuthor.delete(apiAuthor.keys().next().value); }
        if (S.keepAuthors.has(a)) { keepHit = true; continue; }
      }
      if (!S.readOn || it.authorOnly) continue;
      const to = gated(directionFor((it.lang || '').toLowerCase(), it.text));
      if (!to) continue;
      const key = keyOf(to, it.text);
      if (cache.has(key) || waiting.has(key)) continue;
      waiting.set(key, { to, text: it.text, els: new Set(), ents: it.ents, prio: false });
    }
    if (keepHit) recheckKeep();
    scheduleFlush();
  });

  function process(el) {
    if (!S.readOn || !el.isConnected) return;
    const { text, links } = extract(el);
    if (text.length < 2) return;
    if (el.__xbtSrc === text) return;
    el.__xbtSrc = text;
    if (keepOf(el, text)) return unrender(el);
    if (el.parentElement && el.parentElement.querySelector(':scope > button[data-testid="tweet-text-show-more-link"]')) return; // 长帖等自动展开后再翻
    const to = direction(el, text);
    if (!to) return;
    const key = keyOf(to, text);
    el.__xbtJob = { key, to, links, tr: null };
    const hit = cache.get(key);
    if (hit) { apply(el, key, hit); return; }
    let w = waiting.get(key);
    if (!w) { w = { to, text, els: new Set() }; waiting.set(key, w); }
    w.prio = true;
    if (el.__xbtGrp) w.grp = el.__xbtGrp.id;
    w.els.add(el);
    el.classList.add('xbt-pending');
    scheduleFlush();
  }

  // ---------------- 长文（X Articles）：整篇一起翻，一个开关切整篇 ----------------
  // 以前每段各自一个请求、各自一个 ⇄（一篇 87 段就是 87 个请求、87 个按钮）。现在标题和正文各段归成一组，
  // 等段落渲染稳定后按顺序整篇送翻（ARTICLE_COST 以内是一次请求），译文逐段流式填回；右下角一个按钮切整篇原文/译文。
  // 图片和嵌在文中的帖子（section 块）不算段落，嵌入帖照普通帖子各翻各的。注意 X 的普通链接 <a> 也带 role="link"，只能按 div[role=link] 认卡片。
  const ART_READ = '[data-testid="twitterArticleReadView"]';
  const ART_PART = '[data-testid="twitter-article-title"], [data-testid="twitterArticleRichTextView"] [data-block="true"]';
  const partsOf = (root) => [...root.querySelectorAll(ART_PART)].filter((b) => b.tagName !== 'SECTION' && !b.querySelector('article, div[role="link"], [data-testid="tweetText"]'));
  let grpSeq = 0;
  function articleGroups() {
    document.querySelectorAll(ART_READ).forEach((root) => {
      if (!S.readOn) return;
      const parts = partsOf(root);
      if (!parts.length) return;
      const sig = parts.length + ':' + parts.reduce((n, p) => n + p.textContent.length, 0);
      if (root.__xbtDone === sig) return;
      if (root.__xbtSig !== sig) { // 还在渲染：等它 400ms 不变再动手，免得半篇先送出去
        root.__xbtSig = sig;
        clearTimeout(root.__xbtTimer);
        root.__xbtTimer = setTimeout(articleGroups, 400);
        return;
      }
      root.__xbtDone = sig;
      const g = root.__xbtGrp || (root.__xbtGrp = { id: ++grpSeq, showOrig: false, root });
      for (const p of parts) {
        p.__xbtGrp = g;
        p.__xbtVisible = true;
        p.__xbtShowOrig = g.showOrig;
        process(p);
      }
      articleButton();
    });
  }
  let artBtn = null;
  function articleButton() {
    const root = document.querySelector(ART_READ);
    const g = root && root.__xbtGrp;
    const show = g && S.readOn && partsOf(root).some((p) => p.__xbtJob && p.__xbtJob.tr);
    if (!show) { if (artBtn) { artBtn.remove(); artBtn = null; } return; }
    if (!artBtn || !artBtn.isConnected) {
      artBtn = chip('', '', () => {
        const gg = artBtn.__g;
        gg.showOrig = !gg.showOrig;
        partsOf(gg.root).forEach((p) => { if (p.__xbtGrp === gg) { p.__xbtShowOrig = gg.showOrig; render(p); } });
        articleButton();
      });
      artBtn.dataset.xbt = 'article';
      artBtn.classList.add('xbt-article');
      document.body.append(artBtn);
    }
    artBtn.__g = g;
    const col = document.querySelector('[data-testid="primaryColumn"]');
    const r = col ? col.getBoundingClientRect() : null;
    artBtn.style.left = r && r.width ? `${Math.round(r.right - 16)}px` : '';
    const label = g.showOrig ? '⇄ 整篇看译文' : '⇄ 整篇看原文';
    if (artBtn.textContent !== label) artBtn.textContent = label;
    artBtn.title = g.showOrig ? '整篇切回译文' : '整篇切回原文';
  }

  // ---------------- 找要翻的东西 ----------------
  const SEL = '[data-testid="tweetText"]'; // 长文的标题和段落不走这里，归 articleGroups 整篇处理
  const ALL = SEL + ',' + ART_PART;

  const seen = new WeakSet();
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      const t = en.target;
      if (t.tagName === 'BUTTON') { io.unobserve(t); t.click(); continue; } // 长帖「Show more」自动展开
      t.__xbtVisible = true;
      process(t);
    }
  }, { rootMargin: '3000px 0px' });

  function register(el) {
    if (seen.has(el)) return;
    if (el.closest('[data-xbt]')) return;
    if (el.closest('[contenteditable="true"]')) return; // 自己的输入框不碰
    seen.add(el);
    io.observe(el);
  }

  function articleCardLeaves() {
    // 时间线/通知里的 Article 卡片：标题和摘要没有专门标识，从封面图往上找文字叶子
    document.querySelectorAll('[data-testid="article-cover-image"]').forEach((cover) => {
      let c = cover;
      for (let i = 0; i < 6 && c.parentElement; i++) {
        c = c.parentElement;
        if (c.tagName === 'ARTICLE') break;
        const leaves = [...c.querySelectorAll('div[dir="auto"]')].filter((d) =>
          !d.querySelector('div') && !d.dataset.testid && !d.closest('[data-xbt]') &&
          !d.closest('[data-testid="User-Name"]') && d.textContent.trim().length >= 4);
        if (leaves.length) { leaves.forEach(register); break; }
      }
    });
  }

  function scan() {
    document.querySelectorAll(SEL).forEach(register);
    articleGroups();
    articleButton();
    articleCardLeaves();
    keepChips();
    profileEntry();
    document.querySelectorAll('button[data-testid="tweet-text-show-more-link"]').forEach((b) => {
      if (S.readOn && !seen.has(b)) { seen.add(b); io.observe(b); }
    });
    // 清掉宿主已经消失的译文节点
    document.querySelectorAll('[data-xbt="tr"]').forEach((o) => { if (!o.__xbtFor || !o.__xbtFor.isConnected) o.remove(); });
  }

  const dirty = new Set();
  let scanTimer = 0;
  const mo = new MutationObserver((muts) => {
    for (const m of muts) {
      const t = m.target.nodeType === 1 ? m.target : m.target.parentElement;
      if (!t || t.closest('[data-xbt]')) continue;
      const host = t.closest(ALL);
      if (host && host.__xbtVisible) dirty.add(host); // 正文变了（比如长帖展开）→ 重翻
    }
    if (!scanTimer) scanTimer = setTimeout(() => {
      scanTimer = 0;
      scan();
      dirty.forEach(process);
      dirty.clear();
    }, 30);
  });

  // ---------------- 发送前把中文翻成英文 ----------------
  const SEND_SEL = '[data-testid="tweetButton"],[data-testid="tweetButtonInline"]';
  const EDITOR_SEL = '[data-testid^="tweetTextarea_"][contenteditable="true"]';
  let bypass = false;
  const busy = new WeakSet();

  const editorsIn = (c) => [...c.querySelectorAll(EDITOR_SEL)].filter((e) => /^tweetTextarea_\d+$/.test(e.dataset.testid));
  const editorText = (ed) => {
    const blocks = ed.querySelectorAll('[data-block="true"]');
    return blocks.length ? [...blocks].map((b) => b.textContent).join('\n') : ed.textContent;
  };
  const norm = (t) => t.replace(/\s+/g, ' ').trim();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function waitFor(fn, ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (fn()) return true; await sleep(80); }
    return fn();
  }

  // 从某个节点往上，找同时含输入框和发送按钮的那一层
  function composerOf(node) {
    for (let c = node; c && c !== document.documentElement; c = c.parentElement) {
      if (editorsIn(c).length && c.querySelector(SEND_SEL)) return c;
    }
    return null;
  }

  function replyTarget(comp) {
    const ed = editorsIn(comp)[0];
    const dialog = comp.closest('[role="dialog"]');
    const scope = dialog || document.querySelector('[data-testid="primaryColumn"]') || document;
    const arts = [...scope.querySelectorAll('article[data-testid="tweet"]')];
    let best = null;
    for (const a of arts) if (a.compareDocumentPosition(ed) & Node.DOCUMENT_POSITION_FOLLOWING) best = a;
    if (!best && dialog) best = arts[0];
    return best && best.querySelector('[data-testid="tweetText"]');
  }
  function replyContext(comp) {
    const tt = replyTarget(comp);
    return tt ? extract(tt).text.replace(/\[\[L\d+\]\]/g, '').slice(0, 3000) : '';
  }
  // 被回复的那条是中文吗（direction 返回 'en' 表示「这段是中文，要翻成英文」）
  function replyingToChinese(comp) {
    const tt = replyTarget(comp);
    if (!tt) return false;
    // 这里判断的是对方原文的语言，不受阅读方向开关影响，所以用未过滤的 directionFor
    return directionFor((tt.getAttribute('lang') || '').toLowerCase(), extract(tt).text) === 'en';
  }

  function setEditorText(ed, text) {
    return new Promise((resolve, reject) => {
      const rid = Math.random().toString(36).slice(2);
      ed.setAttribute('data-xbt-ed', rid);
      const timer = setTimeout(() => { document.removeEventListener('xbt:set-done', on); reject(new Error('编辑器没响应')); }, 2000);
      function on(e) {
        let d; try { d = JSON.parse(e.detail); } catch { return; }
        if (d.rid !== rid) return;
        clearTimeout(timer);
        document.removeEventListener('xbt:set-done', on);
        d.ok ? resolve() : reject(new Error(d.err || '写入失败'));
      }
      document.addEventListener('xbt:set-done', on);
      document.dispatchEvent(new CustomEvent('xbt:set', { detail: JSON.stringify({ rid, text }) }));
    });
  }

  const btnReady = (b) => b && b.isConnected && !b.disabled && b.getAttribute('aria-disabled') !== 'true';

  async function translateAndSend(comp, eds) {
    busy.add(comp);
    const t = toast('正在翻成英文…', 'busy', 0);
    try {
      const context = replyContext(comp);
      const results = [];
      for (const ed of eds) {
        const r = await chrome.runtime.sendMessage({ type: 'reply', text: editorText(ed).trim(), context });
        if (!r || !r.text) throw new Error((r && r.error) || '翻译失败');
        results.push({ ed, ...r });
      }
      for (const r of results) await setEditorText(r.ed, r.text);
      const ok = await waitFor(() => results.every((r) => norm(editorText(r.ed)) === norm(r.text)), 3000);
      if (!ok) throw new Error('英文没能写进输入框');
      const anchor = results[0].ed;
      let btn = null;
      const ready = await waitFor(() => { btn = (composerOf(anchor) || comp).querySelector(SEND_SEL); return btnReady(btn); }, 2500);
      if (!ready) throw new Error('发送按钮不可用（可能超出字数），英文已填好，请检查后手动发送');
      bypass = true;
      try { btn.click(); } finally { bypass = false; }
      const viaGoogle = results.some((r) => r.engine === 'google');
      const failed = (results.find((r) => r.failed) || {}).failed || '翻译模型';
      t.remove();
      toast((viaGoogle ? `已发出（${failed}不可用，这次用的 Google 翻译）：\n` : '已翻成英文发出：\n') + results.map((r) => r.text).join('\n—\n'), viaGoogle ? 'err' : 'ok', 7000);
    } catch (err) {
      t.remove();
      toast('没有发出：' + (err.message || err), 'err', 9000);
    } finally {
      busy.delete(comp);
    }
  }

  // 回复框的发送按钮写着 Reply/回复；发帖、引用、串推是 Post/Post all
  const isReplyBtn = (b) => /^(reply|回复|回覆)$/i.test(b.textContent.trim());

  // 发帖/引用框里 Post 左边的胶囊：写明点 Post 会发出什么，点一下在「译成英文发」和「中文原样发」之间切换。回复框不放，照常翻。
  function keepChips() {
    document.querySelectorAll(SEND_SEL).forEach((btn) => {
      const comp = composerOf(btn);
      const old = comp && comp.querySelector('[data-xbt="keep"]');
      const show = comp && S.replyOn && !isReplyBtn(btn) && editorsIn(comp).some((ed) => needsReplyTr(editorText(ed)));
      if (!show) { if (old) old.remove(); return; }
      let c = old;
      if (!c) {
        c = document.createElement('div');
        c.dataset.xbt = 'keep';
        c.className = 'xbt-keep';
        c.setAttribute('role', 'button');
        c.tabIndex = 0;
        c.innerHTML = '<span class="xbt-st">文</span><span class="xbt-lb"></span>';
        c.addEventListener('mousedown', (e) => e.preventDefault()); // 不抢输入框焦点
        const flip = (e) => { e.preventDefault(); e.stopPropagation(); if (!alive()) return staleToast(); chrome.storage.local.set({ keepOrig: !S.keepOrig }); };
        c.addEventListener('click', flip, true);
        c.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') flip(e); });
      }
      // 放在 Post 按钮外层的左边（同一行里还有 X 的字数圈和「+」）；X 重排后挪回来
      const wrap = btn.parentElement, row = wrap && wrap.parentElement;
      const rs = row && comp.contains(row) && wrap.children.length === 1 && getComputedStyle(row);
      const anchor = rs && rs.display.includes('flex') && rs.flexDirection === 'row' ? wrap : btn;
      if (c.nextElementSibling !== anchor) anchor.before(c);
      if (c.classList.contains('xbt-on') !== S.keepOrig || !c.title) {
        c.classList.toggle('xbt-on', S.keepOrig);
        c.querySelector('.xbt-lb').textContent = S.keepOrig ? '中文原样发' : '译成英文发';
        c.title = S.keepOrig ? '点 Post 会按你写的中文原样发 · 点这里改成先翻成英文' : '点 Post 会先翻成英文再发 · 点这里改成按中文原样发';
        c.setAttribute('aria-pressed', String(S.keepOrig));
      }
    });
  }


  function intercept(e, from) {
    if (bypass || !S.replyOn) return;
    const comp = composerOf(from);
    if (!comp) return;
    const sendBtn = comp.querySelector(SEND_SEL);
    const isReply = sendBtn && isReplyBtn(sendBtn);
    if (S.keepOrig && sendBtn && !isReply) return;
    if (isReply && S.replyLang === 'follow' && replyingToChinese(comp)) { toast('对方写的是中文，按中文原样回复', 'ok', 2500); return; } // 对方写中文，就用中文回
    const eds = editorsIn(comp).filter((ed) => needsReplyTr(editorText(ed)));
    if (!eds.length) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!alive()) return staleToast(); // 宁可拦下不发，也不让中文原样发出去
    if (!busy.has(comp)) translateAndSend(comp, eds);
  }

  window.addEventListener('click', (e) => {
    const btn = e.target && e.target.closest && e.target.closest(SEND_SEL);
    if (btn) intercept(e, btn);
  }, true);

  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey) || e.isComposing) return;
    const ed = e.target && e.target.closest && e.target.closest(EDITOR_SEL);
    if (ed) intercept(e, ed);
  }, true);

  // ---------------- 提示条 ----------------
  let toastBox = null;
  function toast(text, kind, ms) {
    if (!toastBox || !toastBox.isConnected) {
      toastBox = document.createElement('div');
      toastBox.className = 'xbt-toasts';
      toastBox.dataset.xbt = 'toasts';
      document.body.append(toastBox);
    }
    const n = document.createElement('div');
    n.className = 'xbt-toast xbt-' + kind;
    n.textContent = text;
    n.addEventListener('click', () => n.remove());
    toastBox.append(n);
    if (ms) setTimeout(() => n.remove(), ms);
    return n;
  }

  // ---------------- 开关 ----------------
  function applyReadMode() {
    document.documentElement.classList.toggle('xbt-off', !S.readOn);
    document.documentElement.classList.toggle('xbt-noblock', !S.blockOn);
    // 某方向刚被关掉：已经译成该方向的帖子恢复原文
    document.querySelectorAll(ALL).forEach((el) => {
      if (el.__xbtJob && ((el.__xbtJob.to === 'en' && !S.readZhEn) || (el.__xbtJob.to === 'zh' && !S.readEnZh))) unrender(el);
    });
    if (S.readOn) document.querySelectorAll(ALL).forEach((el) => { if (el.__xbtVisible) { el.__xbtSrc = null; process(el); } });
    articleButton();
  }

  chrome.storage.local.get({ readOn: true, readZhEn: true, readEnZh: true, replyOn: true, blockOn: true, keepOrig: false, replyLang: 'follow', keepAuthors: [] }, (v) => {
    Object.assign(S, v, { keepAuthors: new Set(v.keepAuthors.map((a) => a.toLowerCase())) });
    document.dispatchEvent(new CustomEvent('xbt:ready')); // 名单读到了，再让 bridge 把攒着的接口数据交过来
    applyReadMode();
    scan();
    mo.observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  chrome.storage.onChanged.addListener((ch) => {
    for (const k of ['readOn', 'readZhEn', 'readEnZh', 'replyOn', 'blockOn', 'keepOrig', 'replyLang']) if (ch[k]) S[k] = ch[k].newValue;
    if (ch.keepAuthors) S.keepAuthors = new Set((ch.keepAuthors.newValue || []).map((a) => a.toLowerCase()));
    if (ch.readOn || ch.readZhEn || ch.readEnZh || ch.blockOn || ch.keepAuthors) applyReadMode();
    if (ch.keepOrig || ch.replyOn) keepChips();
    if (ch.keepAuthors || ch.readOn) profileEntry();
  });

  // Alt+T：一键切换阅读翻译
  window.addEventListener('keydown', (e) => {
    if (e.altKey && !e.metaKey && !e.ctrlKey && e.code === 'KeyT') {
      e.preventDefault();
      if (!alive()) return staleToast();
      chrome.storage.local.set({ readOn: !S.readOn });
      toast(S.readOn ? '阅读翻译：关' : '阅读翻译：开', 'ok', 1500);
    }
  }, true);
})();
