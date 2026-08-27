// One-shot scroll reveals. Progressive enhancement: without JS (or with
// reduced motion) nothing is ever hidden — the readiness class gates the CSS.
(() => {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  if (!("IntersectionObserver" in window)) return;

  const selector = ".services .panel, .proof .stat, .apps-strip .app-chip, .slogan__card, .whoami__photo";
  const seen = new WeakSet();
  let revealIndex = 0;

  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.isIntersecting) {
          e.target.classList.add("is-revealed");
          io.unobserve(e.target);
        }
      }
    },
    { threshold: 0.12 }
  );

  function observeEl(el) {
    if (!el || seen.has(el)) return;
    seen.add(el);
    el.style.setProperty("--reveal-i", String(revealIndex % 5));
    revealIndex += 1;
    io.observe(el);
  }

  function observeExisting(root) {
    (root || document).querySelectorAll(selector).forEach(observeEl);
  }

  observeExisting(document);
  if (revealIndex === 0) return;

  document.documentElement.classList.add("js-reveal-ready");

  // apps-renderer injects .app-chip after initial scan; observe them too.
  document.addEventListener("km:apps-rendered", () => observeExisting(document));

  if ("MutationObserver" in window) {
    const mo = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node.matches(selector)) observeEl(node);
          if (node.querySelectorAll) node.querySelectorAll(selector).forEach(observeEl);
        }
      }
    });
    mo.observe(document.body, { childList: true, subtree: true });
  }
})();
