const sectorLabel = (y) => {
  if (y < 0.33) return "kultura / mediji";
  if (y > 0.66) return "komercijala / usluge";
  return "miješano / općenito";
};

const sizeLabel = (x) => {
  if (x < 0.2) return "1-2 osobe";
  if (x < 0.4) return "3-9 osoba";
  if (x < 0.6) return "10-19 osoba";
  if (x < 0.8) return "20-39 osoba";
  return "40+ osoba";
};

export function describeContext(x, y) {
  return `${sizeLabel(x)} · ${sectorLabel(y)}`;
}

export function init({ board, marker, readout, onChange }) {
  if (!board || !marker) return;

  let dragging = false;

  function place(clientX, clientY) {
    const rect = board.getBoundingClientRect();
    const px = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const py = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    marker.style.left = `${px * 100}%`;
    marker.style.top = `${py * 100}%`;
    marker.setAttribute("data-placed", "true");
    if (readout) {
      readout.innerHTML = `<b>${describeContext(px, py)}</b>`;
    }
    onChange?.({ x: px, y: py, label: describeContext(px, py) });
  }

  function pointerDown(e) {
    dragging = true;
    board.setPointerCapture?.(e.pointerId);
    place(e.clientX, e.clientY);
    e.preventDefault();
  }
  function pointerMove(e) {
    if (!dragging) return;
    place(e.clientX, e.clientY);
  }
  function pointerUp(e) {
    dragging = false;
    board.releasePointerCapture?.(e.pointerId);
  }

  board.addEventListener("pointerdown", pointerDown);
  board.addEventListener("pointermove", pointerMove);
  board.addEventListener("pointerup", pointerUp);
  board.addEventListener("pointercancel", pointerUp);

  // Keyboard support on the marker itself
  marker.addEventListener("keydown", (e) => {
    const rect = board.getBoundingClientRect();
    const stepX = rect.width * 0.05;
    const stepY = rect.height * 0.05;
    const cur = marker.getBoundingClientRect();
    const cx = cur.left + cur.width / 2;
    const cy = cur.top + cur.height / 2;
    let nx = cx, ny = cy;
    switch (e.key) {
      case "ArrowLeft":  nx = cx - stepX; break;
      case "ArrowRight": nx = cx + stepX; break;
      case "ArrowUp":    ny = cy - stepY; break;
      case "ArrowDown":  ny = cy + stepY; break;
      default: return;
    }
    e.preventDefault();
    place(nx, ny);
  });
}
