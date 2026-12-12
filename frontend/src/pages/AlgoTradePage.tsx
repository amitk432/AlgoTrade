import { PipelineScene } from "../components/visuals/PipelineScene";
import { DataScene } from "../components/visuals/DataScene";
import { WorkspaceViews } from "../components/ui/WorkspaceViews";
import { Link, useSearchParams } from "react-router-dom";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  createAlgo,
  deleteAlgo,
  evaluateAlgoNow,
  getAlgoCycleTimeline,
  getOptionsPreview,
  listAlgos,
  setAlgoMode,
  toggleAlgo,
  updateAlgo,
  type AlgoPayload,
  type AlgoStrategy,
  type AlgoTradeCycle,
} from "../api/algoApi";
import { useBalanceVisibility } from "../components/ui/BalanceVisibility";
import { AiAdvisorControl } from "../components/modals/AiAdvisorModal";
import { CustomSelect } from "../components/ui/CustomSelect";
import { useConfirmDialog } from "../components/ui/ConfirmDialog";
import { getProfile } from "../api/profileApi";
import type { UserProfile } from "../api/authApi";
import { Icon } from "../components/ui/Icon";
import { SortTh, TablePagination, useTableData } from "../components/ui/TableControls";
import { CollapsiblePanel, DataError, DataState, Notice, SectionHeading, requestError, useDialogA11y } from "../components/ui/Workspace";
import {
  CHART_GRID_PROPS,
  CHART_TICK,
  CHART_TOOLTIP_STYLE,
} from "../utils/chartTheme";
import { formatMoney } from "../utils/finance";

const WEEKDAYS = [
  { idx: 0, label: "Mon" },
  { idx: 1, label: "Tue" },
  { idx: 2, label: "Wed" },
  { idx: 3, label: "Thu" },
  { idx: 4, label: "Fri" },
  { idx: 5, label: "Sat" },
  { idx: 6, label: "Sun" },
];

const defaultFormFor = (symbol: "BTC" | "XAUT" = "BTC", user?: UserProfile | null): AlgoPayload => ({
  name: symbol === "XAUT" ? "Sideways Gold (XAUT) ATM Straddle" : "Sideways BTC ATM Straddle",
  strategy_type: symbol === "XAUT" ? "xaut_atm_straddle" : "btc_atm_straddle",
  execution_mode: "paper",
  symbol,
  expiry_mode: user?.default_expiry_mode ?? "daily",
  entry_time_ist: symbol === "XAUT" ? "22:00" : (user?.default_entry_time_ist ?? "21:30"),
  exit_time_ist: symbol === "XAUT" ? "21:15" : (user?.default_exit_time_ist ?? "17:20"),
  exit_next_day: true,
  active_days: [0, 1, 2, 3, 4, 5, 6],
  lots_per_leg: symbol === "XAUT" ? 1000 : (user?.default_lot_size ?? 100),
  leverage: symbol === "XAUT" ? 100 : (user?.default_leverage ?? 50),
  margin_mode: user?.default_margin_mode ?? "portfolio",
  sideways_filter_enabled: true,
  max_spot_move_pct: 1.2,
  min_combined_premium_usd: 0,
  combined_stop_loss_usd: Number(user?.default_stop_loss?.value) || 50,
  combined_sl_unit: (user?.default_stop_loss?.unit as "usd" | "percent" | "points") || "percent",
  combined_take_profit_usd: Number(user?.default_take_profit?.value) || 50,
  combined_tp_unit: (user?.default_take_profit?.unit as "usd" | "percent" | "points") || "percent",
  trailing_sl_enabled: true,
  trailing_sl_activate_usd: 20,
  trailing_activate_unit: "usd",
  trailing_sl_offset_usd: 10,
  trailing_offset_unit: "usd",
  disable_tp_on_trailing: false,
  breakeven_enabled: false,
  move_sl_to_breakeven_usd: 10,
  breakeven_unit: "usd",
  breakeven_buffer_usd: 1,
});
const DEFAULT_FORM: AlgoPayload = defaultFormFor("BTC");

function fmtUsd(val: number | null | undefined, signed = false, masked = false) {
  if (masked) return "••••••";
  return formatMoney(val, "USD", undefined, signed);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function fmtIstDateTime(iso?: string | null, withYear = true): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const ist = new Date(d.getTime() + 330 * 60_000);
  const dd = String(ist.getUTCDate()).padStart(2, "0");
  const mmm = MONTHS[ist.getUTCMonth()];
  const yyyy = ist.getUTCFullYear();
  const hh24 = ist.getUTCHours();
  const ampm = hh24 >= 12 ? "PM" : "AM";
  const hh12 = String(hh24 % 12 || 12).padStart(2, "0");
  const mm = String(ist.getUTCMinutes()).padStart(2, "0");
  const ss = String(ist.getUTCSeconds()).padStart(2, "0");
  return withYear ? `${dd}-${mmm}-${yyyy}, ${hh12}:${mm}:${ss} ${ampm}` : `${dd}-${mmm}, ${hh12}:${mm} ${ampm}`;
}

function fmtShortTime(iso: string) {
  return fmtIstDateTime(iso, false);
}

function zeroSplitOffset(values: number[]): number {
  if (!values.length) return 0.5;
  const max = Math.max(...values);
  const min = Math.min(...values);
  if (max <= 0) return 0;
  if (min >= 0) return 1;
  return max / (max - min);
}

function formatTimeUntilNextEntry(entryTimeIst: string, activeDays: number[], nowMs: number): string {
  const [hhStr, mmStr] = (entryTimeIst || "21:30").split(":");
  const entryH = Number(hhStr) || 0;
  const entryM = Number(mmStr) || 0;
  const istOffsetMs = 330 * 60_000;
  const nowIst = new Date(nowMs + istOffsetMs);
  const daysSet = new Set(activeDays?.length ? activeDays : [0, 1, 2, 3, 4, 5, 6]);

  for (let d = 0; d <= 7; d++) {
    const candidate = new Date(Date.UTC(nowIst.getUTCFullYear(), nowIst.getUTCMonth(), nowIst.getUTCDate() + d, entryH, entryM, 0));
    const pyWeekday = (candidate.getUTCDay() + 6) % 7;
    if (!daysSet.has(pyWeekday)) continue;
    const diffMs = candidate.getTime() - nowIst.getTime();
    if (diffMs <= 0) continue;
    const totalMins = Math.ceil(diffMs / 60_000);
    if (totalMins <= 1) return "Executes in <1m";
    if (totalMins < 60) return `Executes in ${totalMins}m`;
    const hrs = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    if (hrs < 24) return mins > 0 ? `Executes in ${hrs}h ${mins}m` : `Executes in ${hrs}h`;
    const days = Math.floor(hrs / 24);
    const remHrs = hrs % 24;
    return remHrs > 0 ? `Executes in ${days}d ${remHrs}h` : `Executes in ${days}d`;
  }
  return "waiting_window";
}

/** Number fields stay empty while being edited (NaN); `required` stops the form saving them empty. */
const readNumber = (e: { target: { value: string } }) => (e.target.value === "" ? Number.NaN : Number(e.target.value));
const shownNumber = (v: number) => (Number.isNaN(v) ? "" : v);

type PerfPeriod = "all" | "week" | "month" | "year";
const PERF_PERIODS: Array<{ value: PerfPeriod; label: string }> = [
  { value: "all", label: "All time" },
  { value: "year", label: "This year" },
  { value: "month", label: "This month" },
  { value: "week", label: "This week" },
];
const IST_OFFSET_MS = 330 * 60_000;

/** Start of the current IST week (Monday 00:00), month or year as a UTC timestamp; null = all time. */
function periodStartMs(period: PerfPeriod, nowMs = Date.now()): number | null {
  if (period === "all") return null;
  const ist = new Date(nowMs + IST_OFFSET_MS); // read with getUTC* to get IST wall-clock fields
  const y = ist.getUTCFullYear();
  const m = ist.getUTCMonth();
  const d = ist.getUTCDate();
  const startIst =
    period === "year" ? Date.UTC(y, 0, 1)
    : period === "month" ? Date.UTC(y, m, 1)
    : Date.UTC(y, m, d - ((ist.getUTCDay() + 6) % 7)); // Monday
  return startIst - IST_OFFSET_MS;
}

/** Keep points inside the period and restart the cumulative P&L at its start. */
function withinPeriod<T extends { time: string; pnl_usd: number; cumulative_pnl_usd: number }>(pts: T[], start: number | null): T[] {
  if (start == null) return pts;
  let running = 0;
  return pts
    .filter((pt) => (Date.parse(pt.time) || 0) >= start)
    .map((pt) => {
      running = Number((running + (pt.pnl_usd || 0)).toFixed(2));
      return { ...pt, cumulative_pnl_usd: running };
    });
}

export default function AlgoTradePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [workspace, setWorkspace] = useState<"strategies" | "performance" | "activity">("strategies");
  const rawAsset = searchParams.get("asset");
  const assetTab: "all" | "btc" | "gold" = rawAsset === "btc" || rawAsset === "gold" ? rawAsset : "all";
  const qc = useQueryClient();
  const [hideBalances] = useBalanceVisibility();
  const fmtSignedUsd = (val: number | null | undefined, signed = false) => fmtUsd(val, signed, hideBalances);
  const profileQuery = useQuery({ queryKey: ["user-profile"], queryFn: getProfile, staleTime: 60_000, retry: false });
  const [form, setForm] = useState<AlgoPayload>(DEFAULT_FORM);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [chainOpen, setChainOpen] = useState(false);
  const [chartAlgoFilter, setChartAlgoFilter] = useState<string>("");
  const [perfPeriod, setPerfPeriod] = useState<PerfPeriod>("all");
  // Algo ids belong to one asset: clear the choice whenever BTC / Gold / All changes (tabs or nav links).
  useEffect(() => setChartAlgoFilter(""), [assetTab]);
  const perfStart = periodStartMs(perfPeriod);
  const [selectedAlgo, setSelectedAlgo] = useState<AlgoStrategy | null>(null);
  const algosQuery = useQuery({
    queryKey: ["algo-strategies"],
    queryFn: listAlgos,
    refetchInterval: (q) => {
      const hasOpen = q.state.data?.cycles?.some((c) => c.status === "open" || c.status === "paper");
      return hasOpen ? 5_000 : 15_000;
    },
    refetchIntervalInBackground: false,
  });
  const [selectedCycle, setSelectedCycle] = useState<AlgoTradeCycle | null>(null);
  const viewCycle = selectedCycle
    ? algosQuery.data?.cycles.find((cycle) => cycle.id === selectedCycle.id) ?? selectedCycle
    : null;
  const cycleIsActive = viewCycle?.status === "open" || viewCycle?.status === "paper";
  const cycleTimelineQuery = useQuery({
    queryKey: ["algo-cycle-timeline", viewCycle?.id, cycleIsActive],
    queryFn: () => getAlgoCycleTimeline(viewCycle!.id),
    enabled: Boolean(viewCycle?.id),
    placeholderData: (previous, previousQuery) => previousQuery?.queryKey[1] === viewCycle?.id ? previous : undefined,
    refetchInterval: cycleIsActive ? 5_000 : false,
    retry: 1,
  });
  const [notice, setNotice] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [builderError, setBuilderError] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const confirm = useConfirmDialog();

  const builderDialogRef = useRef<HTMLElement>(null);
  const detailDialogRef = useRef<HTMLElement>(null);
  const cycleDialogRef = useRef<HTMLElement>(null);
  const closeBuilder = useCallback(() => setBuilderOpen(false), []);
  const closeSelectedAlgo = useCallback(() => setSelectedAlgo(null), []);
  const closeViewCycle = useCallback(() => setSelectedCycle(null), []);

  useDialogA11y(builderOpen && !selectedAlgo && !viewCycle, closeBuilder, builderDialogRef);
  useDialogA11y(Boolean(selectedAlgo) && !viewCycle, closeSelectedAlgo, detailDialogRef);
  useDialogA11y(Boolean(viewCycle), closeViewCycle, cycleDialogRef);

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  function openCreateModal() {
    setEditingId(null);
    setBuilderError(null);
    setForm(defaultFormFor(assetTab === "gold" ? "XAUT" : "BTC", profileQuery.data));
    setBuilderOpen(true);
  }

  const activeFeedSymbol: "BTC" | "XAUT" = assetTab === "gold" ? "XAUT" : "BTC";
  const previewQuery = useQuery({
    queryKey: ["algo-options-preview", activeFeedSymbol, "daily"],
    queryFn: () => getOptionsPreview(activeFeedSymbol, "daily"),
    enabled: assetTab === "btc" || assetTab === "gold",
    refetchInterval: chainOpen ? 5_000 : false,
    refetchIntervalInBackground: false,
    retry: 1,
  });

  const modalPreviewQuery = useQuery({
    queryKey: ["algo-options-preview", form.symbol, form.expiry_mode],
    queryFn: () => getOptionsPreview(form.symbol, form.expiry_mode),
    enabled: builderOpen,
    staleTime: 5_000,
    retry: 1,
  });

  function invalidate() {
    void qc.invalidateQueries({ queryKey: ["algo-strategies"] });
    void qc.invalidateQueries({ queryKey: ["dashboard-summary"] });
  }

  const saveMut = useMutation({
    mutationFn: () => (editingId != null ? updateAlgo(editingId, form) : createAlgo(form)),
    onSuccess: (saved) => {
      setNotice({ kind: "success", text: `Algo "${saved.name}" saved.` });
      setEditingId(null);
      setForm(defaultFormFor(assetTab === "gold" ? "XAUT" : "BTC", profileQuery.data));
      setBuilderOpen(false);
      invalidate();
    },
    onError: (err) => setNotice({ kind: "error", text: requestError(err, "Could not save algo.") }),
  });

  const toggleMut = useMutation({
    mutationFn: (id: number) => toggleAlgo(id),
    onSuccess: (updated) => {
      setNotice({
        kind: "success",
        text: updated.is_active ? `Activated "${updated.name}".` : `Deactivated "${updated.name}".`,
      });
      invalidate();
    },
    onError: (err) => setNotice({ kind: "error", text: requestError(err, "Could not toggle algo.") }),
  });

  const modeMut = useMutation({
    mutationFn: ({ id, execution_mode }: { id: number; execution_mode: "paper" | "live" }) =>
      setAlgoMode(id, execution_mode),
    onSuccess: (updated) => {
      setNotice({
        kind: "success",
        text: `"${updated.name}" execution mode set to ${updated.execution_mode === "live" ? "Live" : "Paper"}.`,
      });
      invalidate();
    },
    onError: (err) => setNotice({ kind: "error", text: requestError(err, "Could not change execution mode.") }),
  });

  const evalMut = useMutation({
    mutationFn: (id: number) => evaluateAlgoNow(id),
    onSuccess: (res) => {
      setNotice({ kind: "success", text: `${res.algo.name}: ${res.evaluation.message}` });
      invalidate();
    },
    onError: (err) => setNotice({ kind: "error", text: requestError(err, "Evaluation failed.") }),
  });

  const delMut = useMutation({
    mutationFn: (id: number) => deleteAlgo(id),
    onSuccess: () => {
      setNotice({ kind: "success", text: "Algo deleted." });
      setSelectedAlgo(null);
      invalidate();
    },
    onError: (err) => setNotice({ kind: "error", text: requestError(err, "Could not delete algo.") }),
  });

  function payloadFromStrategy(a: AlgoStrategy, nameOverride?: string): AlgoPayload {
    return {
      name: nameOverride ?? a.name,
      strategy_type: a.strategy_type,
      execution_mode: a.execution_mode,
      symbol: a.symbol,
      expiry_mode: a.expiry_mode,
      entry_time_ist: a.entry_time_ist,
      exit_time_ist: a.exit_time_ist,
      exit_next_day: a.exit_next_day,
      active_days: a.active_days,
      lots_per_leg: a.lots_per_leg,
      leverage: a.leverage ?? 100,
      margin_mode: a.margin_mode ?? "portfolio",
      sideways_filter_enabled: a.sideways_filter_enabled,
      max_spot_move_pct: a.max_spot_move_pct,
      min_combined_premium_usd: a.min_combined_premium_usd,
      combined_stop_loss_usd: a.combined_stop_loss_usd,
      combined_sl_unit: a.combined_sl_unit ?? "usd",
      combined_take_profit_usd: a.combined_take_profit_usd,
      combined_tp_unit: a.combined_tp_unit ?? "usd",
      trailing_sl_enabled: a.trailing_sl_enabled,
      trailing_sl_activate_usd: a.trailing_sl_activate_usd,
      trailing_activate_unit: a.trailing_activate_unit ?? "usd",
      trailing_sl_offset_usd: a.trailing_sl_offset_usd,
      trailing_offset_unit: a.trailing_offset_unit ?? "usd",
      disable_tp_on_trailing: Boolean(a.disable_tp_on_trailing),
      breakeven_enabled: Boolean(a.breakeven_enabled),
      move_sl_to_breakeven_usd: a.move_sl_to_breakeven_usd ?? 10,
      breakeven_unit: a.breakeven_unit ?? "usd",
      breakeven_buffer_usd: a.breakeven_buffer_usd ?? 1,
    };
  }

  function startEdit(a: AlgoStrategy) {
    setEditingId(a.id);
    setBuilderOpen(true);
    setSelectedAlgo(null);
    setForm(payloadFromStrategy(a));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function startDuplicate(a: AlgoStrategy) {
    setEditingId(null);
    setBuilderOpen(true);
    setSelectedAlgo(null);
    setForm(payloadFromStrategy(a, `${a.name} (Copy)`));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function toggleDay(dayIdx: number) {
    setForm((prev) => {
      const exists = prev.active_days.includes(dayIdx);
      const next = exists ? prev.active_days.filter((d) => d !== dayIdx) : [...prev.active_days, dayIdx].sort();
      return { ...prev, active_days: next.length ? next : prev.active_days };
    });
  }

  const matchAsset = useCallback(
    (sym?: string | null) => {
      const upper = (sym || "BTC").toUpperCase();
      if (assetTab === "btc") return upper === "BTC";
      if (assetTab === "gold") return upper === "XAUT";
      return true;
    },
    [assetTab],
  );

  const allAlgos = algosQuery.data?.algos ?? [];
  const algos = useMemo(() => allAlgos.filter((a) => matchAsset(a.symbol)), [allAlgos, matchAsset]);
  const cycles = useMemo(
    () => (algosQuery.data?.cycles ?? []).filter((c) => matchAsset(c.symbol ?? (c.call_symbol?.includes("-XAUT-") ? "XAUT" : "BTC"))),
    [algosQuery.data?.cycles, matchAsset],
  );
  const mainChartRaw = useMemo(() => {
    const filtered = (algosQuery.data?.main_chart ?? [])
      .filter((pt) => matchAsset(pt.symbol))
      .slice()
      .sort((a, b) => (Date.parse(a.time) || 0) - (Date.parse(b.time) || 0) || a.cycle_id - b.cycle_id);
    if (assetTab === "all") return filtered;
    let running = 0;
    return filtered.map((pt) => {
      running = Number((running + (pt.pnl_usd || 0)).toFixed(2));
      return { ...pt, cumulative_pnl_usd: running };
    });
  }, [algosQuery.data?.main_chart, assetTab, matchAsset]);
  const logs = useMemo(
    () => (algosQuery.data?.logs ?? []).filter((l) => matchAsset(l.symbol)),
    [algosQuery.data?.logs, matchAsset],
  );
  // Every cycle (main_chart is uncapped, unlike the 50-row cycle table), filtered by asset, algo and period.
  const perf = useMemo(() => {
    const algoId = chartAlgoFilter ? Number(chartAlgoFilter) : null;
    const pts = mainChartRaw.filter(
      (pt) => (algoId == null || pt.algo_id === algoId) && (perfStart == null || (Date.parse(pt.time) || 0) >= perfStart),
    );
    const closed = pts.filter((pt) => pt.status === "closed");
    const winPts = closed.filter((pt) => pt.pnl_usd > 0);
    const lossPts = closed.filter((pt) => pt.pnl_usd < 0);
    const wins = winPts.length;
    const losses = lossPts.length;
    const grossWin = winPts.reduce((sum, pt) => sum + pt.pnl_usd, 0);
    const grossLoss = Math.abs(lossPts.reduce((sum, pt) => sum + pt.pnl_usd, 0));
    return {
      gross_win_usd: Number(grossWin.toFixed(2)),
      gross_loss_usd: Number(grossLoss.toFixed(2)),
      avg_win_usd: wins ? Number((grossWin / wins).toFixed(2)) : null,
      avg_loss_usd: losses ? Number((-grossLoss / losses).toFixed(2)) : null,
      // Total won / total lost on closed cycles; null when there are no losses to divide by.
      profit_factor: grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : null,
      total_cycles: pts.length,
      closed_cycles: closed.length,
      wins,
      losses,
      win_rate_pct: wins + losses ? Number(((wins / (wins + losses)) * 100).toFixed(1)) : null,
      total_net_pnl_usd: Number(
        pts
          .filter((pt) => pt.status === "closed" || pt.status === "open" || pt.status === "paper")
          .reduce((sum, pt) => sum + (pt.pnl_usd || 0), 0)
          .toFixed(2),
      ),
    };
  }, [chartAlgoFilter, mainChartRaw, perfStart]);

  const [algoSearch, setAlgoSearch] = useState("");
  const matchingAlgos = algos.filter(algo => [algo.name, algo.symbol, algo.execution_mode, algo.last_status].join(" ").toLowerCase().includes(algoSearch.trim().toLowerCase()));
  const algosTable = useTableData(matchingAlgos, {
    defaultSort: { key: "net_pnl", dir: "desc" },
    accessors: {
      name: (a) => a.name,
      execution_mode: (a) => a.execution_mode,
      status: (a) => (a.is_active ? 1 : 0),
      window: (a) => a.entry_time_ist,
      size: (a) => a.lots_per_leg,
      net_pnl: (a) => a.stats?.net_pnl_usd ?? 0,
      activity: (a) => a.last_status || "saved",
    },
  });

  const cyclesTable = useTableData(cycles, {
    defaultSort: { key: "entry", dir: "desc" },
    accessors: {
      entry: (c) => c.entry_time_utc,
      algo: (c) => c.algo_name,
      mode: (c) => c.mode,
      lots: (c) => c.lots_per_leg,
      status: (c) => c.status,
      legs: (c) => c.call_symbol,
      capital: (c) => c.ending_capital_usd ?? c.starting_capital_usd ?? 0,
      fees: (c) => c.fees_usd ?? 0,
      net_pnl: (c) => c.net_pnl_usd,
    },
  });

  const logsTable = useTableData(logs, {
    defaultSort: { key: "time", dir: "desc" },
    accessors: {
      time: (l) => l.created_at,
      event: (l) => l.event_type,
      mode: (l) => l.mode,
      spot: (l) => l.btc_spot_usd ?? null,
      pnl: (l) => l.combined_pnl_usd ?? null,
    },
  });

  // Keep selectedAlgo synced with latest query data
  const activeModalAlgo = useMemo(
    () => (selectedAlgo ? algos.find((a) => a.id === selectedAlgo.id) ?? selectedAlgo : null),
    [algos, selectedAlgo],
  );

  const mainChartFiltered = useMemo(() => {
    if (!chartAlgoFilter) return withinPeriod(mainChartRaw, perfStart);
    const id = Number(chartAlgoFilter);
    const chosen = algos.find((a) => a.id === id);
    if (chosen?.stats?.equity_curve?.length) {
      return withinPeriod(
        chosen.stats.equity_curve.map((pt) => ({ ...pt, algo_id: chosen.id, algo_name: chosen.name })),
        perfStart,
      );
    }
    return withinPeriod(mainChartRaw.filter((pt) => pt.algo_id === id), perfStart);
  }, [algos, chartAlgoFilter, mainChartRaw, perfStart]);

  const mainChartTitleName = useMemo(() => {
    if (chartAlgoFilter) {
      return algos.find((a) => a.id === Number(chartAlgoFilter))?.name || "Selected Algo";
    }
    if (algos.length === 1) return algos[0].name;
    return algos.length > 1 ? `All Saved Algos (${algos.length})` : "Algo Strategies";
  }, [algos, chartAlgoFilter]);

  const mainChartOffset = zeroSplitOffset(mainChartFiltered.map((p) => p.cumulative_pnl_usd));
  const modalAlgoCurve = activeModalAlgo?.stats?.equity_curve ?? [];
  const modalAlgoOffset = zeroSplitOffset(modalAlgoCurve.map((p) => p.cumulative_pnl_usd));

  const getAiContext = useCallback(
    () => ({
      draft_form: form,
      performance: perf,
      saved_algos: algos.slice(0, 6).map((a) => ({
        name: a.name,
        mode: a.execution_mode,
        active: a.is_active,
        entry_ist: a.entry_time_ist,
        exit_ist: a.exit_time_ist,
        lots: a.lots_per_leg,
        leverage: a.leverage,
        margin_mode: a.margin_mode,
        sideways_pct: a.max_spot_move_pct,
        sl_usd: a.combined_stop_loss_usd,
        tp_usd: a.combined_take_profit_usd,
        trail_act: a.trailing_sl_activate_usd,
        trail_off: a.trailing_sl_offset_usd,
        breakeven_usd: a.move_sl_to_breakeven_usd,
        stats: a.stats ? { cycles: a.stats.total_cycles, win_rate: a.stats.win_rate_pct, net_pnl: a.stats.net_pnl_usd } : undefined,
      })),
      recent_cycles: cycles.slice(0, 6).map((c) => ({
        algo: c.algo_name,
        status: c.status,
        net_pnl_usd: c.net_pnl_usd,
        return_pct: c.capital_return_pct,
        reason: c.close_reason,
      })),
    }),
    [algos, cycles, form, perf],
  );

  const builderForm = (
          <form
            className="form"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              if (!form.name.trim()) {
                setBuilderError("Strategy name is required.");
                return;
              }
              if (!form.active_days?.length) {
                setBuilderError("Select at least one weekday.");
                return;
              }
              if (form.lots_per_leg < 1) {
                setBuilderError("Lots per leg must be at least 1.");
                return;
              }
              if (form.combined_stop_loss_usd <= 0 || form.combined_take_profit_usd <= 0) {
                setBuilderError("Combined Stop Loss and Take Profit must be greater than 0.");
                return;
              }
              if (form.combined_tp_unit === "percent" && form.combined_take_profit_usd > 100) {
                setBuilderError("Take Profit cannot exceed 100% of entry premium.");
                return;
              }
              if (form.breakeven_enabled) {
                if (form.move_sl_to_breakeven_usd < 0 || form.breakeven_buffer_usd < 0) {
                  setBuilderError("Breakeven activation and profit buffer must be 0 or greater.");
                  return;
                }
                if ((form.breakeven_unit ?? "usd") === "percent" && form.move_sl_to_breakeven_usd > 100) {
                  setBuilderError("Breakeven activation percentage cannot exceed 100% of TP.");
                  return;
                }
              }
              if (form.trailing_sl_enabled) {
                if (form.trailing_sl_activate_usd < 0) {
                  setBuilderError("Trailing activation must be 0 or greater.");
                  return;
                }
                if ((form.trailing_activate_unit ?? "usd") === "percent" && form.trailing_sl_activate_usd > 100) {
                  setBuilderError("Trailing activation percentage cannot exceed 100% of TP.");
                  return;
                }
                if (form.trailing_sl_offset_usd <= 0) {
                  setBuilderError("Trailing offset must be greater than 0.");
                  return;
                }
                if ((form.trailing_offset_unit ?? "usd") === "percent" && form.trailing_sl_offset_usd > 100) {
                  setBuilderError("Trailing offset percentage from peak cannot exceed 100%.");
                  return;
                }
              }
              setBuilderError(null);
              const existing = editingId != null ? algos.find((x) => x.id === editingId) : undefined;
              const isLive = form.execution_mode === "live";
              const slLabel = form.combined_sl_unit === "percent" ? `${form.combined_stop_loss_usd}%` : form.combined_sl_unit === "points" ? `${form.combined_stop_loss_usd} pts` : `$${form.combined_stop_loss_usd}`;
              const tpLabel = form.combined_tp_unit === "percent" ? `${form.combined_take_profit_usd}%` : form.combined_tp_unit === "points" ? `${form.combined_take_profit_usd} pts` : `$${form.combined_take_profit_usd}`;
              if (isLive || existing?.is_active) {
                confirm.ask({
                  tone: isLive ? "danger" : "warning",
                  icon: isLive ? "zap" : "edit",
                  badge: isLive ? "LIVE STRATEGY" : "ACTIVE STRATEGY",
                  title: isLive ? `Save Live Settings for "${form.name}"?` : `Update Active Strategy "${form.name}"?`,
                  description: isLive
                    ? "Active live strategies can submit real-money orders on Delta Exchange under your account permission."
                    : "Save changes while this paper strategy is actively scheduled?",
                  details: [
                    { label: "Asset / Type", value: `${form.symbol} ATM Straddle` },
                    { label: "Mode", value: form.execution_mode.toUpperCase(), tone: isLive ? "loss" : "warn" },
                    { label: "Window (IST)", value: `${form.entry_time_ist} -> ${form.exit_time_ist}${form.exit_next_day ? " (+1d)" : ""}` },
                    { label: "Size / Risk", value: `${form.lots_per_leg} lots · -${slLabel} / +${tpLabel}` },
                  ],
                  note: isLive
                    ? "Orders will only fire automatically if topbar header trading mode is LIVE TRADING ON."
                    : "Updated schedule and SL/TP rules will apply immediately.",
                  confirmLabel: editingId != null ? "Save Changes" : "Create Strategy",
                  onConfirm: () => saveMut.mutate(),
                });
                return;
              }
              saveMut.mutate();
            }}
          >
            <div className="algo-form-section">
              <h3>1. Asset, Identity &amp; Schedule (IST)</h3>
              <div className="algo-form-grid">
                <label>
                  Underlying Asset
                  <CustomSelect
                    ariaLabel="Underlying option asset"
                    value={form.symbol}
                    disabled={editingId != null}
                    onChange={(v) => {
                      const nextSym = v as "BTC" | "XAUT";
                      if (editingId == null) {
                        setForm((prev) => ({
                          ...defaultFormFor(nextSym, profileQuery.data),
                          execution_mode: prev.execution_mode,
                          leverage: prev.leverage,
                          margin_mode: prev.margin_mode,
                        }));
                      } else {
                        setForm((prev) => ({
                          ...prev,
                          symbol: nextSym,
                          strategy_type: nextSym === "XAUT" ? "xaut_atm_straddle" : "btc_atm_straddle",
                        }));
                      }
                    }}
                    options={[
                      { value: "BTC", label: "BTC Options (17:30 IST exp)" },
                      { value: "XAUT", label: "Gold · XAUT Options (21:30 IST exp)" },
                    ]}
                  />
                </label>
                <label>
                  Algo Name
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder={form.symbol === "XAUT" ? "e.g. Sideways Gold (XAUT) Straddle" : "e.g. Night Sideways BTC Straddle"}
                  />
                </label>
                <label>
                  Execution Mode
                  <CustomSelect
                    ariaLabel="Execution mode"
                    value={form.execution_mode}
                    onChange={(v) => setForm({ ...form, execution_mode: v as "paper" | "live" })}
                    options={[
                      { value: "paper", label: "Paper" },
                      { value: "live", label: "Live (Delta Exchange)" },
                    ]}
                  />
                </label>
                <label>
                  Expiry Cycle
                  <CustomSelect
                    ariaLabel="Expiry cycle"
                    value={form.expiry_mode}
                    onChange={(v) => setForm({ ...form, expiry_mode: v as "daily" | "next_day" | "weekly" })}
                    options={[
                      { value: "daily", label: "Daily (0DTE)" },
                      { value: "next_day", label: "Next Day" },
                      { value: "weekly", label: "Weekly" },
                    ]}
                  />
                </label>
                <label>
                  Entry Time (IST)
                  <input
                    type="time"
                    required
                    value={form.entry_time_ist}
                    onChange={(e) => setForm({ ...form, entry_time_ist: e.target.value })}
                  />
                </label>
                <label>
                  Exit Time (IST)
                  <input
                    type="time"
                    required
                    value={form.exit_time_ist}
                    onChange={(e) => setForm({ ...form, exit_time_ist: e.target.value })}
                  />
                </label>
                <label className="algo-field-col">
                  <span>Exit Schedule</span>
                  <span className="algo-toggle-field">
                    <input
                      type="checkbox"
                      checked={form.exit_next_day}
                      onChange={(e) => setForm({ ...form, exit_next_day: e.target.checked })}
                    />
                    <span>Exit Next Day (+1d)</span>
                  </span>
                </label>
              </div>
              <div>
                <div className="hint" style={{ margin: "0 0 6px" }}>Active Trading Days</div>
                <div className="actions" style={{ flexWrap: "wrap", gap: "6px" }}>
                  {WEEKDAYS.map((d) => {
                    const active = form.active_days.includes(d.idx);
                    return (
                      <button
                        key={d.idx}
                        type="button"
                        className={active ? "tab-pill is-active" : "tab-pill"}
                        onClick={() => toggleDay(d.idx)}
                      >
                        {d.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="algo-form-section">
              <h3>2. Sizing, Leverage &amp; Entry Filters</h3>
              <div className="algo-form-grid">
                <label>
                  Lots per Leg (CE &amp; PE)
                  <input
                    type="number"
                    min="1"
                    required
                    value={shownNumber(form.lots_per_leg)}
                    onChange={(e) => setForm({ ...form, lots_per_leg: readNumber(e) })}
                  />
                </label>
                <label>
                  Leverage (1x–200x)
                  <input
                    type="number"
                    min="1"
                    max="200"
                    required
                    value={shownNumber(form.leverage)}
                    onChange={(e) => setForm({ ...form, leverage: readNumber(e) })}
                  />
                </label>
                <label>
                  Margin Mode
                  <CustomSelect
                    ariaLabel="Margin mode"
                    value={form.margin_mode}
                    onChange={(v) => setForm({ ...form, margin_mode: v as "portfolio" | "cross" | "isolated" })}
                    options={[
                      { value: "portfolio", label: "Portfolio (Risk Offset)" },
                      { value: "cross", label: "Cross" },
                      { value: "isolated", label: "Isolated" },
                    ]}
                  />
                </label>
              </div>
              <div className={form.sideways_filter_enabled ? "algo-subcard" : "algo-subcard is-disabled"}>
                <div className="algo-toggle-row">
                  <label className="algo-toggle-check">
                    <input
                      type="checkbox"
                      checked={form.sideways_filter_enabled}
                      onChange={(e) => setForm({ ...form, sideways_filter_enabled: e.target.checked })}
                    />
                    <span>Require Sideways {form.symbol} Filter</span>
                  </label>
                  <small className="muted">Skips entry if {form.symbol} moved sharply over the last 2 hours</small>
                </div>
                <div className="algo-form-grid-2">
                  <label>
                    Max {form.symbol} Move % (Sideways)
                    <input
                      type="number"
                      min="0.1"
                      step="0.1"
                      required
                      value={shownNumber(form.max_spot_move_pct)}
                      disabled={!form.sideways_filter_enabled}
                      onChange={(e) => setForm({ ...form, max_spot_move_pct: readNumber(e) })}
                    />
                  </label>
                  <label>
                    Min Combined Premium (USD)
                    <input
                      type="number"
                      min="0"
                      step="5"
                      required
                      value={shownNumber(form.min_combined_premium_usd)}
                      onChange={(e) => setForm({ ...form, min_combined_premium_usd: readNumber(e) })}
                    />
                  </label>
                </div>
              </div>
            </div>

            <div className="algo-form-section">
              <h3>3. Portfolio Risk, Breakeven &amp; Trailing Stop-Loss</h3>
              <div className="algo-form-grid-2">
                <label>
                  Combined Hard Stop Loss
                  <div className="input-unit-row">
                    <input
                      type="number"
                      min="1"
                      step="1"
                      required
                      value={shownNumber(form.combined_stop_loss_usd)}
                      onChange={(e) => setForm({ ...form, combined_stop_loss_usd: readNumber(e) })}
                    />
                    <CustomSelect
                      compact
                      ariaLabel="Combined Stop Loss unit"
                      value={form.combined_sl_unit}
                      onChange={(v) => setForm({ ...form, combined_sl_unit: v as "percent" | "points" | "usd" })}
                      options={[
                        { value: "percent", label: "% Entry" },
                        { value: "points", label: "Points" },
                        { value: "usd", label: "USD ($)" },
                      ]}
                    />
                  </div>
                  <small className="hint" style={{ margin: 0 }}>
                    {form.combined_sl_unit === "percent"
                      ? `${form.combined_stop_loss_usd}% of entry prem (e.g. 1,000 pts → $${((1000 * (form.combined_stop_loss_usd / 100)) * form.lots_per_leg * 0.001).toFixed(2)})`
                      : form.combined_sl_unit === "points"
                        ? `${form.combined_stop_loss_usd} pts = $${(form.combined_stop_loss_usd * form.lots_per_leg * 0.001).toFixed(2)} at ${form.lots_per_leg} lots`
                        : `Fixed -$${form.combined_stop_loss_usd} combined SL`}
                  </small>
                </label>
                <label>
                  Combined Take Profit
                  <div className="input-unit-row">
                    <input
                      type="number"
                      min="1"
                      max={form.combined_tp_unit === "percent" ? 100 : undefined}
                      step="1"
                      required
                      value={shownNumber(form.combined_take_profit_usd)}
                      onChange={(e) => setForm({ ...form, combined_take_profit_usd: readNumber(e) })}
                    />
                    <CustomSelect
                      compact
                      ariaLabel="Combined Take Profit unit"
                      value={form.combined_tp_unit}
                      onChange={(v) => setForm({ ...form, combined_tp_unit: v as "percent" | "points" | "usd" })}
                      options={[
                        { value: "percent", label: "% Entry" },
                        { value: "points", label: "Points" },
                        { value: "usd", label: "USD ($)" },
                      ]}
                    />
                  </div>
                  <small className="hint" style={{ margin: 0 }}>
                    {form.combined_tp_unit === "percent"
                      ? `${form.combined_take_profit_usd}% of entry prem (e.g. 1,000 pts → $${((1000 * (form.combined_take_profit_usd / 100)) * form.lots_per_leg * 0.001).toFixed(2)})`
                      : form.combined_tp_unit === "points"
                        ? `${form.combined_take_profit_usd} pts = $${(form.combined_take_profit_usd * form.lots_per_leg * 0.001).toFixed(2)} at ${form.lots_per_leg} lots`
                        : `Fixed +$${form.combined_take_profit_usd} combined TP`}
                  </small>
                </label>
              </div>

              <div className={form.breakeven_enabled ? "algo-subcard" : "algo-subcard is-disabled"}>
                <div className="algo-toggle-row">
                  <label className="algo-toggle-check">
                    <input
                      type="checkbox"
                      checked={form.breakeven_enabled}
                      onChange={(e) => setForm({ ...form, breakeven_enabled: e.target.checked })}
                    />
                    <span>Enable Portfolio Breakeven</span>
                  </label>
                  <small className="muted">Locks SL at Trade Fees + Buffer once profit hits activation target</small>
                </div>
                <div className="algo-form-grid-2">
                  <label>
                    Breakeven Activation ({(form.breakeven_unit ?? "usd") === "percent" ? "% of TP" : "USD"})
                    <div className="input-unit-row">
                      <input
                        type="number"
                        min="0"
                        max={(form.breakeven_unit ?? "usd") === "percent" ? 100 : undefined}
                        step="0.5"
                        disabled={!form.breakeven_enabled}
                        required
                        value={shownNumber(form.move_sl_to_breakeven_usd)}
                        onChange={(e) => setForm({ ...form, move_sl_to_breakeven_usd: readNumber(e) })}
                      />
                      <CustomSelect
                        compact
                        align="right"
                        ariaLabel="Algo breakeven unit"
                        disabled={!form.breakeven_enabled}
                        value={form.breakeven_unit ?? "usd"}
                        onChange={(v) => setForm({ ...form, breakeven_unit: v as "usd" | "percent" })}
                        options={[
                          { value: "usd", label: "USD ($)" },
                          { value: "percent", label: "% of TP" },
                        ]}
                      />
                    </div>
                  </label>
                  <label>
                    Breakeven Profit Buffer (+Fees) (USD)
                    <input
                      type="number"
                      min="0"
                      step="0.5"
                      disabled={!form.breakeven_enabled}
                      required
                      value={shownNumber(form.breakeven_buffer_usd)}
                      onChange={(e) => setForm({ ...form, breakeven_buffer_usd: readNumber(e) })}
                    />
                  </label>
                </div>
              </div>

              <div className={form.trailing_sl_enabled ? "algo-subcard" : "algo-subcard is-disabled"}>
                <div className="algo-toggle-row">
                  <label className="algo-toggle-check">
                    <input
                      type="checkbox"
                      checked={form.trailing_sl_enabled}
                      onChange={(e) => setForm({ ...form, trailing_sl_enabled: e.target.checked })}
                    />
                    <span>Enable Portfolio Trailing Stop-Loss</span>
                  </label>
                  <small className="muted">Trails peak P&amp;L by the configured offset after activation</small>
                </div>
                <div className="algo-form-grid-2">
                  <label>
                    Trailing Activation Profit ({(form.trailing_activate_unit ?? "usd") === "percent" ? "% of TP" : "USD"})
                    <div className="input-unit-row">
                      <input
                        type="number"
                        min="0"
                        max={(form.trailing_activate_unit ?? "usd") === "percent" ? 100 : undefined}
                        step="1"
                        disabled={!form.trailing_sl_enabled}
                        required
                        value={shownNumber(form.trailing_sl_activate_usd)}
                        onChange={(e) => setForm({ ...form, trailing_sl_activate_usd: readNumber(e) })}
                      />
                      <CustomSelect
                        compact
                        align="right"
                        ariaLabel="Algo trailing activation unit"
                        disabled={!form.trailing_sl_enabled}
                        value={form.trailing_activate_unit ?? "usd"}
                        onChange={(v) => setForm({ ...form, trailing_activate_unit: v as "usd" | "percent" })}
                        options={[
                          { value: "usd", label: "USD ($)" },
                          { value: "percent", label: "% of TP" },
                        ]}
                      />
                    </div>
                  </label>
                  <label>
                    Trailing Offset from Peak ({(form.trailing_offset_unit ?? "usd") === "percent" ? "% of Peak" : "USD"})
                    <div className="input-unit-row">
                      <input
                        type="number"
                        min="0.5"
                        max={(form.trailing_offset_unit ?? "usd") === "percent" ? 100 : undefined}
                        step="0.5"
                        disabled={!form.trailing_sl_enabled}
                        required
                        value={shownNumber(form.trailing_sl_offset_usd)}
                        onChange={(e) => setForm({ ...form, trailing_sl_offset_usd: readNumber(e) })}
                      />
                      <CustomSelect
                        compact
                        align="right"
                        ariaLabel="Algo trailing offset unit"
                        disabled={!form.trailing_sl_enabled}
                        value={form.trailing_offset_unit ?? "usd"}
                        onChange={(v) => setForm({ ...form, trailing_offset_unit: v as "usd" | "percent" })}
                        options={[
                          { value: "usd", label: "USD ($)" },
                          { value: "percent", label: "% of Peak" },
                        ]}
                      />
                    </div>
                  </label>
                </div>
                <div className="algo-toggle-row" style={{ marginTop: "var(--s3)" }}>
                  <label className="algo-toggle-check">
                    <input
                      type="checkbox"
                      disabled={!form.trailing_sl_enabled}
                      checked={Boolean(form.disable_tp_on_trailing)}
                      onChange={(e) => setForm({ ...form, disable_tp_on_trailing: e.target.checked })}
                    />
                    <span>Disable Take Profit when Trailing SL triggers</span>
                  </label>
                  <small className="muted">Once Trailing SL activates, bypasses fixed Take Profit so profits can run</small>
                </div>
              </div>
            </div>

            {modalPreviewQuery.data?.atm && (
              <Notice kind="info">
                <strong>Live Delta {modalPreviewQuery.data.symbol} ATM Straddle:</strong>{" "}
                Spot ${modalPreviewQuery.data.spot_usd?.toLocaleString() ?? "—"} · Strike ${modalPreviewQuery.data.atm.strike} ·{" "}
                {modalPreviewQuery.data.atm.call?.symbol} + {modalPreviewQuery.data.atm.put?.symbol} ·{" "}
                Combined Mark <strong>${modalPreviewQuery.data.atm.combined_mark_usd.toFixed(2)}</strong> ({form.lots_per_leg || 100} lots credit ${(modalPreviewQuery.data.atm.combined_mark_usd * (form.lots_per_leg || 100) * 0.001).toFixed(2)}) · Settles {modalPreviewQuery.data.settlement_ist}
              </Notice>
            )}

            <details><summary>Review strategy configuration</summary>
              <p>{form.symbol} · {form.execution_mode} · {form.lots_per_leg} lots per leg · {form.entry_time_ist} to {form.exit_time_ist} IST</p>
              <pre className="strategy-config">{JSON.stringify(form, null, 2)}</pre>
            </details>
            {builderError && <Notice kind="error">{builderError}</Notice>}
            <div className="actions end">
              {editingId != null && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    setEditingId(null);
                    setForm(defaultFormFor(assetTab === "gold" ? "XAUT" : "BTC", profileQuery.data));
                  }}
                >
                  Cancel Edit
                </button>
              )}
              <button type="submit" disabled={saveMut.isPending}>
                {saveMut.isPending ? "Saving…" : editingId != null ? "Update Algo" : "Save Algo Strategy"}
              </button>
            </div>
          </form>
  );
  function switchAssetTab(next: "all" | "btc" | "gold") {
    const nextParams = new URLSearchParams(searchParams);
    setWorkspace("strategies");
    if (next === "all") nextParams.delete("asset");
    else nextParams.set("asset", next);
    setSearchParams(nextParams, { replace: true });
  }

  return (
    <div className="stack">
      <div className="mode-bar">
        <div>
          <h1>Algo &amp; Paper Trading</h1>
          <p className="hint">
            Manage Live &amp; Paper options straddle algorithms across BTC and Gold (XAUT) via Delta Exchange API.
          </p>
        </div>
        <div className="portfolio-toolbar">
          <div className="seg-group" role="tablist" aria-label="Algo asset filter">
            <button
              type="button"
              role="tab"
              aria-selected={assetTab === "all"}
              className={assetTab === "all" ? "btn-sm active" : "btn-sm secondary"}
              onClick={() => switchAssetTab("all")}
            >
              All Assets
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={assetTab === "btc"}
              className={assetTab === "btc" ? "btn-sm active" : "btn-sm secondary"}
              onClick={() => switchAssetTab("btc")}
            >
              BTC Options
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={assetTab === "gold"}
              className={assetTab === "gold" ? "btn-sm active" : "btn-sm secondary"}
              onClick={() => switchAssetTab("gold")}
            >
              Gold Options
            </button>
          </div>
          <span className="pill pill-gain">{algos.filter((a) => a.is_active).length} Active</span>
          <Link
            className="button secondary btn-sm"
            to={assetTab === "gold" ? "/backtesting?asset=gold-options" : "/backtesting"}
          >
            {assetTab === "all" ? "Test Straddle" : `Test ${activeFeedSymbol} Straddle →`}
          </Link>
          {assetTab !== "all" && (
            <button
              type="button"
              className="secondary btn-sm"
              aria-expanded={chainOpen}
              onClick={() => setChainOpen((o) => !o)}
              disabled={!previewQuery.data?.chain.length}
            >
              {chainOpen ? "Hide Option Chain" : `Option Chain (${previewQuery.data?.chain.length ?? 0})`}
            </button>
          )}
          <button
            type="button"
            className="pill-btn"
            onClick={openCreateModal}
          >
            <Icon name="plus" width="14" height="14" />{" "}
            {assetTab === "gold" ? "New Gold Options Algo" : assetTab === "btc" ? "New BTC Options Algo" : "New Options Algo"}
          </button>
          <AiAdvisorControl module="algo_trade" getContext={getAiContext} />
        </div>
      </div>

      {notice && <Notice kind={notice.kind}>{notice.text}</Notice>}

      {assetTab !== "all" && chainOpen && (
        <section className="panel" aria-label={`Live ${activeFeedSymbol} option chain`}>
          <SectionHeading
            title={`${activeFeedSymbol === "XAUT" ? "Gold (XAUT)" : "BTC"} option chain`}
            description={`Live Delta Exchange India daily expiry chain, settling ${activeFeedSymbol === "XAUT" ? "21:30" : "17:30"} IST.`}
          />
          {previewQuery.isError ? (
            <DataError error={previewQuery.error} retry={() => void previewQuery.refetch()} title={`Could not fetch Delta ${activeFeedSymbol} options`} />
          ) : previewQuery.data ? (
            <div className="stack">
              {previewQuery.data.chain.length > 0 && (
                <div className="scroll">
                  <table aria-label={`Live ${activeFeedSymbol} Option Chain`}>
                    <thead>
                      <tr>
                        <th className="num">CE Bid / Ask</th>
                        <th className="num">CE Mark</th>
                        <th className="num">CE IV%</th>
                        <th className="num">Strike</th>
                        <th className="num">PE IV%</th>
                        <th className="num">PE Mark</th>
                        <th className="num">PE Bid / Ask</th>
                      </tr>
                    </thead>
                    <tbody>
                      {previewQuery.data.chain.map((row) => (
                        <tr key={row.strike} className={row.strike === previewQuery.data.atm?.strike ? "is-selected" : undefined}>
                          <td className="num mono">{row.call?.best_bid != null ? `${row.call.best_bid.toFixed(2)} / ${row.call.best_ask?.toFixed(2) ?? "—"}` : "—"}</td>
                          <td className="num mono"><strong>{row.call ? row.call.mark_price.toFixed(2) : "—"}</strong></td>
                          <td className="num mono">{row.call?.mark_iv != null ? `${row.call.mark_iv}%` : "—"}</td>
                          <td className="num mono"><strong>${row.strike}</strong></td>
                          <td className="num mono">{row.put?.mark_iv != null ? `${row.put.mark_iv}%` : "—"}</td>
                          <td className="num mono"><strong>{row.put ? row.put.mark_price.toFixed(2) : "—"}</strong></td>
                          <td className="num mono">{row.put?.best_bid != null ? `${row.put.best_bid.toFixed(2)} / ${row.put.best_ask?.toFixed(2) ?? "—"}` : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : (
            <DataState kind="loading" title={`Fetching live ${activeFeedSymbol} options from Delta Exchange…`} />
          )}
        </section>
      )}

      <WorkspaceViews label="Strategy workspace" value={workspace} onChange={setWorkspace}
        options={[
          { value: "strategies", label: "Strategies" },
          { value: "performance", label: assetTab === "gold" ? "Gold performance" : assetTab === "btc" ? "BTC performance" : "Overall performance" },
          { value: "activity", label: assetTab === "gold" ? "Gold execution history" : assetTab === "btc" ? "BTC execution history" : "Execution history" },
        ]} />
      {evalMut.isPending && (
        <PipelineScene title="Evaluating strategy" description="Checking positions, exits and entry rules against live Delta Exchange data."
          nodes={[
            { label: "Request sent", state: "done" },
            { label: "Exit and entry checks", state: "active" },
            { label: "Orders and log", state: "idle" },
          ]} />
      )}
      {workspace !== "strategies" && algosQuery.isError && (
        <DataError title="Strategy activity unavailable" error={algosQuery.error} retry={() => void algosQuery.refetch()} />
      )}
      {workspace !== "strategies" && algosQuery.isPending && (
        <DataState kind="loading" title="Loading strategy activity…" />
      )}
          {workspace === "performance" && perf && (
            <section className="panel">
          <SectionHeading
            title={`Performance · ${mainChartTitleName}`}
            description={
              perfPeriod === "all"
                ? "All recorded cycles for the selected algo."
                : `Cycles closed since ${new Date(perfStart ?? 0).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" })} (IST${perfPeriod === "week" ? ", week starts Monday" : ""}).`
            }
            action={
              <div className="perf-controls">
              {algos.length > 0 && (
                <CustomSelect
                  compact
                  ariaLabel="Filter performance by algo"
                  value={chartAlgoFilter}
                  onChange={setChartAlgoFilter}
                  options={[
                    { value: "", label: `All Algos (${algos.length})` },
                    ...algos.map((a) => ({ value: String(a.id), label: a.name })),
                  ]}
                />
              )}
              <div className="seg-group" role="tablist" aria-label="Performance period">
                {PERF_PERIODS.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    role="tab"
                    aria-selected={perfPeriod === p.value}
                    className={perfPeriod === p.value ? "btn-sm active" : "btn-sm secondary"}
                    onClick={() => setPerfPeriod(p.value)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              </div>
            }
          />
          <dl className="kpis kpis-perf">
            <div>
              <dt>Algo Trade Cycles</dt>
              <dd>
                {perf.total_cycles}
                <small>{perf.closed_cycles} closed</small>
              </dd>
            </div>
            <div>
              <dt>Algo Win Rate</dt>
              <dd>
                {perf.win_rate_pct != null ? `${perf.win_rate_pct}%` : "—"}
                <small>{perf.wins}W / {perf.losses}L</small>
              </dd>
            </div>
            <div>
              <dt>Total Algo Net P&amp;L</dt>
              <dd className={perf.total_net_pnl_usd > 0 ? "gain" : perf.total_net_pnl_usd < 0 ? "loss" : ""}>
                {fmtSignedUsd(perf.total_net_pnl_usd, true)}
                <small>{perfPeriod === "all" ? "Across closed algo cycles" : PERF_PERIODS.find((p) => p.value === perfPeriod)?.label}</small>
              </dd>
            </div>
            <div>
              <dt>Profit Factor</dt>
              <dd className={perf.profit_factor == null ? "" : perf.profit_factor >= 1 ? "gain" : "loss"}>
                {perf.profit_factor != null ? perf.profit_factor.toFixed(2) : perf.wins ? "No losses" : "—"}
                <small>
                  {hideBalances
                    ? "Total won ÷ total lost"
                    : `${fmtUsd(perf.gross_win_usd)} won ÷ ${fmtUsd(perf.gross_loss_usd)} lost`}
                </small>
              </dd>
            </div>
            <div>
              <dt>Avg Win</dt>
              <dd className={perf.avg_win_usd != null ? "gain" : ""}>
                {perf.avg_win_usd != null ? fmtSignedUsd(perf.avg_win_usd, true) : "—"}
                <small>{perf.wins} winning cycle{perf.wins === 1 ? "" : "s"}</small>
              </dd>
            </div>
            <div>
              <dt>Avg Loss</dt>
              <dd className={perf.avg_loss_usd != null ? "loss" : ""}>
                {perf.avg_loss_usd != null ? fmtSignedUsd(perf.avg_loss_usd, true) : "—"}
                <small>{perf.losses} losing cycle{perf.losses === 1 ? "" : "s"}</small>
              </dd>
            </div>
            <div className="span-2">
              <dt>Portfolio Risk Guard</dt>
              <dd>
                Trailing + Breakeven
                <small>Evaluated every 250 ms</small>
              </dd>
            </div>
          </dl>
        </section>
      )}

      {workspace === "strategies" && <section className="panel">
        <SectionHeading
          title={`Saved Algos (${algos.length})`}
          description="Select a row to open its parameters, P&L statement, equity graph, cycles and logs."
          action={
            algos.length > 0 ? (
              <div className="table-search">
                <Icon name="search" width="14" height="14" className="table-search-icon" />
                <input
                  type="search"
                  aria-label="Filter strategies"
                  value={algoSearch}
                  placeholder="Filter strategies…"
                  onChange={(e) => {
                    setAlgoSearch(e.target.value);
                    algosTable.setPage(1);
                  }}
                />
                {algoSearch && (
                  <button
                    type="button"
                    className="table-search-clear"
                    aria-label="Clear strategy filter"
                    onClick={() => {
                      setAlgoSearch("");
                      algosTable.setPage(1);
                    }}
                  >
                    <Icon name="close" width="12" height="12" />
                  </button>
                )}
              </div>
            ) : undefined
          }
        />
        {algosQuery.isPending ? (
          <DataState kind="loading" title="Loading saved algos…" />
        ) : algosQuery.isError ? <DataError error={algosQuery.error} retry={() => void algosQuery.refetch()} title="Saved strategies unavailable" /> : algos.length === 0 ? (
          <DataState
            title={`No saved ${assetTab === "gold" ? "Gold (XAUT) Options " : assetTab === "btc" ? "BTC Options " : ""}algos yet`}
            detail={`Click New ${assetTab === "gold" ? "Gold Options " : ""}Algo to configure a Live or Paper ATM straddle strategy.`}
          />
        ) : (
          <>
          {!matchingAlgos.length && <p className="hint">No strategies match “{algoSearch}”.</p>}
          <div className="scroll">
            <table className="mobile-cards algo-saved-table">
              <thead>
                <tr>
                  <SortTh label="Strategy" sortKey="name" sort={algosTable.sort} onSort={algosTable.toggleSort} />
                  <SortTh label="Execution Mode" sortKey="execution_mode" sort={algosTable.sort} onSort={algosTable.toggleSort} />
                  <SortTh label="Status" sortKey="status" sort={algosTable.sort} onSort={algosTable.toggleSort} />
                  <SortTh label="Window (IST)" sortKey="window" sort={algosTable.sort} onSort={algosTable.toggleSort} />
                  <SortTh label="Size" sortKey="size" sort={algosTable.sort} onSort={algosTable.toggleSort} />
                  <SortTh label="Net P&L" sortKey="net_pnl" sort={algosTable.sort} onSort={algosTable.toggleSort} num />
                  <SortTh label="Activity" sortKey="activity" sort={algosTable.sort} onSort={algosTable.toggleSort} />
                  <th className="num">Actions</th>
                </tr>
              </thead>
              <tbody>
                {algosTable.pagedRows.map((a) => {
                  const st = a.stats;
                  const configTooltip = [
                    `Name: ${a.name}`,
                    `Mode: ${a.execution_mode.toUpperCase()} · Margin: ${a.margin_mode} · Expiry: ${a.expiry_mode}`,
                    `Schedule: ${a.entry_time_ist} → ${a.exit_time_ist}${a.exit_next_day ? " (+1d)" : ""}`,
                    `Sizing: ${a.lots_per_leg} lots/leg · ${a.leverage ?? 100}x leverage`,
                    `Sideways Filter: ${a.sideways_filter_enabled ? `≤ ${a.max_spot_move_pct}%` : "Off"}`,
                    `Hard SL / TP: -${a.combined_sl_unit === "percent" ? `${a.combined_stop_loss_usd}%` : a.combined_sl_unit === "points" ? `${a.combined_stop_loss_usd} pts` : `$${a.combined_stop_loss_usd}`} / +${a.combined_tp_unit === "percent" ? `${a.combined_take_profit_usd}%` : a.combined_tp_unit === "points" ? `${a.combined_take_profit_usd} pts` : `$${a.combined_take_profit_usd}`}`,
                    `Trailing SL: ${a.trailing_sl_enabled ? `Act +$${a.trailing_sl_activate_usd}, B/E +$${a.move_sl_to_breakeven_usd ?? 0}, Trail -$${a.trailing_sl_offset_usd}` : "Off"}`,
                    `Cycles: ${st?.total_cycles ?? 0} (${st?.win_rate_pct != null ? `${st.win_rate_pct}% win` : "—"})`,
                  ].join("\n");
                  return (
                    <tr
                      key={a.id}
                      className="clickable-row"
                      onClick={() => setSelectedAlgo(a)}
                    >
                      <td data-label="Strategy" className="mobile-span-2" title={configTooltip}>
                        <strong>{a.name}</strong>{" "}
                        <span className={a.symbol === "XAUT" ? "pill pill-gold" : "pill"}>{a.symbol}</span>
                        <div className="hint" style={{ margin: 0 }}>
                          {a.margin_mode} margin · {a.expiry_mode}
                        </div>
                      </td>
                      <td
                        data-label="Execution Mode"
                        className={`algo-mode-cell ${a.execution_mode === "live" ? "is-live" : "is-paper"}`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <CustomSelect
                          compact
                          ariaLabel={`Execution mode for ${a.name}`}
                          value={a.execution_mode}
                          disabled={modeMut.isPending}
                          onChange={(v) => {
                            const nextMode = v as "paper" | "live";
                            if (nextMode === a.execution_mode) return;
                            if (nextMode === "live") {
                              confirm.ask({
                                tone: "danger",
                                icon: "zap",
                                badge: "REAL MONEY",
                                title: `Switch "${a.name}" to LIVE?`,
                                description: "Real-money orders will be submitted on Delta Exchange India during this strategy's entry window.",
                                details: [
                                  { label: "Asset", value: a.symbol },
                                  { label: "Size / Leverage", value: `${a.lots_per_leg} lots · ${a.leverage ?? 100}x` },
                                  { label: "Window (IST)", value: `${a.entry_time_ist} -> ${a.exit_time_ist}${a.exit_next_day ? " (+1d)" : ""}` },
                                  { label: "Current Status", value: a.is_active ? "ACTIVE" : "PAUSED", tone: a.is_active ? "gain" : undefined },
                                ],
                                note: "Live entries only occur while header trading permission is set to LIVE TRADING ON.",
                                confirmLabel: "Switch to Live",
                                onConfirm: () => modeMut.mutate({ id: a.id, execution_mode: "live" }),
                              });
                              return;
                            }
                            if (a.is_active || (st?.open_cycles ?? 0) > 0) {
                              confirm.ask({
                                tone: "warning",
                                icon: "shield",
                                badge: "SWITCH TO PAPER",
                                title: `Switch "${a.name}" to Paper Mode?`,
                                description: "Future entry windows will simulate trades instead of placing live Delta Exchange orders.",
                                note: (st?.open_cycles ?? 0) > 0
                                  ? "Any already-open live exchange positions must still be monitored or closed from Portfolio."
                                  : undefined,
                                confirmLabel: "Switch to Paper",
                                onConfirm: () => modeMut.mutate({ id: a.id, execution_mode: "paper" }),
                              });
                              return;
                            }
                            modeMut.mutate({ id: a.id, execution_mode: nextMode });
                          }}
                          options={[
                            { value: "paper", label: "Paper" },
                            { value: "live", label: "Live" },
                          ]}
                        />
                      </td>
                      <td data-label="Status">
                        <span className={a.is_active ? "pill pill-gain" : "pill"}>
                          {a.is_active ? "ACTIVE" : "PAUSED"}
                        </span>
                      </td>
                      <td data-label="Window (IST)" className="mono" title={`Entry ${a.entry_time_ist} IST → Exit ${a.exit_time_ist} IST`}>
                        {a.entry_time_ist}→{a.exit_time_ist}
                        {a.exit_next_day ? " (+1d)" : ""}
                      </td>
                      <td data-label="Size" className="mono" title={`${a.lots_per_leg} lots per leg at ${a.leverage ?? 100}x leverage`}>
                        {a.lots_per_leg} · {a.leverage ?? 100}x
                      </td>
                      <td
                        data-label="Net P&L"
                        className={["num mono", (st?.net_pnl_usd ?? 0) > 0 ? "gain" : (st?.net_pnl_usd ?? 0) < 0 ? "loss" : ""].join(" ")}
                        title={`${st?.total_cycles ?? 0} cycles (${st?.open_cycles ?? 0} active) · Win rate: ${st?.win_rate_pct != null ? `${st.win_rate_pct}%` : "—"}`}
                      >
                        <strong>{fmtSignedUsd(st?.net_pnl_usd ?? 0, true)}</strong>
                        {(st?.open_cycles ?? 0) > 0 && <small className="muted" style={{ marginLeft: "4px" }}>live</small>}
                      </td>
                      <td data-label="Activity" title={a.last_message || a.last_status || "saved"}>
                        <span className="pill">
                          {a.is_active && a.last_status === "waiting_window"
                            ? formatTimeUntilNextEntry(a.entry_time_ist, a.active_days, nowTick)
                            : a.last_status || "saved"}
                        </span>
                      </td>
                      <td className="num actions-cell" onClick={(e) => e.stopPropagation()}>
                        <div className="actions" style={{ justifyContent: "flex-end", gap: "4px", flexWrap: "nowrap" }}>
                          <button
                            type="button"
                            className="icon-button"
                            title="View P&L Statement & Graphs"
                            aria-label={`View details for ${a.name}`}
                            onClick={() => setSelectedAlgo(a)}
                          >
                            <Icon name="eye" width="15" height="15" />
                          </button>
                          <button
                            type="button"
                            className="icon-button"
                            title={a.is_active ? "Deactivate Algo" : "Activate Algo"}
                            aria-label={a.is_active ? `Deactivate ${a.name}` : `Activate ${a.name}`}
                            disabled={toggleMut.isPending}
                            onClick={() => {
                              const activating = !a.is_active;
                              const isLive = a.execution_mode === "live";
                              confirm.ask({
                                tone: activating ? (isLive ? "danger" : "primary") : "warning",
                                icon: activating ? "play" : "pause",
                                badge: isLive ? "LIVE" : "PAPER",
                                title: activating ? `Activate "${a.name}"?` : `Pause Active Strategy "${a.name}"?`,
                                description: activating
                                  ? isLive
                                    ? "Enable automated real-money straddle entries and monitoring on Delta Exchange India."
                                    : "Enable automated paper straddle simulation on this schedule."
                                  : "Pause scheduled entries and automated monitoring for this strategy.",
                                details: [
                                  { label: "Asset", value: a.symbol },
                                  { label: "Mode", value: a.execution_mode.toUpperCase(), tone: isLive ? "loss" : "warn" },
                                  { label: "Window (IST)", value: `${a.entry_time_ist} -> ${a.exit_time_ist}${a.exit_next_day ? " (+1d)" : ""}` },
                                  { label: "Sizing", value: `${a.lots_per_leg} lots · ${a.leverage ?? 100}x` },
                                ],
                                note: !activating && (st?.open_cycles ?? 0) > 0
                                  ? "Active cycle monitoring pauses while deactivated. Verify open positions in Portfolio."
                                  : undefined,
                                confirmLabel: activating ? (isLive ? "Activate Live Algo" : "Activate Paper Algo") : "Pause Strategy",
                                onConfirm: () => toggleMut.mutate(a.id),
                              });
                            }}
                          >
                            <Icon name={a.is_active ? "pause" : "play"} width="15" height="15" />
                          </button>
                          <button
                            type="button"
                            className="icon-button"
                            title="Check & Evaluate Now"
                            aria-label={`Evaluate ${a.name} now`}
                            disabled={evalMut.isPending}
                            onClick={() => {
                              const isLive = a.execution_mode === "live";
                              confirm.ask({
                                tone: isLive ? "danger" : "primary",
                                icon: "refresh",
                                badge: isLive ? "LIVE EVALUATE" : "PAPER EVALUATE",
                                title: `Evaluate "${a.name}" Now?`,
                                description: isLive
                                  ? "Sells the ATM straddle NOW with real orders on Delta (ignores the entry window), unless a cycle is already open — then it runs exit checks."
                                  : "Enters the paper straddle now (ignores the entry window), or runs exit checks if a cycle is open.",
                                details: [
                                  { label: "Mode", value: a.execution_mode.toUpperCase(), tone: isLive ? "loss" : "warn" },
                                  { label: "Schedule (IST)", value: `${a.entry_time_ist} -> ${a.exit_time_ist}${a.exit_next_day ? " (+1d)" : ""}` },
                                ],
                                confirmLabel: isLive ? "Execute Live Trade Now" : "Execute Paper Trade Now",
                                onConfirm: () => evalMut.mutate(a.id),
                              });
                            }}
                          >
                            <Icon name="refresh" width="15" height="15" />
                          </button>
                          <button
                            type="button"
                            className="icon-button"
                            title="Edit Algo Strategy"
                            aria-label={`Edit ${a.name}`}
                            onClick={() => startEdit(a)}
                          >
                            <Icon name="edit" width="15" height="15" />
                          </button>
                          <button
                            type="button"
                            className="icon-button"
                            title="Duplicate Algo Strategy"
                            aria-label={`Duplicate ${a.name}`}
                            onClick={() => startDuplicate(a)}
                          >
                            <Icon name="copy" width="15" height="15" />
                          </button>
                          <button
                            type="button"
                            className="icon-button loss"
                            title="Delete Algo Strategy"
                            aria-label={`Delete ${a.name}`}
                            disabled={delMut.isPending}
                            onClick={() => {
                              confirm.ask({
                                tone: "danger",
                                icon: "trash",
                                badge: a.execution_mode === "live" ? "LIVE" : "PAPER",
                                title: `Delete Algo "${a.name}"?`,
                                description: "Permanently remove this strategy configuration and automated schedule.",
                                details: [
                                  { label: "Asset", value: a.symbol },
                                  { label: "Status", value: a.is_active ? "ACTIVE" : "PAUSED", tone: a.is_active ? "gain" : undefined },
                                  { label: "Cycles Recorded", value: `${st?.total_cycles ?? 0} total (${st?.open_cycles ?? 0} open)` },
                                  { label: "Net P&L", value: fmtSignedUsd(st?.net_pnl_usd ?? 0, true), tone: (st?.net_pnl_usd ?? 0) >= 0 ? "gain" : "loss" },
                                ],
                                note: (st?.open_cycles ?? 0) > 0
                                  ? "Warning: Open exchange orders/positions are NOT auto-closed when deleting a strategy record."
                                  : "This action cannot be undone.",
                                confirmLabel: "Delete Algo",
                                onConfirm: () => delMut.mutate(a.id),
                              });
                            }}
                          >
                            <Icon name="trash" width="15" height="15" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <TablePagination
            page={algosTable.page}
            totalPages={algosTable.totalPages}
            totalRows={algosTable.totalRows}
            pageSize={algosTable.pageSize}
            onPageChange={algosTable.setPage}
            onPageSizeChange={algosTable.setPageSize}
          />
        </>
        )}
      </section>}

      {workspace === "performance" && algosQuery.isSuccess && <section className="panel">
        <SectionHeading
          title={`Algo Performance Curve · ${mainChartTitleName}`}
          description={`Cumulative P&L across executed algo trade cycles${perfPeriod === "all" ? "" : `, ${PERF_PERIODS.find((p) => p.value === perfPeriod)?.label.toLowerCase()}`}. Change the algo or period in Performance above.`}
        />
        {mainChartFiltered.length > 0 ? (
          <div className="chart-frame" aria-label="Algo performance cumulative P&L chart">
            <ResponsiveContainer width="100%" height={250}>
              <AreaChart data={mainChartFiltered}>
                <defs>
                  <linearGradient id="algoMainSplit" x1="0" y1="0" x2="0" y2="1">
                    <stop offset={mainChartOffset} stopColor="var(--gain)" stopOpacity={0.34} />
                    <stop offset={mainChartOffset} stopColor="var(--loss)" stopOpacity={0.32} />
                  </linearGradient>
                </defs>
                <CartesianGrid {...CHART_GRID_PROPS} />
                <XAxis dataKey="time" tickFormatter={fmtShortTime} minTickGap={24} tick={CHART_TICK} />
                <YAxis tick={CHART_TICK} tickFormatter={(v) => fmtSignedUsd(Number(v), true)} />
                <ReferenceLine y={0} stroke="var(--border-control)" strokeDasharray="3 3" />
                <Tooltip
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const pt = payload[0].payload as { algo_name: string; time: string; pnl_usd: number; cumulative_pnl_usd: number; status: string };
                    return (
                      <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: "6px", padding: "8px 10px", fontSize: "12px" }}>
                        <div style={{ fontWeight: 700 }}>{pt.algo_name}</div>
                        <div className="hint" style={{ margin: "2px 0" }}>{fmtShortTime(pt.time)} · {pt.status}</div>
                        <div>Cycle P&amp;L: <strong className={pt.pnl_usd >= 0 ? "gain" : "loss"}>{fmtSignedUsd(pt.pnl_usd, true)}</strong></div>
                        <div>Cumulative: <strong className={pt.cumulative_pnl_usd >= 0 ? "gain" : "loss"}>{fmtSignedUsd(pt.cumulative_pnl_usd, true)}</strong></div>
                      </div>
                    );
                  }}
                />
                <Area type="monotone" dataKey="cumulative_pnl_usd" stroke={(mainChartFiltered[mainChartFiltered.length - 1]?.cumulative_pnl_usd ?? 0) < 0 ? "var(--loss)" : "var(--gain)"} strokeWidth={2} fill="url(#algoMainSplit)" isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <DataState
            title={`Awaiting completed cycles for ${mainChartTitleName}`}
            detail="Once your active algo enters and closes a straddle cycle (or logs P&L samples), its cumulative equity curve appears here."
          />
        )}
      </section>}

      {/* CREATE / EDIT ALGO POP-UP MODAL */}
      {builderOpen && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setBuilderOpen(false);
          }}
        >
        <section ref={builderDialogRef} className="panel modal-dialog modal-wide" role="dialog" aria-modal="true" aria-labelledby="algo-builder-title">
          <header className="modal-head">
            <div>
              <h2 id="algo-builder-title">{editingId != null ? "Edit Algo Strategy" : "Create & Save Options Straddle Algo"}</h2>
              <p>Sells both ATM Call &amp; Put of {form.symbol} on Delta Exchange ({form.symbol === "XAUT" ? "21:30 IST settlement" : "17:30 IST settlement"}) and guards combined P&amp;L with trailing SL.</p>
            </div>
            <button type="button" className="icon-button" aria-label="Close" onClick={() => setBuilderOpen(false)}>
              <Icon name="close" width="18" height="18" />
            </button>
          </header>
          {builderForm}
        </section>
        </div>
      )}

      {workspace === "activity" && algosQuery.isSuccess && <>
      {/* SAVED ALGO TRADE HISTORY */}
      <CollapsiblePanel
        title={`Saved Algo Trade History (${cycles.length})`}
        description="Persisted algo cycles in PostgreSQL showing capital performance and orders placed. Click View for full breakdown."
        defaultOpen={true}
      >
        {cycles.length === 0 ? (
          <DataState title="No algo trade cycles recorded yet" detail="Entries and exits from your algos are saved here automatically." />
        ) : (
          <>
          <div className="scroll">
            <table className="mobile-cards algo-saved-table algo-cycle-table">
              <thead>
                <tr>
                  <SortTh label="Entry (IST)" sortKey="entry" sort={cyclesTable.sort} onSort={cyclesTable.toggleSort} />
                  <th>Exit (IST)</th>
                  <SortTh label="Algo" sortKey="algo" sort={cyclesTable.sort} onSort={cyclesTable.toggleSort} />
                  <SortTh label="Mode" sortKey="mode" sort={cyclesTable.sort} onSort={cyclesTable.toggleSort} />
                  <SortTh label="Lots / leg" sortKey="lots" sort={cyclesTable.sort} onSort={cyclesTable.toggleSort} num />
                  <SortTh label="Status" sortKey="status" sort={cyclesTable.sort} onSort={cyclesTable.toggleSort} />
                  <SortTh label="Straddle Legs" sortKey="legs" sort={cyclesTable.sort} onSort={cyclesTable.toggleSort} />
                  <SortTh label="Prem (Entry → Exit)" sortKey="capital" sort={cyclesTable.sort} onSort={cyclesTable.toggleSort} num />
                  <SortTh label="Fee" sortKey="fees" sort={cyclesTable.sort} onSort={cyclesTable.toggleSort} num />
                  <SortTh label="Net P&L" sortKey="net_pnl" sort={cyclesTable.sort} onSort={cyclesTable.toggleSort} num />
                  <th />
                </tr>
              </thead>
              <tbody>
                {cyclesTable.pagedRows.map((c) => (
                  <tr key={c.id}>
                    <td data-label="Entry (IST)">{fmtIstDateTime(c.entry_time_utc)}</td>
                    <td data-label="Exit (IST)">
                      {c.exit_time_utc ? fmtIstDateTime(c.exit_time_utc) : <span className="muted">Active (open)</span>}
                      {c.entry_time_utc && (() => {
                        const sMs = Date.parse(c.entry_time_utc);
                        const eMs = c.exit_time_utc ? Date.parse(c.exit_time_utc) : Date.now();
                        if (!Number.isFinite(sMs) || !Number.isFinite(eMs)) return null;
                        const m = Math.max(1, Math.round((eMs - sMs) / 60_000));
                        const lbl = m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
                        return <div className="hint" style={{ margin: 0 }}>Held {lbl}</div>;
                      })()}
                    </td>
                    <td data-label="Algo" className="mobile-span-2"><strong>{c.algo_name}</strong></td>
                    <td data-label="Mode">{c.mode.toUpperCase()}</td>
                    <td data-label="Lots / leg" className="num">{c.lots_per_leg.toLocaleString("en-IN")}</td>
                    <td data-label="Status"><span className={c.status === "open" ? "pill pill-gain" : "pill"}>{c.status.toUpperCase()}</span></td>
                    <td data-label="Straddle Legs" className="mobile-span-2">
                      <div style={{ fontSize: "0.82rem" }}>{c.call_symbol}</div>
                      <div style={{ fontSize: "0.82rem" }}>{c.put_symbol}</div>
                    </td>
                    <td data-label="Prem (Entry → Exit)" className="num">
                      {fmtUsd(c.entry_combined_premium_usd)} → {fmtUsd(c.exit_combined_premium_usd)}
                      {c.capital_return_pct != null && (
                        <div className="hint" style={{ margin: 0 }}>{c.capital_return_pct > 0 ? `+${c.capital_return_pct}%` : `${c.capital_return_pct}%`}</div>
                      )}
                    </td>
                    <td data-label="Fee" className="num muted">{fmtUsd(c.fees_usd)}</td>
                    <td data-label="Net P&L" className={["num", c.net_pnl_usd > 0 ? "gain" : c.net_pnl_usd < 0 ? "loss" : ""].join(" ")}>
                      <strong>{fmtSignedUsd(c.net_pnl_usd, true)}</strong>
                    </td>
                    <td className="num actions-cell">
                      <button type="button" className="secondary row-action" onClick={() => setSelectedCycle(c)}>
                        View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <TablePagination
            page={cyclesTable.page}
            totalPages={cyclesTable.totalPages}
            totalRows={cyclesTable.totalRows}
            pageSize={cyclesTable.pageSize}
            onPageChange={cyclesTable.setPage}
            onPageSizeChange={cyclesTable.setPageSize}
          />
        </>
        )}
      </CollapsiblePanel>

      <CollapsiblePanel
        title={`Algo Execution Logs (${logs.length})`}
        description="Chronological audit trail of sideways checks, entries, and trailing stop-loss triggers."
        defaultOpen={true}
      >
        {logs.length === 0 ? (
          <DataState title="No execution logs yet" detail="Logs appear once an algo is activated or checked." />
        ) : (
          <>
          <div className="scroll">
            <table className="mobile-cards algo-saved-table">
              <thead>
                <tr>
                  <SortTh label="Time (IST)" sortKey="time" sort={logsTable.sort} onSort={logsTable.toggleSort} />
                  <SortTh label="Event" sortKey="event" sort={logsTable.sort} onSort={logsTable.toggleSort} />
                  <SortTh label="Mode" sortKey="mode" sort={logsTable.sort} onSort={logsTable.toggleSort} />
                  <SortTh label="Spot (USD)" sortKey="spot" sort={logsTable.sort} onSort={logsTable.toggleSort} num />
                  <SortTh label="Combined P&L" sortKey="pnl" sort={logsTable.sort} onSort={logsTable.toggleSort} num />
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {logsTable.pagedRows.map((l) => (
                  <tr key={l.id}>
                    <td>{fmtIstDateTime(l.created_at)}</td>
                    <td><span className="pill">{l.event_type}</span></td>
                    <td>{l.mode.toUpperCase()}</td>
                    <td className="num mono">{l.btc_spot_usd != null ? `$${l.btc_spot_usd.toLocaleString()}` : "—"}</td>
                    <td className="num mono">{l.combined_pnl_usd != null ? `$${l.combined_pnl_usd.toFixed(2)}` : "—"}</td>
                    <td>{l.details}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <TablePagination
            page={logsTable.page}
            totalPages={logsTable.totalPages}
            totalRows={logsTable.totalRows}
            pageSize={logsTable.pageSize}
            onPageChange={logsTable.setPage}
            onPageSizeChange={logsTable.setPageSize}
          />
        </>
        )}
      </CollapsiblePanel>

      </>}
      {/* POPUP 1: CLICKED ALGO STRATEGY DETAILS, P&L STATEMENT & EQUITY GRAPH */}
      {activeModalAlgo && (
        <div className="modal-backdrop" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) setSelectedAlgo(null); }}>
          <section ref={detailDialogRef} className="panel modal-dialog modal-xl" role="dialog" aria-modal="true" aria-labelledby="algo-detail-title">
            <header className="modal-head">
              <div>
                <h2 id="algo-detail-title">{activeModalAlgo.name}</h2>
                <p className="hint">
                  {activeModalAlgo.execution_mode.toUpperCase()} · {activeModalAlgo.leverage}x ({activeModalAlgo.margin_mode}) · {activeModalAlgo.entry_time_ist} → {activeModalAlgo.exit_time_ist} IST · {activeModalAlgo.lots_per_leg} lots/leg
                </p>
              </div>
              <button type="button" className="icon-button" aria-label="Close algo detail" onClick={() => setSelectedAlgo(null)}>
                <Icon name="close" width="18" height="18" />
              </button>
            </header>

            <div className="stack">
              <dl className="kpis">
                <div>
                  <dt>Cycles (W / L)</dt>
                  <dd>
                    {activeModalAlgo.stats?.total_cycles ?? 0}
                    <small>{activeModalAlgo.stats?.wins ?? 0}W / {activeModalAlgo.stats?.losses ?? 0}L · Win {activeModalAlgo.stats?.win_rate_pct != null ? `${activeModalAlgo.stats.win_rate_pct}%` : "—"}</small>
                  </dd>
                </div>
                <div>
                  <dt>Gross P&amp;L</dt>
                  <dd className={(activeModalAlgo.stats?.gross_pnl_usd ?? 0) >= 0 ? "gain" : "loss"}>
                    {fmtSignedUsd(activeModalAlgo.stats?.gross_pnl_usd ?? 0, true)}
                    <small>Fees: {fmtSignedUsd(activeModalAlgo.stats?.fees_usd ?? 0)}</small>
                  </dd>
                </div>
                <div>
                  <dt>Net P&amp;L Statement</dt>
                  <dd className={(activeModalAlgo.stats?.net_pnl_usd ?? 0) >= 0 ? "gain" : "loss"}>
                    {fmtSignedUsd(activeModalAlgo.stats?.net_pnl_usd ?? 0, true)}
                    <small>Best {fmtSignedUsd(activeModalAlgo.stats?.best_cycle_usd, true)} · Worst {fmtSignedUsd(activeModalAlgo.stats?.worst_cycle_usd, true)}</small>
                  </dd>
                </div>
                <div>
                  <dt>Trailing &amp; Risk Rules</dt>
                  <dd>
                    {activeModalAlgo.trailing_sl_enabled ? `Trail $${activeModalAlgo.trailing_sl_offset_usd}` : `Hard -$${activeModalAlgo.combined_stop_loss_usd}`}
                    <small>Act +${activeModalAlgo.trailing_sl_activate_usd} · BE +${activeModalAlgo.move_sl_to_breakeven_usd}</small>
                  </dd>
                </div>
              </dl>

              <div className="ai-section">
                <h3>{activeModalAlgo.name} · Performance Graph</h3>
                {modalAlgoCurve.length > 0 ? (
                  <div className="chart-frame">
                    <ResponsiveContainer width="100%" height={210}>
                      <AreaChart data={modalAlgoCurve}>
                        <defs>
                          <linearGradient id="algoModalSplit" x1="0" y1="0" x2="0" y2="1">
                            <stop offset={modalAlgoOffset} stopColor="var(--gain)" stopOpacity={0.34} />
                            <stop offset={modalAlgoOffset} stopColor="var(--loss)" stopOpacity={0.32} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                        <XAxis dataKey="time" tickFormatter={fmtShortTime} minTickGap={20} tick={{ fontSize: 11, fill: "var(--muted)" }} />
                        <YAxis tick={{ fontSize: 11, fill: "var(--muted)" }} tickFormatter={(v) => fmtSignedUsd(Number(v), true)} />
                        <ReferenceLine y={0} stroke="var(--border-control)" strokeDasharray="3 3" />
                        <Tooltip
                          contentStyle={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--text)", borderRadius: "6px" }}
                          labelFormatter={(l) => fmtShortTime(String(l))}
                          formatter={(v: number) => [fmtSignedUsd(v, true), `${activeModalAlgo.name} Cumulative P&L`]}
                        />
                        <Area type="monotone" dataKey="cumulative_pnl_usd" stroke="var(--gain)" strokeWidth={2} fill="url(#algoModalSplit)" isAnimationActive={false} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <DataState title="No equity points yet" detail="Performance graph populates once this algo executes or logs P&L samples." />
                )}
              </div>

              <div className="ai-section">
                <h3>Trade Cycles for {activeModalAlgo.name}</h3>
                {cycles.filter((c) => c.algo_id === activeModalAlgo.id).length === 0 ? (
                  <p className="hint">No trade cycles recorded for this algo yet.</p>
                ) : (
                  <div className="scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>Entry (IST)</th>
                          <th>Exit (IST)</th>
                          <th>Status</th>
                          <th>Legs</th>
                          <th className="num">Prem (Entry → Exit)</th>
                          <th className="num">Fee</th>
                          <th className="num">Net P&amp;L</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {cycles
                          .filter((c) => c.algo_id === activeModalAlgo.id)
                          .map((c) => (
                            <tr key={c.id}>
                              <td>{fmtIstDateTime(c.entry_time_utc)}</td>
                              <td>{c.exit_time_utc ? fmtIstDateTime(c.exit_time_utc) : <span className="muted">Active (open)</span>}</td>
                              <td><span className="pill">{c.status.toUpperCase()}</span></td>
                              <td>{c.call_symbol} / {c.put_symbol}</td>
                              <td className="num">{fmtUsd(c.entry_combined_premium_usd)} → {fmtUsd(c.exit_combined_premium_usd)}</td>
                              <td className="num muted">{fmtUsd(c.fees_usd)}</td>
                              <td className={["num", c.net_pnl_usd >= 0 ? "gain" : "loss"].join(" ")}><strong>{fmtSignedUsd(c.net_pnl_usd, true)}</strong></td>
                              <td className="num">
                                <button type="button" className="secondary row-action" onClick={() => setSelectedCycle(c)}>View</button>
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="actions end" style={{ borderTop: "1px solid var(--border)", paddingTop: "12px" }}>
                <button type="button" className="secondary" onClick={() => startEdit(activeModalAlgo)}>Edit Strategy</button>
                <button type="button" onClick={() => setSelectedAlgo(null)}>Close</button>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* POPUP 2: INDIVIDUAL CYCLE ORDERS, PERFORMANCE CHART & CAPITAL BREAKDOWN */}
      {viewCycle && (() => {
        const cycleSym = viewCycle.symbol === "XAUT" || viewCycle.call_symbol?.includes("-XAUT-") || viewCycle.put_symbol?.includes("-XAUT-") ? "XAUT" : "BTC";
        const tlBars = cycleTimelineQuery.data?.bars ?? [];
        const minPnl = tlBars.length ? Math.min(0, ...tlBars.map((b) => b.pnl_usd)) : Math.min(0, viewCycle.net_pnl_usd);
        const maxPnl = tlBars.length ? Math.max(0, ...tlBars.map((b) => b.pnl_usd), viewCycle.peak_pnl_usd ?? 0) : Math.max(0, viewCycle.peak_pnl_usd ?? 0, viewCycle.net_pnl_usd);
        const entryMs = viewCycle.entry_time_utc ? Date.parse(viewCycle.entry_time_utc) : NaN;
        const endMs = viewCycle.exit_time_utc ? Date.parse(viewCycle.exit_time_utc) : Date.now();
        const durMins = Number.isFinite(entryMs) ? Math.max(1, Math.round((endMs - entryMs) / 60_000)) : null;
        const durLabel = durMins == null ? "—" : durMins >= 60 ? `${Math.floor(durMins / 60)}h ${durMins % 60}m` : `${durMins}m`;
        const latestBar = tlBars.length ? tlBars[tlBars.length - 1] : null;
        const entryPrem = Number(viewCycle.entry_combined_premium_usd ?? 0);
        const exitPrem = Number(viewCycle.exit_combined_premium_usd ?? latestBar?.combined_premium ?? entryPrem);
        const decayPts = entryPrem - exitPrem;
        const decayPct = entryPrem > 0 ? (decayPts / entryPrem) * 100 : 0;
        const ceOrder = viewCycle.orders?.find((o) => (o.action ?? "").toLowerCase() === "entry" && ["CALL", "CE"].includes((o.leg ?? "").toUpperCase()));
        const peOrder = viewCycle.orders?.find((o) => (o.action ?? "").toLowerCase() === "entry" && ["PUT", "PE"].includes((o.leg ?? "").toUpperCase()));
        const ceEntry = ceOrder?.price != null ? fmtUsd(ceOrder.price) : "—";
        const peEntry = peOrder?.price != null ? fmtUsd(peOrder.price) : "—";
        return (
        <div className="modal-backdrop" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) closeViewCycle(); }}>
          <section ref={cycleDialogRef} className="panel modal-dialog modal-xl" role="dialog" aria-modal="true" aria-labelledby="cycle-detail-title">
            <header className="modal-head">
              <div>
                <h2 id="cycle-detail-title">{viewCycle.algo_name} · Cycle #{viewCycle.id}</h2>
                <p className="hint">
                  {viewCycle.mode.toUpperCase()} · {cycleSym} · {viewCycle.leverage}x ({viewCycle.margin_mode}) · {viewCycle.lots_per_leg} lots/leg · {viewCycle.status === "closed" ? "Closed" : "Active"}
                </p>
              </div>
              <button type="button" className="icon-button" aria-label="Close cycle detail" onClick={closeViewCycle}>
                <Icon name="close" width="18" height="18" />
              </button>
            </header>

            <dl className="kpis">
              <div>
                <dt>Net P&amp;L</dt>
                <dd className={viewCycle.net_pnl_usd > 0 ? "gain" : viewCycle.net_pnl_usd < 0 ? "loss" : ""}>
                  {fmtSignedUsd(viewCycle.net_pnl_usd, true)}
                  <small>Gross {fmtSignedUsd(viewCycle.gross_pnl_usd, true)} · Fees {fmtUsd(viewCycle.fees_usd)}</small>
                </dd>
              </div>
              <div>
                <dt>Peak / Min P&amp;L</dt>
                <dd>
                  {fmtSignedUsd(Math.max(viewCycle.peak_pnl_usd ?? 0, maxPnl), true)}
                  <small>Low: {fmtSignedUsd(minPnl, true)}</small>
                </dd>
              </div>
              <div>
                <dt>Timing &amp; Duration (IST)</dt>
                <dd>
                  {durLabel}
                  <small>
                    {fmtIstDateTime(viewCycle.entry_time_utc)} → {viewCycle.exit_time_utc ? fmtIstDateTime(viewCycle.exit_time_utc) : "Active"}
                  </small>
                </dd>
              </div>
              <div>
                <dt>Entry Combined Prem</dt>
                <dd className="mono">
                  {fmtUsd(entryPrem)}
                  <small>CE {ceEntry} + PE {peEntry}</small>
                </dd>
              </div>
              <div>
                <dt>{viewCycle.status === "closed" ? "Exit Combined Prem" : "Current Combined Prem"}</dt>
                <dd className="mono">
                  {fmtUsd(exitPrem)}
                  <small>{viewCycle.status === "closed" ? "At exit mark/fill" : "Live mark"}</small>
                </dd>
              </div>
              <div>
                <dt>Combined Prem Decay</dt>
                <dd className={["mono", decayPts >= 0 ? "gain" : "loss"].join(" ")}>
                  {decayPts >= 0 ? `+${fmtUsd(decayPts)}` : `-${fmtUsd(Math.abs(decayPts))}`}
                  <small>{decayPct >= 0 ? `+${decayPct.toFixed(2)}%` : `${decayPct.toFixed(2)}%`} vs entry</small>
                </dd>
              </div>
            </dl>

            {!hideBalances && (
              <DataScene key={viewCycle.id} title="Execution cycle replay" compact followLatest
                description="Recorded P&L with a dashed protection threshold."
                points={tlBars.map((bar) => ({
                  label: bar.time_ist,
                  value: bar.net_pnl_usd ?? bar.pnl_usd,
                  reference: bar.sl_usd,
                  detail: bar.sl_rule?.replaceAll("_", " "),
                }))}
                referenceLabel="Protection threshold"
                format={(value) => fmtSignedUsd(value, true)}
              />
            )}
            <div className="ai-section">
              <div className="panel-head" style={{ marginBottom: "var(--s2)" }}>
                <div>
                  <h3>Trade Performance Over Time</h3>
                  <p className="hint">
                    {cycleTimelineQuery.data
                      ? `${tlBars.length} ${cycleTimelineQuery.data.resolution} bars from entry to ${viewCycle.status === "closed" ? "exit" : "now"}${cycleTimelineQuery.data.initial_sl_usd != null ? ` · Initial SL ${fmtSignedUsd(cycleTimelineQuery.data.initial_sl_usd, true)}` : ""}`
                      : "Loading intraday option mark & spot trajectory…"}
                  </p>
                </div>
              </div>

              {cycleTimelineQuery.isPending ? (
                <DataState kind="loading" title="Loading trade performance chart…" />
              ) : cycleTimelineQuery.isError ? (
                <Notice kind="info">Could not load historical candle trajectory for this cycle.</Notice>
              ) : tlBars.length === 0 ? (
                <Notice kind="info">No intraday bars available yet for this cycle window.</Notice>
              ) : (
                <div style={{ width: "100%", height: 270 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={tlBars} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
                      <defs>
                        <linearGradient id="cyclePnlGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="var(--gain)" stopOpacity={0.32} />
                          <stop offset="95%" stopColor="var(--gain)" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid {...CHART_GRID_PROPS} />
                      <XAxis dataKey="time_ist" tick={CHART_TICK} minTickGap={28} />
                      <YAxis yAxisId="pnl" tick={CHART_TICK} tickFormatter={(v) => `$${v}`} domain={["auto", "auto"]} width={58} />
                      <YAxis yAxisId="spot" orientation="right" tick={CHART_TICK} tickFormatter={(v) => `$${Number(v).toLocaleString()}`} domain={["auto", "auto"]} width={68} />
                      <ReferenceLine yAxisId="pnl" y={0} stroke="var(--muted)" strokeDasharray="3 3" />
                      <Tooltip
                        content={({ active, payload }) => {
                          if (!active || !payload?.length) return null;
                          const pt = payload[0].payload as {
                            time_ist: string;
                            spot?: number | null;
                            combined_premium: number;
                            pnl_usd: number;
                            net_pnl_usd?: number;
                            fees_usd?: number;
                            sl_usd?: number | null;
                            sl_rule?: string | null;
                          };
                          const netVal = pt.net_pnl_usd ?? pt.pnl_usd;
                          const ruleLabel = pt.sl_rule === "trailing" ? "Trailing SL" : pt.sl_rule === "breakeven" ? "Breakeven SL" : "Hard SL";
                          return (
                            <div style={{ ...CHART_TOOLTIP_STYLE, padding: "8px 10px" }}>
                              <div><strong>{pt.time_ist} IST</strong></div>
                              <div>{cycleSym} Spot: {pt.spot != null ? `$${pt.spot.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—"} · Prem: <strong>${pt.combined_premium.toFixed(2)}</strong></div>
                              <div>Gross P&amp;L: <strong>${pt.pnl_usd.toFixed(2)}</strong> · Net P&amp;L: <strong>${netVal.toFixed(2)}</strong>{pt.fees_usd != null ? ` (Fee $${pt.fees_usd.toFixed(2)})` : ""}</div>
                              {pt.sl_usd != null && (
                                <div>Active SL ({ruleLabel}): <strong>${pt.sl_usd.toFixed(2)}</strong></div>
                              )}
                            </div>
                          );
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: "12px", paddingTop: "6px" }} />
                      <Area
                        yAxisId="pnl"
                        type="monotone"
                        dataKey="pnl_usd"
                        name="Gross P&L ($)"
                        stroke={viewCycle.gross_pnl_usd >= 0 ? "var(--gain)" : "var(--loss)"}
                        strokeWidth={2}
                        fill="url(#cyclePnlGrad)"
                      />
                      <Line
                        yAxisId="pnl"
                        type="stepAfter"
                        dataKey="sl_usd"
                        name="Active SL / Trail"
                        stroke="var(--chart-trail)"
                        strokeWidth={2}
                        strokeDasharray="5 4"
                        dot={false}
                      />
                      <Line
                        yAxisId="spot"
                        type="monotone"
                        dataKey="spot"
                        name={`${cycleSym} Spot ($)`}
                        stroke="var(--chart-spot)"
                        strokeWidth={1.75}
                        dot={false}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {viewCycle.close_reason && <Notice kind="info">Exit Reason: {viewCycle.close_reason}</Notice>}

            <div className="ai-section">
              <h3>Orders Added ({viewCycle.orders.length})</h3>
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Action</th>
                      <th>Leg</th>
                      <th>Symbol</th>
                      <th>Side</th>
                      <th className="num">Size</th>
                      <th className="num">Entry Price</th>
                      <th className="num">Mark / Exit</th>
                      <th className="num">Leg P&amp;L</th>
                      <th>Order ID</th>
                      <th>Entry Time (IST)</th>
                      <th>Exit Time (IST)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {viewCycle.orders.map((o, idx) => {
                      const isCall = (o.leg || "").toUpperCase().includes("CALL") || (o.symbol || "").startsWith("C-");
                      const isPut = (o.leg || "").toUpperCase().includes("PUT") || (o.symbol || "").startsWith("P-");
                      const curMark = isCall ? latestBar?.call_price : isPut ? latestBar?.put_price : undefined;
                      const exitMatch = viewCycle.orders.find((ex) => ex.action === "EXIT" && ex.symbol === o.symbol);
                      const markOrExit = o.action === "ENTRY" ? (exitMatch?.price ?? curMark) : o.price;
                      const isSell = (o.side || "").toLowerCase() === "sell";
                      const legPnl =
                        o.action === "ENTRY" && o.price != null && markOrExit != null && o.size != null
                          ? (isSell ? o.price - markOrExit : markOrExit - o.price) * Number(o.size) * 0.001
                          : null;
                      const exitTimeStr = exitMatch?.time_utc
                        ? fmtIstDateTime(exitMatch.time_utc)
                        : viewCycle.exit_time_utc
                          ? fmtIstDateTime(viewCycle.exit_time_utc)
                          : "Active";
                      return (
                      <tr key={`${o.order_id ?? idx}-${idx}`}>
                        <td><span className="pill">{o.action}</span></td>
                        <td>{o.leg || "—"}</td>
                        <td><strong>{o.symbol}</strong></td>
                        <td>{(o.side || "—").toUpperCase()}</td>
                        <td className="num">{o.size ?? "—"}</td>
                        <td className="num">{o.price != null ? fmtUsd(o.price) : "—"}</td>
                        <td className="num">{markOrExit != null ? fmtUsd(markOrExit) : "—"}</td>
                        <td className={["num", legPnl != null && legPnl > 0 ? "gain" : legPnl != null && legPnl < 0 ? "loss" : ""].join(" ")}>
                          {legPnl != null ? fmtSignedUsd(legPnl, true) : "—"}
                        </td>
                        <td><code>{String(o.order_id ?? "—")}</code></td>
                        <td>{fmtIstDateTime(o.time_utc)}</td>
                        <td>{o.action === "ENTRY" ? exitTimeStr : fmtIstDateTime(o.time_utc)}</td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </div>
        );
      })()}
      {confirm.dialog}
    </div>
  );
}
