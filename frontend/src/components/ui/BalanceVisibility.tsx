import { useSyncExternalStore } from "react";

const key = "portfolio_hide_balances";
const listeners = new Set<() => void>();
let fallback = false;

function read() {
  try { return localStorage.getItem(key) === "1"; } catch { return fallback; }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const sync = (event: StorageEvent) => { if (event.key === key || event.key === null) listener(); };
  window.addEventListener("storage", sync);
  return () => { listeners.delete(listener); window.removeEventListener("storage", sync); };
}

export function useBalanceVisibility() {
  const hidden = useSyncExternalStore(subscribe, read);
  function toggle() {
    fallback = !read();
    try { localStorage.setItem(key, fallback ? "1" : "0"); } catch { /* In-memory preference. */ }
    listeners.forEach(listener => listener());
  }
  return [hidden, toggle] as const;
}
