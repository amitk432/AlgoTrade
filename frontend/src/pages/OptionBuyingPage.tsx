import { useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { runOptionBuyingBacktest, type OptionBuyingResponse } from "../api/backtestApi";
import { displayDate } from "../components/forms/backtestDate";
import { CustomSelect } from "../components/ui/CustomSelect";
import { TablePagination } from "../components/ui/TableControls";
import { DataError, DataState, SectionHeading } from "../components/ui/Workspace";
import { downloadCsv } from "../utils/csv";
import { formatMoney } from "../utils/finance";

// Sunday to Saturday order, mapped to Python date.weekday() (0=Mon..6=Sun)
const WEEKDAYS_SUN_SAT = [
  { id: 6, label: "Sun" },
  { id: 0, label: "Mon" },
  { id: 1, label: "Tue" },
  { id: 2, label: "Wed" },
  { id: 3, label: "Thu" },
  { id: 4, label: "Fri" },
  { id: 5, label: "Sat" },
];

export default function OptionBuyingPage() {
  const [startDate, setStartDate] = useState("2025-11-01");
  const [endDate, setEndDate] = useState("2025-11-30");
  const [weekdays, setWeekdays] = useState<number[]>([6, 0, 1, 2, 3, 4, 5]);
  const [afterTime, setAfterTime] = useState("14:30");
  const [minPremium, setMinPremium] = useState("2");
  const [maxPremium, setMaxPremium] = useState("10");
  const [minMultiplier, setMinMultiplier] = useState("20");
  const [lotSize, setLotSize] = useState("100");
  const [optionType, setOptionType] = useState<"both" | "call" | "put">("both");
  const [filterMode, setFilterMode] = useState<"hits" | "all">("hits");
  const [sortKey, setSortKey] = useState<
    "peak_multiple" | "trade_date" | "symbol" | "option_type" | "entry_time_ist" | "entry_price_usd" | "peak_price_usd" | "peak_time_ist" | "btc_move_pts" | "target_exit_pnl_usd"
  >("peak_multiple");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [result, setResult] = useState<OptionBuyingResponse | null>(null);

  const runMut = useMutation({
    mutationFn: runOptionBuyingBacktest,
    onSuccess: (data) => setResult(data),
  });

  function toggleDay(dayId: number) {
    setWeekdays((prev) =>
      prev.includes(dayId)
        ? prev.length > 1
          ? prev.filter((d) => d !== dayId)
          : prev
        : [...prev, dayId],
    );
  }

  function handleRun(e: React.FormEvent) {
    e.preventDefault();
    runMut.mutate({
      start_date: startDate,
      end_date: endDate,
      weekdays,
      after_time: afterTime || "14:30",
      min_premium_usd: Math.max(0.01, Number(minPremium) || 2),
      max_premium_usd: Math.max(0.01, Number(maxPremium) || 10),
      min_multiplier: Math.max(1, Number(minMultiplier) || 20),
      lot_size: Math.max(1, Math.round(Number(lotSize) || 100)),
      option_type: optionType,
    });
  }

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const displayedTrades = useMemo(() => {
    const rows = (result?.trades ?? []).filter((r) => (filterMode === "hits" ? r.hit_target : true));
    const mult = sortDir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      const av = a[sortKey] ?? "";
      const bv = b[sortKey] ?? "";
      if (typeof av === "number" && typeof bv === "number") {
        return (av - bv) * mult;
      }
      return String(av).localeCompare(String(bv)) * mult;
    });
  }, [result, filterMode, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(displayedTrades.length / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const pagedTrades = useMemo(
    () => displayedTrades.slice((safePage - 1) * pageSize, safePage * pageSize),
    [displayedTrades, safePage, pageSize],
  );

  function toggleSort(key: typeof sortKey) {
    setPage(1);
    if (sortKey === key) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setSortKey(key);
      setSortDir(key === "trade_date" || key === "symbol" || key === "option_type" ? "asc" : "desc");
    }
  }

  function sortIndicator(key: typeof sortKey) {
    if (sortKey !== key) return "";
    return sortDir === "desc" ? " ↓" : " ↑";
  }

  function exportResults() {
    if (!displayedTrades.length) return;
    downloadCsv(
      displayedTrades.map((t) => ({
        Date: t.trade_date,
        Expiry: t.expiry_date,
        Symbol: t.symbol,
        Type: t.option_type,
        "Entry IST": t.entry_time_ist ?? "",
        "Entry $": t.entry_price_usd,
        "Peak $": t.peak_price_usd,
        "Peak IST": t.peak_time_ist ?? "",
        "Exit $": t.exit_price_usd,
        "Peak Multiple": `${t.peak_multiple}x`,
        "Target Hit": t.hit_target ? "YES" : "NO",
        "Cost $": t.cost_usd,
        "Target Exit PnL $": t.target_exit_pnl_usd,
        "Peak PnL $": t.peak_pnl_usd,
        "BTC Entry $": t.btc_entry_usd ?? "",
        "BTC Peak $": t.btc_peak_usd ?? "",
        "BTC Move Pts": t.btc_move_pts ?? "",
        "BTC Move %": t.btc_move_pct ?? "",
        "Move Reason": t.move_reason,
        Source: t.source,
      })),
      `option-buying-${startDate}-to-${endDate}.csv`,
    );
  }

  const s = result?.summary;

  return (
    <div className="stack">
      <div className="mode-bar">
        <div>
          <h1>Option Buying Backtest</h1>
          <p className="hint">
            Scan historical BTC options for low-cost premiums ($2–$10) after 14:30 IST (2:30 PM) that surge 20x or higher before expiry.
          </p>
        </div>
      </div>

      <section className="panel">
        <SectionHeading
          title="Option Buying Scanner Settings"
          description="Select date range, active weekdays (Sunday–Saturday), entry window, and target multiplier."
        />
        <form className="form" onSubmit={handleRun}>
          <div className="fields">
            <label>
              Start Date (IST)
              <input type="date" required value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </label>
            <label>
              End Date (IST)
              <input type="date" required value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </label>
            <label>
              After Time (IST)
              <input type="time" required value={afterTime} onChange={(e) => setAfterTime(e.target.value)} />
            </label>
            <label>
              Option Type
              <CustomSelect
                ariaLabel="Option type"
                value={optionType}
                onChange={(v) => setOptionType(v as "both" | "call" | "put")}
                options={[
                  { value: "both", label: "Calls & Puts" },
                  { value: "call", label: "Calls Only (CE)" },
                  { value: "put", label: "Puts Only (PE)" },
                ]}
              />
            </label>
            <label>
              Min Premium (USD)
              <input type="number" min="0.1" step="0.1" required value={minPremium} onChange={(e) => setMinPremium(e.target.value)} />
            </label>
            <label>
              Max Premium (USD)
              <input type="number" min="0.1" step="0.1" required value={maxPremium} onChange={(e) => setMaxPremium(e.target.value)} />
            </label>
            <label>
              Min Target Multiplier (x)
              <input type="number" min="1" step="1" required value={minMultiplier} onChange={(e) => setMinMultiplier(e.target.value)} />
            </label>
            <label>
              Lots per Trade
              <input type="number" min="1" step="1" required value={lotSize} onChange={(e) => setLotSize(e.target.value)} />
            </label>
          </div>

          <div style={{ marginTop: "var(--s3)" }}>
            <div className="field-label" style={{ marginBottom: "var(--s2)", fontSize: "var(--text-sm)", fontWeight: 600 }}>
              Active Days (Sunday – Saturday)
            </div>
            <div className="actions" style={{ flexWrap: "wrap", gap: "var(--s2)" }}>
              {WEEKDAYS_SUN_SAT.map((d) => {
                const active = weekdays.includes(d.id);
                return (
                  <button
                    key={d.id}
                    type="button"
                    className={active ? "tab-pill is-active" : "tab-pill"}
                    aria-pressed={active}
                    onClick={() => toggleDay(d.id)}
                  >
                    {d.label}
                  </button>
                );
              })}
              <button
                type="button"
                className="secondary"
                onClick={() => setWeekdays([6, 0, 1, 2, 3, 4, 5])}
              >
                Select All
              </button>
            </div>
          </div>

          <div className="actions end" style={{ marginTop: "var(--s4)" }}>
            <button type="submit" disabled={runMut.isPending}>
              {runMut.isPending ? "Scanning Option Ticks…" : "Run Option Buying Backtest"}
            </button>
          </div>
        </form>
      </section>

      {runMut.isPending && <DataState kind="loading" title="Scanning DuckDB option ticks & 1m bars…" />}
      {runMut.isError && <DataError error={runMut.error} retry={() => runMut.reset()} title="Option buying backtest failed" />}

      {s && (
        <>
          <section className="panel">
            <SectionHeading
              title="Backtest Results Summary"
              description={`${displayDate(startDate)} → ${displayDate(endDate)} · After ${afterTime} IST · $${minPremium}–$${maxPremium} premium · ${minMultiplier}x+ target`}
            />
            <dl className="kpis">
              <div>
                <dt>Days Scanned</dt>
                <dd>
                  {s.days_scanned.toLocaleString()}
                  <small>{s.days_with_signals.toLocaleString()} days had ${minPremium}–${maxPremium} contracts</small>
                </dd>
              </div>
              <div>
                <dt>Qualifying Contracts</dt>
                <dd>
                  {s.total_qualifying_contracts.toLocaleString()}
                  <small>Total cost {formatMoney(s.total_cost_usd, "USD")}</small>
                </dd>
              </div>
              <div>
                <dt>{minMultiplier}x+ Winners</dt>
                <dd className={s.target_hits_count > 0 ? "gain" : ""}>
                  {s.target_hits_count.toLocaleString()}
                  <small>{s.hit_rate_pct}% hit rate</small>
                </dd>
              </div>
              <div>
                <dt>Best Multiplier</dt>
                <dd className="gain">
                  {s.best_multiple.toFixed(2)}x
                  <small>Avg peak {s.avg_peak_multiple.toFixed(2)}x</small>
                </dd>
              </div>
              <div>
                <dt>Target-Exit Net P&amp;L</dt>
                <dd className={s.target_exit_net_pnl_usd >= 0 ? "gain" : "loss"}>
                  {formatMoney(s.target_exit_net_pnl_usd, "USD")}
                  <small>Peak P&amp;L {formatMoney(s.peak_net_pnl_usd, "USD")}</small>
                </dd>
              </div>
            </dl>
          </section>

          <section className="panel">
            <SectionHeading
              title={`Detected Opportunities (${displayedTrades.length.toLocaleString()})`}
              description={`Showing ${filterMode === "hits" ? `${minMultiplier}x+ winners only` : "all qualifying contracts"}.`}
              action={
                <div className="actions" style={{ flexWrap: "wrap" }}>
                  <CustomSelect
                    compact
                    ariaLabel="Sort results by"
                    value={sortKey}
                    onChange={(v) => setSortKey(v as typeof sortKey)}
                    options={[
                      { value: "peak_multiple", label: "Sort: Multiple" },
                      { value: "btc_move_pts", label: "Sort: BTC Move" },
                      { value: "trade_date", label: "Sort: Date" },
                      { value: "target_exit_pnl_usd", label: "Sort: Net P&L" },
                      { value: "peak_price_usd", label: "Sort: Peak $" },
                      { value: "entry_price_usd", label: "Sort: Entry $" },
                      { value: "entry_time_ist", label: "Sort: Entry Time" },
                      { value: "symbol", label: "Sort: Contract" },
                    ]}
                  />
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => setSortDir((d) => (d === "desc" ? "asc" : "desc"))}
                    title="Toggle sort direction"
                  >
                    {sortDir === "desc" ? "↓ Desc" : "↑ Asc"}
                  </button>
                  <button
                    type="button"
                    className={filterMode === "hits" ? "tab-pill is-active" : "tab-pill"}
                    onClick={() => setFilterMode("hits")}
                  >
                    {minMultiplier}x+ Winners ({s.target_hits_count})
                  </button>
                  <button
                    type="button"
                    className={filterMode === "all" ? "tab-pill is-active" : "tab-pill"}
                    onClick={() => setFilterMode("all")}
                  >
                    All Qualifying ({s.total_qualifying_contracts})
                  </button>
                  {displayedTrades.length > 0 && (
                    <button type="button" className="secondary" onClick={exportResults}>
                      Export CSV
                    </button>
                  )}
                </div>
              }
            />

            {displayedTrades.length === 0 ? (
              <DataState
                kind="empty"
                title={filterMode === "hits" ? `No ${minMultiplier}x+ hits in this window` : "No qualifying contracts found"}
                detail="Try expanding the date range, widening the premium band, or switching to All Qualifying."
              />
            ) : (
              <>
              <div className="scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      {(
                        [
                          ["trade_date", "Date", false],
                          ["symbol", "Contract", false],
                          ["option_type", "Type", false],
                          ["entry_time_ist", "Entry (IST)", false],
                          ["entry_price_usd", "Entry $", true],
                          ["peak_price_usd", "Peak $", true],
                          ["peak_time_ist", "Peak (IST)", false],
                          ["peak_multiple", "Multiple", true],
                          ["btc_move_pts", "BTC Move", true],
                        ] as const
                      ).map(([k, label, isNum]) => (
                        <th key={k} scope="col" className={isNum ? "num" : undefined} aria-sort={sortKey === k ? (sortDir === "asc" ? "ascending" : "descending") : undefined}>
                          <button type="button" className="sort" onClick={() => toggleSort(k)}>
                            {label}
                            <span aria-hidden="true">{sortKey === k ? (sortDir === "asc" ? "↑" : "↓") : "↕"}</span>
                          </button>
                        </th>
                      ))}
                      <th>Reason</th>
                      <th>{minMultiplier}x+</th>
                      <th scope="col" className="num" aria-sort={sortKey === "target_exit_pnl_usd" ? (sortDir === "asc" ? "ascending" : "descending") : undefined}>
                        <button type="button" className="sort" onClick={() => toggleSort("target_exit_pnl_usd")}>
                          Target-Exit P&amp;L
                          <span aria-hidden="true">{sortKey === "target_exit_pnl_usd" ? (sortDir === "asc" ? "↑" : "↓") : "↕"}</span>
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedTrades.map((t, idx) => (
                      <tr key={`${t.trade_date}-${t.symbol}-${idx}`}>
                        <td>{displayDate(t.trade_date)}</td>
                        <td><strong>{t.symbol}</strong></td>
                        <td>
                          <span className={`status-pill ${t.option_type === "call" ? "is-ok" : "is-warn"}`}>
                            {t.option_type.toUpperCase()}
                          </span>
                        </td>
                        <td>{t.entry_time_ist ? t.entry_time_ist.slice(11, 16) : "—"}</td>
                        <td className="num">{formatMoney(t.entry_price_usd, "USD")}</td>
                        <td className="num">{formatMoney(t.peak_price_usd, "USD")}</td>
                        <td>{t.peak_time_ist ? t.peak_time_ist.slice(11, 16) : "—"}</td>
                        <td className={`num ${t.hit_target ? "gain" : ""}`}>
                          <strong>{t.peak_multiple.toFixed(2)}x</strong>
                        </td>
                        <td className={`num ${(t.btc_move_pts ?? 0) > 0 ? "gain" : (t.btc_move_pts ?? 0) < 0 ? "loss" : ""}`}>
                          {t.btc_move_pts != null ? (
                            <>
                              {t.btc_move_pts > 0 ? "+" : ""}{t.btc_move_pts.toLocaleString()} pts
                              <small style={{ display: "block", color: "var(--muted)" }}>
                                {t.btc_move_pct != null ? `${t.btc_move_pct > 0 ? "+" : ""}${t.btc_move_pct}%` : ""}
                              </small>
                            </>
                          ) : "—"}
                        </td>
                        <td style={{ maxWidth: "18rem", whiteSpace: "normal", fontSize: "var(--text-xs)" }}>
                          {t.move_reason}
                        </td>
                        <td>
                          {t.hit_target ? (
                            <span className="status-pill is-ok">HIT</span>
                          ) : (
                            <span className="status-pill">No</span>
                          )}
                        </td>
                        <td className={`num ${t.target_exit_pnl_usd >= 0 ? "gain" : "loss"}`}>
                          {formatMoney(t.target_exit_pnl_usd, "USD")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <TablePagination
                page={safePage}
                totalPages={totalPages}
                totalRows={displayedTrades.length}
                pageSize={pageSize}
                onPageChange={setPage}
                onPageSizeChange={(s) => {
                  setPageSize(s);
                  setPage(1);
                }}
              />
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
