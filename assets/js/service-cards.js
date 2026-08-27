// Service-card micro-interactions for the homepage.
// Each .panel--visual with data-km-card-fx="..." gets a tailored behavior:
//   ticker        — cycles small labels in a chip (IT-SVC)
//   decision-path — animated dashed stroke overlay on hover (IT-CNS)
//   ping          — live same-origin HEAD probe shows latency (NET-OPS)
//   typing-line   — types/erases rotating sample sentences (LLM-OPS)
//   hr-check      — live .hr availability via Cloudflare DoH (HR-DNS)
//   cycling-chip  — slot-machine-style rotation of program names (NGO-IT)
//
// All effects:
//   - run only when card is in viewport (IntersectionObserver)
//   - pause when tab is hidden (visibilitychange)
//   - suspend visual-motion effects under prefers-reduced-motion
//   - live probes (ping, hr-check) cache results in sessionStorage

(function () {
  'use strict';

  var REDUCED_MOTION = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function $(sel, root) { return (root || document).querySelector(sel); }

  // ──────────────────────────────────────────────────────────────────────────
  // Per-fx implementations. Each takes (panelEl, fxSlotEl) and returns
  // optional { start(), stop() } so the IO loop can pause when off-screen.
  // ──────────────────────────────────────────────────────────────────────────

  function fxTicker(panel, slot) {
    var labels = ['printer', 'mail', 'VPN', 'backup', 'WiFi', 'office update'];
    slot.innerHTML = '<span class="fx-ticker">'
      + '<span class="fx-ticker__icon" aria-hidden="true">●</span>'
      + '<span class="fx-ticker__label" data-ticker-label>printer</span>'
      + '<span class="fx-ticker__caption">trenutni ticket</span>'
      + '</span>';
    var labelEl = slot.querySelector('[data-ticker-label]');
    var i = 0;
    var timer = null;
    function step() {
      i = (i + 1) % labels.length;
      labelEl.style.opacity = '0';
      window.setTimeout(function () {
        labelEl.textContent = labels[i];
        labelEl.style.opacity = '1';
      }, 180);
    }
    return {
      start: function () {
        if (REDUCED_MOTION || timer) return;
        timer = window.setInterval(step, 2200);
      },
      stop: function () {
        if (timer) { window.clearInterval(timer); timer = null; }
      }
    };
  }

  function fxDecisionPath(panel /*, slot */) {
    // Overlay an SVG of 3 paths over the existing media; animate one on hover.
    var media = panel.querySelector('.panel__media');
    if (!media) return null;
    var overlay = document.createElement('svg');
    overlay.setAttribute('class', 'fx-decision');
    overlay.setAttribute('viewBox', '0 0 100 60');
    overlay.setAttribute('preserveAspectRatio', 'none');
    overlay.setAttribute('aria-hidden', 'true');
    overlay.innerHTML = ''
      + '<path d="M5 30 Q 35 10 50 30 T 95 25" />'
      + '<path d="M5 30 Q 35 50 50 30 T 95 35" />'
      + '<path d="M5 30 L 50 30 L 95 30" />';
    media.appendChild(overlay);

    function highlight() {
      if (REDUCED_MOTION) return;
      var paths = overlay.querySelectorAll('path');
      paths.forEach(function (p) { p.classList.remove('is-active'); });
      var pick = paths[Math.floor(Math.random() * paths.length)];
      if (pick) pick.classList.add('is-active');
    }
    panel.addEventListener('mouseenter', highlight);
    panel.addEventListener('focus', highlight, true);
    return null;
  }

  function fxPing(panel, slot) {
    slot.innerHTML = '<span class="fx-ping">'
      + '<span class="fx-ping__dot" aria-hidden="true"></span>'
      + '<span class="fx-ping__text" data-ping-text>— ms · spreman</span>'
      + '</span>';
    var txt = slot.querySelector('[data-ping-text]');
    var dot = slot.querySelector('.fx-ping__dot');
    var timer = null;
    var inflight = false;

    function probe() {
      if (inflight) return;
      inflight = true;
      var t0 = performance.now();
      var url = '/assets/img/wordmark-monochrome.svg?_=' + Math.floor(t0);
      fetch(url, { method: 'GET', cache: 'no-store' })
        .then(function (r) { if (!r.ok) throw new Error(r.status); })
        .then(function () {
          var ms = Math.round(performance.now() - t0);
          txt.textContent = '↑ ~' + ms + 'ms · stranica odgovara';
          dot.classList.remove('is-bad'); dot.classList.add('is-ok');
        })
        ['catch'](function () {
          txt.textContent = '— · veza otpada';
          dot.classList.remove('is-ok'); dot.classList.add('is-bad');
        })
        ['finally'](function () { inflight = false; });
    }
    return {
      start: function () {
        if (timer) return;
        probe();
        timer = window.setInterval(probe, 6000);
      },
      stop: function () { if (timer) { window.clearInterval(timer); timer = null; } }
    };
  }

  function fxTypingLine(panel, slot) {
    var lines = [
      'što ide u LLM, što ne ide',
      'koji model, koji limit, koji trošak',
      'edukacija tima i jasne smjernice'
    ];
    slot.innerHTML = '<span class="fx-typing">'
      + '<span class="fx-typing__caret" aria-hidden="true">›</span>'
      + '<span class="fx-typing__text" data-typing-text></span>'
      + '<span class="fx-typing__cursor" aria-hidden="true">_</span>'
      + '</span>';
    var textEl = slot.querySelector('[data-typing-text]');
    var li = 0, ci = 0, mode = 'type';
    var timer = null;
    function tick() {
      var current = lines[li];
      if (mode === 'type') {
        ci++;
        textEl.textContent = current.slice(0, ci);
        if (ci >= current.length) { mode = 'hold'; window.setTimeout(function () { mode = 'erase'; }, 1400); }
      } else if (mode === 'erase') {
        ci--;
        textEl.textContent = current.slice(0, ci);
        if (ci <= 0) { mode = 'type'; li = (li + 1) % lines.length; }
      }
    }
    return {
      start: function () {
        if (REDUCED_MOTION) { textEl.textContent = lines[0]; return; }
        if (timer) return;
        timer = window.setInterval(tick, 60);
      },
      stop: function () { if (timer) { window.clearInterval(timer); timer = null; } }
    };
  }

  function fxHrCheck(panel, slot) {
    slot.innerHTML = '<form class="fx-hrcheck" data-hr-form>'
      + '<input type="text" class="fx-hrcheck__input" data-hr-input placeholder="moja-tvrtka" autocomplete="off" inputmode="url" maxlength="63" aria-label="ime .hr domene">'
      + '<span class="fx-hrcheck__suffix">.hr</span>'
      + '<button type="submit" class="fx-hrcheck__btn">provjeri</button>'
      + '<span class="fx-hrcheck__result" data-hr-result></span>'
      + '</form>';
    var form = slot.querySelector('[data-hr-form]');
    var input = slot.querySelector('[data-hr-input]');
    var result = slot.querySelector('[data-hr-result]');
    var cache = {};

    // Don't let click on the form bubble up and navigate the parent <a>.
    ['click', 'submit', 'mousedown', 'keydown'].forEach(function (ev) {
      form.addEventListener(ev, function (e) { e.stopPropagation(); });
    });

    function setResult(state, text) {
      result.dataset.state = state;
      result.textContent = text;
    }

    function normalize(v) {
      return String(v || '').trim().toLowerCase()
        .replace(/[^a-z0-9-]/g, '')
        .replace(/^-+|-+$/g, '')
        .slice(0, 63);
    }

    function lookup(name) {
      var key = 'kmHrCheck:' + name;
      if (cache[name]) return Promise.resolve(cache[name]);
      try {
        var stored = sessionStorage.getItem(key);
        if (stored) { cache[name] = JSON.parse(stored); return Promise.resolve(cache[name]); }
      } catch (e) {}
      var u = 'https://cloudflare-dns.com/dns-query?name=' + encodeURIComponent(name + '.hr') + '&type=A';
      return fetch(u, { headers: { 'accept': 'application/dns-json' } })
        .then(function (r) { return r.json(); })
        .then(function (data) {
          // status 0 = NOERROR, 3 = NXDOMAIN
          var taken = (data.Status === 0 && Array.isArray(data.Answer) && data.Answer.length > 0);
          var available = data.Status === 3;
          var out = { taken: taken, available: available, status: data.Status };
          cache[name] = out;
          try { sessionStorage.setItem(key, JSON.stringify(out)); } catch (e) {}
          return out;
        });
    }

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var name = normalize(input.value);
      if (!name || name.length < 2) {
        setResult('warn', 'upiši barem 2 znaka');
        return;
      }
      setResult('busy', 'provjeravam…');
      lookup(name).then(function (res) {
        if (res.available) setResult('ok', '✓ ' + name + '.hr · izgleda slobodno');
        else if (res.taken) setResult('bad', '✗ ' + name + '.hr · zauzeta');
        else setResult('warn', '· nejasno (' + res.status + ') · provjeri u registru');
      })['catch'](function () {
        setResult('warn', '· provjera nije uspjela');
      });
    });

    return null;
  }

  function fxCyclingChip(panel, slot) {
    var programs = ['Microsoft 365', 'Google Workspace', 'Azure', 'Claude API', 'GitHub Education', 'Notion for NGO'];
    slot.innerHTML = '<span class="fx-cycle">'
      + '<span class="fx-cycle__label">popust dostupan za:</span>'
      + '<span class="fx-cycle__name" data-cycle-name>' + programs[0] + '</span>'
      + '</span>';
    var nameEl = slot.querySelector('[data-cycle-name]');
    var i = 0;
    var timer = null;
    var paused = false;
    slot.addEventListener('mouseenter', function () { paused = true; });
    slot.addEventListener('mouseleave', function () { paused = false; });
    function step() {
      if (paused || REDUCED_MOTION) return;
      i = (i + 1) % programs.length;
      nameEl.style.transform = 'translateY(-100%)';
      nameEl.style.opacity = '0';
      window.setTimeout(function () {
        nameEl.textContent = programs[i];
        nameEl.style.transform = 'translateY(100%)';
        window.requestAnimationFrame(function () {
          nameEl.style.transform = 'translateY(0)';
          nameEl.style.opacity = '1';
        });
      }, 220);
    }
    return {
      start: function () { if (timer) return; timer = window.setInterval(step, 1600); },
      stop: function () { if (timer) { window.clearInterval(timer); timer = null; } }
    };
  }

  var REGISTRY = {
    'ticker': fxTicker,
    'decision-path': fxDecisionPath,
    'ping': fxPing,
    'typing-line': fxTypingLine,
    'hr-check': fxHrCheck,
    'cycling-chip': fxCyclingChip
  };

  // ──────────────────────────────────────────────────────────────────────────
  // Wiring + lifecycle.
  // ──────────────────────────────────────────────────────────────────────────

  function init() {
    var panels = document.querySelectorAll('[data-km-card-fx]');
    if (panels.length === 0) return;

    var controllers = [];

    panels.forEach(function (panel) {
      var kind = panel.getAttribute('data-km-card-fx');
      var fn = REGISTRY[kind];
      if (!fn) return;
      var slot = panel.querySelector('.panel__fx');
      if (!slot) {
        slot = document.createElement('div');
        slot.className = 'panel__fx';
        // place between body and more-link if present
        var body = panel.querySelector('.panel__body');
        if (body) body.appendChild(slot); else panel.appendChild(slot);
      }
      var controller = fn(panel, slot);
      if (controller) controllers.push({ panel: panel, controller: controller, running: false });
    });

    if (controllers.length === 0) return;

    if ('IntersectionObserver' in window) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          var c = controllers.filter(function (x) { return x.panel === entry.target; })[0];
          if (!c) return;
          if (entry.isIntersecting && !c.running) { c.controller.start(); c.running = true; }
          else if (!entry.isIntersecting && c.running) { c.controller.stop(); c.running = false; }
        });
      }, { rootMargin: '0px 0px -10% 0px' });
      controllers.forEach(function (c) { io.observe(c.panel); });
    } else {
      controllers.forEach(function (c) { c.controller.start(); c.running = true; });
    }

    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        controllers.forEach(function (c) { if (c.running) c.controller.stop(); });
      } else {
        controllers.forEach(function (c) { if (c.running) c.controller.start(); });
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
