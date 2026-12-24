import type { OptionPreviewChainRow, OptionPreviewLeg, OptionsPreviewResponse } from "../api/algoApi";
import type { SelectOption } from "../components/ui/CustomSelect";

export type MoneynessBase = "atm" | "otm" | "itm";

export const MONEYNESS_STEPS = [1, 2, 3, 4, 5] as const;

export const MONEYNESS_TYPE_OPTIONS: SelectOption[] = [
  { value: "atm", label: "ATM" },
  { value: "otm", label: "OTM" },
  { value: "itm", label: "ITM" },
];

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

export function buildMoneynessValue(base: MoneynessBase, step: number): string {
  if (base === "atm") {
    if (step === 0) return "atm";
    return step > 0 ? `atm+${step}` : `atm${step}`;
  }
  const safeStep = Math.max(1, Math.min(5, Math.abs(step) || 1));
  return `${base}+${safeStep}`;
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
  return hasChain ? `${fallback} · unavailable on chain` : fallback;
}

export function buildLegOffsetOptions(
  base: MoneynessBase,
  isCall: boolean,
  preview?: OptionsPreviewResponse,
): SelectOption[] {
  const chain = preview?.chain;
  const atmStrike = preview?.atm?.strike ?? null;
  const spot = preview?.spot_usd ?? null;
  const hasChain = Boolean(chain?.length && atmStrike != null && spot != null);

  const opt = (step: number, label: string, fallback: string): SelectOption => {
    const token = buildMoneynessValue(base, step);
    return {
      value: String(step),
      label,
      description: legHint(resolveLegFromChain(chain, atmStrike, spot, token, isCall), fallback, hasChain),
    };
  };

  if (base === "atm") {
    return [
      opt(0, "+0", "Nearest strike"),
      ...MONEYNESS_STEPS.map((s) => opt(s, `+${s}`, `${s} ${s === 1 ? "strike" : "strikes"} above ATM`)),
      ...MONEYNESS_STEPS.map((s) => opt(-s, `-${s}`, `${s} ${s === 1 ? "strike" : "strikes"} below ATM`)),
    ];
  }

  const dir = (base === "otm") === isCall ? "above" : "below";
  return MONEYNESS_STEPS.map((s) =>
    opt(s, `+${s}`, `${s} ${s === 1 ? "strike" : "strikes"} ${dir} spot`),
  );
}
