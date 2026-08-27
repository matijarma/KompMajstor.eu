// Tiny progressive enhancement for the hero terminal.
// The terminal is fully readable without this file — JS only adds the
// one-line typed prompt at the very end. Respects prefers-reduced-motion.
(function () {
  'use strict';

  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const target = document.querySelector('[data-typed]');
  if (!target) return;

  const finalText = target.getAttribute('data-typed') || '';

  if (reduce) {
    target.textContent = finalText;
    return;
  }

  target.textContent = '';
  let i = 0;
  const speed = 38;
  const startDelay = 600;

  function tick() {
    if (i <= finalText.length) {
      target.textContent = finalText.slice(0, i);
      i++;
      setTimeout(tick, speed);
    }
  }
  setTimeout(tick, startDelay);
})();
