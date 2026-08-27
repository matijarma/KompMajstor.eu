// Apps renderer — fetches /apps-manifest.json once and populates any
// element on the page with a data-km-apps-render attribute:
//
//   data-km-apps-render="strip"        → homepage apps-strip (chips)
//   data-km-apps-render="grid"         → /aplikacije/ large illustrated cards
//   data-km-apps-render="footer-list"  → footer <ul> of all apps
//
// All app launchers are modal-only. After rendering, it hands the
// generated smart-button configs to window.KMPWA.registerSmartButtons.
//
// Adding a new app = one entry in apps-manifest.json. No template surgery.

(function () {
  'use strict';

  var MANIFEST_URL = '/apps-manifest.json';
  var BTN_ID_PREFIX = 'kmApp_';

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function buttonId(surface, app) {
    return BTN_ID_PREFIX + surface + '_' + app.id.replace(/[^a-z0-9]/gi, '');
  }

  function formatAppDisplayUrl(appUrl) {
    return String(appUrl || '')
      .replace(/^https?:\/\//, '')
      .replace(/\/$/, '');
  }

  function smartButtonConfigFor(surface, app) {
    var labels = app.labels || {};
    return {
      buttonId: buttonId(surface, app),
      appUrl: app.appUrl,
      installLabel: labels.install || 'Instaliraj app',
      openLabel: labels.open || 'Otvori aplikaciju',
      fallbackLabel: labels.fallback || ('Pokreni ' + app.name.toLowerCase()),
      mode: 'modal',
      modalTitle: formatAppDisplayUrl(app.appUrl) + ' · ' + app.name
    };
  }

  function renderStrip(host, apps) {
    host.innerHTML = apps.map(function (app) {
      var bid = buttonId('strip', app);
      return ''
        + '<div class="app-chip" data-app-id="' + escapeHtml(app.id) + '">'
        +   '<span class="app-chip__glyph">' + escapeHtml(app.code) + '</span>'
        +   '<div class="app-chip__body">'
        +     '<span class="app-chip__name">' + escapeHtml(app.name) + '</span>'
        +     '<span class="app-chip__desc">' + escapeHtml(app.tagline) + '</span>'
        +   '</div>'
        +   '<div class="app-chip__actions">'
        +     '<button id="' + escapeHtml(bid) + '" class="btn--app" type="button">Otvori aplikaciju</button>'
        +     '<a class="app-chip__more" href="' + escapeHtml(app.subpageUrl) + '">detaljnije →</a>'
        +   '</div>'
        + '</div>';
    }).join('');
  }

  function renderGrid(host, apps) {
    host.innerHTML = apps.map(function (app, i) {
      var bid = buttonId('grid', app);
      var tagsHtml = (app.tags || []).slice(0, 4).map(function (t) {
        return '<span class="badge">' + escapeHtml(t) + '</span>';
      }).join('');
      return ''
        + '<section class="section section--accent" id="' + escapeHtml(app.id) + '">'
        +   '<div class="container">'
        +     '<p class="section-tag">app ' + String(i + 1).padStart(2, '0') + ' · ' + escapeHtml(app.name.toLowerCase()) + '</p>'
        +     '<div class="diagram-callout">'
        +       '<div class="diagram-callout__media">'
        +         '<div class="code-visual" aria-hidden="true">'
        +           '<span class="code-visual__node">' + escapeHtml(app.code) + '</span>'
        +           '<span class="code-visual__line"></span>'
        +           '<span class="code-visual__node">PWA</span>'
        +           '<code>local-first → installable → resilient</code>'
        +         '</div>'
        +       '</div>'
        +       '<div>'
        +         '<span class="kicker">' + escapeHtml(app.code) + ' · ' + escapeHtml(app.status || 'live') + '</span>'
        +         '<h3>' + escapeHtml(app.name) + '</h3>'
        +         '<p>' + escapeHtml(app.description) + '</p>'
        +         (tagsHtml ? '<div class="badge-row" style="margin-top:12px;">' + tagsHtml + '</div>' : '')
        +         '<div class="cta-banner__actions" style="margin-top:18px;">'
        +           '<button id="' + escapeHtml(bid) + '" class="btn--app" type="button">Otvori aplikaciju</button>'
        +           '<a class="btn btn--ghost" href="' + escapeHtml(app.subpageUrl) + '">detaljnije →</a>'
        +         '</div>'
        +       '</div>'
        +     '</div>'
        +   '</div>'
        + '</section>';
    }).join('');
  }

  function renderFooterList(host, apps) {
    var items = ['<li><a href="/aplikacije/">pregled aplikacija</a></li>'];
    apps.forEach(function (app) {
      items.push('<li><a href="/aplikacije/#' + escapeHtml(app.id) + '">' + escapeHtml(app.name) + '</a></li>');
    });
    host.innerHTML = items.join('');
  }

  var RENDERERS = {
    'strip': renderStrip,
    'grid': renderGrid,
    'footer-list': renderFooterList
  };

  function loadManifest() {
    if (window.KMApps && window.KMApps.promise) return window.KMApps.promise;
    window.KMApps = window.KMApps || {};
    window.KMApps.promise = fetch(MANIFEST_URL, { cache: 'no-cache' })
      .then(function (r) {
        if (!r.ok) throw new Error('apps-manifest HTTP ' + r.status);
        return r.json();
      })
      .then(function (data) {
        window.KMApps.data = data;
        return data;
      });
    return window.KMApps.promise;
  }

  function run() {
    var hosts = document.querySelectorAll('[data-km-apps-render]');
    if (hosts.length === 0) return;
    loadManifest().then(function (data) {
      var apps = (data && Array.isArray(data.apps)) ? data.apps : [];
      var smartConfigs = [];

      hosts.forEach(function (host) {
        var kind = host.getAttribute('data-km-apps-render');
        var fn = RENDERERS[kind];
        if (!fn) return;
        fn(host, apps);
        if (kind === 'strip' || kind === 'grid') {
          apps.forEach(function (app) {
            smartConfigs.push(smartButtonConfigFor(kind, app));
          });
        }
      });

      if (smartConfigs.length > 0 && window.KMPWA && typeof window.KMPWA.registerSmartButtons === 'function') {
        window.KMPWA.registerSmartButtons(smartConfigs);
      } else if (smartConfigs.length > 0) {
        // pwa-runtime.js not loaded yet — stash for later and dispatch event.
        window.KMPWAConfig = window.KMPWAConfig || {};
        window.KMPWAConfig.smartButtons = (window.KMPWAConfig.smartButtons || []).concat(smartConfigs);
      }

      document.dispatchEvent(new CustomEvent('km:apps-rendered', { detail: { apps: apps } }));
    })['catch'](function (err) {
      // Silently leave noscript fallback content visible. Log for debugging.
      if (window.console && console.warn) console.warn('[apps-renderer]', err);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', run);
  } else {
    run();
  }
})();
