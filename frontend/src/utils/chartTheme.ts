import type { CSSProperties } from "react";

/** Shared Recharts theme props using design-system CSS variables for 100% light/dark consistency. */
export const CHART_GRID_PROPS = {
  strokeDasharray: "3 3",
  stroke: "var(--chart-grid)",
  vertical: false,
} as const;

export const CHART_TICK = {
  fontSize: 11,
  fill: "var(--chart-axis)",
  fontFamily: "var(--mono)",
} as const;

export const CHART_TOOLTIP_STYLE: CSSProperties = {
  backgroundColor: "var(--surface)",
  border: "1px solid var(--border)",
  borderRadius: "10px",
  boxShadow: "var(--shadow-pop)",
  color: "var(--text)",
  fontSize: "12px",
  fontFamily: "var(--font)",
};

export const CHART_TOOLTIP_LABEL_STYLE: CSSProperties = {
  color: "var(--muted)",
  fontWeight: 600,
  marginBottom: "4px",
};
