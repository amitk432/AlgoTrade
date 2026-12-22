import { BacktestProgress } from "./BacktestProgress";
import { StrategyIdeas } from "./StrategyIdeas";
import { OptionChainScene } from "../visuals/OptionChainScene";
import { WorkspaceViews } from "../ui/WorkspaceViews";
import { downloadCsv } from "../../utils/csv";
import { displayDate, formatBacktestDuration } from "../../utils/date";
import {
  BacktestDisplayCurrency, INR_PER_USD, backtestCurrency, convertBacktestAmount,
  type Currency,
} from "./BacktestCurrency";
import { PremiumField } from "../forms/PremiumField";
import { formatApproxThresholds, profileThresholds, readThreshold } from "../forms/premiumThresholds";
import { ReplayCalendar } from "../ui/Calendar";
import { scheduledExitTotals } from "./scheduledExitTotals";
import { DataError, DataState, InfoTip, Notice, requestError } from "../ui/Workspace";
import {
  Avatar, Bento, Empty, Delta, Gauge, KpiCard, MiniBars, Panel, Pill, Row, Rows, SegBar, Sparkline, ThinBars, toneOf,
} from "../../design/Glass";
import "../../design/pages/backtest.css";
import { Icon } from "../ui/Icon";
import { CustomSelect } from "../ui/CustomSelect";
import { useConfirmDialog } from "../ui/ConfirmDialog";
import { CustomTimePicker } from "../ui/TimePicker";
import { getOptionsPreview } from "../../api/algoApi";
import type { UserProfile } from "../../api/authApi";
import type { ReplaySeed } from "../../navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  backtestConfigTooltip,
  compactBacktestId,
  deleteSavedBacktest,
  getSavedBacktest,
  listSavedBacktests,
  straddleDates,
  straddleEntryReference,
  straddleJob,
  submitStraddleSummary,
  type CompletenessReport,
  type PremiumUnit,
  type PremiumThreshold,
  type StraddleSummary,
} from "../../api/backtestApi";
import { displayDateTime } from "../../utils/date";
import { DailyTrades, profitClass, signedPercent } from "./StraddleTradeLog";
import { DEFAULT_LEVERAGE, MarginField } from "../forms/MarginField";
import { BTC_ASSET, DEFAULT_BACKTEST_CAPITAL_USD, defaultLots, type StraddleAsset } from "./straddleAsset";
import { goldSummary, goldTimeline } from "./goldStraddleAdapter";
import { getGoldOptionsStraddleDates, getGoldTimeline, goldOptionsJob, submitGoldOptions, type GoldOptionsStraddleResponse } from "../../api/goldApi";
import { OptionsFeedKpis } from "./OptionsFeedKpis";
import { DEFAULT_STOPS, StraddleStopsPanel, stopsError, type StopSettings } from "./StraddleStopsPanel";

const RunAnalytics = lazy(() => import("./RunAnalytics").then((module) => ({ default: module.RunAnalytics })));

const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const terminalStates = ["SUCCESS", "FAILURE", "REVOKED"];

const COST_PRESETS = [
  { value: "1|0", label: "Delta Exchange Fee (1 bp maker/taker)" },
  { value: "1|2", label: "Delta Fee + Slippage (2 pts/leg)" },
  { value: "1|5", label: "Delta Fee + Wide slippage (5 pts/leg)" },
  { value: "0|0", label: "Zero costs (Gross)" },
  { value: "custom", label: "Custom" },
];
const presetFor = (fee: number, slip: number) =>
  COST_PRESETS.find((p) => p.value === `${fee}|${slip}`)?.value ?? "custom";


export default function StraddleBacktest({
  asset = BTC_ASSET,
  operator = true,
  user,
  completeness,
  seed,
  previewExpiry, setPreviewExpiry,
}: {
  asset?: StraddleAsset;
  operator?: boolean;
  user?: UserProfile | null;
  completeness?: CompletenessReport;
  seed?: ReplaySeed | null;
  previewExpiry: "daily" | "next_day" | "weekly";
  setPreviewExpiry: (value: "daily" | "next_day" | "weekly") => void;
}) {
  const gold = asset.code === "XAUT";
  const symbol = gold ? "XAUT" : "BTCUSD";
  const expiryLabel = `${asset.settlementIst} expiry`;
  const [sidewaysEnabled, setSidewaysEnabled] = useState(false);
  const [maxSpotMovePct, setMaxSpotMovePct] = useState("1.2");
  const [savedInputs, setSavedInputs] = useState<FormData>();
  const queryClient = useQueryClient();
  const confirm = useConfirmDialog();
  const prefCur: Currency = user?.preferred_currency ?? "USD";
  const prefMult = prefCur === "INR" ? Number(INR_PER_USD) : 1;
  const [currency, setCurrency] = useState<Currency>(prefCur);
  const form = useRef<HTMLFormElement>(null);
  const [view, setView] = useState<"configure" | "results" | "saved">("configure");
  const previousSeed = useRef<ReplaySeed | null>(null);
  const [cachedRun, setCachedRun] = useState<{ backtest_id: string; cached: boolean; result: StraddleSummary | GoldOptionsStraddleResponse } | null>(null);
  const [savedError, setSavedError] = useState("");
  const [activeBacktestId, setActiveBacktestId] = useState("");
  const savedList = useQuery({
    queryKey: ["saved-backtests", "manual", symbol],
    queryFn: () => listSavedBacktests("manual", symbol),
    enabled: operator,
  });
  const { fromUsd, fromInr } = backtestCurrency(currency);
  const dates = useQuery({ queryKey: ["straddle-dates", symbol], queryFn: async () => gold ? getGoldOptionsStraddleDates() : straddleDates(), enabled: operator });

  const [entryTime, setEntryTime] = useState(() => gold ? "22:00" : seed?.entry_time ?? user?.default_entry_time_ist ?? "23:00");
  const [exitTime, setExitTime] = useState(() => gold ? "09:00" : seed?.exit_time ?? user?.default_exit_time_ist ?? "09:00");
  const [startDate, setStartDate] = useState(() => seed?.start_date ?? "");
  const [endDate, setEndDate] = useState(() => seed?.end_date ?? "");
  const [stopLoss, setStopLoss] = useState(() => seed?.stop_loss ?? profileThresholds(gold ? null : user).stop_loss);
  const [takeProfit, setTakeProfit] = useState(() => seed?.take_profit ?? profileThresholds(gold ? null : user).take_profit);
  const [capitalVal, setCapitalVal] = useState(() => String(Number(seed?.initial_capital_usd ?? DEFAULT_BACKTEST_CAPITAL_USD) * prefMult));
  const [lotSize, setLotSize] = useState(() => String(seed?.lot_size ?? defaultLots(asset.code)));
  const [selectedDays, setSelectedDays] = useState<number[]>(() => seed?.weekdays?.length ? seed.weekdays : [0, 1, 2, 3, 4, 5, 6]);
  const [costPreset, setCostPreset] = useState(() => presetFor(Number(seed?.fee_bps ?? 1), Number(seed?.slippage_points ?? 0)));

  const [feeBps, setFeeBps] = useState(() => seed?.fee_bps ?? "1");
  const [slippagePts, setSlippagePts] = useState(() => seed?.slippage_points ?? "0");
  const [leverage, setLeverage] = useState(DEFAULT_LEVERAGE);
  const [stops, setStops] = useState<StopSettings>(DEFAULT_STOPS);
  const [premDiffEnabled, setPremDiffEnabled] = useState(false);
  const [maxPremDiffPct, setMaxPremDiffPct] = useState("10");
  const [premDiffScanMin, setPremDiffScanMin] = useState("30");
  const [premDiffEnterTimeout, setPremDiffEnterTimeout] = useState(false);
  const patchStops = (patch: Partial<StopSettings>) => setStops((cur) => ({ ...cur, ...patch }));

  const feedQuery = useQuery({
    queryKey: [gold ? "gold-options" : "btc-options", "feed", previewExpiry],
    enabled: operator,
    queryFn: () => getOptionsPreview(asset.code, previewExpiry),
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
    retry: 1,
  });

  const usesPercent = stopLoss.unit === "percent" || takeProfit.unit === "percent";
  const entrySelection = {
    start_date: startDate || dates.data?.start_date || "",
    end_date: endDate || dates.data?.end_date || "",
    entry_time: entryTime,
    weekdays: selectedDays,
  };
  const canPreview = Boolean(
    !gold && operator && usesPercent && entrySelection.start_date && entrySelection.end_date &&
    entrySelection.start_date <= entrySelection.end_date && entryTime && selectedDays.length,
  );
  const entryReference = useQuery({
    queryKey: ["straddle-entry-reference", entrySelection],
    queryFn: ({ signal }) => straddleEntryReference(entrySelection, signal),
    enabled: canPreview,
    retry: false,
    staleTime: 30_000,
  });

  function thresholdAmount(threshold: PremiumThreshold, takeProfit: boolean) {
    return formatApproxThresholds({
      threshold,
      lotSize: Number(lotSize),
      entryPremiumPoints: gold ? feedQuery.data?.atm?.combined_mark_usd : Number(entryReference.data?.premium_points),
      isLoading: canPreview && entryReference.isPending,
      takeProfit,
      formatUsd: (amount) => fromUsd(amount),
    });
  }

  useEffect(() => {
    if (previousSeed.current === seed) return;
    previousSeed.current = seed ?? null;
    if (!seed) return;
    setStartDate(seed.start_date);
    setEndDate(seed.end_date);
    setEntryTime(seed.entry_time);
    setExitTime(seed.exit_time);
    setLotSize(String(seed.lot_size));
    setCapitalVal(
      currency === "INR"
        ? String(Number((Number(seed.initial_capital_usd) * INR_PER_USD).toFixed(4)))
        : seed.initial_capital_usd,
    );
    setStopLoss(seed.stop_loss);
    setTakeProfit(seed.take_profit);
    if (seed.weekdays?.length) setSelectedDays(seed.weekdays);
    if (seed.fee_bps != null) setFeeBps(seed.fee_bps);
    if (seed.slippage_points != null) setSlippagePts(seed.slippage_points);
    if (seed.fee_bps != null || seed.slippage_points != null) {
      const f = Number(seed.fee_bps ?? 0);
      const s = Number(seed.slippage_points ?? 0);
      setCostPreset(presetFor(f, s));
    }
  }, [seed, currency]);

  const run = useMutation({
    mutationFn: async ({ data, forceRerun }: { data: FormData; forceRerun?: boolean }) => {
      const value = (name: string) => String(data.get(name) ?? "");
      const threshold = (name: string) => ({
        value: value(name),
        unit: value(`${name}_unit`) as PremiumUnit,
      });
      if (gold) {
        const entry = value("entry_time");
        const exit = value("exit_time");
        return submitGoldOptions({
          start_date: value("start_date"), end_date: value("end_date"),
          entry_time_ist: entry, exit_time_ist: exit || null,
          exit_next_day: Boolean(exit) && exit <= entry,
          initial_capital_usd: Number(value("initial_capital_usd")),
          weekdays: data.getAll("weekdays").map(Number),
          lots_per_leg: Number(value("lot_size")),
          sl_unit: threshold("stop_loss").unit, sl_value: Number(value("stop_loss")),
          tp_unit: threshold("take_profit").unit, tp_value: Number(value("take_profit")),
          sideways_filter_enabled: sidewaysEnabled, max_spot_move_pct: Number(maxSpotMovePct) || 1.2,
          fee_bps: Number(value("fee_bps")), slippage_points: Number(value("slippage_points")),
          breakeven_enabled: stops.breakevenEnabled,
          breakeven_activation_usd: Number(stops.breakevenActivationUsd),
          breakeven_activation_unit: stops.breakevenUnit,
          breakeven_buffer_usd: Number(stops.breakevenBufferUsd),
          trailing_sl_enabled: stops.trailingEnabled,
          trailing_activation_usd: Number(stops.trailingActivationUsd),
          trailing_activation_unit: stops.trailingActivationUnit,
          trailing_offset_usd: Number(stops.trailingOffsetUsd),
          trailing_offset_unit: stops.trailingOffsetUnit,
          disable_tp_on_trailing: stops.disableTpOnTrailing,
        });
      }
      return submitStraddleSummary(
        {
          start_date: value("start_date"),
          end_date: value("end_date"),
          entry_time: value("entry_time"),
          exit_time: value("exit_time") || null,
          initial_capital_usd: value("initial_capital_usd"),
          weekdays: data.getAll("weekdays").map(Number),
          stop_loss: threshold("stop_loss"),
          take_profit: threshold("take_profit"),
          lot_size: Number(value("lot_size")),
          rebalance_on_imbalance: false,
          fee_bps: value("fee_bps") || "0",
          slippage_points: value("slippage_points") || "0",
          breakeven_enabled: stops.breakevenEnabled,
          breakeven_activation_usd: stops.breakevenActivationUsd || "10",
          breakeven_activation_unit: stops.breakevenUnit,
          breakeven_buffer_usd: stops.breakevenBufferUsd || "1",
          trailing_sl_enabled: stops.trailingEnabled,
          trailing_activation_usd: stops.trailingActivationUsd || "30",
          trailing_activation_unit: stops.trailingActivationUnit,
          trailing_offset_usd: stops.trailingOffsetUsd || "30",
          trailing_offset_unit: stops.trailingOffsetUnit,
          disable_tp_on_trailing: stops.disableTpOnTrailing,
          prem_diff_filter_enabled: premDiffEnabled,
          max_prem_diff_pct: Number(maxPremDiffPct) || 10,
          prem_diff_scan_before_minutes: Number(premDiffScanMin) || 30,
          prem_diff_enter_on_timeout: premDiffEnterTimeout,
        },
        Boolean(forceRerun),
      );
    },
    onSuccess: (resp) => {
      setView("results");
      setSavedError("");
      const code = resp.backtest_id || resp.job_id;
      setActiveBacktestId(code);
      setSavedInputs(undefined);
      if (resp.result) {
        setCachedRun({ backtest_id: code, cached: Boolean(resp.cached), result: resp.result });
        void queryClient.invalidateQueries({ queryKey: ["saved-backtests", "manual"] });
      } else {
        setCachedRun(null);
      }
    },
  });

  const jobId = cachedRun ? undefined : run.data?.job_id;
  const job = useQuery({
    queryKey: ["straddle-backtest", symbol, jobId],
    queryFn: async () => gold ? goldOptionsJob(jobId!) : straddleJob(jobId!),
    enabled: Boolean(jobId),
    refetchInterval: ({ state }) => terminalStates.includes(state.data?.status ?? "") ? false : 1000,
  });

  const status = cachedRun ? "SUCCESS" : job.data?.status;
  const rawResult = cachedRun ? cachedRun.result : job.data?.result;
  const inputs = savedInputs ?? run.variables?.data;
  const goldResult = rawResult && "symbol" in rawResult && rawResult.symbol === "XAUT" ? rawResult : undefined;
  const resultLots = Number(inputs?.get("lot_size") || defaultLots(asset.code));
  const result = useMemo(() => {
    if (goldResult) return goldSummary(goldResult, {
      lots: resultLots,
      feeBps: Number(inputs?.get("fee_bps") || 0),
      slippagePoints: Number(inputs?.get("slippage_points") || 0),
    }, INR_PER_USD);
    return rawResult && "gross_pnl_inr" in rawResult && !("symbol" in rawResult) ? rawResult : undefined;
  }, [rawResult, goldResult, resultLots, inputs]);
  const displayBacktestId = result?.backtest_id || cachedRun?.backtest_id || activeBacktestId;
  const coverageSkipped = result?.coverage_skipped_dates;
  const running = Boolean(jobId) && !terminalStates.includes(status ?? "");
  const busy = run.isPending || running;
  const trades = result?.trades ?? [];
  const hasCosts = result?.net_pnl_inr != null;
  const wins = trades.filter((trade) => Number(trade.net_pnl_inr ?? trade.gross_pnl_inr) > 0).length;

  useEffect(() => {
    if (status && terminalStates.includes(status)) {
      void queryClient.invalidateQueries({ queryKey: ["straddle-dates"] });
      void queryClient.invalidateQueries({ queryKey: ["saved-backtests", "manual"] });
    }
  }, [jobId, status, queryClient]);

  const replayContext = {
      settings: {
        symbol: asset.code,
        ...(gold ? { sideways_filter_enabled: sidewaysEnabled, max_spot_move_pct: Number(maxSpotMovePct) } : {}),
        start_date: startDate || dates.data?.start_date || "",
        end_date: endDate || dates.data?.end_date || "",
        entry_time: entryTime,
        exit_time: exitTime || expiryLabel,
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
            initial_capital_usd: result.initial_capital_usd,
            ending_equity_usd: result.ending_equity_usd,
            capital_return_pct: result.capital_return_pct,
            gross_pnl_inr: result.gross_pnl_inr,
            net_pnl_inr: result.net_pnl_inr,
            max_drawdown_inr: result.max_drawdown_inr,
            net_drawdown_inr: result.net_drawdown_inr,
            win_rate_pct: trades.length ? Number(((100 * wins) / trades.length).toFixed(2)) : null,
            entry_price_totals: result.entry_price_totals,
            sample_trades: trades.slice(-8).map((t) => ({
              date: t.date,
              strike: t.strike,
              reason: t.exit_reason,
              gross_pnl_inr: t.gross_pnl_inr,
              net_pnl_inr: t.net_pnl_inr,
            })),
          }
        : null,
      saved_runs_count: savedList.data?.length ?? 0,
  };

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

  function buildFormData() {
    if (!form.current) return null;
    const data = new FormData(form.current);
    if (currency === "INR") {
      data.set("initial_capital_usd", String(Number(convertBacktestAmount(Number(capitalVal), "INR", "USD").toFixed(4))));
    }
    return data;
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedDays.length) {
      setSavedError("Select at least one entry day.");
      return;
    }
    const slVal = Number(stopLoss.value);
    const tpVal = Number(takeProfit.value);
    if (!Number.isFinite(slVal) || slVal <= 0 || !Number.isFinite(tpVal) || tpVal <= 0) {
      setSavedError("Stop loss and take profit must be greater than 0.");
      return;
    }
    if (takeProfit.unit === "percent" && tpVal > 100) {
      setSavedError("Take profit percentage cannot exceed 100% of entry premium.");
      return;
    }
    const stopProblem = stopsError(stops);
    if (stopProblem) {
      setSavedError(stopProblem);
      return;
    }
    setSavedError("");
    const data = buildFormData();
    if (data) run.mutate({ data, forceRerun: false });
  }

  async function loadSavedManualRun(backtestId: string) {
    try {
      setSavedError("");
      const saved = await getSavedBacktest<StraddleSummary | GoldOptionsStraddleResponse>(backtestId);
      setView("results");
      setCachedRun({ backtest_id: saved.backtest_id, cached: true, result: saved.result });
      setActiveBacktestId(saved.backtest_id);
      const p = { ...saved.params };
      if (gold) {
        p.entry_time = p.entry_time_ist;
        p.exit_time = p.exit_time_ist;
        p.lot_size = p.lots_per_leg;
        p.stop_loss = { unit: p.sl_unit, value: p.sl_value };
        p.take_profit = { unit: p.tp_unit, value: p.tp_value };
        setSidewaysEnabled(Boolean(p.sideways_filter_enabled));
        setMaxSpotMovePct(String(p.max_spot_move_pct ?? 1.2));
      }
      const snapshot = new FormData();
      for (const [key, value] of Object.entries(p)) {
        if (value != null && typeof value !== "object") snapshot.set(key, String(value));
      }
      setSavedInputs(snapshot);
      setStops({ ...DEFAULT_STOPS, disableTpOnTrailing: Boolean(p.disable_tp_on_trailing) });
      if (p.initial_capital_usd != null) {
        setCapitalVal(String(convertBacktestAmount(Number(p.initial_capital_usd), "USD", currency)));
      }
      if (typeof p.start_date === "string") setStartDate(p.start_date);
      if (typeof p.end_date === "string") setEndDate(p.end_date);
      if (typeof p.entry_time === "string") setEntryTime(p.entry_time);
      if (typeof p.exit_time === "string" || p.exit_time === null) setExitTime(p.exit_time ? String(p.exit_time) : "");
      if (p.lot_size != null) setLotSize(String(p.lot_size));
      const lots = Number(p.lot_size ?? defaultLots(asset.code));
      const stop = readThreshold(p.stop_loss, lots) ?? readThreshold({ unit: "points", value: p.stop_loss_points }, lots);
      const target = readThreshold(p.take_profit, lots) ?? readThreshold({ unit: "points", value: p.take_profit_points }, lots);
      if (stop) setStopLoss(stop);
      if (target) setTakeProfit(target);
      if (Array.isArray(p.weekdays)) setSelectedDays(p.weekdays.map(Number));
      if (p.fee_bps != null || p.slippage_points != null) {
        const fStr = String(p.fee_bps ?? "0");
        const sStr = String(p.slippage_points ?? "0");
        setFeeBps(fStr);
        setSlippagePts(sStr);
        const fNum = Number(fStr);
        const sNum = Number(sStr);
        setCostPreset(gold && !fNum ? "custom" : presetFor(fNum, sNum));
      }
      if (p.breakeven_enabled != null) patchStops({ breakevenEnabled: Boolean(p.breakeven_enabled) });
      if (p.breakeven_activation_usd != null) patchStops({ breakevenActivationUsd: String(p.breakeven_activation_usd) });
      if (typeof p.breakeven_activation_unit === "string") {
        patchStops({ breakevenUnit: p.breakeven_activation_unit === "percent" ? "percent" : "usd" });
      }
      if (p.breakeven_buffer_usd != null) patchStops({ breakevenBufferUsd: String(p.breakeven_buffer_usd) });
      if (p.trailing_sl_enabled != null) patchStops({ trailingEnabled: Boolean(p.trailing_sl_enabled) });
      if (p.trailing_activation_usd != null) patchStops({ trailingActivationUsd: String(p.trailing_activation_usd) });
      if (typeof p.trailing_activation_unit === "string") {
        patchStops({ trailingActivationUnit: p.trailing_activation_unit === "percent" ? "percent" : "usd" });
      }
      if (p.trailing_offset_usd != null) patchStops({ trailingOffsetUsd: String(p.trailing_offset_usd) });
      if (typeof p.trailing_offset_unit === "string") {
        patchStops({ trailingOffsetUnit: p.trailing_offset_unit === "usd" ? "usd" : "percent" });
      }
    } catch (err) {
      setSavedError(requestError(err, `Could not load saved backtest ${backtestId}.`));
    }
  }

  function exportSummary() {
    if (!result) return;
    const { trades, entry_price_totals, ...fields } = result;
    const scheduled = trades ? scheduledExitTotals(trades) : null;
    const summaryFields = scheduled ? {
      ...fields,
      scheduled_profit_count: scheduled.profit.count,
      scheduled_loss_count: scheduled.loss.count,
      scheduled_breakeven_count: scheduled.breakeven,
      scheduled_profit_inr: (scheduled.profit.cents / 100).toFixed(2),
      scheduled_loss_inr: (scheduled.loss.cents / 100).toFixed(2),
    } : fields;
    const currencyFields = Object.fromEntries(
      Object.entries(summaryFields)
        .filter(([key]) => key.endsWith("_inr"))
        .map(([key, value]) => [key.replace(/_inr$/, "_usd"), (Number(value) / INR_PER_USD).toFixed(2)]),
    );
    downloadCsv([{
      ...(Object.fromEntries(inputs?.entries() ?? [])),
      ...summaryFields,
      ...entry_price_totals,
      ...currencyFields,
    }], `${asset.csvPrefix}-summary.csv`);
  }

  const exitBadge = !exitTime
    ? `${asset.settlementIst} exp`
    : exitTime <= entryTime
      ? "Next day"
      : entryTime >= asset.settlementIst
        ? "Next day"
        : "Same day";

  function applyPresetDays(days: number | "all") {
    const minD = completeness?.start_date ?? dates.data?.start_date ?? "2020-02-04";
    const maxD = completeness?.end_date ?? dates.data?.end_date ?? new Date().toISOString().slice(0, 10);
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

  // Presentation-only derivations for the results bento (all figures already in `result`).
  const tradePnl = trades.map((t) => Number(t.net_pnl_inr ?? t.gross_pnl_inr));
  let running_total = 0;
  const cumulative = tradePnl.map((v) => (running_total += v));
  const lastSeven = tradePnl.slice(-7);
  const losses = tradePnl.filter((v) => v < 0).length;
  const winRate = trades.length ? (100 * wins) / trades.length : null;
  const netPnl = result ? Number(result.net_pnl_inr ?? result.gross_pnl_inr) : 0;
  const drawdownInr = result ? Number(result.net_drawdown_inr ?? result.max_drawdown_inr) : 0;
  const capitalInr = result?.initial_capital_usd == null ? 0 : Number(result.initial_capital_usd) * INR_PER_USD;
  const drawdownShare = capitalInr > 0 ? Math.min(1, Math.abs(drawdownInr) / capitalInr) : 0;
  const capitalChange = result?.capital_return_pct == null ? null : Number(result.capital_return_pct);
  const bars = trades.map((trade, i) => ({
    label: displayDate(trade.date),
    value: tradePnl[i],
    detail: trade.data_source ? trade.data_source.replaceAll("_", " ") : undefined,
  }));
  const savedRuns = savedList.data ?? [];

  function askDelete(item: (typeof savedRuns)[number]) {
    confirm.ask({
      tone: "danger",
      icon: "trash",
      badge: "SAVED RUN",
      title: `Delete Backtest ${compactBacktestId(item.backtest_id)}?`,
      description: item.title || `Remove this saved ${asset.label} straddle backtest from PostgreSQL?`,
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
        if (displayBacktestId === item.backtest_id) {
          setActiveBacktestId("");
        }
        void savedList.refetch();
      },
    });
  }

  return (
    <div className="g-page bt-straddle">
      <div className="g-panel bt-viewbar">
        <StrategyIdeas market={asset.label} context={replayContext} candidates={[
          { title: "Overnight decay", entry: gold ? "22:00" : "23:00", exit: "09:00", stop: 50, target: 40 },
          { title: "Morning session", entry: "09:30", exit: "13:30", stop: 25, target: 20 },
          { title: "Afternoon session", entry: "13:30", exit: "16:30", stop: 30, target: 25 },
          { title: "Early exit", entry: "08:00", exit: "11:00", stop: 20, target: 15 },
        ].map(({ title, entry, exit, stop, target }) => ({
          title, values: `Entry ${entry} IST · Exit ${exit} IST · Stop ${stop}% · Target ${target}%`,
          apply: () => {
            setEntryTime(entry); setExitTime(exit);
            setStopLoss({unit: "percent", value: String(stop)});
            setTakeProfit({unit: "percent", value: String(target)});
            setView("configure");
          },
        }))} />
        <WorkspaceViews label={`${asset.label} backtest workspace`} value={view} onChange={setView}
          options={[{ value: "configure", label: "Configure run" }, { value: "results", label: "Run results", disabled: !jobId && !result }, { value: "saved", label: "Saved runs" }]} />
        {result && <span className="bt-viewbar-meta">Last run <b className={profitClass(String(netPnl))}>{fromInr(netPnl, true)}</b></span>}
      </div>

      <BacktestProgress busy={busy} complete={status === "SUCCESS" && !!jobId} progress={job.data?.progress}
        label={status === "STARTED" ? "Processing options data…" : "Waiting for the backtest worker…"}/>
      <form hidden={view !== "configure"} ref={form} className="bt-config btc-config" onSubmit={onSubmit} aria-label="Straddle replay settings">
        <div className="bt-config-main">
          <Panel id="bt-schedule-heading" className="replay-group" title="Entry schedule" subtitle="When each daily straddle opens and closes">
            <fieldset className="replay-hours">
              <legend>Hours (IST)</legend>
              <div className="fields">
                <label>
                  Entry
                  <CustomTimePicker name="entry_time" ariaLabel="Entry time IST" value={entryTime} onChange={setEntryTime} required />
                </label>
                <label>
                  Exit
                  <CustomTimePicker name="exit_time" ariaLabel="Exit time IST" value={exitTime} onChange={setExitTime} allowClear placeholder={expiryLabel} contextBadge={exitBadge} />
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
                        setSelectedDays((cur) =>
                          e.target.checked ? [...cur, index].sort() : cur.filter((v) => v !== index),
                        )
                      }
                    />
                    {day}
                  </label>
                ))}
              </div>
            </fieldset>
          </Panel>
          <Panel id="bt-capital-heading" className="replay-group" title="Capital & risk limits" subtitle="Position size, margin and premium exits">
            <fieldset className="replay-size">
              <legend>Position size</legend>
              <div className="replay-pair">
                <label>
                  Capital ({currency})
                  <input name="initial_capital_usd" type="number" value={capitalVal} onChange={(e) => setCapitalVal(e.target.value)} min={currency === "INR" ? "0.85" : "0.01"} step="0.0001" required />
                </label>
                <label>
                  Lots per leg
                  <input name="lot_size" type="number" max={gold ? 100000 : undefined} value={lotSize} onChange={(e) => setLotSize(e.target.value)} min="1" step="1" required />
                </label>
              </div>
              <MarginField value={leverage} onChange={setLeverage} spotUsd={feedQuery.data?.spot_usd} lots={Number(lotSize)}
                capitalUsd={currency === "INR" ? Number(capitalVal) / INR_PER_USD : Number(capitalVal)} asset={asset} formatUsd={(v) => fromUsd(v)} />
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
          </Panel>
          <StraddleStopsPanel value={stops} onChange={patchStops} />
          {!gold && (
            <details className="g-panel spatial-disclosure">
              <summary>Leg premium balance filter{premDiffEnabled ? ` · ≤ ${maxPremDiffPct}% (${premDiffScanMin}m pre-scan)` : ""}</summary>
              <div className="fields">
                <label>
                  <input type="checkbox" checked={premDiffEnabled} onChange={(e) => setPremDiffEnabled(e.target.checked)} />
                  Require balanced Call &amp; Put premiums before entry
                </label>
                <label>
                  Max leg difference (%)
                  <input type="number" min="0.5" max="100" step="0.5" disabled={!premDiffEnabled} required={premDiffEnabled}
                    value={maxPremDiffPct} onChange={(e) => setMaxPremDiffPct(e.target.value)} />
                </label>
                <label>
                  Scan before entry (min)
                  <input type="number" min="0" max="180" step="1" disabled={!premDiffEnabled} required={premDiffEnabled}
                    value={premDiffScanMin} onChange={(e) => setPremDiffScanMin(e.target.value)} />
                </label>
                <label>
                  <input type="checkbox" checked={premDiffEnterTimeout} disabled={!premDiffEnabled}
                    onChange={(e) => setPremDiffEnterTimeout(e.target.checked)} />
                  Enter anyway if not matched (unchecked = skip session)
                </label>
              </div>
            </details>
          )}
          {gold && (
            <details className="g-panel spatial-disclosure">
              <summary>Sideways filter{sidewaysEnabled ? " · On" : ""}</summary>
              <div className="fields">
                <label>
                  <input type="checkbox" checked={sidewaysEnabled} onChange={(e) => setSidewaysEnabled(e.target.checked)} />
                  Skip trending sessions
                </label>
                <label>
                  Max 2h spot move (%)
                  <input type="number" min="0.1" max="25" step="0.1" disabled={!sidewaysEnabled} required={sidewaysEnabled}
                    value={maxSpotMovePct} onChange={(e) => setMaxSpotMovePct(e.target.value)} />
                </label>
              </div>
            </details>
          )}
        </div>

        <div className="bt-config-side">
          <aside className="g-panel replay-group bt-run" aria-labelledby="bt-run-heading">
            <header className="g-panel-head">
              <div>
                <h2 id="bt-run-heading">Run configuration</h2>
                <p>{formatBacktestDuration(entrySelection.start_date, entrySelection.end_date) ? `${formatBacktestDuration(entrySelection.start_date, entrySelection.end_date)} · ` : ""}{selectedDays.length} entry days · {entryTime} to {exitTime || expiryLabel} IST</p>
              </div>
              <span className="g-chip-icon" aria-hidden="true"><Icon name="play" width="15" height="15" /></span>
            </header>
            <fieldset className="replay-period">
              <legend>Period (IST)</legend>
              <div className="g-seg bt-presets" role="group" aria-label="Quick period">
                <button type="button" onClick={() => applyPresetDays(7)}>7 Days</button>
                <button type="button" onClick={() => applyPresetDays(14)}>14 Days</button>
                <button type="button" onClick={() => applyPresetDays(30)}>30 Days</button>
                <button type="button" onClick={() => applyPresetDays("all")}>Complete Data</button>
              </div>
              <ReplayCalendar
                initialStart={dates.data?.start_date ?? ""}
                initialEnd={dates.data?.end_date ?? ""}
                minDate={completeness?.start_date ?? dates.data?.start_date ?? undefined}
                maxDate={completeness?.end_date ?? dates.data?.end_date ?? undefined}
                dateStatus={completeness?.date_status}
                valueStart={startDate || undefined}
                valueEnd={endDate || undefined}
                onRangeChange={(s, e) => { setStartDate(s); setEndDate(e); }}
              />
              {dates.isPending && <p className="hint" role="status">Checking combined archive dates…</p>}
              {dates.isError && <p className="hint">Authenticate or verify API to load saved dates.</p>}
            </fieldset>
            <div className="header-controls">
              <div className="inline-label">
                <span>Costs</span>
                <CustomSelect
                  compact
                  align="right"
                  ariaLabel="Fee and slippage preset"
                  value={costPreset}
                  options={gold ? COST_PRESETS.filter((p) => p.value !== "0|0") : COST_PRESETS}
                  onChange={applyCostPreset}
                />
              </div>
              <div className="inline-label replay-currency">
                <span>Currency</span>
                <CustomSelect
                  compact
                  align="right"
                  ariaLabel="Display currency"
                  value={currency}
                  options={[
                    { value: "USD", label: "USD ($)" },
                    { value: "INR", label: "INR (₹)" },
                  ]}
                  onChange={(v) => changeCurrency(v as Currency)}
                />
              </div>
            </div>
            <input type="hidden" name="fee_bps" value={feeBps} />
            <input type="hidden" name="slippage_points" value={slippagePts} />
            {costPreset === "custom" && (
              <div className="inline-form">
                <label>
                  Trading fee (bps per leg notional){gold && " · 0 uses the default fee"}
                  <input type="number" min="0" max="100" step="0.1" value={feeBps} onChange={(e) => setFeeBps(e.target.value)} />
                </label>
                <label>
                  Slippage ({gold ? "Gold pts per leg" : "BTCUSD pts per straddle"})
                  <input type="number" min="0" max="10000" step="0.5" value={slippagePts} onChange={(e) => setSlippagePts(e.target.value)} />
                </label>
              </div>
            )}

            {savedError && view === "configure" && <Notice kind="error">{savedError}</Notice>}
            <button type="submit" className="bt-run-btn" disabled={busy}>
              <Icon name="play" width="15" height="15" /> {run.isPending ? "Queueing…" : running ? "Running…" : "Run backtest"}
            </button>
          </aside>

          {savedRuns.length > 0 && (
            <Panel id="bt-recent-heading" title="Recent runs" subtitle="Load a saved result instantly"
              action={<button type="button" className="g-viewall bt-linkbtn" onClick={() => setView("saved")}>View all<Icon name="arrowRight" width="13" height="13" /></button>}>
              <Rows label="Recent saved runs">
                {savedRuns.slice(0, 3).map((item) => (
                  <Row
                    key={item.backtest_id}
                    onClick={() => void loadSavedManualRun(item.backtest_id)}
                    lead={<Avatar name={compactBacktestId(item.backtest_id)} size={30} />}
                    title={<span className="mono">{compactBacktestId(item.backtest_id)}</span>}
                    meta={`${item.trades_count.toLocaleString()} sessions · ${displayDateTime(item.created_at)}`}
                  >
                    <b className={profitClass(String(item.return_pct))}>{item.return_pct.toFixed(2)}%</b>
                  </Row>
                ))}
              </Rows>
            </Panel>
          )}
        </div>
      </form>

      <div className="results bt-results">
        {savedError && <Notice kind="error">{savedError}</Notice>}
        {run.isError && <Notice kind="error">{requestError(run.error, "Could not queue the backtest. Try again.")}</Notice>}
        {job.isError && <Notice kind="info">Could not check status. Retrying…</Notice>}
        {(status === "FAILURE" || status === "REVOKED") && (
          <Notice kind="error">{job.data?.error ?? "The backtest did not complete. Try again."}</Notice>
        )}
        <BacktestDisplayCurrency.Provider value={currency}>
          {view === "results" && result && (
            <>
              <Panel
                id="straddle-result-heading"
                className="bt-summary"
                title="Backtest summary"
                subtitle={
                  <span className="summary-meta">
                    {displayBacktestId && <Pill tone="accent" dot={false}><span className="mono">{displayBacktestId}</span></Pill>}
                    {cachedRun?.cached && <Pill tone="gain">Loaded from PostgreSQL DB</Pill>}
                    <span>{result.traded_sessions} of {result.requested_sessions} sessions traded</span>
                  </span>
                }
                action={
                  <>
                    <button
                      type="button"
                      className="secondary pill-btn"
                      disabled={busy}
                      onClick={() => {
                        confirm.ask({
                          tone: "warning",
                          icon: "refresh",
                          badge: "RECOMPUTE",
                          title: "Force Rerun Backtest?",
                          description: "Bypass the cached PostgreSQL result and recompute this backtest from the market history.",
                          details: [
                            { label: "Date Range", value: `${displayDate(startDate)} -> ${displayDate(endDate)}` },
                            { label: "Size", value: `${lotSize} lots/leg` },
                          ],
                          confirmLabel: "Force Rerun",
                          onConfirm: () => {
                            const d = buildFormData();
                            if (d) run.mutate({ data: d, forceRerun: true });
                          },
                        });
                      }}
                    >
                      <Icon name="refresh" width="14" height="14" /> Force rerun
                    </button>
                    <button type="button" className="secondary pill-btn" onClick={exportSummary}>
                      <Icon name="download" width="14" height="14" /> Summary CSV
                    </button>
                  </>
                }
              >
                {goldResult && Boolean(goldResult.simulated_sessions) && (
                  <Notice kind="info">{goldResult.simulated_sessions} sessions used simulated option prices based on historical Gold spot data.</Notice>
                )}
                {goldResult && goldResult.skipped_dates.length > 0 && (
                  <Notice kind="info">Skipped {goldResult.skipped_dates.length} sessions{" "}
                    <InfoTip text={goldResult.skipped_dates.map((d) => `${displayDate(d.date)} · ${d.reason.replaceAll("_", " ")}`).join(", ")} />
                  </Notice>
                )}
                {!gold && coverageSkipped && coverageSkipped.length > 0 && (
                  <Notice kind="info">
                    Skipped {coverageSkipped.length} of {result.requested_sessions} sessions with no listed Delta contract coverage{" "}
                    <InfoTip
                      text={`Skipped ${coverageSkipped.length} of ${result.requested_sessions} sessions with no listed Delta contract coverage (${coverageSkipped.map(displayDate).join(", ")}).`}
                    />
                  </Notice>
                )}
                <p className="hint bt-cost-note">
                  {hasCosts
                    ? `Net metrics include ${gold && !Number(result.fee_bps) ? "default" : result.fee_bps} bps leg fees (capped at 3.5% of premium, +18% GST) and ${result.slippage_points} pts/${gold ? "leg" : "straddle"} slippage.`
                    : "Zero-cost gross simulation. Select a Delta fee preset above to model execution costs."}
                  {" "}1 {asset.label} lot = {asset.unitsPerLot} {asset.unit}.
                </p>
              </Panel>

              <Bento key={displayBacktestId} cols="minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr)" className="bt-bento">
                <Panel className="g-rows-2" id="bt-session-pnl" title="Session P&L" subtitle="Each bar is one replayed trade and its data source">
                  <div className="g-figure-line">
                    <span className="g-figure g-count">{result.ending_equity_usd == null ? "—" : <Cents text={fromUsd(Number(result.ending_equity_usd))} />}</span>
                    <Delta value={capitalChange} suffix="capital change">
                      {capitalChange == null ? "—" : signedPercent.format(capitalChange / 100)}
                    </Delta>
                  </div>
                  <dl className="g-facts">
                    <div><dt>Initial capital</dt><dd>{result.initial_capital_usd == null ? "—" : fromUsd(Number(result.initial_capital_usd))}</dd></div>
                    <div><dt>Final capital</dt><dd>{result.ending_equity_usd == null ? "—" : fromUsd(Number(result.ending_equity_usd))}</dd></div>
                  </dl>
                  {bars.length ? (
                    <ThinBars
                      data={bars}
                      format={(v) => fromInr(v, true)}
                      height={210}
                      axisLabels={[bars[0].label, bars[Math.floor(bars.length / 2)].label, bars[bars.length - 1].label]}
                    />
                  ) : (
                    <p className="hint">No trades were taken in this period.</p>
                  )}
                </Panel>
                <KpiCard
                  title={hasCosts ? "Net P&L" : "Gross P&L"}
                  icon="dollar"
                  viz={<Sparkline data={cumulative.length > 1 ? cumulative : [0, 0]} label="Cumulative P&L" />}
                  value={<Cents text={fromInr(netPnl, true)} />}
                  tone={toneOf(netPnl)}
                  foot={hasCosts ? `Gross ${fromInr(Number(result.gross_pnl_inr), true)}` : "Before fees"}
                />
                <KpiCard
                  title="Win rate"
                  icon="trophy"
                  viz={
                    <div className="g-kpi-split">
                      <ul className="g-legend">
                        <li><i className="is-gain" />Won <b>{wins}</b></li>
                        <li><i />Lost <b>{losses}</b></li>
                      </ul>
                      <Gauge value={winRate == null ? null : winRate / 100} label={`Win rate ${winRate == null ? "unknown" : winRate.toFixed(1)}%`} />
                    </div>
                  }
                  value={winRate == null ? "—" : <>{Math.floor(winRate)}<span className="g-cents">{(winRate % 1).toFixed(1).slice(1)}%</span></>}
                  foot={trades.length ? `${((100 * wins) / trades.length).toFixed(1)}% win rate` : "No trades taken"}
                />
                <KpiCard
                  title="Max drawdown"
                  icon="trendDown"
                  viz={<SegBar value={drawdownShare} label="Drawdown as a share of starting capital" />}
                  value={<Cents text={fromInr(drawdownInr)} />}
                  foot={capitalInr > 0 ? `${(drawdownShare * 100).toFixed(1)}% of starting capital` : "Peak to trough"}
                />
                <KpiCard
                  title="Trades taken"
                  icon="listCheck"
                  viz={<MiniBars data={lastSeven.length ? lastSeven : [0]} labels={lastSeven.map((_, i) => `${i - lastSeven.length + 1 || "last"}`)} />}
                  value={trades.length.toLocaleString()}
                  foot={`${result.traded_sessions} of ${result.requested_sessions} sessions`}
                />
              </Bento>

              <Panel id="bt-analysis-heading" className="bt-analysis" title="Performance analysis" subtitle="Equity curve, trade outcomes and monthly breakdown">
                <Suspense fallback={<DataState kind="loading" title="Loading performance analysis…" />}>
                  <RunAnalytics result={result} inputs={inputs} asset={asset} />
                </Suspense>
              </Panel>
            </>
          )}

          {view === "results" && result && trades.length > 0 && (
            <DailyTrades
              key={displayBacktestId || jobId}
              trades={trades}
              entryTotals={result.entry_price_totals}
              totalPnl={result.net_pnl_inr ?? result.gross_pnl_inr}
              totalPercent={result.return_pct}
              totalCommissionInr={result.total_commission_inr}
              hasCosts={hasCosts}
              asset={asset}
              loadTimeline={goldResult ? async (row, signal) => {
                const t = goldResult.trades.find((trade) => trade.date === row.date && trade.ce.entry_ist === row.ce.entry_ist);
                if (!t) throw new Error("Trade unavailable.");
                const timeline = goldResult.timeline_storage === "daily"
                  ? await getGoldTimeline(displayBacktestId, t.date, signal) : t.timeline;
                return goldTimeline({ ...t, timeline }, resultLots, goldResult.resolution === "1m" ? 1 : 5, INR_PER_USD);
              } : undefined}
              timelineContext={{
                backtest_id: displayBacktestId || undefined,
                entry_time: entryTime || "23:00",
                exit_time: exitTime || null,
                initial_capital_usd: currency === "INR" ? String(Number((Number(capitalVal) / INR_PER_USD).toFixed(4))) : capitalVal,
                stop_loss: stopLoss,
                take_profit: takeProfit,
                lot_size: resultLots,
                rebalance_on_imbalance: false,
                fee_bps: feeBps || "0",
                slippage_points: slippagePts || "0",
                breakeven_enabled: stops.breakevenEnabled,
                breakeven_activation_usd: stops.breakevenActivationUsd || "30",
                breakeven_activation_unit: stops.breakevenUnit,
                breakeven_buffer_usd: stops.breakevenBufferUsd || "1",
                trailing_sl_enabled: stops.trailingEnabled,
                trailing_activation_usd: stops.trailingActivationUsd || "30",
                trailing_activation_unit: stops.trailingActivationUnit,
                trailing_offset_usd: stops.trailingOffsetUsd || "30",
                trailing_offset_unit: stops.trailingOffsetUnit,
              }}
            />
          )}

          {view === "saved" && (savedList.isPending ? <Panel><DataState kind="loading" title="Loading saved runs…" /></Panel> :
            savedList.isError ? <Panel><DataError title="Could not load saved runs" error={savedList.error} retry={() => void savedList.refetch()} /></Panel> :
            !savedRuns.length ? <Panel><Empty icon="history" title={`No saved ${asset.label} runs`} detail="Completed simulations appear here." /></Panel> : (
            <Panel
              id="bt-saved-heading"
              title={`Saved strategy backtests (${savedRuns.length})`}
              subtitle="Persisted in PostgreSQL DB with unique backtest IDs. Click any row to load results instantly without re-running."
            >
              <div className="g-rows bt-saved" role="list" aria-label="Saved backtests">
                {savedRuns.map((item) => {
                  const pnlTone = toneOf(item.net_pnl_usd);
                  const runnerName = item.run_by?.name || (item.owned === false ? "Shared user" : "Workspace Operator");
                  return (
                    <div
                      key={item.backtest_id}
                      role="listitem"
                      className={`g-row is-link bt-saved-row ${displayBacktestId === item.backtest_id ? "is-selected" : ""}`}
                      onClick={() => void loadSavedManualRun(item.backtest_id)}
                    >
                      <Avatar
                        src={item.run_by?.avatar_url}
                        name={runnerName}
                        title={`Run by ${runnerName}`}
                      />
                      <span className="g-row-main" title={backtestConfigTooltip(item)}>
                        <strong className="mono">{compactBacktestId(item.backtest_id)}</strong>
                        <small>{item.title || "—"}</small>
                        <small>
                          {item.trades_count.toLocaleString()} sessions · Max DD {item.drawdown_pct.toFixed(2)}% · Saved {displayDateTime(item.created_at)} IST · Run by <b>{runnerName}</b>
                        </small>
                      </span>
                      <span className="g-row-end">
                        <Pill tone={toneOf(item.return_pct)}>{item.return_pct.toFixed(2)}%</Pill>
                        <b className={pnlTone === "neutral" ? undefined : `is-${pnlTone}`}>{item.net_pnl_usd != null ? fromUsd(item.net_pnl_usd) : "—"}</b>
                        <button
                          type="button"
                          className="secondary row-action"
                          onClick={(e) => {
                            e.stopPropagation();
                            void loadSavedManualRun(item.backtest_id);
                          }}
                        >
                          Load run
                        </button>
                        {item.owned === false ? <Pill dot={false} reason="Saved by another user. Anyone can open it; only its creator can delete it.">Shared</Pill> : (
                          <button
                            type="button"
                            className="secondary row-action loss"
                            onClick={(e) => {
                              e.stopPropagation();
                              askDelete(item);
                            }}
                          >
                            <Icon name="trash" width="14" height="14" /> Delete
                          </button>
                        )}
                      </span>
                    </div>
                  );
                })}
              </div>
            </Panel>
          ))}
        </BacktestDisplayCurrency.Provider>
      </div>

      {feedQuery.data && (
        <Panel id="bt-feed-heading" className="bt-feed-panel" title={`Live ${asset.label} options feed`}
          subtitle={`Delta Exchange India · live mark, bid/ask, IV and ${asset.settlementIst} IST settlement`}
          action={<CustomSelect compact align="right" ariaLabel="Preview expiry cycle" value={previewExpiry}
            onChange={(v) => setPreviewExpiry(v as typeof previewExpiry)}
            options={[{ value: "daily", label: "Daily" }, { value: "next_day", label: "Next day" }, { value: "weekly", label: "Weekly" }]} />}>
          <OptionsFeedKpis feed={feedQuery.data} lots={Number(lotSize) || defaultLots(asset.code)} spotLabel={gold ? "Gold spot (.DEXAUTUSD)" : "BTC Spot (.DEXBTUSD)"} />
          {feedQuery.data.chain.length > 0 && (
            <details className="spatial-disclosure">
              <summary>Explore {asset.label} option marks</summary>
              <OptionChainScene key={feedQuery.data.active_expiry} asset={asset.label} feed={feedQuery.data} />
            </details>
          )}
        </Panel>
      )}
      {confirm.dialog}
    </div>
  );
}

/** Formatted money string with dimmed cents (works for INR or USD display strings). */
function Cents({ text }: { text: string }) {
  const dot = text.lastIndexOf(".");
  return dot < 0 ? <>{text}</> : <>{text.slice(0, dot)}<span className="g-cents">{text.slice(dot)}</span></>;
}
