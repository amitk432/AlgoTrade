import { useMutation, useQuery } from "@tanstack/react-query";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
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
  getGoldOptionsChain,
  getGoldOptionsStraddleDates,
  runGoldOptionsStraddleBacktest,
  type GoldOptionsStraddleRequest,
  type GoldOptionsStraddleResponse,
  type GoldOptionsStraddleTrade,
} from "../../api/goldApi";
import { downloadCsv } from "../../utils/csv";
import { formatMoney } from "../../utils/finance";
import { INR_PER_USD } from "./BacktestCurrency";
import { useBalanceVisibility } from "../ui/BalanceVisibility";
import { CHART_GRID_PROPS, CHART_TICK, CHART_TOOLTIP_STYLE } from "../../utils/chartTheme";
import { AiAdvisorControl } from "../modals/AiAdvisorModal";
import { CustomSelect } from "../ui/CustomSelect";
import { getProfile } from "../../api/profileApi";
import { Icon } from "../ui/Icon";
import { SortTh, TablePagination, useTableData } from "../ui/TableControls";
import {
  CollapsiblePanel,
  DataError,
  DataState,
  InfoTip,
  Notice,
  SectionHeading,
  useDialogA11y,
  requestError,
} from "../ui/Workspace";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const EXIT_REASON_LABELS: Record<string, string> = {
  stop_loss: "Stop loss",
  take_profit: "Take profit",
  breakeven_stop: "Breakeven SL",
  trailing_stop_loss: "Trailing SL",
  scheduled_exit: "Scheduled / Expiry",
};

function isoShift(baseIso: string, deltaDays: number): string {
  const d = new Date(`${baseIso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

function zeroSplitOffset(values: number[]): number {
  if (!values.length) return 0.5;
  const max = Math.max(...values);
  const min = Math.min(...values);
  if (max <= 0) return 0;
  if (min >= 0) return 1;
  return max / (max - min);
}

export function GoldOptionsBacktest() {
  const [hiddenBalances] = useBalanceVisibility();
  const [currency, setCurrency] = useState<"USD" | "INR">("USD");
  const [view, setView] = useState<"configure" | "results">("configure");
  const [expiryMode, setExpiryMode] = useState<"daily" | "next_day" | "weekly">("daily");
  const [chainOpen, setChainOpen] = useState(false);
  const profileQuery = useQuery({ queryKey: ["user-profile"], queryFn: getProfile, staleTime: 60_000, retry: false });
  const defaultsAppliedRef = useRef(false);

  const metaQuery = useQuery({
    queryKey: ["gold-options", "straddle-dates"],
    queryFn: getGoldOptionsStraddleDates,
    retry: 1,
  });

  const chainQuery = useQuery({
    queryKey: ["gold-options", "chain", expiryMode],
    queryFn: () => getGoldOptionsChain(expiryMode),
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
    retry: 1,
  });

  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [entryTimeIst, setEntryTimeIst] = useState("22:00");
  const [exitTimeIst, setExitTimeIst] = useState("09:00");
  const [holdUntilExpiry, setHoldUntilExpiry] = useState(false);
  const [exitNextDay, setExitNextDay] = useState(true);
  const [weekdays, setWeekdays] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
  const [lotsPerLeg, setLotsPerLeg] = useState<number>(1000);
  const [initialCapitalUsd, setInitialCapitalUsd] = useState<number>(100);
  const [sidewaysFilterEnabled, setSidewaysFilterEnabled] = useState(false);
  const [maxSpotMovePct, setMaxSpotMovePct] = useState<number>(1.2);
  const [slValue, setSlValue] = useState<number>(50);
  const [slUnit, setSlUnit] = useState<"percent" | "points" | "usd">("percent");
  const [tpValue, setTpValue] = useState<number>(50);
  const [tpUnit, setTpUnit] = useState<"percent" | "points" | "usd">("percent");
  const [breakevenEnabled, setBreakevenEnabled] = useState(true);
  const [breakevenActivationUsd, setBreakevenActivationUsd] = useState<number>(20);
  const [breakevenActivationUnit, setBreakevenActivationUnit] = useState<"usd" | "percent">("percent");
  const [breakevenBufferUsd, setBreakevenBufferUsd] = useState<number>(1);
  const [trailingSlEnabled, setTrailingSlEnabled] = useState(true);
  const [trailingActivationUsd, setTrailingActivationUsd] = useState<number>(20);
  const [trailingActivationUnit, setTrailingActivationUnit] = useState<"usd" | "percent">("percent");
  const [trailingOffsetUsd, setTrailingOffsetUsd] = useState<number>(50);
  const [trailingOffsetUnit, setTrailingOffsetUnit] = useState<"usd" | "percent">("percent");
  const [disableTpOnTrailing, setDisableTpOnTrailing] = useState<boolean>(false);
  const [feeBps, setFeeBps] = useState<number>(0);
  const [slippagePoints, setSlippagePoints] = useState<number>(0);

  const [formNotice, setFormNotice] = useState<{ kind: "error" | "info"; text: string } | null>(null);
  const [result, setResult] = useState<GoldOptionsStraddleResponse | null>(null);
  const [processTrade, setProcessTrade] = useState<GoldOptionsStraddleTrade | null>(null);
  const processDialogRef = useRef<HTMLElement>(null);
  const closeProcess = useCallback(() => setProcessTrade(null), []);
  useDialogA11y(Boolean(processTrade), closeProcess, processDialogRef);

  useEffect(() => {
    const u = profileQuery.data;
    if (!u || defaultsAppliedRef.current) return;
    defaultsAppliedRef.current = true;
    if (u.default_expiry_mode) setExpiryMode(u.default_expiry_mode);
  }, [profileQuery.data]);

  useEffect(() => {
    if (!metaQuery.data) return;
    if (!endDate) setEndDate(metaQuery.data.end_date);
    if (!startDate) setStartDate(metaQuery.data.min_date || metaQuery.data.start_date);
  }, [metaQuery.data, startDate, endDate]);

  const runMut = useMutation({
    mutationFn: (payload: GoldOptionsStraddleRequest) => runGoldOptionsStraddleBacktest(payload),
    onSuccess: (data) => {
      setResult(data);
      setView("results");
      setFormNotice(null);
    },
    onError: (err) => {
      setFormNotice({ kind: "error", text: requestError(err, "Gold options straddle backtest failed.") });
    },
  });

  function applyPresetDays(days: number) {
    const baseEnd = metaQuery.data?.end_date || new Date().toISOString().slice(0, 10);
    setEndDate(baseEnd);
    setStartDate(isoShift(baseEnd, -days));
  }

  function applyCompleteData() {
    const baseEnd = metaQuery.data?.end_date || new Date().toISOString().slice(0, 10);
    const baseStart = metaQuery.data?.min_date || metaQuery.data?.start_date || "2023-01-02";
    setEndDate(baseEnd);
    setStartDate(baseStart);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!startDate || !endDate) {
      setFormNotice({ kind: "error", text: "Select start and end dates." });
      return;
    }
    if (endDate < startDate) {
      setFormNotice({ kind: "error", text: "End date must be on or after start date." });
      return;
    }
    if (!weekdays.length) {
      setFormNotice({ kind: "error", text: "Select at least one weekday." });
      return;
    }
    if (!Number.isFinite(lotsPerLeg) || lotsPerLeg < 1) {
      setFormNotice({ kind: "error", text: "Lots per leg must be at least 1." });
      return;
    }
    if (!Number.isFinite(initialCapitalUsd) || initialCapitalUsd <= 0) {
      setFormNotice({ kind: "error", text: "Initial capital must be greater than $0." });
      return;
    }
    if (!Number.isFinite(slValue) || slValue <= 0) {
      setFormNotice({ kind: "error", text: "Combined Stop Loss must be greater than 0." });
      return;
    }
    if (!Number.isFinite(tpValue) || tpValue <= 0) {
      setFormNotice({ kind: "error", text: "Combined Take Profit must be greater than 0." });
      return;
    }
    if (tpUnit === "percent" && tpValue > 100) {
      setFormNotice({ kind: "error", text: "Take Profit cannot exceed 100% of entry premium." });
      return;
    }
    if (breakevenEnabled) {
      if (!Number.isFinite(breakevenActivationUsd) || breakevenActivationUsd < 0) {
        setFormNotice({ kind: "error", text: "Breakeven activation must be 0 or greater." });
        return;
      }
      if (breakevenActivationUnit === "percent" && breakevenActivationUsd > 100) {
        setFormNotice({ kind: "error", text: "Breakeven activation percentage cannot exceed 100% of TP." });
        return;
      }
      if (!Number.isFinite(breakevenBufferUsd) || breakevenBufferUsd < 0) {
        setFormNotice({ kind: "error", text: "Breakeven profit buffer must be 0 or greater." });
        return;
      }
    }
    if (trailingSlEnabled) {
      if (!Number.isFinite(trailingActivationUsd) || trailingActivationUsd < 0) {
        setFormNotice({ kind: "error", text: "Trailing SL activation must be 0 or greater." });
        return;
      }
      if (trailingActivationUnit === "percent" && trailingActivationUsd > 100) {
        setFormNotice({ kind: "error", text: "Trailing SL activation percentage cannot exceed 100% of TP." });
        return;
      }
      if (!Number.isFinite(trailingOffsetUsd) || trailingOffsetUsd <= 0) {
        setFormNotice({ kind: "error", text: "Trailing offset must be greater than 0." });
        return;
      }
      if (trailingOffsetUnit === "percent" && trailingOffsetUsd > 100) {
        setFormNotice({ kind: "error", text: "Trailing offset percentage from peak cannot exceed 100%." });
        return;
      }
    }
    setFormNotice(null);
    runMut.mutate({
      start_date: startDate,
      end_date: endDate,
      entry_time_ist: entryTimeIst,
      exit_time_ist: holdUntilExpiry ? null : exitTimeIst,
      exit_next_day: exitNextDay,
      weekdays,
      lots_per_leg: lotsPerLeg,
      initial_capital_usd: initialCapitalUsd,
      sideways_filter_enabled: sidewaysFilterEnabled,
      max_spot_move_pct: maxSpotMovePct,
      sl_value: slValue,
      sl_unit: slUnit,
      tp_value: tpValue,
      tp_unit: tpUnit,
      breakeven_enabled: breakevenEnabled,
      breakeven_activation_usd: breakevenActivationUsd,
      breakeven_activation_unit: breakevenActivationUnit,
      breakeven_buffer_usd: breakevenBufferUsd,
      trailing_sl_enabled: trailingSlEnabled,
      trailing_activation_usd: trailingActivationUsd,
      trailing_activation_unit: trailingActivationUnit,
      trailing_offset_usd: trailingOffsetUsd,
      trailing_offset_unit: trailingOffsetUnit,
      disable_tp_on_trailing: disableTpOnTrailing,
      fee_bps: feeBps,
      slippage_points: slippagePoints,
    });
  }

  const fmtVal = (usdVal: number | string | null | undefined, signed = false) => {
    if (hiddenBalances) return "••••••";
    if (usdVal == null || usdVal === "") return "—";
    const num = Number(usdVal);
    if (!Number.isFinite(num)) return "—";
    return formatMoney(currency === "INR" ? num * INR_PER_USD : num, currency, undefined, signed);
  };

  const tradesTable = useTableData(result?.trades ?? [], {
    defaultSort: { key: "date", dir: "desc" },
    accessors: {
      date: (r) => r.date,
      strike: (r) => Number(r.strike),
      spot: (r) => Number(r.spot_at_entry),
      entry_prem: (r) => Number(r.combined_entry_price_usd),
      net: (r) => Number(r.net_pnl_usd),
      ret: (r) => Number(r.return_pct),
      reason: (r) => r.exit_reason,
    },
  });

  const eqOffset = useMemo(
    () => zeroSplitOffset((result?.equity_curve ?? []).map((p) => p.cumulative_pnl_usd)),
    [result],
  );

  const liveChain = chainQuery.data;

  return (
    <div className="stack">
      <div className="subtabs-bar" style={{ justifyContent: "space-between" }}>
        <div className="seg-group" role="tablist" aria-label="Gold Options Straddle views">
          <button
            type="button"
            role="tab"
            aria-selected={view === "configure"}
            className={view === "configure" ? "btn-sm active" : "btn-sm secondary"}
            onClick={() => setView("configure")}
          >
            Configure &amp; Run
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === "results"}
            disabled={!result}
            className={view === "results" ? "btn-sm active" : "btn-sm secondary"}
            onClick={() => setView("results")}
          >
            Results {result ? `(${result.traded_sessions})` : ""}
          </button>
        </div>

        <div className="actions">
          <div className="seg-group" role="group" aria-label="Display currency">
            {(["USD", "INR"] as const).map((cur) => (
              <button
                key={cur}
                type="button"
                className={currency === cur ? "btn-sm active" : "btn-sm secondary"}
                onClick={() => setCurrency(cur)}
              >
                {cur}
              </button>
            ))}
          </div>
          <Link className="button secondary btn-sm" to="/algo-trade?asset=gold">
            Gold Options Algo (Live / Paper) →
          </Link>
          <AiAdvisorControl
            module="manual_backtest"
            label="AI Advisor"
            getContext={() => ({
              symbol: "XAUT",
              start_date: startDate,
              end_date: endDate,
              lots_per_leg: lotsPerLeg,
              sl_value: slValue,
              sl_unit: slUnit,
              tp_value: tpValue,
              tp_unit: tpUnit,
              summary: result ? { traded: result.traded_sessions, net_pnl_usd: result.net_pnl_usd, win_rate_pct: result.win_rate_pct } : undefined,
            })}
          />
        </div>
      </div>

      {/* LIVE DELTA EXCHANGE XAUT OPTIONS BAR */}
      <section className="panel">
        <SectionHeading
          title="Delta Exchange India · Live Gold (XAUT) Options Feed"
          description="Live mark, bid/ask, IV, Greeks, and 21:30 IST daily settlement contracts fetched directly from Delta Exchange API."
          action={
            <div className="actions">
              <CustomSelect
                compact
                ariaLabel="Preview expiry cycle"
                value={expiryMode}
                onChange={(v) => setExpiryMode(v as "daily" | "next_day" | "weekly")}
                options={[
                  { value: "daily", label: "Daily (0DTE)" },
                  { value: "next_day", label: "Next Day" },
                  { value: "weekly", label: "Weekly" },
                ]}
              />
              <button type="button" className="secondary btn-sm" onClick={() => setChainOpen((o) => !o)}>
                {chainOpen ? "Hide Option Chain" : `View Option Chain (${liveChain?.chain.length ?? 0})`}
              </button>
            </div>
          }
        />
        {chainQuery.isError ? (
          <DataError error={chainQuery.error} retry={() => void chainQuery.refetch()} title="Could not fetch Delta Exchange XAUT options" />
        ) : chainQuery.isPending ? (
          <DataState kind="loading" title="Fetching live XAUT option prices from Delta Exchange…" />
        ) : liveChain ? (
          <div className="stack">
            <dl className="kpis">
              <div>
                <dt>XAUT Spot (.DEXAUTUSD)</dt>
                <dd className="mono">
                  {liveChain.spot_usd != null ? `$${liveChain.spot_usd.toLocaleString()}` : "—"}
                  <small>{liveChain.contract_count} listed contracts · {liveChain.settlement_ist}</small>
                </dd>
              </div>
              <div>
                <dt>ATM Straddle Strike</dt>
                <dd className="mono">
                  {liveChain.atm?.strike != null ? `$${liveChain.atm.strike.toLocaleString()}` : "—"}
                  <small>Expiry {liveChain.atm?.expiry_date ?? liveChain.active_expiry ?? "—"}</small>
                </dd>
              </div>
              <div>
                <dt>Combined ATM Premium</dt>
                <dd className="mono">
                  {liveChain.atm ? `$${liveChain.atm.combined_mark_usd.toFixed(2)}` : "—"}
                  <small>
                    {liveChain.atm
                      ? `Bid $${liveChain.atm.combined_bid_usd.toFixed(2)} · 100 lots = $${liveChain.atm.credit_100_lots_usd.toFixed(2)}`
                      : "No matching ATM pair"}
                  </small>
                </dd>
              </div>
              <div>
                <dt>ATM Call / Put Legs</dt>
                <dd className="mono" style={{ fontSize: "0.95rem" }}>
                  {liveChain.atm?.call && liveChain.atm?.put
                    ? `CE $${liveChain.atm.call.mark_price.toFixed(2)} · PE $${liveChain.atm.put.mark_price.toFixed(2)}`
                    : "—"}
                  <small>
                    {liveChain.atm?.call && liveChain.atm?.put
                      ? `IV ${liveChain.atm.call.mark_iv ?? "—"}% / ${liveChain.atm.put.mark_iv ?? "—"}%`
                      : "Waiting for quotes"}
                  </small>
                </dd>
              </div>
            </dl>

            {chainOpen && liveChain.chain.length > 0 && (
              <div className="scroll">
                <table aria-label="Live Delta Exchange XAUT Option Chain">
                  <thead>
                    <tr>
                      <th className="num">CE Bid / Ask</th>
                      <th className="num">CE Mark</th>
                      <th className="num">CE IV%</th>
                      <th className="num">CE Δ</th>
                      <th className="num">Strike</th>
                      <th className="num">PE Δ</th>
                      <th className="num">PE IV%</th>
                      <th className="num">PE Mark</th>
                      <th className="num">PE Bid / Ask</th>
                    </tr>
                  </thead>
                  <tbody>
                    {liveChain.chain.map((row) => {
                      const isAtm = row.strike === liveChain.atm?.strike;
                      return (
                        <tr key={row.strike} className={isAtm ? "is-selected" : undefined}>
                          <td className="num mono">
                            {row.call?.best_bid != null ? `${row.call.best_bid.toFixed(2)} / ${row.call.best_ask?.toFixed(2) ?? "—"}` : "—"}
                          </td>
                          <td className="num mono"><strong>{row.call ? row.call.mark_price.toFixed(2) : "—"}</strong></td>
                          <td className="num mono">{row.call?.mark_iv != null ? `${row.call.mark_iv}%` : "—"}</td>
                          <td className="num mono">{row.call?.delta != null ? row.call.delta.toFixed(2) : "—"}</td>
                          <td className="num mono">
                            <strong>${row.strike}</strong>
                            {isAtm && <span className="pill pill-gold" style={{ marginLeft: 6 }}>ATM</span>}
                          </td>
                          <td className="num mono">{row.put?.delta != null ? row.put.delta.toFixed(2) : "—"}</td>
                          <td className="num mono">{row.put?.mark_iv != null ? `${row.put.mark_iv}%` : "—"}</td>
                          <td className="num mono"><strong>{row.put ? row.put.mark_price.toFixed(2) : "—"}</strong></td>
                          <td className="num mono">
                            {row.put?.best_bid != null ? `${row.put.best_bid.toFixed(2)} / ${row.put.best_ask?.toFixed(2) ?? "—"}` : "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : null}
      </section>

      {formNotice && <Notice kind={formNotice.kind}>{formNotice.text}</Notice>}

      {view === "configure" && (
        <form className="gold-config-layout btc-config" onSubmit={handleSubmit}>
          <div className="stack">
            <section className="panel replay-group">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: "var(--s2)", flexWrap: "wrap" }}>
                <h2>Entry schedule</h2>
                <small className="muted">IST · Settlement 21:30 IST</small>
              </div>
              <fieldset className="replay-hours">
                <legend>Hours (IST)</legend>
                <div className="fields">
                  <label>
                    Entry Time (IST)
                    <input type="time" required value={entryTimeIst} onChange={(e) => setEntryTimeIst(e.target.value)} />
                  </label>
                  <label>
                    Exit Time (IST)
                    <input
                      type="time"
                      required={!holdUntilExpiry}
                      disabled={holdUntilExpiry}
                      value={exitTimeIst}
                      onChange={(e) => setExitTimeIst(e.target.value)}
                    />
                  </label>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--s4)", marginTop: "var(--s2)" }}>
                  <label className="algo-toggle-check">
                    <input
                      type="checkbox"
                      checked={holdUntilExpiry}
                      onChange={(e) => setHoldUntilExpiry(e.target.checked)}
                    />
                    <span>Hold till 21:30 IST Expiry</span>
                  </label>
                  <label className="algo-toggle-check">
                    <input
                      type="checkbox"
                      disabled={holdUntilExpiry}
                      checked={exitNextDay}
                      onChange={(e) => setExitNextDay(e.target.checked)}
                    />
                    <span>Exit Next Day (+1d)</span>
                  </label>
                </div>
              </fieldset>
              <fieldset>
                <legend>Entry days (IST)</legend>
                <div className="actions" style={{ flexWrap: "wrap", gap: "6px" }}>
                  {WEEKDAYS.map((label, idx) => {
                    const active = weekdays.includes(idx);
                    return (
                      <button
                        key={label}
                        type="button"
                        className={active ? "tab-pill is-active" : "tab-pill"}
                        onClick={() =>
                          setWeekdays((prev) => {
                            const next = active ? prev.filter((d) => d !== idx) : [...prev, idx].sort();
                            return next.length ? next : prev;
                          })
                        }
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            </section>

            <section className="panel replay-group">
              <h2>Capital, risk &amp; sideways filter</h2>
              <fieldset className="replay-size">
                <legend>Position size</legend>
                <div className="replay-pair">
                  <label>
                    Initial Capital (USD)
                    <input
                      type="number"
                      min={10}
                      step={10}
                      required
                      value={initialCapitalUsd}
                      onChange={(e) => setInitialCapitalUsd(Math.max(10, Number(e.target.value) || 1000))}
                    />
                  </label>
                  <label>
                    Lots per Leg (1,000 = 1 XAUT)
                    <input
                      type="number"
                      min={1}
                      max={100000}
                      required
                      value={lotsPerLeg}
                      onChange={(e) => setLotsPerLeg(Math.max(1, Number(e.target.value) || 1))}
                    />
                  </label>
                </div>
              </fieldset>

              <fieldset className="replay-thresholds">
                <legend>Risk limits</legend>
                <div className="premium-fields">
                  <label>
                    Combined Hard Stop Loss
                    <div className="input-unit-row">
                      <input
                        type="number"
                        min={0.5}
                        step={0.5}
                        required
                        value={slValue}
                        onChange={(e) => setSlValue(Number(e.target.value) || 50)}
                      />
                      <CustomSelect
                        compact
                        ariaLabel="Stop loss unit"
                        value={slUnit}
                        onChange={(v) => setSlUnit(v as "percent" | "points" | "usd")}
                        options={[
                          { value: "percent", label: "% Entry" },
                          { value: "points", label: "Points" },
                          { value: "usd", label: "USD ($)" },
                        ]}
                      />
                    </div>
                    {liveChain?.atm?.combined_mark_usd != null && (
                      <small className="muted">
                        Approx −${(
                          slUnit === "percent"
                            ? liveChain.atm.combined_mark_usd * (slValue / 100) * lotsPerLeg * 0.001
                            : slUnit === "points"
                              ? slValue * lotsPerLeg * 0.001
                              : slValue
                        ).toFixed(2)}
                      </small>
                    )}
                  </label>
                  <label>
                    Combined Take Profit
                    <div className="input-unit-row">
                      <input
                        type="number"
                        min={0.5}
                        max={tpUnit === "percent" ? 100 : undefined}
                        step={0.5}
                        required
                        value={tpValue}
                        onChange={(e) => setTpValue(Number(e.target.value) || 0)}
                      />
                      <CustomSelect
                        compact
                        ariaLabel="Take profit unit"
                        value={tpUnit}
                        onChange={(v) => setTpUnit(v as "percent" | "points" | "usd")}
                        options={[
                          { value: "percent", label: "% Entry" },
                          { value: "points", label: "Points" },
                          { value: "usd", label: "USD ($)" },
                        ]}
                      />
                    </div>
                    {liveChain?.atm?.combined_mark_usd != null && (
                      <small className="muted">
                        Approx +${(
                          tpUnit === "percent"
                            ? liveChain.atm.combined_mark_usd * (tpValue / 100) * lotsPerLeg * 0.001
                            : tpUnit === "points"
                              ? tpValue * lotsPerLeg * 0.001
                              : tpValue
                        ).toFixed(2)}
                      </small>
                    )}
                  </label>
                </div>
              </fieldset>

              <div className={sidewaysFilterEnabled ? "algo-subcard" : "algo-subcard is-disabled"}>
                <div className="algo-toggle-row">
                  <label className="algo-toggle-check">
                    <input
                      type="checkbox"
                      checked={sidewaysFilterEnabled}
                      onChange={(e) => setSidewaysFilterEnabled(e.target.checked)}
                    />
                    <span>Require Sideways XAUT Filter <InfoTip text="Skips sessions where .DEXAUTUSD moved more than threshold over the 2 hours prior to entry." /></span>
                  </label>
                  <label style={{ maxWidth: 200 }}>
                    Max 2h Spot Move (%)
                    <input
                      type="number"
                      min={0.1}
                      max={25}
                      step={0.1}
                      disabled={!sidewaysFilterEnabled}
                      value={maxSpotMovePct}
                      onChange={(e) => setMaxSpotMovePct(Number(e.target.value) || 1.2)}
                    />
                  </label>
                </div>
              </div>
            </section>

            <section className="panel replay-group">
              <h2>Breakeven &amp; trailing stops</h2>
              <div className="fields fields-2">
                <div className={breakevenEnabled ? "algo-subcard" : "algo-subcard is-disabled"}>
                  <div className="algo-toggle-row">
                    <label className="algo-toggle-check">
                      <input type="checkbox" checked={breakevenEnabled} onChange={(e) => setBreakevenEnabled(e.target.checked)} />
                      <span>Breakeven Lock</span>
                    </label>
                  </div>
                  <div className="replay-pair">
                    <label>
                      Activate at
                      <div className="input-unit-row">
                        <input
                          type="number"
                          min={0}
                          max={breakevenActivationUnit === "percent" ? 100 : undefined}
                          step={1}
                          disabled={!breakevenEnabled}
                          value={breakevenActivationUsd}
                          onChange={(e) => setBreakevenActivationUsd(Number(e.target.value) || 0)}
                        />
                        <CustomSelect
                          compact
                          ariaLabel="Breakeven activation unit"
                          disabled={!breakevenEnabled}
                          value={breakevenActivationUnit}
                          onChange={(v) => setBreakevenActivationUnit(v as "usd" | "percent")}
                          options={[{ value: "usd", label: "USD ($)" }, { value: "percent", label: "% TP" }]}
                        />
                      </div>
                    </label>
                    <label>
                      Lock Floor ($)
                      <input
                        type="number"
                        min={0}
                        step={0.5}
                        disabled={!breakevenEnabled}
                        value={breakevenBufferUsd}
                        onChange={(e) => setBreakevenBufferUsd(Number(e.target.value) || 0)}
                      />
                    </label>
                  </div>
                </div>

                <div className={trailingSlEnabled ? "algo-subcard" : "algo-subcard is-disabled"}>
                  <div className="algo-toggle-row">
                    <label className="algo-toggle-check">
                      <input type="checkbox" checked={trailingSlEnabled} onChange={(e) => setTrailingSlEnabled(e.target.checked)} />
                      <span>Trailing Stop-Loss</span>
                    </label>
                  </div>
                  <div className="replay-pair">
                    <label>
                      Activate at
                      <div className="input-unit-row">
                        <input
                          type="number"
                          min={0}
                          max={trailingActivationUnit === "percent" ? 100 : undefined}
                          step={1}
                          disabled={!trailingSlEnabled}
                          value={trailingActivationUsd}
                          onChange={(e) => setTrailingActivationUsd(Number(e.target.value) || 0)}
                        />
                        <CustomSelect
                          compact
                          ariaLabel="Trailing activation unit"
                          disabled={!trailingSlEnabled}
                          value={trailingActivationUnit}
                          onChange={(v) => setTrailingActivationUnit(v as "usd" | "percent")}
                          options={[{ value: "usd", label: "USD ($)" }, { value: "percent", label: "% TP" }]}
                        />
                      </div>
                    </label>
                    <label>
                      Trail Offset
                      <div className="input-unit-row">
                        <input
                          type="number"
                          min={0.5}
                          max={trailingOffsetUnit === "percent" ? 100 : undefined}
                          step={0.5}
                          disabled={!trailingSlEnabled}
                          value={trailingOffsetUsd}
                          onChange={(e) => setTrailingOffsetUsd(Number(e.target.value) || 0)}
                        />
                        <CustomSelect
                          compact
                          ariaLabel="Trailing offset unit"
                          disabled={!trailingSlEnabled}
                          value={trailingOffsetUnit}
                          onChange={(v) => setTrailingOffsetUnit(v as "usd" | "percent")}
                          options={[{ value: "usd", label: "USD ($)" }, { value: "percent", label: "% Peak" }]}
                        />
                      </div>
                    </label>
                  </div>
                  <div style={{ marginTop: "var(--s2)", display: "grid", gap: "4px" }}>
                    <label className="algo-toggle-check">
                      <input
                        type="checkbox"
                        disabled={!trailingSlEnabled}
                        checked={disableTpOnTrailing}
                        onChange={(e) => setDisableTpOnTrailing(e.target.checked)}
                      />
                      <span>Disable Take Profit when Trailing SL triggers</span>
                    </label>
                    <small className="muted">Once Trailing SL activates, bypasses fixed Take Profit so profits can run</small>
                  </div>
                </div>
              </div>
            </section>
          </div>

          <aside className="panel replay-group gold-run-card">
            <h2>Run configuration</h2>
            <fieldset className="replay-period">
              <legend>Period (IST)</legend>
              <div className="actions" style={{ flexWrap: "wrap", gap: "6px", marginBottom: "var(--s2)" }}>
                <button type="button" className="btn-sm secondary" onClick={() => applyPresetDays(7)}>7 Days</button>
                <button type="button" className="btn-sm secondary" onClick={() => applyPresetDays(14)}>14 Days</button>
                <button type="button" className="btn-sm secondary" onClick={() => applyPresetDays(30)}>30 Days</button>
                <button type="button" className="btn-sm secondary" onClick={applyCompleteData}>Complete Data</button>
              </div>
              <div className="replay-pair">
                <label>
                  Start
                  <input type="date" required value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                </label>
                <label>
                  End
                  <input type="date" required value={endDate} onChange={(e) => setEndDate(e.target.value)} />
                </label>
              </div>
            </fieldset>

            <fieldset>
              <legend>Costs</legend>
              <div className="replay-pair">
                <label>
                  Taker Fee (bps)
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={0.1}
                    value={feeBps}
                    onChange={(e) => setFeeBps(Math.max(0, Number(e.target.value) || 0))}
                  />
                </label>
                <label>
                  Slippage / Leg (pts)
                  <input
                    type="number"
                    min={0}
                    step={0.05}
                    value={slippagePoints}
                    onChange={(e) => setSlippagePoints(Math.max(0, Number(e.target.value) || 0))}
                  />
                </label>
              </div>
            </fieldset>

            <div className="header-controls">
              <div className="inline-label replay-currency">
                <span>Currency</span>
                <CustomSelect
                  compact
                  align="right"
                  ariaLabel="Display currency"
                  value={currency}
                  onChange={(v) => setCurrency(v as "USD" | "INR")}
                  options={[
                    { value: "USD", label: "USD ($)" },
                    { value: "INR", label: "INR (₹)" },
                  ]}
                />
              </div>
            </div>

            <button type="submit" disabled={runMut.isPending} style={{ width: "100%" }}>
              {runMut.isPending ? "Replaying XAUT Options…" : "Run Backtest"}
            </button>
          </aside>
        </form>
      )}

      {view === "results" && result && (
        <>
          <section className="panel">
            <SectionHeading
              title="Gold (XAUT) Options Straddle Backtest Summary"
              description={`${result.traded_sessions} of ${result.requested_sessions} sessions traded (${result.real_sessions ?? result.traded_sessions} Delta API · ${result.simulated_sessions ?? 0} BS Simulated) · ${result.resolution} candles · Settlement ${result.settlement_ist}`}
              action={
                <div className="actions">
                  <Link className="button secondary btn-sm" to="/algo-trade?asset=gold">
                    Trade Live / Paper on Algo Page →
                  </Link>
                  <button
                    type="button"
                    className="secondary btn-sm"
                    disabled={!result.trades.length}
                    onClick={() =>
                      downloadCsv(
                        result.trades.map((t) => ({
                          date: t.date,
                          strike: t.strike,
                          ce_symbol: t.ce.symbol,
                          pe_symbol: t.pe.symbol,
                          spot_entry: t.spot_at_entry,
                          spot_exit: t.spot_at_exit,
                          combined_entry: t.combined_entry_price_usd,
                          exit_reason: t.exit_reason,
                          gross_pnl_usd: t.gross_pnl_usd,
                          costs_usd: t.costs_usd,
                          net_pnl_usd: t.net_pnl_usd,
                          return_pct: t.return_pct,
                        })),
                        "gold-options-straddle-trades.csv",
                      )
                    }
                  >
                    <Icon name="download" width="14" height="14" /> Export CSV
                  </button>
                </div>
              }
            />

            {result.skipped_sessions > 0 && (
              <Notice kind="info">
                Skipped {result.skipped_sessions} session(s) (weekend market closure, sideways filter, or unsettled).
              </Notice>
            )}

            <dl className="kpis" style={{ marginTop: "var(--s3)" }}>
              <div>
                <dt>Net P&amp;L</dt>
                <dd className={Number(result.net_pnl_usd) >= 0 ? "gain" : "loss"}>
                  {fmtVal(result.net_pnl_usd, true)}
                  <small>{Number(result.capital_return_pct) >= 0 ? "+" : ""}{result.capital_return_pct}% return on ${result.initial_capital_usd}</small>
                </dd>
              </div>
              <div>
                <dt>Ending Equity</dt>
                <dd className="mono">
                  {fmtVal(result.ending_equity_usd)}
                  <small>Max Drawdown {fmtVal(result.max_drawdown_usd, true)}</small>
                </dd>
              </div>
              <div>
                <dt>Win Rate</dt>
                <dd className="mono">
                  {result.win_rate_pct != null ? `${result.win_rate_pct}%` : "—"}
                  <small>{result.wins}W / {result.losses}L</small>
                </dd>
              </div>
              <div>
                <dt>Sharpe Ratio</dt>
                <dd className="mono">
                  {result.sharpe_ratio ?? "—"}
                  <small>Gross {fmtVal(result.gross_pnl_usd, true)}</small>
                </dd>
              </div>
            </dl>
          </section>

          {result.equity_curve.length > 0 && (
            <section className="panel">
              <SectionHeading title="Cumulative P&L Curve" description="Per-session cumulative net P&L from Delta Exchange XAUT option replay." />
              <div className="chart-frame">
                <ResponsiveContainer width="100%" height={240}>
                  <AreaChart data={result.equity_curve}>
                    <defs>
                      <linearGradient id="goldOptEqSplit" x1="0" y1="0" x2="0" y2="1">
                        <stop offset={eqOffset} stopColor="var(--gain)" stopOpacity={0.34} />
                        <stop offset={eqOffset} stopColor="var(--loss)" stopOpacity={0.32} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid {...CHART_GRID_PROPS} />
                    <XAxis dataKey="date" tick={CHART_TICK} />
                    <YAxis tick={CHART_TICK} tickFormatter={(v) => fmtVal(Number(v), true)} />
                    <ReferenceLine y={0} stroke="var(--border-control)" strokeDasharray="3 3" />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload?.length) return null;
                        const pt = payload[0].payload as { date: string; pnl_usd: number; cumulative_pnl_usd: number };
                        return (
                          <div style={{ ...CHART_TOOLTIP_STYLE, padding: "8px 10px" }}>
                            <div><strong>{pt.date}</strong></div>
                            <div>Session P&amp;L: <strong>{fmtVal(pt.pnl_usd, true)}</strong></div>
                            <div>Cumulative: <strong>{fmtVal(pt.cumulative_pnl_usd, true)}</strong></div>
                          </div>
                        );
                      }}
                    />
                    <Area type="monotone" dataKey="cumulative_pnl_usd" stroke="var(--gain)" strokeWidth={2} fill="url(#goldOptEqSplit)" isAnimationActive={false} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </section>
          )}

          <CollapsiblePanel
            title={`Gold Option Straddle Trade Log (${result.trades.length})`}
            description="Click Process on any session to inspect its CE, PE, Combined Premium, and Spot trajectory."
            defaultOpen={true}
          >
            {result.trades.length === 0 ? (
              <DataState title="No completed XAUT option straddle trades" detail="Adjust the date window or remove strict filters and run again." />
            ) : (
              <>
                <div className="scroll">
                  <table className="mobile-cards">
                    <thead>
                      <tr>
                        <SortTh label="Session (IST)" sortKey="date" sort={tradesTable.sort} onSort={tradesTable.toggleSort} />
                        <SortTh label="Strike" sortKey="strike" sort={tradesTable.sort} onSort={tradesTable.toggleSort} num />
                        <SortTh label="XAUT Spot" sortKey="spot" sort={tradesTable.sort} onSort={tradesTable.toggleSort} num />
                        <SortTh label="Combined Entry" sortKey="entry_prem" sort={tradesTable.sort} onSort={tradesTable.toggleSort} num />
                        <SortTh label="Reason" sortKey="reason" sort={tradesTable.sort} onSort={tradesTable.toggleSort} />
                        <SortTh label={`Net P&L (${currency})`} sortKey="net" sort={tradesTable.sort} onSort={tradesTable.toggleSort} num />
                        <SortTh label="Return %" sortKey="ret" sort={tradesTable.sort} onSort={tradesTable.toggleSort} num />
                        <th>Process</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tradesTable.pagedRows.map((row) => (
                        <tr key={row.date + row.strike}>
                          <td data-label="Session">
                            <strong>{row.date}</strong>
                            <small className="sub">
                              {row.ce.entry_ist.slice(11, 16)} → {row.ce.exit_ist.slice(11, 16)} IST · {Math.floor(row.holding_minutes / 60)}h {row.holding_minutes % 60}m
                            </small>
                          </td>
                          <td data-label="Strike" className="num mono">${row.strike}</td>
                          <td data-label="XAUT Spot" className="num mono">
                            ${row.spot_at_entry} → ${row.spot_at_exit}
                          </td>
                          <td data-label="Combined Entry" className="num mono">${row.combined_entry_price_usd}</td>
                          <td data-label="Reason">
                            <span className="pill">{EXIT_REASON_LABELS[row.exit_reason] ?? row.exit_reason}</span>
                          </td>
                          <td data-label="Net P&L" className={["num mono", Number(row.net_pnl_usd) >= 0 ? "gain" : "loss"].join(" ")}>
                            <strong>{fmtVal(row.net_pnl_usd, true)}</strong>
                          </td>
                          <td data-label="Return %" className={["num mono", Number(row.return_pct) >= 0 ? "gain" : "loss"].join(" ")}>
                            {Number(row.return_pct) >= 0 ? `+${row.return_pct}%` : `${row.return_pct}%`}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="secondary btn-sm"
                              disabled={!row.timeline?.length}
                              onClick={() => setProcessTrade(row)}
                            >
                              Process
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <TablePagination
                  page={tradesTable.page}
                  totalPages={tradesTable.totalPages}
                  totalRows={tradesTable.totalRows}
                  pageSize={tradesTable.pageSize}
                  onPageChange={tradesTable.setPage}
                  onPageSizeChange={tradesTable.setPageSize}
                />
              </>
            )}
          </CollapsiblePanel>
        </>
      )}

      {processTrade && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setProcessTrade(null);
          }}
        >
          <section ref={processDialogRef} className="panel modal-dialog modal-xl" role="dialog" aria-modal="true" aria-labelledby="gold-opt-proc-title">
            <header className="modal-head">
              <div>
                <h2 id="gold-opt-proc-title">Gold Option Straddle Process · {processTrade.date}</h2>
                <div className="timeline-title-group">
                  <span className="pill mono">{processTrade.ce.symbol}</span>
                  <span className="pill mono">{processTrade.pe.symbol}</span>
                  <span className="pill">{EXIT_REASON_LABELS[processTrade.exit_reason] ?? processTrade.exit_reason}</span>
                  <span className="pill mono">Net {fmtVal(processTrade.net_pnl_usd, true)} · Gross {fmtVal(processTrade.gross_pnl_usd, true)}</span>
                  {processTrade.initial_sl_usd != null && (
                    <span className="pill mono">Initial SL {fmtVal(processTrade.initial_sl_usd, true)}</span>
                  )}
                </div>
              </div>
              <button type="button" className="icon-button" aria-label="Close process view" onClick={() => setProcessTrade(null)}>
                <Icon name="close" width="18" height="18" />
              </button>
            </header>

            <div className="stack">
              <div className="chart-frame">
                <ResponsiveContainer width="100%" height={270}>
                  <ComposedChart data={processTrade.timeline ?? []} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
                    <CartesianGrid {...CHART_GRID_PROPS} />
                    <XAxis dataKey="time_ist" tickFormatter={(t: string) => t.slice(11, 16)} tick={CHART_TICK} />
                    <YAxis yAxisId="pnl" tick={CHART_TICK} tickFormatter={(v) => `$${v}`} domain={["auto", "auto"]} width={58} />
                    <YAxis yAxisId="spot" orientation="right" tick={CHART_TICK} tickFormatter={(v) => `$${Number(v).toLocaleString()}`} domain={["auto", "auto"]} width={68} />
                    <ReferenceLine yAxisId="pnl" y={0} stroke="var(--muted)" strokeDasharray="3 3" />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload?.length) return null;
                        const pt = payload[0].payload as {
                          time_ist: string;
                          call_price: number;
                          put_price: number;
                          combined_premium: number;
                          pnl_usd: number;
                          net_pnl_usd?: number;
                          fees_usd?: number;
                          sl_usd?: number | null;
                          sl_rule?: string | null;
                          btc_spot: number | null;
                          status: string;
                        };
                        const netVal = pt.net_pnl_usd ?? pt.pnl_usd;
                        return (
                          <div style={{ ...CHART_TOOLTIP_STYLE, padding: "8px 10px" }}>
                            <div><strong>{pt.time_ist.slice(11, 16)} IST</strong> · {pt.status}</div>
                            <div>XAUT Spot: {pt.btc_spot != null ? `$${pt.btc_spot.toFixed(2)}` : "—"} · Comb Prem: <strong>${pt.combined_premium.toFixed(2)}</strong></div>
                            <div>Gross P&amp;L: <strong>${pt.pnl_usd.toFixed(2)}</strong> · Net P&amp;L: <strong>${netVal.toFixed(2)}</strong>{pt.fees_usd != null ? ` (Fee $${pt.fees_usd.toFixed(2)})` : ""}</div>
                            {pt.sl_usd != null && (
                              <div>Active SL ({pt.sl_rule || "floor"}): <strong>${pt.sl_usd.toFixed(2)}</strong></div>
                            )}
                          </div>
                        );
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: "12px", paddingTop: "6px" }} />
                    <Area yAxisId="pnl" type="monotone" dataKey="pnl_usd" name="Gross P&L ($)" stroke="var(--gain)" fill="var(--gain)" fillOpacity={0.14} strokeWidth={2} dot={false} isAnimationActive={false} />
                    <Line yAxisId="pnl" type="stepAfter" dataKey="sl_usd" name="Active SL / Trail ($)" stroke="var(--chart-trail)" strokeWidth={2} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
                    <Line yAxisId="spot" type="monotone" dataKey="btc_spot" name="XAUT Spot ($)" stroke="var(--chart-spot)" strokeWidth={1.75} dot={false} isAnimationActive={false} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
