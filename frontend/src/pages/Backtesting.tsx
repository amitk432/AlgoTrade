import { Suspense, lazy } from "react";
import { useNavigate } from "react-router-dom";
import type { UserProfile } from "../api/authApi";
import type { CompletenessReport } from "../api/backtestApi";
import type { AutomationSeed, BacktestMode, ReplaySeed } from "../navigation";
import { DataState, Notice } from "../components/ui/Workspace";
import { displayDate } from "../components/forms/backtestDate";

const StraddleBacktest = lazy(() => import("../components/forms/StraddleBacktest"));
const BacktestAutomations = lazy(() => import("./BacktestAutomations"));

export default function Backtesting({
  mode,
  operator,
  user,
  completeness,
  completenessError,
  onRetryCompleteness,
  replaySeed,
  automationSeed,
  onSeedReplay,
  onSeedAutomation,
  onRequireAccess,
}: {
  mode: BacktestMode;
  operator: boolean;
  user?: UserProfile | null;
  completeness?: CompletenessReport;
  completenessError?: boolean;
  onRetryCompleteness?: () => void;
  replaySeed: ReplaySeed | null;
  automationSeed: AutomationSeed | null;
  onSeedReplay: (seed: ReplaySeed) => void;
  onSeedAutomation: (seed: AutomationSeed) => void;
  onRequireAccess?: () => void;
}) {
  const navigate = useNavigate();

  function sendManualToAutomation(seed: AutomationSeed) {
    onSeedAutomation(seed);
    navigate("/automation");
  }

  function loadRunIntoManual(seed: ReplaySeed) {
    onSeedReplay(seed);
    navigate("/");
  }

  return (
    <div className="stack">
      <div className="mode-bar">
        <div>
          <h1>{mode === "automation" ? "Automation — Multi-Range Strategy Sweep" : "BTC Options Straddle Backtest"}</h1>
          <p className="hint">
            {mode === "automation"
              ? "Run batch backtests across multiple date ranges, entry/exit windows, weekday filters, and risk parameters."
              : "Replay daily BTC ATM short straddles across combined Deribit USD-converted ticks (2020–2023) and Delta ticks & 1m bars (2023–2026)."}
          </p>
        </div>

        <div className="mode-actions">
          {completeness && (
            <div className="archive-strip" role="status">
              <span className="status-dot on">
                {displayDate(completeness.start_date)} → {displayDate(completeness.end_date)} (
                {completeness.days_deribit_ticks ? `${completeness.days_deribit_ticks} Deribit + ` : ""}
                {completeness.days_full_ticks + completeness.days_hybrid + completeness.days_candles_1m} Delta days)
              </span>
            </div>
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

      {operator && completenessError && (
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
        {mode === "manual" ? (
          <StraddleBacktest
            operator={operator}
            user={user}
            completeness={completeness}
            seed={replaySeed}
            onAutomate={sendManualToAutomation}
          />
        ) : (
          <BacktestAutomations
            operator={operator}
            user={user}
            completeness={completeness}
            seed={automationSeed}
            onReplayRow={loadRunIntoManual}
          />
        )}
      </Suspense>
    </div>
  );
}
