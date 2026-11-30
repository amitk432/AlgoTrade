/** Shared frontend financial formatting and unit helpers. */

export const BTC_OPTION_CONTRACT_VALUE = 0.001;

export function formatMoney(
  value: number | null | undefined,
  currency: "USD" | "INR" = "USD",
  inrPerUsd = 85,
  signed = false,
): string {
  if (value == null || Number.isNaN(value)) return "—";
  const converted = currency === "INR" ? value * inrPerUsd : value;
  const abs = Math.abs(converted).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const sym = currency === "INR" ? "₹" : "$";
  if (converted < 0) return `-${sym}${abs}`;
  if (signed && converted > 0) return `+${sym}${abs}`;
  return `${sym}${abs}`;
}

export function optionPointsToUsd(points: number, lots: number, contractValue = BTC_OPTION_CONTRACT_VALUE): number {
  return points * lots * contractValue;
}
