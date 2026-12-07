import { THEME_MODES, type ThemeMode, useThemeMode } from "../../theme";
import { Icon } from "./Icon";

const THEME_META: Record<ThemeMode, { label: string; icon: "sun" | "moon" | "screen" }> = {
  light: { label: "Light", icon: "sun" },
  dark: { label: "Dark", icon: "moon" },
  system: { label: "System", icon: "screen" },
};

export function ThemeSwitch() {
  const { theme, setTheme } = useThemeMode();

  return (
    <div className="theme-switch" role="radiogroup" aria-label="Theme mode">
      {THEME_MODES.map((mode) => {
        const meta = THEME_META[mode];
        const active = theme === mode;
        return (
          <button
            key={mode}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={`${meta.label} theme`}
            title={`${meta.label} theme`}
            className={active ? "theme-option is-active" : "theme-option"}
            onClick={() => setTheme(mode)}
          >
            <Icon name={meta.icon} width="14" height="14" />
            <span className="theme-label">{meta.label}</span>
          </button>
        );
      })}
    </div>
  );
}
