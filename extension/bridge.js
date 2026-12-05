// 跑在页面主世界：只做一件事——用 X 编辑器（Draft.js）自己的状态接口替换输入框文字。
// 模拟粘贴/删除会让 Draft.js 的内部状态和画面错位（2026-11-27 实测），所以走 editorState。
(() => {
  const done = (rid, ok, err) =>
    document.dispatchEvent(new CustomEvent('xbt:set-done', { detail: JSON.stringify({ rid, ok, err }) }));

  document.addEventListener('xbt:set', (e) => {
    let d;
    try { d = JSON.parse(e.detail); } catch { return; }
    try {
      const ed = document.querySelector(`[data-xbt-ed="${d.rid}"]`);
      if (!ed) return done(d.rid, false, 'editor gone');
      const fk = Object.keys(ed).find((k) => k.startsWith('__reactFiber'));
      let f = fk && ed[fk];
      let p = null;
      for (let i = 0; f && i < 40; i++, f = f.return) {
        const mp = f.memoizedProps;
        if (mp && mp.editorState && typeof mp.onChange === 'function') { p = mp; break; }
      }
      if (!p) return done(d.rid, false, 'no editor state');
      const es = p.editorState;
      const ES = es.constructor;
      const CS = es.getCurrentContent().constructor;
      let next = ES.push(es, CS.createFromText(d.text), 'insert-characters');
      next = ES.moveFocusToEnd(next);
      p.onChange(next);
      done(d.rid, true);
    } catch (err) {
      done(d.rid, false, String(err));
    }
  });

  // ---------- 接口预取：X 的帖子数据一到就交给插件翻译，不等页面渲染 ----------
  const unesc = (t) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  // short：长帖也按截短版（legacy.full_text）切一份。通知卡片里显示的就是截短版，只拿全文对不上号，「不翻译」名单会认不出作者。
  function tokenize(tw, short) {
    const lg = tw.legacy;
    if (!lg) return null;
    const nt = !short && tw.note_tweet && tw.note_tweet.note_tweet_results && tw.note_tweet.note_tweet_results.result;
    let full, es, range;
    if (nt && nt.text) { full = nt.text; es = nt.entity_set || {}; range = null; }
    else { full = lg.full_text || ''; es = lg.entities || {}; range = lg.display_text_range; }
    const cps = Array.from(full);
    if (!range) range = [0, cps.length];
    const ents = [
      ...(es.user_mentions || []).map((e) => [e, '@' + e.screen_name]),
      ...(es.urls || []).map((e) => [e, e.display_url || e.expanded_url || e.url]),
      ...(es.hashtags || []).map((e) => [e, '#' + e.text]),
      ...(es.symbols || []).map((e) => [e, '$' + e.text]),
    ].filter(([e]) => e.indices && e.indices[0] >= range[0] && e.indices[1] <= range[1])
      .sort((a, b) => a[0].indices[0] - b[0].indices[0]);
    let out = '';
    let pos = range[0];
    ents.forEach(([e], i) => { out += unesc(cps.slice(pos, e.indices[0]).join('')) + `[[L${i}]]`; pos = e.indices[1]; });
    out += unesc(cps.slice(pos, range[1]).join(''));
    out = out.trim();
    const u = tw.core && tw.core.user_results && tw.core.user_results.result;
    const author = (u && ((u.core && u.core.screen_name) || (u.legacy && u.legacy.screen_name))) || '';
    return out ? { lang: lg.lang || '', text: out, ents: ents.map(([, d]) => d), author } : null;
  }
  function collect(o, acc, depth) {
    if (!o || typeof o !== 'object' || depth > 80) return;
    if (o.__typename === 'Tweet' && o.legacy && o.rest_id) {
      const t = tokenize(o);
      if (t) acc.push(t);
      if (t && o.note_tweet) { const s = tokenize(o, true); if (s && s.text !== t.text) acc.push({ ...s, authorOnly: true }); } // 只用来认作者，不送翻
    }
    for (const k in o) collect(o[k], acc, depth + 1);
  }
  // 插件的内容脚本比这里晚启动：先缓存，等它说 ready 再补发
  let ready = false;
  const early = [];
  document.addEventListener('xbt:ready', () => {
    ready = true;
    early.splice(0).forEach((d) => document.dispatchEvent(new CustomEvent('xbt:pre', { detail: d })));
  });
  function emit(json) {
    const acc = [];
    try { collect(json, acc, 0); } catch {}
    if (!acc.length) return;
    const d = JSON.stringify(acc);
    if (ready) document.dispatchEvent(new CustomEvent('xbt:pre', { detail: d }));
    else early.push(d);
  }
  const isGql = (u) => typeof u === 'string' && u.includes('/graphql/');
  const ofetch = window.fetch;
  window.fetch = async function (...args) {
    const res = await ofetch.apply(this, args);
    try {
      const u = String((args[0] && args[0].url) || args[0]);
      if (isGql(u)) res.clone().json().then(emit, () => {});
    } catch {}
    return res;
  };
  const oopen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (m, u, ...rest) { this.__xbtU = String(u); return oopen.call(this, m, u, ...rest); };
  const osend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...a) {
    if (isGql(this.__xbtU)) {
      this.addEventListener('load', () => {
        try { emit(this.responseType === 'json' ? this.response : JSON.parse(this.responseText)); } catch {}
      });
    }
    return osend.apply(this, a);
  };
})();
