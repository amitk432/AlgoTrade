import type { OptionPreviewChainRow, OptionPreviewLeg, OptionsPreviewResponse } from "../api/algoApi";
import type { SelectOption } from "../components/ui/CustomSelect";

export type MoneynessBase = "atm" | "otm" | "itm";

export const MONEYNESS_STEPS = [1, 2, 3, 4, 5] as const;

export function normalizeMoneyness(mode?: string | null): string {
  const raw = (mode ?? "atm").trim().toLowerCase();
  if (raw === "atm+0" || raw === "atm-0" || raw === "") return "atm";
  if (raw === "otm") return "otm+1";
  if (raw === "itm") return "itm+1";
  return raw;
}

export function formatMoneyness(mode?: string | null): string {
  const norm = normalizeMoneyness(mode);
  if (norm === "atm") return "ATM";
  return norm.toUpperCase();
}

export function parseMoneyness(mode?: string | null): { base: MoneynessBase; step: number } {
  const norm = normalizeMoneyness(mode);
  if (norm === "atm") return { base: "atm", step: 0 };
  const m = norm.match(/^(atm|otm|itm)([+-])([0-5])$/);
  if (!m) return { base: "atm", step: 0 };
  const base = m[1] as MoneynessBase;
  const step = Number(m[3]);
  if (step === 0) return { base: "atm", step: 0 };
  return { base, step: m[2] === "-" ? -step : step };
}

/**
 * Mirrors `backend/app/services/option_moneyness.py:select_leg_strike` 1:1
 * so dropdown hints, lot-balance preview, and live strategy notice match execution.
 */
export function resolveLegFromChain(
  chain: OptionPreviewChainRow[] | undefined,
  atmStrike: number | null | undefined,
  spot: number | null | undefined,
  mode: string | null | undefined,
  isCall: boolean,
): OptionPreviewLeg | null {
  if (!chain?.length || atmStrike == null || spot == null || spot <= 0) return null;
  const rowsWithLeg = chain.filter((r) => (isCall ? r.call : r.put) != null);
  if (!rowsWithLeg.length) return null;

  const { base, step } = parseMoneyness(mode);
  const pickLeg = (row: OptionPreviewChainRow | undefined) => (row ? (isCall ? row.call : row.put) : null);

  if (base === "atm" && step === 0) {
    return pickLeg(rowsWithLeg.find((r) => r.strike === atmStrike));
  }

  const sortedAsc = [...rowsWithLeg].sort((a, b) => a.strike - b.strike);
  if (base === "atm") {
    if (step > 0) {
      const above = sortedAsc.filter((r) => r.strike > atmStrike);
      return pickLeg(above[step - 1]);
    }
    const below = sortedAsc.filter((r) => r.strike < atmStrike).reverse();
    return pickLeg(below[Math.abs(step) - 1]);
  }

  const isAbove = (base === "otm") === isCall;
  const candidates = isAbove
    ? sortedAsc.filter((r) => r.strike > spot && r.strike !== atmStrike)
    : sortedAsc.filter((r) => r.strike < spot && r.strike !== atmStrike).reverse();
  return pickLeg(candidates[Math.abs(step) - 1]);
}

/** Mirrors `backend/app/services/lot_balancer.py:split_total_lots`: both legs carry equal premium. Null until it can be worked out. */
export function splitTotalLots(total: number, cePremium: number, pePremium: number): { ce: number; pe: number } | null {
  if (!(total >= 2) || !(cePremium > 0) || !(pePremium > 0)) return null;
  const ce = Math.max(1, Math.min(Math.round((total * pePremium) / (cePremium + pePremium)), total - 1));
  return { ce, pe: total - ce };
}

export function formatLegLivePrice(leg: OptionPreviewLeg | null): string {
  if (!leg) return "Strike unavailable on current chain";
  const strikeStr = `$${leg.strike_price.toLocaleString("en-US")}`;
  const markStr = Number.isFinite(leg.mark_price) ? `$${leg.mark_price.toFixed(2)}` : "—";
  const deltaStr = leg.delta != null ? ` · Δ ${leg.delta.toFixed(2)}` : "";
  return `${strikeStr} · Mark ${markStr}${deltaStr}`;
}

function legOption(
  value: string,
  label: string,
  group: string,
  fallback: string,
  isCall: boolean,
  preview?: OptionsPreviewResponse,
): SelectOption {
  const chain = preview?.chain;
  const atmStrike = preview?.atm?.strike ?? null;
  const spot = preview?.spot_usd ?? null;
  const hasChain = Boolean(chain?.length && atmStrike != null && spot != null);
  const leg = resolveLegFromChain(chain, atmStrike, spot, value, isCall);
  const liveLabel = leg && Number.isFinite(leg.mark_price)
    ? `${label}  ($${leg.mark_price.toFixed(2)})`
    : label;
  const description = leg
    ? formatLegLivePrice(leg)
    : hasChain
      ? `${fallback} · unavailable on chain`
      : fallback;
  return { value, label: liveLabel, group, description };
}

/**
 * Single dropdown per leg with ATM, 5 ITM options (ITM+1..ITM+5), and 5 OTM options (OTM+1..OTM+5).
 * Preserves any legacy `atm±N` saved on an existing strategy so editing never drops its value.
 */
export function buildLegMoneynessOptions(
  isCall: boolean,
  preview?: OptionsPreviewResponse,
  currentValue?: string | null,
): SelectOption[] {
  const options: SelectOption[] = [
    legOption("atm", "ATM", "At the money", "Nearest strike to spot", isCall, preview),
  ];

  const itmDir = isCall ? "below" : "above";
  for (const s of MONEYNESS_STEPS) {
    options.push(
      legOption(`itm+${s}`, `ITM+${s}`, "In the money (ITM)", `${s} ${s === 1 ? "strike" : "strikes"} ${itmDir} spot`, isCall, preview),
    );
  }

  const otmDir = isCall ? "above" : "below";
  for (const s of MONEYNESS_STEPS) {
    options.push(
      legOption(`otm+${s}`, `OTM+${s}`, "Out of the money (OTM)", `${s} ${s === 1 ? "strike" : "strikes"} ${otmDir} spot`, isCall, preview),
    );
  }

  const norm = normalizeMoneyness(currentValue);
  if (/^atm[+-][1-5]$/.test(norm)) {
    options.push(
      legOption(norm, formatMoneyness(norm), "Legacy ATM offset", "Existing strategy offset", isCall, preview),
    );
  }

  return options;
}
