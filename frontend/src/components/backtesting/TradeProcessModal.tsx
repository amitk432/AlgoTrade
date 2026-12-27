import { ModalBackdrop } from "../ui/ModalBackdrop";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  fetchStraddleDayTimeline,
  type StraddleDayTimelineRequest,
  type StraddleDayTimelineResponse,
  type StraddleTimelineInterval,
} from "../../api/backtestApi";
import { downloadCsv } from "../../utils/csv";
import { Icon } from "../ui/Icon";
import { DataState, Notice, requestError, useDialogA11y } from "../ui/Workspace";
import { convertBacktestAmount, INR_PER_USD, useBacktestCurrency } from "./BacktestCurrency";
import { displayDate, displayDateTime } from "../../utils/date";
import { BTC_ASSET, type StraddleAsset } from "./straddleAsset";
import { Pill } from "../../design/Glass";
import { exitReason } from "../../design/statusReasons";

export type TimelineContext = Omit<StraddleDayTimelineRequest, "date" | "entry_ist">;

const EXIT_REASON_LABELS: Record<string, string> = {
  entry: "Entry",
  open: "Open",
  breakeven: "BE Locked",
  trailing: "Trailing SL",
  stop_loss: "Stop loss",
  take_profit: "Take profit",
  breakeven_stop: "Breakeven SL",
  trailing_stop_loss: "Trailing SL",
  scheduled_exit: "Scheduled exit",
  premium_imbalance: "3× imbalance",
};

const SL_TRIGGER_REASONS = new Set(["stop_loss", "breakeven_stop", "trailing_stop_loss"]);

function stateBadgeLabel(item: StraddleTimelineInterval) {
  if (item.status === "trailing" && item.sl_remaining_pct != null) {
    return `Trailing (${item.sl_remaining_pct}% SL)`;
  }
  return EXIT_REASON_LABELS[item.status] ?? item.status;
}

function stateToneClass(status: string) {
  if (
    status === "breakeven" ||
    status === "trailing" ||
    status === "breakeven_stop" ||
    status === "trailing_stop_loss"
  ) {
    return "st-breakeven";
  }
  if (status === "stop_loss" || status === "premium_imbalance") return "st-stop_loss";
  if (status === "take_profit") return "st-take_profit";
  if (status === "entry") return "st-entry";
  return "";
}

function profitClass(value: number | string | null | undefined) {
  const num = Number(value);
  if (num > 0) return "gain";
  if (num < 0) return "loss";
  return "";
}

function shortClock(ist: string) {
  const clean = ist.slice(11).split(/[Z+-]/)[0].split(".")[0];
  return clean.slice(0, 5) || ist;
}

export function TradeProcessModal({
  date,
  entryIst,
  timelineContext,
  hasCosts,
  onClose,
  asset = BTC_ASSET,
  loadTimeline,
}: {
  date: string;
  entryIst: string;
  timelineContext: TimelineContext;
  hasCosts: boolean;
  onClose: () => void;
  asset?: StraddleAsset;
  loadTimeline?: (signal: AbortSignal) => Promise<StraddleDayTimelineResponse>;
}) {
  const { currency, fromUsd, fromInr, thresholdFromUsd } = useBacktestCurrency();
  const [viewMode, setViewMode] = useState<"both" | "table" | "charts">("both");
  const [tableFilter, setTableFilter] = useState<"all" | "milestones">("all");
  const dialogRef = useRef<HTMLElement>(null);

  useDialogA11y(true, onClose, dialogRef);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  const timeline = useQuery({
    queryKey: ["straddle-day-timeline", loadTimeline ? "gold" : "btc", timelineContext.backtest_id ?? "", date, entryIst, timelineContext],
    queryFn: ({ signal }) =>
      loadTimeline ? loadTimeline(signal) : fetchStraddleDayTimeline(
        {
          ...timelineContext,
          date,
          entry_ist: entryIst,
        },
        signal,
      ),
    staleTime: 300_000,
    retry: 1,
    gcTime: 60_000,
  });

  const data = timeline.data;
  const rows = data?.intervals ?? [];
  const milestoneRows = rows.filter((item, idx) => {
    if (idx === 0 || idx === rows.length - 1) return true;
    const prev = rows[idx - 1];
    return item.trail_step !== prev.trail_step || item.status !== prev.status || item.sl_premium !== prev.sl_premium;
  });
  const displayedRows = tableFilter === "milestones" ? milestoneRows : rows;
  const effectiveCosts = Boolean(data?.has_costs ?? hasCosts);
  const inrRatio = Number(data?.inr_per_usd ?? INR_PER_USD) || INR_PER_USD;
  const toDisplayPnl = (inrVal: string | null | undefined) => {
    if (inrVal == null) return 0;
    const usdVal = Number(inrVal) / inrRatio;
    return Number(convertBacktestAmount(usdVal, "USD", currency).toFixed(2));
  };

  const chartData = rows.map((item) => {
    const netRawInr = effectiveCosts ? (item.net_pnl_inr ?? item.gross_pnl_inr) : item.gross_pnl_inr;
    const spotNum = item.btc_spot != null ? Number(item.btc_spot) : null;
    return {
      label: shortClock(item.time_ist),
      fullTime: displayDateTime(item.time_ist),
      combined: Number(Number(item.combined_price).toFixed(2)),
      slPremium: Number(Number(item.sl_premium).toFixed(2)),
      btcSpot: spotNum != null ? Number(spotNum.toFixed(2)) : null,
      slSpot: item.sl_spot != null ? Number(Number(item.sl_spot).toFixed(2)) : null,
      pnl: toDisplayPnl(item.gross_pnl_inr),
      netPnl: toDisplayPnl(netRawInr),
      fee: item.commission_inr != null ? toDisplayPnl(item.commission_inr) : 0,
      slFloor: item.sl_floor_inr != null ? toDisplayPnl(item.sl_floor_inr) : null,
      stateLabel: stateBadgeLabel(item),
    };
  });

  const peakPnlInr = rows.reduce((best, r) => {
    const v = Number(effectiveCosts ? (r.net_pnl_inr ?? r.gross_pnl_inr) : r.gross_pnl_inr);
    return Number.isFinite(v) && v > best ? v : best;
  }, 0);
  const troughPnlInr = rows.reduce((worst, r) => {
    const v = Number(effectiveCosts ? (r.net_pnl_inr ?? r.gross_pnl_inr) : r.gross_pnl_inr);
    return Number.isFinite(v) && v < worst ? v : worst;
  }, 0);

  const entrySpotNum = data ? Number(data.spot_at_entry) : 0;
  const exitSpotNum = data ? Number(data.spot_at_exit ?? data.spot_at_entry) : 0;
  const spotDeltaPct = entrySpotNum > 0 ? ((exitSpotNum - entrySpotNum) / entrySpotNum) * 100 : 0;
  const netOrGrossInr = data ? (effectiveCosts ? (data.net_pnl_inr ?? data.gross_pnl_inr) : data.gross_pnl_inr) : "0";
  const finalSlHit = Boolean(data && SL_TRIGGER_REASONS.has(data.exit_reason));
  const curSymbol = currency === "INR" ? "₹" : "$";

  return (
    <ModalBackdrop
      role="presentation"
    >
      <section
        ref={dialogRef}
        className="panel modal-dialog modal-xl trade-process-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="trade-process-title"
      >
        <header className="modal-head">
          <div>
            <h2 id="trade-process-title">Trade Process · {displayDate(date)} (IST)</h2>
            <div className="timeline-title-group">
              {data && (
                <>
                  <span className="pill">Strike {fromUsd(Number(data.strike))}</span>
                  <span className="pill">
                    {displayDateTime(data.entry_ist)} → {displayDateTime(data.exit_ist)}
                  </span>
                  <span className="pill mono">{rows.length} snapshots · {data.interval_minutes}m step</span>
                  <Pill className={`timeline-state-pill ${stateToneClass(data.exit_reason)}`} dot={false} reason={exitReason(data.exit_reason)}>
                    {EXIT_REASON_LABELS[data.exit_reason] ?? data.exit_reason}
                  </Pill>
                </>
              )}
            </div>
          </div>
          <div className="actions">
            <button
              type="button"
              className="secondary pill-btn"
              disabled={!rows.length}
              onClick={() =>
                downloadCsv(
                  rows.map((r) => ({
                    date,
                    time_ist: r.time_ist,
                    [`${asset.label.toLowerCase()}_spot_usd`]: r.btc_spot ?? "",
                    sl_spot_usd: r.sl_spot ?? "",
                    sl_lower_spot_usd: r.sl_lower_spot ?? "",
                    sl_upper_spot_usd: r.sl_upper_spot ?? "",
                    ce_price_usd: r.call_price,
                    pe_price_usd: r.put_price,
                    combined_price_usd: r.combined_price,
                    sl_premium_usd: r.sl_premium,
                    sl_remaining_pct: r.sl_remaining_pct ?? "",
                    trail_step: r.trail_step,
                    commission_inr: r.commission_inr ?? "",
                    gross_pnl_inr: r.gross_pnl_inr ?? "",
                    net_pnl_inr: r.net_pnl_inr ?? "",
                    return_pct: r.return_pct ?? "",
                    status: r.status,
                  })),
                  `${asset.label === "BTC" ? "straddle" : asset.csvPrefix}-process-${date}-${data?.interval_minutes ?? 3}m.csv`,
                )
              }
            >
              <Icon name="download" width="14" height="14" /> Export {data?.interval_minutes ?? 3}m CSV
            </button>
            <button type="button" className="icon-button" aria-label="Close popup" onClick={onClose}>
              <Icon name="close" width="16" height="16" />
            </button>
          </div>
        </header>

        {timeline.isPending && (
          <DataState kind="loading" title={`Loading trade replay process, trailing SL steps & ${asset.label} spot path…`} />
        )}
        {timeline.isError && (
          <Notice kind="error">
            {requestError(timeline.error, "Could not load the trade process for this date.")}
          </Notice>
        )}

        {data && (
          <div className="process-body">
            <dl className="kpis process-kpis">
              <div>
                <dt>{asset.code === "XAUT" ? "Hard SL (gross P&L)" : "Initial SL (combined premium)"}</dt>
                <dd>{thresholdFromUsd(data.initial_sl_premium ?? data.initial_sl_usd)}
                  {(data.protected_sl_premium ?? data.protected_sl_usd) != null && <small>Protected SL {thresholdFromUsd(data.protected_sl_premium ?? data.protected_sl_usd)}</small>}
                </dd>
              </div>
              <div>
                <dt>{asset.code === "XAUT" ? "TP (gross P&L)" : "TP (combined premium)"}</dt>
                <dd>{thresholdFromUsd(data.tp_target_premium ?? data.take_profit_usd)}
                  {data.tp_enabled_at_exit === false && (data.tp_target_premium ?? data.take_profit_usd) != null && <small>Paused at exit</small>}
                </dd>
              </div>
              <div>
                <dt>Entry (CE + PE)</dt>
                <dd>
                  {fromUsd(Number(data.combined_entry))}
                  <small>
                    CE {fromUsd(Number(data.call_entry))} · PE {fromUsd(Number(data.put_entry))}
                  </small>
                </dd>
              </div>
              <div>
                <dt>Exit (CE + PE)</dt>
                <dd>
                  {fromUsd(Number(data.combined_exit ?? Number(rows.at(-1)?.combined_price ?? 0)))}
                  <small>
                    CE {fromUsd(Number(data.call_exit ?? rows.at(-1)?.call_price ?? 0))} · PE{" "}
                    {fromUsd(Number(data.put_exit ?? rows.at(-1)?.put_price ?? 0))}
                  </small>
                </dd>
              </div>
              <div>
                <dt>{finalSlHit ? "Entry → SL Spot" : "Entry → Exit Spot"}</dt>
                <dd>
                  {fromUsd(entrySpotNum)} → {fromUsd(exitSpotNum)}
                  <small className={profitClass(-Math.abs(spotDeltaPct))}>
                    Spot move {spotDeltaPct >= 0 ? "+" : ""}
                    {spotDeltaPct.toFixed(2)}%
                    {data.sl_lower_spot && data.sl_upper_spot
                      ? ` · SL bounds ${fromUsd(Number(data.sl_lower_spot))}–${fromUsd(Number(data.sl_upper_spot))}`
                      : ""}
                  </small>
                </dd>
              </div>
              <div>
                <dt>Delta Commission</dt>
                <dd>
                  {data.commission_inr != null ? fromInr(Number(data.commission_inr)) : "—"}
                  <small>{data.commission_fee_bps ?? "1"} bps Delta rate + 18% GST</small>
                </dd>
              </div>
              <div>
                <dt>{effectiveCosts ? "Net P&L" : "Gross P&L"}</dt>
                <dd className={profitClass(netOrGrossInr)}>
                  {fromInr(Number(netOrGrossInr), true)}
                  <small>
                    Peak {fromInr(peakPnlInr, true)} · Trough {fromInr(troughPnlInr, true)}
                  </small>
                </dd>
              </div>
            </dl>

            <div className="process-toolbar">
              <div className="process-tabs" role="tablist" aria-label="Trade process view mode">
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === "both"}
                  className={viewMode === "both" ? "pill-btn active" : "secondary pill-btn"}
                  onClick={() => setViewMode("both")}
                >
                  Charts &amp; Table
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === "table"}
                  className={viewMode === "table" ? "pill-btn active" : "secondary pill-btn"}
                  onClick={() => setViewMode("table")}
                >
                  3m Table ({rows.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === "charts"}
                  className={viewMode === "charts" ? "pill-btn active" : "secondary pill-btn"}
                  onClick={() => setViewMode("charts")}
                >
                  Graphs Only
                </button>
              </div>

              {viewMode !== "charts" && (
                <div className="process-tabs" role="group" aria-label="Filter 3-minute intervals">
                  <button
                    type="button"
                    aria-pressed={tableFilter === "all"}
                    className={tableFilter === "all" ? "pill-btn active" : "ghost pill-btn"}
                    onClick={() => setTableFilter("all")}
                  >
                    All 3m ({rows.length})
                  </button>
                  <button
                    type="button"
                    aria-pressed={tableFilter === "milestones"}
                    className={tableFilter === "milestones" ? "pill-btn active" : "ghost pill-btn"}
                    onClick={() => setTableFilter("milestones")}
                  >
                    SL &amp; Trail Steps ({milestoneRows.length})
                  </button>
                </div>
              )}
            </div>

            {viewMode !== "table" && (
              <div className="process-charts">
                <div className="process-chart-box">
                  <div className="process-chart-title">
                    <strong>Trailing SL &amp; Combined Premium vs Entry Credit &amp; {asset.label} Spot</strong>
                    <span className="hint">
                      Stepped orange line shows how Trailing / Active SL tightens toward Entry vs Combined Option Price
                      and {asset.label} Spot.
                    </span>
                  </div>
                  <ResponsiveContainer width="100%" height={viewMode === "charts" ? 280 : 195}>
                    <ComposedChart data={chartData} syncId="trade-process" margin={{ top: 8, right: 16, left: 4, bottom: 0 }}>
                      <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" opacity={0.5} />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--muted)" }} minTickGap={24} />
                      <YAxis
                        yAxisId="prem"
                        tick={{ fontSize: 11, fill: "var(--muted)" }}
                        tickFormatter={(v) => `$${v}`}
                        domain={["auto", "auto"]}
                      />
                      <YAxis
                        yAxisId="spot"
                        orientation="right"
                        tick={{ fontSize: 11, fill: "var(--muted)" }}
                        tickFormatter={(v) => `$${Math.round(Number(v)).toLocaleString()}`}
                        domain={["auto", "auto"]}
                      />
                      <Tooltip
                        contentStyle={{
                          background: "var(--surface)",
                          border: "1px solid var(--border)",
                          borderRadius: "8px",
                          fontSize: "12px",
                        }}
                        labelFormatter={(_label, payload) => {
                          const row = payload?.[0]?.payload;
                          return row ? `${row.fullTime} (${row.stateLabel})` : "";
                        }}
                        formatter={(val: number, name: string) => {
                          if (name === `${asset.label} Spot`) return [fromUsd(val), name];
                          return [`$${Number(val).toFixed(2)} / ${asset.label}`, name];
                        }}
                      />
                      <ReferenceLine
                        yAxisId="prem"
                        y={Number(data.combined_entry)}
                        stroke="var(--gain)"
                        strokeDasharray="5 4"
                        label={{ value: "Entry", position: "insideTopLeft", fontSize: 10, fill: "var(--gain)" }}
                      />
                      {data.tp_target_premium && (
                        <ReferenceLine
                          yAxisId="prem"
                          y={Number(data.tp_target_premium)}
                          stroke="var(--info)"
                          strokeDasharray="2 4"
                          label={{ value: "TP", position: "insideBottomLeft", fontSize: 10, fill: "var(--info)" }}
                        />
                      )}
                      <Area
                        yAxisId="prem"
                        type="monotone"
                        dataKey="combined"
                        name="Combined Premium"
                        stroke="var(--accent)"
                        fill="var(--accent)"
                        fillOpacity={0.12}
                        strokeWidth={2}
                        dot={false}
                      />
                      <Line
                        yAxisId="prem"
                        type="stepAfter"
                        dataKey="slPremium"
                        name="Active SL / Trailing SL"
                        stroke="var(--chart-sl)"
                        strokeWidth={2.1}
                        strokeDasharray="6 4"
                        dot={false}
                      />
                      <Line
                        yAxisId="spot"
                        type="monotone"
                        dataKey="btcSpot"
                        name={`${asset.label} Spot`}
                        stroke="var(--chart-spot)"
                        strokeWidth={1.3}
                        strokeOpacity={0.5}
                        strokeDasharray="2 3"
                        dot={false}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>

                <div className="process-chart-box">
                  <div className="process-chart-title">
                    <strong>Gross P&amp;L ({currency}) vs Active SL Floor (Gross)</strong>
                  </div>
                  <ResponsiveContainer width="100%" height={viewMode === "charts" ? 185 : 135}>
                    <ComposedChart data={chartData} syncId="trade-process" margin={{ top: 6, right: 16, left: 4, bottom: 0 }}>
                      <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" opacity={0.5} />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--muted)" }} minTickGap={24} />
                      <YAxis
                        tick={{ fontSize: 11, fill: "var(--muted)" }}
                        tickFormatter={(v) => `${curSymbol}${v}`}
                        domain={["auto", "auto"]}
                      />
                      <Tooltip
                        content={({ active, payload }) => {
                          if (!active || !payload?.length) return null;
                          const pt = payload[0].payload as {
                            fullTime: string;
                            stateLabel: string;
                            pnl: number;
                            netPnl: number;
                            fee: number;
                            slFloor: number | null;
                          };
                          return (
                            <div
                              style={{
                                background: "var(--surface)",
                                border: "1px solid var(--border)",
                                borderRadius: "8px",
                                padding: "8px 10px",
                                fontSize: "12px",
                              }}
                            >
                              <div><strong>{pt.fullTime}</strong> · {pt.stateLabel}</div>
                              <div>Gross P&amp;L: <strong>{curSymbol}{pt.pnl.toFixed(2)}</strong> · Net: <strong>{curSymbol}{pt.netPnl.toFixed(2)}</strong>{pt.fee > 0 ? ` (Fee ${curSymbol}${pt.fee.toFixed(2)})` : ""}</div>
                              {pt.slFloor != null && (
                                <div>Active SL Floor (Gross): <strong>{curSymbol}{pt.slFloor.toFixed(2)}</strong></div>
                              )}
                            </div>
                          );
                        }}
                      />
                      <ReferenceLine y={0} stroke="var(--border)" />
                      <Area
                        type="monotone"
                        dataKey="pnl"
                        name={`Gross P&L (${currency})`}
                        stroke="var(--chart-pnl)"
                        fill="var(--chart-pnl)"
                        fillOpacity={0.14}
                        strokeWidth={2}
                        dot={false}
                      />
                      <Line
                        type="stepAfter"
                        dataKey="slFloor"
                        name={`Active SL Floor (${currency})`}
                        stroke="var(--loss)"
                        strokeDasharray="4 3"
                        strokeWidth={1.8}
                        dot={false}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            {viewMode !== "charts" && (
              <div
                className={viewMode === "table" ? "timeline-scroll timeline-scroll-expanded" : "timeline-scroll timeline-scroll-split"}
                role="region"
                aria-label={`3-minute prices for ${displayDate(date)}`}
                tabIndex={0}
              >
                <table className="mobile-cards">
                  <thead>
                    <tr>
                      <th scope="col">Time (IST)</th>
                      <th scope="col" className="num">{asset.label} spot</th>
                      <th scope="col" className="num">SL spot</th>
                      <th scope="col" className="num">CE</th>
                      <th scope="col" className="num">PE</th>
                      <th scope="col" className="num">Combined</th>
                      <th scope="col" className="num">SL level</th>
                      <th scope="col" className="num">Delta fee</th>
                      <th scope="col" className="num">{effectiveCosts ? `Net P&L (${currency})` : `P&L (${currency})`}</th>
                      <th scope="col" className="num">Return %</th>
                      <th scope="col">State</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayedRows.map((item, idx) => {
                      const pnlInr = effectiveCosts ? (item.net_pnl_inr ?? item.gross_pnl_inr) : item.gross_pnl_inr;
                      const retPct = effectiveCosts ? (item.net_return_pct ?? item.return_pct) : item.return_pct;
                      const isSpecial = item.status === "entry" || idx === displayedRows.length - 1;
                      const isSlHit = SL_TRIGGER_REASONS.has(item.status);
                      return (
                        <tr key={`${item.time_ist}-${idx}`} className={isSpecial ? "timeline-row-highlight" : undefined}>
                          <td data-label="Time (IST)">
                            <time dateTime={item.time_ist}>{displayDateTime(item.time_ist)}</time>
                          </td>
                          <td data-label={`${asset.label} spot`} className="num">{item.btc_spot == null ? "—" : fromUsd(Number(item.btc_spot))}</td>
                          <td data-label="SL spot" className="num">
                            {item.sl_spot == null ? (
                              "—"
                            ) : (
                              <>
                                <strong>{fromUsd(Number(item.sl_spot))}</strong>
                                {!isSlHit && item.sl_lower_spot && item.sl_upper_spot && (
                                  <small className="sub">
                                    {fromUsd(Number(item.sl_lower_spot))}–{fromUsd(Number(item.sl_upper_spot))}
                                  </small>
                                )}
                              </>
                            )}
                          </td>
                          <td data-label="CE" className="num">{fromUsd(Number(item.call_price))}</td>
                          <td data-label="PE" className="num">{fromUsd(Number(item.put_price))}</td>
                          <td data-label="Combined" className="num">{fromUsd(Number(item.combined_price))}</td>
                          <td data-label="SL level" className="num">
                            {fromUsd(Number(item.sl_premium))}
                            {item.sl_remaining_pct != null && (
                              <small className="sub">{item.sl_remaining_pct}% SL left</small>
                            )}
                          </td>
                          <td data-label="Delta fee" className="num">
                            {item.commission_inr == null ? "—" : fromInr(Number(item.commission_inr))}
                          </td>
                          <td data-label={effectiveCosts ? "Net P&L" : "P&L"} className={["num", profitClass(pnlInr)].join(" ")}>
                            {pnlInr == null ? "—" : fromInr(Number(pnlInr), true)}
                          </td>
                          <td data-label="Return %" className={["num", profitClass(retPct)].join(" ")}>
                            {retPct == null ? "—" : `${Number(retPct) >= 0 ? "+" : ""}${Number(retPct).toFixed(2)}%`}
                          </td>
                          <td data-label="State">
                            <Pill className={`timeline-state-pill ${stateToneClass(item.status)}`} dot={false} reason={exitReason(item.status)}>
                              {stateBadgeLabel(item)}
                            </Pill>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>
    </ModalBackdrop>
  );
}
