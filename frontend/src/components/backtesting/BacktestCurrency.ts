import { createContext, useContext } from "react";

export type Currency = "INR" | "USD";
import { INR_PER_USD } from "../../utils/finance";
export { INR_PER_USD };
export const BacktestDisplayCurrency = createContext<Currency>("USD");

export function convertBacktestAmount(amount: number, from: Currency, to: Currency) {
  if (from === to) return amount;
  return from === "USD" ? amount * INR_PER_USD : amount / INR_PER_USD;
}

const formatters = Object.fromEntries((["INR", "USD"] as const).map((currency) => {
  const locale = currency === "INR" ? "en-IN" : "en-US";
  const format = (options: Intl.NumberFormatOptions) =>
    new Intl.NumberFormat(locale, { style: "currency", currency, ...options }).format;
  return [currency, {
    money: format({ minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    threshold: format({ minimumFractionDigits: 2, maximumFractionDigits: 4 }),
    signed: format({ minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: "exceptZero" }),
    compact: format({ notation: "compact", minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  }];
}));

export function backtestCurrency(currency: Currency) {
  const format = formatters[currency];
  const amount = (value: number, from: Currency) => convertBacktestAmount(value, from, currency);
  return {
    currency,
    fromUsd: (value: number) => format.money(amount(value, "USD")),
    thresholdFromUsd: (value: string | number | null | undefined) =>
      value == null ? "Unavailable" : format.threshold(amount(Number(value), "USD")),
    fromInr: (value: number, signed = false) =>
      (signed ? format.signed : format.money)(amount(value, "INR")),
    compactInr: (value: number) => format.compact(amount(value, "INR")),
  };
}

export function useBacktestCurrency() {
  return backtestCurrency(useContext(BacktestDisplayCurrency));
}
