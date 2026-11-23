import { useMutation, useQuery } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { useState } from "react";
import {
  exportStraddleSweep,
  straddleSweepJob,
  submitStraddleSweep,
} from "../api/backtestApi";
import { ReplayCalendar } from "../components/forms/Calendar";
import { displayDate } from "../components/forms/backtestDate";
import { downloadFile } from "../utils/csv";

const terminal = ["SUCCESS", "FAILURE", "REVOKED"];
const inr = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
});
const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

function TimeRange({ kind, title }: { kind: "entry" | "exit"; title: string }) {
  return (
    <fieldset>
      <legend>{title} (IST)</legend>
      <div className="straddle-fields">
        <label>
          From
          <input
            name={kind + "_from"}
            type="text"
            defaultValue="00:00"
            required
            pattern="([01][0-9]|2[0-3]):[0-5][0-9]"
            title="24-hour time, HH:MM"
          />
        </label>
        <label>
          Through
          <input
            name={kind + "_to"}
            type="text"
            defaultValue="23:59"
            required
            pattern="([01][0-9]|2[0-3]):[0-5][0-9]"
            title="24-hour time, HH:MM"
          />
        </label>
      </div>
    </fieldset>
  );
}

export default function BacktestAutomations() {
  const [jobId, setJobId] = useState(() => {
    const [id, queuedAt] = (
      sessionStorage.getItem("straddle-sweep-job") ?? ""
    ).split(":");
    return Date.now() - Number(queuedAt) < 86400000 ? id : "";
  });
  const run = useMutation({
    mutationFn: submitStraddleSweep,
    onSuccess: (job) => {
      setJobId(job.job_id);
      sessionStorage.setItem(
        "straddle-sweep-job",
        `${job.job_id}:${Date.now()}`,
      );
    },
  });
  const job = useQuery({
    queryKey: ["straddle-sweep", jobId],
    queryFn: () => straddleSweepJob(jobId),
    enabled: Boolean(jobId),
    refetchInterval: ({ state }) =>
      terminal.includes(state.data?.status ?? "") ? false : 2000,
  });
  const file = useMutation({
    mutationFn: exportStraddleSweep,
    onSuccess: (blob) => downloadFile(blob, "straddle-sweep.csv"),
  });
  const pending = Boolean(jobId) && !terminal.includes(job.data?.status ?? "");
  const result = job.data?.result;
  const detail = isAxiosError(run.error)
    ? run.error.response?.data?.detail
    : undefined;
  return (
    <section
      className="straddle-panel analytics-panel"
      aria-labelledby="sweep-heading"
    >
      <h2 id="sweep-heading">BTC Straddle Time Sweep</h2>
      <p>
        Compare entry and scheduled exit times using the same lot size and
        premium thresholds.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          run.mutate(Object.fromEntries(new FormData(event.currentTarget)));
        }}
      >
        <fieldset>
          <legend>Backtest Period</legend>
          <ReplayCalendar initialStart="2025-01-01" />
        </fieldset>
        <TimeRange kind="entry" title="Entry Window" />
        <TimeRange kind="exit" title="Exit Window" />
        <fieldset>
          <legend>Strategy Settings</legend>
          <div className="straddle-fields">
            <label>
              Lot size per leg
              <input
                type="number"
                name="lot_size"
                defaultValue="100"
                min="1"
                required
              />
            </label>
            <label>
              Step (minutes)
              <input
                type="number"
                name="step"
                defaultValue="1"
                min="1"
                max="1440"
                required
              />
            </label>
            <label>
              Stop loss (points)
              <input
                type="number"
                name="stop_loss_points"
                defaultValue="500"
                min=".0001"
                step=".0001"
                required
              />
            </label>
            <label>
              Take profit (points)
              <input
                type="number"
                name="take_profit_points"
                defaultValue="500"
                min=".0001"
                step=".0001"
                required
              />
            </label>
          </div>
          <label className="exit-cap-field">
            Max combined SL / TP (USD)
            <input
              type="number"
              name="max_exit_usd"
              defaultValue="25"
              min="0.01"
              step="0.01"
            />
          </label>
          <p>
            The USD cap assumes a fill at the threshold. Clear it to use
            observed minute-close marks.
          </p>
        </fieldset>
        <div className="backtest-actions">
          <button disabled={run.isPending || (pending && !job.isError)}>
            Run Time Sweep
          </button>
          <small>
            Windows may cross midnight. Exit must follow entry and be at or
            before the contract expiry.
          </small>
        </div>
      </form>
      {run.isError && (
        <p role="alert">
          {typeof detail === "string"
            ? detail
            : (detail?.[0]?.msg ?? "Could not queue the time sweep.")}
        </p>
      )}
      {job.isError && <p role="alert">Could not load sweep status.</p>}
      {pending && !job.isError && (
        <p role="status">
          {job.data?.progress ??
            (job.data?.status === "STARTED"
              ? "Running time sweep…"
              : "Time sweep queued…")}
        </p>
      )}
      {job.data?.status === "FAILURE" && (
        <p role="alert">
          {job.data.error ??
            "Time sweep failed. Check archive and market data availability."}
        </p>
      )}
      {result && (
        <section className="straddle-result" aria-label="Automation Results">
          <div className="summary-heading">
            <h3>Automation Results</h3>
            <button
              type="button"
              disabled={file.isPending}
              onClick={() => file.mutate(jobId)}
            >
              Export All Results CSV
            </button>
          </div>
          {file.isError && (
            <p role="alert">
              Could not download the results. The export may have expired.
            </p>
          )}
          <p>
            {result.combinations_with_trades.toLocaleString()} of{" "}
            {result.combinations.toLocaleString()} valid combinations had
            trades. Available data covered {result.traded_dates} entry dates
            from {displayDate(result.first_traded_date)} to{" "}
            {displayDate(result.last_traded_date)}.
          </p>
          <p>
            Requested {displayDate(result.start_date)} to{" "}
            {displayDate(result.end_date)}. Top {result.top.length} combinations
            by gross P&amp;L before fees and slippage.
          </p>
          <p>
            {result.lot_size} lots per leg · {result.stop_loss_points} point
            stop loss · {result.take_profit_points} point take profit ·{" "}
            {result.step} minute step
            {result.max_exit_usd &&
              ` · ${usd.format(Number(result.max_exit_usd))} simulated cap`}
          </p>
          <div
            className="scroll"
            tabIndex={0}
            role="region"
            aria-label="Ranked time combinations"
          >
            <table>
              <thead>
                <tr>
                  {[
                    "Rank",
                    "Entry (IST)",
                    "Scheduled Exit (IST)",
                    "Trades",
                    "Wins",
                    "Gross P&L (INR)",
                    "Gross P&L (USD)",
                    "Average P&L (USD)",
                  ].map((header) => (
                    <th scope="col" key={header}>
                      {header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.top.map((row, i) => (
                  <tr key={row.entry_ist + row.scheduled_exit_ist}>
                    <th scope="row">{i + 1}</th>
                    <td>{row.entry_ist}</td>
                    <td>
                      {row.scheduled_exit_ist}
                      {row.scheduled_exit_ist <= row.entry_ist
                        ? " next day"
                        : ""}
                    </td>
                    <td>{row.trades}</td>
                    <td>{row.wins}</td>
                    <td>{inr.format(Number(row.gross_inr))}</td>
                    <td>{usd.format(Number(row.gross_usd))}</td>
                    <td>{usd.format(Number(row.average_usd))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </section>
  );
}
