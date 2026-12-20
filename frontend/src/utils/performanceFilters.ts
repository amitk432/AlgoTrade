export const periods = [
  ["all", "All time"], ["today", "Today"], ["7d", "Last 7 days"],
  ["10d", "Last 10 days"], ["month", "This month"],
] as const;

export type PerformanceFilters = {
  period: typeof periods[number][0] | "custom";
  start: string;
  end: string;
  mode: "all" | "paper" | "live";
  outcome: "all" | "wins" | "losses";
};

export const allPerformance: PerformanceFilters = { period: "all", start: "", end: "", mode: "all", outcome: "all" };
export const IST_OFFSET_MS = 330 * 60_000;
const DAY = 86_400_000;
export const istDate = (ms: number) => new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
const midnight = (day: string) => Date.parse(day + "T00:00:00+05:30");

export function rangeFor(filters: PerformanceFilters, today: string) {
  const { period, start, end } = filters;
  if (period === "custom") return { start, end };
  if (period === "all") return { start: "", end: "" };
  const first = period === "month" ? today.slice(0, 7) + "-01"
    : istDate(midnight(today) - (period === "10d" ? 9 : period === "7d" ? 6 : 0) * DAY);
  return { start: first, end: today };
}

export function validDay(day: string) {
  const stamp = Date.parse(day+"T00:00:00Z");
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0,10) === day;
}

export function rangeError(filters: PerformanceFilters, today: string) {
  if (filters.period !== "custom") return "";
  if (!filters.start || !filters.end) return "Choose both a start date and an end date.";
  if (!validDay(filters.start) || !validDay(filters.end)) return "Use valid dates in YYYY-MM-DD format.";
  if (filters.start > filters.end) return "End date must be on or after the start date.";
  if (filters.end > today) return "Select dates up to today in IST.";
  return "";
}

export function filterSummary(filters: PerformanceFilters) {
  const format = (day: string) => new Date(midnight(day)).toLocaleDateString("en-GB", {
    timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric",
  });
  const label = filters.period === "custom" ? [format(filters.start), format(filters.end)].join(" – ")
    : periods.find(([key]) => key === filters.period)?.[1];
  return [filters.period !== "all" && label, filters.mode === "live" && "Live", filters.mode === "paper" && "Paper",
    filters.outcome === "wins" && "Wins", filters.outcome === "losses" && "Losses"].filter(Boolean).join(" · ");
}

type Point = { time: string; algo_id: number; mode?: string; status: string; pnl_usd: number };
export function filterPerformance<T extends Point>(points: T[], algo: string, filters: PerformanceFilters, today: string) {
  const { start, end } = rangeFor(filters, today);
  const from = start ? midnight(start) : -Infinity;
  const until = end ? midnight(end) + DAY : Infinity;
  let total = 0;
  return points.filter(p => {
    if (algo && p.algo_id !== Number(algo)) return false;
    if (filters.mode !== "all" && p.mode !== filters.mode) return false;
    if (filters.outcome !== "all" && (p.status !== "closed" ||
        !(filters.outcome === "wins" ? p.pnl_usd > 0 : p.pnl_usd < 0))) return false;
    if (start || end) {
      const time = Date.parse(p.time);
      return time >= from && time < until;
    }
    return true;
  }).map(p => {
    if (["closed", "open", "paper"].includes(p.status)) total += Math.round(p.pnl_usd * 100);
    return { ...p, cumulative_pnl_usd: total / 100 };
  });
}
