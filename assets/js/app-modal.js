// App modal — opens a PWA (or any same-origin URL) in a fullscreen iframe.
// Exposes window.KMAppModal.open(url, title). Closes on ESC, backdrop, or
// any [data-app-modal-close]. Loads the iframe src lazily so the PWA's
// service worker is only booted when the modal is actually opened.
(function () {
  'use strict';

  var modal, frameWrap, iframe, titleEl, lastTrigger;

  function getModal() {
    if (modal) return modal;
    modal = document.getElementById('appModal');
    if (!modal) return null;
    titleEl = modal.querySelector('#appModalTitle, [data-app-modal-title]');
    iframe = modal.querySelector('[data-app-modal-iframe]');
    return modal;
  }

  function onKey(event) {
    if (event.key === 'Escape') close();
  }

  function onClick(event) {
    var t = event.target;
    if (t && t.closest && t.closest('[data-app-modal-close]')) {
      close();
    }
  }

  function open(url, title) {
    var m = getModal();
    if (!m) return;
    lastTrigger = document.activeElement;
    if (titleEl) titleEl.textContent = title || url || '';
    if (iframe) {
      iframe.setAttribute('src', url || 'about:blank');
    }
    m.hidden = false;
    document.body.classList.add('app-modal-open');
    document.addEventListener('keydown', onKey);
    m.addEventListener('click', onClick);

    var closeBtn = m.querySelector('.app-modal__close');
    if (closeBtn) {
      // Defer focus to allow the modal to paint before stealing focus.
      window.setTimeout(function () { closeBtn.focus(); }, 0);
    }
  }

  function close() {
    var m = getModal();
    if (!m || m.hidden) return;
    m.hidden = true;
    document.body.classList.remove('app-modal-open');
    document.removeEventListener('keydown', onKey);
    m.removeEventListener('click', onClick);
    // Drop the iframe so the SW context is released and a re-open is clean.
    if (iframe) iframe.setAttribute('src', 'about:blank');
    if (lastTrigger && typeof lastTrigger.focus === 'function') {
      try { lastTrigger.focus(); } catch (e) { /* noop */ }
    }
    lastTrigger = null;
  }

  window.KMAppModal = { open: open, close: close };
})();
