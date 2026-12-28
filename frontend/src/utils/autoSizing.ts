/** Exact frontend mirror of backend `calculate_auto_straddle_lots` + `option_fee_per_btc`. */

const GST_ON_FEES = 0.18;
const OPTION_FEE_PREMIUM_CAP = 0.035;
const DEFAULT_OPTION_TAKER_FEE_RATE = 0.0001;
const DEFAULT_CONTRACT_VALUE = 0.001;

export function optionFeePerUnit(spot: number, premium: number, rate = DEFAULT_OPTION_TAKER_FEE_RATE): number {
  if (premium <= 0) return 0;
  const cap = premium * OPTION_FEE_PREMIUM_CAP;
  const fee = spot <= 0 ? cap : Math.min(spot * rate, cap);
  return fee * (1 + GST_ON_FEES);
}

export interface AutoSizeInput {
  capitalUsd: number;
  capitalPct: number;
  bufferPct: number;
  spot: number;
  ceMark: number;
  peMark: number;
  ceLev: number;
  peLev: number;
  contractValueCe?: number;
  contractValuePe?: number;
  normalizeEqualPremium: boolean;
  capitalCeilingUsd?: number | null;
  maxTotalLots?: number | null;
  slValue: number;
  slUnit: "percent" | "points" | "usd";
  maxSlRiskPct?: number | null;
}

export interface AutoSizeOutput {
  rawCapitalUsd: number;
  effectiveCapitalUsd: number;
  targetBudgetUsd: number;
  bufferReservedUsd: number;
  usableBudgetUsd: number;
  ceLots: number;
  peLots: number;
  totalLots: number;
  estMarginUsd: number;
  estRoundtripFeesUsd: number;
  estTotalReqUsd: number;
  combinedEntryPremUsd: number;
  combinedCreditUsd: number;
  estSlLossUsd: number;
  slRiskPctOfCapital: number;
  cappedBy: string[];
  warnings: string[];
}

function allocateTotal(
  total: number,
  ceMark: number,
  peMark: number,
  cvCe: number,
  cvPe: number,
  normalize: boolean,
): [number, number] {
  if (total < 2) return [0, 0];
  if (normalize && ceMark > 0 && peMark > 0) {
    const ceVal = ceMark * cvCe;
    const peVal = peMark * cvPe;
    const denom = ceVal + peVal;
    if (denom > 0) {
      const ceRaw = total * (peVal / denom);
      const ceLots = Math.max(1, Math.min(Math.round(ceRaw), total - 1));
      return [ceLots, total - ceLots];
    }
  }
  const leg = Math.floor(total / 2);
  return leg < 1 ? [0, 0] : [leg, leg];
}

function fmtUsd(value: number): string {
  return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function previewAutoStraddleLots(input: AutoSizeInput): AutoSizeOutput {
  const cvCe = input.contractValueCe && input.contractValueCe > 0 ? input.contractValueCe : DEFAULT_CONTRACT_VALUE;
  const cvPe = input.contractValuePe && input.contractValuePe > 0 ? input.contractValuePe : cvCe;
  const rawCap = Number.isFinite(input.capitalUsd) ? Math.max(0, input.capitalUsd) : 0;
  const pct = Math.max(0, Math.min(100, input.capitalPct || 0));
  const bufPct = Math.max(0, Math.min(50, input.bufferPct ?? 5));
  const levCe = Math.max(1, Math.floor(input.ceLev || 1));
  const levPe = Math.max(1, Math.floor(input.peLev || 1));
  const ceM = Math.max(0, input.ceMark || 0);
  const peM = Math.max(0, input.peMark || 0);
  const sp = Math.max(0, input.spot || 0);

  const cappedBy: string[] = [];
  const warnings: string[] = [];

  let effCap = rawCap;
  if (input.capitalCeilingUsd && input.capitalCeilingUsd > 0 && effCap > input.capitalCeilingUsd) {
    effCap = input.capitalCeilingUsd;
    cappedBy.push("capital ceiling");
  }

  const targetBudget = effCap * (pct / 100);
  const bufferReserved = targetBudget * (bufPct / 100);
  const usableBudget = Math.max(0, targetBudget - bufferReserved);

  if (sp <= 0 || usableBudget <= 0) {
    warnings.push(sp <= 0 ? "Waiting for live spot price…" : "Usable budget is $0 after allocation and buffer.");
    return {
      rawCapitalUsd: rawCap,
      effectiveCapitalUsd: effCap,
      targetBudgetUsd: targetBudget,
      bufferReservedUsd: bufferReserved,
      usableBudgetUsd: usableBudget,
      ceLots: 0,
      peLots: 0,
      totalLots: 0,
      estMarginUsd: 0,
      estRoundtripFeesUsd: 0,
      estTotalReqUsd: 0,
      combinedEntryPremUsd: ceM + peM,
      combinedCreditUsd: 0,
      estSlLossUsd: 0,
      slRiskPctOfCapital: 0,
      cappedBy,
      warnings,
    };
  }

  const ceMargUnit = cvCe * (sp / levCe);
  const peMargUnit = cvPe * (sp / levPe);
  const ceFeeUnit = cvCe * (2 * optionFeePerUnit(sp, ceM));
  const peFeeUnit = cvPe * (2 * optionFeePerUnit(sp, peM));
  const ceCostUnit = ceMargUnit + ceFeeUnit;
  const peCostUnit = peMargUnit + peFeeUnit;

  const costOf = (c: number, p: number) => {
    const m = c * ceMargUnit + p * peMargUnit;
    const f = c * ceFeeUnit + p * peFeeUnit;
    return { m, f, total: m + f };
  };
  const creditOf = (c: number, p: number) => c * cvCe * ceM + p * cvPe * peM;
  const slLossOf = (c: number, p: number) => {
    if (c <= 0 || p <= 0) return 0;
    const val = Math.max(0, input.slValue || 0);
    if (input.slUnit === "percent") return creditOf(c, p) * (val / 100);
    if (input.slUnit === "points") return val * ((c * cvCe + p * cvPe) / 2);
    return val;
  };

  const useNorm = Boolean(input.normalizeEqualPremium && ceM > 0 && peM > 0);
  let ceLots = 0;
  let peLots = 0;
  if (useNorm) {
    const ceVal = ceM * cvCe;
    const peVal = peM * cvPe;
    const denom = ceVal + peVal;
    const wCe = peVal / denom;
    const wPe = ceVal / denom;
    const weighted = wCe * ceCostUnit + wPe * peCostUnit;
    let estTotal = weighted > 0 ? Math.floor(usableBudget / weighted) : 0;
    [ceLots, peLots] = allocateTotal(estTotal, ceM, peM, cvCe, cvPe, true);
    while (ceLots > 0 && peLots > 0 && costOf(ceLots, peLots).total > usableBudget + 1e-9) {
      estTotal -= 1;
      [ceLots, peLots] = allocateTotal(estTotal, ceM, peM, cvCe, cvPe, true);
    }
  } else {
    const pairCost = ceCostUnit + peCostUnit;
    const leg = pairCost > 0 ? Math.floor(usableBudget / pairCost) : 0;
    ceLots = peLots = Math.max(0, leg);
  }

  if (input.maxTotalLots && input.maxTotalLots >= 2 && ceLots + peLots > input.maxTotalLots) {
    [ceLots, peLots] = allocateTotal(Math.floor(input.maxTotalLots), ceM, peM, cvCe, cvPe, useNorm);
    cappedBy.push("max total lots");
  }

  if (input.maxSlRiskPct && input.maxSlRiskPct > 0 && ceLots > 0 && peLots > 0) {
    const allowedSl = effCap * (input.maxSlRiskPct / 100);
    const curSl = slLossOf(ceLots, peLots);
    if (curSl > allowedSl + 1e-9) {
      if (input.slUnit === "percent" || input.slUnit === "points") {
        const ratio = curSl > 0 ? allowedSl / curSl : 0;
        if (useNorm) {
          let targetTotal = Math.floor((ceLots + peLots) * ratio);
          [ceLots, peLots] = allocateTotal(targetTotal, ceM, peM, cvCe, cvPe, true);
          while (ceLots > 0 && peLots > 0 && slLossOf(ceLots, peLots) > allowedSl + 1e-9) {
            targetTotal -= 1;
            [ceLots, peLots] = allocateTotal(targetTotal, ceM, peM, cvCe, cvPe, true);
          }
        } else {
          const targetLeg = Math.max(0, Math.floor(ceLots * ratio));
          ceLots = peLots = targetLeg;
          while (ceLots > 0 && slLossOf(ceLots, peLots) > allowedSl + 1e-9) {
            ceLots -= 1;
            peLots -= 1;
          }
        }
        cappedBy.push("max SL risk");
      } else {
        warnings.push(`Fixed SL ($${fmtUsd(curSl)}) exceeds max SL risk ${input.maxSlRiskPct}% ($${fmtUsd(allowedSl)}).`);
      }
    }
  }

  if (ceLots < 1 || peLots < 1) {
    ceLots = 0;
    peLots = 0;
    warnings.push(`Insufficient usable budget ($${fmtUsd(usableBudget)}) for 1 CE + 1 PE lot after ${bufPct}% buffer & round-trip fees.`);
  }

  const c = costOf(ceLots, peLots);
  const credit = creditOf(ceLots, peLots);
  const slLoss = slLossOf(ceLots, peLots);
  const slRiskPct = effCap > 0 ? (slLoss / effCap) * 100 : 0;

  if (ceLots > 0 && peLots > 0 && slRiskPct > 25 && !cappedBy.includes("max SL risk")) {
    warnings.push(`Est. SL loss ($${fmtUsd(slLoss)}) is ${slRiskPct.toFixed(1)}% of capital ($${fmtUsd(effCap)}).`);
  }

  return {
    rawCapitalUsd: rawCap,
    effectiveCapitalUsd: effCap,
    targetBudgetUsd: targetBudget,
    bufferReservedUsd: bufferReserved,
    usableBudgetUsd: usableBudget,
    ceLots,
    peLots,
    totalLots: ceLots + peLots,
    estMarginUsd: c.m,
    estRoundtripFeesUsd: c.f,
    estTotalReqUsd: c.total,
    combinedEntryPremUsd: ceM + peM,
    combinedCreditUsd: credit,
    estSlLossUsd: slLoss,
    slRiskPctOfCapital: slRiskPct,
    cappedBy,
    warnings,
  };
}
