import { Suspense, lazy, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import type { UserProfile } from "../api/authApi";
import type { CompletenessReport } from "../api/backtestApi";
import type { ReplaySeed } from "../navigation";
import { AiAdvisorControl } from "../components/modals/AiAdvisorModal";
import { DataState, InfoTip, Notice } from "../components/ui/Workspace";

const StraddleBacktest = lazy(() => import("../components/forms/StraddleBacktest"));
const GoldOptionsBacktest = lazy(() =>
  import("../components/forms/GoldOptionsBacktest").then((m) => ({ default: m.GoldOptionsBacktest }))
);
const GoldBacktest = lazy(() =>
  import("../components/forms/GoldBacktest").then((m) => ({ default: m.GoldBacktest }))
);

type BacktestAssetMode = "btc" | "gold-options" | "gold";

export default function Backtesting({
  operator,
  user,
  completeness,
  completenessError,
  onRetryCompleteness,
  replaySeed,
  onRequireAccess,
}: {
  operator: boolean;
  user?: UserProfile | null;
  completeness?: CompletenessReport;
  completenessError?: boolean;
  onRetryCompleteness?: () => void;
  replaySeed: ReplaySeed | null;
  onRequireAccess?: () => void;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const rawAsset = searchParams.get("asset");
  const mode: BacktestAssetMode =
    rawAsset === "gold-options" ? "gold-options" : rawAsset === "gold" ? "gold" : "btc";
  const isBtc = mode === "btc";
  const aiContextRef = useRef<() => Record<string, unknown>>(() => ({}));

  function switchAsset(next: BacktestAssetMode) {
    const nextParams = new URLSearchParams(searchParams);
    if (next === "btc") nextParams.delete("asset");
    else nextParams.set("asset", next);
    setSearchParams(nextParams, { replace: true });
  }

  return (
    <div className="stack">
      <div className="mode-bar">
        <div>
          <h1>
            {mode === "gold-options"
              ? "Gold (XAUT) Options Straddle Backtest"
              : mode === "gold"
                ? "Gold (XAUTUSD) Candle Backtest"
                : "BTC Options Straddle Backtest"}{" "}
            <InfoTip
              text={
                mode === "gold-options"
                  ? "Test short ATM Gold (XAUT) option straddles across historical Delta Exchange option & spot candles with 21:30 IST settlement."
                  : mode === "gold"
                    ? "Backtest XAUTUSD perpetual futures templates across local 1m candles with spread, slippage, taker fees, and estimated funding."
                    : "Replay daily BTC ATM short straddles across unified historical ticks and 1-minute bars."
              }
            />
          </h1>
          <p className="hint">
            {mode === "gold-options"
              ? "XAUT options straddle · Live Delta Exchange option chain & historical 1m/5m replay."
              : mode === "gold"
                ? "XAUTUSD linear perpetual · Deterministic candle backtester."
                : "BTC ATM short straddle · Tick + 1m causal candle replay in INR or USD."}
          </p>
        </div>

        <div className="mode-actions">
          <div className="seg-group" role="tablist" aria-label="Backtest asset class">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "btc"}
              className={mode === "btc" ? "btn-sm active" : "btn-sm secondary"}
              onClick={() => switchAsset("btc")}
            >
              BTC Options
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "gold-options"}
              className={mode === "gold-options" ? "btn-sm active" : "btn-sm secondary"}
              onClick={() => switchAsset("gold-options")}
            >
              Gold Options
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "gold"}
              className={mode === "gold" ? "btn-sm active" : "btn-sm secondary"}
              onClick={() => switchAsset("gold")}
            >
              Gold Futures
            </button>
          </div>
          {(isBtc || mode === "gold-options") && (
            <AiAdvisorControl
              module="manual_backtest"
              getContext={() => aiContextRef.current()}
            />
          )}
        </div>
      </div>

      {!operator && (
        <Notice kind="info">
          Authenticate with your workspace operator token to load archive coverage and run backtests.{" "}
          {onRequireAccess && (
            <button type="button" className="link" onClick={onRequireAccess}>
              Sign in now
            </button>
          )}
        </Notice>
      )}

      {operator && isBtc && completenessError && (
        <Notice kind="error">
          Could not load archive coverage.{" "}
          {onRetryCompleteness && (
            <button type="button" className="link" onClick={onRetryCompleteness}>
              Retry
            </button>
          )}
        </Notice>
      )}

      <Suspense fallback={<DataState kind="loading" title="Loading backtesting engine…" />}>
        {mode === "gold-options" ? (
          <GoldOptionsBacktest user={user} onAiContextChange={(getter) => { aiContextRef.current = getter; }} />
        ) : mode === "gold" ? (
          <GoldBacktest />
        ) : (
          <StraddleBacktest
            operator={operator}
            user={user}
            completeness={completeness}
            seed={replaySeed}
            onAiContextChange={(fn) => {
              aiContextRef.current = fn;
            }}
          />
        )}
      </Suspense>
    </div>
  );
}
