import { Suspense, lazy, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { UserProfile } from "../api/authApi";
import type { CompletenessReport } from "../api/backtestApi";
import { getOptionsPreview } from "../api/algoApi";
import type { ReplaySeed } from "../navigation";
import { AiAdvisorControl } from "../components/modals/AiAdvisorModal";
import { DataState, InfoTip, Notice } from "../components/ui/Workspace";
import { PageHero, type StripItem } from "../design/Glass";
import "../design/pages/backtest.css";

const StraddleBacktest = lazy(() => import("../components/backtesting/StraddleBacktest"));
const GoldOptionsBacktest = lazy(() =>
  import("../components/backtesting/GoldOptionsBacktest").then((m) => ({ default: m.GoldOptionsBacktest }))
);
const GoldBacktest = lazy(() =>
  import("../components/backtesting/GoldBacktest").then((m) => ({ default: m.GoldBacktest }))
);

const Mt5Backtest = lazy(() => import("../components/backtesting/Mt5Backtest"));

type BacktestAssetMode = "btc" | "gold-options" | "gold" | "mt5";

const MODES: { value: BacktestAssetMode; label: string; title: string; sub: string; tip: string }[] = [
  {
    value: "btc",
    label: "BTC Options",
    title: "BTC options straddle backtest",
    sub: "BTC ATM short straddle · Tick + 1m causal candle replay in INR or USD.",
    tip: "Replay daily BTC ATM short straddles across unified historical ticks and 1-minute bars.",
  },
  {
    value: "gold-options",
    label: "Gold Options",
    title: "Gold options straddle backtest",
    sub: "Gold ATM short straddle · 1m and 5m candle replay in INR or USD.",
    tip: "Test short ATM Gold option straddles across historical Delta Exchange option & spot candles with 21:30 IST settlement.",
  },
  {
    value: "gold",
    label: "Gold Futures",
    title: "Gold Futures Candle Backtest",
    sub: "Gold linear perpetual · Deterministic candle backtester.",
    tip: "Backtest Gold perpetual futures templates across local 1m candles with spread, slippage, taker fees, and estimated funding.",
  },
  { value: "mt5", label: "XM / MT5", title: "MT5 broker research", sub: "Connect broker accounts, collect market data and run historical replay", tip: "Connect a native MT5 terminal, collect broker-specific market data and replay immutable snapshots." },
];

const usd = (v: number | null | undefined, digits?: number) =>
  v == null ? "—" : `$${digits == null ? v.toLocaleString() : v.toFixed(digits)}`;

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
    rawAsset === "mt5" ? "mt5" : rawAsset === "gold-options" ? "gold-options" : rawAsset === "gold" ? "gold" : "btc";
  const isBtc = mode === "btc";
  const meta = MODES.find((m) => m.value === mode)!;
  const aiContextRef = useRef<() => Record<string, unknown>>(() => ({}));
  const [previewExpiry, setPreviewExpiry] = useState<"daily" | "next_day" | "weekly">(user?.default_expiry_mode ?? "daily");
  const preview = { previewExpiry, setPreviewExpiry };
  // Same query StraddleBacktest polls (shared cache, no extra requests): read here for the hero strip.
  const optionsFeed = useQuery({
    queryKey: [isBtc ? "btc-options" : "gold-options", "feed", previewExpiry],
    queryFn: () => getOptionsPreview(isBtc ? "BTC" : "XAUT", previewExpiry),
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
    retry: 1,
    enabled: operator && (isBtc || mode === "gold-options"),
  });

  function switchAsset(next: BacktestAssetMode) {
    const nextParams = new URLSearchParams(searchParams);
    if (next === "btc") nextParams.delete("asset");
    else nextParams.set("asset", next);
    setSearchParams(nextParams, { replace: true });
  }

  const feed = (isBtc || mode === "gold-options") ? optionsFeed.data : undefined;
  const strip: StripItem[] | undefined = feed
    ? [
        { icon: "activity", label: isBtc ? "BTC spot" : "Gold spot", value: usd(feed.spot_usd) },
        { icon: "target", label: "ATM strike", value: usd(feed.atm?.strike) },
        { icon: "dollar", label: "ATM straddle", value: feed.atm ? usd(feed.atm.combined_mark_usd, 2) : "—" },
      ]
    : undefined;

  return (
    <div className="g-page bt-page">
      <PageHero
        kicker={feed ? <>Live Delta Exchange feed · {feed.contract_count} contracts · settles {feed.settlement_ist}</> : undefined}
        title={<>{meta.title} <InfoTip text={meta.tip} /></>}
        subtitle={meta.sub}
        actions={
          <>
            <div className="g-seg bt-asset-tabs" role="tablist" aria-label="Backtest asset class">
              {MODES.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  role="tab"
                  aria-selected={mode === m.value}
                  onClick={() => switchAsset(m.value)}
                >
                  {m.label}
                </button>
              ))}
            </div>
            {(isBtc || mode === "gold-options") && (
              <AiAdvisorControl module="manual_backtest" getContext={() => aiContextRef.current()} />
            )}
          </>
        }
        strip={strip}
      />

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
        {mode === "mt5" ? (
          <Mt5Backtest key={user?.id ?? "operator"} authorized={operator} />
        ) : mode === "gold-options" ? (
          <GoldOptionsBacktest {...preview} operator={operator} user={user} onAiContextChange={(getter) => { aiContextRef.current = getter; }} />
        ) : mode === "gold" ? (
          <GoldBacktest />
        ) : (
          <StraddleBacktest
            {...preview}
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
