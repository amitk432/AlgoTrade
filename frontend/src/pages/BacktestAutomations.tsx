import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  automationDates,
  automationJob,
  automationRuns,
  backtestConfigTooltip,
  compactBacktestId,
  deleteSavedBacktest,
  getSavedBacktest,
  listSavedBacktests,
  previewAutomation,
  requestAutomationExport,
  straddleEntryReference,
  submitAutomation,
  type AutomationRow,
  type AutomationSort,
  type CompletenessReport,
  type PremiumThreshold,
} from "../api/backtestApi";
import type { UserProfile } from "../api/authApi";
import type { AutomationSeed, ReplaySeed } from "../navigation";
import { DataError, DataState, Notice, SectionHeading, requestError } from "../components/ui/Workspace";
import { Icon } from "../components/ui/Icon";
import { SortTh, TablePagination, useTableData } from "../components/ui/TableControls";
import { CustomSelect } from "../components/ui/CustomSelect";
import { CustomTimePicker } from "../components/ui/TimePicker";
import { PremiumField } from "../components/forms/PremiumField";
import { formatApproxThresholds, legacyUsdThreshold, profileThresholds } from "../components/forms/premiumThresholds";
import { ReplayCalendar } from "../components/forms/Calendar";
import { displayDate, displayDateTime } from "../components/forms/backtestDate";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const ALL_DAYS = DAYS.map((_, day) => day);
const PAGE_SIZE = 50;
const DONE = ["SUCCESS", "FAILURE", "REVOKED"];
const RESULT_COLUMNS = [
  ["Run", "run_id"], ["Period", "period_label"], ["Entry → exit (IST)", "time"],
  ["Weekdays", "weekday_group"], ["SL / TP", "thresholds"], ["Trades", "trades"],
  ["Win rate", "win_rate"], ["Gross P&L", "gross_usd"], ["Net P&L", "net_usd"],
  ["Profit factor", "profit_factor"], ["Ending equity", "ending_equity_usd"],
  ["Capital return", "capital_return"], ["Drawdown", "drawdown_usd"],
] as const satisfies ReadonlyArray<readonly [string, AutomationSort]>;
const RUN_ORDER = { column: "run_id", direction: "asc" } as const;
const ASCENDING_FIRST: AutomationSort[] = ["run_id", "period_label", "time", "weekday_group", "thresholds"];
const tone = (value?: number | null) => value == null ? "" : value > 0 ? "gain" : value < 0 ? "loss" : "";
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 2 });

const INTERVAL_OPTIONS = [
  ...[1, 5, 10, 15, 20, 30, 45, 60].map((m) => ({
    value: String(m),
    label: `${m} ${m === 1 ? "minute" : "minutes"}`,
  })),
  { value: "custom", label: "Custom" },
];

const COST_PRESETS = [
  { value: "0|0", label: "Zero costs (Gross)" },
  { value: "1.5|2", label: "Delta Maker (1.5 bps + 2 pts)" },
  { value: "3|5", label: "Delta Taker (3 bps + 5 pts)" },
  { value: "custom", label: "Custom cost assumptions" },
];

function timeLabel(row: AutomationRow) {
  return row.exit_ist
    ? `${row.entry_ist} → ${row.exit_ist}${row.exit_next_day ? " next day" : ""} IST`
    : `${row.entry_ist} IST entry`;
}

function formatPeriodDisplay(label?: string | null, startDate?: string | null, endDate?: string | null) {
  if (startDate && endDate) {
    return `${displayDate(startDate)} → ${displayDate(endDate)}`;
  }
  if (label) {
    const isoRange = label.match(/^(\d{4}-\d{2}-\d{2})\s*(?:→|->|to)\s*(\d{4}-\d{2}-\d{2})$/);
    if (isoRange) {
      return `${displayDate(isoRange[1])} → ${displayDate(isoRange[2])}`;
    }
    return label;
  }
  return "Full";
}

function formatMetric(value: number | null | undefined, formatter: Intl.NumberFormat) {
  return value == null ? "—" : formatter.format(value);
}

function formatThreshold(row: AutomationRow, key: "stop" | "take") {
  const value = row[`${key}_value`];
  const legacyUsd = row[`${key}_usd`];
  if (value != null) return row[`${key}_unit`] === "percent" ? `${value}%` : `${value} pts`;
  return legacyUsd == null ? "—" : usd.format(legacyUsd);
}

function replayThreshold(row: AutomationRow, key: "stop" | "take", lots: number): PremiumThreshold {
  const value = row[`${key}_value`];
  const unit = row[`${key}_unit`];
  return value != null && unit
    ? { unit, value: String(value) }
    : legacyUsdThreshold(row[`${key}_usd`] ?? 30, lots);
}

function thresholds(text: string, max = Infinity) {
  const values = text.split(",").map((value) => value.trim()).filter(Boolean);
  return values.length > 0 && values.every((value) => /^\d+(\.\d{1,4})?$/.test(value) && Number(value) > 0 && Number(value) <= max)
    ? values
    : null;
}

type ExportRequest = { batch: string; kind: "zip" | "xlsx"; runId?: number };
type AutomationResultPayload = { backtest_id?: string; combinations: number; combinations_with_trades: number; top: AutomationRow[] };

export default function BacktestAutomations({
  operator = true,
  user,
  completeness,
  seed,
  onReplayRow,
  onAiContextChange,
}: {
  operator?: boolean;
  user?: UserProfile | null;
  completeness?: CompletenessReport;
  seed?: AutomationSeed | null;
  onReplayRow?: (seed: ReplaySeed) => void;
  onAiContextChange?: (getter: () => Record<string, unknown>) => void;
}) {
  const qc = useQueryClient();
  const [jobId, setJobId] = useState(() => sessionStorage.getItem("straddle-automation-job") ?? "");
  const [activeBacktestId, setActiveBacktestId] = useState(() => sessionStorage.getItem("straddle-automation-job") ?? "");
  const [directResult, setDirectResult] = useState<AutomationResultPayload | null>(null);
  const [wasCached, setWasCached] = useState(false);

  const [startDate, setStartDate] = useState(() => seed?.start_date ?? "");
  const [endDate, setEndDate] = useState(() => seed?.end_date ?? "");
  const [entryTime, setEntryTime] = useState(() => seed?.entry_time || "09:00");
  const [exitTime, setExitTime] = useState(() => seed?.exit_time || "17:30");
  const [interval, setInterval] = useState("15");
  const [customInterval, setCustomInterval] = useState("15");
  const [selectedDays, setSelectedDays] = useState<number[]>(() => seed?.weekdays?.length ? seed.weekdays : ALL_DAYS);

  const [stopLoss, setStopLoss] = useState(() => seed?.stop_loss ?? profileThresholds(user).stop_loss);
  const [takeProfit, setTakeProfit] = useState(() => seed?.take_profit ?? profileThresholds(user).take_profit);
  const [lotSize, setLotSize] = useState(() => String(seed?.lot_size ?? user?.default_lot_size ?? 100));
  const [capitalUsd, setCapitalUsd] = useState(() => seed?.initial_capital_usd || user?.default_capital_usd || "100");
  const [costPreset, setCostPreset] = useState(() => {
    const f = Number(seed?.fee_bps ?? 0);
    const s = Number(seed?.slippage_points ?? 0);
    if (f === 0 && s === 0) return "0|0";
    if (f === 1.5 && s === 2) return "1.5|2";
    if (f === 3 && s === 5) return "3|5";
    return "custom";
  });
  const [feeBps, setFeeBps] = useState(() => seed?.fee_bps ?? "0");
  const [slippagePts, setSlippagePts] = useState(() => seed?.slippage_points ?? "0");
  const [formError, setFormError] = useState("");

  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<{ column: AutomationSort; direction: "asc" | "desc" }>(RUN_ORDER);
  const [selectedRun, setSelectedRun] = useState("");
  const [exporting, setExporting] = useState<(ExportRequest & { jobId: string }) | null>(null);
  const [exportError, setExportError] = useState("");

  const dates = useQuery({ queryKey: ["automation-dates"], queryFn: automationDates, enabled: operator });
  const savedList = useQuery({
    queryKey: ["saved-backtests", "automation"],
    queryFn: () => listSavedBacktests("automation"),
    enabled: operator,
  });

  const savedSweepsTable = useTableData(savedList.data ?? [], {
    defaultSort: { key: "created_at", dir: "desc" },
    accessors: {
      id: (item) => compactBacktestId(item.backtest_id),
      title: (item) => item.title || "",
      configs: (item) => item.trades_count,
      pnl: (item) => item.net_pnl_usd ?? null,
      return_pct: (item) => item.return_pct,
      drawdown_pct: (item) => item.drawdown_pct,
      created_at: (item) => item.created_at,
    },
  });

  useEffect(() => {
    if (!dates.data) return;
    setStartDate((cur) => cur || dates.data.start_date);
    setEndDate((cur) => cur || dates.data.end_date);
  }, [dates.data]);

  useEffect(() => {
    if (!seed) return;
    setStartDate(seed.start_date);
    setEndDate(seed.end_date);
    setEntryTime(seed.entry_time || "09:00");
    setExitTime(seed.exit_time || "17:30");
    setStopLoss(seed.stop_loss);
    setTakeProfit(seed.take_profit);
    setLotSize(String(seed.lot_size));
    setCapitalUsd(seed.initial_capital_usd);
    setFeeBps(seed.fee_bps);
    setSlippagePts(seed.slippage_points);
    const f = Number(seed.fee_bps ?? 0);
    const s = Number(seed.slippage_points ?? 0);
    setCostPreset(
      f === 0 && s === 0 ? "0|0" : f === 1.5 && s === 2 ? "1.5|2" : f === 3 && s === 5 ? "3|5" : "custom",
    );
    setSelectedDays(seed.weekdays);
  }, [seed]);

  const stepVal = Number(interval === "custom" ? customInterval : interval);
  const stops = thresholds(stopLoss.value);
  const targets = thresholds(takeProfit.value, takeProfit.unit === "percent" ? 100 : Infinity);
  const validRange = Boolean(startDate && endDate && endDate >= startDate);

  const grid =
    validRange &&
    entryTime &&
    exitTime &&
    Number.isInteger(stepVal) &&
    stepVal >= 1 &&
    stepVal <= 1440 &&
    stops &&
    targets &&
    selectedDays.length > 0
      ? {
          entry_from: entryTime,
          entry_to: exitTime,
          exit_from: exitTime,
          exit_to: exitTime,
          entry_single_time: false,
          exit_single_time: true,
          step: stepVal,
          exit_step: stepVal,
          stop_losses: stops,
          stop_loss_unit: stopLoss.unit,
          take_profits: targets,
          take_profit_unit: takeProfit.unit,
          weekday_groups: [selectedDays],
          periods_count: 1,
        }
      : null;

  const preview = useQuery({
    queryKey: ["straddle-automation-preview", grid],
    queryFn: () => previewAutomation(grid!),
    enabled: operator && Boolean(grid),
  });

  const usesPercent = stopLoss.unit === "percent" || takeProfit.unit === "percent";
  const canPreviewRef = Boolean(operator && usesPercent && validRange && entryTime && selectedDays.length);
  const entryReference = useQuery({
    queryKey: ["straddle-entry-reference", { start_date: startDate, end_date: endDate, entry_time: entryTime, weekdays: selectedDays }],
    queryFn: ({ signal }) =>
      straddleEntryReference(
        { start_date: startDate, end_date: endDate, entry_time: entryTime, weekdays: selectedDays },
        signal,
      ),
    enabled: canPreviewRef,
    retry: false,
    staleTime: 30_000,
  });

  function thresholdAmount(threshold: PremiumThreshold, takeProfitFlag: boolean) {
    return formatApproxThresholds({
      threshold,
      lotSize: Number(lotSize),
      entryPremiumPoints: Number(entryReference.data?.premium_points),
      isLoading: canPreviewRef && entryReference.isPending,
      takeProfit: takeProfitFlag,
      formatUsd: (amount) => usd.format(amount),
    });
  }

  const run = useMutation({
    mutationFn: ({ payload, forceRerun }: { payload: Record<string, unknown>; forceRerun?: boolean }) =>
      submitAutomation(payload, Boolean(forceRerun)),
    onSuccess: (resp) => {
      const code = resp.backtest_id || resp.job_id;
      setActiveBacktestId(code);
      setPage(1);
      setSort(RUN_ORDER);
      setSelectedRun("");
      setExporting(null);
      setExportError("");
      sessionStorage.setItem("straddle-automation-job", code);
      if (resp.cached && resp.result) {
        setDirectResult(resp.result);
        setWasCached(true);
        setJobId("");
        void qc.invalidateQueries({ queryKey: ["saved-backtests", "automation"] });
      } else {
        setDirectResult(null);
        setWasCached(false);
        setJobId(resp.job_id);
      }
    },
  });

  const job = useQuery({
    queryKey: ["straddle-automation", jobId],
    queryFn: () => automationJob(jobId),
    enabled: Boolean(jobId) && !directResult,
    refetchInterval: ({ state }) => DONE.includes(state.data?.status ?? "") ? false : 1000,
  });

  useEffect(() => {
    if (job.data?.status === "SUCCESS") {
      void qc.invalidateQueries({ queryKey: ["saved-backtests", "automation"] });
    }
  }, [job.data?.status, qc]);

  const exportState = useQuery({
    queryKey: ["straddle-automation-export", exporting?.jobId],
    queryFn: () => automationJob(exporting!.jobId),
    enabled: Boolean(exporting),
    refetchInterval: ({ state }) => DONE.includes(state.data?.status ?? "") ? false : 1500,
  });

  const requestFile = useMutation({
    mutationFn: async (options: ExportRequest) => {
      const file = await requestAutomationExport(options.batch, options.kind, options.runId);
      return { ...options, file };
    },
    onSuccess: ({ file, ...options }) => {
      if (file.url) {
        setExporting(null);
        window.location.assign(file.url);
      } else if (file.job_id) {
        setExporting({ ...options, jobId: file.job_id });
      }
    },
    onError: (error) => {
      setExportError(requestError(error, "Could not prepare the export."));
      setExporting(null);
    },
  });

  const getFile = requestFile.mutate;
  useEffect(() => {
    if (!exporting) return;
    const status = exportState.data?.status;
    if (status === "SUCCESS") {
      setExporting(null);
      getFile(exporting);
    } else if (status === "FAILURE" || status === "REVOKED") {
      setExportError(exportState.data?.error ?? "The export was interrupted.");
      setExporting(null);
    }
  }, [exporting, exportState.data, getFile]);

  const pending = Boolean(jobId) && !directResult && !DONE.includes(job.data?.status ?? "");
  const result = directResult ?? job.data?.result;
  const batchKey = result?.backtest_id || activeBacktestId || jobId;

  const runs = useQuery({
    queryKey: ["straddle-automation-runs", batchKey, page, sort],
    queryFn: () => automationRuns(batchKey, (page - 1) * PAGE_SIZE, PAGE_SIZE, sort.column, sort.direction),
    enabled: Boolean(result && batchKey),
  });
  const pageCount = Math.max(1, Math.ceil((result?.combinations ?? 0) / PAGE_SIZE));
  const progress = job.data?.progress;
  const fileBusy = requestFile.isPending || Boolean(exporting);
  const active = progress?.current;

  useEffect(() => {
    onAiContextChange?.(() => ({
      sweep_settings: {
        start_date: startDate,
        end_date: endDate,
        entry_from: entryTime,
        exit_at: exitTime,
        step_minutes: stepVal,
        stop_loss: stopLoss,
        take_profit: takeProfit,
        capital_usd: capitalUsd,
        lot_size: lotSize,
        weekdays: selectedDays.map((d) => DAYS[d]),
        fee_bps: feeBps,
        slippage_points: slippagePts,
        planned_combinations: preview.data?.configurations ?? null,
      },
      has_result: Boolean(result),
      result_summary: result
        ? {
            backtest_id: batchKey,
            combinations: result.combinations,
            combinations_with_trades: result.combinations_with_trades,
            top_configurations: (runs.data?.rows ?? result.top ?? []).slice(0, 10),
          }
        : null,
      saved_sweeps_count: savedList.data?.length ?? 0,
    }));
  });

  function applyCostPreset(val: string) {
    setCostPreset(val);
    if (val !== "custom") {
      const [f, s] = val.split("|");
      setFeeBps(f);
      setSlippagePts(s);
    }
  }

  function buildPayload() {
    if (!grid) return null;
    return {
      ...grid,
      start_date: startDate,
      end_date: endDate,
      date_ranges: [
        {
          label: `${displayDate(startDate)} → ${displayDate(endDate)}`,
          start_date: startDate,
          end_date: endDate,
        },
      ],
      lot_size: Number(lotSize),
      initial_capital_usd: capitalUsd,
      fee_bps: feeBps || "0",
      slippage_points: slippagePts || "0",
    };
  }

  function triggerRun(forceRerun = false) {
    const payload = buildPayload();
    if (!payload) {
      setFormError("Check start/end dates, entry/exit times, step interval, SL/TP amounts, and weekdays.");
      return;
    }
    setFormError("");
    run.mutate({ payload, forceRerun });
  }

  async function loadSavedFromDb(backtestId: string) {
    try {
      const saved = await getSavedBacktest<AutomationResultPayload>(backtestId);
      setActiveBacktestId(saved.backtest_id);
      setDirectResult(saved.result);
      setWasCached(true);
      setJobId("");
      setPage(1);
      setSort(RUN_ORDER);
      setSelectedRun("");
      sessionStorage.setItem("straddle-automation-job", saved.backtest_id);
      const p = saved.params;
      if (typeof p.start_date === "string") setStartDate(p.start_date);
      if (typeof p.end_date === "string") setEndDate(p.end_date);
      if (typeof p.entry_from === "string") setEntryTime(p.entry_from);
      if (typeof p.exit_from === "string") setExitTime(p.exit_from);
      if (p.step != null) {
        const sStr = String(p.step);
        if (INTERVAL_OPTIONS.some((o) => o.value === sStr)) setInterval(sStr);
        else {
          setInterval("custom");
          setCustomInterval(sStr);
        }
      }
      const lots = Number(p.lot_size ?? 100);
      if (Array.isArray(p.stop_losses)) {
        setStopLoss({ unit: p.stop_loss_unit === "percent" ? "percent" : "points", value: p.stop_losses.join(", ") });
      } else if (Array.isArray(p.stop_losses_usd)) {
        setStopLoss({ unit: "points", value: p.stop_losses_usd.map((value) => legacyUsdThreshold(value, lots).value).join(", ") });
      }
      if (Array.isArray(p.take_profits)) {
        setTakeProfit({ unit: p.take_profit_unit === "percent" ? "percent" : "points", value: p.take_profits.join(", ") });
      } else if (Array.isArray(p.take_profits_usd)) {
        setTakeProfit({ unit: "points", value: p.take_profits_usd.map((value) => legacyUsdThreshold(value, lots).value).join(", ") });
      }
      if (p.lot_size != null) setLotSize(String(p.lot_size));
      if (p.initial_capital_usd != null) setCapitalUsd(String(p.initial_capital_usd));
      if (Array.isArray(p.weekday_groups) && Array.isArray(p.weekday_groups[0])) {
        setSelectedDays(p.weekday_groups[0].map(Number));
      }
    } catch (err) {
      setFormError(requestError(err, `Could not load saved backtest ${backtestId}.`));
    }
  }

  function exportFile(kind: ExportRequest["kind"]) {
    setExportError("");
    if (selectedRun && (!/^[1-9]\d*$/.test(selectedRun) || Number(selectedRun) > (result?.combinations ?? 0))) {
      setExportError("Enter a run ID from the completed batch.");
      return;
    }
    requestFile.mutate({ batch: batchKey, kind, runId: selectedRun ? Number(selectedRun) : undefined });
  }

  return (
    <div className="stack">
      <form
        className="panel"
        aria-label="Automation sweep settings"
        onSubmit={(event) => {
          event.preventDefault();
          triggerRun(false);
        }}
      >
        <SectionHeading
          title="Sweep settings"
          description="Runs combinations across your selected entry-to-exit time range at the chosen step interval and saves every run in Supabase."
          action={
            <div className="header-controls auto-header-controls">
              <div className="inline-label">
                <span>Costs</span>
                <CustomSelect compact align="right" ariaLabel="Fee and slippage profile" value={costPreset} options={COST_PRESETS} onChange={applyCostPreset} />
              </div>
              <div className="inline-label auto-num-field">
                <span>Capital (USD)</span>
                <input type="number" value={capitalUsd} onChange={(e) => setCapitalUsd(e.target.value)} min="0.01" step="0.01" required />
              </div>
              <div className="inline-label auto-num-field">
                <span>Lots</span>
                <input type="number" value={lotSize} onChange={(e) => setLotSize(e.target.value)} min="1" required />
              </div>
            </div>
          }
        />

        {costPreset === "custom" && (
          <div className="inline-form">
            <label>
              Fee (bps/side)
              <input type="number" min="0" max="100" step="0.1" value={feeBps} onChange={(e) => setFeeBps(e.target.value)} />
            </label>
            <label>
              Slippage (pts)
              <input type="number" min="0" max="10000" step="0.5" value={slippagePts} onChange={(e) => setSlippagePts(e.target.value)} />
            </label>
          </div>
        )}

        <div className="auto-simple-filters">
          <fieldset className="auto-fieldset">
            <legend>Period (IST)</legend>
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
          </fieldset>

          <fieldset className="auto-fieldset">
            <legend>Time range &amp; interval (IST)</legend>
            <div className="auto-time-row">
              <label>
                Entry time
                <CustomTimePicker ariaLabel="Entry start time IST" value={entryTime} onChange={setEntryTime} required />
              </label>
              <label>
                Exit time
                <CustomTimePicker align="right" ariaLabel="Exit time IST" value={exitTime} onChange={setExitTime} required />
              </label>
              <label>
                Step interval
                <CustomSelect ariaLabel="Entry step interval" value={interval} options={INTERVAL_OPTIONS} onChange={setInterval} />
              </label>
              {interval === "custom" && (
                <label>
                  Minutes
                  <input type="number" value={customInterval} onChange={(e) => setCustomInterval(e.target.value)} min="1" max="1440" required />
                </label>
              )}
            </div>
          </fieldset>

          <fieldset className="auto-fieldset">
            <legend>Exits on combined premium</legend>
            <div className="premium-fields">
              <PremiumField label="Stop losses" threshold={stopLoss} onChange={setStopLoss} multiple
                detail={thresholdAmount(stopLoss, false)} />
              <PremiumField label="Take profits" threshold={takeProfit} onChange={setTakeProfit} takeProfit multiple
                detail={thresholdAmount(takeProfit, true)} />
            </div>
          </fieldset>
        </div>

        <div className="replay-actions auto-actions">
          <fieldset className="auto-weekdays-fieldset">
            <legend>Entry days (IST)</legend>
            <div className="chips" role="group" aria-label="Entry weekdays">
              {DAYS.map((name, day) => (
                <label key={day}>
                  <input
                    type="checkbox"
                    checked={selectedDays.includes(day)}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setSelectedDays((cur) =>
                        checked ? [...cur, day].sort() : cur.filter((v) => v !== day),
                      );
                    }}
                  />
                  {name}
                </label>
              ))}
            </div>
          </fieldset>

          <div className="actions end-actions">
            <span className="hint" aria-live="polite">
              {preview.data
                ? `${preview.data.time_pairs.toLocaleString()} entry times (${entryTime} → ${exitTime} every ${stepVal}m)`
                : grid && preview.isPending
                  ? "Counting combinations…"
                  : "Steps entry time across your selected window"}
            </span>
            <button disabled={!dates.data || pending || run.isPending || !preview.data?.configurations}>
              {pending
                ? "Automation running…"
                : preview.data?.configurations
                  ? `Run ${preview.data.configurations.toLocaleString()} backtests`
                  : "Run automation"}
            </button>
          </div>
        </div>
      </form>

      <div className="results">
        {formError && <Notice kind="error">{formError}</Notice>}
        {preview.isError && <Notice kind="error">{requestError(preview.error, "Could not count the configurations.")}</Notice>}
        {run.isError && <Notice kind="error">{requestError(run.error, "Could not start the automation sweep.")}</Notice>}
        {job.isError && <DataError error={job.error} retry={() => void job.refetch()} title="Could not load sweep status" />}

        {!result && !pending && !run.isPending && !run.isError && (
          <section className="panel">
            <DataState
              title="Ready to sweep across your time window"
              detail="Pick Start & End dates, Entry & Exit times, and a Step interval (e.g. 09:00 → 17:30 every 15m). Every completed sweep is saved in Supabase below."
            />
          </section>
        )}

        {pending && (
          <section className="panel progress">
            <label htmlFor="automation-progress">
              {progress?.phase ?? "Automation queued"} {activeBacktestId ? `· ${activeBacktestId}` : ""}
            </label>
            <progress id="automation-progress" value={progress?.total ? progress.completed ?? 0 : undefined} max={progress?.total ?? 1} />
            <p className="hint" role="status">
              {progress?.total ? `${progress.completed?.toLocaleString()} of ${progress.total.toLocaleString()} configurations complete` : ""}
              {progress?.prepare_total ? ` · ${progress.prepared} of ${progress.prepare_total} expiries prepared` : ""}
            </p>
            {active && (
              <p className="hint">
                {active.run_id ? `Run ${active.run_id.toLocaleString()} · ` : ""}
                {formatPeriodDisplay(active.period_label, active.start_date, active.end_date)} ·{" "}
                {timeLabel(active)} · SL {formatThreshold(active, "stop")} · TP {formatThreshold(active, "take")}
              </p>
            )}
          </section>
        )}

        {(job.data?.status === "FAILURE" || job.data?.status === "REVOKED") && (
          <Notice kind="error">{job.data.error ?? "The sweep was interrupted."}</Notice>
        )}

        {result && (
          <section className="panel" aria-labelledby="automation-results-heading">
            <SectionHeading
              id="automation-results-heading"
              title="Ranked Configurations"
              description={
                <span className="summary-meta">
                  {batchKey && <span className="pill mono">{batchKey}</span>}
                  {wasCached && <span className="pill pill-gain">Loaded from Supabase DB</span>}
                  <span>{result.combinations.toLocaleString()} total · {result.combinations_with_trades.toLocaleString()} executed trades</span>
                </span>
              }
              action={
                <button type="button" className="secondary pill-btn" disabled={pending || run.isPending} onClick={() => triggerRun(true)}>
                  <Icon name="refresh" width="14" height="14" /> Force Rerun
                </button>
              }
            />
            <div className="inline-form">
              <label>
                Export run
                <input
                  type="number"
                  min="1"
                  max={result.combinations}
                  value={selectedRun}
                  placeholder="All runs"
                  aria-describedby="export-help"
                  onChange={(event) => setSelectedRun(event.target.value)}
                />
              </label>
              <button type="button" className="secondary" disabled={fileBusy} onClick={() => exportFile("zip")}>
                <Icon name="download" width="16" height="16" /> CSV ZIP
              </button>
              <button type="button" className="secondary" disabled={fileBusy} onClick={() => exportFile("xlsx")}>
                <Icon name="download" width="16" height="16" /> Excel
              </button>
              <p className="hint" id="export-help">
                Click any Run # to select it for export, or click <strong>Replay →</strong> to inspect that exact run&apos;s equity curve &amp; trade log.
              </p>
            </div>
            {fileBusy && (
              <p className="hint" role="status">
                {exportState.data?.progress?.phase ?? "Preparing export…"}
                {exportState.data?.progress?.current?.run_id ? ` · Run ${exportState.data.progress.current.run_id.toLocaleString()}` : ""}
              </p>
            )}
            {(exportError || (exportState.isError && fileBusy)) && (
              <Notice kind="error">{exportError || "Could not load export progress."}</Notice>
            )}
            {runs.isError && <DataError error={runs.error} retry={() => void runs.refetch()} title="Could not load results" />}
            {runs.isPending && <DataState kind="loading" title="Loading configurations…" />}
            {runs.data && (
              <>
                <div className="scroll" tabIndex={0} role="region" aria-label="Automation configurations table">
                  <table>
                    <thead>
                      <tr>
                        {RESULT_COLUMNS.map(([title, column]) => (
                          <th
                            scope="col"
                            key={column}
                            className={ASCENDING_FIRST.includes(column) ? undefined : "num"}
                            aria-sort={sort.column === column ? (sort.direction === "asc" ? "ascending" : "descending") : undefined}
                          >
                            <button
                              type="button"
                              className="sort"
                              onClick={() => {
                                const first = ASCENDING_FIRST.includes(column) ? "asc" : "desc";
                                setSort({
                                  column,
                                  direction: sort.column === column ? (sort.direction === "asc" ? "desc" : "asc") : first,
                                });
                                setPage(1);
                              }}
                            >
                              {title}
                              <span aria-hidden="true">
                                {sort.column === column ? (sort.direction === "asc" ? "↑" : "↓") : "↕"}
                              </span>
                            </button>
                          </th>
                        ))}
                        <th scope="col">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {runs.data.rows.map((row) => {
                        const replayLots = row.lot_size ?? (Number(lotSize) || 100);
                        const weekdayIndices = row.weekday_group
                          ? row.weekday_group.split(",").map((w) => DAYS.indexOf(w.trim())).filter((n) => n >= 0)
                          : ALL_DAYS;
                        return (
                          <tr key={row.run_id} aria-selected={selectedRun === String(row.run_id) || undefined}>
                            <th scope="row">
                              <button
                                type="button"
                                className="link"
                                aria-label={`Select run ${row.run_id} for export`}
                                aria-pressed={selectedRun === String(row.run_id)}
                                onClick={() => setSelectedRun(selectedRun === String(row.run_id) ? "" : String(row.run_id))}
                              >
                                {row.run_id}
                              </button>
                            </th>
                            <td>{formatPeriodDisplay(row.period_label, row.start_date, row.end_date)}</td>
                            <td>{timeLabel(row)}</td>
                            <td>{row.weekday_group}</td>
                            <td>{formatThreshold(row, "stop")} / {formatThreshold(row, "take")}</td>
                            <td className="num">{row.trades} / {row.requested}</td>
                            <td className="num">{formatMetric(row.win_rate, percent)}</td>
                            <td className={`num ${tone(row.gross_usd)}`}>{formatMetric(row.gross_usd, usd)}</td>
                            <td className={`num ${tone(row.net_usd ?? row.gross_usd)}`}>{formatMetric(row.net_usd ?? row.gross_usd, usd)}</td>
                            <td className="num">{row.profit_factor == null ? "—" : row.profit_factor.toFixed(2)}</td>
                            <td className="num">{formatMetric(row.ending_equity_usd, usd)}</td>
                            <td className={`num ${tone(row.capital_return)}`}>{formatMetric(row.capital_return, percent)}</td>
                            <td className="num">{formatMetric(row.drawdown_usd, usd)}</td>
                            <td>
                              {onReplayRow && (
                                <button
                                  type="button"
                                  className="ghost row-action"
                                  onClick={() =>
                                    onReplayRow({
                                      start_date: row.start_date || startDate || dates.data?.start_date || "2024-01-01",
                                      end_date: row.end_date || endDate || dates.data?.end_date || "2026-11-28",
                                      entry_time: row.entry_ist,
                                      exit_time: row.exit_ist ?? "",
                                      lot_size: replayLots,
                                      initial_capital_usd: capitalUsd || "100",
                                      stop_loss: replayThreshold(row, "stop", replayLots),
                                      take_profit: replayThreshold(row, "take", replayLots),
                                      fee_bps: feeBps,
                                      slippage_points: slippagePts,
                                      weekdays: weekdayIndices,
                                    })
                                  }
                                >
                                  Replay →
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {pageCount > 1 && (
                  <form
                    className="pagination"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const value = Number(new FormData(event.currentTarget).get("page"));
                      if (value >= 1 && value <= pageCount) setPage(Math.trunc(value));
                    }}
                  >
                    <span>Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, result.combinations)} of {result.combinations.toLocaleString()}</span>
                    <button type="button" className="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
                    <span>
                      Page <input key={page} name="page" type="number" min="1" max={pageCount} defaultValue={page} required /> of {pageCount.toLocaleString()}
                    </span>
                    <button type="submit" className="secondary">Go</button>
                    <button type="button" className="secondary" disabled={page >= pageCount} onClick={() => setPage(page + 1)}>Next</button>
                  </form>
                )}
              </>
            )}
          </section>
        )}

        {savedList.data && savedList.data.length > 0 && (
          <section className="panel">
            <SectionHeading
              title={`Saved Automation Sweeps (${savedList.data.length})`}
              description="Stored in Supabase with unique sweep IDs. Click any saved ID to load results instantly without re-running."
            />
            <div className="scroll compact">
              <table>
                <thead>
                  <tr>
                    <SortTh label="Backtest ID" sortKey="id" sort={savedSweepsTable.sort} onSort={savedSweepsTable.toggleSort} />
                    <SortTh label="Summary" sortKey="title" sort={savedSweepsTable.sort} onSort={savedSweepsTable.toggleSort} />
                    <SortTh label="Configs" sortKey="configs" sort={savedSweepsTable.sort} onSort={savedSweepsTable.toggleSort} num />
                    <SortTh label="Best Net P&L" sortKey="pnl" sort={savedSweepsTable.sort} onSort={savedSweepsTable.toggleSort} num />
                    <SortTh label="Return %" sortKey="return_pct" sort={savedSweepsTable.sort} onSort={savedSweepsTable.toggleSort} num />
                    <SortTh label="Max DD %" sortKey="drawdown_pct" sort={savedSweepsTable.sort} onSort={savedSweepsTable.toggleSort} num />
                    <SortTh label="Saved (IST)" sortKey="created_at" sort={savedSweepsTable.sort} onSort={savedSweepsTable.toggleSort} />
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {savedSweepsTable.pagedRows.map((item) => (
                    <tr
                      key={item.backtest_id}
                      className={batchKey === item.backtest_id ? "clickable-row is-selected-row" : "clickable-row"}
                      onClick={() => void loadSavedFromDb(item.backtest_id)}
                    >
                      <td title={backtestConfigTooltip(item)}>
                        <strong className="mono">{compactBacktestId(item.backtest_id)}</strong>
                      </td>
                      <td>{item.title || "—"}</td>
                      <td className="num">{item.trades_count.toLocaleString()}</td>
                      <td className={`num ${tone(item.net_pnl_usd)}`}>{item.net_pnl_usd != null ? usd.format(item.net_pnl_usd) : "—"}</td>
                      <td className={`num ${tone(item.return_pct)}`}>{item.return_pct.toFixed(2)}%</td>
                      <td className="num">{item.drawdown_pct.toFixed(2)}%</td>
                      <td>{displayDateTime(item.created_at)}</td>
                      <td className="num">
                        <div className="actions" style={{ justifyContent: "flex-end" }}>
                          <button
                            type="button"
                            className="secondary row-action"
                            onClick={(e) => {
                              e.stopPropagation();
                              void loadSavedFromDb(item.backtest_id);
                            }}
                          >
                            Load Run
                          </button>
                          <button
                            type="button"
                            className="secondary row-action loss"
                            onClick={async (e) => {
                              e.stopPropagation();
                              if (!window.confirm(`Delete saved sweep ${compactBacktestId(item.backtest_id)}?`)) return;
                              await deleteSavedBacktest(item.backtest_id);
                              if (batchKey === item.backtest_id) {
                                setActiveBacktestId("");
                              }
                              void savedList.refetch();
                            }}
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
            <TablePagination
              page={savedSweepsTable.page}
              totalPages={savedSweepsTable.totalPages}
              totalRows={savedSweepsTable.totalRows}
              pageSize={savedSweepsTable.pageSize}
              onPageChange={savedSweepsTable.setPage}
              onPageSizeChange={savedSweepsTable.setPageSize}
            />
          </section>
        )}
      </div>
    </div>
  );
}
