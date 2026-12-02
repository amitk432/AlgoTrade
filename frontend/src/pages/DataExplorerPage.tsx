import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { archiveCompleteness } from "../api/backtestApi";
import type { DayCoverageStatus } from "../components/forms/Calendar";
import { displayDate } from "../components/forms/backtestDate";
import { CustomSelect } from "../components/ui/CustomSelect";
import { SortTh, TablePagination, useTableData } from "../components/ui/TableControls";
import { DataError, DataState, SectionHeading } from "../components/ui/Workspace";

const STATUS_LABELS: Record<DayCoverageStatus, string> = {
  ticks: "Full Ticks (Delta)",
  hybrid: "Hybrid (Ticks + 1m)",
  candles_1m: "1m Candles Only",
  deribit_ticks: "Deribit Daily Ticks",
  partial: "Partial Coverage",
};

export default function DataExplorerPage() {
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [searchDate, setSearchDate] = useState("");

  const completeness = useQuery({
    queryKey: ["data-explorer-completeness"],
    queryFn: archiveCompleteness,
    staleTime: 60_000,
  });

  const rows = useMemo(() => {
    const map = completeness.data?.date_status ?? {};
    const list = Object.entries(map)
      .map(([date, status]) => ({ date, status }))
      .sort((a, b) => b.date.localeCompare(a.date));

    return list.filter((item) => {
      if (statusFilter !== "all" && item.status !== statusFilter) return false;
      if (searchDate.trim() && !item.date.includes(searchDate.trim())) return false;
      return true;
    });
  }, [completeness.data, statusFilter, searchDate]);

  const explorerTable = useTableData(rows, {
    defaultSort: { key: "date", dir: "desc" },
    accessors: {
      date: (r) => r.date,
      status: (r) => r.status,
      label: (r) => STATUS_LABELS[r.status] ?? r.status,
    },
    initialPageSize: 25,
  });

  const d = completeness.data;
  const totalDays = d?.total_covered_days || 1;
  const pctFull = d ? (d.days_full_ticks / totalDays) * 100 : 0;
  const pctHybrid = d ? (d.days_hybrid / totalDays) * 100 : 0;
  const pct1m = d ? (d.days_candles_1m / totalDays) * 100 : 0;
  const pctDeribit = d ? ((d.days_deribit_ticks ?? 0) / totalDays) * 100 : 0;

  return (
    <div className="stack">
      <div className="mode-bar">
        <div>
          <h1>Historical Data Explorer</h1>
          <p className="hint">Inspect verified DuckDB option tick and 1-minute candle archive coverage across Delta Exchange India and Deribit.</p>
        </div>
        {d?.start_date && d?.end_date && (
          <div className="actions">
            <span className="status-pill">
              {displayDate(d.start_date)} → {displayDate(d.end_date)}
            </span>
          </div>
        )}
      </div>

      {completeness.isPending && <DataState kind="loading" title="Scanning DuckDB archive metadata…" />}
      {completeness.isError && (
        <DataError error={completeness.error} retry={() => void completeness.refetch()} title="Failed to load archive completeness" />
      )}

      {d && (
        <>
          <section className="panel">
            <SectionHeading title="Archive Coverage Summary" description="Dynamically computed from read-only DuckDB archives." />
            <dl className="kpis">
              <div>
                <dt>Covered Trading Days</dt>
                <dd>
                  {d.total_covered_days.toLocaleString()}
                  <small>{d.start_date ? displayDate(d.start_date) : "—"} to {d.end_date ? displayDate(d.end_date) : "—"}</small>
                </dd>
              </div>
              <div>
                <dt>Delta Exchange Ticks</dt>
                <dd>
                  {d.delta_ticks.toLocaleString()}
                  <small>{d.days_full_ticks.toLocaleString()} full-tick days</small>
                </dd>
              </div>
              <div>
                <dt>Deribit Historical Ticks</dt>
                <dd>
                  {(d.deribit_daily_ticks ?? 0).toLocaleString()}
                  <small>{(d.days_deribit_ticks ?? 0).toLocaleString()} days (USD-converted)</small>
                </dd>
              </div>
              <div>
                <dt>1m Option &amp; Index Bars</dt>
                <dd>
                  {(d.delta_option_1m_bars + d.delta_index_1m_bars).toLocaleString()}
                  <small>{d.days_hybrid} hybrid · {d.days_candles_1m} 1m-only days</small>
                </dd>
              </div>
            </dl>

            <div className="coverage-bar" aria-label="Archive coverage distribution">
              <span className="coverage-seg is-ticks" style={{ width: `${pctFull}%` }} title={`Full Ticks: ${d.days_full_ticks} days`} />
              <span className="coverage-seg is-hybrid" style={{ width: `${pctHybrid}%` }} title={`Hybrid: ${d.days_hybrid} days`} />
              <span className="coverage-seg is-candles" style={{ width: `${pct1m}%` }} title={`1m Candles: ${d.days_candles_1m} days`} />
              <span className="coverage-seg is-deribit" style={{ width: `${pctDeribit}%` }} title={`Deribit Ticks: ${d.days_deribit_ticks ?? 0} days`} />
            </div>
          </section>

          <section className="panel">
            <SectionHeading
              title={`Daily Coverage Ledger (${rows.length.toLocaleString()} days)`}
              description="Filter by source quality or search YYYY-MM-DD."
              action={
                <div className="actions">
                  <input
                    type="search"
                    placeholder="Filter date (e.g. 2025-11)"
                    value={searchDate}
                    onChange={(e) => { setSearchDate(e.target.value); explorerTable.setPage(1); }}
                    style={{ width: "12rem" }}
                  />
                  <CustomSelect
                    compact
                    ariaLabel="Filter coverage status"
                    value={statusFilter}
                    onChange={(v) => { setStatusFilter(v); explorerTable.setPage(1); }}
                    options={[
                      { value: "all", label: "All Sources" },
                      { value: "ticks", label: "Full Ticks (Delta)" },
                      { value: "hybrid", label: "Hybrid" },
                      { value: "candles_1m", label: "1m Candles Only" },
                      { value: "deribit_ticks", label: "Deribit Ticks" },
                      { value: "partial", label: "Partial" },
                    ]}
                  />
                </div>
              }
            />

            <div className="scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <SortTh label="Date (IST)" sortKey="date" sort={explorerTable.sort} onSort={explorerTable.toggleSort} />
                    <SortTh label="Source Quality" sortKey="status" sort={explorerTable.sort} onSort={explorerTable.toggleSort} />
                    <SortTh label="Archive Classification" sortKey="label" sort={explorerTable.sort} onSort={explorerTable.toggleSort} />
                  </tr>
                </thead>
                <tbody>
                  {explorerTable.pagedRows.map((r) => (
                    <tr key={r.date}>
                      <td><strong>{displayDate(r.date)}</strong> <small>({r.date})</small></td>
                      <td>
                        <span className={`status-pill ${r.status === "partial" ? "is-warn" : "is-ok"}`}>
                          {r.status}
                        </span>
                      </td>
                      <td>{STATUS_LABELS[r.status] ?? r.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <TablePagination
              page={explorerTable.page}
              totalPages={explorerTable.totalPages}
              totalRows={explorerTable.totalRows}
              pageSize={explorerTable.pageSize}
              onPageChange={explorerTable.setPage}
              onPageSizeChange={explorerTable.setPageSize}
            />
          </section>
        </>
      )}
    </div>
  );
}
