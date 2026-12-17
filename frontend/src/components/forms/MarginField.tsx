import type { StraddleAsset } from "../backtesting/straddleAsset";

export const DEFAULT_LEVERAGE = "50";

/** Short-straddle margin at a chosen leverage: both legs' underlying notional ÷ leverage (display only). */
export function marginRequiredUsd(spotUsd: number | null | undefined, lots: number, leverage: number, asset: StraddleAsset) {
  if (!spotUsd || !(lots > 0) || !(leverage > 0)) return null;
  return (2 * lots * asset.unitsPerLot * spotUsd) / leverage;
}

export function MarginField({
  value, onChange, spotUsd, lots, capitalUsd, asset, formatUsd,
}: {
  value: string;
  onChange: (v: string) => void;
  spotUsd: number | null | undefined;
  lots: number;
  capitalUsd: number;
  asset: StraddleAsset;
  formatUsd: (usd: number) => string;
}) {
  const margin = marginRequiredUsd(spotUsd, lots, Number(value), asset);
  return (
    <div className="replay-pair">
      <label>
        Margin (leverage x)
        <input name="leverage" type="number" value={value} onChange={(e) => onChange(e.target.value)} min="1" max="200" step="1" required />
      </label>
      <p className="hint bt-margin" role="status">
        {margin == null
          ? "Margin needs the live spot price…"
          : <>Margin needed ≈ <strong>{formatUsd(margin)}</strong> (2 legs × {(lots * asset.unitsPerLot).toLocaleString()} {asset.unit} × spot ÷ {value}x)
            {capitalUsd < margin && <span className="loss"> · exceeds capital</span>}</>}
      </p>
    </div>
  );
}
