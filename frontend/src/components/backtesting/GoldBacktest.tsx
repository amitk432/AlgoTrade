import { RefreshButton } from "../ui/RefreshButton";
import { DateField } from "../ui/Calendar";
import { BacktestProgress } from "./BacktestProgress";
import { StrategyIdeas } from "./StrategyIdeas";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  deleteGoldBacktest,
  getGoldBacktest,
  goldBacktestMeta,
  listGoldBacktests,
  runGoldBacktest,
  runGoldFiboSplit,
  runGoldMtfBacktest,
  refreshGoldArchive,
  type GoldBacktestRequest,
  type GoldBacktestResponse,
  type GoldBacktestTrade,
  type GoldDirection,
  type GoldFiboSplitResponse,
  type GoldFundingMode,
  type GoldMtfResponse,
  type GoldSessionPreset,
  type GoldSizingMode,
  type GoldStopKind,
  type GoldTemplate,
  type GoldTrailingKind,
  type SavedGoldBacktestSummary,
} from "../../api/goldApi";
import { downloadCsv } from "../../utils/csv";
import { formatMoney } from "../../utils/finance";
import { useBalanceVisibility } from "../ui/BalanceVisibility";
import { CustomSelect } from "../ui/CustomSelect";
import { useConfirmDialog } from "../ui/ConfirmDialog";
import { Icon } from "../ui/Icon";
import { SortTh, TablePagination, useTableData } from "../ui/TableControls";
import {
  CollapsiblePanel,
  DataError,
  DataState,
  InfoTip,
  Notice,
  requestError,
} from "../ui/Workspace";
import {
  Avatar, Bento, Delta, Empty, Gauge, KpiCard, Panel, Pill, Row, Rows, SegBar, Sparkline, ThinBars, toneOf,
} from "../../design/Glass";
import { exitReason } from "../../design/statusReasons";
import { readNumber, shownNumber } from "../../utils/numberField";
import "../../design/pages/gold-backtest.css";

const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const TIMEFRAME_LABELS: Record<number, string> = {
  1: "1m",
  5: "5m",
  15: "15m",
  30: "30m",
  60: "1h",
  120: "2h",
  240: "4h",
  1440: "1d",
};

const EXIT_REASON_LABELS: Record<string, string> = {
  stop: "SL hit",
  stop_gap: "SL hit (gap)",
  target: "TP hit",
  stop_loss: "Stop loss",
  take_profit: "Take profit",
  trailing_stop: "Trailing SL",
  breakeven_stop: "Breakeven SL",
  signal_exit: "Signal exit",
  reverse_signal: "Reverse signal",
  max_hold: "Max hold",
  end_of_range: "End of range",
  end_of_data: "End of range",
  liquidation: "Liquidation",
};

function formatUtcEpoch(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec)) return "—";
  return new Date(sec * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

function formatUtcShort(sec: number): string {
  return new Date(sec * 1000).toISOString().slice(5, 16).replace("T", " ");
}

function defaultParamsFor(tpl: GoldTemplate | undefined): Record<string, number> {
  if (!tpl) return {};
  const out: Record<string, number> = {};
  for (const [k, meta] of Object.entries(tpl.params)) {
    out[k] = meta.default;
  }
  return out;
}

function paramLabel(name: string): string {
  return name.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function GoldBacktest() {
  const queryClient = useQueryClient();
  const confirm = useConfirmDialog();
  const [hiddenBalances] = useBalanceVisibility();

  const metaQuery = useQuery({
    queryKey: ["gold", "backtest", "meta"],
    queryFn: () => goldBacktestMeta("XAUTUSD"),
  });

  const savedQuery = useQuery({
    queryKey: ["gold", "backtests"],
    queryFn: listGoldBacktests,
    retry: 1,
  });

  const templates = metaQuery.data?.templates ?? [];

  const [title, setTitle] = useState("");
  const [template, setTemplate] = useState("ema_cross");
  const [params, setParams] = useState<Record<string, number>>({});
  const [direction, setDirection] = useState<GoldDirection>("both");
  const [signalTfMin, setSignalTfMin] = useState<number>(15);
  const [confirmTfMin, setConfirmTfMin] = useState<number | null>(null);
  const [confirmEma, setConfirmEma] = useState<number>(50);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [capitalUsd, setCapitalUsd] = useState<number>(1000);
  const [leverage, setLeverage] = useState<number>(5);
  const [sizingMode, setSizingMode] = useState<GoldSizingMode>("risk_pct");
  const [sizingValue, setSizingValue] = useState<number>(1);
  const [stopKind, setStopKind] = useState<GoldStopKind>("atr");
  const [stopValue, setStopValue] = useState<number>(2);
  const [targetKind, setTargetKind] = useState<GoldStopKind>("atr");
  const [targetValue, setTargetValue] = useState<number>(4);
  const [trailingKind, setTrailingKind] = useState<GoldTrailingKind>("none");
  const [trailingValue, setTrailingValue] = useState<number>(0);
  const [trailingActivateR, setTrailingActivateR] = useState<number>(0);
  const [breakevenR, setBreakevenR] = useState<string>("");
  const [maxHoldBars, setMaxHoldBars] = useState<string>("");
  const [sessionPreset, setSessionPreset] = useState<GoldSessionPreset>("all");
  const [weekdays, setWeekdays] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
  const [halfSpreadTicks, setHalfSpreadTicks] = useState<number>(1);
  const [slippageTicks, setSlippageTicks] = useState<number>(1);
  const [feeMultiplier, setFeeMultiplier] = useState<number>(1);
  const [funding, setFunding] = useState<GoldFundingMode>("estimated");

  const [view, setView] = useState<"configure" | "fibo" | "results" | "saved">("configure");
  const [activeRun, setActiveRun] = useState<GoldBacktestResponse | null>(null);
  const [mtfTimeframes, setMtfTimeframes] = useState<number[]>([15, 60, 240, 1440]);
  const [mtfResult, setMtfResult] = useState<GoldMtfResponse | null>(null);
  const [fiboTfs, setFiboTfs] = useState<number[]>([1, 5, 15, 30, 60, 240]);
  const [fiboSource, setFiboSource] = useState<"delta" | "mt5">("delta");
  const [fiboMt5Dataset, setFiboMt5Dataset] = useState<string>("");
  const [fiboLookback, setFiboLookback] = useState<number>(50);
  const [fiboLvl1, setFiboLvl1] = useState<number>(0.5);
  const [fiboLvl2, setFiboLvl2] = useState<number>(0.618);
  const [fiboSlBuf, setFiboSlBuf] = useState<number>(0.05);
  const [fiboMinSwing, setFiboMinSwing] = useState<number>(0.25);
  const [fiboRiskPct, setFiboRiskPct] = useState<number>(1.0);
  const [fiboLeverage, setFiboLeverage] = useState<number>(10);
  const [fiboExpireBars, setFiboExpireBars] = useState<number>(12);
  const [fiboMaker, setFiboMaker] = useState<boolean>(true);
  const [fiboResult, setFiboResult] = useState<GoldFiboSplitResponse | null>(null);
  const [fiboSelectedTf, setFiboSelectedTf] = useState<number | null>(null);
  const [showEquityTable, setShowEquityTable] = useState(false);
  const [outcomeFilter, setOutcomeFilter] = useState<"all" | "wins" | "losses">("all");
  const [formNotice, setFormNotice] = useState<{ kind: "error" | "success" | "info"; text: string } | null>(null);

  const activeTemplate = useMemo(
    () => templates.find((t) => t.name === template) ?? templates[0],
    [templates, template]
  );

  useEffect(() => {
    if (!metaQuery.data) return;
    if (!startDate && metaQuery.data.start_date) setStartDate(metaQuery.data.start_date);
    if (!endDate && metaQuery.data.end_date) setEndDate(metaQuery.data.end_date);
    if (templates.length && !templates.some((t) => t.name === template)) {
      setTemplate(templates[0].name);
      setParams(defaultParamsFor(templates[0]));
    } else if (activeTemplate && Object.keys(params).length === 0) {
      setParams(defaultParamsFor(activeTemplate));
    }
  }, [metaQuery.data, templates, template, activeTemplate, startDate, endDate, params]);

  function handleTemplateChange(nextName: string) {
    setTemplate(nextName);
    const nextTpl = templates.find((t) => t.name === nextName);
    setParams(defaultParamsFor(nextTpl));
  }

  function handleResetDefaults() {
    const first = templates.find((t) => t.name === "ema_cross") ?? templates[0];
    setTitle("");
    if (first) {
      setTemplate(first.name);
      setParams(defaultParamsFor(first));
    }
    setDirection("both");
    setSignalTfMin(15);
    setConfirmTfMin(null);
    setConfirmEma(50);
    setStartDate(metaQuery.data?.start_date ?? "");
    setEndDate(metaQuery.data?.end_date ?? "");
    setCapitalUsd(1000);
    setLeverage(5);
    setSizingMode("risk_pct");
    setSizingValue(1);
    setStopKind("atr");
    setStopValue(2);
    setTargetKind("atr");
    setTargetValue(4);
    setTrailingKind("none");
    setTrailingValue(0);
    setTrailingActivateR(0);
    setBreakevenR("");
    setMaxHoldBars("");
    setSessionPreset("all");
    setWeekdays([0, 1, 2, 3, 4, 5, 6]);
    setHalfSpreadTicks(1);
    setSlippageTicks(1);
    setFeeMultiplier(1);
    setFunding("estimated");
    setFormNotice(null);
  }

  function buildPayload(): GoldBacktestRequest | null {
    if (!startDate || !endDate) {
      setFormNotice({ kind: "error", text: "Choose both a start date and end date inside the snapshot window." });
      return null;
    }
    if (startDate > endDate) {
      setFormNotice({ kind: "error", text: "Start date must be on or before end date." });
      return null;
    }
    if (sizingMode === "risk_pct" && stopKind === "none") {
      setFormNotice({ kind: "error", text: "Risk % sizing requires a stop loss (select ATR, % or USD stop)." });
      return null;
    }
    if (!weekdays.length) {
      setFormNotice({ kind: "error", text: "Select at least one active weekday." });
      return null;
    }
    const cleanSizingValue = sizingMode === "fixed_contracts" ? Math.max(1, Math.round(sizingValue)) : sizingValue;
    return {
      title: title.trim() || null,
      symbol: "XAUTUSD",
      template: activeTemplate?.name ?? template,
      params,
      direction,
      signal_tf_min: signalTfMin,
      confirm_tf_min: confirmTfMin,
      confirm_ema: confirmEma,
      start_date: startDate,
      end_date: endDate,
      capital_usd: capitalUsd,
      leverage,
      sizing_mode: sizingMode,
      sizing_value: cleanSizingValue,
      stop_kind: stopKind,
      stop_value: stopKind === "none" ? 0 : stopValue,
      target_kind: targetKind,
      target_value: targetKind === "none" ? 0 : targetValue,
      trailing_kind: trailingKind,
      trailing_value: trailingKind === "none" ? 0 : trailingValue,
      trailing_activate_r: trailingActivateR,
      breakeven_r: breakevenR.trim() ? Number(breakevenR) : null,
      max_hold_bars: maxHoldBars.trim() ? Math.max(1, Math.round(Number(maxHoldBars))) : null,
      session_preset: sessionPreset,
      weekdays,
      half_spread_ticks: halfSpreadTicks,
      slippage_ticks: slippageTicks,
      fee_multiplier: feeMultiplier,
      funding,
      save_run: true,
    };
  }

  const [runProgress,setRunProgress] = useState<import("../../api/backtestApi").RunProgress>("");
  const refreshArchive = useMutation({
    mutationFn: () => refreshGoldArchive(setRunProgress),
    onMutate: () => setRunProgress(""),
    onSuccess: () => { void metaQuery.refetch(); setFormNotice({kind:"success", text:"Delta Exchange archive refreshed."}); },
    onError: err => setFormNotice({kind:"error",text:requestError(err,"Archive refresh failed.")}),
  });
  const runMutation = useMutation({
    mutationFn: (payload:GoldBacktestRequest) => runGoldBacktest(payload, setRunProgress),
    onMutate: () => setRunProgress(""),
    onSuccess: (data) => {
      setActiveRun(data);
      setView("results");
      setFormNotice({
        kind: "success",
        text: `Backtest complete (${data.summary.trades} trades${data.backtest_id ? ` · saved as ${data.backtest_id}` : ""}).`,
      });
      void queryClient.invalidateQueries({ queryKey: ["gold", "backtests"] });
    },
    onError: (err) => {
      setFormNotice({ kind: "error", text: requestError(err, "Gold backtest failed.") });
    },
  });

  const mtfMutation = useMutation({
    mutationFn: (payload: GoldBacktestRequest & { timeframes: number[] }) => runGoldMtfBacktest(payload),
    onSuccess: (data) => {
      setMtfResult(data);
      setFormNotice({
        kind: "success",
        text: `Multi-timeframe comparison complete across ${data.results.length} timeframes (${data.template}).`,
      });
    },
    onError: (err) => {
      setFormNotice({ kind: "error", text: requestError(err, "Multi-timeframe comparison failed.") });
    },
  });

  const mt5DatasetsQuery = useQuery({
    queryKey: ["mt5", "datasets"],
    queryFn: async () => (await (await import("../../api/axios")).api.get<Array<{ dataset_id: string; broker: string; timeframe: string; rows: number; spec: { symbol: string } }>>("/backtests/mt5/datasets")).data,
    enabled: view === "fibo" && fiboSource === "mt5",
    retry: 1,
  });

  useEffect(() => {
    if (fiboSource === "mt5" && !fiboMt5Dataset && mt5DatasetsQuery.data?.length) {
      setFiboMt5Dataset(mt5DatasetsQuery.data[0].dataset_id);
    }
  }, [fiboSource, fiboMt5Dataset, mt5DatasetsQuery.data]);

  const fiboSplitMutation = useMutation({
    mutationFn: async (payload: Parameters<typeof runGoldFiboSplit>[0]) => {
      if (fiboSource === "mt5") {
        const { api } = await import("../../api/axios");
        return (await api.post<GoldFiboSplitResponse>("/backtests/mt5/fibo-split", { ...payload, dataset_id: fiboMt5Dataset })).data;
      }
      return runGoldFiboSplit(payload);
    },
    onSuccess: (data) => {
      setFiboResult(data);
      setFiboSelectedTf(data.results[0]?.tf_min ?? null);
      setFormNotice({
        kind: "success",
        text: `Fibo split (${data.config.level_1}/${data.config.level_2}) complete across ${data.results.length} timeframe(s).`,
      });
    },
    onError: (err) => {
      setFormNotice({ kind: "error", text: requestError(err, "Fibo split backtest failed.") });
    },
  });

  function toggleFiboTf(tf: number) {
    setFiboTfs((prev) =>
      prev.includes(tf)
        ? (prev.length > 1 ? prev.filter((x) => x !== tf) : prev)
        : (prev.length < 8 ? [...prev, tf].sort((a, b) => a - b) : prev)
    );
  }

  function handleRunFiboSplit(e: FormEvent) {
    e.preventDefault();
    setFormNotice(null);
    if (fiboSource === "delta" && (!startDate || !endDate)) {
      setFormNotice({ kind: "error", text: "Select start and end dates first." });
      return;
    }
    if (fiboSource === "mt5" && !fiboMt5Dataset) {
      setFormNotice({ kind: "error", text: "Select an imported MT5 dataset first." });
      return;
    }
    if (fiboLvl1 >= fiboLvl2) {
      setFormNotice({ kind: "error", text: "First Fib level must be smaller than second level (e.g. 0.50 < 0.618)." });
      return;
    }
    fiboSplitMutation.mutate({
      symbol: "XAUTUSD",
      start_date: startDate || "2025-01-01",
      end_date: endDate || "2026-12-20",
      timeframes: fiboTfs,
      lookback: fiboLookback,
      level_1: fiboLvl1,
      level_2: fiboLvl2,
      sl_buffer_pct: fiboSlBuf,
      min_swing_pct: fiboMinSwing,
      direction,
      capital_usd: capitalUsd,
      leverage: fiboLeverage,
      risk_pct: fiboRiskPct,
      pending_expire_bars: fiboExpireBars,
      slippage_ticks: slippageTicks,
      fee_multiplier: feeMultiplier,
      maker_entry: fiboMaker,
    });
  }

  function toggleMtfTf(tf: number) {
    setMtfTimeframes((prev) =>
      prev.includes(tf)
        ? (prev.length > 2 ? prev.filter((x) => x !== tf) : prev)
        : (prev.length < 6 ? [...prev, tf].sort((a, b) => a - b) : prev)
    );
  }

  function handleRunMtf() {
    setFormNotice(null);
    const payload = buildPayload();
    if (!payload) return;
    if (mtfTimeframes.length < 2) {
      setFormNotice({ kind: "error", text: "Select at least 2 timeframes to compare." });
      return;
    }
    mtfMutation.mutate({ ...payload, timeframes: mtfTimeframes, save_run: false });
  }

  const loadMutation = useMutation({
    mutationFn: getGoldBacktest,
    onSuccess: (data) => {
      setActiveRun(data);
      setView("results");
      setFormNotice({ kind: "info", text: `Loaded saved backtest ${data.backtest_id ?? data.title}.` });
    },
    onError: (err) => {
      setFormNotice({ kind: "error", text: requestError(err, "Could not load saved Gold backtest.") });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: deleteGoldBacktest,
    onSuccess: (_, backtestId) => {
      if (activeRun?.backtest_id === backtestId) { setActiveRun(null); setView("saved"); }
      void queryClient.invalidateQueries({ queryKey: ["gold", "backtests"] });
    },
    onError: (err) => {
      setFormNotice({ kind: "error", text: requestError(err, "Failed to delete saved backtest.") });
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormNotice(null);
    const payload = buildPayload();
    if (!payload) return;
    runMutation.mutate(payload);
  }

  function toggleWeekday(dayIdx: number) {
    setWeekdays((prev) =>
      prev.includes(dayIdx) ? prev.filter((d) => d !== dayIdx) : [...prev, dayIdx].sort((a, b) => a - b)
    );
  }

  const filteredTrades = useMemo(() => {
    const rows = activeRun?.trades ?? [];
    if (outcomeFilter === "wins") return rows.filter((t) => t.net_usd > 0);
    if (outcomeFilter === "losses") return rows.filter((t) => t.net_usd <= 0);
    return rows;
  }, [activeRun, outcomeFilter]);

  const tradeTable = useTableData<GoldBacktestTrade, "entry_time" | "direction" | "qty" | "entry_price" | "exit_price" | "net_usd" | "fees_usd" | "reason" | "bars_held">(
    filteredTrades,
    {
      defaultSort: { key: "entry_time", dir: "desc" },
      initialPageSize: 15,
      accessors: {
        entry_time: (r) => r.entry_time,
        direction: (r) => r.direction,
        qty: (r) => r.qty,
        entry_price: (r) => r.entry_price,
        exit_price: (r) => r.exit_price,
        net_usd: (r) => r.net_usd,
        fees_usd: (r) => r.fees_usd + r.funding_usd,
        reason: (r) => r.reason,
        bars_held: (r) => r.bars_held,
      },
    }
  );

  const maskMoney = (v: number | null | undefined, signed = false) =>
    hiddenBalances ? "••••" : formatMoney(v, "USD", 85, signed);

  const summary = activeRun?.summary;
  const chartPoints = useMemo(() => {
    const raw = activeRun?.equity_curve ?? [];
    if (raw.length <= 240) {
      return raw.map((p) => ({ ...p, label: formatUtcShort(p.time) }));
    }
    const step = Math.ceil(raw.length / 240);
    return raw
      .filter((_, idx) => idx % step === 0 || idx === raw.length - 1)
      .map((p) => ({ ...p, label: formatUtcShort(p.time) }));
  }, [activeRun]);

  function exportTradesCsv() {
    if (!activeRun) return;
    downloadCsv(
      activeRun.trades.map((t) => ({
        Direction: t.direction === 1 ? "LONG" : "SHORT",
        Qty: t.qty,
        "Entry UTC": formatUtcEpoch(t.entry_time),
        "Exit UTC": formatUtcEpoch(t.exit_time),
        "Entry Price": t.entry_price,
        "Exit Price": t.exit_price,
        "Stop Price": t.stop_price ?? "",
        "Target Price": t.target_price ?? "",
        "Gross USD": t.gross_usd,
        "Fees USD": t.fees_usd,
        "Funding USD": t.funding_usd,
        "Net USD": t.net_usd,
        Reason: t.reason,
        "MAE USD": t.mae_usd,
        "MFE USD": t.mfe_usd,
        "Bars Held": t.bars_held,
        Ambiguous: t.ambiguous ? "yes" : "no",
      })),
      `${activeRun.backtest_id ?? "gold-backtest"}-trades.csv`
    );
  }

  function exportEquityCsv() {
    if (!activeRun) return;
    downloadCsv(
      activeRun.equity_curve.map((pt) => ({
        "Timestamp UTC": formatUtcEpoch(pt.time),
        "Equity USD": pt.equity_usd,
      })),
      `${activeRun.backtest_id ?? "gold-backtest"}-equity.csv`
    );
  }

  const tfOptions = (metaQuery.data?.timeframes ?? [1, 5, 15, 30, 60, 240, 1440]).map((tf) => ({
    value: String(tf),
    label: TIMEFRAME_LABELS[tf] ?? `${tf}m`,
  }));

  const templateOptions = templates.map((t) => ({
    value: t.name,
    label: t.title,
    description: t.description,
  }));

  const tradeBars = (activeRun?.trades ?? []).map((trade) => ({
    label: formatUtcEpoch(trade.exit_time),
    value: trade.net_usd,
    detail: EXIT_REASON_LABELS[trade.reason] ?? trade.reason,
  }));
  const equitySeries = chartPoints.map((p) => p.equity_usd);

  return (
    <div className="stack gold-workbench gold-bt">
      <div className="g-panel bt-viewbar">
      <StrategyIdeas market="Gold futures" context={{ template, direction, params, startDate, endDate, summary }}
        candidates={templates.slice(0, 10).map(t => ({
          title: t.title,
          values: Object.entries(defaultParamsFor(t)).map(([key, value]) => key + " " + value).join(" · "),
          apply: () => { handleTemplateChange(t.name); setView("configure"); },
        }))} />
      <nav className="gold-views" aria-label="Gold backtest workspace">
        {(["configure", "fibo", "results", "saved"] as const).map(item => (
          <button key={item} type="button" aria-pressed={view === item}
            disabled={item === "results" && !activeRun} onClick={() => setView(item)}>
            {item === "configure" ? "Configure run" : item === "fibo" ? "Fibo 50/61.8 MTF" : item === "results" ? "Run results" : "Saved runs"}
            {item === "saved" && savedQuery.data && <small>{savedQuery.data.length}</small>}
          </button>
        ))}
      </nav>
      </div>
      {formNotice && <Notice kind={formNotice.kind}>{formNotice.text}</Notice>}
      <BacktestProgress busy={refreshArchive.isPending} complete={refreshArchive.isSuccess} progress={runProgress} label="Refreshing Delta Exchange candles…"/>
      <BacktestProgress busy={runMutation.isPending} complete={runMutation.isSuccess} progress={runProgress} label="Preparing Gold futures candles…"/>
      {view === "configure" && <form className="gold-bt-config gold-config-layout" onSubmit={handleSubmit} aria-label="Gold futures backtest configuration">
        <div className="gold-bt-main">
          <Panel id="gold-fut-strategy" title="Strategy setup" subtitle="Template, signal timeframe and direction">
<div className="gold-field-grid gold-signal-grid">
          <div className="field">
            <div className="gold-field-label">
              Strategy template
              {activeTemplate && <InfoTip text={activeTemplate.description} />}
            </div>
            <CustomSelect
              value={activeTemplate?.name ?? template}
              onChange={handleTemplateChange}
              options={templateOptions.length ? templateOptions : [{ value: "ema_cross", label: "EMA Crossover" }]}
              ariaLabel="Gold strategy template"
            />
          </div>
          <div className="field">
            <label htmlFor="gold-bt-tf">Signal timeframe</label>
            <CustomSelect
              value={String(signalTfMin)}
              onChange={(v) => setSignalTfMin(Number(v))}
              options={tfOptions}
              ariaLabel="Signal timeframe"
            />
          </div>
          <div className="field">
            <label htmlFor="gold-bt-dir">Direction</label>
            <CustomSelect
              value={direction}
              onChange={(v) => setDirection(v as GoldDirection)}
              options={[
                { value: "both", label: "Long & Short" },
                { value: "long", label: "Long Only" },
                { value: "short", label: "Short Only" },
              ]}
              ariaLabel="Trade direction"
            />
          </div>
          </div>
        {activeTemplate && Object.keys(activeTemplate.params).length > 0 && (
          <div className="gold-parameters">
            <h3>
              Signal parameters
            </h3>
            <div className="gold-field-grid">
              {Object.entries(activeTemplate.params).map(([key, bounds]) => (
                <div className="field" key={key}>
                  <label htmlFor={`gold-param-${key}`}>
                    {paramLabel(key)} <span className="muted">({bounds.min}–{bounds.max})</span>
                  </label>
                  <input
                    id={`gold-param-${key}`}
                    type="number"
                    min={bounds.min}
                    max={bounds.max}
                    step={bounds.max <= 10 ? "any" : "1"}
                    required
                    value={shownNumber(params[key] ?? bounds.default)}
                    onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
                    onChange={(e) =>
                      setParams((prev) => ({
                        ...prev,
                        [key]: readNumber(e),
                      }))
                    }
                  />
                </div>
              ))}
            </div>
          </div>
        )}

          </Panel>
          <Panel id="gold-fut-capital" title="Capital & position sizing" subtitle="Starting equity, leverage and how each trade is sized">
<div className="gold-field-grid">
          <div className="field">
            <label htmlFor="gold-bt-capital">Initial capital (USD)</label>
            <input
              id="gold-bt-capital"
              type="number"
              min={10}
              max={10000000}
              step="any"
              required
              value={shownNumber(capitalUsd)}
              onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
              onChange={(e) => setCapitalUsd(readNumber(e))}
            />
          </div>
          <div className="field">
            <label htmlFor="gold-bt-lev">Leverage (1–20x)</label>
            <input
              id="gold-bt-lev"
              type="number"
              min={1}
              max={20}
              step="1"
              required
              value={shownNumber(leverage)}
              onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
              onChange={(e) => setLeverage(readNumber(e))}
            />
          </div>
          <div className="field">
            <label htmlFor="gold-bt-sizing">Position sizing mode</label>
            <CustomSelect
              value={sizingMode}
              onChange={(v) => setSizingMode(v as GoldSizingMode)}
              options={[
                { value: "risk_pct", label: "Risk % of equity" },
                { value: "notional_pct", label: "Notional % of equity" },
                { value: "fixed_contracts", label: "Fixed contracts" },
              ]}
              ariaLabel="Position sizing mode"
            />
          </div>
          <div className="field">
            <label htmlFor="gold-bt-sizing-val">
              {sizingMode === "fixed_contracts" ? "Contracts (integer)" : "Sizing (%)"}
            </label>
            <input
              id="gold-bt-sizing-val"
              type="number"
              min={sizingMode === "fixed_contracts" ? 1 : 0.05}
              max={sizingMode === "fixed_contracts" ? 100000 : 100}
              step={sizingMode === "fixed_contracts" ? "1" : "0.05"}
              required
              value={shownNumber(sizingValue)}
              onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
              onChange={(e) => setSizingValue(readNumber(e))}
            />
          </div>
          </div>
          </Panel>
          <Panel id="gold-fut-exits" title="Exit rules" subtitle="Stop loss and take profit models">
<div className="gold-field-grid">
          <div className="field">
            <label htmlFor="gold-bt-stop-kind">Stop loss model</label>
            <CustomSelect
              value={stopKind}
              onChange={(v) => setStopKind(v as GoldStopKind)}
              options={[
                { value: "atr", label: "ATR multiple" },
                { value: "pct", label: "Price move (%)" },
                { value: "usd", label: "Fixed risk (USD)" },
                { value: "none", label: "No stop loss" },
              ]}
              ariaLabel="Stop loss model"
            />
          </div>
          <div className="field">
            <label htmlFor="gold-bt-stop-val">Stop value</label>
            <input
              id="gold-bt-stop-val"
              type="number"
              min={0}
              step="any"
              disabled={stopKind === "none"}
              required
              value={shownNumber(stopKind === "none" ? 0 : stopValue)}
              onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
              onChange={(e) => setStopValue(readNumber(e))}
            />
          </div>
          <div className="field">
            <label htmlFor="gold-bt-target-kind">Take profit model</label>
            <CustomSelect
              value={targetKind}
              onChange={(v) => setTargetKind(v as GoldStopKind)}
              options={[
                { value: "atr", label: "ATR multiple" },
                { value: "pct", label: "Price move (%)" },
                { value: "usd", label: "Fixed gain (USD)" },
                { value: "none", label: "No fixed target" },
              ]}
              ariaLabel="Take profit model"
            />
          </div>
          <div className="field">
            <label htmlFor="gold-bt-target-val">Target value</label>
            <input
              id="gold-bt-target-val"
              type="number"
              min={0}
              step="any"
              disabled={targetKind === "none"}
              required
              value={shownNumber(targetKind === "none" ? 0 : targetValue)}
              onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
              onChange={(e) => setTargetValue(readNumber(e))}
            />
          </div>
          </div>
          </Panel>
          <CollapsiblePanel title="Advanced execution, trailing stop & session filters" defaultOpen={false}>
            <div className="gold-field-grid">
              <div className="field">
                <label htmlFor="gold-bt-confirm-tf">Higher-TF EMA filter</label>
                <CustomSelect
                  value={confirmTfMin == null ? "off" : String(confirmTfMin)}
                  onChange={(v) => setConfirmTfMin(v === "off" ? null : Number(v))}
                  options={[
                    { value: "off", label: "Disabled" },
                    { value: "60", label: "1h EMA" },
                    { value: "240", label: "4h EMA" },
                    { value: "1440", label: "1d EMA" },
                  ]}
                  ariaLabel="Higher timeframe filter"
                />
              </div>

              <div className="field">
                <label htmlFor="gold-bt-confirm-ema">Filter EMA length</label>
                <input
                  id="gold-bt-confirm-ema"
                  type="number"
                  min={5}
                  max={250}
                  disabled={confirmTfMin == null}
                  required
                  value={shownNumber(confirmEma)}
                  onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
                  onChange={(e) => setConfirmEma(readNumber(e))}
                />
              </div>

              <div className="field">
                <label htmlFor="gold-bt-trail-kind">Trailing stop</label>
                <CustomSelect
                  value={trailingKind}
                  onChange={(v) => setTrailingKind(v as GoldTrailingKind)}
                  options={[
                    { value: "none", label: "None" },
                    { value: "atr", label: "ATR trail" },
                    { value: "pct", label: "Percent trail" },
                  ]}
                  ariaLabel="Trailing stop model"
                />
              </div>

              <div className="field">
                <label htmlFor="gold-bt-trail-val">Trailing distance</label>
                <input
                  id="gold-bt-trail-val"
                  type="number"
                  min={0}
                  step="any"
                  disabled={trailingKind === "none"}
                  required
                  value={shownNumber(trailingKind === "none" ? 0 : trailingValue)}
                  onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
                  onChange={(e) => setTrailingValue(readNumber(e))}
                />
              </div>

              <div className="field">
                <label htmlFor="gold-bt-trail-r">Trail activate (R)</label>
                <input
                  id="gold-bt-trail-r"
                  type="number"
                  min={0}
                  step="any"
                  disabled={trailingKind === "none"}
                  required
                  value={shownNumber(trailingActivateR)}
                  onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
                  onChange={(e) => setTrailingActivateR(readNumber(e))}
                />
              </div>

              <div className="field">
                <label htmlFor="gold-bt-be-r">Breakeven trigger (R, optional)</label>
                <input
                  id="gold-bt-be-r"
                  type="number"
                  min={0}
                  step="any"
                  placeholder="Off"
                  value={breakevenR}
                  onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
                  onChange={(e) => setBreakevenR(e.target.value)}
                />
              </div>

              <div className="field">
                <label htmlFor="gold-bt-max-hold">Max hold bars (optional)</label>
                <input
                  id="gold-bt-max-hold"
                  type="number"
                  min={1}
                  step="1"
                  placeholder="Unlimited"
                  value={maxHoldBars}
                  onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
                  onChange={(e) => setMaxHoldBars(e.target.value)}
                />
              </div>

              <div className="field">
                <label htmlFor="gold-bt-session">Trading session (UTC)</label>
                <CustomSelect
                  value={sessionPreset}
                  onChange={(v) => setSessionPreset(v as GoldSessionPreset)}
                  options={[
                    { value: "all", label: "All hours (24/7)" },
                    { value: "london", label: "London (07–16 UTC)" },
                    { value: "ny", label: "New York (12–21 UTC)" },
                    { value: "london_ny", label: "London + NY (07–21 UTC)" },
                    { value: "asia", label: "Asia (00–08 UTC)" },
                  ]}
                  ariaLabel="Trading session preset"
                />
              </div>

              <div className="field">
                <label htmlFor="gold-bt-spread">Half-spread (ticks)</label>
                <input
                  id="gold-bt-spread"
                  type="number"
                  min={0}
                  max={20}
                  step="any"
                  required
                  value={shownNumber(halfSpreadTicks)}
                  onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
                  onChange={(e) => setHalfSpreadTicks(readNumber(e))}
                />
              </div>

              <div className="field">
                <label htmlFor="gold-bt-slip">Slippage (ticks)</label>
                <input
                  id="gold-bt-slip"
                  type="number"
                  min={0}
                  max={20}
                  step="any"
                  required
                  value={shownNumber(slippageTicks)}
                  onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
                  onChange={(e) => setSlippageTicks(readNumber(e))}
                />
              </div>

              <div className="field">
                <label htmlFor="gold-bt-fee-mult">Fee multiplier</label>
                <input
                  id="gold-bt-fee-mult"
                  type="number"
                  min={0}
                  max={5}
                  step="any"
                  required
                  value={shownNumber(feeMultiplier)}
                  onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
                  onChange={(e) => setFeeMultiplier(readNumber(e))}
                />
              </div>

              <div className="field">
                <label htmlFor="gold-bt-funding">Perpetual funding</label>
                <CustomSelect
                  value={funding}
                  onChange={(v) => setFunding(v as GoldFundingMode)}
                  options={[
                    { value: "estimated", label: "Estimated 8h funding" },
                    { value: "none", label: "Ignore funding" },
                  ]}
                  ariaLabel="Funding simulation mode"
                />
              </div>
            </div>

            <div style={{ marginTop: "var(--s3)" }}>
              <span className="muted" style={{ fontSize: "var(--text-xs)", display: "block", marginBottom: "var(--s1)" }}>
                Active weekdays (UTC)
              </span>
              <div className="chips">
                {WEEKDAY_LABELS.map((label, idx) => {
                  const selected = weekdays.includes(idx);
                  return (
                    <button
                      key={label}
                      type="button"
                      className={selected ? "chip-btn is-selected" : "chip-btn"}
                      aria-pressed={selected}
                      onClick={() => toggleWeekday(idx)}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          </CollapsiblePanel>
        </div>
        <aside className="gold-bt-side">
        <Panel id="gold-fut-run" title="Run configuration" subtitle="Archive window and run label"
          action={<Pill tone={metaQuery.data?.snapshot_id ? "gain" : metaQuery.isPending ? "neutral" : "warn"}>{metaQuery.data?.snapshot_id ? "Archive ready" : metaQuery.isPending ? "Checking archive…" : "Snapshot unavailable"}</Pill>}>
          <button type="button" className="secondary" disabled={refreshArchive.isPending || runMutation.isPending} onClick={()=>refreshArchive.mutate()}>{refreshArchive.isPending ? "Refreshing data…" : "Refresh Delta data"}</button>
          {metaQuery.data?.snapshot_id && (
            <dl className="g-facts">
              <div><dt>Verified days</dt><dd>{metaQuery.data.verified_days} / {metaQuery.data.total_days}</dd></div>
              <div><dt>Window (UTC)</dt><dd>{metaQuery.data.start_date} → {metaQuery.data.end_date}</dd></div>
            </dl>
          )}
          {metaQuery.isError && <DataError error={metaQuery.error} retry={() => metaQuery.refetch()} title="Could not load Gold archive dates" />}
<div className="gold-field-grid">
          <div className="field">
            <label htmlFor="gold-bt-start">Start date (UTC)</label>
            <DateField
              id="gold-bt-start"
              ariaLabel="Start date (UTC)"
              value={startDate}
              min={metaQuery.data?.start_date ?? undefined}
              max={metaQuery.data?.end_date ?? undefined}
              onChange={setStartDate}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="gold-bt-end">End date (UTC)</label>
            <DateField
              id="gold-bt-end"
              ariaLabel="End date (UTC)"
              value={endDate}
              min={metaQuery.data?.start_date ?? undefined}
              max={metaQuery.data?.end_date ?? undefined}
              onChange={setEndDate}
              required
            />
          </div>
          </div>
          <div className="field">
            <label htmlFor="gold-bt-title">Run label (optional)</label>
            <input
              id="gold-bt-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Gold 15m EMA Cross"
              maxLength={120}
            />
          </div>
          <div className="field">
            <span className="muted" style={{ fontSize: "var(--text-xs)", display: "block", marginBottom: "var(--s1)" }}>
              Compare multiple timeframes (2–6)
            </span>
            <div className="chips">
              {[5, 15, 30, 60, 120, 240, 1440].map((tf) => {
                const selected = mtfTimeframes.includes(tf);
                return (
                  <button
                    key={tf}
                    type="button"
                    className={selected ? "chip-btn is-selected" : "chip-btn"}
                    aria-pressed={selected}
                    onClick={() => toggleMtfTf(tf)}
                  >
                    {TIMEFRAME_LABELS[tf] ?? `${tf}m`}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="gold-run-actions">
          <button
            type="submit"
            disabled={runMutation.isPending || mtfMutation.isPending || refreshArchive.isPending || !metaQuery.data?.snapshot_id}
          >
            {runMutation.isPending ? "Running Gold Backtest…" : "Run Gold Backtest"}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={mtfMutation.isPending || runMutation.isPending || refreshArchive.isPending || !metaQuery.data?.snapshot_id}
            onClick={(e) => { if (e.currentTarget.form?.reportValidity()) handleRunMtf(); }}
          >
            {mtfMutation.isPending ? "Comparing Timeframes…" : `Compare ${mtfTimeframes.length} Timeframes`}
          </button>
          <button
            type="button"
            className="ghost"
            onClick={() =>
              confirm.ask({
                tone: "warning",
                icon: "refresh",
                badge: "RESET FORM",
                title: "Reset Gold Backtest Parameters?",
                description: "Restore template, sizing, stop/target rules, session filters, and dates back to defaults?",
                confirmLabel: "Reset Defaults",
                onConfirm: handleResetDefaults,
              })
            }
          >
            Reset defaults
          </button>

          </div>
        </Panel>
        </aside>
      </form>}
      {view === "configure" && mtfResult && (
        <Panel
          id="gold-mtf-results"
          title={`Multi-timeframe comparison · ${mtfResult.template}`}
          subtitle={`${mtfResult.symbol} · ${mtfResult.start_date} → ${mtfResult.end_date}`}
        >
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Timeframe</th>
                  <th scope="col" className="num">Trades</th>
                  <th scope="col" className="num">Win rate</th>
                  <th scope="col" className="num">Profit factor</th>
                  <th scope="col" className="num">Net P&amp;L</th>
                  <th scope="col" className="num">Return</th>
                  <th scope="col" className="num">Max DD</th>
                  <th scope="col" className="num">Sharpe</th>
                  <th scope="col" className="num">Fees + funding</th>
                  <th scope="col" aria-label="Action" />
                </tr>
              </thead>
              <tbody>
                {mtfResult.results.map((row) => (
                  <tr key={row.timeframe_min}>
                    <td><strong>{TIMEFRAME_LABELS[row.timeframe_min] ?? `${row.timeframe_min}m`}</strong></td>
                    <td className="num">{row.trades}</td>
                    <td className="num">{row.win_rate_pct != null ? `${row.win_rate_pct.toFixed(1)}%` : "—"}</td>
                    <td className="num">{row.profit_factor != null ? row.profit_factor.toFixed(2) : "—"}</td>
                    <td className={`num ${(row.net_pnl_usd ?? 0) >= 0 ? "pnl-pos" : "pnl-neg"}`}>
                      {maskMoney(row.net_pnl_usd, true)}
                    </td>
                    <td className="num">{row.total_return_pct != null ? `${row.total_return_pct.toFixed(2)}%` : "—"}</td>
                    <td className="num">{row.max_drawdown_pct != null ? `${row.max_drawdown_pct.toFixed(2)}%` : "—"}</td>
                    <td className="num">{row.sharpe != null ? row.sharpe.toFixed(2) : "—"}</td>
                    <td className="num">{maskMoney((row.fees_usd ?? 0) + (row.funding_usd ?? 0))}</td>
                    <td className="num">
                      <button
                        type="button"
                        className="ghost"
                        onClick={() => {
                          setSignalTfMin(row.timeframe_min);
                          const payload = buildPayload();
                          if (payload) runMutation.mutate({ ...payload, signal_tf_min: row.timeframe_min });
                        }}
                      >
                        Run full
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
      {view === "fibo" && (
        <div className="stack">
          <form className="gold-bt-config gold-config-layout" onSubmit={handleRunFiboSplit} aria-label="Split-entry Fibonacci configuration">
            <div className="gold-bt-main">
              <Panel
                id="gold-fibo-split-config"
                title="Golden Zone parameters (50% + 61.8%)"
                subtitle="Half-size limit at Leg 1, half-size limit at Leg 2 · TP at swing high/low · SL beyond opposite swing"
              >
                <div className="gold-field-grid">
                  <div className="field">
                    <label htmlFor="fibo-source">Data source</label>
                    <CustomSelect
                      value={fiboSource}
                      onChange={(v) => setFiboSource(v as "delta" | "mt5")}
                      options={[
                        { value: "delta", label: "Delta Exchange · Gold (XAUTUSD)" },
                        { value: "mt5", label: "MT5 broker dataset (Parquet)" },
                      ]}
                      ariaLabel="Fibo data source"
                    />
                  </div>
                  {fiboSource === "mt5" ? (
                    <div className="field">
                      <label htmlFor="fibo-mt5-ds">MT5 dataset</label>
                      <CustomSelect
                        value={fiboMt5Dataset}
                        onChange={setFiboMt5Dataset}
                        options={(mt5DatasetsQuery.data ?? []).map((d) => ({
                          value: d.dataset_id,
                          label: `${d.spec.symbol} · ${d.timeframe} · ${d.broker} (${d.rows.toLocaleString()} bars)`,
                        }))}
                        ariaLabel="MT5 dataset"
                      />
                    </div>
                  ) : (
                    <div className="field">
                      <label htmlFor="fibo-dir">Direction</label>
                      <CustomSelect
                        value={direction}
                        onChange={(v) => setDirection(v as GoldDirection)}
                        options={[
                          { value: "both", label: "Long & Short" },
                          { value: "long", label: "Long Only" },
                          { value: "short", label: "Short Only" },
                        ]}
                        ariaLabel="Fibo direction"
                      />
                    </div>
                  )}
                  <div className="field">
                    <label htmlFor="fibo-lookback">Swing lookback bars</label>
                    <input id="fibo-lookback" type="number" min={5} max={300} step="1"
                      required
                      value={shownNumber(fiboLookback)} onChange={(e) => setFiboLookback(readNumber(e))} />
                  </div>
                  <div className="field">
                    <label htmlFor="fibo-l1">Leg 1 Fib level (half size)</label>
                    <input id="fibo-l1" type="number" min={0.2} max={0.85} step="0.001"
                      required
                      value={shownNumber(fiboLvl1)} onChange={(e) => setFiboLvl1(readNumber(e))} />
                  </div>
                  <div className="field">
                    <label htmlFor="fibo-l2">Leg 2 Fib level (half size)</label>
                    <input id="fibo-l2" type="number" min={0.25} max={0.92} step="0.001"
                      required
                      value={shownNumber(fiboLvl2)} onChange={(e) => setFiboLvl2(readNumber(e))} />
                  </div>
                  <div className="field">
                    <label htmlFor="fibo-slbuf">SL buffer past swing (× span)</label>
                    <input id="fibo-slbuf" type="number" min={0} max={0.5} step="0.01"
                      required
                      value={shownNumber(fiboSlBuf)} onChange={(e) => setFiboSlBuf(readNumber(e))} />
                  </div>
                  <div className="field">
                    <label htmlFor="fibo-minsw">Min swing size (%)</label>
                    <input id="fibo-minsw" type="number" min={0.01} max={10} step="0.01"
                      required
                      value={shownNumber(fiboMinSwing)} onChange={(e) => setFiboMinSwing(readNumber(e))} />
                  </div>
                  <div className="field">
                    <label htmlFor="fibo-exp">Expire unfilled after (bars)</label>
                    <input id="fibo-exp" type="number" min={1} max={200} step="1"
                      required
                      value={shownNumber(fiboExpireBars)} onChange={(e) => setFiboExpireBars(readNumber(e))} />
                  </div>
                </div>
              </Panel>

              <Panel
                id="gold-fibo-split-risk"
                title="Capital, risk & timeframes"
                subtitle="Total size is capped so even if both legs fill and hit SL, loss stays within Risk %"
              >
                <div className="gold-field-grid">
                  <div className="field">
                    <label htmlFor="fibo-cap">Initial capital (USD)</label>
                    <input id="fibo-cap" type="number" min={50} max={10000000} step="any"
                      required
                      value={shownNumber(capitalUsd)} onChange={(e) => setCapitalUsd(readNumber(e))} />
                  </div>
                  <div className="field">
                    <label htmlFor="fibo-risk">Risk % per setup (both legs)</label>
                    <input id="fibo-risk" type="number" min={0.1} max={5} step="0.1"
                      required
                      value={shownNumber(fiboRiskPct)} onChange={(e) => setFiboRiskPct(readNumber(e))} />
                  </div>
                  <div className="field">
                    <label htmlFor="fibo-lev">Leverage (1–20x)</label>
                    <input id="fibo-lev" type="number" min={1} max={20} step="1"
                      required
                      value={shownNumber(fiboLeverage)} onChange={(e) => setFiboLeverage(readNumber(e))} />
                  </div>
                  <label className="gold-bt-check">
                    <input type="checkbox" checked={fiboMaker} onChange={(e) => setFiboMaker(e.target.checked)} />
                    <span>Maker limit entries</span>
                  </label>
                </div>
                <div style={{ marginTop: "var(--s3)" }}>
                  <span className="muted" style={{ fontSize: "var(--text-xs)", display: "block", marginBottom: "var(--s1)" }}>
                    Timeframes to test (1–8)
                  </span>
                  <div className="chips">
                    {[1, 5, 15, 30, 60, 120, 240, 1440].map((tf) => {
                      const selected = fiboTfs.includes(tf);
                      return (
                        <button key={tf} type="button" className={selected ? "chip-btn is-selected" : "chip-btn"}
                          aria-pressed={selected} onClick={() => toggleFiboTf(tf)}>
                          {TIMEFRAME_LABELS[tf] ?? `${tf}m`}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </Panel>
            </div>

            <aside className="gold-bt-side">
              <Panel
                id="gold-fibo-split-run"
                title="Run configuration"
                subtitle={fiboSource === "mt5" ? "MT5 broker dataset" : "Delta Exchange archive"}
                action={<Pill tone={fiboSource === "mt5" ? (fiboMt5Dataset ? "gain" : "warn") : (metaQuery.data?.snapshot_id ? "gain" : "warn")}>
                  {fiboSource === "mt5" ? (fiboMt5Dataset ? "Dataset ready" : "No dataset") : (metaQuery.data?.snapshot_id ? "Archive ready" : "Loading…")}
                </Pill>}
              >
                {fiboSource === "delta" ? (
                  <div className="gold-field-grid">
                    <div className="field">
                      <label htmlFor="fibo-start">Start date (UTC)</label>
                      <DateField id="fibo-start" ariaLabel="Fibo start date" value={startDate}
                        min={metaQuery.data?.start_date ?? undefined} max={metaQuery.data?.end_date ?? undefined}
                        onChange={setStartDate} required />
                    </div>
                    <div className="field">
                      <label htmlFor="fibo-end">End date (UTC)</label>
                      <DateField id="fibo-end" ariaLabel="Fibo end date" value={endDate}
                        min={metaQuery.data?.start_date ?? undefined} max={metaQuery.data?.end_date ?? undefined}
                        onChange={setEndDate} required />
                    </div>
                  </div>
                ) : (
                  <p className="hint" style={{ margin: 0 }}>
                    Uses the full date span of the selected MT5 Parquet snapshot. Connect XM/MT5 via Windows agent on HP to import broker bars.
                  </p>
                )}
                <dl className="g-facts">
                  <div><dt>Theoretical R:R</dt><dd>L1 {(fiboLvl1 / Math.max(0.01, (1 + fiboSlBuf) - fiboLvl1)).toFixed(2)} · L2 {(fiboLvl2 / Math.max(0.01, (1 + fiboSlBuf) - fiboLvl2)).toFixed(2)}</dd></div>
                  <div><dt>Selected TFs</dt><dd>{fiboTfs.map((t) => TIMEFRAME_LABELS[t] ?? `${t}m`).join(", ")}</dd></div>
                </dl>
                <div className="gold-run-actions">
                  <button
                    type="submit"
                    disabled={fiboSplitMutation.isPending || (fiboSource === "delta" ? !metaQuery.data?.snapshot_id : !fiboMt5Dataset)}
                  >
                    {fiboSplitMutation.isPending ? "Running Fibo Split…" : `Run Fibo Split (${fiboTfs.length} TF)`}
                  </button>
                </div>
              </Panel>
            </aside>
          </form>

          {fiboResult && (
            <Panel
              id="gold-fibo-split-results"
              title={`Fibo ${fiboResult.config.level_1}/${fiboResult.config.level_2} results · ${fiboResult.symbol}`}
              subtitle={`${fiboResult.start_date} → ${fiboResult.end_date} · Capital ${maskMoney(fiboResult.config.capital_usd)} · Risk ${fiboResult.config.risk_pct}% · ${fiboResult.config.leverage}x`}
            >
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Timeframe</th>
                      <th scope="col" className="num">Setups</th>
                      <th scope="col" className="num">L1 / L2 fills</th>
                      <th scope="col" className="num">Win rate</th>
                      <th scope="col" className="num">R:R (L1/L2/Avg)</th>
                      <th scope="col" className="num">PF</th>
                      <th scope="col" className="num">Net P&amp;L</th>
                      <th scope="col" className="num">Return</th>
                      <th scope="col" className="num">Max DD</th>
                      <th scope="col" className="num">Fees</th>
                      <th scope="col" aria-label="Details" />
                    </tr>
                  </thead>
                  <tbody>
                    {fiboResult.results.map((r) => (
                      <tr key={r.tf_min}>
                        <td><strong>{TIMEFRAME_LABELS[r.tf_min] ?? `${r.tf_min}m`}</strong></td>
                        <td className="num">{r.summary.setups_placed}</td>
                        <td className="num">{r.summary.leg_1_fills} / {r.summary.leg_2_fills}</td>
                        <td className="num">{r.summary.win_rate_pct != null ? `${r.summary.win_rate_pct.toFixed(1)}%` : "—"}</td>
                        <td className="num">{r.theoretical_rr.leg_1} / {r.theoretical_rr.leg_2} / {r.theoretical_rr.blended}</td>
                        <td className="num">{r.summary.profit_factor != null ? r.summary.profit_factor.toFixed(2) : "—"}</td>
                        <td className={`num ${r.summary.net_pnl_usd >= 0 ? "pnl-pos" : "pnl-neg"}`}>{maskMoney(r.summary.net_pnl_usd, true)}</td>
                        <td className="num">{r.summary.total_return_pct.toFixed(2)}%</td>
                        <td className="num">{r.summary.max_drawdown_pct.toFixed(2)}%</td>
                        <td className="num">{maskMoney(r.summary.fees_usd)}</td>
                        <td className="num">
                          <button type="button" className="ghost" onClick={() => setFiboSelectedTf(r.tf_min)}>
                            {fiboSelectedTf === r.tf_min ? "Viewing" : "Trades"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {(() => {
                const detail = fiboResult.results.find((x) => x.tf_min === fiboSelectedTf);
                if (!detail) return null;
                return (
                  <div style={{ marginTop: "var(--s4)" }}>
                    <h3>{TIMEFRAME_LABELS[detail.tf_min] ?? `${detail.tf_min}m`} recent trades ({detail.trades.length})</h3>
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th scope="col">Entry (UTC)</th>
                            <th scope="col">Dir / Leg</th>
                            <th scope="col" className="num">Qty</th>
                            <th scope="col" className="num">Entry → Exit</th>
                            <th scope="col" className="num">SL / TP</th>
                            <th scope="col">Reason</th>
                            <th scope="col" className="num">Net P&amp;L</th>
                          </tr>
                        </thead>
                        <tbody>
                          {detail.trades.slice(-50).reverse().map((t, idx) => (
                            <tr key={`${t.entry_time}-${t.leg}-${idx}`}>
                              <td>{formatUtcEpoch(t.entry_time)}</td>
                              <td>{t.direction.toUpperCase()} · L{t.leg}</td>
                              <td className="num">{t.qty}</td>
                              <td className="num">{t.entry_price.toFixed(2)} → {t.exit_price.toFixed(2)}</td>
                              <td className="num">{t.stop_price.toFixed(2)} / {t.target_price.toFixed(2)}</td>
                              <td>{EXIT_REASON_LABELS[t.reason] ?? t.reason}</td>
                              <td className={`num ${t.net_usd >= 0 ? "pnl-pos" : "pnl-neg"}`}>{maskMoney(t.net_usd, true)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}
            </Panel>
          )}
        </div>
      )}
      {view === "results" && activeRun && summary && (
        <>
          <Panel
            id="gold-bt-summary-heading"
            title={activeRun.title}
            subtitle={
              <>
                {activeRun.symbol} · {activeRun.start_date} → {activeRun.end_date} ·{" "}
                {activeRun.backtest_id ? `Saved ID ${activeRun.backtest_id}` : "Unsaved preview"} ·{" "}
                {summary.fidelity ?? "1m bar simulation"}
              </>
            }
          >
            {summary.warnings.length > 0 && (
              <Notice kind="info">{summary.warnings.join(" · ")}</Notice>
            )}
            {summary.trades > 0 && summary.trades < 10 && (
              <Notice kind="info">
                Small sample ({summary.trades} trades): Sharpe and win rate are statistically noisy under 10 trades.
              </Notice>
            )}
          </Panel>

          <Bento cols="repeat(3, minmax(0, 1fr))">
            <KpiCard
              title="Net P&L"
              icon={(summary.net_pnl_usd ?? 0) < 0 ? "trendDown" : "trendUp"}
              viz={!hiddenBalances && equitySeries.length > 1 ? <Sparkline data={equitySeries} label="Equity curve" /> : undefined}
              value={maskMoney(summary.net_pnl_usd, true)}
              tone={hiddenBalances ? "neutral" : toneOf(summary.net_pnl_usd)}
              delta={summary.total_return_pct != null ? <Delta value={summary.total_return_pct} suffix="return">{`${summary.total_return_pct >= 0 ? "+" : ""}${summary.total_return_pct.toFixed(2)}%`}</Delta> : undefined}
              foot={summary.total_return_pct == null ? "—" : undefined}
            />
            <KpiCard
              title="Max drawdown"
              icon="trendDown"
              viz={<SegBar value={Math.min(1, Math.abs(summary.max_drawdown_pct ?? 0) / 100)} label="Max drawdown as share of equity" />}
              value={summary.max_drawdown_pct != null ? `-${Math.abs(summary.max_drawdown_pct).toFixed(2)}%` : "—"}
              tone={summary.max_drawdown_pct ? "loss" : "neutral"}
              foot={summary.longest_underwater_hours != null ? `${summary.longest_underwater_hours.toFixed(1)}h underwater` : "—"}
            />
            <KpiCard
              title="Trades & win rate"
              icon="trophy"
              viz={
                <div className="g-kpi-split">
                  <Gauge value={summary.win_rate_pct == null ? null : summary.win_rate_pct / 100} label={`Win rate ${summary.win_rate_pct ?? "unknown"}%`} />
                </div>
              }
              value={summary.trades}
              foot={summary.win_rate_pct != null ? `${summary.win_rate_pct.toFixed(1)}% win rate` : "No closed trades"}
            />
            <KpiCard
              title="Sharpe / Sortino"
              icon="target"
              value={summary.sharpe != null ? summary.sharpe.toFixed(2) : "—"}
              foot={`Sortino ${summary.sortino != null ? summary.sortino.toFixed(2) : "—"}`}
            />
            <KpiCard
              title="Profit factor"
              icon="pie"
              value={summary.profit_factor != null ? summary.profit_factor.toFixed(2) : "N/A"}
              foot={summary.profit_factor == null ? "Undefined (zero gross loss)" : `Expectancy ${maskMoney(summary.expectancy_usd, true)}`}
            />
            <KpiCard
              title="Costs & safety"
              icon="dollar"
              value={maskMoney(-((summary.fees_usd ?? 0) + (summary.funding_usd ?? 0)))}
              foot={`Fees ${maskMoney(summary.fees_usd)} · Ambiguous ${summary.ambiguous_exits} · Liq ${summary.liquidations}`}
            />
          </Bento>

          <Bento cols="minmax(0, 1.6fr) minmax(0, 1fr)">
            <Panel
              id="gold-bt-chart-heading"
              title="Equity curve (USD)"
              subtitle={`${chartPoints.length} sampled points across ${summary.days} days`}
              action={
                <>
                  <button type="button" className="secondary btn-sm" onClick={() => setShowEquityTable((v) => !v)}>
                    {showEquityTable ? "Hide table" : "Show data table"}
                  </button>
                  <button type="button" className="secondary btn-sm" onClick={exportEquityCsv} disabled={!activeRun.equity_curve.length}>
                    <Icon name="download" width="14" height="14" /> Equity CSV
                  </button>
                </>
              }
            >
              {chartPoints.length === 0 ? (
                <Empty icon="activity" title="No equity points" detail="No bars matched the selected date range." />
              ) : (
                <div className="chart-frame gold-bt-chart" style={{ height: 300 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={chartPoints} margin={{ top: 10, right: 16, left: 4, bottom: 4 }}>
                      <defs>
                        <linearGradient id="goldEquityFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="var(--accent)" stopOpacity={0.32} />
                          <stop offset="95%" stopColor="var(--accent)" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--glass-edge)" vertical={false} />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--muted)" }} minTickGap={32} axisLine={false} tickLine={false} />
                      <YAxis
                        tick={{ fontSize: 11, fill: "var(--muted)" }}
                        tickFormatter={(v: number) => (hiddenBalances ? "•••" : `$${v.toFixed(0)}`)}
                        domain={["auto", "auto"]}
                        width={68}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        contentStyle={{
                          background: "var(--glass-strong)",
                          border: "1px solid var(--glass-edge)",
                          borderRadius: 14,
                          color: "var(--text)",
                          fontSize: "12px",
                        }}
                        labelStyle={{ color: "rgba(255,255,255,.7)" }}
                        itemStyle={{ color: "#fff" }}
                        formatter={(val: unknown) => [maskMoney(Number(val)), "Equity"]}
                      />
                      <ReferenceLine y={Number((activeRun.spec?.capital_usd as number | undefined) ?? capitalUsd)} stroke="var(--muted)" strokeDasharray="4 4" />
                      <Area
                        type="monotone"
                        dataKey="equity_usd"
                        stroke="var(--accent)"
                        strokeWidth={2}
                        fillOpacity={1}
                        fill="url(#goldEquityFill)"
                        isAnimationActive={false}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}

              {showEquityTable && activeRun.daily_equity.length > 0 && (
                <div className="scroll">
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">Date (UTC)</th>
                        <th scope="col" className="num">End equity</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeRun.daily_equity.map((row) => (
                        <tr key={row.date}>
                          <td>{row.date}</td>
                          <td className="num">{maskMoney(row.equity_usd)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>

            <Panel id="gold-bt-trade-pnl" title="Trade P&L" subtitle="Net result of each closed trade">
              {hiddenBalances ? (
                <Empty icon="eyeOff" title="Balances are hidden" detail="Turn off masking in the top bar to see per-trade P&L." />
              ) : tradeBars.length ? (
                <ThinBars
                  data={tradeBars}
                  format={(value) => maskMoney(value, true)}
                  height={300}
                  axisLabels={[tradeBars[0].label, tradeBars[tradeBars.length - 1].label]}
                />
              ) : (
                <Empty icon="activity" title="No closed trades" detail="Adjust template parameters, dates, or filters." />
              )}
            </Panel>
          </Bento>

          {activeRun.regimes && activeRun.regimes.length > 0 && (
            <Panel
              id="gold-bt-regime-heading"
              title="Performance by market regime"
              subtitle={<>Each trade is labelled from the last completed daily bar before entry: trending when ADX(14) ≥ 25,
                high vol when ATR(14)/price is above this window&apos;s median. Descriptive only, not a signal.</>}
            >
              <Rows label="Performance by market regime">
                {activeRun.regimes.map((r) => (
                  <Row
                    key={r.regime}
                    lead={<Avatar name={r.regime} />}
                    title={r.regime}
                    meta={`${r.trades} trades · ${r.win_rate_pct == null ? "—" : `${r.win_rate_pct.toFixed(1)}%`} win rate · Avg ${maskMoney(r.avg_net_usd, true)} / trade`}
                  >
                    <b className={hiddenBalances ? undefined : (r.net_pnl_usd ?? 0) > 0 ? "is-gain" : (r.net_pnl_usd ?? 0) < 0 ? "is-loss" : undefined}>
                      {maskMoney(r.net_pnl_usd, true)}
                    </b>
                  </Row>
                ))}
              </Rows>
            </Panel>
          )}

          <Panel
            id="gold-bt-trades-heading"
            title={`Simulated trade log (${filteredTrades.length})`}
            subtitle="Bar-accurate fills with configured spread, slippage, taker fee & funding"
            action={
              <>
                <CustomSelect
                  compact
                  value={outcomeFilter}
                  onChange={(v) => setOutcomeFilter(v as "all" | "wins" | "losses")}
                  options={[
                    { value: "all", label: `All trades (${activeRun.trades.length})` },
                    { value: "wins", label: "Winners only" },
                    { value: "losses", label: "Losers / flat" },
                  ]}
                  ariaLabel="Filter trades by outcome"
                />
                <button type="button" className="secondary btn-sm" onClick={exportTradesCsv} disabled={!activeRun.trades.length}>
                  <Icon name="download" width="14" height="14" /> Export CSV
                </button>
              </>
            }
          >
            {filteredTrades.length === 0 ? (
              <Empty icon="listCheck" title="No simulated trades" detail="Adjust template parameters, dates, or filters." />
            ) : (
              <>
                <div className="scroll">
                  <table>
                    <thead>
                      <tr>
                        <SortTh label="Side" sortKey="direction" sort={tradeTable.sort} onSort={tradeTable.toggleSort} />
                        <SortTh label="Entry (UTC)" sortKey="entry_time" sort={tradeTable.sort} onSort={tradeTable.toggleSort} />
                        <th scope="col">Exit (UTC)</th>
                        <SortTh label="Qty" sortKey="qty" sort={tradeTable.sort} onSort={tradeTable.toggleSort} num />
                        <SortTh label="Entry $" sortKey="entry_price" sort={tradeTable.sort} onSort={tradeTable.toggleSort} num />
                        <SortTh label="Exit $" sortKey="exit_price" sort={tradeTable.sort} onSort={tradeTable.toggleSort} num />
                        <th scope="col">SL / TP at exit</th>
                        <SortTh label="Fees + funding" sortKey="fees_usd" sort={tradeTable.sort} onSort={tradeTable.toggleSort} num />
                        <SortTh label="Net P&L" sortKey="net_usd" sort={tradeTable.sort} onSort={tradeTable.toggleSort} num />
                        <SortTh label="Bars" sortKey="bars_held" sort={tradeTable.sort} onSort={tradeTable.toggleSort} num />
                        <SortTh label="Exit reason" sortKey="reason" sort={tradeTable.sort} onSort={tradeTable.toggleSort} />
                      </tr>
                    </thead>
                    <tbody>
                      {tradeTable.pagedRows.map((t, idx) => (
                        <tr key={`${t.entry_time}-${t.exit_time}-${idx}`}>
                          <td>
                            <Pill tone={t.direction === 1 ? "gain" : "loss"}>{t.direction === 1 ? "Long" : "Short"}</Pill>
                          </td>
                          <td>{formatUtcEpoch(t.entry_time)}</td>
                          <td>{formatUtcEpoch(t.exit_time)}</td>
                          <td className="num">{t.qty}</td>
                          <td className="num">{t.entry_price.toFixed(2)}</td>
                          <td className="num">{t.exit_price.toFixed(2)}</td>
                          <td>
                            <div>SL {t.stop_price ?? "—"}</div>
                            <div>TP {t.target_price ?? "—"}</div>
                          </td>
                          <td className="num">{maskMoney(-(t.fees_usd + t.funding_usd))}</td>
                          <td className={`num ${t.net_usd > 0 ? "gain" : t.net_usd < 0 ? "loss" : ""}`}>
                            {maskMoney(t.net_usd, true)}
                          </td>
                          <td className="num">{t.bars_held}</td>
                          <td>
                            <Pill tone="neutral" dot={false} reason={exitReason(t.reason)}>{EXIT_REASON_LABELS[t.reason] ?? t.reason}</Pill>
                            {t.ambiguous ? <> <Pill tone="warn" reason="Stop and target were both inside the same candle; the backtest assumes the stop filled first.">Ambiguous</Pill></> : null}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <TablePagination
                  page={tradeTable.page}
                  totalPages={tradeTable.totalPages}
                  totalRows={tradeTable.totalRows}
                  pageSize={tradeTable.pageSize}
                  onPageChange={tradeTable.setPage}
                  onPageSizeChange={tradeTable.setPageSize}
                />
              </>
            )}
          </Panel>
        </>
      )}

      {view === "saved" && (
        <Panel
          id="gold-bt-saved-heading"
          title="Saved Gold backtests"
          subtitle="Gold futures runs saved on this workspace, shared with every user"
          action={
            <RefreshButton className="secondary btn-sm" busy={savedQuery.isFetching} disabled={savedQuery.isFetching} onClick={() => void savedQuery.refetch()}>
              Refresh
            </RefreshButton>
          }
        >
          {savedQuery.isError ? (
            <DataError error={savedQuery.error} retry={() => savedQuery.refetch()} title="Could not load saved Gold backtests" accountAccess />
          ) : savedQuery.isPending ? (
            <DataState kind="loading" title="Loading saved runs…" />
          ) : !savedQuery.data?.length ? (
            <Empty icon="history" title="No saved Gold backtests yet" detail="Completed simulations appear here." />
          ) : (
            <Rows label="Saved Gold futures backtests">
              {savedQuery.data.map((run: SavedGoldBacktestSummary) => {
                const runnerName = run.run_by?.name || (run.owned === false ? "Shared user" : "Workspace Operator");
                return (
                <div key={run.backtest_id} className={activeRun?.backtest_id === run.backtest_id ? "gold-bt-saved is-selected" : "gold-bt-saved"}>
                  <Row
                    lead={<Avatar src={run.run_by?.avatar_url} name={runnerName} title={`Run by ${runnerName}`} />}
                    title={run.title}
                    meta={<><span className="mono">{run.backtest_id}</span> · {run.start_date} → {run.end_date} · {run.summary.trades} trades · Max DD {run.summary.max_drawdown_pct != null ? `-${Math.abs(run.summary.max_drawdown_pct).toFixed(2)}%` : "—"} · Sharpe {run.summary.sharpe != null ? run.summary.sharpe.toFixed(2) : "—"} · Run by <b>{runnerName}</b></>}
                  >
                    <Pill tone="info" dot={false}>{run.summary.win_rate_pct != null ? `${run.summary.win_rate_pct.toFixed(1)}% win` : "—"}</Pill>
                    <b className={hiddenBalances ? undefined : (run.summary.net_pnl_usd ?? 0) >= 0 ? "is-gain" : "is-loss"}>
                      {maskMoney(run.summary.net_pnl_usd, true)}
                    </b>
                    <button
                      type="button"
                      className="btn-sm secondary"
                      disabled={loadMutation.isPending}
                      onClick={() => loadMutation.mutate(run.backtest_id)}
                    >
                      Load
                    </button>
                    {run.owned === false ? <Pill dot={false} reason="Saved by another user. Anyone can open it; only its creator can delete it.">Shared</Pill> : (
                      <button
                        type="button"
                        className="btn-sm danger"
                        disabled={deleteMutation.isPending}
                        onClick={() =>
                          confirm.ask({
                            tone: "danger",
                            icon: "trash",
                            badge: "SAVED RUN",
                            title: "Delete Saved Gold Backtest?",
                            description: `Permanently delete "${run.title}" from saved Gold futures runs?`,
                            details: [
                              { label: "Date Range", value: `${run.start_date} -> ${run.end_date}` },
                              {
                                label: "Net P&L",
                                value: maskMoney(run.summary.net_pnl_usd, true),
                                tone: (run.summary.net_pnl_usd ?? 0) >= 0 ? "gain" : "loss",
                              },
                            ],
                            confirmLabel: "Delete Run",
                            onConfirm: () => deleteMutation.mutate(run.backtest_id),
                          })
                        }
                      >
                        Delete
                      </button>
                    )}
                  </Row>
                </div>
                );
              })}
            </Rows>
          )}
        </Panel>
      )}
      {confirm.dialog}
    </div>
  );
}
