import { DataScene } from "../visuals/DataScene";
import { PipelineScene } from "../visuals/PipelineScene";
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
  type GoldBacktestRequest,
  type GoldBacktestResponse,
  type GoldBacktestTrade,
  type GoldDirection,
  type GoldFundingMode,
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
import { SortTh, TablePagination, useTableData } from "../ui/TableControls";
import {
  CollapsiblePanel,
  DataError,
  DataState,
  InfoTip,
  Notice,
  requestError,
} from "../ui/Workspace";

const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const TIMEFRAME_LABELS: Record<number, string> = {
  1: "1m",
  5: "5m",
  15: "15m",
  30: "30m",
  60: "1h",
  240: "4h",
  1440: "1d",
};

const EXIT_REASON_LABELS: Record<string, string> = {
  stop_loss: "Stop loss",
  take_profit: "Take profit",
  trailing_stop: "Trailing SL",
  breakeven_stop: "Breakeven SL",
  signal_exit: "Signal exit",
  reverse_signal: "Reverse signal",
  max_hold: "Max hold",
  end_of_range: "End of range",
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

  const [view, setView] = useState<"configure" | "results" | "saved">("configure");
  const [activeRun, setActiveRun] = useState<GoldBacktestResponse | null>(null);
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

  const runMutation = useMutation({
    mutationFn: runGoldBacktest,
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

  return (
    <div className="stack gold-workbench">
      <nav className="gold-views" aria-label="Gold backtest workspace">
        {(["configure", "results", "saved"] as const).map(item => (
          <button key={item} type="button" aria-pressed={view === item}
            disabled={item === "results" && !activeRun} onClick={() => setView(item)}>
            {item === "configure" ? "Configure run" : item === "results" ? "Run results" : "Saved runs"}
            {item === "saved" && savedQuery.data && <small>{savedQuery.data.length}</small>}
          </button>
        ))}
      </nav>
      {formNotice && <Notice kind={formNotice.kind}>{formNotice.text}</Notice>}
      {runMutation.isPending && (
        <PipelineScene title="Running Gold futures backtest" description="Replaying the pinned XAUTUSD archive snapshot with your rules."
          nodes={[
            { label: "Request sent", state: "done" },
            { label: "Simulating trades", state: "active" },
            { label: "Results saved", state: "idle" },
          ]} />
      )}
      {view === "results" && activeRun && !hiddenBalances && (
        <DataScene key={activeRun.backtest_id ?? activeRun.created_at} title="Gold futures trade P&L"
          description="Replay net results across the closed trades for this strategy."
          points={activeRun.trades.map((trade) => ({
            label: formatUtcEpoch(trade.exit_time),
            value: trade.net_usd,
            detail: EXIT_REASON_LABELS[trade.reason] ?? trade.reason,
          }))}
          format={(value) => maskMoney(value, true)}
        />
      )}
      {view === "configure" && <form className="gold-config-layout" onSubmit={handleSubmit} aria-label="Gold XAUTUSD backtest configuration">
        <div className="stack">
          <section className="panel">
            <h2>Strategy setup</h2>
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
                    value={params[key] ?? bounds.default}
                    onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
                    onChange={(e) =>
                      setParams((prev) => ({
                        ...prev,
                        [key]: e.target.value === "" ? bounds.default : Number(e.target.value),
                      }))
                    }
                  />
                </div>
              ))}
            </div>
          </div>
        )}

          </section>
          <section className="panel">
            <h2>Capital &amp; position sizing</h2>
<div className="gold-field-grid">
          <div className="field">
            <label htmlFor="gold-bt-capital">Initial capital (USD)</label>
            <input
              id="gold-bt-capital"
              type="number"
              min={10}
              max={10000000}
              step="any"
              value={capitalUsd}
              onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
              onChange={(e) => setCapitalUsd(Number(e.target.value) || 1000)}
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
              value={leverage}
              onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
              onChange={(e) => setLeverage(Math.min(20, Math.max(1, Number(e.target.value) || 1)))}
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
              value={sizingValue}
              onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
              onChange={(e) => setSizingValue(Number(e.target.value) || 1)}
            />
          </div>
          </div>
          </section>
          <section className="panel">
            <h2>Exit rules</h2>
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
              value={stopKind === "none" ? 0 : stopValue}
              onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
              onChange={(e) => setStopValue(Number(e.target.value) || 0)}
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
              value={targetKind === "none" ? 0 : targetValue}
              onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
              onChange={(e) => setTargetValue(Number(e.target.value) || 0)}
            />
          </div>
          </div>
          </section>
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
                  value={confirmEma}
                  onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
                  onChange={(e) => setConfirmEma(Number(e.target.value) || 50)}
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
                  value={trailingKind === "none" ? 0 : trailingValue}
                  onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
                  onChange={(e) => setTrailingValue(Number(e.target.value) || 0)}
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
                  value={trailingActivateR}
                  onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
                  onChange={(e) => setTrailingActivateR(Number(e.target.value) || 0)}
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
                  value={halfSpreadTicks}
                  onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
                  onChange={(e) => setHalfSpreadTicks(Number(e.target.value) || 0)}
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
                  value={slippageTicks}
                  onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
                  onChange={(e) => setSlippageTicks(Number(e.target.value) || 0)}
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
                  value={feeMultiplier}
                  onWheel={(e) => (e.currentTarget as HTMLInputElement).blur()}
                  onChange={(e) => setFeeMultiplier(Number(e.target.value) || 0)}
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
        <section className="panel gold-run-card">
          <h2>Run configuration</h2>
          <div className="gold-archive">
            <strong>Archive coverage</strong>
            {metaQuery.data?.snapshot_id ? <>
              <span>{metaQuery.data.verified_days} / {metaQuery.data.total_days} verified days</span>
              <small>{metaQuery.data.start_date} → {metaQuery.data.end_date} UTC</small>
            </> : <span>{metaQuery.isPending ? "Checking archive…" : "Snapshot unavailable"}</span>}
          </div>
          {metaQuery.isError && <DataError error={metaQuery.error} retry={() => metaQuery.refetch()} title="Could not load Gold archive dates" />}
<div className="gold-field-grid">
          <div className="field">
            <label htmlFor="gold-bt-start">Start date (UTC)</label>
            <input
              id="gold-bt-start"
              type="date"
              value={startDate}
              min={metaQuery.data?.start_date ?? undefined}
              max={metaQuery.data?.end_date ?? undefined}
              onChange={(e) => setStartDate(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="gold-bt-end">End date (UTC)</label>
            <input
              id="gold-bt-end"
              type="date"
              value={endDate}
              min={metaQuery.data?.start_date ?? undefined}
              max={metaQuery.data?.end_date ?? undefined}
              onChange={(e) => setEndDate(e.target.value)}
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
              placeholder="e.g. XAUT 15m EMA Cross"
              maxLength={120}
            />
          </div>
          <div className="gold-run-actions">
          <button
            type="submit"
            disabled={runMutation.isPending || !metaQuery.data?.snapshot_id}
          >
            {runMutation.isPending ? "Running Gold Backtest…" : "Run Gold Backtest"}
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
        </section>
      </form>}
      {view === "results" && activeRun && summary && (
        <>
          <section className="panel" aria-labelledby="gold-bt-summary-heading">
            <div className="panel-head">
              <div>
                <h2 id="gold-bt-summary-heading">{activeRun.title}</h2>
                <p>
                  {activeRun.symbol} · {activeRun.start_date} → {activeRun.end_date} ·{" "}
                  {activeRun.backtest_id ? `Saved ID ${activeRun.backtest_id}` : "Unsaved preview"} ·{" "}
                  {summary.fidelity ?? "1m bar simulation"}
                </p>
              </div>
            </div>

            {summary.warnings.length > 0 && (
              <Notice kind="info">{summary.warnings.join(" · ")}</Notice>
            )}
            {summary.trades > 0 && summary.trades < 10 && (
              <Notice kind="info">
                Small sample ({summary.trades} trades): Sharpe and win rate are statistically noisy under 10 trades.
              </Notice>
            )}

            <dl className="kpis" style={{ marginTop: "var(--s3)" }}>
              <div>
                <dt>Net P&amp;L</dt>
                <dd className={summary.net_pnl_usd != null && summary.net_pnl_usd < 0 ? "loss" : "gain"}>
                  {maskMoney(summary.net_pnl_usd, true)}
                </dd>
                <small>{summary.total_return_pct != null ? `${summary.total_return_pct >= 0 ? "+" : ""}${summary.total_return_pct.toFixed(2)}% return` : "—"}</small>
              </div>
              <div>
                <dt>Max Drawdown</dt>
                <dd className="loss">{summary.max_drawdown_pct != null ? `-${Math.abs(summary.max_drawdown_pct).toFixed(2)}%` : "—"}</dd>
                <small>{summary.longest_underwater_hours != null ? `${summary.longest_underwater_hours.toFixed(1)}h underwater` : "—"}</small>
              </div>
              <div>
                <dt>Sharpe / Sortino</dt>
                <dd>{summary.sharpe != null ? summary.sharpe.toFixed(2) : "—"}</dd>
                <small>Sortino {summary.sortino != null ? summary.sortino.toFixed(2) : "—"}</small>
              </div>
              <div>
                <dt>Profit Factor</dt>
                <dd>{summary.profit_factor != null ? summary.profit_factor.toFixed(2) : "N/A"}</dd>
                <small>
                  {summary.profit_factor == null
                    ? "Undefined (zero gross loss)"
                    : `Expectancy ${maskMoney(summary.expectancy_usd, true)}`}
                </small>
              </div>
              <div>
                <dt>Trades &amp; Win Rate</dt>
                <dd>{summary.trades}</dd>
                <small>{summary.win_rate_pct != null ? `${summary.win_rate_pct.toFixed(1)}% win rate` : "No closed trades"}</small>
              </div>
              <div>
                <dt>Costs &amp; Safety</dt>
                <dd>{maskMoney(-((summary.fees_usd ?? 0) + (summary.funding_usd ?? 0)))}</dd>
                <small>
                  Fees {maskMoney(summary.fees_usd)} · Ambiguous {summary.ambiguous_exits} · Liq {summary.liquidations}
                </small>
              </div>
            </dl>
          </section>

          <section className="panel" aria-labelledby="gold-bt-chart-heading">
            <div className="panel-head">
              <div>
                <h2 id="gold-bt-chart-heading">Equity Curve (USD)</h2>
                <p>{chartPoints.length} sampled points across {summary.days} days</p>
              </div>
              <div className="actions">
                <button type="button" className="secondary" onClick={() => setShowEquityTable((v) => !v)}>
                  {showEquityTable ? "Hide table" : "Show data table"}
                </button>
                <button type="button" className="secondary" onClick={exportEquityCsv} disabled={!activeRun.equity_curve.length}>
                  Export Equity CSV
                </button>
              </div>
            </div>

            {chartPoints.length === 0 ? (
              <DataState title="No equity points" detail="No bars matched the selected date range." />
            ) : (
              <div className="chart-frame" style={{ height: 300 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartPoints} margin={{ top: 10, right: 16, left: 4, bottom: 4 }}>
                    <defs>
                      <linearGradient id="goldEquityFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="var(--gold, #D4AF37)" stopOpacity={0.32} />
                        <stop offset="95%" stopColor="var(--gold, #D4AF37)" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--muted)" }} minTickGap={32} />
                    <YAxis
                      tick={{ fontSize: 11, fill: "var(--muted)" }}
                      tickFormatter={(v: number) => (hiddenBalances ? "•••" : `$${v.toFixed(0)}`)}
                      domain={["auto", "auto"]}
                      width={68}
                    />
                    <Tooltip
                      contentStyle={{
                        background: "var(--surface-raised, var(--surface))",
                        border: "1px solid var(--border)",
                        borderRadius: "var(--radius)",
                        color: "var(--ink)",
                        fontSize: "12px",
                      }}
                      formatter={(val: unknown) => [maskMoney(Number(val)), "Equity"]}
                    />
                    <ReferenceLine y={Number((activeRun.spec?.capital_usd as number | undefined) ?? capitalUsd)} stroke="var(--muted)" strokeDasharray="4 4" />
                    <Area
                      type="monotone"
                      dataKey="equity_usd"
                      stroke="var(--gold, #D4AF37)"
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
              <div className="scroll" style={{ marginTop: "var(--s3)" }}>
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Date (UTC)</th>
                      <th scope="col" className="num">End Equity</th>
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
          </section>

          {activeRun.regimes && activeRun.regimes.length > 0 && (
            <section className="panel" aria-labelledby="gold-bt-regime-heading">
              <div className="panel-head">
                <div>
                  <h2 id="gold-bt-regime-heading">Performance by Market Regime</h2>
                  <p>
                    Each trade is labelled from the last completed daily bar before entry: trending when ADX(14) ≥ 25,
                    high vol when ATR(14)/price is above this window&apos;s median. Descriptive only, not a signal.
                  </p>
                </div>
              </div>
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Regime</th>
                      <th scope="col" className="num">Trades</th>
                      <th scope="col" className="num">Win rate</th>
                      <th scope="col" className="num">Net P&amp;L</th>
                      <th scope="col" className="num">Avg / trade</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeRun.regimes.map((r) => (
                      <tr key={r.regime}>
                        <td>{r.regime}</td>
                        <td className="num">{r.trades}</td>
                        <td className="num">{r.win_rate_pct == null ? "—" : `${r.win_rate_pct.toFixed(1)}%`}</td>
                        <td className={`num ${(r.net_pnl_usd ?? 0) > 0 ? "gain" : (r.net_pnl_usd ?? 0) < 0 ? "loss" : ""}`}>
                          {maskMoney(r.net_pnl_usd, true)}
                        </td>
                        <td className="num">{maskMoney(r.avg_net_usd, true)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="panel" aria-labelledby="gold-bt-trades-heading">
            <div className="panel-head">
              <div>
                <h2 id="gold-bt-trades-heading">Simulated Trade Log ({filteredTrades.length})</h2>
                <p>Bar-accurate fills with configured spread, slippage, taker fee &amp; funding</p>
              </div>
              <div className="actions">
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
                <button type="button" className="secondary" onClick={exportTradesCsv} disabled={!activeRun.trades.length}>
                  Export CSV
                </button>
              </div>
            </div>

            {filteredTrades.length === 0 ? (
              <DataState title="No simulated trades" detail="Adjust template parameters, dates, or filters." />
            ) : (
              <>
                <div className="scroll">
                  <table>
                    <thead>
                      <tr>
                        <SortTh label="Side" sortKey="direction" sort={tradeTable.sort} onSort={tradeTable.toggleSort} />
                        <SortTh label="Entry UTC" sortKey="entry_time" sort={tradeTable.sort} onSort={tradeTable.toggleSort} />
                        <th scope="col">Exit UTC</th>
                        <SortTh label="Qty" sortKey="qty" sort={tradeTable.sort} onSort={tradeTable.toggleSort} num />
                        <SortTh label="Entry $" sortKey="entry_price" sort={tradeTable.sort} onSort={tradeTable.toggleSort} num />
                        <SortTh label="Exit $" sortKey="exit_price" sort={tradeTable.sort} onSort={tradeTable.toggleSort} num />
                        <SortTh label="Fees+Fund" sortKey="fees_usd" sort={tradeTable.sort} onSort={tradeTable.toggleSort} num />
                        <SortTh label="Net P&L" sortKey="net_usd" sort={tradeTable.sort} onSort={tradeTable.toggleSort} num />
                        <SortTh label="Bars" sortKey="bars_held" sort={tradeTable.sort} onSort={tradeTable.toggleSort} num />
                        <SortTh label="Exit reason" sortKey="reason" sort={tradeTable.sort} onSort={tradeTable.toggleSort} />
                      </tr>
                    </thead>
                    <tbody>
                      {tradeTable.pagedRows.map((t, idx) => (
                        <tr key={`${t.entry_time}-${t.exit_time}-${idx}`}>
                          <td>
                            <span className={t.direction === 1 ? "pill pill-gain" : "pill pill-loss"}>
                              {t.direction === 1 ? "LONG" : "SHORT"}
                            </span>
                          </td>
                          <td>{formatUtcEpoch(t.entry_time)}</td>
                          <td>{formatUtcEpoch(t.exit_time)}</td>
                          <td className="num">{t.qty}</td>
                          <td className="num">{t.entry_price.toFixed(2)}</td>
                          <td className="num">{t.exit_price.toFixed(2)}</td>
                          <td className="num">{maskMoney(-(t.fees_usd + t.funding_usd))}</td>
                          <td className={`num ${t.net_usd > 0 ? "gain" : t.net_usd < 0 ? "loss" : ""}`}>
                            {maskMoney(t.net_usd, true)}
                          </td>
                          <td className="num">{t.bars_held}</td>
                          <td>
                            {EXIT_REASON_LABELS[t.reason] ?? t.reason}
                            {t.ambiguous ? <span className="pill pill-warn" style={{ marginLeft: 6 }}>Ambiguous</span> : null}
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
          </section>
        </>
      )}

      {view === "saved" && <section className="panel" aria-labelledby="gold-bt-saved-heading">
        <div className="panel-head">
          <div>
            <h2 id="gold-bt-saved-heading">Saved Gold Backtests</h2>
            <p>Account-isolated XAUTUSD simulations stored on this workspace</p>
          </div>
          <div className="actions">
            <button type="button" className="secondary" onClick={() => savedQuery.refetch()} disabled={savedQuery.isFetching}>
              Refresh
            </button>
          </div>
        </div>

        {savedQuery.isError ? (
          <DataError error={savedQuery.error} retry={() => savedQuery.refetch()} title="Could not load saved Gold backtests" accountAccess />
        ) : savedQuery.isPending ? (
          <DataState kind="loading" title="Loading saved runs…" />
        ) : !savedQuery.data?.length ? (
          <DataState title="No saved Gold backtests yet" detail="Completed simulations appear here." />
        ) : (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">ID / Label</th>
                  <th scope="col">Period</th>
                  <th scope="col" className="num">Trades</th>
                  <th scope="col" className="num">Net P&amp;L</th>
                  <th scope="col" className="num">Max DD</th>
                  <th scope="col" className="num">Sharpe</th>
                  <th scope="col" className="num">Win %</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {savedQuery.data.map((run: SavedGoldBacktestSummary) => (
                  <tr key={run.backtest_id}>
                    <td>
                      <strong>{run.title}</strong>
                      <div className="muted" style={{ fontSize: "var(--text-xs)" }}>
                        {run.backtest_id}
                      </div>
                    </td>
                    <td>{run.start_date} → {run.end_date}</td>
                    <td className="num">{run.summary.trades}</td>
                    <td className={`num ${(run.summary.net_pnl_usd ?? 0) >= 0 ? "gain" : "loss"}`}>
                      {maskMoney(run.summary.net_pnl_usd, true)}
                    </td>
                    <td className="num loss">
                      {run.summary.max_drawdown_pct != null ? `-${Math.abs(run.summary.max_drawdown_pct).toFixed(2)}%` : "—"}
                    </td>
                    <td className="num">{run.summary.sharpe != null ? run.summary.sharpe.toFixed(2) : "—"}</td>
                    <td className="num">{run.summary.win_rate_pct != null ? `${run.summary.win_rate_pct.toFixed(1)}%` : "—"}</td>
                    <td>
                      <div style={{ display: "flex", gap: "var(--s1)", flexWrap: "wrap" }}>
                        <button
                          type="button"
                          className="btn-sm secondary"
                          disabled={loadMutation.isPending}
                          onClick={() => loadMutation.mutate(run.backtest_id)}
                        >
                          Load
                        </button>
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
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>}
      {confirm.dialog}
    </div>
  );
}
