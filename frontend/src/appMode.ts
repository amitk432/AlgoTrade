export type AppMode = "full" | "algo" | "backtesting";

const raw = (import.meta.env.VITE_APP_MODE || "full").toString().trim().toLowerCase();

export const APP_MODE: AppMode =
  raw === "algo" || raw === "backtesting" ? raw : "full";

export const IS_ALGO_MODE = APP_MODE === "algo";
export const IS_BACKTEST_MODE = APP_MODE === "backtesting";
export const HAS_ALGO = APP_MODE !== "backtesting";
export const HAS_BACKTEST = APP_MODE !== "algo";

export const APP_BRAND_TITLE = IS_ALGO_MODE
  ? "Delta Algo Trading"
  : IS_BACKTEST_MODE
    ? "Delta Backtesting"
    : "Delta Research";
