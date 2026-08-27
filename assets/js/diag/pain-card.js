export function init({ root, onChange }) {
  if (!root) return;
  root.querySelectorAll(".diag-pain").forEach((card) => {
    const id = card.dataset.id;
    const buttons = card.querySelectorAll(".diag-pain__btn");
    buttons.forEach((btn) => {
      btn.addEventListener("click", () => {
        const rate = Number(btn.dataset.rate);
        buttons.forEach((b) => b.setAttribute("data-selected", b === btn ? "true" : "false"));
        onChange?.(id, rate);
      });
    });
  });
}
