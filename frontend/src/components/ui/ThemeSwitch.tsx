import { type ThemeMode, useThemeMode } from "../../theme";
import { Icon } from "./Icon";

const THEME_CYCLE: ThemeMode[] = ["system", "dark", "light"];

const THEME_META: Record<ThemeMode, { label: string; icon: "sun" | "moon" | "screen" }> = {
  system: { label: "System", icon: "screen" },
  dark: { label: "Dark", icon: "moon" },
  light: { label: "Light", icon: "sun" },
};

export function ThemeSwitch() {
  const { theme, setTheme } = useThemeMode();
  const currentMeta = THEME_META[theme] ?? THEME_META.system;
  const nextMode = THEME_CYCLE[(THEME_CYCLE.indexOf(theme) + 1) % THEME_CYCLE.length];
  const nextMeta = THEME_META[nextMode];

  return (
    <button
      type="button"
      className="theme-switch theme-toggle-btn"
      aria-label={`Theme: ${currentMeta.label}. Click to switch to ${nextMeta.label}.`}
      title={`Theme: ${currentMeta.label} (click for ${nextMeta.label})`}
      onClick={() => setTheme(nextMode)}
    >
      <Icon name={currentMeta.icon} width="14" height="14" />
      <span className="theme-label">{currentMeta.label}</span>
    </button>
  );
}
