import { CustomSelect } from "../ui/CustomSelect";
import { Panel, Pill } from "../../design/Glass";
import "../../design/pages/backtest.css";

/** Breakeven & trailing-stop settings shared by the BTC and Gold straddle backtests. */
export interface StopSettings {
  breakevenEnabled: boolean;
  breakevenActivationUsd: string;
  breakevenUnit: "usd" | "percent";
  breakevenBufferUsd: string;
  trailingEnabled: boolean;
  trailingActivationUsd: string;
  trailingActivationUnit: "usd" | "percent";
  trailingOffsetUsd: string;
  trailingOffsetUnit: "usd" | "percent";
  disableTpOnTrailing: boolean;
}

export const DEFAULT_STOPS: StopSettings = {
  breakevenEnabled: false,
  breakevenActivationUsd: "30",
  breakevenUnit: "percent",
  breakevenBufferUsd: "1",
  trailingEnabled: false,
  trailingActivationUsd: "30",
  trailingActivationUnit: "percent",
  trailingOffsetUsd: "30",
  trailingOffsetUnit: "percent",
  disableTpOnTrailing: false,
};

/** First validation problem with the enabled stops, or "" when they are usable. */
export function stopsError(s: StopSettings): string {
  if (s.breakevenEnabled) {
    const act = Number(s.breakevenActivationUsd);
    const buf = Number(s.breakevenBufferUsd);
    if (!Number.isFinite(act) || act < 0 || !Number.isFinite(buf) || buf < 0) {
      return "Breakeven activation and profit buffer must be 0 or greater.";
    }
    if (s.breakevenUnit === "percent" && act > 100) return "Breakeven activation percentage cannot exceed 100% of TP.";
  }
  if (s.trailingEnabled) {
    const act = Number(s.trailingActivationUsd);
    const off = Number(s.trailingOffsetUsd);
    if (!Number.isFinite(act) || act < 0) return "Trailing activation must be 0 or greater.";
    if (s.trailingActivationUnit === "percent" && act > 100) return "Trailing activation percentage cannot exceed 100% of TP.";
    if (!Number.isFinite(off) || off <= 0) return "Trailing offset must be greater than 0.";
    if (s.trailingOffsetUnit === "percent" && off > 100) return "Trailing offset percentage from peak cannot exceed 100%.";
  }
  return "";
}

export function StraddleStopsPanel({ value: s, onChange }: { value: StopSettings; onChange: (patch: Partial<StopSettings>) => void }) {
  const armed = Number(s.breakevenEnabled) + Number(s.trailingEnabled);
  return (
    <Panel
      id="straddle-stops-heading"
      className="bt-stops"
      title="Breakeven & trailing stops"
      subtitle="Optional stops that lock in profit once the straddle moves your way"
      action={<Pill tone={armed ? "accent" : "neutral"}>{armed ? `${armed} armed` : "Off"}</Pill>}
    >
      <div className="bt-stops-grid">
        <div className={s.breakevenEnabled ? "bt-stop is-on" : "bt-stop"}>
          <label className="bt-check">
            <input type="checkbox" checked={s.breakevenEnabled} onChange={(e) => onChange({ breakevenEnabled: e.target.checked })} />
            <span><strong>Enable Breakeven SL</strong> (Fees + Profit Buffer)</span>
          </label>
          {s.breakevenEnabled && (
            <div className="replay-pair">
              <label>
                Breakeven Activation ({s.breakevenUnit === "percent" ? "% of TP" : "USD"})
                <div className="input-unit-row">
                  <input type="number" min="0" max={s.breakevenUnit === "percent" ? 100 : undefined} step="0.5"
                    value={s.breakevenActivationUsd} onChange={(e) => onChange({ breakevenActivationUsd: e.target.value })} />
                  <CustomSelect compact align="right" ariaLabel="Breakeven activation unit" value={s.breakevenUnit}
                    onChange={(v) => onChange({ breakevenUnit: v as "usd" | "percent" })}
                    options={[{ value: "usd", label: "USD ($)" }, { value: "percent", label: "% of TP" }]} />
                </div>
              </label>
              <label>
                Profit Buffer (+Fees) (USD)
                <input type="number" min="0" step="0.5" value={s.breakevenBufferUsd} onChange={(e) => onChange({ breakevenBufferUsd: e.target.value })} />
              </label>
            </div>
          )}
        </div>

        <div className={s.trailingEnabled ? "bt-stop is-on" : "bt-stop"}>
          <label className="bt-check">
            <input type="checkbox" checked={s.trailingEnabled} onChange={(e) => onChange({ trailingEnabled: e.target.checked })} />
            <span><strong>Enable Trailing Stop Loss</strong></span>
          </label>
          {s.trailingEnabled && (
            <div className="replay-pair">
              <label>
                Trailing Activation ({s.trailingActivationUnit === "percent" ? "% of TP" : "USD"})
                <div className="input-unit-row">
                  <input type="number" min="0" max={s.trailingActivationUnit === "percent" ? 100 : undefined} step="0.5"
                    value={s.trailingActivationUsd} onChange={(e) => onChange({ trailingActivationUsd: e.target.value })} />
                  <CustomSelect compact align="right" ariaLabel="Trailing activation unit" value={s.trailingActivationUnit}
                    onChange={(v) => onChange({ trailingActivationUnit: v as "usd" | "percent" })}
                    options={[{ value: "usd", label: "USD ($)" }, { value: "percent", label: "% of TP" }]} />
                </div>
              </label>
              <label>
                Trailing Offset from Peak ({s.trailingOffsetUnit === "percent" ? "% of Peak" : "USD"})
                <div className="input-unit-row">
                  <input type="number" min="0.5" max={s.trailingOffsetUnit === "percent" ? 100 : undefined} step="0.5"
                    value={s.trailingOffsetUsd} onChange={(e) => onChange({ trailingOffsetUsd: e.target.value })} />
                  <CustomSelect compact align="right" ariaLabel="Trailing offset unit" value={s.trailingOffsetUnit}
                    onChange={(v) => onChange({ trailingOffsetUnit: v as "usd" | "percent" })}
                    options={[{ value: "usd", label: "USD ($)" }, { value: "percent", label: "% of Peak" }]} />
                </div>
              </label>
            </div>
          )}
          {s.trailingEnabled && (
            <label className="bt-check">
              <input type="checkbox" checked={s.disableTpOnTrailing} onChange={(e) => onChange({ disableTpOnTrailing: e.target.checked })} />
              <span>Disable Take Profit when Trailing SL triggers</span>
            </label>
          )}
        </div>
      </div>
    </Panel>
  );
}
