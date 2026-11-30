import type { UserProfile } from "../../api/authApi";
import type { PremiumThreshold } from "../../api/backtestApi";

const BTC_PER_LOT = 0.001;

export function premiumPointsToUsd(points: number, lots: number) {
  return points * lots * BTC_PER_LOT;
}

export function legacyUsdThreshold(value: string | number, lots: number): PremiumThreshold {
  const points = Number(value) / premiumPointsToUsd(1, lots);
  return { unit: "points", value: String(Math.max(0.0001, Number(points.toFixed(4)))) };
}

export function profileThresholds(user?: UserProfile | null) {
  return {
    stop_loss: user?.default_stop_loss ?? { unit: "percent" as const, value: "50" },
    take_profit: user?.default_take_profit ?? { unit: "percent" as const, value: "50" },
  };
}

export function readThreshold(raw: unknown, lots: number): PremiumThreshold | undefined {
  if (!raw || typeof raw !== "object" || !("unit" in raw) || !("value" in raw)) return;
  if (typeof raw.value !== "number" && typeof raw.value !== "string") return;
  if (raw.unit === "points" || raw.unit === "percent") return { unit: raw.unit, value: String(raw.value) };
  if (raw.unit === "usd") return legacyUsdThreshold(raw.value, lots);
}

export function formatApproxThresholds({
  threshold,
  lotSize,
  entryPremiumPoints,
  isLoading,
  takeProfit,
  formatUsd,
}: {
  threshold: PremiumThreshold;
  lotSize: number;
  entryPremiumPoints?: number;
  isLoading?: boolean;
  takeProfit?: boolean;
  formatUsd: (usd: number) => string;
}): string {
  if (!Number.isSafeInteger(lotSize) || lotSize < 1) return "—";
  const nums = threshold.value
    .split(",")
    .map((part) => Number(part.trim()))
    .filter((v) => Number.isFinite(v) && v > 0);
  if (nums.length === 0) return "—";
  if (threshold.unit === "percent") {
    if (takeProfit && nums.some((v) => v > 100)) return "Max 100%";
    if (!(entryPremiumPoints && entryPremiumPoints > 0)) {
      return isLoading ? "Approx …" : "—";
    }
  }
  const sign = takeProfit ? "+" : "−";
  const formatted = nums.map((val) => {
    const pts = threshold.unit === "percent" ? (val * (entryPremiumPoints ?? 0)) / 100 : val;
    return `${sign}${formatUsd(premiumPointsToUsd(pts, lotSize))}`;
  });
  if (formatted.length === 1) return `Approx ${formatted[0]}`;
  if (formatted.length <= 3) return `Approx ${formatted.join(", ")}`;
  return `Approx ${formatted[0]} … ${formatted.at(-1)}`;
}
