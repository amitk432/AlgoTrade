import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createJournalEntry,
  deleteJournalEntry,
  listJournalEntries,
  updateJournalEntry,
  type JournalEntry,
  type JournalPayload,
} from "../api/journalApi";
import { displayDate } from "../components/forms/backtestDate";
import { CustomSelect } from "../components/ui/CustomSelect";
import { Icon } from "../components/ui/Icon";
import { SortTh, TablePagination, useTableData } from "../components/ui/TableControls";
import { DataError, DataState, SectionHeading } from "../components/ui/Workspace";
import { downloadCsv } from "../utils/csv";
import { formatMoney } from "../utils/finance";

const EMPTY_FORM: JournalPayload = {
  trade_date: new Date().toISOString().slice(0, 10),
  symbol: "BTC-STRADDLE",
  direction: "short",
  strategy_tag: "atm_straddle",
  mistake_tag: "none",
  pnl_usd: null,
  entry_rationale: "",
  exit_rationale: "",
  lessons_learned: "",
};

export default function JournalPage() {
  const qc = useQueryClient();
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<JournalPayload>(EMPTY_FORM);
  const [mistakeFilter, setMistakeFilter] = useState("all");

  const entriesQ = useQuery({
    queryKey: ["trading-journal"],
    queryFn: listJournalEntries,
  });

  const saveMut = useMutation({
    mutationFn: (payload: JournalPayload) =>
      editingId != null ? updateJournalEntry(editingId, payload) : createJournalEntry(payload),
    onSuccess: () => {
      setModalOpen(false);
      setEditingId(null);
      setForm(EMPTY_FORM);
      void qc.invalidateQueries({ queryKey: ["trading-journal"] });
    },
  });

  const delMut = useMutation({
    mutationFn: deleteJournalEntry,
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["trading-journal"] }),
  });

  const entries = entriesQ.data ?? [];
  const filtered = useMemo(() => {
    if (mistakeFilter === "all") return entries;
    return entries.filter((e) => e.mistake_tag === mistakeFilter);
  }, [entries, mistakeFilter]);

  const journalTable = useTableData(filtered, {
    defaultSort: { key: "date", dir: "desc" },
    accessors: {
      date: (e) => e.trade_date,
      symbol: (e) => e.symbol,
      strategy: (e) => e.strategy_tag,
      mistake: (e) => e.mistake_tag,
      pnl: (e) => e.pnl_usd ?? null,
    },
  });

  const totalLoggedPnl = useMemo(
    () => entries.reduce((sum, e) => sum + (e.pnl_usd ?? 0), 0),
    [entries],
  );
  const mistakeCount = useMemo(
    () => entries.filter((e) => e.mistake_tag && e.mistake_tag !== "none").length,
    [entries],
  );

  function openCreate() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setModalOpen(true);
  }

  function openEdit(e: JournalEntry) {
    setEditingId(e.id);
    setForm({
      trade_date: e.trade_date,
      symbol: e.symbol,
      direction: e.direction,
      strategy_tag: e.strategy_tag,
      mistake_tag: e.mistake_tag,
      pnl_usd: e.pnl_usd,
      entry_rationale: e.entry_rationale,
      exit_rationale: e.exit_rationale,
      lessons_learned: e.lessons_learned,
    });
    setModalOpen(true);
  }

  return (
    <div className="stack">
      <div className="mode-bar">
        <div>
          <h1>Trading Journal</h1>
          <p className="hint">Record trade rationale, mistake tags, and lessons learned across live &amp; paper sessions.</p>
        </div>
        <div className="actions">
          {filtered.length > 0 && (
            <button
              type="button"
              className="secondary"
              onClick={() =>
                downloadCsv(
                  filtered.map((e) => ({
                    Date: e.trade_date,
                    Symbol: e.symbol,
                    Direction: e.direction,
                    Strategy: e.strategy_tag,
                    Mistake: e.mistake_tag,
                    "PnL USD": e.pnl_usd ?? "",
                    "Entry Rationale": e.entry_rationale,
                    "Exit Rationale": e.exit_rationale,
                    "Lessons Learned": e.lessons_learned,
                  })),
                  "trading-journal.csv",
                )
              }
            >
              Export CSV
            </button>
          )}
          <button type="button" onClick={openCreate}>
            + New Journal Entry
          </button>
        </div>
      </div>

      <section className="panel">
        <dl className="kpis">
          <div>
            <dt>Total Entries</dt>
            <dd>{entries.length}</dd>
          </div>
          <div>
            <dt>Tagged Mistakes</dt>
            <dd className={mistakeCount > 0 ? "loss" : ""}>{mistakeCount}</dd>
          </div>
          <div>
            <dt>Logged P&amp;L</dt>
            <dd className={totalLoggedPnl >= 0 ? "gain" : "loss"}>{formatMoney(totalLoggedPnl, "USD")}</dd>
          </div>
        </dl>
      </section>

      <section className="panel">
        <SectionHeading
          title={`Journal Log (${filtered.length})`}
          description="Click any entry to review or update notes."
          action={
            <CustomSelect
              compact
              ariaLabel="Filter by mistake tag"
              value={mistakeFilter}
              onChange={setMistakeFilter}
              options={[
                { value: "all", label: "All Entries" },
                { value: "none", label: "Clean Execution" },
                { value: "overleveraged", label: "Overleveraged" },
                { value: "early_exit", label: "Early Exit" },
                { value: "ignored_sl", label: "Ignored SL" },
                { value: "fomo_entry", label: "FOMO Entry" },
              ]}
            />
          }
        />

        {entriesQ.isPending ? (
          <DataState kind="loading" title="Loading trading journal…" />
        ) : entriesQ.isError ? (
          <DataError error={entriesQ.error} retry={() => void entriesQ.refetch()} title="Could not load journal" />
        ) : filtered.length === 0 ? (
          <DataState kind="empty" title="No journal entries yet" detail="Click '+ New Journal Entry' to log your first trade review." />
        ) : (
          <>
          <div className="scroll">
            <table className="data-table mobile-cards">
              <thead>
                <tr>
                  <SortTh label="Date" sortKey="date" sort={journalTable.sort} onSort={journalTable.toggleSort} />
                  <SortTh label="Symbol" sortKey="symbol" sort={journalTable.sort} onSort={journalTable.toggleSort} />
                  <SortTh label="Strategy" sortKey="strategy" sort={journalTable.sort} onSort={journalTable.toggleSort} />
                  <SortTh label="Mistake Tag" sortKey="mistake" sort={journalTable.sort} onSort={journalTable.toggleSort} />
                  <SortTh label="P&L" sortKey="pnl" sort={journalTable.sort} onSort={journalTable.toggleSort} num />
                  <th>Lessons Learned</th>
                  <th className="num">Actions</th>
                </tr>
              </thead>
              <tbody>
                {journalTable.pagedRows.map((e) => (
                  <tr key={e.id}>
                    <td data-label="Date">{displayDate(e.trade_date)}</td>
                    <td data-label="Symbol"><strong>{e.symbol}</strong> <small>({e.direction})</small></td>
                    <td data-label="Strategy"><span className="status-pill">{e.strategy_tag}</span></td>
                    <td data-label="Mistake Tag">
                      <span className={`status-pill ${e.mistake_tag === "none" ? "is-ok" : "is-warn"}`}>
                        {e.mistake_tag}
                      </span>
                    </td>
                    <td data-label="P&L" className={`num ${(e.pnl_usd ?? 0) >= 0 ? "gain" : "loss"}`}>
                      {e.pnl_usd != null ? formatMoney(e.pnl_usd, "USD") : "—"}
                    </td>
                    <td data-label="Lessons Learned" className="mobile-span-2" style={{ maxWidth: "22rem", whiteSpace: "normal" }}>{e.lessons_learned || e.entry_rationale || "—"}</td>
                    <td className="num actions-cell">
                      <div className="actions end">
                        <button type="button" className="icon-button" aria-label="Edit entry" title="Edit" onClick={() => openEdit(e)}>
                          <Icon name="edit" width="15" height="15" />
                        </button>
                        <button
                          type="button"
                          className="icon-button"
                          aria-label="Delete entry"
                          title="Delete"
                          onClick={() => {
                            if (window.confirm("Delete this journal entry?")) delMut.mutate(e.id);
                          }}
                        >
                          <Icon name="trash" width="15" height="15" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <TablePagination
            page={journalTable.page}
            totalPages={journalTable.totalPages}
            totalRows={journalTable.totalRows}
            pageSize={journalTable.pageSize}
            onPageChange={journalTable.setPage}
            onPageSizeChange={journalTable.setPageSize}
          />
          </>
        )}
      </section>

      {modalOpen && (
        <div className="modal-backdrop" role="presentation" onClick={(ev) => { if (ev.target === ev.currentTarget) setModalOpen(false); }}>
          <section className="panel modal-dialog modal-wide" role="dialog" aria-modal="true" aria-labelledby="journal-modal-title">
            <header className="modal-head">
              <div>
                <h2 id="journal-modal-title">{editingId != null ? "Edit Journal Entry" : "New Trading Journal Entry"}</h2>
                <p>Document entry/exit rationale, mistakes, and takeaways.</p>
              </div>
              <button type="button" className="icon-button" aria-label="Close modal" onClick={() => setModalOpen(false)}>
                <Icon name="close" width="18" height="18" />
              </button>
            </header>
            <form
              className="form"
              onSubmit={(ev) => {
                ev.preventDefault();
                saveMut.mutate(form);
              }}
            >
              <div className="fields">
                <label>
                  Trade Date
                  <input type="date" required value={form.trade_date} onChange={(e) => setForm({ ...form, trade_date: e.target.value })} />
                </label>
                <label>
                  Symbol / Setup
                  <input type="text" required value={form.symbol} onChange={(e) => setForm({ ...form, symbol: e.target.value })} />
                </label>
                <label>
                  Direction
                  <CustomSelect
                    ariaLabel="Direction"
                    value={form.direction}
                    onChange={(v) => setForm({ ...form, direction: v as JournalPayload["direction"] })}
                    options={[
                      { value: "short", label: "Short / Credit" },
                      { value: "long", label: "Long / Debit" },
                      { value: "neutral", label: "Neutral / Hedge" },
                    ]}
                  />
                </label>
                <label>
                  Strategy Tag
                  <input type="text" value={form.strategy_tag} onChange={(e) => setForm({ ...form, strategy_tag: e.target.value })} />
                </label>
                <label>
                  Mistake Tag
                  <CustomSelect
                    ariaLabel="Mistake Tag"
                    value={form.mistake_tag}
                    onChange={(v) => setForm({ ...form, mistake_tag: v })}
                    options={[
                      { value: "none", label: "Clean Execution (none)" },
                      { value: "overleveraged", label: "Overleveraged" },
                      { value: "early_exit", label: "Early Exit" },
                      { value: "ignored_sl", label: "Ignored Stop Loss" },
                      { value: "fomo_entry", label: "FOMO Entry" },
                    ]}
                  />
                </label>
                <label>
                  Realized P&amp;L (USD)
                  <input
                    type="number"
                    step="0.01"
                    value={form.pnl_usd ?? ""}
                    onChange={(e) => setForm({ ...form, pnl_usd: e.target.value === "" ? null : Number(e.target.value) })}
                  />
                </label>
              </div>
              <div className="stack" style={{ marginTop: "var(--s3)" }}>
                <label>
                  Entry Rationale
                  <textarea rows={2} value={form.entry_rationale} onChange={(e) => setForm({ ...form, entry_rationale: e.target.value })} />
                </label>
                <label>
                  Exit Rationale
                  <textarea rows={2} value={form.exit_rationale} onChange={(e) => setForm({ ...form, exit_rationale: e.target.value })} />
                </label>
                <label>
                  Lessons Learned
                  <textarea rows={2} value={form.lessons_learned} onChange={(e) => setForm({ ...form, lessons_learned: e.target.value })} />
                </label>
              </div>
              <div className="actions end" style={{ marginTop: "var(--s4)" }}>
                <button type="button" className="secondary" onClick={() => setModalOpen(false)}>Cancel</button>
                <button type="submit" disabled={saveMut.isPending}>{saveMut.isPending ? "Saving…" : "Save Entry"}</button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
