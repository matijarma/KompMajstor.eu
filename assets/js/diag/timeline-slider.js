const MAX = 20;

const yearsLabel = (n) => {
  if (n === 0) return "tek se pojavio";
  if (n === 1) return "oko 1 godinu";
  if (n < 5) return `oko ${n} godine`;
  if (n < MAX) return `oko ${n} godina`;
  return "20+ godina";
};

export function init({ track, handle, readoutValue, onChange }) {
  if (!track || !handle) return;
  let dragging = false;

  function place(clientX) {
    const rect = track.getBoundingClientRect();
    const px = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const years = Math.round(px * MAX);
    handle.style.left = `${(years / MAX) * 100}%`;
    track.setAttribute("aria-valuenow", String(years));
    if (readoutValue) readoutValue.textContent = yearsLabel(years);
    onChange?.(years);
  }

  function pointerDown(e) {
    dragging = true;
    track.setPointerCapture?.(e.pointerId);
    place(e.clientX);
    e.preventDefault();
  }
  function pointerMove(e) {
    if (!dragging) return;
    place(e.clientX);
  }
  function pointerUp(e) {
    dragging = false;
    track.releasePointerCapture?.(e.pointerId);
  }

  track.addEventListener("pointerdown", pointerDown);
  track.addEventListener("pointermove", pointerMove);
  track.addEventListener("pointerup", pointerUp);
  track.addEventListener("pointercancel", pointerUp);

  track.addEventListener("keydown", (e) => {
    const cur = Number(track.getAttribute("aria-valuenow") || 0);
    let next = cur;
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = Math.max(0, cur - 1);
    else if (e.key === "ArrowRight" || e.key === "ArrowUp") next = Math.min(MAX, cur + 1);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = MAX;
    else return;
    e.preventDefault();
    const rect = track.getBoundingClientRect();
    place(rect.left + (rect.width * next) / MAX);
  });
}
