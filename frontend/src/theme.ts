import { useSyncExternalStore } from "react";

export type ThemeMode = "light" | "dark" | "system";
export const THEME_MODES: readonly ThemeMode[] = ["light", "dark", "system"];
const STORAGE_KEY = "delta-theme";

const listeners = new Set<() => void>();
let initialized = false;

function readTheme(): ThemeMode {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) || document.documentElement.dataset.theme;
    if (raw === "light" || raw === "dark" || raw === "system") return raw;
  } catch {
    const raw = document.documentElement.dataset.theme;
    if (raw === "light" || raw === "dark" || raw === "system") return raw;
  }
  return "system";
}

function resolveColor(mode: ThemeMode): "light" | "dark" {
  if (mode === "system") {
    return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }
  return mode;
}

export function applyThemeDom(mode: ThemeMode) {
  if (typeof document === "undefined") return;
  const resolved = resolveColor(mode);
  document.documentElement.dataset.theme = mode;
  document.documentElement.dataset.color = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", resolved === "dark" ? "#06090F" : "#F4F6FA");
  }
}

function ensureGlobalListeners() {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  applyThemeDom(readTheme());

  const media = window.matchMedia?.("(prefers-color-scheme: dark)");
  const onMediaChange = () => {
    if (readTheme() === "system") {
      applyThemeDom("system");
      listeners.forEach((fn) => fn());
    }
  };
  media?.addEventListener?.("change", onMediaChange);

  window.addEventListener("storage", (e: StorageEvent) => {
    if (e.key !== STORAGE_KEY && e.key !== null) return;
    applyThemeDom(readTheme());
    listeners.forEach((fn) => fn());
  });
}

function subscribe(listener: () => void) {
  ensureGlobalListeners();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setThemeMode(mode: ThemeMode) {
  ensureGlobalListeners();
  try {
    localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    /* localStorage unavailable; apply on DOM only */
  }
  applyThemeDom(mode);
  listeners.forEach((fn) => fn());
}

export function useThemeMode() {
  const theme = useSyncExternalStore(subscribe, readTheme);
  return {
    theme,
    resolvedColor: resolveColor(theme),
    setTheme: setThemeMode,
  };
}
