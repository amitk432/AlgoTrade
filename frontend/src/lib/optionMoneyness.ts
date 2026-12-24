import type { OptionPreviewChainRow, OptionPreviewLeg, OptionsPreviewResponse } from "../api/algoApi";
import type { SelectOption } from "../components/ui/CustomSelect";

export const MONEYNESS_STEPS = [1, 2, 3, 4, 5] as const;

export function normalizeMoneyness(mode?: string | null): string {
  const raw = (mode ?? "atm").trim().toLowerCase();
  if (raw === "otm") return "otm+1";
  if (raw === "itm") return "itm+1";
  return raw || "atm";
}

export function formatMoneyness(mode?: string | null): string {
  const norm = normalizeMoneyness(mode);
  if (norm === "atm") return "ATM";
  return norm.toUpperCase();
}

export function parseMoneyness(mode?: string | null): { base: "atm" | "otm" | "itm"; step: number } {
  const norm = normalizeMoneyness(mode);
  if (norm === "atm") return { base: "atm", step: 0 };
  const m = norm.match(/^(atm|otm|itm)([+-])([1-5])$/);
  if (!m) return { base: "atm", step: 0 };
  const base = m[1] as "atm" | "otm" | "itm";
  const step = Number(m[3]);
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

function legHint(leg: OptionPreviewLeg | null, fallback: string, hasChain: boolean): string {
  if (leg) {
    const strikeStr = leg.strike_price.toLocaleString("en-US");
    const markStr = Number.isFinite(leg.mark_price) ? `$${leg.mark_price.toFixed(2)}` : "—";
    const deltaStr = leg.delta != null ? ` · Δ ${leg.delta.toFixed(2)}` : "";
    return `${fallback} · $${strikeStr} (${markStr}${deltaStr})`;
  }
  return hasChain ? `${fallback} · unavailable on current chain` : fallback;
}

export function buildLegMoneynessOptions(
  isCall: boolean,
  preview?: OptionsPreviewResponse,
): SelectOption[] {
  const chain = preview?.chain;
  const atmStrike = preview?.atm?.strike ?? null;
  const spot = preview?.spot_usd ?? null;
  const hasChain = Boolean(chain?.length && atmStrike != null && spot != null);
  const opt = (value: string, label: string, group: string, fallback: string): SelectOption => ({
    value,
    label,
    group,
    description: legHint(resolveLegFromChain(chain, atmStrike, spot, value, isCall), fallback, hasChain),
  });

  const options: SelectOption[] = [
    opt("atm", "ATM", "At the money", "Nearest strike to spot"),
  ];

  for (const s of MONEYNESS_STEPS) {
    options.push(opt(`atm+${s}`, `ATM+${s}`, "ATM strike offset", `${s} ${s === 1 ? "strike" : "strikes"} above ATM`));
  }
  for (const s of MONEYNESS_STEPS) {
    options.push(opt(`atm-${s}`, `ATM-${s}`, "ATM strike offset", `${s} ${s === 1 ? "strike" : "strikes"} below ATM`));
  }
  for (const s of MONEYNESS_STEPS) {
    const dir = isCall ? "above" : "below";
    options.push(opt(`otm+${s}`, `OTM+${s}`, "Out of the money (OTM)", `${s} ${s === 1 ? "strike" : "strikes"} ${dir} spot`));
  }
  for (const s of MONEYNESS_STEPS) {
    const dir = isCall ? "below" : "above";
    options.push(opt(`itm+${s}`, `ITM+${s}`, "In the money (ITM)", `${s} ${s === 1 ? "strike" : "strikes"} ${dir} spot`));
  }
  return options;
}
