const storageKey = "km-portal-theme";
const choices = new Set(["light", "auto", "dark"]);

function preferredTheme(mode) {
  if (mode !== "auto") return mode;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyTheme(mode) {
  const resolved = preferredTheme(mode);
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.themeMode = mode;
  document
    .querySelector("[data-theme-color]")
    ?.setAttribute("content", resolved === "dark" ? "#101923" : "#f4efe3");
  document.querySelectorAll("[data-theme-choice]").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.themeChoice === mode);
    button.setAttribute("aria-pressed", String(button.dataset.themeChoice === mode));
  });
}

const saved = localStorage.getItem(storageKey);
let mode = choices.has(saved) ? saved : "light";
applyTheme(mode);

document.querySelectorAll("[data-theme-choice]").forEach((button) => {
  button.addEventListener("click", () => {
    mode = button.dataset.themeChoice;
    localStorage.setItem(storageKey, mode);
    applyTheme(mode);
  });
});

matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  if (mode === "auto") applyTheme(mode);
});
