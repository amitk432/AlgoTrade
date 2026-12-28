import { CustomTimePicker } from "../components/ui/TimePicker";
import {
  buildLegMoneynessOptions,
  formatLegLivePrice,
  formatMoneyness,
  normalizeMoneyness,
  resolveLegFromChain,
  splitTotalLots,
} from "../lib/optionMoneyness";
import { PerformanceFilterDialog } from "../components/ui/PerformanceFilterDialog";
import { allPerformance, filterPerformance, filterSummary, istDate, IST_OFFSET_MS, type PerformanceFilters } from "../utils/performanceFilters";
import { ModalBackdrop } from "../components/ui/ModalBackdrop";
import { defaultLots } from "../components/backtesting/straddleAsset";
import { WorkspaceViews } from "../components/ui/WorkspaceViews";
import { Link, useSearchParams } from "react-router-dom";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  closeAlgoCycle,
  createAlgo,
  deleteAlgo,
  evaluateAlgoNow,
  getAlgoCycleTimeline,
  getAvailableMargin,
  getOptionsPreview,
  listAlgos,
  toggleAlgo,
  renameAlgo,
  updateAlgo,
  type AlgoPayload,
  type AlgoStrategy,
  type AlgoRules,
  type AlgoTradeCycle,
} from "../api/algoApi";
import { previewAutoStraddleLots } from "../utils/autoSizing";
import { useBalanceVisibility } from "../components/ui/BalanceVisibility";
import { AiAdvisorControl } from "../components/modals/AiAdvisorModal";
import { CustomSelect } from "../components/ui/CustomSelect";
import { useConfirmDialog } from "../components/ui/ConfirmDialog";
import { getProfile } from "../api/profileApi";
import type { UserProfile } from "../api/authApi";
import { Icon, type IconName } from "../components/ui/Icon";
import { SortTh, TablePagination, useTableData, type SortState } from "../components/ui/TableControls";
import { DataError, DataState, Notice, requestError, useDialogA11y } from "../components/ui/Workspace";
import {
  Avatar, Bento, Delta, Empty, Gauge, HeroCard, KpiCard, MiniBars, Money, PageHero, Panel, Pill, SegBar, Sparkline, todayLine, toneOf,
  type Tone,
  useReasonTip,
} from "../design/Glass";
import { algoReason, cycleExitLabel, cycleReason } from "../design/statusReasons";
import { readNumber, shownNumber } from "../utils/numberField";
import "../design/pages/algo.css";
import {
  CHART_GRID_PROPS,
  CHART_TICK,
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
  name: symbol === "XAUT" ? "Gold Options Strategy" : "BTC Options Strategy",
  call_moneyness: "atm",
  put_moneyness: "atm",
  strategy_type: symbol === "XAUT" ? "xaut_atm_straddle" : "btc_atm_straddle",
  execution_mode: "paper",
  symbol,
  expiry_mode: user?.default_expiry_mode ?? "daily",
  entry_time_ist: symbol === "XAUT" ? "22:00" : (user?.default_entry_time_ist ?? "21:30"),
  exit_time_ist: symbol === "XAUT" ? "21:15" : (user?.default_exit_time_ist ?? "17:20"),
  exit_next_day: (symbol === "XAUT" ? "21:15" : (user?.default_exit_time_ist ?? "17:20")) <= (symbol === "XAUT" ? "22:00" : (user?.default_entry_time_ist ?? "21:30")),
  active_days: [0, 1, 2, 3, 4, 5, 6],
  lots_per_leg: defaultLots(symbol),
  sizing_mode: "fixed",
  capital_allocation_pct: 75,
  margin_buffer_pct: 5,
  virtual_capital_usd: 1000,
  capital_ceiling_usd: null,
  max_total_lots: null,
  max_sl_risk_pct: null,
  clamp_to_bid_depth: false,
  normalize_lots_enabled: false,
  total_lots: defaultLots(symbol) * 2,
  normalize_price_source: "mark" as "mark" | "bid",
  leverage: 100, // fallback only: entries use the max Delta allows per contract (optionally capped by Profile on new algos)
  max_leverage_cap: user?.max_leverage_cap ?? null,
  sideways_filter_enabled: false,
  max_spot_move_pct: 1.2,
  prem_diff_filter_enabled: false,
  max_prem_diff_pct: 10,
  prem_diff_scan_before_minutes: 30,
  prem_diff_enter_on_timeout: false,
  prem_diff_price_source: "mark" as "mark" | "bid",
  combined_prem_filter_enabled: false,
  min_combined_premium_usd: 0,
  max_combined_premium_usd: null as number | null,
  combined_stop_loss_usd: Number(user?.default_stop_loss?.value) || 50,
  combined_sl_unit: (user?.default_stop_loss?.unit as "usd" | "percent" | "points") || "percent",
  combined_take_profit_usd: Number(user?.default_take_profit?.value) || 50,
  combined_tp_unit: (user?.default_take_profit?.unit as "usd" | "percent" | "points") || "percent",
  trailing_sl_enabled: false,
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

function formatAlgoThreshold(value: number, unit: "usd" | "percent" | "points" | undefined) {
  if (unit === "percent") return `${value}%`;
  if (unit === "points") return `${value} pts`;
  return `$${value}`;
}

const THRESHOLD_FORMAT = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", signDisplay: "exceptZero", maximumFractionDigits: 4,
});

function cycleLots(cycle: AlgoTradeCycle) {
  const ce = cycle.call_lots ?? cycle.lots_per_leg;
  const pe = cycle.put_lots ?? cycle.lots_per_leg;
  return { ce, pe, label: ce === pe ? `${ce.toLocaleString("en-IN")} lots/leg` : `${ce.toLocaleString("en-IN")} CE / ${pe.toLocaleString("en-IN")} PE lots` };
}

/** Same maths as the engine's resolve_algo_sl_tp_usd: credit = each leg's premium x its lots x 0.001 contract value. */
function thresholdFromSettings(cycle: AlgoTradeCycle, value: number, unit: string | undefined) {
  const { ce, pe } = cycleLots(cycle);
  const lots = (ce + pe) / 2;
  if (unit === "percent") {
    const half = Number(cycle.entry_combined_premium_usd ?? 0) / 2;
    const entryPrice = (symbol: string) => {
      const fills = cycle.orders?.filter((o) => o.action?.toUpperCase() === "ENTRY" && o.symbol === symbol && o.price != null) ?? [];
      const size = fills.reduce((sum, o) => sum + Number(o.size ?? 0), 0);
      return size > 0 ? fills.reduce((sum, o) => sum + Number(o.price) * Number(o.size ?? 0), 0) / size : half;
    };
    const credit = (entryPrice(cycle.call_symbol) * ce + entryPrice(cycle.put_symbol) * pe) * 0.001;
    return credit > 0 ? Math.round(credit * value) / 100 : null;
  }
  if (unit === "points") return Math.round(value * lots * 0.001 * 100) / 100;
  return value;
}

function cycleThresholds(cycle: AlgoTradeCycle, masked: boolean, algo?: AlgoStrategy) {
  const snapshot = cycle.exit_thresholds;
  const reason = cycle.close_reason ?? "";
  const legacySl = reason.match(/hit hard stop-loss -\$(\d+(?:\.\d+)?)/i);
  const legacyTp = reason.match(/hit take-profit \+\$(\d+(?:\.\d+)?)/i);
  const legacyFloor = reason.match(/(trailing|breakeven) SL floor \$(-?\d+(?:\.\d+)?)/i);
  const format = (value: number | null) => value == null ? "Unavailable" : masked ? "••••••" : THRESHOLD_FORMAT.format(value);
  // Cycles opened before thresholds were recorded only name the rule that fired; estimate the other from current settings.
  const est = (value: number | null) => value == null ? "Unavailable" : `≈ ${format(value)}`;
  const estSl = algo ? thresholdFromSettings(cycle, algo.combined_stop_loss_usd, algo.combined_sl_unit) : null;
  const estTp = algo ? thresholdFromSettings(cycle, algo.combined_take_profit_usd, algo.combined_tp_unit) : null;
  const sl = snapshot?.stop_loss_usd ?? (legacySl ? -Number(legacySl[1]) : null);
  const tp = snapshot?.take_profit_usd ?? (legacyTp ? Number(legacyTp[1]) : null);
  return {
    sl: sl != null ? format(sl) : est(estSl != null ? -estSl : null),
    tp: tp != null ? format(tp) : est(estTp),
    estimated: (sl == null && estSl != null) || (tp == null && estTp != null),
    tpPaused: snapshot?.tp_enabled === false,
    protectedStop: snapshot?.protected_stop_usd != null || legacyFloor
      ? format(snapshot?.protected_stop_usd ?? Number(legacyFloor?.[2]))
      : null,
    protectedBy: legacyFloor ? (legacyFloor[1].toLowerCase() === "breakeven" ? "Breakeven" : "Trailing SL") : "Protected SL",
  };
}

function CycleExit({ cycle, masked }: { cycle: AlgoTradeCycle; masked: boolean }) {
  const label = cycleExitLabel(cycle);
  if (!label) return <span className="muted">—</span>;
  return <Pill dot={false} tone={label === "TP hit" ? "gain" : label.endsWith("SL hit") ? "loss" : "neutral"}
    reason={masked ? undefined : cycleReason(cycle)}>{label}</Pill>;
}

function CycleProtection({ cycle, masked, algo }: { cycle: AlgoTradeCycle; masked: boolean; algo?: AlgoStrategy }) {
  const { sl, tp, tpPaused, protectedStop, estimated } = cycleThresholds(cycle, masked, algo);
  return <div title={estimated ? "≈ estimated from the strategy's current SL/TP settings; this cycle predates recorded thresholds." : undefined}>
    <div>SL {sl}</div>
    {protectedStop && <div>Protected SL {protectedStop}</div>}
    <div>TP {tp}{tpPaused ? " (paused)" : ""}</div>
  </div>;
}

/** The exit rules in plain words, for the info pop-up and the history hover card. */
function algoRules(s: AlgoRules): [string, string][] {
  const ofTp = (value: number, unit?: "usd" | "percent") => formatAlgoThreshold(value, unit) + (unit === "percent" ? " of TP" : "");
  return [
    ["Stop loss", `−${formatAlgoThreshold(s.combined_stop_loss_usd, s.combined_sl_unit)}`],
    ["Take profit", `+${formatAlgoThreshold(s.combined_take_profit_usd, s.combined_tp_unit)}`],
    ["Trailing SL", s.trailing_sl_enabled
      ? `From ${ofTp(s.trailing_sl_activate_usd, s.trailing_activate_unit)}, trails ${formatAlgoThreshold(s.trailing_sl_offset_usd, s.trailing_offset_unit)}${s.trailing_offset_unit === "percent" ? " of peak" : ""}${s.disable_tp_on_trailing ? ", TP off" : ""}`
      : "Off"],
    ["Breakeven", s.breakeven_enabled
      ? `At ${ofTp(s.move_sl_to_breakeven_usd, s.breakeven_unit)}, +$${s.breakeven_buffer_usd} buffer`
      : "Off"],
  ];
}

/** Algo name in the history table; hover, focus or tap shows the settings this trade was opened with. */
function CycleAlgo({ cycle, masked }: { cycle: AlgoTradeCycle; masked: boolean }) {
  const s = cycle.entry_settings;
  const recorded = cycleThresholds(cycle, masked);
  const inUsd = (value: number, unit: string, sign: string) => {
    const usd = unit === "usd" ? null : thresholdFromSettings(cycle, value, unit);
    return usd == null || masked ? "" : ` (${sign}${fmtUsd(usd)})`;
  };
  const rows = s ? algoRules(s) : [["Stop loss", recorded.sl], ["Take profit", recorded.tp]];
  // The trade itself proves this rule was on, even when its settings were not saved.
  if (!s && recorded.protectedStop) rows.push([recorded.protectedBy, `On, stop moved to ${recorded.protectedStop}`]);
  if (s) {
    rows[0][1] += inUsd(s.combined_stop_loss_usd, s.combined_sl_unit, "−");
    rows[1][1] += inUsd(s.combined_take_profit_usd, s.combined_tp_unit, "+");
    rows.push(["Window", `${s.entry_time_ist} → ${s.exit_time_ist} IST`]);
  }
  const tip = useReasonTip(<span className="cycle-tip">
    <b>Settings at entry</b>
    {rows.map(([label, value]) => <span key={label}><i>{label}</i> <span>{value}</span></span>)}
    {!s && <small>{recorded.protectedStop ? "Its other settings" : "Trailing SL and breakeven settings"} were not saved for this trade.</small>}
  </span>, 230);
  return <strong className="has-reason" tabIndex={0} {...tip.props}>{cycle.algo_name}{tip.node}</strong>;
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

/** Sort picker for row lists (replaces the old sortable table headers): pick a column, flip the direction. */
function SortControl<K extends string>({ label, sort, onSort, options }: {
  label: string; sort: SortState<K> | null; onSort: (key: K) => void; options: { value: K; label: string }[];
}) {
  const asc = sort?.dir === "asc";
  return (
    <div className="algo-sort">
      <CustomSelect compact ariaLabel={label} value={sort?.key ?? ""} onChange={(v) => { if (v !== sort?.key) onSort(v as K); }} options={options} />
      <button
        type="button"
        className="icon-button"
        disabled={!sort}
        onClick={() => sort && onSort(sort.key)}
        aria-label={`${label}: ${asc ? "ascending" : "descending"}. Reverse order`}
        title={asc ? "Ascending" : "Descending"}
      >
        <Icon name="chevronDown" width="14" height="14" className={asc ? "is-flipped" : undefined} />
      </button>
    </div>
  );
}

function OpenToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="secondary btn-sm" aria-expanded={open} onClick={onToggle}>
      {open ? "Hide" : "Show"}<Icon name={open ? "chevronDown" : "chevronRight"} width="14" height="14" />
    </button>
  );
}

function logEventStyle(eventType: string): { icon: IconName; tone: Tone } {
  const e = eventType.toLowerCase();
  if (/emergency|error|fail|reject|stop_?loss|\bsl\b/.test(e)) return { icon: "warning", tone: "loss" };
  if (/entry|enter|open|executed|placed/.test(e)) return { icon: "zap", tone: "accent" };
  if (/exit|close|take_?profit|\btp\b/.test(e)) return { icon: "flag", tone: "gain" };
  if (/trail|breakeven/.test(e)) return { icon: "target", tone: "warn" };
  if (/activat|mode|pause/.test(e)) return { icon: "radio", tone: "info" };
  if (/skip|sideways|wait|check/.test(e)) return { icon: "clock", tone: "neutral" };
  return { icon: "activity", tone: "neutral" };
}

export default function AlgoTradePage({ onAction }: { onAction: (title: string, detail: string, to: string) => void }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [workspace, setWorkspace] = useState<"strategies" | "performance" | "activity">("strategies");
  const rawAsset = searchParams.get("asset");
  const assetTab: "all" | "btc" | "gold" = rawAsset === "btc" || rawAsset === "gold" ? rawAsset : "all";
  const qc = useQueryClient();
  const [hideBalances] = useBalanceVisibility();
  const fmtSignedUsd = (val: number | null | undefined, signed = false) => fmtUsd(val, signed, hideBalances);
  const profileQuery = useQuery({ queryKey: ["user-profile"], queryFn: getProfile, staleTime: 60_000, retry: false });
  const [form, setForm] = useState<AlgoPayload>(DEFAULT_FORM);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [editingAlgoId, setEditingAlgoId] = useState<number | null>(null);
  const [chainOpen, setChainOpen] = useState(false);
  const chainDialog = useRef<HTMLElement>(null);
  const closeChain = useCallback(() => setChainOpen(false), []);
  useDialogA11y(chainOpen, closeChain, chainDialog);
  useEffect(() => { closeChain(); }, [assetTab, closeChain]);
  const [chartAlgoFilter, setChartAlgoFilter] = useState<string>("");
  const [filters, setFilters] = useState(allPerformance);
  const summary = filterSummary(filters);
  // Algo ids belong to one asset: clear the choice whenever BTC / Gold / All changes (tabs or nav links).
  useEffect(() => setChartAlgoFilter(""), [assetTab]);
  const [selectedAlgo, setSelectedAlgo] = useState<AlgoStrategy | null>(null);
  const [infoAlgo, setInfoAlgo] = useState<AlgoStrategy | null>(null);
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
  const [showCycleSpot, setShowCycleSpot] = useState(true);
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
  const [actionError, setActionError] = useState<string | null>(null);
  const [builderError, setBuilderError] = useState<string | null>(null);
  const [autoNormalizeLots, setAutoNormalizeLots] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [logsOpen, setLogsOpen] = useState(false);
  const confirm = useConfirmDialog();

  const builderDialogRef = useRef<HTMLElement>(null);
  const detailDialogRef = useRef<HTMLElement>(null);
  const infoDialogRef = useRef<HTMLElement>(null);
  const cycleDialogRef = useRef<HTMLElement>(null);
  const askConfirm = confirm.ask;
  // The form as it was opened: closing asks first only when something differs from it.
  const openedForm = useRef("");
  const formChanged = JSON.stringify(form) !== openedForm.current;
  const closeBuilder = useCallback(() => {
    const close = () => {
      setBuilderOpen(false);
      setBuilderError(null);
    };
    if (!formChanged) return close();
    askConfirm({
      tone: "warning",
      icon: "warning",
      badge: editingAlgoId != null ? "UNSAVED CHANGES" : "DISCARD STRATEGY",
      title: editingAlgoId != null ? "Discard unsaved changes?" : "Cancel creating strategy?",
      description: "Your changes in this form have not been saved and will be lost if you close now.",
      confirmLabel: "Discard & Close",
      cancelLabel: "Keep editing",
      onConfirm: close,
    });
  }, [askConfirm, editingAlgoId, formChanged]);
  const closeSelectedAlgo = useCallback(() => setSelectedAlgo(null), []);
  const closeViewCycle = useCallback(() => setSelectedCycle(null), []);

  useDialogA11y(builderOpen && !selectedAlgo && !viewCycle && !confirm.isOpen, closeBuilder, builderDialogRef);
  useDialogA11y(Boolean(selectedAlgo) && !viewCycle && !confirm.isOpen, closeSelectedAlgo, detailDialogRef);
  useDialogA11y(Boolean(infoAlgo) && !confirm.isOpen, () => setInfoAlgo(null), infoDialogRef);
  useDialogA11y(Boolean(viewCycle) && !confirm.isOpen, closeViewCycle, cycleDialogRef);

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  function openBuilder(next: typeof form) {
    openedForm.current = JSON.stringify(next);
    setAutoNormalizeLots(next.sizing_mode === "auto_pct" ? Boolean(next.normalize_lots_enabled) : false);
    setForm(next);
    setBuilderOpen(true);
  }

  function openCreateModal() {
    setEditingAlgoId(null);
    setBuilderError(null);
    openBuilder(defaultFormFor(assetTab === "gold" ? "XAUT" : "BTC", profileQuery.data));
  }

  function startEdit(a: AlgoStrategy) {
    setEditingAlgoId(a.id);
    setSelectedAlgo(null);
    setInfoAlgo(null);
    setBuilderError(null);
    openBuilder(payloadFromStrategy(a));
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
    staleTime: 1_000,
    refetchInterval: builderOpen ? 2_000 : false,
    refetchIntervalInBackground: false,
    retry: 1,
  });

  const marginQuery = useQuery({
    queryKey: ["algo-available-margin"],
    queryFn: () => getAvailableMargin(),
    enabled: builderOpen && form.execution_mode === "live",
    staleTime: 10_000,
    refetchInterval: builderOpen && form.execution_mode === "live" ? 15_000 : false,
    refetchIntervalInBackground: false,
    retry: 1,
  });

  function invalidate() {
    void qc.invalidateQueries({ queryKey: ["algo-strategies"] });
    void qc.invalidateQueries({ queryKey: ["dashboard-summary"] });
    void qc.invalidateQueries({ queryKey: ["portfolio-active"] });
    void qc.invalidateQueries({ queryKey: ["algo-cycle-timeline"] });
  }

  const saveMut = useMutation({
    mutationFn: () => {
      const payload = { ...form, exit_next_day: form.exit_time_ist <= form.entry_time_ist };
      return editingAlgoId != null ? updateAlgo(editingAlgoId, payload) : createAlgo(payload);
    },
    onSuccess: (saved) => {
      const wasEdit = editingAlgoId != null;
      setActionError(null);
      onAction(wasEdit ? "Algo updated" : "Algo saved", saved.name, `/algo-trade?asset=${saved.symbol === "XAUT" ? "gold" : "btc"}`);
      setForm(defaultFormFor(assetTab === "gold" ? "XAUT" : "BTC", profileQuery.data));
      setEditingAlgoId(null);
      setBuilderOpen(false);
      invalidate();
    },
    onError: (err) => setBuilderError(requestError(err, "Could not save algo.")),
  });

  const deleteMut = useMutation({
    mutationFn: (id: number) => deleteAlgo(id),
    onSuccess: () => {
      setActionError(null);
      setSelectedAlgo(null);
      setInfoAlgo(null);
      onAction("Algo deleted", "Strategy removed.", "/algo-trade");
      invalidate();
    },
    onError: (err) => setActionError(requestError(err, "Could not delete algo.")),
  });

  const toggleMut = useMutation({
    mutationFn: (id: number) => toggleAlgo(id),
    onSuccess: (updated) => {
      setActionError(null);
      onAction(updated.is_active ? "Algo activated" : "Algo deactivated", updated.name, "/algo-trade");
      invalidate();
    },
    onError: (err) => setActionError(requestError(err, "Could not toggle algo.")),
  });

  const evalMut = useMutation({
    mutationFn: (id: number) => evaluateAlgoNow(id),
    onSuccess: (res) => {
      setActionError(null);
      onAction(res.algo.name, res.evaluation.message, "/algo-trade");
      invalidate();
    },
    onError: (err) => setActionError(requestError(err, "Evaluation failed.")),
  });

  const closeCycleMut = useMutation({
    mutationFn: closeAlgoCycle,
    onSuccess: result => {
      setActionError(["error", "exit_failed"].includes(result.evaluation.status) ? result.evaluation.message : null);
      onAction(result.algo.name, result.evaluation.message, "/algo-trade");
      invalidate();
    },
    onError: error => {
      setActionError(requestError(error, "Could not close this cycle."));
      invalidate();
    },
  });

  function askCloseCycle(cycle: AlgoTradeCycle) {
    confirm.ask({
      tone: "danger",
      icon: "warning",
      title: "Close this algo cycle?",
      description: cycle.mode === "live"
        ? "Submit reduce-only market orders for this cycle’s remaining live legs. Final P&L will be reconciled from Delta fills."
        : "Close this paper cycle using current market quotes and estimated fees.",
      details: [{ label: "Algo", value: cycle.algo_name }, {label: "Mode", value: cycle.mode === "live" ? "Live" : "Paper"}],
      confirmLabel: "Close trade",
      onConfirm: () => closeCycleMut.mutateAsync(cycle.id),
    });
  }

  const [rename, setRename] = useState<{id: number; name: string} | null>(null);
  const renameMut = useMutation({
    mutationFn: ({id,name}: {id:number; name:string}) => renameAlgo(id, name.trim()),
    onSuccess: () => { setRename(null); setActionError(null); invalidate(); },
    onError: err => setActionError(requestError(err, "Could not rename strategy.")),
  });

  function payloadFromStrategy(a: AlgoStrategy, nameOverride?: string): AlgoPayload {
    return {
      name: nameOverride ?? a.name,
      strategy_type: a.strategy_type,
      execution_mode: a.execution_mode,
      symbol: a.symbol,
      expiry_mode: a.expiry_mode,
      call_moneyness: a.call_moneyness ?? "atm",
      put_moneyness: a.put_moneyness ?? "atm",
      entry_time_ist: a.entry_time_ist,
      exit_time_ist: a.exit_time_ist,
      exit_next_day: a.exit_time_ist <= a.entry_time_ist,
      active_days: a.active_days,
      lots_per_leg: a.lots_per_leg,
      sizing_mode: a.sizing_mode ?? (a.normalize_lots_enabled ? "balanced" : "fixed"),
      capital_allocation_pct: a.capital_allocation_pct ?? 75,
      margin_buffer_pct: a.margin_buffer_pct ?? 5,
      virtual_capital_usd: a.virtual_capital_usd ?? 1000,
      capital_ceiling_usd: a.capital_ceiling_usd ?? null,
      max_total_lots: a.max_total_lots ?? null,
      max_sl_risk_pct: a.max_sl_risk_pct ?? null,
      clamp_to_bid_depth: Boolean(a.clamp_to_bid_depth),
      normalize_lots_enabled: a.normalize_lots_enabled ?? false,
      total_lots: a.total_lots ?? a.lots_per_leg * 2,
      normalize_price_source: a.normalize_price_source ?? "mark",
      leverage: a.leverage ?? 100,
      max_leverage_cap: a.max_leverage_cap ?? null,
      sideways_filter_enabled: a.sideways_filter_enabled,
      max_spot_move_pct: a.max_spot_move_pct,
      prem_diff_filter_enabled: Boolean(a.prem_diff_filter_enabled),
      max_prem_diff_pct: a.max_prem_diff_pct ?? 10,
      prem_diff_scan_before_minutes: a.prem_diff_scan_before_minutes ?? 30,
      prem_diff_enter_on_timeout: Boolean(a.prem_diff_enter_on_timeout),
      prem_diff_price_source: a.prem_diff_price_source ?? "mark",
      combined_prem_filter_enabled: Boolean(a.combined_prem_filter_enabled || a.min_combined_premium_usd > 0 || (a.max_combined_premium_usd ?? 0) > 0),
      min_combined_premium_usd: a.min_combined_premium_usd,
      max_combined_premium_usd: a.max_combined_premium_usd ?? null,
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

  function startDuplicate(a: AlgoStrategy) {
    setEditingAlgoId(null);
    setSelectedAlgo(null);
    openBuilder(payloadFromStrategy(a, `${a.name} (Copy)`));
    setBuilderError(null);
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

  const [modeFilter, setModeFilter] = useState<"all" | "live" | "paper">("all");
  const allAlgos = algosQuery.data?.algos ?? [];
  const assetAlgos = useMemo(() => allAlgos.filter((a) => matchAsset(a.symbol)), [allAlgos, matchAsset]);
  const algos = useMemo(
    () => assetAlgos.filter((a) => modeFilter === "all" || a.execution_mode === modeFilter),
    [assetAlgos, modeFilter],
  );
  const cycles = useMemo(
    () => (algosQuery.data?.cycles ?? []).filter((c) =>
      matchAsset(c.symbol ?? (c.call_symbol?.includes("-XAUT-") ? "XAUT" : "BTC")) &&
      (modeFilter === "all" || c.mode === modeFilter),
    ),
    [algosQuery.data?.cycles, matchAsset, modeFilter],
  );
  const mainChartRaw = useMemo(() => {
    const filtered = (algosQuery.data?.main_chart ?? [])
      .filter((pt) => matchAsset(pt.symbol) && (modeFilter === "all" || pt.mode === modeFilter))
      .slice()
      .sort((a, b) => (Date.parse(a.time) || 0) - (Date.parse(b.time) || 0) || a.cycle_id - b.cycle_id);
    if (assetTab === "all" && modeFilter === "all") return filtered;
    let running = 0;
    return filtered.map((pt) => {
      running = Number((running + (pt.pnl_usd || 0)).toFixed(2));
      return { ...pt, cumulative_pnl_usd: running };
    });
  }, [algosQuery.data?.main_chart, assetTab, matchAsset, modeFilter]);
  const logs = useMemo(
    () => (algosQuery.data?.logs ?? []).filter((l) => matchAsset(l.symbol) && (modeFilter === "all" || l.mode === modeFilter)),
    [algosQuery.data?.logs, matchAsset, modeFilter],
  );
  // Use the complete cycle history, including the historical execution mode, for every metric.
  const today = istDate(nowTick);
  const mainChartFiltered = useMemo(() => filterPerformance(mainChartRaw, chartAlgoFilter, filters, today),
    [mainChartRaw, chartAlgoFilter, filters, today]);
  const perf = useMemo(() => {
    const pts = mainChartFiltered;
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
  }, [mainChartFiltered]);

  const [algoSearch, setAlgoSearch] = useState("");
  const matchingAlgos = algos.filter(algo => [algo.name, algo.symbol, algo.execution_mode, algo.last_status].join(" ").toLowerCase().includes(algoSearch.trim().toLowerCase()));
  const algosTable = useTableData(matchingAlgos, {
    // Last created or edited first (LIFO); id breaks ties so equal timestamps stay stable.
    defaultSort: { key: "recent", dir: "desc" },
    accessors: { recent: (a) => `${a.edited_at ?? a.created_at ?? ""}#${String(a.id).padStart(10, "0")}` },
  });

  const filteredCycles = filterPerformance(cycles.map(c => ({...c, time: c.exit_time_utc || c.entry_time_utc || "", pnl_usd: c.net_pnl_usd})), chartAlgoFilter, filters, today);
  const cyclesTable = useTableData(filteredCycles, {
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
  const activeInfoAlgo = useMemo(
    () => (infoAlgo ? algos.find((a) => a.id === infoAlgo.id) ?? infoAlgo : null),
    [algos, infoAlgo],
  );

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
      asset: assetTab, filters: { ...filters, timezone: "Asia/Kolkata" }, selectedAlgo: chartAlgoFilter,
      performance: perf,
      saved_algos: algos.slice(0, 6).map((a) => ({
        name: a.name,
        mode: a.execution_mode,
        active: a.is_active,
        entry_ist: a.entry_time_ist,
        exit_ist: a.exit_time_ist,
        lots: a.lots_per_leg,
        leverage: a.leverage,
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
    [algos, cycles, assetTab, perf, filters, chartAlgoFilter],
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
              const sizingMode = form.sizing_mode ?? (form.normalize_lots_enabled ? "balanced" : "fixed");
              const totalQty = form.total_lots ?? form.lots_per_leg * 2;
              if (sizingMode === "balanced" && totalQty < 2) {
                setBuilderError("Total lots must be at least 2: one CE and one PE.");
                return;
              }
              if (sizingMode === "fixed" && form.lots_per_leg < 1) {
                setBuilderError("Lots per leg must be at least 1.");
                return;
              }
              if (sizingMode === "auto_pct") {
                const pct = form.capital_allocation_pct ?? 0;
                const buf = form.margin_buffer_pct ?? 5;
                if (pct < 1 || pct > 100) {
                  setBuilderError("Capital allocation must be between 1% and 100%.");
                  return;
                }
                if (buf < 0 || buf > 50) {
                  setBuilderError("Margin buffer must be between 0% and 50%.");
                  return;
                }
                if (form.execution_mode === "paper" && (!form.virtual_capital_usd || form.virtual_capital_usd <= 0)) {
                  setBuilderError("Enter a virtual balance greater than $0 for Paper auto sizing.");
                  return;
                }
                if (form.max_total_lots != null && form.max_total_lots < 2) {
                  setBuilderError("Max total lots cap must be at least 2, or leave blank.");
                  return;
                }
                if (form.max_sl_risk_pct != null && (form.max_sl_risk_pct <= 0 || form.max_sl_risk_pct > 100)) {
                  setBuilderError("Max SL risk % must be between 1% and 100%, or leave blank.");
                  return;
                }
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
              const isLive = form.execution_mode === "live";
              const slLabel = form.combined_sl_unit === "percent" ? `${form.combined_stop_loss_usd}%` : form.combined_sl_unit === "points" ? `${form.combined_stop_loss_usd} pts` : `$${form.combined_stop_loss_usd}`;
              const tpLabel = form.combined_tp_unit === "percent" ? `${form.combined_take_profit_usd}%` : form.combined_tp_unit === "points" ? `${form.combined_take_profit_usd} pts` : `$${form.combined_take_profit_usd}`;
              if (isLive) {
                confirm.ask({
                  tone: "danger",
                  icon: "zap",
                  badge: "LIVE STRATEGY",
                  title: editingAlgoId != null ? `Update live strategy "${form.name}"?` : 'Create live strategy "' + form.name + '"?',
                  description: "Active live strategies can submit real-money orders on Delta Exchange under your account permission.",
                  details: [
                    { label: "Asset / Type", value: `${form.symbol} ${formatMoneyness(form.call_moneyness)} CE / ${formatMoneyness(form.put_moneyness)} PE` },
                    { label: "Mode", value: form.execution_mode.toUpperCase(), tone: "loss" },
                    { label: "Window (IST)", value: `${form.entry_time_ist} -> ${form.exit_time_ist}${form.exit_next_day ? " (+1d)" : ""}` },
                    { label: "Size / Risk", value: `${sizingMode === "auto_pct" ? `Auto ${form.capital_allocation_pct ?? 75}% (buf ${form.margin_buffer_pct ?? 5}% + fees)` : sizingMode === "balanced" ? `${form.total_lots ?? form.lots_per_leg * 2} total (balanced)` : `${form.lots_per_leg} lots/leg`} · -${slLabel} / +${tpLabel}` },
                  ],
                  note: "Orders will only fire automatically if topbar header trading mode is LIVE TRADING ON.",
                  confirmLabel: editingAlgoId != null ? "Update Strategy" : "Create Strategy",
                  onConfirm: () => saveMut.mutate(),
                });
                return;
              }
              saveMut.mutate();
            }}
          >
            <div className="algo-form-section">
              <h3>1. Identity &amp; Schedule (IST)</h3>
              <div className="algo-form-grid">
                <label>
                  Underlying Asset
                  <CustomSelect
                    ariaLabel="Underlying option asset"
                    value={form.symbol}
                    onChange={(v) => {
                      const nextSym = v as "BTC" | "XAUT";
                        setForm((prev) => ({
                          ...defaultFormFor(nextSym, profileQuery.data),
                          execution_mode: prev.execution_mode,
                          max_leverage_cap: prev.max_leverage_cap,
                        }));
                    }}
                    options={[
                      { value: "BTC", label: "BTC Options (17:30 IST exp)" },
                      { value: "XAUT", label: "Gold options (21:30 IST expiry)" },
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
                    placeholder={form.symbol === "XAUT" ? "e.g. Sideways Gold Straddle" : "e.g. Night Sideways BTC Straddle"}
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
                      { value: "daily", label: "Nearest expiry" },
                      { value: "next_day", label: "Next-day expiry" },
                      { value: "weekly", label: "Weekly" },
                    ]}
                  />
                </label>
                <div className="algo-leg-field">
                  <span className="algo-leg-label">Entry Time (IST)</span>
                  <CustomTimePicker ariaLabel="Entry Time (IST)" required value={form.entry_time_ist}
                    onChange={value=>setForm({ ...form, entry_time_ist: value, exit_next_day: form.exit_time_ist <= value })}/>
                </div>
                <div className="algo-leg-field">
                  <span className="algo-leg-label">Exit Time (IST)</span>
                  <CustomTimePicker ariaLabel="Exit Time (IST)" required value={form.exit_time_ist}
                    onChange={value=>setForm({ ...form, exit_time_ist: value, exit_next_day: value <= form.entry_time_ist })}/>
                </div>
                {(["call", "put"] as const).map((leg) => {
                  const isCall = leg === "call";
                  const field = isCall ? "call_moneyness" : "put_moneyness";
                  const legLabel = isCall ? "Call leg" : "Put leg";
                  const normalizedVal = normalizeMoneyness(form[field]);
                  const p = modalPreviewQuery.data;
                  const activeLeg = resolveLegFromChain(p?.chain, p?.atm?.strike, p?.spot_usd, normalizedVal, isCall);
                  return (
                    <div key={leg} className="algo-leg-field">
                      <span className="algo-leg-label">{legLabel}</span>
                      <CustomSelect
                        ariaLabel={legLabel}
                        value={normalizedVal}
                        onChange={(v) => setForm({ ...form, [field]: v })}
                        options={buildLegMoneynessOptions(isCall, p, normalizedVal)}
                      />
                      <small className="muted" style={{ fontVariantNumeric: "tabular-nums" }}>
                        {p?.atm ? formatLegLivePrice(activeLeg) : "Loading live price…"}
                      </small>
                    </div>
                  );
                })}
                <div className="hint">Exit {form.exit_time_ist <= form.entry_time_ist ? "next day" : "same day"} at {form.exit_time_ist} IST, or earlier at contract expiry.</div>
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
              <h3>2. Position Sizing</h3>
              {(() => {
                const sizingMode = form.sizing_mode ?? (form.normalize_lots_enabled ? "balanced" : "fixed");
                const previewData = modalPreviewQuery.data;
                const resolvedCe = resolveLegFromChain(previewData?.chain, previewData?.atm?.strike, previewData?.spot_usd, form.call_moneyness, true);
                const resolvedPe = resolveLegFromChain(previewData?.chain, previewData?.atm?.strike, previewData?.spot_usd, form.put_moneyness, false);
                const ceMark = resolvedCe?.mark_price ?? previewData?.atm?.call?.mark_price ?? 0;
                const peMark = resolvedPe?.mark_price ?? previewData?.atm?.put?.mark_price ?? 0;
                const cvCe = resolvedCe?.contract_value ?? previewData?.atm?.call?.contract_value ?? 0.001;
                const cvPe = resolvedPe?.contract_value ?? previewData?.atm?.put?.contract_value ?? cvCe;
                const spot = previewData?.spot_usd ?? 0;
                const rawCeLev = resolvedCe?.max_leverage ?? previewData?.atm?.max_leverage_call ?? 100;
                const rawPeLev = resolvedPe?.max_leverage ?? previewData?.atm?.max_leverage_put ?? 100;
                const capLev = form.max_leverage_cap ?? null;
                const effCeLev = capLev && capLev > 0 ? Math.min(rawCeLev, capLev) : rawCeLev;
                const effPeLev = capLev && capLev > 0 ? Math.min(rawPeLev, capLev) : rawPeLev;
                const total = form.total_lots ?? form.lots_per_leg * 2;
                const split = splitTotalLots(total, ceMark, peMark);
                const capitalBasis = form.execution_mode === "live"
                  ? (marginQuery.data?.available_margin_usd ?? 0)
                  : (form.virtual_capital_usd ?? 1000);
                const autoCalc = sizingMode === "auto_pct"
                  ? previewAutoStraddleLots({
                      capitalUsd: capitalBasis,
                      capitalPct: form.capital_allocation_pct ?? 75,
                      bufferPct: form.margin_buffer_pct ?? 5,
                      spot,
                      ceMark,
                      peMark,
                      ceLev: effCeLev,
                      peLev: effPeLev,
                      contractValueCe: cvCe,
                      contractValuePe: cvPe,
                      normalizeEqualPremium: Boolean(form.normalize_lots_enabled),
                      capitalCeilingUsd: form.execution_mode === "live" ? form.capital_ceiling_usd : null,
                      maxTotalLots: form.max_total_lots,
                      slValue: form.combined_stop_loss_usd,
                      slUnit: form.combined_sl_unit,
                      maxSlRiskPct: form.max_sl_risk_pct,
                    })
                  : null;
                const setSizingMode = (next: "fixed" | "balanced" | "auto_pct") => {
                  const baseLots = Math.max(1, form.lots_per_leg || defaultLots(form.symbol));
                  const baseTotal = Math.max(2, form.total_lots ?? baseLots * 2);
                  setForm({
                    ...form,
                    sizing_mode: next,
                    normalize_lots_enabled: next === "balanced" ? true : next === "fixed" ? false : autoNormalizeLots,
                    total_lots: baseTotal,
                    lots_per_leg: next === "balanced" ? Math.max(1, Math.round(baseTotal / 2)) : baseLots,
                  });
                };

                return (
                  <div className="algo-subcard">
                    <div className="sizing-mode-bar" role="tablist" aria-label="Position sizing mode">
                      <button type="button" role="tab" aria-selected={sizingMode === "fixed"} className={sizingMode === "fixed" ? "is-active" : ""} onClick={() => setSizingMode("fixed")}>
                        Fixed (per leg)
                      </button>
                      <button type="button" role="tab" aria-selected={sizingMode === "balanced"} className={sizingMode === "balanced" ? "is-active" : ""} onClick={() => setSizingMode("balanced")}>
                        Balanced (total lots)
                      </button>
                      <button type="button" role="tab" aria-selected={sizingMode === "auto_pct"} className={sizingMode === "auto_pct" ? "is-active" : ""} onClick={() => setSizingMode("auto_pct")}>
                        Auto (% of capital)
                      </button>
                    </div>

                    {sizingMode === "fixed" && (
                      <div className="algo-form-grid-2">
                        <label>
                          Lots per Leg (CE &amp; PE)
                          <input
                            type="number"
                            min="1"
                            step="1"
                            required
                            value={shownNumber(form.lots_per_leg)}
                            onChange={(e) => setForm({ ...form, lots_per_leg: readNumber(e), total_lots: (readNumber(e) || 1) * 2 })}
                          />
                        </label>
                        <div style={{ display: "grid", alignContent: "end" }}>
                          <small className="muted" style={{ fontVariantNumeric: "tabular-nums" }}>
                            Equal quantity per leg · Leverage: <strong>{capLev ? `${effCeLev}× (Profile cap)` : `Auto · ${effCeLev === effPeLev ? `${effCeLev}×` : `${effCeLev}/${effPeLev}×`} Delta max`}</strong>
                          </small>
                        </div>
                      </div>
                    )}

                    {sizingMode === "balanced" && (
                      <div style={{ display: "grid", gap: "8px" }}>
                        <div className="algo-form-grid-2">
                          <label>
                            Total Lots (CE + PE)
                            <input
                              type="number"
                              min="2"
                              step="1"
                              required
                              value={shownNumber(total)}
                              onChange={(e) => {
                                const nextTotal = readNumber(e);
                                setForm({
                                  ...form,
                                  total_lots: nextTotal,
                                  lots_per_leg: Math.max(1, Math.round((nextTotal || 2) / 2)),
                                });
                              }}
                            />
                          </label>
                          <div style={{ display: "grid", alignContent: "end" }}>
                            <small className="muted" style={{ fontVariantNumeric: "tabular-nums" }}>
                              Equal-premium mark split · Leverage: <strong>{capLev ? `${effCeLev}× (Profile cap)` : `Auto · ${effCeLev === effPeLev ? `${effCeLev}×` : `${effCeLev}/${effPeLev}×`} Delta max`}</strong>
                            </small>
                          </div>
                        </div>
                        <small className="muted" style={{ fontVariantNumeric: "tabular-nums" }}>
                          {split ? (
                            <>
                              Approx split (mark): <strong>{split.ce.toLocaleString("en-IN")} CE</strong> ({(split.ce * cvCe).toFixed(3)} {form.symbol} · ${(split.ce * cvCe * ceMark).toFixed(2)}) ·{" "}
                              <strong>{split.pe.toLocaleString("en-IN")} PE</strong> ({(split.pe * cvPe).toFixed(3)} {form.symbol} · ${(split.pe * cvPe * peMark).toFixed(2)})
                            </>
                          ) : (
                            "Live CE / PE lot split is calculated at entry using Delta Exchange mark prices."
                          )}
                        </small>
                      </div>
                    )}

                    {sizingMode === "auto_pct" && (
                      <div style={{ display: "grid", gap: "10px" }}>
                        <div className="sizing-pct-row">
                          <div className="sizing-pct-chips" role="group" aria-label="Capital percentage presets">
                            {[25, 50, 75, 100].map((pct) => (
                              <button
                                key={pct}
                                type="button"
                                className={Math.round(form.capital_allocation_pct ?? 75) === pct ? "is-active" : ""}
                                onClick={() => setForm({ ...form, capital_allocation_pct: pct })}
                              >
                                {pct}%
                              </button>
                            ))}
                          </div>
                          <label style={{ width: "92px", flex: "0 0 92px" }}>
                            <input
                              type="number"
                              min="1"
                              max="100"
                              step="1"
                              aria-label="Custom capital percentage"
                              value={shownNumber(form.capital_allocation_pct ?? 75)}
                              onChange={(e) => setForm({ ...form, capital_allocation_pct: readNumber(e) })}
                            />
                          </label>
                        </div>

                        <div className="algo-form-grid-2">
                          {form.execution_mode === "paper" ? (
                            <label>
                              Virtual Balance (USD)
                              <input
                                type="number"
                                min="1"
                                step="any"
                                required
                                value={shownNumber(form.virtual_capital_usd ?? 1000)}
                                onChange={(e) => setForm({ ...form, virtual_capital_usd: readNumber(e) })}
                              />
                            </label>
                          ) : (
                            <label>
                              Capital Ceiling (USD, optional)
                              <input
                                type="number"
                                min="1"
                                step="any"
                                placeholder={marginQuery.data?.available_margin_usd != null ? `Using live $${marginQuery.data.available_margin_usd.toFixed(2)}` : "No ceiling"}
                                value={form.capital_ceiling_usd == null ? "" : shownNumber(form.capital_ceiling_usd)}
                                onChange={(e) =>
                                  setForm({
                                    ...form,
                                    capital_ceiling_usd: e.target.value.trim() === "" ? null : Number(e.target.value),
                                  })
                                }
                              />
                            </label>
                          )}
                          <label title="Kept free even at 100% allocation, on top of round-trip taker fees incl. 18% GST.">
                            Margin Buffer (%)
                            <input
                              type="number"
                              min="0"
                              max="50"
                              step="0.5"
                              required
                              value={shownNumber(form.margin_buffer_pct ?? 5)}
                              onChange={(e) => setForm({ ...form, margin_buffer_pct: readNumber(e) })}
                            />
                          </label>
                        </div>

                        <div className="algo-form-grid-2">
                          <label>
                            Max Total Lots Cap (optional)
                            <input
                              type="number"
                              min="2"
                              step="1"
                              placeholder="No cap"
                              value={form.max_total_lots == null ? "" : shownNumber(form.max_total_lots)}
                              onChange={(e) =>
                                setForm({
                                  ...form,
                                  max_total_lots: e.target.value.trim() === "" ? null : Number(e.target.value),
                                })
                              }
                            />
                          </label>
                          <label title="Caps calculated lots so estimated combined SL loss stays within this % of capital.">
                            Max SL Risk % (optional)
                            <input
                              type="number"
                              min="1"
                              max="100"
                              step="1"
                              placeholder="No cap"
                              value={form.max_sl_risk_pct == null ? "" : shownNumber(form.max_sl_risk_pct)}
                              onChange={(e) =>
                                setForm({
                                  ...form,
                                  max_sl_risk_pct: e.target.value.trim() === "" ? null : Number(e.target.value),
                                })
                              }
                            />
                          </label>
                        </div>

                        <div className="algo-toggle-row">
                          <label className="algo-toggle-check">
                            <input
                              type="checkbox"
                              checked={autoNormalizeLots}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setAutoNormalizeLots(checked);
                                setForm({ ...form, normalize_lots_enabled: checked });
                              }}
                            />
                            <span>Equal-premium CE/PE split (Normalize lots)</span>
                          </label>
                          <small className="muted">Splits calculated lots using live mark prices; checked on combined premium.</small>
                        </div>

                        <div className="algo-toggle-row">
                          <label className="algo-toggle-check">
                            <input
                              type="checkbox"
                              checked={Boolean(form.clamp_to_bid_depth)}
                              onChange={(e) => setForm({ ...form, clamp_to_bid_depth: e.target.checked })}
                            />
                            <span>Clamp lots to L2 bid depth if thinner</span>
                          </label>
                          <small className="muted">Unchecked = retry / skip if book cannot fill full calculated size.</small>
                        </div>

                        {autoCalc && (
                          <>
                            <div className="sizing-preview-grid">
                              <div>
                                <small>{form.execution_mode === "live" ? "Available Margin" : "Virtual Balance"}</small>
                                <strong>
                                  {form.execution_mode === "live" && marginQuery.data?.available_margin_usd == null
                                    ? (marginQuery.isLoading ? "Loading…" : "Key required")
                                    : `$${autoCalc.effectiveCapitalUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                                </strong>
                              </div>
                              <div>
                                <small>Leverage</small>
                                <strong>{effCeLev === effPeLev ? `${effCeLev}×` : `${effCeLev}/${effPeLev}×`}{capLev ? " cap" : " max"}</strong>
                              </div>
                              <div>
                                <small>Est. Lots (floor)</small>
                                <strong>{autoCalc.ceLots.toLocaleString("en-US")} CE / {autoCalc.peLots.toLocaleString("en-US")} PE</strong>
                              </div>
                              <div>
                                <small>Combined Credit</small>
                                <strong>${autoCalc.combinedCreditUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                              </div>
                              <div>
                                <small>Margin + RT Fees</small>
                                <strong>${autoCalc.estTotalReqUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                              </div>
                              <div>
                                <small>Buffer Kept Free</small>
                                <strong>${autoCalc.bufferReservedUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ({form.margin_buffer_pct ?? 5}%)</strong>
                              </div>
                            </div>
                            {autoCalc.cappedBy.length > 0 && (
                              <small className="muted">Active protection cap: <strong>{autoCalc.cappedBy.join(", ")}</strong></small>
                            )}
                            {autoCalc.warnings.map((w, i) => (
                              <Notice key={i} kind="info">{w}</Notice>
                            ))}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            <div className="algo-form-section">
              <h3>3. Entry Filters</h3>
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
                </div>
              </div>
              <div className={form.combined_prem_filter_enabled ? "algo-subcard" : "algo-subcard is-disabled"} style={{ marginTop: "12px" }}>
                <div className="algo-toggle-row">
                  <label className="algo-toggle-check">
                    <input
                      type="checkbox"
                      checked={Boolean(form.combined_prem_filter_enabled)}
                      onChange={(e) => setForm({ ...form, combined_prem_filter_enabled: e.target.checked })}
                    />
                    <span>Combined Premium Filter</span>
                  </label>
                  <small className="muted">
                    {form.combined_prem_filter_enabled && ((form.max_combined_premium_usd ?? 0) > 0 || form.min_combined_premium_usd > 0)
                      ? `Only enters when CE + PE mark is ${[
                          form.min_combined_premium_usd > 0 && `≥ $${form.min_combined_premium_usd}`,
                          (form.max_combined_premium_usd ?? 0) > 0 && `< $${form.max_combined_premium_usd}`,
                        ].filter(Boolean).join(" and ")}`
                      : "Skips entry if combined CE + PE mark is outside your bounds"}
                  </small>
                </div>
                <div className="algo-form-grid-2">
                  <label>
                    Max Combined Premium (USD)
                    <input
                      type="number"
                      min="0.01"
                      step="5"
                      placeholder="e.g. 200"
                      value={form.max_combined_premium_usd == null ? "" : shownNumber(form.max_combined_premium_usd)}
                      disabled={!form.combined_prem_filter_enabled}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          max_combined_premium_usd: e.target.value.trim() === "" ? null : Number(e.target.value),
                        })
                      }
                    />
                  </label>
                  <label>
                    Min Combined Premium (USD)
                    <input
                      type="number"
                      min="0"
                      step="5"
                      value={shownNumber(form.min_combined_premium_usd)}
                      disabled={!form.combined_prem_filter_enabled}
                      onChange={(e) => setForm({ ...form, min_combined_premium_usd: readNumber(e) })}
                    />
                  </label>
                </div>
              </div>
              <div className={form.prem_diff_filter_enabled ? "algo-subcard" : "algo-subcard is-disabled"} style={{ marginTop: "12px" }}>
                <div className="algo-toggle-row">
                  <label className="algo-toggle-check">
                    <input
                      type="checkbox"
                      checked={Boolean(form.prem_diff_filter_enabled)}
                      onChange={(e) => setForm({ ...form, prem_diff_filter_enabled: e.target.checked })}
                    />
                    <span>Leg Premium Balance Filter (5s Scan Before Entry)</span>
                  </label>
                  <small className="muted">
                    Scans Call &amp; Put every 5s starting {form.prem_diff_scan_before_minutes ?? 30}m before {form.entry_time_ist} IST; enters as soon as |CE − PE| / min(CE, PE) ≤ {form.max_prem_diff_pct ?? 10}%.
                  </small>
                </div>
                <div className="algo-form-grid-2">
                  <label>
                    Max Leg Difference (%)
                    <input
                      type="number"
                      min="0.5"
                      max="100"
                      step="0.5"
                      required
                      value={shownNumber(form.max_prem_diff_pct ?? 10)}
                      disabled={!form.prem_diff_filter_enabled}
                      onChange={(e) => setForm({ ...form, max_prem_diff_pct: readNumber(e) })}
                    />
                  </label>
                  <label>
                    Scan Window Before Entry (min)
                    <input
                      type="number"
                      min="0"
                      max="180"
                      step="1"
                      required
                      value={shownNumber(form.prem_diff_scan_before_minutes ?? 30)}
                      disabled={!form.prem_diff_filter_enabled}
                      onChange={(e) => setForm({ ...form, prem_diff_scan_before_minutes: readNumber(e) })}
                    />
                  </label>
                  <label>
                    Price Basis
                    <CustomSelect
                      ariaLabel="Price Basis"
                      value={form.prem_diff_price_source ?? "mark"}
                      disabled={!form.prem_diff_filter_enabled}
                      onChange={(val) => setForm({ ...form, prem_diff_price_source: val as "mark" | "bid" })}
                      options={[
                        { value: "mark", label: "Mark price" },
                        { value: "bid", label: "Best bid (realizable)" },
                      ]}
                    />
                  </label>
                </div>
                <div className="algo-toggle-row" style={{ marginTop: "10px" }}>
                  <label className="algo-toggle-check">
                    <input
                      type="checkbox"
                      checked={Boolean(form.prem_diff_enter_on_timeout)}
                      disabled={!form.prem_diff_filter_enabled}
                      onChange={(e) => setForm({ ...form, prem_diff_enter_on_timeout: e.target.checked })}
                    />
                    <span>Enter anyway if not matched by entry time</span>
                  </label>
                  <small className="muted">Unchecked = send email alert &amp; skip today</small>
                </div>
              </div>
            </div>

            <div className="algo-form-section">
              <h3>4. Risk, Breakeven &amp; Trailing Stop-Loss</h3>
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

            {modalPreviewQuery.data?.atm && (() => {
              const p = modalPreviewQuery.data;
              const ceLeg = resolveLegFromChain(p.chain, p.atm?.strike, p.spot_usd, form.call_moneyness, true);
              const peLeg = resolveLegFromChain(p.chain, p.atm?.strike, p.spot_usd, form.put_moneyness, false);
              const ceLabel = formatMoneyness(form.call_moneyness);
              const peLabel = formatMoneyness(form.put_moneyness);
              if (!ceLeg || !peLeg) {
                return (
                  <Notice kind="error">
                    <strong>Selected strike unavailable:</strong>{" "}
                    {!ceLeg ? `${ceLabel} CE` : ""}
                    {!ceLeg && !peLeg ? " and " : ""}
                    {!peLeg ? `${peLabel} PE` : ""} exceeds the currently listed {p.symbol} chain for {p.active_expiry ?? form.expiry_mode}. Pick a closer offset.
                  </Notice>
                );
              }
              const combinedMark = ceLeg.mark_price + peLeg.mark_price;
              const cv = ceLeg.contract_value || 0.001;
              const sMode = form.sizing_mode ?? (form.normalize_lots_enabled ? "balanced" : "fixed");
              const rawCeLev = ceLeg.max_leverage ?? p.atm?.max_leverage_call ?? 100;
              const rawPeLev = peLeg.max_leverage ?? p.atm?.max_leverage_put ?? 100;
              const capLev = form.max_leverage_cap ?? null;
              const effCeLev = capLev && capLev > 0 ? Math.min(rawCeLev, capLev) : rawCeLev;
              const effPeLev = capLev && capLev > 0 ? Math.min(rawPeLev, capLev) : rawPeLev;
              const lotsSummary = sMode === "auto_pct"
                ? `Auto ${form.capital_allocation_pct ?? 75}% (buf ${form.margin_buffer_pct ?? 5}% + RT fees)`
                : sMode === "balanced"
                  ? `${form.total_lots ?? form.lots_per_leg * 2} total lots (balanced)`
                  : `${form.lots_per_leg || defaultLots(form.symbol)} lots/leg`;
              const lotsRef = form.normalize_lots_enabled ? Math.round((form.total_lots ?? form.lots_per_leg * 2) / 2) : (form.lots_per_leg || defaultLots(form.symbol));
              const strikeSummary = ceLeg.strike_price === peLeg.strike_price
                ? `Strike $${ceLeg.strike_price.toLocaleString("en-US")}`
                : `CE $${ceLeg.strike_price.toLocaleString("en-US")} / PE $${peLeg.strike_price.toLocaleString("en-US")}`;
              return (
                <Notice kind="info">
                  <strong>Live Delta {p.symbol} ({ceLabel} CE / {peLabel} PE):</strong>{" "}
                  Spot ${p.spot_usd?.toLocaleString() ?? "—"} · {strikeSummary} ·{" "}
                  Lev {effCeLev === effPeLev ? `${effCeLev}×` : `${effCeLev}/${effPeLev}×`}{capLev ? " (Profile cap)" : " (Delta max)"} ·{" "}
                  Combined Mark <strong>${combinedMark.toFixed(2)}</strong> ({lotsSummary}{sMode === "auto_pct" ? "" : ` · ref credit $${(combinedMark * lotsRef * cv).toFixed(2)}`}) · Settles {p.settlement_ist}
                </Notice>
              );
            })()}

            <details><summary>Review strategy configuration</summary>
              <p>
                {form.symbol} · {form.execution_mode} ·{" "}
                {form.sizing_mode === "auto_pct"
                  ? `Auto ${form.capital_allocation_pct ?? 75}% (buf ${form.margin_buffer_pct ?? 5}% + RT fees${form.normalize_lots_enabled ? ", balanced" : ""})`
                  : form.sizing_mode === "balanced"
                    ? `${form.total_lots ?? form.lots_per_leg * 2} total lots (balanced)`
                    : `${form.lots_per_leg} lots per leg`}{" "}
                · {form.entry_time_ist} to {form.exit_time_ist} IST
              </p>
              <pre className="strategy-config">{JSON.stringify(form, null, 2)}</pre>
            </details>
            {builderError && <Notice kind="error">{builderError}</Notice>}
            <div className="actions end">
              <button type="button" className="secondary" disabled={saveMut.isPending} onClick={closeBuilder}>
                Cancel
              </button>
              <button type="submit" disabled={saveMut.isPending}>
                {saveMut.isPending ? "Saving…" : editingAlgoId != null ? "Update Algo Strategy" : "Save Algo Strategy"}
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

  const assetName = assetTab === "gold" ? "Gold" : assetTab === "btc" ? "BTC" : null;
  const activeCount = algos.filter((a) => a.is_active).length;
  const istNow = new Date(nowTick + IST_OFFSET_MS);
  const todayStartMs = Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()) - IST_OFFSET_MS;
  const todayCycles = cycles.filter((c) => (Date.parse(c.entry_time_utc ?? "") || 0) >= todayStartMs).length;
  const openCycles = cycles.filter((c) => c.status === "open" || c.status === "paper").length;
  const algosNet = algos.reduce((sum, a) => sum + (a.stats?.net_pnl_usd ?? 0), 0);
  const todayNet = mainChartRaw
    .filter((pt) => (pt.status === "closed" || pt.status === "open" || pt.status === "paper") && (Date.parse(pt.time) || 0) >= todayStartMs)
    .reduce((sum, pt) => sum + (pt.pnl_usd || 0), 0);
  const recentPnls = mainChartFiltered.slice(-7).map((pt) => pt.pnl_usd || 0);
  const wonShare = perf.gross_win_usd + perf.gross_loss_usd > 0 ? perf.gross_win_usd / (perf.gross_win_usd + perf.gross_loss_usd) : 0;
  const winRate = perf.win_rate_pct;
  const overallWinRate = useMemo(() => {
    const closed = mainChartRaw.filter(pt => pt.status === "closed" && pt.pnl_usd !== 0);
    return closed.length ? Number((closed.filter(pt => pt.pnl_usd > 0).length * 100 / closed.length).toFixed(1)) : null;
  }, [mainChartRaw]);

  return (
    <div className="g-page algo-page">
      <PageHero
        kicker={<>{todayLine()} · Live and paper options strategies on Delta Exchange</>}
        title={assetName ? `${assetName} options algos` : <>Algo &amp; paper trading</>}
        subtitle="Manage live and paper options straddle algorithms across BTC and Gold via the Delta Exchange API."
        actions={
          <>
            <div className="mode-tabs" role="tablist" aria-label="Algo asset filter">
              {([["all", "All assets"], ["btc", "BTC options"], ["gold", "Gold options"]] as const).map(([value, label]) => (
                <button key={value} type="button" role="tab" aria-selected={assetTab === value} onClick={() => switchAssetTab(value)}>
                  {label}
                </button>
              ))}
              <Link role="tab" aria-selected={false} className="button g-btn-glass" to="/algo-trade?asset=mt5">MT5</Link>
            </div>
            <button type="button" className="button g-btn-glass" onClick={openCreateModal}>
              <Icon name="plus" width="15" height="15" />{" "}
              {assetTab === "gold" ? "New Gold Options Algo" : assetTab === "btc" ? "New BTC Options Algo" : "New Options Algo"}
            </button>
            {assetTab !== "all" && (
              <button
                type="button"
                className="button g-btn-glass"
                aria-expanded={chainOpen}
                aria-haspopup="dialog"
                onClick={() => setChainOpen(true)}
              >
                <Icon name="layers" width="15" height="15" />{" "}
                Option chain{previewQuery.data && ` (${previewQuery.data.chain.length})`}
              </button>
            )}
            <AiAdvisorControl key={assetTab} module="algo_trade" getContext={getAiContext} />
          </>
        }
        strip={[
          { ring: algos.length ? activeCount / algos.length : 0, value: <>{activeCount}<small>/{algos.length}</small></>, label: "Active algos" },
          { icon: "history", value: todayCycles, label: "Today’s cycles" },
          { icon: "activity", value: openCycles, label: "Open cycles" },
        ]}
        aside={
          <HeroCard
            live={openCycles > 0}
            label="Algo net P&L"
            tag={assetTab === "gold" ? "Gold" : assetTab === "btc" ? "BTC" : "USD"}
            value={<Money value={algosNet} signed masked={hideBalances} />}
            delta={<Delta value={hideBalances ? null : todayNet} suffix="today">{fmtSignedUsd(todayNet, true)}</Delta>}
            foot={<>{algos.length} saved · {activeCount} active · {overallWinRate != null ? `${overallWinRate}% win rate` : "No closed cycles"}</>}
          />
        }
      />

      {actionError && <Notice kind="error">{actionError}</Notice>}

      {assetTab !== "all" && chainOpen && (
        <ModalBackdrop>
          <section ref={chainDialog} className="panel modal-dialog option-chain-dialog" role="dialog"
            aria-modal="true" aria-labelledby="algo-chain-title" aria-describedby="algo-chain-description">
            <header className="modal-head">
              <div>
                <h2 id="algo-chain-title">{activeFeedSymbol === "XAUT" ? "Gold" : "BTC"} option chain</h2>
                <p id="algo-chain-description">Delta Exchange India · Daily expiry · Settles {activeFeedSymbol === "XAUT" ? "21:30" : "17:30"} IST</p>
              </div>
              <button className="icon-button" type="button" aria-label="Close option chain" onClick={closeChain}><Icon name="close" /></button>
            </header>
            {previewQuery.isError ? (
              <DataError error={previewQuery.error} retry={() => void previewQuery.refetch()} title={`Could not fetch Delta ${activeFeedSymbol} options`} />
            ) : previewQuery.data ? (
              previewQuery.data.chain.length === 0 ? <p role="status">No strikes available for this expiry.</p> : (
                <div className="scroll" tabIndex={0} role="region" aria-label="Option strikes">
                  <table aria-label={`Live ${activeFeedSymbol} Option Chain`}>
                    <thead>
                      <tr>
                        <th scope="col" className="num">CE bid / ask</th>
                        <th scope="col" className="num">CE mark</th>
                        <th scope="col" className="num">CE IV%</th>
                        <th scope="col" className="num">Strike</th>
                        <th scope="col" className="num">PE IV%</th>
                        <th scope="col" className="num">PE mark</th>
                        <th scope="col" className="num">PE bid / ask</th>
                      </tr>
                    </thead>
                    <tbody>
                      {previewQuery.data.chain.map((row) => (
                        <tr key={row.strike} className={row.strike === previewQuery.data.atm?.strike ? "is-selected" : undefined}>
                          <td className="num mono">{row.call?.best_bid != null ? `${row.call.best_bid.toFixed(2)} / ${row.call.best_ask?.toFixed(2) ?? "—"}` : "—"}</td>
                          <td className="num mono"><strong>{row.call ? row.call.mark_price.toFixed(2) : "—"}</strong></td>
                          <td className="num mono">{row.call?.mark_iv != null ? `${row.call.mark_iv}%` : "—"}</td>
                          <td className="num mono"><strong>${row.strike}</strong>{row.strike === previewQuery.data.atm?.strike && <small> ATM</small>}</td>
                          <td className="num mono">{row.put?.mark_iv != null ? `${row.put.mark_iv}%` : "—"}</td>
                          <td className="num mono"><strong>{row.put ? row.put.mark_price.toFixed(2) : "—"}</strong></td>
                          <td className="num mono">{row.put?.best_bid != null ? `${row.put.best_bid.toFixed(2)} / ${row.put.best_ask?.toFixed(2) ?? "—"}` : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : (
              <DataState kind="loading" title={`Fetching live ${activeFeedSymbol} options from Delta Exchange…`} />
            )}
          </section>
        </ModalBackdrop>
      )}

      <Panel
        className="algo-toolbar"
        id="algo-workspace"
      >
        <div className="algo-toolbar-row">
        <WorkspaceViews label="Strategy workspace" value={workspace} onChange={setWorkspace}
        options={[
          { value: "strategies", label: "Strategies" },
          { value: "performance", label: assetTab === "gold" ? "Gold performance" : assetTab === "btc" ? "BTC performance" : "Overall performance" },
          { value: "activity", label: assetTab === "gold" ? "Gold execution history" : assetTab === "btc" ? "BTC execution history" : "Execution history" },
        ]} />
          {workspace !== "strategies" && (
            <div className="perf-controls">
              {algos.length > 0 && (
                <CustomSelect
                  compact
                  ariaLabel={workspace === "activity" ? "Filter history by algo" : "Filter performance by algo"}
                  value={chartAlgoFilter}
                  onChange={setChartAlgoFilter}
                  options={[
                    { value: "", label: `All algos (${algos.length})` },
                    ...algos.map((a) => ({ value: String(a.id), label: a.name })),
                  ]}
                />
              )}
              <div className="perf-mode-select">
                <CustomSelect
                  compact
                  ariaLabel="Filter by execution mode"
                  value={filters.mode}
                  onChange={mode => setFilters(current => ({ ...current, mode: mode as PerformanceFilters["mode"] }))}
                  options={[
                    { value: "all", label: "All modes" },
                    { value: "paper", label: "Paper" },
                    { value: "live", label: "Live" },
                  ]}
                />
              </div>
              <PerformanceFilterDialog value={filters} apply={setFilters} today={today} />
            </div>
          )}
        </div>
      </Panel>
      {evalMut.isPending && (
        <Notice kind="info">Checking positions, exits and entry rules against Delta Exchange…</Notice>
      )}
      {workspace !== "strategies" && algosQuery.isError && (
        <DataError title="Strategy activity unavailable" error={algosQuery.error} retry={() => void algosQuery.refetch()} />
      )}
      {workspace !== "strategies" && algosQuery.isPending && (
        <DataState kind="loading" title="Loading strategy activity…" />
      )}

      {workspace === "performance" && perf && (
        <>

          <Bento cols="repeat(4, minmax(0, 1fr))">
            <KpiCard
              title="Algo trade cycles"
              icon="listCheck"
              viz={<MiniBars data={recentPnls.length ? recentPnls : [0]} />}
              value={perf.total_cycles}
              foot={`${perf.closed_cycles} closed`}
            />
            <KpiCard
              title="Win rate"
              icon="trophy"
              viz={
                <div className="g-kpi-split">
                  <ul className="g-legend">
                    <li><i className="is-gain" />Won <b>{perf.wins}</b></li>
                    <li><i />Lost <b>{perf.losses}</b></li>
                  </ul>
                  <Gauge value={winRate == null ? null : winRate / 100} label={`Win rate ${winRate ?? "unknown"}%`} />
                </div>
              }
              value={winRate != null ? `${winRate}%` : "—"}
              foot={`${perf.wins}W / ${perf.losses}L`}
            />
            <KpiCard
              title="Net P&L"
              icon="dollar"
              viz={<Sparkline data={mainChartFiltered.length > 1 ? mainChartFiltered.map((pt) => pt.cumulative_pnl_usd) : [0, 0]} label="Cumulative P&L" />}
              value={<Money value={perf.total_net_pnl_usd} signed masked={hideBalances} />}
              tone={hideBalances ? "neutral" : toneOf(perf.total_net_pnl_usd)}
              foot={summary || "Across recorded cycles"}
            />
            <KpiCard
              title="Profit factor"
              icon="pie"
              viz={<SegBar value={wonShare} label="Share of gross P&L won" />}
              value={perf.profit_factor != null ? perf.profit_factor.toFixed(2) : perf.wins ? "No losses" : "—"}
              tone={perf.profit_factor == null ? "neutral" : perf.profit_factor >= 1 ? "gain" : "loss"}
              foot={hideBalances ? "Total won ÷ total lost" : `${fmtUsd(perf.gross_win_usd)} won ÷ ${fmtUsd(perf.gross_loss_usd)} lost`}
            />
          </Bento>
          <Bento cols="repeat(3, minmax(0, 1fr))">
            <KpiCard
              title="Avg win"
              icon="trendUp"
              value={perf.avg_win_usd != null ? fmtSignedUsd(perf.avg_win_usd, true) : "—"}
              tone={perf.avg_win_usd != null ? "gain" : "neutral"}
              foot={`${perf.wins} winning cycle${perf.wins === 1 ? "" : "s"}`}
            />
            <KpiCard
              title="Avg loss"
              icon="trendDown"
              value={perf.avg_loss_usd != null ? fmtSignedUsd(perf.avg_loss_usd, true) : "—"}
              tone={perf.avg_loss_usd != null ? "loss" : "neutral"}
              foot={`${perf.losses} losing cycle${perf.losses === 1 ? "" : "s"}`}
            />
            <KpiCard title="Portfolio risk guard" icon="shield" value="Trailing + breakeven" foot="Evaluated every 250 ms" />
          </Bento>
        </>
      )}

      {workspace === "strategies" && (
        <Panel
          id="algo-saved"
          title={`Saved algos (${algos.length})`}
          subtitle="Click a name to rename it. Select the rest of the row for parameters, P&L, cycles and logs."
          action={
            assetAlgos.length > 0 ? (
              <div className="algo-tools">
                <CustomSelect
                  ariaLabel="Filter execution mode"
                  value={modeFilter}
                  onChange={(val) => {
                    setModeFilter(val as "all" | "live" | "paper");
                    algosTable.setPage(1);
                  }}
                  options={[
                    { value: "all", label: "All modes" },
                    { value: "live", label: "Live only" },
                    { value: "paper", label: "Paper only" },
                  ]}
                />
                <div className="table-search algo-search">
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
              </div>
            ) : undefined
          }
        >
          {algosQuery.isPending ? (
            <DataState kind="loading" title="Loading saved algos…" />
          ) : algosQuery.isError ? <DataError error={algosQuery.error} retry={() => void algosQuery.refetch()} title="Saved strategies unavailable" /> : assetAlgos.length === 0 ? (
            <Empty
              icon="zap"
              title={`No saved ${assetTab === "gold" ? "Gold options " : assetTab === "btc" ? "BTC options " : ""}algos yet`}
              detail={`Click New ${assetTab === "gold" ? "Gold Options " : ""}Algo to configure a live or paper options strategy.`}
            />
          ) : (
            <>
              {!matchingAlgos.length && (
                <p className="hint">
                  No {modeFilter === "all" ? "" : `${modeFilter} `}strategies match{algoSearch ? ` “${algoSearch}”` : " the selected filter"}.
                </p>
              )}
              <div className="g-rows" role="list" aria-label="Saved algos">
                {algosTable.pagedRows.map((a) => {
                  const st = a.stats;
                  const isLiveMode = a.execution_mode === "live";
                  const net = st?.net_pnl_usd ?? 0;
                  const waiting = a.is_active && a.last_status === "waiting_window";
                  const configTooltip = [
                    `Name: ${a.name}`,
                    `Mode: ${a.execution_mode.toUpperCase()} · Expiry: ${a.expiry_mode}`,
                    `Schedule: ${a.entry_time_ist} → ${a.exit_time_ist}${a.exit_next_day ? " (+1d)" : ""}`,
                    `Sizing: ${a.lots_per_leg} lots/leg · auto (max) leverage`,
                    `Sideways Filter: ${a.sideways_filter_enabled ? `≤ ${a.max_spot_move_pct}%` : "Off"}`,
                    `Combined Prem Filter: ${a.combined_prem_filter_enabled ? ([a.min_combined_premium_usd > 0 && `≥ $${a.min_combined_premium_usd}`, (a.max_combined_premium_usd ?? 0) > 0 && `< $${a.max_combined_premium_usd}`].filter(Boolean).join(" & ") || "On") : "Off"}`,
                    `Hard SL / TP: -${formatAlgoThreshold(a.combined_stop_loss_usd, a.combined_sl_unit)} / +${formatAlgoThreshold(a.combined_take_profit_usd, a.combined_tp_unit)}`,
                    `Trailing SL: ${a.trailing_sl_enabled ? `Act +$${a.trailing_sl_activate_usd}, Trail -$${a.trailing_sl_offset_usd}` : "Off"} · Breakeven: ${a.breakeven_enabled ? "On" : "Off"}`,
                    `Cycles: ${st?.total_cycles ?? 0} (${st?.win_rate_pct != null ? `${st.win_rate_pct}% win` : "—"})`,
                  ].join("\n");
                  return (
                    <div key={a.id} role="listitem" className="g-row is-link algo-row" onClick={() => setSelectedAlgo(a)}>
                      <Avatar name={a.symbol === "XAUT" ? "Gold" : "Bitcoin"} size={38} title={a.symbol === "XAUT" ? "Gold" : a.symbol} />
                      <span className="g-row-main" title={configTooltip}>
                        {rename?.id === a.id ? (
                          <span className="algo-rename" onClick={e=>e.stopPropagation()}>
                            <input autoFocus aria-label="Strategy name" value={rename.name} maxLength={120}
                              disabled={renameMut.isPending} onFocus={e=>e.target.select()}
                              onChange={e=>setRename({id:a.id, name:e.target.value})}
                              onKeyDown={e=>{
                                if (e.key === "Escape") setRename(null);
                                if (e.key === "Enter" && rename.name.trim().length >= 2 && !e.nativeEvent.isComposing) renameMut.mutate(rename);
                              }}/>
                            <button type="button" disabled={renameMut.isPending || rename.name.trim().length < 2} onClick={()=>renameMut.mutate(rename)}>Save</button>
                            <button type="button" className="secondary" disabled={renameMut.isPending} onClick={()=>setRename(null)}>Cancel</button>
                          </span>
                        ) : <button type="button" className="algo-name" title="Click to rename" disabled={renameMut.isPending}
                          onClick={e=>{e.stopPropagation(); setRename({id:a.id,name:a.name});}}>{a.name}</button>}
                        <small>
                          <span className="algo-window">{a.entry_time_ist} → {a.exit_time_ist}{a.exit_next_day ? " (+1d)" : ""}</span>
                          {" "}IST · {a.symbol === "XAUT" ? "Gold" : a.symbol} · {a.sizing_mode === "auto_pct" ? `Auto ${a.capital_allocation_pct ?? 75}%${a.normalize_lots_enabled ? " (balanced)" : ""}` : a.normalize_lots_enabled ? `${a.total_lots ?? a.lots_per_leg * 2} total (balanced)` : `${a.lots_per_leg} lots`} · {formatMoneyness(a.call_moneyness)} CE / {formatMoneyness(a.put_moneyness)} PE · {a.expiry_mode}
                        </small>
                      </span>
                      <span className="algo-row-end">
                        <Pill tone={a.sizing_mode === "auto_pct" || a.normalize_lots_enabled ? "accent" : "neutral"}>
                          {a.sizing_mode === "auto_pct" ? `Auto ${a.capital_allocation_pct ?? 75}%` : a.normalize_lots_enabled ? "Balanced" : "Fixed"}
                        </Pill>
                        <Pill tone={isLiveMode ? "loss" : "accent"}>{isLiveMode ? "Live" : "Paper"}</Pill>
                        <Pill tone={a.is_active ? "gain" : "neutral"} reason={algoReason(a)}>{a.is_active ? "Active" : "Paused"}</Pill>
                        <span className={`g-pill algo-activity ${waiting ? "is-accent" : ""}`} title={a.last_message || a.last_status || "saved"}>
                          {waiting ? formatTimeUntilNextEntry(a.entry_time_ist, a.active_days, nowTick) : (a.last_status || "saved").replace(/_/g, " ")}
                        </span>
                        <b
                          className={`algo-pnl ${net > 0 ? "is-gain" : net < 0 ? "is-loss" : ""}`}
                          title={`${st?.total_cycles ?? 0} cycles (${st?.open_cycles ?? 0} active) · Win rate: ${st?.win_rate_pct != null ? `${st.win_rate_pct}%` : "—"}`}
                        >
                          {fmtSignedUsd(net, true)}
                          {(st?.open_cycles ?? 0) > 0 && <small>live</small>}
                        </b>
                        <span className="algo-actions" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className="icon-button"
                            title="View Full Configuration"
                            aria-label={`View full configuration for ${a.name}`}
                            onClick={() => setInfoAlgo(a)}
                          >
                            <Icon name="info" width="15" height="15" />
                          </button>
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
                                  { label: "Mode", value: a.execution_mode.toUpperCase(), tone: "loss" },
                                  { label: "Window (IST)", value: `${a.entry_time_ist} -> ${a.exit_time_ist}${a.exit_next_day ? " (+1d)" : ""}` },
                                  { label: "Sizing", value: `${a.lots_per_leg} lots · Auto (max)` },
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
                                  ? "Sells the configured options legs NOW with real orders on Delta (ignores the entry window), unless a cycle is already open — then it runs exit checks."
                                  : "Enters the paper straddle now (ignores the entry window), or runs exit checks if a cycle is open.",
                                details: [
                                  { label: "Mode", value: a.execution_mode.toUpperCase(), tone: "loss" },
                                  { label: "Schedule (IST)", value: `${a.entry_time_ist} -> ${a.exit_time_ist}${a.exit_next_day ? " (+1d)" : ""}` },
                                ],
                                confirmLabel: isLive ? "Execute Live Trade Now" : "Execute Paper Trade Now",
                                onConfirm: () => evalMut.mutate(a.id),
                              });
                            }}
                          >
                            <Icon name="refresh" width="15" height="15" className={evalMut.isPending && evalMut.variables === a.id ? "is-spinning" : undefined} />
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
                            className="icon-button"
                            title="Delete Algo Strategy"
                            aria-label={`Delete ${a.name}`}
                            disabled={deleteMut.isPending}
                            onClick={() => {
                              const openLive = (st?.open_cycles ?? 0) > 0 && a.execution_mode === "live";
                              confirm.ask({
                                tone: "danger",
                                icon: "trash",
                                badge: "DELETE ALGO",
                                title: `Delete "${a.name}"?`,
                                description: openLive
                                  ? "This algo has an active live cycle. Close the open position first before deleting."
                                  : "Permanently remove this strategy and its execution logs/history. This cannot be undone.",
                                details: [
                                  { label: "Asset", value: a.symbol === "XAUT" ? "Gold (XAUT)" : a.symbol },
                                  { label: "Mode", value: a.execution_mode.toUpperCase(), tone: a.execution_mode === "live" ? "loss" : undefined },
                                  { label: "Recorded cycles", value: String(st?.total_cycles ?? 0) },
                                ],
                                confirmLabel: "Delete Algo",
                                onConfirm: () => deleteMut.mutate(a.id),
                              });
                            }}
                          >
                            <Icon name="trash" width="15" height="15" />
                          </button>
                        </span>
                      </span>
                    </div>
                  );
                })}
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
        </Panel>
      )}

      {workspace === "performance" && algosQuery.isSuccess && (
        <Panel
          id="algo-curve"
          title={`Performance curve · ${mainChartTitleName}`}
          subtitle={summary ? "Cumulative P&L · " + summary : "Cumulative P&L across executed algo trade cycles."}
        >
          {mainChartFiltered.length > 0 ? (
            <div className="chart-frame" aria-label="Algo performance cumulative P&L chart">
              <ResponsiveContainer width="100%" height={260}>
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
                        <div className="algo-tip">
                          <strong>{pt.algo_name}</strong>
                          <small>{fmtShortTime(pt.time)} · {pt.status}</small>
                          <span>Cycle P&amp;L: <b className={pt.pnl_usd >= 0 ? "is-gain" : "is-loss"}>{fmtSignedUsd(pt.pnl_usd, true)}</b></span>
                          <span>Cumulative: <b className={pt.cumulative_pnl_usd >= 0 ? "is-gain" : "is-loss"}>{fmtSignedUsd(pt.cumulative_pnl_usd, true)}</b></span>
                        </div>
                      );
                    }}
                  />
                  <Area type="monotone" dataKey="cumulative_pnl_usd" stroke={(mainChartFiltered[mainChartFiltered.length - 1]?.cumulative_pnl_usd ?? 0) < 0 ? "var(--loss)" : "var(--gain)"} strokeWidth={2} fill="url(#algoMainSplit)" isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <Empty
              icon="activity"
              title={summary ? "No cycles match these filters" : `Awaiting cycles for ${mainChartTitleName}`}
              detail={summary ? "Try another date range or reset the filters." : "The curve appears when the algo records its first cycle."}
            />
          )}
        </Panel>
      )}

      {/* CREATE / EDIT ALGO POP-UP MODAL */}
      {builderOpen && (
        <ModalBackdrop
          className="algo-builder-backdrop"
          role="presentation"
        >
        <section ref={builderDialogRef} className="panel modal-dialog modal-wide algo-builder-dialog" role="dialog" aria-modal="true" aria-labelledby="algo-builder-title">
          <header className="modal-head">
            <div>
              <h2 id="algo-builder-title">{editingAlgoId != null ? "Edit options strategy" : "Create options strategy"}</h2>
              <p>
                Sells the selected Call &amp; Put of {form.symbol === "XAUT" ? "Gold" : form.symbol} on Delta Exchange ({form.symbol === "XAUT" ? "21:30 IST settlement" : "17:30 IST settlement"}).
                {modalPreviewQuery.data?.spot_usd != null && (
                  <>{" "}· <strong>Live {form.symbol}: ${modalPreviewQuery.data.spot_usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong> (auto-refreshes every 2s)</>
                )}
              </p>
            </div>
            <button type="button" className="icon-button" aria-label="Close" onClick={closeBuilder}>
              <Icon name="close" width="18" height="18" />
            </button>
          </header>
          <div className="algo-builder-body">{builderForm}</div>
        </section>
        </ModalBackdrop>
      )}

      {workspace === "activity" && algosQuery.isSuccess && <>
      <Panel
        id="algo-cycles"
        title={`Execution history (${filteredCycles.length})`}
      >
        {filteredCycles.length === 0 ? (
          <Empty icon="history" title="No matching trades" detail="Change the algo selection or reset the filters." />
        ) : (
          <>
          <div className="scroll algo-cycle-scroll">
            <table className="mobile-cards algo-saved-table algo-cycle-table">
              <thead>
                <tr>
                  <SortTh label="Entry (IST)" sortKey="entry" sort={cyclesTable.sort} onSort={cyclesTable.toggleSort} />
                  <th scope="col">Exit (IST)</th>
                  <SortTh label="Algo" sortKey="algo" sort={cyclesTable.sort} onSort={cyclesTable.toggleSort} />
                  <SortTh label="Mode" sortKey="mode" sort={cyclesTable.sort} onSort={cyclesTable.toggleSort} />
                  <SortTh label="Lots / leg" sortKey="lots" sort={cyclesTable.sort} onSort={cyclesTable.toggleSort} num />
                  <SortTh label="Status" sortKey="status" sort={cyclesTable.sort} onSort={cyclesTable.toggleSort} />
                  <SortTh label="Straddle legs" sortKey="legs" sort={cyclesTable.sort} onSort={cyclesTable.toggleSort} />
                  <SortTh label="Prem (entry → exit)" sortKey="capital" sort={cyclesTable.sort} onSort={cyclesTable.toggleSort} num />
                  <SortTh label="Fee" sortKey="fees" sort={cyclesTable.sort} onSort={cyclesTable.toggleSort} num />
                  <SortTh label="P&L" sortKey="net_pnl" sort={cyclesTable.sort} onSort={cyclesTable.toggleSort} num />
                  <th scope="col" aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {cyclesTable.pagedRows.map((c) => (
                  <tr key={c.id}>
                    <td data-label="Entry (IST)">{fmtIstDateTime(c.entry_time_utc).split(", ").map((part,i)=><div key={i}>{part}</div>)}</td>
                    <td data-label="Exit (IST)">
                      {c.exit_time_utc ? fmtIstDateTime(c.exit_time_utc).split(", ").map((part,i)=><div key={i}>{part}</div>) : <span className="muted">Active (open)</span>}
                      {c.entry_time_utc && (() => {
                        const sMs = Date.parse(c.entry_time_utc);
                        const eMs = c.exit_time_utc ? Date.parse(c.exit_time_utc) : Date.now();
                        if (!Number.isFinite(sMs) || !Number.isFinite(eMs)) return null;
                        const m = Math.max(1, Math.round((eMs - sMs) / 60_000));
                        const lbl = m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
                        return <div className="hint" style={{ margin: 0 }}>Held {lbl}</div>;
                      })()}
                    </td>
                    <td data-label="Algo" className="mobile-span-2"><CycleAlgo cycle={c} masked={hideBalances} /></td>
                    <td data-label="Mode"><Pill tone={c.mode === "live" ? "loss" : "accent"}>{c.mode === "live" ? "Live" : "Paper"}</Pill></td>
                    <td data-label="Lots / leg" className="num">
                      {c.call_lots != null && c.put_lots != null && c.call_lots !== c.put_lots
                        ? `${c.call_lots.toLocaleString("en-IN")} / ${c.put_lots.toLocaleString("en-IN")}`
                        : c.lots_per_leg.toLocaleString("en-IN")}
                    </td>
                    <td data-label="Status">
                      <Pill tone={c.status === "open" || c.status === "paper" ? "gain" : "neutral"}
                        reason={hideBalances ? undefined : <>{cycleExitLabel(c) && <b>{cycleExitLabel(c)}. </b>}{cycleReason(c)}</>}>{c.status !== "closed" && c.close_reason?.startsWith("Manual leg intervention") ? "Review leg" : c.status}</Pill>
                    </td>
                    <td data-label="Straddle legs" className="mobile-span-2">
                      <div style={{ fontSize: "0.82rem" }}>{c.call_symbol}</div>
                      <div style={{ fontSize: "0.82rem" }}>{c.put_symbol}</div>
                    </td>
                    <td data-label="Prem (entry → exit)" className="num">
                      {fmtUsd(c.entry_combined_premium_usd)} → {fmtUsd(c.exit_combined_premium_usd)}
                      {c.capital_return_pct != null && (
                        <div className="hint" style={{ margin: 0 }}>{c.capital_return_pct > 0 ? `+${c.capital_return_pct}%` : `${c.capital_return_pct}%`}</div>
                      )}
                    </td>
                    <td data-label="Fee" className="num muted">{fmtUsd(c.fees_usd)}</td>
                    <td data-label="P&L" className={["num", c.net_pnl_usd > 0 ? "gain" : c.net_pnl_usd < 0 ? "loss" : ""].join(" ")}>
                      <strong>{fmtSignedUsd(c.net_pnl_usd, true)}</strong><small className="cycle-gross">Gross {fmtSignedUsd(c.gross_pnl_usd, true)}</small>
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
      </Panel>

      <Panel
        id="algo-logs"
        title={`Algo execution logs (${logs.length})`}
        subtitle="Chronological audit trail of sideways checks, entries, and trailing stop-loss triggers."
        action={
          <div className="algo-tools">
            {logsOpen && logs.length > 0 && (
              <SortControl
                label="Sort logs"
                sort={logsTable.sort}
                onSort={logsTable.toggleSort}
                options={[
                  { value: "time", label: "Time (IST)" },
                  { value: "event", label: "Event" },
                  { value: "mode", label: "Mode" },
                  { value: "spot", label: "Spot (USD)" },
                  { value: "pnl", label: "Combined P&L" },
                ]}
              />
            )}
            <OpenToggle open={logsOpen} onToggle={() => setLogsOpen((o) => !o)} />
          </div>
        }
      >
        {logsOpen && (logs.length === 0 ? (
          <Empty icon="activity" title="No execution logs yet" detail="Logs appear once an algo is activated or checked." />
        ) : (
          <>
          <ol className="algo-feed" aria-label="Algo execution logs">
            {logsTable.pagedRows.map((l) => {
              const ev = logEventStyle(l.event_type);
              return (
                <li key={l.id}>
                  <span className={`g-chip-icon is-${ev.tone}`} aria-hidden="true"><Icon name={ev.icon} width="15" height="15" /></span>
                  <div>
                    <p><strong>{l.event_type}</strong> {l.details}</p>
                    <small>
                      {fmtIstDateTime(l.created_at)} · {l.mode === "live" ? "Live" : l.mode === "paper" ? "Paper" : l.mode}
                      {l.btc_spot_usd != null && <> · Spot ${l.btc_spot_usd.toLocaleString()}</>}
                      {l.combined_pnl_usd != null && <> · Combined P&amp;L <b className={l.combined_pnl_usd > 0 ? "is-gain" : l.combined_pnl_usd < 0 ? "is-loss" : undefined}>${l.combined_pnl_usd.toFixed(2)}</b></>}
                    </small>
                  </div>
                </li>
              );
            })}
          </ol>
          <TablePagination
            page={logsTable.page}
            totalPages={logsTable.totalPages}
            totalRows={logsTable.totalRows}
            pageSize={logsTable.pageSize}
            onPageChange={logsTable.setPage}
            onPageSizeChange={logsTable.setPageSize}
          />
        </>
        ))}
      </Panel>

      </>}
      {/* POPUP 1: CLICKED ALGO STRATEGY DETAILS, P&L STATEMENT & EQUITY GRAPH */}
      {activeModalAlgo && (
        <ModalBackdrop role="presentation">
          <section ref={detailDialogRef} className="panel modal-dialog modal-xl" role="dialog" aria-modal="true" aria-labelledby="algo-detail-title">
            <header className="modal-head">
              <div>
                <h2 id="algo-detail-title">{activeModalAlgo.name}</h2>
                <p className="hint">
                  {activeModalAlgo.execution_mode.toUpperCase()} · Auto (max) leverage · {activeModalAlgo.entry_time_ist} → {activeModalAlgo.exit_time_ist} IST · {activeModalAlgo.lots_per_leg} lots/leg
                </p>
              </div>
              <button type="button" className="icon-button" aria-label="Close algo detail" onClick={() => setSelectedAlgo(null)}>
                <Icon name="close" width="18" height="18" />
              </button>
            </header>

            <div className="stack">
              <dl className="kpis kpis-cols-4">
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
                  <dt>Configured SL / TP</dt>
                  <dd>
                    −{formatAlgoThreshold(activeModalAlgo.combined_stop_loss_usd, activeModalAlgo.combined_sl_unit)}
                    {" / +"}{formatAlgoThreshold(activeModalAlgo.combined_take_profit_usd, activeModalAlgo.combined_tp_unit)}
                    {activeModalAlgo.trailing_sl_enabled && (
                      <small>
                        Trailing activation {formatAlgoThreshold(activeModalAlgo.trailing_sl_activate_usd, activeModalAlgo.trailing_activate_unit)}
                        {" · Offset "}{formatAlgoThreshold(activeModalAlgo.trailing_sl_offset_usd, activeModalAlgo.trailing_offset_unit)}
                      </small>
                    )}
                    {activeModalAlgo.breakeven_enabled && (
                      <small>Breakeven activation {formatAlgoThreshold(activeModalAlgo.move_sl_to_breakeven_usd ?? 0, activeModalAlgo.breakeven_unit)}</small>
                    )}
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
                  <div className="fit-table">
                    <table className="mobile-cards">
                      <thead>
                        <tr>
                          <th scope="col">Entry → exit (IST)</th>
                          <th scope="col">Exit</th>
                          <th scope="col">SL / TP</th>
                          <th scope="col">Legs</th>
                          <th scope="col" className="num">Premium</th>
                          <th scope="col" className="num">Net P&amp;L</th>
                          <th scope="col" aria-label="Actions" />
                        </tr>
                      </thead>
                      <tbody>
                        {cycles
                          .filter((c) => c.algo_id === activeModalAlgo.id)
                          .map((c) => (
                            <tr key={c.id}>
                              <td data-label="Entry → exit (IST)">
                                <div>{fmtIstDateTime(c.entry_time_utc)}</div>
                                <div className="muted">{c.exit_time_utc ? fmtIstDateTime(c.exit_time_utc) : "Active (open)"}</div>
                              </td>
                              <td data-label="Exit">{c.exit_time_utc
                                ? <CycleExit cycle={c} masked={hideBalances} />
                                : <Pill tone="gain" reason={cycleReason(c)}>{c.status}</Pill>}</td>
                              <td data-label="SL / TP"><CycleProtection cycle={c} masked={hideBalances} algo={activeModalAlgo} /></td>
                              <td data-label="Legs"><div>{c.call_symbol}</div><div>{c.put_symbol}</div></td>
                              <td data-label="Premium" className="num">
                                <div>{fmtUsd(c.entry_combined_premium_usd)} → {fmtUsd(c.exit_combined_premium_usd)}</div>
                                <div className="muted">Fee {fmtUsd(c.fees_usd)}</div>
                              </td>
                              <td data-label="Net P&L" className={["num", c.net_pnl_usd >= 0 ? "gain" : "loss"].join(" ")}><strong>{fmtSignedUsd(c.net_pnl_usd, true)}</strong></td>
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
                <button type="button" onClick={() => setSelectedAlgo(null)}>Close</button>
              </div>
            </div>
          </section>
        </ModalBackdrop>
      )}

      {/* POPUP 1B: FULL ALGO CONFIGURATION DETAILS (INFO BUTTON) */}
      {activeInfoAlgo && (
        <ModalBackdrop role="presentation">
          <section ref={infoDialogRef} className="panel modal-dialog algo-info-dialog" role="dialog" aria-modal="true" aria-labelledby="algo-info-title">
            <header className="modal-head">
              <div>
                <h2 id="algo-info-title">{activeInfoAlgo.name}</h2>
                <p className="hint">
                  {activeInfoAlgo.execution_mode.toUpperCase()} · {activeInfoAlgo.symbol === "XAUT" ? "Gold (XAUT)" : activeInfoAlgo.symbol} · {activeInfoAlgo.is_active ? "Active" : "Paused"} · {activeInfoAlgo.expiry_mode} expiry
                </p>
              </div>
              <button type="button" className="icon-button" aria-label="Close configuration details" onClick={() => setInfoAlgo(null)}>
                <Icon name="close" width="18" height="18" />
              </button>
            </header>
            <dl className="algo-brief">
              <div><dt>Schedule</dt><dd>{activeInfoAlgo.entry_time_ist} → {activeInfoAlgo.exit_time_ist}{activeInfoAlgo.exit_next_day ? " (+1d)" : ""} IST · {activeInfoAlgo.active_days?.length === 7 ? "Every day" : (activeInfoAlgo.active_days ?? []).map((d) => WEEKDAYS.find((w) => w.idx === d)?.label ?? d).join(", ") || "No days"}</dd></div>
              <div><dt>Strikes</dt><dd>{formatMoneyness(activeInfoAlgo.call_moneyness)} CE / {formatMoneyness(activeInfoAlgo.put_moneyness)} PE</dd></div>
              <div><dt>Size</dt><dd>{activeInfoAlgo.sizing_mode === "auto_pct" ? `Auto ${activeInfoAlgo.capital_allocation_pct ?? 75}% (buf ${activeInfoAlgo.margin_buffer_pct ?? 5}% + fees${activeInfoAlgo.normalize_lots_enabled ? ", balanced" : ""})` : activeInfoAlgo.normalize_lots_enabled ? `${activeInfoAlgo.total_lots ?? activeInfoAlgo.lots_per_leg * 2} lots, balanced` : `${activeInfoAlgo.lots_per_leg} lots / leg`} · {activeInfoAlgo.max_leverage_cap ? `${activeInfoAlgo.max_leverage_cap}× cap` : "max leverage"}</dd></div>
              {algoRules(activeInfoAlgo).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
              <div><dt>Entry filters</dt><dd>{[
                activeInfoAlgo.sideways_filter_enabled && `Spot move ≤ ${activeInfoAlgo.max_spot_move_pct}%`,
                activeInfoAlgo.prem_diff_filter_enabled && `Leg gap ≤ ${activeInfoAlgo.max_prem_diff_pct ?? 10}%`,
                activeInfoAlgo.combined_prem_filter_enabled && activeInfoAlgo.min_combined_premium_usd > 0 && `Premium ≥ ${fmtUsd(activeInfoAlgo.min_combined_premium_usd)}`,
                activeInfoAlgo.combined_prem_filter_enabled && (activeInfoAlgo.max_combined_premium_usd ?? 0) > 0 && `Premium < ${fmtUsd(activeInfoAlgo.max_combined_premium_usd)}`,
              ].filter(Boolean).join(" · ") || "None"}</dd></div>
            </dl>
          </section>
        </ModalBackdrop>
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
        const protection = cycleThresholds(viewCycle, hideBalances, allAlgos.find((a) => a.id === viewCycle.algo_id));
        const exitLabel = cycleExitLabel(viewCycle);
        const entryPrem = Number(viewCycle.entry_combined_premium_usd ?? 0);
        const exitPrem = Number(viewCycle.exit_combined_premium_usd ?? latestBar?.combined_premium ?? entryPrem);
        const decayPts = entryPrem - exitPrem;
        const decayPct = entryPrem > 0 ? (decayPts / entryPrem) * 100 : 0;
        const ceOrder = viewCycle.orders?.find((o) => (o.action ?? "").toLowerCase() === "entry" && ["CALL", "CE"].includes((o.leg ?? "").toUpperCase()));
        const peOrder = viewCycle.orders?.find((o) => (o.action ?? "").toLowerCase() === "entry" && ["PUT", "PE"].includes((o.leg ?? "").toUpperCase()));
        const ceEntry = ceOrder?.price != null ? fmtUsd(ceOrder.price) : "—";
        const peEntry = peOrder?.price != null ? fmtUsd(peOrder.price) : "—";
        return (
        <ModalBackdrop role="presentation">
          <section ref={cycleDialogRef} className="panel modal-dialog modal-xl" role="dialog" aria-modal="true" aria-labelledby="cycle-detail-title">
            <header className="modal-head">
              <div>
                <h2 id="cycle-detail-title">{viewCycle.algo_name} · Cycle #{viewCycle.id}</h2>
                <p className="hint">
                  {viewCycle.mode.toUpperCase()} · {cycleSym} · {viewCycle.leverage}x · {cycleLots(viewCycle).label} · {viewCycle.status === "closed" ? "Closed" : "Active"}
                </p>
              </div>
              <div className="actions">
                {cycleIsActive && (
                  <button type="button" className="danger"
                    disabled={closeCycleMut.isPending || (viewCycle.mode === "live" && (profileQuery.data?.trading_mode === "read_only" || allAlgos.find(a => a.id === viewCycle.algo_id)?.last_status === "exit_pending"))}
                    onClick={() => askCloseCycle(viewCycle)}>
                    {closeCycleMut.isPending ? "Closing…" : "Close trade"}
                  </button>
                )}
                <button type="button" className="icon-button" aria-label="Close cycle detail" onClick={closeViewCycle}>
                  <Icon name="close" width="18" height="18" />
                </button>
              </div>
            </header>

            {cycleIsActive && closeCycleMut.data?.cycle.id === viewCycle.id && (
              <Notice kind={["error", "exit_failed"].includes(closeCycleMut.data.evaluation.status) ? "error" : "info"}>
                {closeCycleMut.data.evaluation.message}
              </Notice>
            )}
            <dl className={exitLabel ? "kpis" : "kpis kpis-cols-4"}>
              <div>
                <dt>Hard stop loss (gross P&amp;L)</dt>
                <dd>{protection.sl}
                  {protection.protectedStop && <small>Protected SL {protection.protectedStop}</small>}
                </dd>
              </div>
              <div>
                <dt>Take profit (gross P&amp;L)</dt>
                <dd>{protection.tp}{protection.tpPaused && <small>Paused while trailing stop is active</small>}</dd>
              </div>
              {exitLabel && <div>
                <dt>Exit reason</dt>
                <dd>{exitLabel}
                  {!hideBalances && viewCycle.close_reason && <small>{viewCycle.close_reason}</small>}
                </dd>
              </div>}
              <div>
                <dt>Net P&amp;L</dt>
                <dd className={viewCycle.net_pnl_usd > 0 ? "gain" : viewCycle.net_pnl_usd < 0 ? "loss" : ""}>
                  {fmtSignedUsd(viewCycle.net_pnl_usd, true)}
                  <small>Gross {fmtSignedUsd(viewCycle.gross_pnl_usd, true)} · Fees {fmtUsd(viewCycle.fees_usd)}</small>
                  <small>{viewCycle.pnl_basis === "actual_fills" ? "Reconciled exchange fills" : viewCycle.mode === "paper" ? "Simulated fills and estimated fees" : viewCycle.close_reason?.startsWith("Manual leg intervention") ? "Last complete-pair estimate · manual leg intervention" : "Estimated until exchange fills are reconciled"}</small>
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
                  <small>{viewCycle.status === "closed" ? "Actual exit fill / simulation" : "Current exit quote"}</small>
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

            <div className="ai-section">
              {(() => {
                const pnlValues = tlBars.map((b) => Number(b.pnl_usd ?? 0));
                const slValues = tlBars.map((b) => b.sl_usd).filter((v): v is number => v != null && Number.isFinite(v));
                const tpValues = tlBars.map((b) => b.tp_usd).filter((v): v is number => v != null && Number.isFinite(v));
                const allY = [...pnlValues, ...slValues, ...tpValues, 0];
                const rawMin = allY.length ? Math.min(...allY) : -10;
                const rawMax = allY.length ? Math.max(...allY) : 10;
                const pad = Math.max(4, (rawMax - rawMin) * 0.14);
                const domainMin = Math.floor(rawMin - pad);
                const domainMax = Math.ceil(rawMax + pad);
                const latestSl = slValues.length ? slValues[slValues.length - 1] : null;
                const latestTp = tpValues.length ? tpValues[tpValues.length - 1] : null;
                const cycleOffset = zeroSplitOffset(pnlValues.length ? pnlValues : [0]);
                const formatTick = (t: string) => t.replace(/:\d{2}$/, "");
                return (
                  <>
                    <div className="cycle-chart-head">
                      <div>
                        <h3>Trade Performance Over Time</h3>
                        <p className="hint" style={{ marginTop: "0.2rem" }}>
                          {cycleTimelineQuery.data
                            ? `${tlBars.length} ${cycleTimelineQuery.data.resolution} bars · Focus on Gross P&L vs Stop Loss`
                            : "Loading intraday option mark & spot trajectory…"}
                        </p>
                      </div>
                      <div className="cycle-chart-tools">
                        {latestSl != null && (
                          <span className="g-pill is-loss" style={{ fontSize: "0.73rem", padding: "0.22rem 0.62rem" }}>
                            <i /> SL {fmtSignedUsd(latestSl, true)}
                          </span>
                        )}
                        {latestTp != null && (
                          <span className="g-pill is-gain" style={{ fontSize: "0.73rem", padding: "0.22rem 0.62rem" }}>
                            <i /> TP {fmtSignedUsd(latestTp, true)}
                          </span>
                        )}
                        <button
                          type="button"
                          className="cycle-spot-toggle"
                          aria-pressed={showCycleSpot}
                          onClick={() => setShowCycleSpot((v) => !v)}
                        >
                          <i /> {cycleSym} Spot
                        </button>
                      </div>
                    </div>

                    {cycleTimelineQuery.isPending ? (
                      <DataState kind="loading" title="Loading trade performance chart…" />
                    ) : cycleTimelineQuery.isError ? (
                      <Notice kind="info">Could not load historical candle trajectory for this cycle.</Notice>
                    ) : tlBars.length === 0 ? (
                      <Notice kind="info">No intraday bars available yet for this cycle window.</Notice>
                    ) : (
                      <div className="chart-frame">
                        <div style={{ width: "100%", height: 280 }}>
                          <ResponsiveContainer width="100%" height="100%">
                            <ComposedChart data={tlBars} margin={{ top: 10, right: showCycleSpot ? 8 : 16, left: 2, bottom: 2 }}>
                              <defs>
                                <linearGradient id="cyclePnlSplitStroke" x1="0" y1="0" x2="0" y2="1">
                                  <stop offset={cycleOffset} stopColor="var(--gain)" />
                                  <stop offset={cycleOffset} stopColor="var(--loss)" />
                                </linearGradient>
                                <linearGradient id="cyclePnlSplitFill" x1="0" y1="0" x2="0" y2="1">
                                  <stop offset="0%" stopColor="var(--gain)" stopOpacity={0.28} />
                                  <stop offset={cycleOffset} stopColor="var(--gain)" stopOpacity={0.04} />
                                  <stop offset={cycleOffset} stopColor="var(--loss)" stopOpacity={0.04} />
                                  <stop offset="100%" stopColor="var(--loss)" stopOpacity={0.28} />
                                </linearGradient>
                              </defs>
                              <CartesianGrid {...CHART_GRID_PROPS} />
                              <XAxis dataKey="time_ist" tick={CHART_TICK} tickFormatter={formatTick} minTickGap={34} />
                              <YAxis
                                yAxisId="pnl"
                                tick={CHART_TICK}
                                tickFormatter={(v) => `${Number(v) < 0 ? "-$" : "$"}${Math.abs(Number(v))}`}
                                domain={[domainMin, domainMax]}
                                width={54}
                              />
                              {showCycleSpot && (
                                <YAxis
                                  yAxisId="spot"
                                  orientation="right"
                                  tick={{ ...CHART_TICK, fontSize: 10, fill: "var(--chart-spot)", opacity: 0.72 }}
                                  tickFormatter={(v) => `$${Number(v).toLocaleString()}`}
                                  domain={["auto", "auto"]}
                                  width={64}
                                  axisLine={false}
                                  tickLine={false}
                                />
                              )}
                              {latestSl != null && (
                                <ReferenceArea
                                  yAxisId="pnl"
                                  y1={domainMin}
                                  y2={latestSl}
                                  fill="var(--chart-sl)"
                                  fillOpacity={0.07}
                                  ifOverflow="hidden"
                                />
                              )}
                              <ReferenceLine yAxisId="pnl" y={0} stroke="var(--muted)" strokeOpacity={0.55} strokeDasharray="3 3" />
                              <Tooltip
                                cursor={{ stroke: "var(--muted)", strokeWidth: 1, strokeDasharray: "3 3", strokeOpacity: 0.5 }}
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
                                    recorded_exit?: boolean;
                                    recorded_monitor?: boolean;
                                    tp_usd?: number | null;
                                  };
                                  const netVal = pt.net_pnl_usd ?? pt.pnl_usd;
                                  const ruleLabel = pt.sl_rule === "trailing" ? "Trailing SL" : pt.sl_rule === "breakeven" ? "Breakeven SL" : pt.sl_rule === "recorded" ? "Recorded exit SL" : "Hard SL";
                                  return (
                                    <div className="algo-tip">
                                      <div><strong>{formatTick(pt.time_ist)} IST</strong> <small>· {pt.recorded_exit ? "Close" : pt.recorded_monitor ? "Monitor" : "Mark"}</small></div>
                                      <div>Gross P&amp;L: <b className={pt.pnl_usd >= 0 ? "is-gain" : "is-loss"}>{fmtSignedUsd(pt.pnl_usd, true)}</b> · Net: <b className={netVal >= 0 ? "is-gain" : "is-loss"}>{fmtSignedUsd(netVal, true)}</b></div>
                                      {pt.sl_usd != null && (
                                        <div>{ruleLabel}: <b className="is-loss">{fmtSignedUsd(pt.sl_usd, true)}</b>{pt.tp_usd != null ? <> · TP: <b className="is-gain">{fmtSignedUsd(pt.tp_usd, true)}</b></> : null}</div>
                                      )}
                                      <small>Prem {fmtUsd(pt.combined_premium)}{pt.spot != null ? ` · ${cycleSym} $${pt.spot.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : ""}{pt.fees_usd != null ? ` · Fee ${fmtUsd(pt.fees_usd)}` : ""}</small>
                                    </div>
                                  );
                                }}
                              />
                              <Area
                                yAxisId="pnl"
                                type="monotone"
                                dataKey="pnl_usd"
                                name="Gross P&L ($)"
                                stroke="url(#cyclePnlSplitStroke)"
                                strokeWidth={2.5}
                                fill="url(#cyclePnlSplitFill)"
                                activeDot={{ r: 4.5, strokeWidth: 2, stroke: "var(--surface)" }}
                                isAnimationActive={false}
                              />
                              <Line
                                yAxisId="pnl"
                                type="stepAfter"
                                dataKey="sl_usd"
                                name="Stop Loss (SL)"
                                stroke="var(--chart-sl)"
                                strokeWidth={2.2}
                                strokeDasharray="6 4"
                                dot={false}
                                isAnimationActive={false}
                              />
                              <Line
                                yAxisId="pnl"
                                type="stepAfter"
                                dataKey="tp_usd"
                                name="Take Profit (TP)"
                                stroke="var(--chart-tp)"
                                strokeWidth={1.6}
                                strokeDasharray="4 4"
                                dot={false}
                                isAnimationActive={false}
                              />
                              {showCycleSpot && (
                                <Line
                                  yAxisId="spot"
                                  type="monotone"
                                  dataKey="spot"
                                  name={`${cycleSym} Spot ($)`}
                                  stroke="var(--chart-spot)"
                                  strokeWidth={1.25}
                                  strokeOpacity={0.5}
                                  strokeDasharray="2 3"
                                  dot={false}
                                  isAnimationActive={false}
                                />
                              )}
                            </ComposedChart>
                          </ResponsiveContainer>
                        </div>
                        <div className="cycle-legend-row">
                          <span className="cycle-legend-item"><i className="cycle-legend-swatch" style={{ background: "linear-gradient(90deg, var(--gain), var(--loss))" }} /> Gross P&amp;L ($)</span>
                          <span className="cycle-legend-item"><i className="cycle-legend-swatch is-dashed" style={{ color: "var(--chart-sl)" }} /> Stop Loss (SL)</span>
                          <span className="cycle-legend-item"><i className="cycle-legend-swatch is-dashed" style={{ color: "var(--chart-tp)" }} /> Take Profit (TP)</span>
                          {showCycleSpot && (
                            <span className="cycle-legend-item"><i className="cycle-legend-swatch is-dashed" style={{ color: "var(--chart-spot)", opacity: 0.7 }} /> {cycleSym} Spot (secondary)</span>
                          )}
                        </div>
                      </div>
                    )}
                    <p className="hint" style={{ marginTop: "0.35rem", fontSize: "0.73rem" }}>
                      Recorded monitoring samples reflect exit-decision P&amp;L. Older cycles use historical mark candles and hard SL/TP levels.
                    </p>
                  </>
                );
              })()}
            </div>

            <div className="ai-section">
              <h3>Orders Added ({viewCycle.orders.length})</h3>
              <div className="scroll">
                <table className="mobile-cards">
                  <thead>
                    <tr>
                      <th scope="col">Action</th>
                      <th scope="col">Leg</th>
                      <th scope="col">Symbol</th>
                      <th scope="col">Side</th>
                      <th scope="col" className="num">Size</th>
                      <th scope="col" className="num">Entry price</th>
                      <th scope="col" className="num">Mark / exit</th>
                      <th scope="col" className="num">Leg P&amp;L</th>
                      <th scope="col">Order ID</th>
                      <th scope="col">Entry (IST)</th>
                      <th scope="col">Exit (IST)</th>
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
                        <td data-label="Action"><span className={o.action === "EXIT" ? "pill is-exit" : "pill"}>{o.action}</span></td>
                        <td data-label="Leg">{o.leg || "—"}</td>
                        <td data-label="Symbol"><strong>{o.symbol}</strong></td>
                        <td data-label="Side">{(o.side || "—").toUpperCase()}</td>
                        <td data-label="Size" className="num">{o.size ?? "—"}</td>
                        <td data-label="Entry price" className="num">{o.price != null ? fmtUsd(o.price) : "—"}</td>
                        <td data-label="Mark / exit" className="num">{markOrExit != null ? fmtUsd(markOrExit) : "—"}</td>
                        <td data-label="Leg P&amp;L" className={["num", legPnl != null && legPnl > 0 ? "gain" : legPnl != null && legPnl < 0 ? "loss" : ""].join(" ")}>
                          {legPnl != null ? fmtSignedUsd(legPnl, true) : "—"}
                        </td>
                        <td data-label="Order ID"><code>{String(o.order_id ?? "—")}</code></td>
                        <td data-label="Entry (IST)">{fmtIstDateTime(o.time_utc)}</td>
                        <td data-label="Exit (IST)">{o.action === "ENTRY" ? exitTimeStr : fmtIstDateTime(o.time_utc)}</td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </ModalBackdrop>
        );
      })()}
      {confirm.dialog}
    </div>
  );
}
