import { OptionChainScene } from "../visuals/OptionChainScene";
import { PipelineScene } from "../visuals/PipelineScene";
// Gold options straddle backtest. Mirrors StraddleBacktest (BTC) — same layout, controls, analytics,
// trade log, process view and saved runs — via shared components; Gold results go through goldStraddleAdapter.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, type FormEvent, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { UserProfile } from "../../api/authApi";
import {
  backtestConfigTooltip,
  compactBacktestId,
  deleteSavedBacktest,
  getSavedBacktest,
  listSavedBacktests,
  type PremiumThreshold,
} from "../../api/backtestApi";
import {
  getGoldOptionsChain,
  getGoldOptionsStraddleDates,
  runGoldOptionsStraddleBacktest,
  type GoldOptionsStraddleRequest,
  type GoldOptionsStraddleResponse,
} from "../../api/goldApi";
import { downloadCsv } from "../../utils/csv";
import { useConfirmDialog } from "../ui/ConfirmDialog";
import { CustomSelect } from "../ui/CustomSelect";
import { Icon } from "../ui/Icon";
import { CustomTimePicker } from "../ui/TimePicker";
import { WorkspaceViews } from "../ui/WorkspaceViews";
import { DataError, DataState, InfoTip, Notice, requestError } from "../ui/Workspace";
import {
  Avatar, Bento, Delta, Empty, Gauge, KpiCard, MiniBars, Panel, Pill, Row, Rows, Sparkline, ThinBars, toneOf,
} from "../../design/Glass";
import "../../design/pages/gold-backtest.css";
import { displayDate, displayDateTime } from "./backtestDate";
import {
  BacktestDisplayCurrency, INR_PER_USD, backtestCurrency, convertBacktestAmount, type Currency,
} from "./BacktestCurrency";
import { ReplayCalendar } from "./Calendar";
import { goldSummary, goldTimeline } from "./goldStraddleAdapter";
import { MarginField } from "./MarginField";
import { PremiumField } from "./PremiumField";
import { formatApproxThresholds, readThreshold } from "./premiumThresholds";
import { XAUT_ASSET } from "./straddleAsset";
import { DEFAULT_STOPS, StraddleStopsPanel, stopsError, type StopSettings } from "./StraddleStopsPanel";
import { DailyTrades, profitClass, signedPercent } from "./StraddleTradeLog";

const RunAnalytics = lazy(() => import("./RunAnalytics").then((module) => ({ default: module.RunAnalytics })));

const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const SETTLEMENT = XAUT_ASSET.settlementIst;
// Gold engine: fee_bps per leg notional (0 falls back to Delta's 1 bp); slippage in XAUT premium points per leg.
const COST_PRESETS = [
  { value: "1|0", label: "Delta Exchange Fee (1 bp maker/taker)" },
  { value: "1|0.75", label: "Delta Fee + Spread (0.75 pts/leg)" },
  { value: "1|1.5", label: "Delta Fee + Wide spread (1.5 pts/leg)" },
  { value: "custom", label: "Custom" },
];
const presetFor = (fee: number, slip: number) =>
  COST_PRESETS.find((p) => p.value === `${fee}|${slip}`)?.value ?? "custom";
const SKIP_REASONS: Record<string, string> = {
  no_option_candles: "no listed Delta contract",
  no_spot_data: "no spot data",
  missing_entry_quote: "no entry quote",
  unsettled_session: "not settled yet",
};

type View = "configure" | "results" | "saved";
interface RunSnapshot {
  lots: number;
  feeBps: number;
  slippagePoints: number;
  inputs: FormData;
}

export function GoldOptionsBacktest({
  user,
  onAiContextChange,
}: {
  user?: UserProfile | null;
  onAiContextChange?: (getter: () => Record<string, unknown>) => void;
} = {}) {
  const queryClient = useQueryClient();
  const confirm = useConfirmDialog();
  const prefCur: Currency = user?.preferred_currency ?? "USD";
  const [currency, setCurrency] = useState<Currency>(prefCur);
  const { fromUsd, fromInr } = backtestCurrency(currency);
  const [view, setView] = useState<View>("configure");
  const [expiryMode, setExpiryMode] = useState<"daily" | "next_day" | "weekly">(user?.default_expiry_mode ?? "daily");
  const [chainOpen, setChainOpen] = useState(false);
  const [savedError, setSavedError] = useState("");

  const meta = useQuery({ queryKey: ["gold-options", "straddle-dates"], queryFn: getGoldOptionsStraddleDates, retry: 1 });
  const chain = useQuery({
    queryKey: ["gold-options", "chain", expiryMode],
    queryFn: () => getGoldOptionsChain(expiryMode),
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
    retry: 1,
  });
  const savedList = useQuery({ queryKey: ["saved-backtests", "manual", "XAUT"], queryFn: () => listSavedBacktests("manual", "XAUT") });

  const [entryTime, setEntryTime] = useState("22:00");
  const [exitTime, setExitTime] = useState("09:00");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [selectedDays, setSelectedDays] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
  const [capitalVal, setCapitalVal] = useState(() => String(100 * (prefCur === "INR" ? INR_PER_USD : 1)));
  const [lotSize, setLotSize] = useState("1000");
  const [stopLoss, setStopLoss] = useState<PremiumThreshold>({ unit: "percent", value: "50" });
  const [takeProfit, setTakeProfit] = useState<PremiumThreshold>({ unit: "percent", value: "50" });
  const [sidewaysEnabled, setSidewaysEnabled] = useState(false);
  const [maxSpotMovePct, setMaxSpotMovePct] = useState("1.2");
  const [leverage, setLeverage] = useState("100");
  const [stops, setStops] = useState<StopSettings>(DEFAULT_STOPS);
  const patchStops = (patch: Partial<StopSettings>) => setStops((cur) => ({ ...cur, ...patch }));
  const [costPreset, setCostPreset] = useState("1|0");
  const [feeBps, setFeeBps] = useState("1");
  const [slippagePts, setSlippagePts] = useState("0");

  const [result, setResult] = useState<GoldOptionsStraddleResponse | null>(null);
  const [snapshot, setSnapshot] = useState<RunSnapshot | null>(null);

  useEffect(() => {
    if (!meta.data) return;
    if (!endDate) setEndDate(meta.data.end_date);
    if (!startDate) setStartDate(meta.data.min_date || meta.data.start_date);
  }, [meta.data, startDate, endDate]);

  const minDate = meta.data?.min_date || meta.data?.start_date;
  const maxDate = meta.data?.end_date;
  const capitalUsd = currency === "INR" ? convertBacktestAmount(Number(capitalVal), "INR", "USD") : Number(capitalVal);

  function buildRequest(): GoldOptionsStraddleRequest {
    return {
      start_date: startDate,
      end_date: endDate,
      entry_time_ist: entryTime,
      exit_time_ist: exitTime || null,
      exit_next_day: Boolean(exitTime) && exitTime <= entryTime,
      weekdays: selectedDays,
      lots_per_leg: Number(lotSize),
      initial_capital_usd: Number(capitalUsd.toFixed(4)),
      sideways_filter_enabled: sidewaysEnabled,
      max_spot_move_pct: Number(maxSpotMovePct) || 1.2,
      sl_value: Number(stopLoss.value),
      sl_unit: stopLoss.unit,
      tp_value: Number(takeProfit.value),
      tp_unit: takeProfit.unit,
      breakeven_enabled: stops.breakevenEnabled,
      breakeven_activation_usd: Number(stops.breakevenActivationUsd) || 0,
      breakeven_activation_unit: stops.breakevenUnit,
      breakeven_buffer_usd: Number(stops.breakevenBufferUsd) || 0,
      trailing_sl_enabled: stops.trailingEnabled,
      trailing_activation_usd: Number(stops.trailingActivationUsd) || 0,
      trailing_activation_unit: stops.trailingActivationUnit,
      trailing_offset_usd: Number(stops.trailingOffsetUsd) || 0.5,
      trailing_offset_unit: stops.trailingOffsetUnit,
      disable_tp_on_trailing: stops.disableTpOnTrailing,
      fee_bps: Number(feeBps) || 0,
      slippage_points: Number(slippagePts) || 0,
    };
  }

  function snapshotOf(req: GoldOptionsStraddleRequest): RunSnapshot {
    const inputs = new FormData();
    inputs.set("start_date", req.start_date);
    inputs.set("end_date", req.end_date);
    inputs.set("entry_time", req.entry_time_ist);
    inputs.set("exit_time", req.exit_time_ist ?? "");
    inputs.set("lot_size", String(req.lots_per_leg));
    return { lots: req.lots_per_leg, feeBps: req.fee_bps, slippagePoints: req.slippage_points, inputs };
  }

  const run = useMutation({
    mutationFn: (req: GoldOptionsStraddleRequest) => runGoldOptionsStraddleBacktest(req),
    onSuccess: (data, req) => {
      setResult(data);
      setSnapshot(snapshotOf(req));
      setView("results");
      setSavedError("");
      void queryClient.invalidateQueries({ queryKey: ["saved-backtests", "manual", "XAUT"] });
    },
  });
  const busy = run.isPending;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const slVal = Number(stopLoss.value);
    const tpVal = Number(takeProfit.value);
    const problem =
      !startDate || !endDate ? "Select start and end dates."
        : endDate < startDate ? "End date must be on or after start date."
          : !selectedDays.length ? "Select at least one entry day."
            : !(Number(lotSize) >= 1) ? "Lots per leg must be at least 1."
              : !(capitalUsd > 0) ? "Capital must be greater than 0."
                : !(slVal > 0) || !(tpVal > 0) ? "Stop loss and take profit must be greater than 0."
                  : takeProfit.unit === "percent" && tpVal > 100 ? "Take profit percentage cannot exceed 100% of entry premium."
                    : stopsError(stops);
    if (problem) {
      setSavedError(problem);
      return;
    }
    setSavedError("");
    run.mutate(buildRequest());
  }

  async function loadSavedRun(backtestId: string) {
    try {
      setSavedError("");
      const saved = await getSavedBacktest<GoldOptionsStraddleResponse>(backtestId);
      const p = saved.params as Partial<Record<keyof GoldOptionsStraddleRequest, unknown>>;
      const str = (v: unknown, fallback: string) => (v == null ? fallback : String(v));
      const lots = Number(p.lots_per_leg ?? 1000);
      const req: GoldOptionsStraddleRequest = { ...buildRequest(), ...(saved.params as Partial<GoldOptionsStraddleRequest>) };
      setStartDate(req.start_date);
      setEndDate(req.end_date);
      setEntryTime(req.entry_time_ist);
      setExitTime(req.exit_time_ist ?? "");
      setLotSize(String(lots));
      if (Array.isArray(p.weekdays)) setSelectedDays(p.weekdays.map(Number));
      const sl = readThreshold({ unit: p.sl_unit, value: p.sl_value }, lots);
      const tp = readThreshold({ unit: p.tp_unit, value: p.tp_value }, lots);
      if (sl) setStopLoss(sl);
      if (tp) setTakeProfit(tp);
      setSidewaysEnabled(Boolean(p.sideways_filter_enabled));
      setMaxSpotMovePct(str(p.max_spot_move_pct, "1.2"));
      setStops({
        breakevenEnabled: Boolean(p.breakeven_enabled),
        breakevenActivationUsd: str(p.breakeven_activation_usd, DEFAULT_STOPS.breakevenActivationUsd),
        breakevenUnit: p.breakeven_activation_unit === "usd" ? "usd" : "percent",
        breakevenBufferUsd: str(p.breakeven_buffer_usd, DEFAULT_STOPS.breakevenBufferUsd),
        trailingEnabled: Boolean(p.trailing_sl_enabled),
        trailingActivationUsd: str(p.trailing_activation_usd, DEFAULT_STOPS.trailingActivationUsd),
        trailingActivationUnit: p.trailing_activation_unit === "usd" ? "usd" : "percent",
        trailingOffsetUsd: str(p.trailing_offset_usd, DEFAULT_STOPS.trailingOffsetUsd),
        trailingOffsetUnit: p.trailing_offset_unit === "usd" ? "usd" : "percent",
        disableTpOnTrailing: Boolean(p.disable_tp_on_trailing),
      });
      const fee = Number(p.fee_bps ?? 0) || 1;
      const slip = Number(p.slippage_points ?? 0);
      setFeeBps(String(fee));
      setSlippagePts(String(slip));
      setCostPreset(presetFor(fee, slip));
      setResult({ ...saved.result, backtest_id: saved.backtest_id });
      setSnapshot(snapshotOf({ ...req, lots_per_leg: lots, fee_bps: fee, slippage_points: slip }));
      setView("results");
    } catch (err) {
      setSavedError(requestError(err, `Could not load saved backtest ${backtestId}.`));
    }
  }

  const summary = useMemo(
    () => (result && snapshot ? goldSummary(result, snapshot, INR_PER_USD) : null),
    [result, snapshot],
  );
  const intervalMinutes = result?.resolution === "1m" ? 1 : 5;
  const goldByKey = useMemo(
    () => new Map((result?.trades ?? []).map((t) => [`${t.date}|${t.ce.entry_ist}`, t])),
    [result],
  );
  const trades = summary?.trades ?? [];
  const wins = trades.filter((t) => Number(t.net_pnl_inr ?? t.gross_pnl_inr) > 0).length;
  const displayBacktestId = result?.backtest_id ?? "";
  const skipped = result?.skipped_dates ?? [];
  const simulated = result?.simulated_sessions ?? 0;

  const liveAtm = chain.data?.atm?.combined_mark_usd;
  function thresholdAmount(threshold: PremiumThreshold, isTakeProfit: boolean) {
    return formatApproxThresholds({
      threshold,
      lotSize: Number(lotSize),
      entryPremiumPoints: liveAtm ?? undefined,
      isLoading: chain.isPending,
      takeProfit: isTakeProfit,
      formatUsd: (amount) => fromUsd(amount),
    });
  }

  useEffect(() => {
    onAiContextChange?.(() => ({
      symbol: "XAUT",
      settings: {
        start_date: startDate,
        end_date: endDate,
        entry_time: entryTime,
        exit_time: exitTime || `${SETTLEMENT} expiry`,
        stop_loss: stopLoss,
        take_profit: takeProfit,
        capital: `${capitalVal} ${currency}`,
        lot_size: Number(lotSize),
        weekdays: selectedDays.map((d) => weekdays[d]),
        fee_bps: feeBps,
        slippage_points: slippagePts,
      },
      has_result: Boolean(result),
      summary: result
        ? {
            backtest_id: displayBacktestId,
            requested_sessions: result.requested_sessions,
            traded_sessions: result.traded_sessions,
            net_pnl_usd: result.net_pnl_usd,
            capital_return_pct: result.capital_return_pct,
            max_drawdown_usd: result.max_drawdown_usd,
            win_rate_pct: result.win_rate_pct,
          }
        : null,
      saved_runs_count: savedList.data?.length ?? 0,
    }));
  });

  function changeCurrency(next: Currency) {
    if (next === currency) return;
    setCapitalVal(String(Number(convertBacktestAmount(Number(capitalVal), currency, next).toFixed(4))));
    setCurrency(next);
  }

  function applyCostPreset(val: string) {
    setCostPreset(val);
    if (val !== "custom") {
      const [f, s] = val.split("|");
      setFeeBps(f);
      setSlippagePts(s);
    }
  }

  function applyPresetDays(days: number | "all") {
    const maxD = maxDate ?? new Date().toISOString().slice(0, 10);
    const minD = minDate ?? maxD;
    setEndDate(maxD);
    if (days === "all") {
      setStartDate(minD);
      return;
    }
    const dt = new Date(`${maxD}T00:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() - days);
    const shifted = dt.toISOString().slice(0, 10);
    setStartDate(shifted < minD ? minD : shifted);
  }

  function exportSummary() {
    if (!summary || !result) return;
    const { trades: _trades, entry_price_totals, coverage_skipped_dates: _skipped, ...fields } = summary;
    void _trades;
    void _skipped;
    downloadCsv([{
      ...Object.fromEntries(snapshot?.inputs.entries() ?? []),
      ...fields,
      ...entry_price_totals,
      net_pnl_usd: result.net_pnl_usd,
      gross_pnl_usd: result.gross_pnl_usd,
      max_drawdown_usd: result.max_drawdown_usd,
    }], `${XAUT_ASSET.csvPrefix}-summary.csv`);
  }

  const exitBadge = !exitTime
    ? `${SETTLEMENT} exp`
    : exitTime <= entryTime
      ? "Next day"
      : entryTime < SETTLEMENT && exitTime > SETTLEMENT
        ? `Capped ${SETTLEMENT}`
        : "Same day";
  const req = result && snapshot ? buildRequest() : null;

  const atm = chain.data?.atm;
  const sessionPnl = (result?.trades ?? []).map((trade) => ({
    label: displayDate(trade.date),
    value: Number(trade.net_pnl_inr),
    detail: trade.pricing_source === "bs_simulated" ? "Black-Scholes simulated" : trade.pricing_source === "delta_api" ? "Delta Exchange prices" : undefined,
  }));
  const tradePnls = trades.map((t) => Number(t.net_pnl_inr ?? t.gross_pnl_inr) || 0);
  const cumulative = tradePnls.reduce<number[]>((acc, v) => [...acc, (acc[acc.length - 1] ?? 0) + v], [0]);
  const winRate = trades.length ? (100 * wins) / trades.length : null;

  return (
    <div className="stack gold-bt">
      <Panel
        id="gold-options-feed-heading"
        className="gold-bt-feed"
        title="Delta Exchange India · Live Gold Options Feed"
        subtitle={`Live mark, bid/ask, IV, and ${SETTLEMENT} IST daily settlement contracts fetched from Delta Exchange API.`}
        action={
          <>
            <CustomSelect
              compact
              ariaLabel="Preview expiry cycle"
              value={expiryMode}
              onChange={(v) => setExpiryMode(v as "daily" | "next_day" | "weekly")}
              options={[
                { value: "daily", label: "Daily (0DTE)" },
                { value: "next_day", label: "Next day" },
                { value: "weekly", label: "Weekly" },
              ]}
            />
            <button type="button" className="secondary btn-sm" onClick={() => setChainOpen((o) => !o)}>
              {chainOpen ? "Hide option chain" : `View option chain (${chain.data?.chain.length ?? 0})`}
            </button>
          </>
        }
      >
        {chain.isError ? (
          <DataError error={chain.error} retry={() => void chain.refetch()} title="Could not fetch Delta Exchange Gold options" />
        ) : chain.isPending ? (
          <DataState kind="loading" title="Fetching live Gold option prices from Delta Exchange…" />
        ) : (
          <>
            <Bento cols="repeat(4, minmax(0, 1fr))">
              <KpiCard
                title="Gold spot"
                icon="radio"
                value={chain.data.spot_usd != null ? `$${chain.data.spot_usd.toLocaleString()}` : "—"}
                foot={`${chain.data.contract_count} listed contracts · ${chain.data.settlement_ist}`}
              />
              <KpiCard
                title="ATM straddle strike"
                icon="target"
                value={atm?.strike != null ? `$${atm.strike.toLocaleString()}` : "—"}
                foot={`Expiry ${atm?.expiry_date ?? chain.data.active_expiry ?? "—"}`}
              />
              <KpiCard
                title="Combined ATM premium"
                icon="dollar"
                value={atm ? `$${atm.combined_mark_usd.toFixed(2)}` : "—"}
                foot={atm ? `Bid $${atm.combined_bid_usd.toFixed(2)} · 100 lots = $${atm.credit_100_lots_usd.toFixed(2)}` : "No matching ATM pair"}
              />
              <KpiCard
                title="ATM call / put legs"
                icon="pie"
                viz={atm?.call && atm?.put ? <MiniBars data={[atm.call.mark_price, atm.put.mark_price]} labels={["CE", "PE"]} /> : undefined}
                value={atm?.call && atm?.put ? <span className="gold-bt-legs">CE ${atm.call.mark_price.toFixed(2)} · PE ${atm.put.mark_price.toFixed(2)}</span> : "—"}
                foot={atm?.call?.mark_iv != null && atm?.put?.mark_iv != null ? `IV ${atm.call.mark_iv.toFixed(2)}% / ${atm.put.mark_iv.toFixed(2)}%` : "Live mark & IV"}
              />
            </Bento>
            {chainOpen && <OptionChainScene key={chain.data.active_expiry} asset="Gold" feed={chain.data} />}
            {chainOpen && chain.data.chain.length > 0 && (
              <div className="scroll">
                <table aria-label="Live Delta Exchange Gold Option Chain">
                  <thead>
                    <tr>
                      <th className="num">CE bid / ask</th>
                      <th className="num">CE mark</th>
                      <th className="num">CE IV%</th>
                      <th className="num">CE Δ</th>
                      <th className="num">Strike</th>
                      <th className="num">PE Δ</th>
                      <th className="num">PE IV%</th>
                      <th className="num">PE mark</th>
                      <th className="num">PE bid / ask</th>
                    </tr>
                  </thead>
                  <tbody>
                    {chain.data.chain.map((row) => {
                      const isAtm = row.strike === chain.data.atm?.strike;
                      return (
                        <tr key={row.strike} className={isAtm ? "is-selected" : undefined}>
                          <td className="num mono">{row.call?.best_bid != null ? `${row.call.best_bid.toFixed(2)} / ${row.call.best_ask?.toFixed(2) ?? "—"}` : "—"}</td>
                          <td className="num mono"><strong>{row.call ? row.call.mark_price.toFixed(2) : "—"}</strong></td>
                          <td className="num mono">{row.call?.mark_iv != null ? `${row.call.mark_iv}%` : "—"}</td>
                          <td className="num mono">{row.call?.delta != null ? row.call.delta.toFixed(2) : "—"}</td>
                          <td className="num mono">
                            <strong>${row.strike}</strong>
                            {isAtm && <> <Pill tone="accent" dot={false}>ATM</Pill></>}
                          </td>
                          <td className="num mono">{row.put?.delta != null ? row.put.delta.toFixed(2) : "—"}</td>
                          <td className="num mono">{row.put?.mark_iv != null ? `${row.put.mark_iv}%` : "—"}</td>
                          <td className="num mono"><strong>{row.put ? row.put.mark_price.toFixed(2) : "—"}</strong></td>
                          <td className="num mono">{row.put?.best_bid != null ? `${row.put.best_bid.toFixed(2)} / ${row.put.best_ask?.toFixed(2) ?? "—"}` : "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </Panel>

      <div className="g-panel bt-viewbar">
        <WorkspaceViews label="Gold backtest workspace" value={view} onChange={setView}
          options={[{ value: "configure", label: "Configure run" }, { value: "results", label: "Run results", disabled: !result }, { value: "saved", label: "Saved runs" }]} />
      </div>
      <form hidden={view !== "configure"} className="gold-bt-config" onSubmit={onSubmit} aria-label="Gold straddle replay settings">
        <div className="gold-bt-main">
          <Panel id="gold-opt-schedule" title="Entry schedule" subtitle="When each straddle opens and closes">
            <fieldset className="replay-hours">
              <legend>Hours (IST)</legend>
              <div className="gold-bt-pair">
                <label>
                  Entry
                  <CustomTimePicker name="entry_time" ariaLabel="Entry time IST" value={entryTime} onChange={setEntryTime} required />
                </label>
                <label>
                  Exit
                  <CustomTimePicker name="exit_time" ariaLabel="Exit time IST" value={exitTime} onChange={setExitTime} allowClear placeholder={`${SETTLEMENT} expiry`} contextBadge={exitBadge} />
                </label>
              </div>
            </fieldset>
            <fieldset>
              <legend>Entry days (IST)</legend>
              <div className="chips">
                {weekdays.map((day, index) => (
                  <label key={day}>
                    <input
                      type="checkbox"
                      name="weekdays"
                      value={index}
                      checked={selectedDays.includes(index)}
                      onChange={(e) =>
                        setSelectedDays((cur) => (e.target.checked ? [...cur, index].sort() : cur.filter((v) => v !== index)))
                      }
                    />
                    {day}
                  </label>
                ))}
              </div>
            </fieldset>
          </Panel>
          <Panel id="gold-opt-risk" title="Capital & risk limits" subtitle="Position size, stop loss, take profit and sideways filter">
            <fieldset className="replay-size">
              <legend>Position size</legend>
              <div className="gold-bt-pair">
                <label>
                  Capital ({currency})
                  <input name="initial_capital_usd" type="number" value={capitalVal} onChange={(e) => setCapitalVal(e.target.value)} min={currency === "INR" ? "0.85" : "0.01"} step="0.0001" required />
                </label>
                <label>
                  Lots per leg (1,000 lots = 1 oz)
                  <input name="lot_size" type="number" value={lotSize} onChange={(e) => setLotSize(e.target.value)} min="1" max="100000" step="1" required />
                </label>
              </div>
              <MarginField value={leverage} onChange={setLeverage} spotUsd={chain.data?.spot_usd} lots={Number(lotSize)}
                capitalUsd={capitalUsd} asset={XAUT_ASSET} formatUsd={(v) => fromUsd(v)} />
            </fieldset>
            <fieldset className="replay-thresholds">
              <legend>Risk limits</legend>
              <div className="premium-fields">
                <PremiumField label="Stop loss" name="stop_loss" threshold={stopLoss} onChange={setStopLoss}
                  detail={thresholdAmount(stopLoss, false)} />
                <PremiumField label="Take profit" name="take_profit" threshold={takeProfit} onChange={setTakeProfit} takeProfit
                  detail={thresholdAmount(takeProfit, true)} />
              </div>
            </fieldset>
            <fieldset>
              <legend>Sideways filter</legend>
              <div className="gold-bt-pair">
                <label className="gold-bt-check">
                  <input type="checkbox" checked={sidewaysEnabled} onChange={(e) => setSidewaysEnabled(e.target.checked)} />
                  <span>Skip trending sessions <InfoTip text="Skips sessions where the Gold spot price moved more than the threshold over the 2 hours before entry." /></span>
                </label>
                <label>
                  Max 2h spot move (%)
                  <input type="number" min="0.1" max="25" step="0.1" disabled={!sidewaysEnabled} value={maxSpotMovePct} onChange={(e) => setMaxSpotMovePct(e.target.value)} />
                </label>
              </div>
            </fieldset>
          </Panel>
          <StraddleStopsPanel value={stops} onChange={patchStops} />
        </div>
        <aside className="gold-bt-side">
          <Panel id="gold-opt-run" title="Run configuration" subtitle="Replay window, costs and display currency">
            <fieldset className="replay-period">
              <legend>Period (IST)</legend>
              <div className="gold-bt-presets">
                <button type="button" className="btn-sm secondary" onClick={() => applyPresetDays(7)}>7 days</button>
                <button type="button" className="btn-sm secondary" onClick={() => applyPresetDays(14)}>14 days</button>
                <button type="button" className="btn-sm secondary" onClick={() => applyPresetDays(30)}>30 days</button>
                <button type="button" className="btn-sm secondary" onClick={() => applyPresetDays("all")}>Complete data</button>
              </div>
              <ReplayCalendar
                initialStart={minDate ?? ""}
                initialEnd={maxDate ?? ""}
                minDate={minDate}
                maxDate={maxDate}
                valueStart={startDate || undefined}
                valueEnd={endDate || undefined}
                onRangeChange={(s, e) => { setStartDate(s); setEndDate(e); }}
              />
              {meta.isPending && <p className="hint" role="status">Checking Gold option history dates…</p>}
              {meta.isError && <p className="hint">Could not load Gold history dates.</p>}
            </fieldset>
            <div className="gold-bt-pair">
              <label>
                Costs
                <CustomSelect compact align="right" ariaLabel="Fee and slippage preset" value={costPreset} options={COST_PRESETS} onChange={applyCostPreset} />
              </label>
              <label>
                Currency
                <CustomSelect
                  compact
                  align="right"
                  ariaLabel="Display currency"
                  value={currency}
                  options={[{ value: "USD", label: "USD ($)" }, { value: "INR", label: "INR (₹)" }]}
                  onChange={(v) => changeCurrency(v as Currency)}
                />
              </label>
            </div>
            {costPreset === "custom" && (
              <div className="gold-bt-pair">
                <label>
                  Trading fee (bps per leg notional)
                  <input type="number" min="0" max="100" step="0.1" value={feeBps} onChange={(e) => setFeeBps(e.target.value)} />
                </label>
                <label>
                  Slippage (pts per leg)
                  <input type="number" min="0" max="1000" step="0.05" value={slippagePts} onChange={(e) => setSlippagePts(e.target.value)} />
                </label>
              </div>
            )}

            {savedError && view === "configure" && <Notice kind="error">{savedError}</Notice>}
            <button type="submit" className="gold-bt-submit" disabled={busy}>{busy ? "Replaying Gold options…" : "Run Gold Options Straddle Test"}</button>
          </Panel>
        </aside>
      </form>

      <div className="results stack">
        {savedError && view !== "configure" && <Notice kind="error">{savedError}</Notice>}
        {run.isError && <Notice kind="error">{requestError(run.error, "Gold options straddle backtest failed. Try again.")}</Notice>}
        {busy && (
          <PipelineScene title="Replaying Gold options" description="Delta Exchange option candles are replayed session by session; missing quotes use Black-Scholes."
            nodes={[
              { label: "Request sent", state: "done" },
              { label: "Replaying sessions", state: "active" },
              { label: "Results saved", state: "idle" },
            ]} />
        )}
        <BacktestDisplayCurrency.Provider value={currency}>
          {view === "results" && result && summary && (
            <>
              <Panel
                id="gold-straddle-result-heading"
                title="Gold Options Straddle Backtest Summary"
                subtitle={
                  <span className="summary-meta">
                    {displayBacktestId && <span className="pill mono">{displayBacktestId}</span>}
                    <span>
                      {result.traded_sessions} of {result.requested_sessions} sessions traded
                      {simulated > 0 && ` · ${simulated} Black-Scholes simulated`} · {result.resolution} candles
                    </span>
                  </span>
                }
                action={
                  <>
                    <button
                      type="button"
                      className="secondary btn-sm"
                      disabled={busy || !req}
                      onClick={() => {
                        confirm.ask({
                          tone: "warning",
                          icon: "refresh",
                          badge: "RECOMPUTE",
                          title: "Force Rerun Backtest?",
                          description: "Recompute this backtest from Delta Exchange Gold option candles with the current settings.",
                          details: [
                            { label: "Date Range", value: `${displayDate(startDate)} -> ${displayDate(endDate)}` },
                            { label: "Size", value: `${lotSize} lots/leg` },
                          ],
                          confirmLabel: "Force Rerun",
                          onConfirm: () => run.mutate(buildRequest()),
                        });
                      }}
                    >
                      <Icon name="refresh" width="14" height="14" /> Force rerun
                    </button>
                    <button type="button" className="secondary btn-sm" onClick={exportSummary}>
                      <Icon name="download" width="14" height="14" /> Summary CSV
                    </button>
                    <Link className="button btn-sm" to="/algo-trade?asset=gold">Trade on algo page <Icon name="arrowRight" width="13" height="13" /></Link>
                  </>
                }
              >
                {skipped.length > 0 && (
                  <Notice kind="info">
                    Skipped {skipped.length} of {result.requested_sessions} sessions without tradable Delta option data{" "}
                    <InfoTip
                      text={`Skipped ${skipped.length} of ${result.requested_sessions} sessions (${skipped
                        .map((s) => `${displayDate(s.date)}: ${SKIP_REASONS[s.reason] ?? s.reason}`)
                        .join(", ")}).`}
                    />
                  </Notice>
                )}
              </Panel>

              <Bento cols="minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr)">
                <Panel id="gold-opt-session-pnl" className="g-rows-2" title="Session P&L"
                  subtitle="Net result of each replayed session; hover a bar for its pricing source">
                  <div className="g-figure-line">
                    <span className={`g-figure g-count ${profitClass(summary.net_pnl_inr)}`}>{fromInr(Number(summary.net_pnl_inr), true)}</span>
                    <span className="muted">Gross {fromInr(Number(summary.gross_pnl_inr), true)}</span>
                  </div>
                  {sessionPnl.length ? (
                    <ThinBars
                      data={sessionPnl}
                      format={(value) => fromInr(value, true)}
                      height={230}
                      axisLabels={[sessionPnl[0].label, sessionPnl[Math.floor(sessionPnl.length / 2)].label, sessionPnl[sessionPnl.length - 1].label]}
                    />
                  ) : (
                    <Empty icon="activity" title="No sessions traded" detail="Widen the date range or relax the sideways filter." />
                  )}
                </Panel>
                <KpiCard
                  title="Net P&L"
                  icon={Number(summary.net_pnl_inr) < 0 ? "trendDown" : "trendUp"}
                  viz={<Sparkline data={cumulative} label="Cumulative net P&L" />}
                  value={fromInr(Number(summary.net_pnl_inr), true)}
                  tone={toneOf(Number(summary.net_pnl_inr))}
                  foot={`Gross ${fromInr(Number(summary.gross_pnl_inr), true)}`}
                />
                <KpiCard
                  title="Final capital"
                  icon="dollar"
                  value={fromUsd(Number(result.ending_equity_usd))}
                  delta={<Delta value={Number(result.capital_return_pct)} suffix="capital change">{signedPercent.format(Number(result.capital_return_pct) / 100)}</Delta>}
                  foot={`Initial capital ${fromUsd(Number(result.initial_capital_usd))}`}
                />
                <KpiCard
                  title="Max drawdown"
                  icon="trendDown"
                  viz={tradePnls.length ? <MiniBars data={tradePnls.slice(-10)} /> : undefined}
                  value={fromInr(Number(summary.net_drawdown_inr))}
                  foot="Peak-to-trough on net P&L"
                />
                <KpiCard
                  title="Trades taken"
                  icon="trophy"
                  viz={
                    <div className="g-kpi-split">
                      <ul className="g-legend">
                        <li><i className="is-gain" />Won <b>{wins}</b></li>
                        <li><i />Lost <b>{trades.length - wins}</b></li>
                      </ul>
                      <Gauge value={winRate == null ? null : winRate / 100} label={`Win rate ${winRate == null ? "unknown" : winRate.toFixed(1)}%`} />
                    </div>
                  }
                  value={trades.length.toLocaleString()}
                  foot={winRate != null ? `${winRate.toFixed(1)}% win rate` : "No trades yet"}
                />
              </Bento>

              <Panel id="gold-opt-analysis" title="Performance analysis" subtitle="Cumulative P&L and monthly breakdown">
                <Suspense fallback={<DataState kind="loading" title="Loading performance analysis…" />}>
                  <RunAnalytics result={summary} inputs={snapshot?.inputs} asset={XAUT_ASSET} />
                </Suspense>
                <p className="hint">
                  Net metrics include {summary.fee_bps === "0" ? "1" : summary.fee_bps} bps leg fees (capped at 3.5% of premium, +18% GST)
                  and {summary.slippage_points} pts/leg slippage. 1 lot = 0.001 oz of gold. Fills use Delta mark prices.
                </p>
              </Panel>
            </>
          )}

          {view === "results" && result && summary && trades.length > 0 && (
            <DailyTrades
              key={displayBacktestId || `${startDate}-${endDate}-${entryTime}`}
              trades={trades}
              entryTotals={summary.entry_price_totals}
              totalPnl={summary.net_pnl_inr ?? summary.gross_pnl_inr}
              totalPercent={summary.return_pct}
              totalCommissionInr={summary.total_commission_inr}
              hasCosts
              asset={XAUT_ASSET}
              preloaded={(row) => {
                const t = goldByKey.get(`${row.date}|${row.ce.entry_ist}`);
                return t ? goldTimeline(t, snapshot?.lots ?? Number(lotSize), intervalMinutes, INR_PER_USD) : undefined;
              }}
              timelineContext={{
                backtest_id: displayBacktestId || undefined,
                entry_time: entryTime,
                exit_time: exitTime || null,
                initial_capital_usd: String(Number(capitalUsd.toFixed(4))),
                stop_loss: stopLoss,
                take_profit: takeProfit,
                lot_size: snapshot?.lots ?? Number(lotSize),
                fee_bps: String(snapshot?.feeBps ?? feeBps),
                slippage_points: String(snapshot?.slippagePoints ?? slippagePts),
              }}
            />
          )}

          {view === "saved" && (
            <Panel
              id="gold-opt-saved"
              title={`Saved strategy backtests${savedList.data?.length ? ` (${savedList.data.length})` : ""}`}
              subtitle="Persisted with unique backtest IDs. Load any run to see its results instantly without re-running."
            >
              {savedList.isPending ? <DataState kind="loading" title="Loading saved runs…" /> :
                savedList.isError ? <DataError title="Could not load saved runs" error={savedList.error} retry={() => void savedList.refetch()} /> :
                !savedList.data?.length ? <Empty icon="history" title="No saved Gold runs" detail="Completed simulations appear here." /> : (
                <Rows label="Saved Gold options backtests">
                  {savedList.data.map((item) => (
                    <div role="listitem" key={item.backtest_id} className={displayBacktestId === item.backtest_id ? "gold-bt-saved is-selected" : "gold-bt-saved"}>
                      <Row
                        lead={<Avatar name={item.title || "Gold"} />}
                        title={<span title={backtestConfigTooltip(item)}>{item.title || compactBacktestId(item.backtest_id)}</span>}
                        meta={<><span className="mono">{compactBacktestId(item.backtest_id)}</span> · {item.trades_count.toLocaleString()} sessions · Max DD {item.drawdown_pct.toFixed(2)}% · {displayDateTime(item.created_at)}</>}
                      >
                        <Pill tone={toneOf(item.return_pct)}>{item.return_pct.toFixed(2)}%</Pill>
                        <b className={item.net_pnl_usd == null ? undefined : item.net_pnl_usd > 0 ? "is-gain" : item.net_pnl_usd < 0 ? "is-loss" : undefined}>
                          {item.net_pnl_usd != null ? fromUsd(item.net_pnl_usd) : "—"}
                        </b>
                        <button type="button" className="secondary btn-sm" onClick={() => void loadSavedRun(item.backtest_id)}>
                          Load run
                        </button>
                        {item.owned === false ? <Pill dot={false} reason="Saved by another user. Anyone can open it; only its creator can delete it.">Shared</Pill> : (
                          <button
                            type="button"
                            className="secondary btn-sm loss"
                            onClick={() => {
                              confirm.ask({
                                tone: "danger",
                                icon: "trash",
                                badge: "SAVED RUN",
                                title: `Delete Backtest ${compactBacktestId(item.backtest_id)}?`,
                                description: item.title || "Remove this saved Gold straddle backtest from PostgreSQL?",
                                details: [
                                  { label: "Sessions", value: item.trades_count.toLocaleString() },
                                  {
                                    label: "Net P&L",
                                    value: item.net_pnl_usd != null ? fromUsd(item.net_pnl_usd) : "—",
                                    tone: (item.net_pnl_usd ?? 0) >= 0 ? "gain" : "loss",
                                  },
                                ],
                                confirmLabel: "Delete Backtest",
                                busyLabel: "Deleting…",
                                errorFallback: "Could not delete saved backtest.",
                                onConfirm: async () => {
                                  await deleteSavedBacktest(item.backtest_id);
                                  if (displayBacktestId === item.backtest_id) setResult(null);
                                  void savedList.refetch();
                                },
                              });
                            }}
                          >
                            <Icon name="trash" width="14" height="14" /> Delete
                          </button>
                        )}
                      </Row>
                    </div>
                  ))}
                </Rows>
              )}
            </Panel>
          )}
        </BacktestDisplayCurrency.Provider>
      </div>
      {confirm.dialog}
    </div>
  );
}
