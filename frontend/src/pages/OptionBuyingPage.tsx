import { useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { runOptionBuyingBacktest, type OptionBuyingResponse } from "../api/backtestApi";
import { displayDate } from "../components/forms/backtestDate";
import { CustomSelect } from "../components/ui/CustomSelect";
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

  const displayedTrades = useMemo(() => {
    const rows = result?.trades ?? [];
    if (filterMode === "hits") return rows.filter((r) => r.hit_target);
    return rows;
  }, [result, filterMode]);

  function exportResults() {
    if (!displayedTrades.length) return;
    downloadCsv(
      `option-buying-${startDate}-to-${endDate}.csv`,
      [
        ["Date", "Expiry", "Symbol", "Type", "Entry IST", "Entry $", "Peak $", "Peak IST", "Exit $", "Peak Multiple", "Target Hit", "Cost $", "Target Exit PnL $", "Peak PnL $", "Source"],
        ...displayedTrades.map((t) => [
          t.trade_date,
          t.expiry_date,
          t.symbol,
          t.option_type,
          t.entry_time_ist ?? "",
          t.entry_price_usd,
          t.peak_price_usd,
          t.peak_time_ist ?? "",
          t.exit_price_usd,
          `${t.peak_multiple}x`,
          t.hit_target ? "YES" : "NO",
          t.cost_usd,
          t.target_exit_pnl_usd,
          t.peak_pnl_usd,
          t.source,
        ]),
      ],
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
                <dd className={s.target_hits_count > 0 ? "pos" : ""}>
                  {s.target_hits_count.toLocaleString()}
                  <small>{s.hit_rate_pct}% hit rate</small>
                </dd>
              </div>
              <div>
                <dt>Best Multiplier</dt>
                <dd className="pos">
                  {s.best_multiple.toFixed(2)}x
                  <small>Avg peak {s.avg_peak_multiple.toFixed(2)}x</small>
                </dd>
              </div>
              <div>
                <dt>Target-Exit Net P&amp;L</dt>
                <dd className={s.target_exit_net_pnl_usd >= 0 ? "pos" : "neg"}>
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
                <div className="actions">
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
              <div className="scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Contract</th>
                      <th>Type</th>
                      <th>Entry (IST)</th>
                      <th className="num">Entry $</th>
                      <th className="num">Peak $</th>
                      <th>Peak (IST)</th>
                      <th className="num">Multiple</th>
                      <th>{minMultiplier}x+</th>
                      <th className="num">Target-Exit P&amp;L</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayedTrades.map((t, idx) => (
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
                        <td className={`num ${t.hit_target ? "pos" : ""}`}>
                          <strong>{t.peak_multiple.toFixed(2)}x</strong>
                        </td>
                        <td>
                          {t.hit_target ? (
                            <span className="status-pill is-ok">HIT</span>
                          ) : (
                            <span className="status-pill">No</span>
                          )}
                        </td>
                        <td className={`num ${t.target_exit_pnl_usd >= 0 ? "pos" : "neg"}`}>
                          {formatMoney(t.target_exit_pnl_usd, "USD")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
