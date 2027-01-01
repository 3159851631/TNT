/* 「建议与反馈」帖子式看板：Twikoo 数据接口 + 帖子卡片渲染
   同一份脚本同时服务 /wiki/feedback/ 页面和右下角侧边栏 */
(function () {
  var ENV = 'https://twikoo-netlify-a6zl.netlify.app/.netlify/functions/twikoo';
  var TAGS = ['建议', 'Bug', '资料错误', '其他'];
  // 开发自测时误发、且当时没有保存 accessToken 而无法自助删除的 3 条测试帖。
  // 这里只从看板显示中隐藏，数据库里的评论没有删除；等管理员登录后再真正删除。
  var HIDDEN_TEST_IDS = {
    '776afc02e6be4fc79b3db263363c21ee': 1,
    'b28ed600caae46c68124e6190014bd32': 1,
    '1f7f3e059a884c50bad4b0ec08bbf638': 1,
  };
  var token = '';
  // 和 Twikoo 官方前端用同一个 storage key，刷新后仍记得「我是谁」
  try { token = localStorage.getItem('twikoo-access-token') || ''; } catch (e) {}
  // 作者模式 / 「已解决」状态（数据来自 /api/feedback-status，存在 R2）
  var statusMap = {};
  var statusLoading = null;
  var authorKey = '';
  try { authorKey = localStorage.getItem('fb-author-key') || ''; } catch (e) {}
  var authorMode = false;
  var authorVerifying = false;

  function esc(s) {
    return String(s || '').replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function api(event, payload) {
    var body = Object.assign({ event: event }, payload || {});
    if (token && body.accessToken === undefined) body.accessToken = token;
    var attempt = function (left) {
      return fetch(ENV, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then(function (r) { return r.json(); }).then(function (data) {
        if (data && data.accessToken) {
          token = data.accessToken;
          try { localStorage.setItem('twikoo-access-token', token); } catch (e) {}
        }
        if (!data || data.code !== 0) throw new Error((data && data.message) || '请求失败');
        return data;
      }).catch(function (err) {
        // 读操作网络抖动（TypeError）时重试，最多 3 次；写操作（COMMENT_SUBMIT / DELETE）
        // 不自动重试——服务器可能已经处理成功、只是响应丢了，重试会造成重复评论
        if (err && err.name === 'TypeError' && left > 0 && event === 'COMMENT_GET') {
          return new Promise(function (res) { setTimeout(res, 900); }).then(function () { return attempt(left - 1); });
        }
        throw err;
      });
    };
    return attempt(2);
  }

  function when(ts) {
    var diff = Date.now() - ts;
    if (diff < 60000) return '刚刚';
    if (diff < 3600000) return Math.floor(diff / 60000) + ' 分钟前';
    if (diff < 86400000) return Math.floor(diff / 3600000) + ' 小时前';
    if (diff < 2592000000) return Math.floor(diff / 86400000) + ' 天前';
    var d = new Date(ts);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function letterAvatar(nick) {
    var n = (nick || '?').trim() || '?';
    var ch = n[0].toUpperCase();
    var h = 0;
    for (var i = 0; i < n.length; i++) h = (h * 31 + n.charCodeAt(i)) % 360;
    return '<span class="fb-avatar" style="background:hsl(' + h + ',35%,30%)">' + esc(ch) + '</span>';
  }

  // 和 Twikoo 官方界面一致：avatar 字段有值直接用；否则用邮箱哈希去 WeAvatar 取头像
  // （注册过头像邮箱的玩家会显示自己的头像，没注册的由 WeAvatar 按昵称生成）
  function avatar(c) {
    var n = (c && c.nick || '?').trim() || '?';
    var url = (c && c.avatar) || '';
    if (!url && c && c.mailMd5) {
      url = 'https://weavatar.com/avatar/' + encodeURIComponent(c.mailMd5) + '?d=initials&name=' + encodeURIComponent(n);
    }
    if (!url) return letterAvatar(n);
    return '<img class="fb-avatar fb-avatar--img" src="' + esc(url) + '" alt="" loading="lazy" referrerpolicy="no-referrer" data-fb-avatar data-fb-nick="' + esc(n) + '" />';
  }

  function normalizeResolved(payload) {
    var out = {};
    var resolved = payload && payload.resolved;
    if (resolved && typeof resolved === 'object') {
      Object.keys(resolved).forEach(function (id) {
        if (resolved[id]) out[id] = true;
      });
    }
    return out;
  }

  function applyAuthorStatus(payload) {
    if (payload && payload.resolved) statusMap = normalizeResolved(payload);
  }

  function loadResolvedStatus() {
    if (statusLoading) return statusLoading;
    statusLoading = fetch('/api/feedback-status', { cache: 'no-store' })
      .then(function (r) {
        if (!r.ok) throw new Error('status http ' + r.status);
        return r.json();
      })
      .then(function (data) { applyAuthorStatus(data); return statusMap; })
      .catch(function () { return statusMap; });
    return statusLoading;
  }

  function authorHeaders(key) {
    return { 'Content-Type': 'application/json', 'x-fb-author-key': key };
  }

  function checkAuthor(candidate) {
    return fetch('/api/feedback-status', {
      method: 'POST',
      headers: authorHeaders(candidate),
      body: JSON.stringify({ action: 'verify' }),
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        return { ok: r.ok && !!(data && data.ok), status: r.status, data: data };
      });
    });
  }

  function refreshBoards() {
    var roots = document.querySelectorAll('[data-fb]');
    for (var i = 0; i < roots.length; i++) {
      if (typeof roots[i].__fbRender === 'function') roots[i].__fbRender();
    }
  }

  function updateAuthorUI() {
    var btn = document.querySelector('[data-fb-author-open]');
    if (!btn) return;
    btn.textContent = authorMode ? '✓ 作者模式' : '✎ 作者登录';
    btn.classList.toggle('is-on', authorMode);
    btn.title = authorMode ? '已进入作者模式，点击退出' : '作者登录：登录后可标记已解决';
  }

  function initBoard(root) {
    if (!root || root.dataset.bound) return;
    root.dataset.bound = '1';

    var listEl = root.querySelector('[data-fb-list]');
    var form = root.querySelector('[data-fb-form]');
    var msgEl = root.querySelector('[data-fb-msg]');
    var searchEl = root.querySelector('[data-fb-search]');
    var chipsEl = root.querySelector('[data-fb-chips]');

    // 头像图片加载失败（服务不可用/超时）时，自动回退成昵称首字母头像
    listEl.addEventListener('error', function (e) {
      var img = e.target;
      if (!img || img.tagName !== 'IMG' || !img.hasAttribute('data-fb-avatar')) return;
      if (!img.parentNode) return;
      var holder = document.createElement('span');
      holder.innerHTML = letterAvatar(img.getAttribute('data-fb-nick'));
      if (holder.firstChild) img.parentNode.replaceChild(holder.firstChild, img);
    }, true);

    var posts = [];
    var filter = '';
    var keyword = '';

    // 记住上次填过的昵称/邮箱（localStorage，按浏览器保存）
    function savedNick() { try { return localStorage.getItem('fb-nick') || ''; } catch (e) { return ''; } }
    function savedMail() { try { return localStorage.getItem('fb-mail') || ''; } catch (e) { return ''; } }

    function prefillIdentity() {
      var n = savedNick();
      var m = savedMail();
      var ni = form.querySelector('[data-fb-nick]');
      var mi = form.querySelector('[data-fb-mail]');
      if (ni && !ni.value && n) ni.value = n;
      if (mi && !mi.value && m) mi.value = m;
      var rem = form.querySelector('[data-fb-remember]');
      if (rem) rem.hidden = !(n || m);
    }

    function parsePost(c) {
      var holder = document.createElement('div');
      holder.innerHTML = c.comment || '';
      var first = holder.firstElementChild;
      var titleText = (first ? first.textContent : holder.textContent || '').trim();
      var tag = '其他';
      var m = titleText.match(/^【(.+?)】\s*(.*)$/);
      if (m) {
        tag = TAGS.indexOf(m[1]) >= 0 ? m[1] : '其他';
        titleText = m[2].trim() || titleText;
      }
      if (first) holder.removeChild(first);
      var bodyHtml = holder.innerHTML.trim();
      var bodyText = (holder.textContent || '').trim();
      return { id: c.id, nick: c.nick, avatar: c.avatar || '', mailMd5: c.mailMd5 || '', created: c.created, tag: tag, title: titleText, bodyHtml: bodyHtml, bodyText: bodyText, isOwner: !!c.isOwner };
    }

    function render() {
      var html = '';
      var shown = 0;
      for (var i = 0; i < posts.length; i++) {
        var p = posts[i];
        if (filter && p.tag !== filter) continue;
        if (keyword) {
          var hay = (p.title + ' ' + p.bodyText + ' ' + p.nick).toLowerCase();
          if (hay.indexOf(keyword) < 0) continue;
        }
        shown++;
        var resolved = !!statusMap[p.id];
        html += '<article class="fb-post' + (resolved ? ' is-resolved' : '') + '" data-post="' + esc(p.id) + '">';
        html += '<header class="fb-post__head">';
        html += '<span class="fb-tag fb-tag--' + (p.tag === 'Bug' ? 'bug' : p.tag === '资料错误' ? 'data' : p.tag === '建议' ? 'idea' : 'other') + '">' + esc(p.tag) + '</span>';
        html += '<h3 class="fb-post__title">' + esc(p.title) + '</h3>';
        if (resolved) html += '<span class="fb-resolved-badge">✓ 已解决</span>';
        html += '</header>';
        html += '<div class="fb-post__meta">' + avatar(p) + '<b>' + esc(p.nick) + '</b><span>·</span><time>' + when(p.created) + '</time></div>';
        if (p.bodyHtml) html += '<div class="fb-post__body wiki-prose">' + p.bodyHtml + '</div>';
        html += '<div class="fb-post__foot">';
        html += '<button class="fb-link" type="button" data-fb-toggle>' + (p.replies.length ? '收起回复' : '回复') + ' <span class="fb-count">' + p.replies.length + '</span></button>';
        if (authorMode) {
          html += '<button class="fb-link fb-solve' + (resolved ? ' is-on' : '') + '" type="button" data-fb-solve data-id="' + esc(p.id) + '" data-resolved="' + (resolved ? '1' : '0') + '" title="' + (resolved ? '点击撤销已解决标记' : '标记这条建议为已解决') + '">' + (resolved ? '✓ 已解决（取消）' : '✓ 标记已解决') + '</button>';
        }
        if (p.isOwner) html += '<button class="fb-link fb-del" type="button" data-fb-del data-id="' + esc(p.id) + '">删除</button>';
        html += '</div>';
        html += '<div class="fb-replies" data-fb-replies' + (p.replies.length ? '' : ' hidden') + '>';
        if (p.replies.length) {
          html += '<ul class="fb-reply-list">';
          for (var k = 0; k < p.replies.length; k++) {
            var r = p.replies[k];
            var rdel = r.isOwner ? '<button class="fb-link fb-del" type="button" data-fb-del data-id="' + esc(r.id) + '">删除</button>' : '';
            html += '<li class="fb-reply">' + avatar(r) + '<div><div class="fb-reply__meta"><b>' + esc(r.nick) + '</b><time>' + when(r.created) + '</time>' + rdel + '</div><div class="fb-reply__body">' + (r.comment || '') + '</div></div></li>';
          }
          html += '</ul>';
        }
        html += '<form class="fb-reply-form" data-fb-reply-form hidden>';
        html += '<div class="fb__form-row">';
        html += '<input class="fb__input" data-fb-rnick placeholder="昵称（必填）" maxlength="32" required value="' + esc(localStorage.getItem('fb-nick') || '') + '" />';
        html += '<input class="fb__input" data-fb-rmail type="email" placeholder="邮箱（必填）" maxlength="80" required value="' + esc(localStorage.getItem('fb-mail') || '') + '" />';
        html += '</div>';
        html += '<textarea class="fb__textarea" data-fb-rcontent placeholder="写回复…" maxlength="500" required></textarea>';
        html += '<div class="fb__form-actions"><p class="fb__msg" data-fb-rmsg></p><button class="wiki-btn wiki-btn--primary" type="submit">回复</button></div>';
        html += '</form>';
        html += '</div>';
        html += '</article>';
      }
      if (!shown) {
        html = '<p class="fb__empty">' + (posts.length ? '没有找到符合条件的建议。' : '还没有任何建议，来发第一条吧。') + '</p>';
      }
      listEl.innerHTML = html;
    }

    function load() {
      // Twikoo 2.0 的 COMMENT_GET 每次只返回一页（默认 8 条），more=true 时要用
      // before = 已加载评论里最小的 created 时间戳 继续翻页，直到 more=false。
      var collected = [];
      var seen = {};
      var pages = 0;

      function fetchPage(before) {
        pages++;
        if (pages > 80) return Promise.resolve(collected);
        var payload = { url: '/wiki/feedback' };
        if (before) payload.before = before;
        return api('COMMENT_GET', payload).then(function (data) {
          (data.data || []).forEach(function (c) {
            if (c && c.id && !seen[c.id]) { seen[c.id] = 1; collected.push(c); }
          });
          if (data.more) {
            var min = Infinity;
            for (var i = 0; i < collected.length; i++) {
              var c = collected[i];
              if (!c.top && typeof c.created === 'number' && c.created < min) min = c.created;
            }
            if (min !== Infinity) return fetchPage(min);
          }
          return collected;
        });
      }

      return fetchPage().then(function (list) {
        var flat = {};
        list.forEach(function walk(c) {
          if (!c || !c.id) return;
          flat[c.id] = c;
          (c.replies || []).forEach(walk);
        });
        var all = Object.keys(flat).map(function (k) { return flat[k]; });
        var roots = all.filter(function (c) { return !c.pid && !HIDDEN_TEST_IDS[c.id]; }).sort(function (a, b) { return b.created - a.created; });
        var childMap = {};
        all.forEach(function (c) {
          if (!c.pid) return;
          if (!childMap[c.pid]) childMap[c.pid] = [];
          childMap[c.pid].push(c);
        });
        posts = roots.map(function (c) {
          var p = parsePost(c);
          p.replies = (childMap[c.id] || []).sort(function (a, b) { return a.created - b.created; });
          return p;
        });
        return loadResolvedStatus().then(function () { render(); });
      }).catch(function (err) {
        listEl.innerHTML = '<p class="fb__empty">加载失败：' + esc(err.message) + '（刷新页面重试）</p>';
      });
    }

    root.__fbLoad = load;
    root.__fbRender = render;

    root.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var filterBtn = t.closest('[data-fb-filter]');
      if (filterBtn) {
        filter = filterBtn.getAttribute('data-fb-filter') || '';
        Array.prototype.forEach.call(chipsEl.querySelectorAll('[data-fb-filter]'), function (b) {
          b.classList.toggle('is-active', b === filterBtn);
        });
        render();
        return;
      }
      if (t.closest('[data-fb-new]')) {
        prefillIdentity();
        form.hidden = false;
        root.querySelector('[data-fb-title]').focus();
        return;
      }
      if (t.closest('[data-fb-cancel]')) { form.hidden = true; return; }
      if (t.closest('[data-fb-forget]')) {
        try { localStorage.removeItem('fb-nick'); localStorage.removeItem('fb-mail'); } catch (err) {}
        var fni = form.querySelector('[data-fb-nick]');
        var fmi = form.querySelector('[data-fb-mail]');
        if (fni && fni.value === savedNick()) fni.value = '';
        if (fmi && fmi.value === savedMail()) fmi.value = '';
        if (fni) { fni.value = ''; fni.focus(); }
        if (fmi) fmi.value = '';
        var frem = form.querySelector('[data-fb-remember]');
        if (frem) frem.hidden = true;
        return;
      }
      var delBtn = t.closest('[data-fb-del]');
      if (delBtn) {
        var did = delBtn.getAttribute('data-id');
        if (!did || delBtn.disabled) return;
        if (!window.confirm('确定要删除这条评论吗？删除后无法恢复。')) return;
        delBtn.disabled = true;
        api('COMMENT_DELETE_FOR_USER', { id: did, accessToken: token }).then(function () {
          return load();
        }).catch(function (err) {
          delBtn.disabled = false;
          window.alert('删除失败：' + err.message);
        });
        return;
      }
      var solveBtn = t.closest('[data-fb-solve]');
      if (solveBtn) {
        if (!authorMode || solveBtn.disabled) return;
        var solveId = solveBtn.getAttribute('data-id');
        if (!solveId) return;
        var nextResolved = solveBtn.getAttribute('data-resolved') !== '1';
        solveBtn.disabled = true;
        solveBtn.textContent = '保存中…';
        fetch('/api/feedback-status', {
          method: 'POST',
          headers: authorHeaders(authorKey),
          body: JSON.stringify({ action: 'set', id: solveId, resolved: nextResolved }),
        }).then(function (r) {
          return r.json().catch(function () { return {}; }).then(function (data) {
            if (!r.ok || !data || !data.ok) {
              var err = new Error((data && data.error) || '请求失败');
              err.status = r.status;
              throw err;
            }
            applyAuthorStatus(data);
            refreshBoards();
          });
        }).catch(function (err) {
          var st = err && err.status;
          if (st === 403 || st === 401) {
            authorMode = false;
            authorKey = '';
            try { localStorage.removeItem('fb-author-key'); } catch (e3) {}
            updateAuthorUI();
            refreshBoards();
            window.alert('作者登录已失效，请重新点「作者登录」。');
          } else {
            solveBtn.disabled = false;
            solveBtn.textContent = solveBtn.getAttribute('data-resolved') === '1' ? '✓ 已解决（取消）' : '✓ 标记已解决';
            window.alert('操作失败：' + ((err && err.message) || '网络错误'));
          }
        });
        return;
      }
      var toggle = t.closest('[data-fb-toggle]');
      if (toggle) {
        var article = toggle.closest('.fb-post');
        var box = article && article.querySelector('[data-fb-replies]');
        if (box) {
          box.hidden = !box.hidden;
          var f = box.querySelector('[data-fb-reply-form]');
          if (!box.hidden && f) f.hidden = false;
          toggle.textContent = (box.hidden ? '回复' : '收起回复') + ' ' + box.querySelectorAll('.fb-reply').length;
        }
      }
    });

    searchEl.addEventListener('input', function () {
      keyword = searchEl.value.trim().toLowerCase();
      render();
    });

    var submittingPost = false;
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (submittingPost) return;
      msgEl.textContent = '';
      var tag = form.querySelector('[data-fb-tag]').value;
      var nick = form.querySelector('[data-fb-nick]').value.trim();
      var mail = form.querySelector('[data-fb-mail]').value.trim();
      var title = form.querySelector('[data-fb-title]').value.trim();
      var content = form.querySelector('[data-fb-content]').value.trim();
      if (!nick || !title) { msgEl.textContent = '请填写昵称和标题。'; return; }
      var comment = '<p>【' + esc(tag) + '】' + esc(title) + '</p>';
      content.split(/\n+/).forEach(function (line) { if (line.trim()) comment += '<p>' + esc(line.trim()) + '</p>'; });
      submittingPost = true;
      var submitBtn = form.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.disabled = true;
      ensureToken().then(function () {
        return api('COMMENT_SUBMIT', {
          url: '/wiki/feedback', comment: comment, nick: nick, mail: mail, link: '', pid: '', rid: '',
          ua: navigator.userAgent, accessToken: token,
        });
      }).then(function () {
        try { localStorage.setItem('fb-nick', nick); localStorage.setItem('fb-mail', mail); } catch (err) {}
        form.reset();
        prefillIdentity();
        form.hidden = true;
        submittingPost = false;
        if (submitBtn) submitBtn.disabled = false;
        return load();
      }).catch(function (err) {
        msgEl.textContent = '发布失败：' + err.message + '（如果内容已发出，刷新页面看看）';
        submittingPost = false;
        if (submitBtn) submitBtn.disabled = false;
      });
    });

    root.addEventListener('submit', function (e) {
      var f = e.target.closest ? e.target.closest('[data-fb-reply-form]') : null;
      if (!f) return;
      e.preventDefault();
      if (f.dataset.submitting === '1') return;
      var rmsg = f.querySelector('[data-fb-rmsg]');
      var article = f.closest('.fb-post');
      var pid = article && article.getAttribute('data-post');
      var nick = f.querySelector('[data-fb-rnick]').value.trim();
      var mail = f.querySelector('[data-fb-rmail]').value.trim();
      var text = f.querySelector('[data-fb-rcontent]').value.trim();
      if (!nick || !text) { if (rmsg) rmsg.textContent = '请填写昵称和内容。'; return; }
      f.dataset.submitting = '1';
      var rbtn = f.querySelector('button[type="submit"]');
      if (rbtn) rbtn.disabled = true;
      ensureToken().then(function () {
        return api('COMMENT_SUBMIT', {
          url: '/wiki/feedback', comment: '<p>' + esc(text) + '</p>', nick: nick, mail: mail, link: '',
          pid: pid, rid: pid, ua: navigator.userAgent, accessToken: token,
        });
      }).then(function () {
        try { localStorage.setItem('fb-nick', nick); localStorage.setItem('fb-mail', mail); } catch (err) {}
        f.dataset.submitting = '';
        if (rbtn) rbtn.disabled = false;
        return load();
      }).catch(function (err) {
        if (rmsg) rmsg.textContent = '回复失败：' + err.message + '（如果内容已发出，刷新页面看看）';
        f.dataset.submitting = '';
        if (rbtn) rbtn.disabled = false;
      });
    });

    function ensureToken() {
      if (token) return Promise.resolve();
      return load().then(function () { return token; });
    }

    prefillIdentity();
    load();
  }

  /* ---------- 管理设置弹窗（Twikoo 原生管理面板），只在 /wiki/feedback/ 页出现 ---------- */
  var ADMIN_CDNS = [
    '/vendor/twikoo.min.js',
    'https://registry.npmmirror.com/twikoo/2.0.20/files/dist/twikoo.min.js',
    'https://cdn.jsdelivr.net/npm/twikoo@2.0.20/dist/twikoo.min.js',
    'https://s4.zstatic.net/npm/twikoo@2.0.20/dist/twikoo.min.js',
  ];
  var adminBound = false;
  var adminReady = false;

  function langCode() {
    try {
      var l = localStorage.getItem('tnt-lang') || 'zh';
      return { zh: 'zh-CN', en: 'en-US', ja: 'ja-JP', ko: 'ko-KR' }[l] || 'zh-CN';
    } catch (e) { return 'zh-CN'; }
  }

  function loadTwikoo(i) {
    return new Promise(function (resolve, reject) {
      if (window.twikoo) return resolve(window.twikoo);
      if (i >= ADMIN_CDNS.length) return reject(new Error('twikoo load fail'));
      var s = document.createElement('script');
      s.src = ADMIN_CDNS[i];
      s.async = true;
      s.onload = function () {
        window.twikoo ? resolve(window.twikoo) : loadTwikoo(i + 1).then(resolve, reject);
      };
      s.onerror = function () { loadTwikoo(i + 1).then(resolve, reject); };
      document.head.appendChild(s);
    });
  }

  function openAdmin() {
    var modal = document.querySelector('[data-fb-admin-modal]');
    var mount = document.querySelector('[data-fb-admin-mount]');
    if (!modal || !mount) return;
    modal.hidden = false;
    if (adminReady) return;
    adminReady = true;
    loadTwikoo(0).then(function (twikoo) {
      var el = document.createElement('div');
      el.id = 'tnt-fb-admin';
      mount.appendChild(el);
      return twikoo.init({ envId: ENV, el: el, path: '/wiki/feedback', lang: langCode() });
    }).then(function () {
      // 等 Twikoo 加载完配置后，自动点开评论区齿轮（管理入口）
      setTimeout(function () {
        var acts = mount.querySelector('.tk-comments-actions');
        if (!acts) return;
        var icons = acts.querySelectorAll('.tk-icon');
        if (icons.length) icons[icons.length - 1].click();
      }, 1200);
    }).catch(function () {
      mount.innerHTML = '<p class="fb__empty">管理面板加载失败，请刷新页面重试。</p>';
      adminReady = false;
    });
  }

  function closeAdmin() {
    var modal = document.querySelector('[data-fb-admin-modal]');
    if (!modal) return;
    modal.hidden = true;
    document.querySelectorAll('[data-fb]').forEach(function (r) { if (r.__fbLoad) r.__fbLoad(); });
  }

  /* ---------- 作者模式（反馈页专用：登录后可给帖子标记已解决） ---------- */
  function maybeVerifyAuthor() {
    var adminRoot = document.querySelector('[data-fb][data-admin]');
    if (!adminRoot) {
      if (authorMode) authorMode = false;
      updateAuthorUI();
      return;
    }
    updateAuthorUI();
    if (authorMode || authorVerifying || !authorKey) return;
    authorVerifying = true;
    checkAuthor(authorKey).then(function (res) {
      authorVerifying = false;
      if (res.ok) {
        applyAuthorStatus(res.data);
        authorMode = true;
        updateAuthorUI();
        refreshBoards();
      } else if (res.status === 403) {
        authorKey = '';
        try { localStorage.removeItem('fb-author-key'); } catch (e) {}
        updateAuthorUI();
        refreshBoards();
      }
    }).catch(function () { authorVerifying = false; });
  }

  function openAuthorModal() {
    var modal = document.querySelector('[data-fb-author-modal]');
    if (!modal) return;
    // 作者登录表单的 submit 必须绑在表单自己身上：Astro 的路由在 document 上监听 submit，
    // 如果我们也监听 document，会晚于路由执行，导致页面被客户端路由刷新。
    var form = modal.querySelector('[data-fb-author-form]');
    if (form && !form.__fbAuthorSubmitBound) {
      form.__fbAuthorSubmitBound = '1';
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        submitAuthorLogin(form);
      });
    }
    modal.hidden = false;
    var input = modal.querySelector('[data-fb-author-key]');
    var msg = modal.querySelector('[data-fb-author-msg]');
    if (msg) msg.textContent = '';
    if (input) {
      input.value = '';
      setTimeout(function () { try { input.focus(); } catch (e) {} }, 30);
    }
  }

  function closeAuthorModal() {
    var modal = document.querySelector('[data-fb-author-modal]');
    if (modal) modal.hidden = true;
  }

  function submitAuthorLogin(form) {
    var input = form.querySelector('[data-fb-author-key]');
    var msg = form.querySelector('[data-fb-author-msg]');
    var btn = form.querySelector('button[type="submit"]');
    var candidate = input ? input.value.trim() : '';
    if (!candidate) {
      if (msg) msg.textContent = '请输入作者密码。';
      if (input) input.focus();
      return;
    }
    if (form.dataset.busy === '1') return;
    form.dataset.busy = '1';
    if (btn) btn.disabled = true;
    if (msg) msg.textContent = '验证中…';
    checkAuthor(candidate).then(function (res) {
      form.dataset.busy = '';
      if (btn) btn.disabled = false;
      if (res.ok) {
        authorKey = candidate;
        try { localStorage.setItem('fb-author-key', candidate); } catch (e) {}
        applyAuthorStatus(res.data);
        authorMode = true;
        updateAuthorUI();
        refreshBoards();
        closeAuthorModal();
      } else if (res.status === 403) {
        if (msg) msg.textContent = '作者密码不正确。';
        if (input) input.focus();
      } else {
        if (msg) msg.textContent = '验证失败：' + ((res.data && res.data.error) || '服务暂时不可用');
      }
    }).catch(function () {
      form.dataset.busy = '';
      if (btn) btn.disabled = false;
      if (msg) msg.textContent = '验证失败：网络错误，请稍后再试。';
    });
  }

  if (!window.__fbAdminBound) {
    window.__fbAdminBound = true;
    document.addEventListener('click', function (e) {
      if (!e.target || !e.target.closest) return;
      if (e.target.closest('[data-fb-admin-open]')) { openAdmin(); return; }
      if (e.target.closest('[data-fb-admin-close]')) { closeAdmin(); }
    });
  }

  if (!window.__fbAuthorBound) {
    window.__fbAuthorBound = true;
    document.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      if (t.closest('[data-fb-author-open]')) {
        if (authorMode) {
          if (window.confirm('退出作者模式吗？')) {
            authorMode = false;
            authorKey = '';
            try { localStorage.removeItem('fb-author-key'); } catch (err) {}
            updateAuthorUI();
            refreshBoards();
          }
        } else {
          openAuthorModal();
        }
        return;
      }
      if (t.closest('[data-fb-author-close]')) closeAuthorModal();
    });
  }

  function scan() {
    document.querySelectorAll('[data-fb]').forEach(initBoard);
    maybeVerifyAuthor();
  }

  scan();
  document.addEventListener('astro:page-load', scan);
  window.__fbScan = scan;
})();
