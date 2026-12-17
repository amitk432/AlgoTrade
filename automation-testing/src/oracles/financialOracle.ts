/**
 * Pure TypeScript Independent Financial Calculation Oracle for Delta Research.
 *
 * Intentionally shares zero imports with production backend/frontend math code.
 * Uses integer-scaled Decimal arithmetic (`BigInt` scaled by 1e12 where exact decimal
 * comparison is required) and pure IEEE-754 formulas matching PRD.md & Delta Exchange India specs.
 */

export const BTC_OPTION_CONTRACT_VALUE = 0.001;
export const XAUT_OPTION_CONTRACT_VALUE = 0.001;
export const GST_ON_FEES = 0.18;
export const OPTION_FEE_PREMIUM_CAP = 0.035;
export const DEFAULT_OPTION_TAKER_FEE_RATE = 0.0001;
export const INR_PER_USD = 85.0;

/** Exact decimal scaling helper (12 decimal places) so binary floats never leak rounding error into fee oracles. */
const SCALE = 1_000_000_000_000n;

function toScaled(decStr: string | number): bigint {
  const raw = String(decStr).trim();
  const neg = raw.startsWith("-");
  const clean = neg ? raw.slice(1) : raw;
  const [intPart, fracPart = ""] = clean.split(".");
  const padded = (fracPart + "000000000000").slice(0, 12);
  const val = BigInt(intPart || "0") * SCALE + BigInt(padded);
  return neg ? -val : val;
}

export function fromScaled(val: bigint, dp = 12): number {
  const str = formatScaled(val, dp);
  return Number(str);
}

export function formatScaled(val: bigint, maxDp = 12): string {
  const neg = val < 0n;
  const abs = neg ? -val : val;
  const intPart = abs / SCALE;
  const fracPart = String(abs % SCALE).padStart(12, "0").slice(0, maxDp).replace(/0+$/, "");
  const sign = neg ? "-" : "";
  return fracPart ? `${sign}${intPart}.${fracPart}` : `${sign}${intPart}`;
}

export function decimalOptionFeePerBtc(spotStr: string, premiumStr: string, rateStr = "0.0001"): string {
  const spot = toScaled(spotStr);
  const premium = toScaled(premiumStr);
  const rate = toScaled(rateStr);
  if (premium <= 0n) return "0";

  const cap = (premium * toScaled("0.035")) / SCALE;
  const notionalFee = (spot * rate) / SCALE;
  const baseFee = spot <= 0n ? cap : notionalFee < cap ? notionalFee : cap;
  const withGst = (baseFee * toScaled("1.18")) / SCALE;
  return formatScaled(withGst, 12);
}

export function oracleOptionFeePerBtc(spot: number, premium: number, rate = DEFAULT_OPTION_TAKER_FEE_RATE): number {
  if (premium <= 0) return 0;
  const cap = premium * OPTION_FEE_PREMIUM_CAP;
  const fee = spot <= 0 ? cap : Math.min(spot * rate, cap);
  return Number((fee * (1 + GST_ON_FEES)).toFixed(10));
}

export function oracleOptionExitPrice(
  side: "long" | "short",
  markPrice: number,
  bestBid: number | null | undefined,
  bestAsk: number | null | undefined,
): number {
  if (side === "long") {
    return bestBid && bestBid > 0 ? bestBid : markPrice;
  }
  return bestAsk && bestAsk > 0 ? bestAsk : markPrice;
}

export function oracleOptionUpnlUsd(
  side: "long" | "short",
  size: number,
  entryPrice: number,
  exitPrice: number,
  contractValue = BTC_OPTION_CONTRACT_VALUE,
): number {
  const signed = side === "long" ? Math.abs(size) : -Math.abs(size);
  return Math.round((exitPrice - entryPrice) * signed * contractValue * 10_000) / 10_000;
}

export function oracleAlgoSlTpUsd(
  unit: "percent" | "points" | "usd",
  value: number,
  legs: { entryPrice: number; lots: number }[],
  lotsFallback = 100,
): number {
  if (unit === "percent") {
    if (legs.length === 0) return value;
    const sum = legs.reduce(
      (acc, leg) => acc + leg.entryPrice * (value / 100) * (leg.lots || lotsFallback) * BTC_OPTION_CONTRACT_VALUE,
      0,
    );
    return Math.round(sum * 10_000) / 10_000;
  }
  if (unit === "points") {
    const avgLots =
      legs.length > 0 ? legs.reduce((acc, leg) => acc + (leg.lots || lotsFallback), 0) / legs.length : lotsFallback;
    return Math.round(value * avgLots * BTC_OPTION_CONTRACT_VALUE * 10_000) / 10_000;
  }
  return Math.round(value * 10_000) / 10_000;
}

/**
 * Verifies the user-requested peak-based trailing SL + Fee-adjusted Breakeven logic:
 * - Initial SL calculated on Combined Entry Premium
 * - Breakeven point = Fee + Defined Buffer (e.g. $3.50 fee + $1.00 = $4.50) when gross profit >= breakevenActivation
 * - Trailing operates on Peak Gross Profit * (1 - offsetPct) and disables Breakeven once trailing floor overtakes breakeven!
 */
export function oracleTrailingAndBreakevenFloor(opts: {
  trailingEnabled: boolean;
  trailingActivateUsd: number;
  trailingOffsetPctOfPeak: number;
  breakevenEnabled: boolean;
  breakevenActivateUsd: number;
  breakevenFloorWithFeeUsd: number;
  peakGrossPnlUsd: number;
  prevFloorUsd: number | null;
}): {
  floorUsd: number | null;
  trailingActive: boolean;
  breakevenSuperseded: boolean;
} {
  const candidates: number[] = [];
  if (opts.prevFloorUsd !== null) candidates.push(opts.prevFloorUsd);

  const breakevenReached = opts.breakevenEnabled && opts.peakGrossPnlUsd >= opts.breakevenActivateUsd;
  if (breakevenReached) {
    candidates.push(opts.breakevenFloorWithFeeUsd);
  }

  const trailingActive = opts.trailingEnabled && opts.peakGrossPnlUsd >= opts.trailingActivateUsd;
  let trailCandidate: number | null = null;
  if (trailingActive) {
    trailCandidate = opts.peakGrossPnlUsd * (1 - opts.trailingOffsetPctOfPeak / 100);
    candidates.push(trailCandidate);
  }

  if (candidates.length === 0) {
    return { floorUsd: null, trailingActive: false, breakevenSuperseded: false };
  }
  const floorUsd = Math.round(Math.max(...candidates) * 10_000) / 10_000;
  const breakevenSuperseded =
    trailingActive &&
    trailCandidate !== null &&
    (!breakevenReached || trailCandidate >= opts.breakevenFloorWithFeeUsd);

  return { floorUsd, trailingActive, breakevenSuperseded };
}

export function oraclePortfolioMetrics(pnls: number[], initialCapital: number): {
  netPnl: number;
  roiPct: number;
  winRatePct: number;
  profitFactor: number;
  maxDrawdownPct: number;
} {
  if (pnls.length === 0) {
    return { netPnl: 0, roiPct: 0, winRatePct: 0, profitFactor: 0, maxDrawdownPct: 0 };
  }
  const net = pnls.reduce((a, b) => a + b, 0);
  const wins = pnls.filter((p) => p > 0);
  const losses = pnls.filter((p) => p < 0).map((p) => Math.abs(p));
  const winRate = (wins.length / pnls.length) * 100;
  const lossSum = losses.reduce((a, b) => a + b, 0);
  const winSum = wins.reduce((a, b) => a + b, 0);
  const profitFactor = lossSum > 0 ? winSum / lossSum : winSum > 0 ? Number.POSITIVE_INFINITY : 0;

  let eq = initialCapital;
  let peak = initialCapital;
  let maxDd = 0;
  for (const p of pnls) {
    eq += p;
    if (eq > peak) peak = eq;
    if (peak > 0) {
      const dd = ((peak - eq) / peak) * 100;
      if (dd > maxDd) maxDd = dd;
    }
  }
  return {
    netPnl: Math.round(net * 100) / 100,
    roiPct: initialCapital > 0 ? Math.round((net / initialCapital) * 10_000) / 100 : 0,
    winRatePct: Math.round(winRate * 100) / 100,
    profitFactor: Number.isFinite(profitFactor) ? Math.round(profitFactor * 100) / 100 : profitFactor,
    maxDrawdownPct: Math.round(maxDd * 100) / 100,
  };
}
