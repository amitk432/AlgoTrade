import { type FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
  createAlgo,
  deleteAlgo,
  emergencyStopAlgos,
  evaluateAlgoNow,
  listAlgos,
  setAlgoMode,
  toggleAlgo,
  updateAlgo,
  type AlgoPayload,
  type AlgoStrategy,
  type AlgoTradeCycle,
} from "../api/algoApi";
import { AiAdvisorControl } from "../components/modals/AiAdvisorModal";
import { CustomSelect } from "../components/ui/CustomSelect";
import { Icon } from "../components/ui/Icon";
import { SortTh, TablePagination, useTableData } from "../components/ui/TableControls";
import { CollapsiblePanel, DataState, Notice, SectionHeading, requestError } from "../components/ui/Workspace";

const WEEKDAYS = [
  { idx: 0, label: "Mon" },
  { idx: 1, label: "Tue" },
  { idx: 2, label: "Wed" },
  { idx: 3, label: "Thu" },
  { idx: 4, label: "Fri" },
  { idx: 5, label: "Sat" },
  { idx: 6, label: "Sun" },
];

const DEFAULT_FORM: AlgoPayload = {
  name: "Sideways BTC ATM Straddle",
  strategy_type: "btc_atm_straddle",
  execution_mode: "paper",
  symbol: "BTC",
  expiry_mode: "daily",
  entry_time_ist: "21:30",
  exit_time_ist: "17:20",
  exit_next_day: true,
  active_days: [0, 1, 2, 3, 4, 5, 6],
  lots_per_leg: 100,
  leverage: 100,
  margin_mode: "portfolio",
  sideways_filter_enabled: true,
  max_spot_move_pct: 1.2,
  min_combined_premium_usd: 0,
  combined_stop_loss_usd: 50,
  combined_sl_unit: "percent",
  combined_take_profit_usd: 50,
  combined_tp_unit: "percent",
  trailing_sl_enabled: true,
  trailing_sl_activate_usd: 20,
  trailing_activate_unit: "usd",
  trailing_sl_offset_usd: 10,
  trailing_offset_unit: "usd",
  breakeven_enabled: false,
  move_sl_to_breakeven_usd: 10,
  breakeven_unit: "usd",
  breakeven_buffer_usd: 1,
};

function fmtUsd(val: number | null | undefined, signed = false) {
  if (val == null || Number.isNaN(val)) return "—";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    signDisplay: signed ? "exceptZero" : "auto",
  }).format(val);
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

export default function AlgoTradePage({ onOpenKeys }: { onOpenKeys?: () => void }) {
  const qc = useQueryClient();
  const [form, setForm] = useState<AlgoPayload>(DEFAULT_FORM);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [chartAlgoFilter, setChartAlgoFilter] = useState<string>("");
  const [selectedAlgo, setSelectedAlgo] = useState<AlgoStrategy | null>(null);
  const [viewCycle, setViewCycle] = useState<AlgoTradeCycle | null>(null);
  const [notice, setNotice] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (viewCycle) setViewCycle(null);
        else if (selectedAlgo) setSelectedAlgo(null);
        else if (builderOpen) setBuilderOpen(false);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedAlgo, viewCycle, builderOpen]);

  function openCreateModal() {
    setEditingId(null);
    setForm(DEFAULT_FORM);
    setBuilderOpen(true);
  }

  const algosQuery = useQuery({
    queryKey: ["algo-strategies"],
    queryFn: listAlgos,
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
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
      setForm(DEFAULT_FORM);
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

  function startEdit(a: AlgoStrategy) {
    setEditingId(a.id);
    setBuilderOpen(true);
    setSelectedAlgo(null);
    setForm({
      name: a.name,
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
      breakeven_enabled: Boolean(a.breakeven_enabled),
      move_sl_to_breakeven_usd: a.move_sl_to_breakeven_usd ?? 10,
      breakeven_unit: a.breakeven_unit ?? "usd",
      breakeven_buffer_usd: a.breakeven_buffer_usd ?? 1,
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function toggleDay(dayIdx: number) {
    setForm((prev) => {
      const exists = prev.active_days.includes(dayIdx);
      const next = exists ? prev.active_days.filter((d) => d !== dayIdx) : [...prev.active_days, dayIdx].sort();
      return { ...prev, active_days: next.length ? next : prev.active_days };
    });
  }

  const algos = algosQuery.data?.algos ?? [];
  const cycles = algosQuery.data?.cycles ?? [];
  const mainChartRaw = algosQuery.data?.main_chart ?? [];
  const perf = algosQuery.data?.performance;
  const logs = algosQuery.data?.logs ?? [];

  const algosTable = useTableData(algos, {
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
      status: (c) => c.status,
      legs: (c) => c.call_symbol,
      capital: (c) => c.ending_capital_usd ?? c.starting_capital_usd ?? 0,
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
    if (!chartAlgoFilter) return mainChartRaw;
    const id = Number(chartAlgoFilter);
    const chosen = algos.find((a) => a.id === id);
    if (chosen?.stats?.equity_curve?.length) {
      return chosen.stats.equity_curve.map((pt) => ({
        ...pt,
        algo_id: chosen.id,
        algo_name: chosen.name,
      }));
    }
    return mainChartRaw.filter((pt) => pt.algo_id === id);
  }, [algos, chartAlgoFilter, mainChartRaw]);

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

  return (
    <div className="stack">
      <div className="mode-bar">
        <div>
          <h1>Algo Trading</h1>
          <p className="hint">
            Build, save, and activate hedged BTC ATM short straddle strategies with per-strategy P&amp;L statements, sideways filtering, and trailing stop-loss.
          </p>
        </div>
        <div className="portfolio-toolbar">
          <span className="pill pill-gain">{algos.filter((a) => a.is_active).length} Active</span>
          <span className="pill">{algos.length} Saved</span>
          {algos.some((a) => a.is_active) && (
            <button
              type="button"
              className="secondary pill-btn loss"
              onClick={async () => {
                if (!window.confirm("Pause all active Algo Trading strategies? (Open exchange positions will remain untouched.)")) return;
                const res = await emergencyStopAlgos();
                setNotice({ kind: "success", text: `Emergency Stop paused ${res.paused_count} active strategy(s).` });
                void qc.invalidateQueries({ queryKey: ["algos"] });
              }}
            >
              Emergency Stop
            </button>
          )}
          <button
            type="button"
            className="pill-btn"
            onClick={openCreateModal}
          >
            <Icon name="plus" width="14" height="14" /> Create Algo
          </button>
          <AiAdvisorControl module="algo_trade" getContext={getAiContext} onOpenKeys={onOpenKeys} />
        </div>
      </div>

      {notice && <Notice kind={notice.kind}>{notice.text}</Notice>}

      {perf && (
        <section className="panel">
          <dl className="kpis">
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
                {fmtUsd(perf.total_net_pnl_usd, true)}
                <small>Across closed algo cycles</small>
              </dd>
            </div>
            <div>
              <dt>Portfolio Risk Guard</dt>
              <dd>
                Trailing + Breakeven
                <small>Evaluated every 10s</small>
              </dd>
            </div>
          </dl>
        </section>
      )}

      {/* COMPLETE ALGO PERFORMANCE GRAPH ON MAIN PAGE */}
      <section className="panel">
        <SectionHeading
          title={`Algo Performance Curve · ${mainChartTitleName}`}
          description="Cumulative P&L across executed algo trade cycles. Select an algo or click any strategy below for its dedicated P&L statement."
          action={
            algos.length > 0 ? (
              <CustomSelect
                compact
                ariaLabel="Filter performance chart by algo"
                value={chartAlgoFilter}
                onChange={setChartAlgoFilter}
                options={[
                  { value: "", label: `All Algos (${algos.length})` },
                  ...algos.map((a) => ({ value: String(a.id), label: a.name })),
                ]}
              />
            ) : undefined
          }
        />
        {mainChartFiltered.length > 0 ? (
          <div className="chart-frame" aria-label="Algo performance cumulative P&L chart">
            <ResponsiveContainer width="100%" height={250}>
              <AreaChart data={mainChartFiltered}>
                <defs>
                  <linearGradient id="algoMainSplit" x1="0" y1="0" x2="0" y2="1">
                    <stop offset={mainChartOffset} stopColor="#10b981" stopOpacity={0.34} />
                    <stop offset={mainChartOffset} stopColor="#ef4444" stopOpacity={0.32} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                <XAxis dataKey="time" tickFormatter={fmtShortTime} minTickGap={24} tick={{ fontSize: 11, fill: "var(--muted)" }} />
                <YAxis tick={{ fontSize: 11, fill: "var(--muted)" }} tickFormatter={(v) => fmtUsd(Number(v), true)} />
                <ReferenceLine y={0} stroke="var(--border-control)" strokeDasharray="3 3" />
                <Tooltip
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const pt = payload[0].payload as { algo_name: string; time: string; pnl_usd: number; cumulative_pnl_usd: number; status: string };
                    return (
                      <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: "6px", padding: "8px 10px", fontSize: "12px" }}>
                        <div style={{ fontWeight: 700 }}>{pt.algo_name}</div>
                        <div className="hint" style={{ margin: "2px 0" }}>{fmtShortTime(pt.time)} · {pt.status}</div>
                        <div>Cycle P&amp;L: <strong className={pt.pnl_usd >= 0 ? "gain" : "loss"}>{fmtUsd(pt.pnl_usd, true)}</strong></div>
                        <div>Cumulative: <strong className={pt.cumulative_pnl_usd >= 0 ? "gain" : "loss"}>{fmtUsd(pt.cumulative_pnl_usd, true)}</strong></div>
                      </div>
                    );
                  }}
                />
                <Area type="monotone" dataKey="cumulative_pnl_usd" stroke="#10b981" strokeWidth={2} fill="url(#algoMainSplit)" isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <DataState
            title={`Awaiting completed cycles for ${mainChartTitleName}`}
            detail="Once your active algo enters and closes a straddle cycle (or logs P&L samples), its cumulative equity curve appears here."
          />
        )}
      </section>

      {/* SAVED ALGOS TABLE (NO HORIZONTAL SCROLL ON DESKTOP, ICON ACTIONS + TOOLTIPS) */}
      <section className="panel">
        <SectionHeading
          title={`Saved Algos (${algos.length})`}
          description="Hover any row for full parameters, or click to open its P&L statement, equity graph, cycles, and logs."
          action={
            <button type="button" className="secondary" onClick={openCreateModal}>
              <Icon name="plus" width="14" height="14" /> Create Algo
            </button>
          }
        />
        {algosQuery.isPending ? (
          <DataState kind="loading" title="Loading saved algos…" />
        ) : algos.length === 0 ? (
          <DataState
            title="No saved algos yet"
            detail="Click Create Algo to configure your first BTC sideways ATM straddle strategy."
          />
        ) : (
          <>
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
                        <strong>{a.name}</strong>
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
                          onChange={(v) =>
                            modeMut.mutate({ id: a.id, execution_mode: v as "paper" | "live" })
                          }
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
                        title={`${st?.total_cycles ?? 0} cycles · Win rate: ${st?.win_rate_pct != null ? `${st.win_rate_pct}%` : "—"}`}
                      >
                        <strong>{fmtUsd(st?.net_pnl_usd ?? 0, true)}</strong>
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
                            onClick={() => toggleMut.mutate(a.id)}
                          >
                            <Icon name={a.is_active ? "pause" : "play"} width="15" height="15" />
                          </button>
                          <button
                            type="button"
                            className="icon-button"
                            title="Check & Evaluate Now"
                            aria-label={`Evaluate ${a.name} now`}
                            disabled={evalMut.isPending}
                            onClick={() => evalMut.mutate(a.id)}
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
                            className="icon-button loss"
                            title="Delete Algo Strategy"
                            aria-label={`Delete ${a.name}`}
                            disabled={delMut.isPending}
                            onClick={() => {
                              if (window.confirm(`Delete algo "${a.name}"?`)) delMut.mutate(a.id);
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
      </section>

      {/* CREATE / EDIT ALGO POP-UP MODAL */}
      {builderOpen && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setBuilderOpen(false);
          }}
        >
        <section className="panel modal-dialog modal-wide" role="dialog" aria-modal="true" aria-labelledby="algo-builder-title">
          <header className="modal-head">
            <div>
              <h2 id="algo-builder-title">{editingId != null ? "Edit Algo Strategy" : "Create & Save Algo Strategy"}</h2>
              <p>Sells both ATM Call &amp; Put of BTC during sideways windows and protects combined portfolio P&amp;L with a trailing stop-loss.</p>
            </div>
            <button type="button" className="icon-button" aria-label="Close" onClick={() => setBuilderOpen(false)}>
              <Icon name="close" width="18" height="18" />
            </button>
          </header>
          <form
            className="form"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              saveMut.mutate();
            }}
          >
            <div className="algo-form-section">
              <h3>1. Strategy Identity &amp; Schedule (IST)</h3>
              <div className="algo-form-grid">
                <label>
                  Algo Name
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="e.g. Night Sideways BTC Straddle"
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
                <div>
                  <div className="hint" style={{ margin: "0 0 6px" }}>Exit Schedule</div>
                  <label className="algo-toggle-check" style={{ minHeight: "var(--control)" }}>
                    <input
                      type="checkbox"
                      checked={form.exit_next_day}
                      onChange={(e) => setForm({ ...form, exit_next_day: e.target.checked })}
                    />
                    <span>Exit Next Day (+1d)</span>
                  </label>
                </div>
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
                    value={form.lots_per_leg}
                    onChange={(e) => setForm({ ...form, lots_per_leg: Number(e.target.value) || 100 })}
                  />
                </label>
                <label>
                  Leverage (1x–200x)
                  <input
                    type="number"
                    min="1"
                    max="200"
                    required
                    value={form.leverage}
                    onChange={(e) => setForm({ ...form, leverage: Number(e.target.value) || 100 })}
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
                    <span>Require Sideways BTC Filter</span>
                  </label>
                  <small className="muted">Skips entry if BTC moved sharply over the last 2 hours</small>
                </div>
                <div className="algo-form-grid-2">
                  <label>
                    Max BTC Move % (Sideways)
                    <input
                      type="number"
                      min="0.1"
                      step="0.1"
                      value={form.max_spot_move_pct}
                      disabled={!form.sideways_filter_enabled}
                      onChange={(e) => setForm({ ...form, max_spot_move_pct: Number(e.target.value) || 1.2 })}
                    />
                  </label>
                  <label>
                    Min Combined Premium (USD)
                    <input
                      type="number"
                      min="0"
                      step="5"
                      value={form.min_combined_premium_usd}
                      onChange={(e) => setForm({ ...form, min_combined_premium_usd: Number(e.target.value) || 0 })}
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
                      value={form.combined_stop_loss_usd}
                      onChange={(e) => setForm({ ...form, combined_stop_loss_usd: Number(e.target.value) || 50 })}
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
                      value={form.combined_take_profit_usd}
                      onChange={(e) => setForm({ ...form, combined_take_profit_usd: Number(e.target.value) || 50 })}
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
                    Breakeven Activation ({(form.breakeven_unit ?? "usd") === "percent" ? "% of TP" : (form.breakeven_unit ?? "usd") === "percent_sl" ? "% of SL" : "USD"})
                    <div className="input-unit-row">
                      <input
                        type="number"
                        min="0"
                        step="0.5"
                        disabled={!form.breakeven_enabled}
                        value={form.move_sl_to_breakeven_usd}
                        onChange={(e) => setForm({ ...form, move_sl_to_breakeven_usd: Number(e.target.value) || 0 })}
                      />
                      <CustomSelect
                        compact
                        align="right"
                        ariaLabel="Algo breakeven unit"
                        disabled={!form.breakeven_enabled}
                        value={form.breakeven_unit ?? "usd"}
                        onChange={(v) => setForm({ ...form, breakeven_unit: v as "usd" | "percent" | "percent_sl" })}
                        options={[
                          { value: "usd", label: "USD ($)" },
                          { value: "percent", label: "% of TP" },
                          { value: "percent_sl", label: "% of SL" },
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
                      value={form.breakeven_buffer_usd}
                      onChange={(e) => setForm({ ...form, breakeven_buffer_usd: Number(e.target.value) || 0 })}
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
                    Trailing Activation Profit ({(form.trailing_activate_unit ?? "usd") === "percent" ? "% of TP" : (form.trailing_activate_unit ?? "usd") === "percent_sl" ? "% of SL" : "USD"})
                    <div className="input-unit-row">
                      <input
                        type="number"
                        min="0"
                        step="1"
                        disabled={!form.trailing_sl_enabled}
                        value={form.trailing_sl_activate_usd}
                        onChange={(e) => setForm({ ...form, trailing_sl_activate_usd: Number(e.target.value) || 0 })}
                      />
                      <CustomSelect
                        compact
                        align="right"
                        ariaLabel="Algo trailing activation unit"
                        disabled={!form.trailing_sl_enabled}
                        value={form.trailing_activate_unit ?? "usd"}
                        onChange={(v) => setForm({ ...form, trailing_activate_unit: v as "usd" | "percent" | "percent_sl" })}
                        options={[
                          { value: "usd", label: "USD ($)" },
                          { value: "percent", label: "% of TP" },
                          { value: "percent_sl", label: "% of SL" },
                        ]}
                      />
                    </div>
                  </label>
                  <label>
                    Trailing Offset from Peak ({(form.trailing_offset_unit ?? "usd") === "percent" ? "% of Peak" : (form.trailing_offset_unit ?? "usd") === "percent_sl" ? "% of SL" : "USD"})
                    <div className="input-unit-row">
                      <input
                        type="number"
                        min="1"
                        step="1"
                        disabled={!form.trailing_sl_enabled}
                        value={form.trailing_sl_offset_usd}
                        onChange={(e) => setForm({ ...form, trailing_sl_offset_usd: Number(e.target.value) || 10 })}
                      />
                      <CustomSelect
                        compact
                        align="right"
                        ariaLabel="Algo trailing offset unit"
                        disabled={!form.trailing_sl_enabled}
                        value={form.trailing_offset_unit ?? "usd"}
                        onChange={(v) => setForm({ ...form, trailing_offset_unit: v as "usd" | "percent" | "percent_sl" })}
                        options={[
                          { value: "usd", label: "USD ($)" },
                          { value: "percent", label: "% of Peak" },
                          { value: "percent_sl", label: "% of SL" },
                        ]}
                      />
                    </div>
                  </label>
                </div>
              </div>
            </div>

            <div className="actions end">
              {editingId != null && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    setEditingId(null);
                    setForm(DEFAULT_FORM);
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
        </section>
        </div>
      )}

      {/* SAVED ALGO TRADE HISTORY */}
      <CollapsiblePanel
        title={`Saved Algo Trade History (${cycles.length})`}
        description="Persisted algo cycles in PostgreSQL showing capital performance and orders placed. Click View for full breakdown."
        defaultOpen={false}
      >
        {cycles.length === 0 ? (
          <DataState title="No algo trade cycles recorded yet" detail="Entries and exits from your algos are saved here automatically." />
        ) : (
          <>
          <div className="scroll">
            <table className="mobile-cards algo-saved-table">
              <thead>
                <tr>
                  <SortTh label="Entry (IST)" sortKey="entry" sort={cyclesTable.sort} onSort={cyclesTable.toggleSort} />
                  <SortTh label="Algo" sortKey="algo" sort={cyclesTable.sort} onSort={cyclesTable.toggleSort} />
                  <SortTh label="Status" sortKey="status" sort={cyclesTable.sort} onSort={cyclesTable.toggleSort} />
                  <SortTh label="Straddle Legs" sortKey="legs" sort={cyclesTable.sort} onSort={cyclesTable.toggleSort} />
                  <SortTh label="Capital Start → End" sortKey="capital" sort={cyclesTable.sort} onSort={cyclesTable.toggleSort} num />
                  <SortTh label="Net P&L" sortKey="net_pnl" sort={cyclesTable.sort} onSort={cyclesTable.toggleSort} num />
                  <th />
                </tr>
              </thead>
              <tbody>
                {cyclesTable.pagedRows.map((c) => (
                  <tr key={c.id}>
                    <td data-label="Entry (IST)">{fmtIstDateTime(c.entry_time_utc)}</td>
                    <td data-label="Algo">
                      <strong>{c.algo_name}</strong>
                      <div className="hint" style={{ margin: 0 }}>{c.mode.toUpperCase()} · {c.leverage}x · {c.lots_per_leg} lots</div>
                    </td>
                    <td data-label="Status"><span className={c.status === "open" ? "pill pill-gain" : "pill"}>{c.status.toUpperCase()}</span></td>
                    <td data-label="Straddle Legs" className="mobile-span-2">
                      <div style={{ fontSize: "0.82rem" }}>{c.call_symbol}</div>
                      <div style={{ fontSize: "0.82rem" }}>{c.put_symbol}</div>
                    </td>
                    <td data-label="Capital Start → End" className="num">
                      {fmtUsd(c.starting_capital_usd)} → {fmtUsd(c.ending_capital_usd)}
                      {c.capital_return_pct != null && (
                        <div className="hint" style={{ margin: 0 }}>{c.capital_return_pct > 0 ? `+${c.capital_return_pct}%` : `${c.capital_return_pct}%`}</div>
                      )}
                    </td>
                    <td data-label="Net P&L" className={["num", c.net_pnl_usd > 0 ? "gain" : c.net_pnl_usd < 0 ? "loss" : ""].join(" ")}>
                      <strong>{fmtUsd(c.net_pnl_usd, true)}</strong>
                    </td>
                    <td className="num actions-cell">
                      <button type="button" className="secondary row-action" onClick={() => setViewCycle(c)}>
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
        defaultOpen={false}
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
                  <SortTh label="BTC Spot" sortKey="spot" sort={logsTable.sort} onSort={logsTable.toggleSort} num />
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

      {/* POPUP 1: CLICKED ALGO STRATEGY DETAILS, P&L STATEMENT & EQUITY GRAPH */}
      {activeModalAlgo && (
        <div className="modal-backdrop" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) setSelectedAlgo(null); }}>
          <section className="panel modal-dialog modal-xl" role="dialog" aria-modal="true" aria-labelledby="algo-detail-title">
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
                    {fmtUsd(activeModalAlgo.stats?.gross_pnl_usd ?? 0, true)}
                    <small>Fees: {fmtUsd(activeModalAlgo.stats?.fees_usd ?? 0)}</small>
                  </dd>
                </div>
                <div>
                  <dt>Net P&amp;L Statement</dt>
                  <dd className={(activeModalAlgo.stats?.net_pnl_usd ?? 0) >= 0 ? "gain" : "loss"}>
                    {fmtUsd(activeModalAlgo.stats?.net_pnl_usd ?? 0, true)}
                    <small>Best {fmtUsd(activeModalAlgo.stats?.best_cycle_usd, true)} · Worst {fmtUsd(activeModalAlgo.stats?.worst_cycle_usd, true)}</small>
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
                            <stop offset={modalAlgoOffset} stopColor="#10b981" stopOpacity={0.34} />
                            <stop offset={modalAlgoOffset} stopColor="#ef4444" stopOpacity={0.32} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                        <XAxis dataKey="time" tickFormatter={fmtShortTime} minTickGap={20} tick={{ fontSize: 11, fill: "var(--muted)" }} />
                        <YAxis tick={{ fontSize: 11, fill: "var(--muted)" }} tickFormatter={(v) => fmtUsd(Number(v), true)} />
                        <ReferenceLine y={0} stroke="var(--border-control)" strokeDasharray="3 3" />
                        <Tooltip
                          contentStyle={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--text)", borderRadius: "6px" }}
                          labelFormatter={(l) => fmtShortTime(String(l))}
                          formatter={(v: number) => [fmtUsd(v, true), `${activeModalAlgo.name} Cumulative P&L`]}
                        />
                        <Area type="monotone" dataKey="cumulative_pnl_usd" stroke="#10b981" strokeWidth={2} fill="url(#algoModalSplit)" isAnimationActive={false} />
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
                          <th>Status</th>
                          <th>Legs</th>
                          <th className="num">Capital Start → End</th>
                          <th className="num">Net P&amp;L</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {cycles
                          .filter((c) => c.algo_id === activeModalAlgo.id)
                          .map((c) => (
                            <tr key={c.id}>
                              <td>{fmtShortTime(c.entry_time_utc || "")}</td>
                              <td><span className="pill">{c.status.toUpperCase()}</span></td>
                              <td>{c.call_symbol} / {c.put_symbol}</td>
                              <td className="num">{fmtUsd(c.starting_capital_usd)} → {fmtUsd(c.ending_capital_usd)}</td>
                              <td className={["num", c.net_pnl_usd >= 0 ? "gain" : "loss"].join(" ")}><strong>{fmtUsd(c.net_pnl_usd, true)}</strong></td>
                              <td className="num">
                                <button type="button" className="secondary row-action" onClick={() => setViewCycle(c)}>View</button>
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

      {/* POPUP 2: INDIVIDUAL CYCLE ORDERS & CAPITAL BREAKDOWN */}
      {viewCycle && (
        <div className="modal-backdrop" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) setViewCycle(null); }}>
          <section className="panel modal-dialog modal-xl" role="dialog" aria-modal="true" aria-labelledby="cycle-detail-title">
            <header className="modal-head">
              <div>
                <h2 id="cycle-detail-title">{viewCycle.algo_name} · Cycle #{viewCycle.id}</h2>
                <p className="hint">
                  {viewCycle.mode.toUpperCase()} · {viewCycle.leverage}x ({viewCycle.margin_mode}) · {viewCycle.lots_per_leg} lots/leg
                </p>
              </div>
              <button type="button" className="icon-button" aria-label="Close cycle detail" onClick={() => setViewCycle(null)}>
                <Icon name="close" width="18" height="18" />
              </button>
            </header>

            <dl className="kpis">
              <div>
                <dt>Starting Capital</dt>
                <dd>{fmtUsd(viewCycle.starting_capital_usd)}</dd>
              </div>
              <div>
                <dt>Ending Capital</dt>
                <dd>
                  {fmtUsd(viewCycle.ending_capital_usd)}
                  {viewCycle.capital_return_pct != null && (
                    <small>{viewCycle.capital_return_pct > 0 ? `+${viewCycle.capital_return_pct}%` : `${viewCycle.capital_return_pct}%`} return</small>
                  )}
                </dd>
              </div>
              <div>
                <dt>Net P&amp;L</dt>
                <dd className={viewCycle.net_pnl_usd > 0 ? "gain" : viewCycle.net_pnl_usd < 0 ? "loss" : ""}>
                  {fmtUsd(viewCycle.net_pnl_usd, true)}
                  <small>Peak: {fmtUsd(viewCycle.peak_pnl_usd, true)}</small>
                </dd>
              </div>
              <div>
                <dt>BTC Spot Entry → Exit</dt>
                <dd>
                  {fmtUsd(viewCycle.entry_spot_usd)} → {fmtUsd(viewCycle.exit_spot_usd)}
                  <small>Entry Prem: {fmtUsd(viewCycle.entry_combined_premium_usd)}</small>
                </dd>
              </div>
            </dl>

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
                      <th className="num">Price</th>
                      <th>Order ID</th>
                      <th>Time (IST)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {viewCycle.orders.map((o, idx) => (
                      <tr key={`${o.order_id ?? idx}-${idx}`}>
                        <td><span className="pill">{o.action}</span></td>
                        <td>{o.leg || "—"}</td>
                        <td><strong>{o.symbol}</strong></td>
                        <td>{(o.side || "—").toUpperCase()}</td>
                        <td className="num">{o.size ?? "—"}</td>
                        <td className="num">{o.price != null ? fmtUsd(o.price) : "—"}</td>
                        <td><code>{String(o.order_id ?? "—")}</code></td>
                        <td>{fmtIstDateTime(o.time_utc)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
