/* 版本历史弹窗 + 新版本提醒气泡（数据由 /src/data/releases.json 在构建时渲染进 HTML） */
(function () {
  var lastTrigger = null;

  function getModal() {
    return document.querySelector('[data-versions-modal]');
  }

  function openModal(trigger) {
    var modal = getModal();
    if (!modal) return;
    lastTrigger = trigger && trigger.offsetParent !== null ? trigger : document.querySelector('.wiki-verbtn');
    modal.hidden = false;
    document.body.classList.add('wiki-modal-open');
    var closeBtn = modal.querySelector('.wiki-versions__close');
    if (closeBtn) closeBtn.focus({ preventScroll: true });

    var list = modal.querySelector('[data-versions-list]');
    if (!list) return;
    var isFromToast = trigger && trigger.getAttribute('data-release-goto') === 'latest';
    if (isFromToast) {
      var latest = modal.querySelector('[data-release-latest]');
      if (latest) {
        var delta = latest.getBoundingClientRect().top - list.getBoundingClientRect().top;
        list.scrollTop += delta - 10;
      }
    } else {
      list.scrollTop = 0;
    }
  }

  function closeModal() {
    var modal = getModal();
    if (!modal || modal.hidden) return;
    modal.hidden = true;
    document.body.classList.remove('wiki-modal-open');
    if (lastTrigger && document.contains(lastTrigger)) {
      try { lastTrigger.focus({ preventScroll: true }); } catch (e) {}
    }
    lastTrigger = null;
  }

  function hideToast(toast) {
    if (!toast) return;
    toast.classList.remove('is-show');
    toast.hidden = true;
  }

  function maybeShowToast() {
    var toast = document.querySelector('[data-release-toast]');
    if (!toast) return;
    if (toast.getAttribute('data-showing') === '1') return;
    var version = toast.getAttribute('data-release-version') || '';
    if (!version) return;

    var seen = '';
    try { seen = localStorage.getItem('tnt-release-seen') || ''; } catch (e) {}
    if (seen === version) return;

    toast.setAttribute('data-showing', '1');
    window.setTimeout(function () {
      if (!document.contains(toast) || toast.hidden === false) return;
      try { localStorage.setItem('tnt-release-seen', version); } catch (e) {}
      toast.hidden = false;
      // 强制一次重排，让出现动画能播放
      void toast.offsetWidth;
      toast.classList.add('is-show');
    }, 900);
  }

  if (!window.__tntReleasesBound) {
    window.__tntReleasesBound = true;

    document.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var open = t.closest('[data-versions-open]');
      if (open) {
        e.preventDefault();
        var parentToast = open.closest('[data-release-toast]');
        if (parentToast) hideToast(parentToast);
        openModal(open);
        return;
      }
      var close = t.closest('[data-versions-close]');
      if (close) { e.preventDefault(); closeModal(); return; }
      var toastClose = t.closest('[data-release-toast-close]');
      if (toastClose) {
        e.preventDefault();
        hideToast(toastClose.closest('[data-release-toast]'));
      }
    });

    document.addEventListener('keydown', function (e) {
      var modal = getModal();
      if (!modal || modal.hidden) return;
      if (e.key === 'Escape') { e.preventDefault(); closeModal(); return; }
      if (e.key !== 'Tab') return;
      var focusables = Array.prototype.slice
        .call(modal.querySelectorAll('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'))
        .filter(function (el) { return el.offsetParent !== null; });
      if (!focusables.length) return;
      var first = focusables[0];
      var last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
  }

  function onPageLoad() {
    document.body.classList.remove('wiki-modal-open');
    maybeShowToast();
  }

  document.addEventListener('astro:page-load', onPageLoad);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', onPageLoad);
  } else {
    onPageLoad();
  }
})();
