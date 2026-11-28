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
  const lots = user?.default_lot_size ?? 100;
  return {
    stop_loss: user?.default_stop_loss ?? legacyUsdThreshold(user?.default_stop_loss_usd ?? "30", lots),
    take_profit: user?.default_take_profit ?? legacyUsdThreshold(user?.default_take_profit_usd ?? "30", lots),
  };
}

export function readThreshold(raw: unknown, lots: number): PremiumThreshold | undefined {
  if (!raw || typeof raw !== "object" || !("unit" in raw) || !("value" in raw)) return;
  if (typeof raw.value !== "number" && typeof raw.value !== "string") return;
  if (raw.unit === "points" || raw.unit === "percent") return { unit: raw.unit, value: String(raw.value) };
  if (raw.unit === "usd") return legacyUsdThreshold(raw.value, lots);
}
