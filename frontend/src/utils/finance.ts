/** Shared frontend financial formatting and unit helpers. */

export const BTC_OPTION_CONTRACT_VALUE = 0.001;
/** Same fixed rate the backend uses (finance_math.INR_PER_USD); change both together. */
export const INR_PER_USD = 85;

const MONEY_FORMAT = {
  USD: new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  INR: new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), // lakh grouping
};

/** Display formatting only (never feed the result back into calculations). Missing/invalid -> "—";
 *  negatives use a true minus sign; values that round to zero are shown unsigned ("$0.00", not "-$0.00"). */
export function formatMoney(
  value: number | null | undefined,
  currency: "USD" | "INR" = "USD",
  inrPerUsd = INR_PER_USD,
  signed = false,
): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const converted = currency === "INR" ? value * inrPerUsd : value;
  const rounded = Math.round(converted * 100) / 100;
  const abs = MONEY_FORMAT[currency].format(Math.abs(rounded));
  const sym = currency === "INR" ? "₹" : "$";
  if (rounded < 0) return `\u2212${sym}${abs}`;
  if (signed && rounded > 0) return `+${sym}${abs}`;
  return `${sym}${abs}`;
}

export function optionPointsToUsd(points: number, lots: number, contractValue = BTC_OPTION_CONTRACT_VALUE): number {
  return points * lots * contractValue;
}
