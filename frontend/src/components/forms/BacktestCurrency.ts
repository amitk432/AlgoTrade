import { createContext, useContext } from "react";

export const BacktestExchangeRate = createContext(85);
const dollars = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});
const rupees = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
});

export function useBacktestCurrency() {
  const rate = useContext(BacktestExchangeRate);
  const usdFromInr = (amount: number) => dollars.format(amount / rate);
  return {
    rate,
    usd: (amount: number) => dollars.format(amount),
    usdFromInr,
    inrFromUsd: (amount: number) => rupees.format(amount * rate),
    both: (amount: number) =>
      rupees.format(amount) + " / " + usdFromInr(amount),
  };
}
