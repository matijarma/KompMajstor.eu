// Shared PWA runtime helpers for KompMajstor app/regular pages.
//
// Two modes of usage via window.KMPWAConfig:
//
//   1. Single-button mode (legacy):
//        window.KMPWAConfig = {
//          appId, redirectIfStandaloneTo, redirectGuardKey,
//          installButtonId, installContainerId
//        }
//      Hides the button unless the platform fires beforeinstallprompt.
//
//   2. Smart-button mode (marketing pages, homepage cards):
//        window.KMPWAConfig = {
//          appId,                       // optional, for redirect/storage keys
//          redirectIfStandaloneTo,      // optional
//          smartButtons: [{
//            buttonId,                  // <button id="...">
//            appUrl,                    // e.g. /app/lozinke/
//            installLabel,              // default 'Instaliraj app'
//            openLabel,                 // default 'Otvori aplikaciju'
//            fallbackLabel,             // default 'Otvori u pregledniku'
//            mode,                      // 'modal' | 'navigate' (default 'navigate')
//            modalTitle                 // optional, used in modal bar
//          }, ...]
//        }
//      Buttons are always visible; label + handler swap between three states.
//
// NOTE: PWA manifests are scoped to /app/{name}/. beforeinstallprompt only
// fires on pages within that scope. On /usluge/* and / pages the smart button
// therefore lives in state 'open' (if already installed/standalone via related
// apps) or 'fallback'. Clicking 'fallback' opens the modal/navigates to the
// in-scope app page, where the in-app install button does fire the prompt.
// Do NOT widen manifest scope to / — it would break SW boundaries.

(function () {
  'use strict';

  var cfg = window.KMPWAConfig || {};

  function isStandalone() {
    return (
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true
    );
  }

  // Regular-page edge case: if a marketing URL gets opened in standalone,
  // hop once to the canonical app URL.
  if (cfg.redirectIfStandaloneTo && isStandalone()) {
    var target = String(cfg.redirectIfStandaloneTo);
    var currentPath = window.location.pathname;
    var guardKey = cfg.redirectGuardKey || ('km-pwa-redirect-' + (cfg.appId || 'app'));

    if (!currentPath.startsWith(target) && !sessionStorage.getItem(guardKey)) {
      sessionStorage.setItem(guardKey, '1');
      window.location.replace(target);
      return;
    }
  }

  // ---------------------------------------------------------------------------
  // Shared deferredPrompt state — fans out to legacy + smart buttons.
  // ---------------------------------------------------------------------------

  var deferredPrompt = null;
  var installedRelatedApps = null; // null = not yet probed, [] = probed empty

  function probeRelatedApps() {
    if (installedRelatedApps !== null) return Promise.resolve(installedRelatedApps);
    if (navigator.getInstalledRelatedApps) {
      return navigator.getInstalledRelatedApps().then(function (apps) {
        installedRelatedApps = apps || [];
        return installedRelatedApps;
      }, function () {
        installedRelatedApps = [];
        return installedRelatedApps;
      });
    }
    installedRelatedApps = [];
    return Promise.resolve(installedRelatedApps);
  }

  window.addEventListener('beforeinstallprompt', function (event) {
    event.preventDefault();
    deferredPrompt = event;
    refreshLegacy();
    refreshSmartButtons();
  });

  window.addEventListener('appinstalled', function () {
    deferredPrompt = null;
    installedRelatedApps = null; // re-probe
    refreshLegacy(true);
    refreshSmartButtons();
  });

  // ---------------------------------------------------------------------------
  // Legacy single-button mode.
  // ---------------------------------------------------------------------------

  var installBtn = cfg.installButtonId ? document.getElementById(cfg.installButtonId) : null;
  var installWrapper = cfg.installContainerId
    ? document.getElementById(cfg.installContainerId)
    : installBtn;

  function setInstallVisible(visible) {
    var el = installWrapper || installBtn;
    if (!el) return;
    if (visible) {
      el.hidden = false;
      if (installBtn) installBtn.hidden = false;
    } else {
      el.hidden = true;
      if (installBtn) installBtn.hidden = true;
    }
  }

  function refreshLegacy(installedFlag) {
    if (!installBtn) return;
    if (installedFlag || isStandalone()) {
      setInstallVisible(false);
      return;
    }
    setInstallVisible(!!deferredPrompt);
  }

  if (installBtn) {
    installBtn.addEventListener('click', function () {
      if (!deferredPrompt) return;
      var promptEvent = deferredPrompt;
      deferredPrompt = null;
      promptEvent.prompt();
      Promise.resolve(promptEvent.userChoice).finally(function () {
        refreshLegacy();
        refreshSmartButtons();
      });
    });

    window.addEventListener('pageshow', refreshLegacy);
    document.addEventListener('visibilitychange', refreshLegacy);
    refreshLegacy();
  }

  // ---------------------------------------------------------------------------
  // Smart-button mode (3-state).
  // ---------------------------------------------------------------------------

  var smartButtonConfigs = Array.isArray(cfg.smartButtons) ? cfg.smartButtons : [];
  var smartButtonState = []; // [{ cfg, el, state }]

  function pickLabel(buttonCfg, state) {
    if (state === 'install')  return buttonCfg.installLabel  || 'Instaliraj app';
    if (state === 'open')     return buttonCfg.openLabel     || 'Otvori aplikaciju';
    return buttonCfg.fallbackLabel || 'Otvori u pregledniku';
  }

  function renderSmartButton(entry) {
    var el = entry.el;
    var bc = entry.cfg;
    var state = entry.state;

    el.dataset.state = state;
    el.setAttribute('aria-label', pickLabel(bc, state));

    // Replace child content: glyph + label span.
    el.innerHTML = '';
    var glyph = document.createElement('span');
    glyph.className = 'btn__glyph';
    glyph.setAttribute('aria-hidden', 'true');
    var label = document.createElement('span');
    label.className = 'btn__label';
    label.textContent = pickLabel(bc, state);
    el.appendChild(glyph);
    el.appendChild(label);
  }

  function activateApp(bc) {
    if (bc.mode === 'modal' && window.KMAppModal && typeof window.KMAppModal.open === 'function') {
      window.KMAppModal.open(bc.appUrl, bc.modalTitle || bc.appUrl);
      return;
    }
    window.location.href = bc.appUrl;
  }

  function bindSmartButton(entry) {
    var bc = entry.cfg;
    var el = entry.el;
    el.addEventListener('click', function () {
      if (entry.state === 'install' && deferredPrompt) {
        var promptEvent = deferredPrompt;
        deferredPrompt = null;
        promptEvent.prompt();
        Promise.resolve(promptEvent.userChoice).then(function (choice) {
          if (choice && choice.outcome === 'accepted') {
            entry.state = 'open';
            renderSmartButton(entry);
          } else {
            entry.state = 'fallback';
            renderSmartButton(entry);
          }
        });
        return;
      }
      activateApp(bc);
    });
  }

  function computeSmartState() {
    var standalone = isStandalone();
    smartButtonState.forEach(function (entry) {
      var nextState;
      if (standalone) {
        nextState = 'open';
      } else if (deferredPrompt) {
        nextState = 'install';
      } else if (installedRelatedApps && installedRelatedApps.length > 0) {
        nextState = 'open';
      } else {
        nextState = 'fallback';
      }
      if (entry.state !== nextState) {
        entry.state = nextState;
        renderSmartButton(entry);
      }
    });
  }

  function refreshSmartButtons() {
    if (smartButtonState.length === 0) return;
    probeRelatedApps().then(computeSmartState);
  }

  function initSmartButtons() {
    smartButtonConfigs.forEach(registerOne);
    refreshSmartButtons();
  }

  function registerOne(bc) {
    if (!bc || !bc.buttonId) return false;
    // Skip if this button is already wired up.
    for (var i = 0; i < smartButtonState.length; i++) {
      if (smartButtonState[i].cfg.buttonId === bc.buttonId) return false;
    }
    var el = document.getElementById(bc.buttonId);
    if (!el) return false;
    el.classList.add('btn--app');
    el.type = 'button';
    var entry = { cfg: bc, el: el, state: 'fallback' };
    smartButtonState.push(entry);
    renderSmartButton(entry);
    bindSmartButton(entry);
    return true;
  }

  // Public API: external code (apps-renderer.js) calls this after it injects
  // smart-button DOM nodes. Returns count of newly-registered buttons.
  window.KMPWA = window.KMPWA || {};
  window.KMPWA.registerSmartButtons = function (configs) {
    if (!Array.isArray(configs)) return 0;
    var added = 0;
    configs.forEach(function (bc) { if (registerOne(bc)) added++; });
    if (added > 0) refreshSmartButtons();
    return added;
  };
  window.KMPWA.refresh = refreshSmartButtons;

  // Init pre-declared buttons immediately (or on DOMContentLoaded).
  if (smartButtonConfigs.length > 0) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initSmartButtons);
    } else {
      initSmartButtons();
    }
  }
  window.addEventListener('pageshow', refreshSmartButtons);
  document.addEventListener('visibilitychange', refreshSmartButtons);

  // If the renderer dispatched its event before pwa-runtime.js parsed, replay it.
  document.addEventListener('km:apps-rendered', function () { refreshSmartButtons(); });
})();
