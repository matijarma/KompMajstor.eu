import { useEffect, useState } from "preact/hooks";
import type { ThemeMode } from "./types";

const STORAGE_KEY = "km-portal-theme";

function resolvedTheme(mode: ThemeMode): "light" | "dark" {
  if (mode !== "auto") return mode;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyTheme(mode: ThemeMode): void {
  const resolved = resolvedTheme(mode);
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.themeMode = mode;
  document
    .querySelector<HTMLMetaElement>("[data-theme-color]")
    ?.setAttribute("content", resolved === "dark" ? "#101923" : "#f4efe3");
}

export function initialTheme(): ThemeMode {
  const saved = localStorage.getItem(STORAGE_KEY);
  return saved === "auto" || saved === "dark" || saved === "light" ? saved : "light";
}

export function ThemeControl(): preact.JSX.Element {
  const [mode, setMode] = useState<ThemeMode>(() => initialTheme());

  useEffect(() => {
    applyTheme(mode);
    localStorage.setItem(STORAGE_KEY, mode);
    if (mode !== "auto") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = () => applyTheme("auto");
    media.addEventListener("change", listener);
    return () => media.removeEventListener("change", listener);
  }, [mode]);

  return (
    <div class="theme-control" role="group" aria-label="Tema">
      {(["light", "auto", "dark"] as ThemeMode[]).map((item) => (
        <button
          type="button"
          class={mode === item ? "is-active" : ""}
          aria-pressed={mode === item}
          onClick={() => setMode(item)}
        >
          {item === "light" ? "Svijetla" : item === "auto" ? "Auto" : "Tamna"}
        </button>
      ))}
    </div>
  );
}

export function applyInitialTheme(): void {
  applyTheme(initialTheme());
}
