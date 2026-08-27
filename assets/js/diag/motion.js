const mq = typeof window !== "undefined" && window.matchMedia
  ? window.matchMedia("(prefers-reduced-motion: reduce)")
  : null;

export function isMotionOn() {
  return !(mq && mq.matches);
}

export function applyMotionAttr(root) {
  if (!root) return;
  root.setAttribute("data-motion", isMotionOn() ? "on" : "off");
  if (mq && mq.addEventListener) {
    mq.addEventListener("change", () => {
      root.setAttribute("data-motion", isMotionOn() ? "on" : "off");
    });
  }
}
