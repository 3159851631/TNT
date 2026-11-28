/**
 * 多语言切换：中文 / English / 日本語 / 한국어
 * - 默认中文，右下角浮层切换，选择记在 localStorage
 * - 通过 /i18n.json（中文 → 三语映射）按文本节点精确替换，切回中文即还原
 */
(() => {
  if (window.__tntLang) return;
  window.__tntLang = true;

  const LANGS = [
    { code: 'zh', label: '中文' },
    { code: 'en', label: 'EN' },
    { code: 'ja', label: '日本語' },
    { code: 'ko', label: '한국어' },
  ];

  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'CODE', 'PRE']);
  const SKIP_ATTR = 'data-i18n-skip';

  let dict = null;
  let loading = null;
  let current = 'zh';
  const original = new WeakMap();   // textNode -> 原文
  const originalAttr = new WeakMap(); // element -> {attr: 原文}
  let firstCharIndex = null;        // 首字 -> [词条]，用于句子级替换

  const store = {
    get() {
      try { return localStorage.getItem('tnt-lang') || 'zh'; } catch (e) { return 'zh'; }
    },
    set(v) {
      try { localStorage.setItem('tnt-lang', v); } catch (e) { /* ignore */ }
    },
  };

  // 按页面类型决定要加载哪些词表（避免每页都背整站词典）
  function withVersion(url) {
    const meta = document.querySelector('meta[name="i18n-v"]');
    const v = meta ? meta.getAttribute('content') : '';
    if (!v) return url;
    return url + (url.includes('?') ? '&' : '?') + 'v=' + encodeURIComponent(v);
  }

  function chunkUrls() {
    const path = location.pathname;
    const urls = ['/i18n.json'];
    const map = [
      [/^\/wiki\/characters\//, '/i18n/characters.json'],
      [/^\/wiki\/monsters\//, '/i18n/monsters.json'],
      [/^\/wiki\/items\//, '/i18n/items.json'],
      [/^\/wiki\/weapons\//, '/i18n/weapons.json'],
      [/^\/wiki\/regions\//, '/i18n/regions.json'],
      [/^\/wiki\/recipes\//, '/i18n/recipes.json'],
      [/^\/wiki\/story\//, '/i18n/story.json'],
    ];
    for (const [re, u] of map) {
      if (re.test(path)) { urls.push(u); break; }
    }
    return urls;
  }

  function loadDict() {
    if (dict) return Promise.resolve(dict);
    if (loading) return loading;
    loading = Promise.all(
      chunkUrls().map((u) =>
        fetch(withVersion(u), { cache: 'no-cache' })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null)
      )
    ).then((parts) => {
      dict = {};
      for (const part of parts) {
        if (part && typeof part === 'object') Object.assign(dict, part);
      }
      buildIndex();
      return dict;
    });
    return loading;
  }

  function skipped(node) {
    let el = node.nodeType === 1 ? node : node.parentElement;
    while (el && el !== document.body) {
      if (el.hasAttribute && el.hasAttribute(SKIP_ATTR)) return true;
      if (SKIP_TAGS.has(el.tagName)) return true;
      if (el.classList && (el.classList.contains('tnt-cur') || el.classList.contains('lang-switch'))) return true;
      el = el.parentElement;
    }
    return false;
  }


  function buildIndex() {
    firstCharIndex = new Map();
    for (const k of Object.keys(dict)) {
      if (k.length < 4) continue;           // 太短的容易误伤，跳过
      const c = k[0];
      if (!firstCharIndex.has(c)) firstCharIndex.set(c, []);
      firstCharIndex.get(c).push(k);
    }
    for (const arr of firstCharIndex.values()) arr.sort((a, b) => b.length - a.length);
  }

  // 长段落：把能识别的句子逐句替换掉
  function sentenceReplace(base, lang) {
    if (!firstCharIndex || base.length < 12) return null;
    const chars = new Set(base);
    const cands = [];
    for (const c of chars) {
      const arr = firstCharIndex.get(c);
      if (arr) cands.push(...arr);
    }
    if (!cands.length) return null;
    cands.sort((a, b) => b.length - a.length);

    let out = base;
    let hits = 0;
    for (const k of cands) {
      if (!out.includes(k)) continue;
      const v = dict[k] && dict[k][lang];
      if (!v) continue;
      out = out.split(k).join(v);
      hits++;
      if (hits > 60) break;                 // 单节点替换上限，防病态文本
    }
    return hits ? out : null;
  }

  function translateText(lang) {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);

    for (const node of nodes) {
      const raw = node.nodeValue;
      if (!raw) continue;

      // 始终用「原文」查表，否则 en→ja 时会拿英文去查，永远查不到
      if (!original.has(node)) original.set(node, raw);
      const base = original.get(node);
      const key = base.trim();
      if (!key || key.length > 400) continue;

      if (lang === 'zh') {
        if (node.nodeValue !== base) node.nodeValue = base;
        continue;
      }

      // 多级重试：原文 → 去结尾引号 → 去结尾标点 → 去引号+标点
      const QUOTES = /["'”’」』）)]+$/;
      const PUNCT = /[。！？；：，、.!?;:,]+$/;
      const tries = [];
      const noQ = key.replace(QUOTES, '');
      const noP = key.replace(PUNCT, '');
      const noQP = noQ.replace(PUNCT, '');
      for (const cand of [key, noQ, noP, noQP]) {
        if (cand && !tries.includes(cand)) tries.push(cand);
      }

      let hit = null;
      let consumed = '';
      for (const cand of tries) {
        const h = dict && dict[cand];
        if (h && h[lang]) {
          hit = h;
          consumed = key.slice(cand.length);   // 被去掉的尾巴，翻译后要补回去
          break;
        }
      }

      if (hit && hit[lang]) {
        const lead = base.match(/^\s*/)[0];
        const tail = base.match(/\s*$/)[0];
        node.nodeValue = lead + hit[lang] + consumed + tail;
        continue;
      }

      // 混排文案（如 "GAME WIKI / 游戏图鉴"）：仅限带分隔符的短标签，
      // 不能对普通句子做片段替换（会把「各区域的BOSS」替换成「各Region的BOSS」）
      const isLabel =
        key.length <= 60 &&
        / \/ | · | \| /.test(base) &&
        /[A-Za-z]/.test(base);
      if (!isLabel) {
        // 长段落：句子级替换（剧情正文、作品描述等）
        const sent = sentenceReplace(base, lang);
        node.nodeValue = sent != null ? sent : base;
        continue;
      }
      let mixed = base;
      let changed = false;
      const pieces = Object.keys(dict)
        .filter((k) => k.length >= 2 && k.length <= 24 && mixed.includes(k))
        .sort((a, b) => b.length - a.length)
        .slice(0, 12);
      for (const k of pieces) {
        const v = dict[k][lang];
        if (!v) continue;
        mixed = mixed.split(k).join(v);
        changed = true;
      }
      node.nodeValue = changed ? mixed : base;
    }
  }

  function translateAttrs(lang) {
    document.querySelectorAll('[placeholder],[alt],[aria-label],[title]').forEach((el) => {
      if (skipped(el)) return;
      let saved = originalAttr.get(el);
      if (!saved) { saved = {}; originalAttr.set(el, saved); }
      ['placeholder', 'alt', 'aria-label', 'title'].forEach((attr) => {
        const v = el.getAttribute(attr);
        if (v == null) return;
        if (!(attr in saved)) saved[attr] = v;
        if (lang === 'zh') { el.setAttribute(attr, saved[attr]); return; }
        const hit = dict && dict[saved[attr].trim()];
        if (hit && hit[lang]) el.setAttribute(attr, hit[lang]);
      });
    });
  }

  function updateSwitch(lang) {
    document.querySelectorAll('[data-lang-btn]').forEach((b) => {
      b.classList.toggle('is-active', b.getAttribute('data-lang-btn') === lang);
    });
  }

  function apply(lang) {
    current = lang;
    document.documentElement.setAttribute('lang', lang === 'zh' ? 'zh-CN' : lang);
    translateText(lang);
    translateAttrs(lang);
    updateSwitch(lang);
    document.documentElement.classList.remove('i18n-pending');
    document.dispatchEvent(new CustomEvent('tnt:lang', { detail: { lang } }));
  }

  // 点击用 document 级委托：ClientRouter 换页后按钮被重建也不会丢监听
  function onDocClick(e) {
    const btn = e.target && e.target.closest ? e.target.closest('[data-lang-btn]') : null;
    if (!btn) return;
    e.preventDefault();
    const lang = btn.getAttribute('data-lang-btn');
    store.set(lang);
    loadDict()
      .then(() => apply(lang))
      .catch((err) => console.error('[i18n] 切换失败', err));
  }

  function buildSwitch() {
    if (document.querySelector('[data-lang-switch]')) return;
    const box = document.createElement('div');
    box.className = 'lang-switch';
    box.setAttribute('data-lang-switch', '');
    box.setAttribute('data-i18n-skip', '');
    box.innerHTML = LANGS.map(
      (l) => `<button type="button" data-lang-btn="${l.code}" title="${l.label}">${l.label}</button>`
    ).join('');
    document.body.appendChild(box);

    // 监听已改为 document 级委托（见 onDocClick）
  }

  let delegated = false;

  function init() {
    buildSwitch();
    if (!delegated) {
      document.addEventListener('click', onDocClick, true);
      delegated = true;
    }
    const lang = store.get();
    updateSwitch(lang);
    if (lang !== 'zh') {
      loadDict().then(() => apply(lang));
    } else {
      document.documentElement.setAttribute('lang', 'zh-CN');
    }
  }

  // 全局接口，方便局部重绘后重新翻译
  window.tntI18n = {
    apply: (lang) => loadDict().then(() => apply(lang || current)),
    current: () => current,
    reload: () => { dict = null; loading = null; return loadDict().then(() => apply(current)); },
  };

  document.addEventListener('astro:page-load', () => {
    buildSwitch();
    if (!delegated) { document.addEventListener('click', onDocClick, true); delegated = true; }
    if (current !== 'zh') loadDict().then(() => apply(current));
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
