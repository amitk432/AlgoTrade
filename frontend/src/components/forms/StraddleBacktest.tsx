import { downloadCsv } from "../../utils/csv";
import { displayDate } from "./backtestDate";
import { BacktestExchangeRate, useBacktestCurrency } from "./BacktestCurrency";
import { ReplayCalendar } from "./Calendar";
import { RunAnalytics } from "./RunAnalytics";
import { useMutation, useQuery } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { type FormEvent, useEffect, useRef, useState } from "react";
import {
  straddleJob,
  submitStraddle,
  submitStraddleSummary,
  type PremiumUnit,
  type StraddleEntryTotals,
  type StraddleLegFill,
  type StraddleTradeRow,
} from "../../api/backtestApi";

const terminalStates = ["SUCCESS", "FAILURE", "REVOKED"];
const inr = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
});
const premiumPrice = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});

const signedInr = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  signDisplay: "exceptZero",
});
const signedPercent = new Intl.NumberFormat("en-IN", {
  style: "percent",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  signDisplay: "exceptZero",
});

function profitClass(value: string | null | undefined) {
  const amount = Number(value);
  if (amount > 0) return "trade-profit";
  if (amount < 0) return "trade-loss";
}

function DollarEquivalent({ inr }: { inr: string }) {
  return useBacktestCurrency().usdFromInr(Number(inr));
}

function ProfitCells({
  amount,
  percent,
}: {
  amount?: string;
  percent?: string | null;
}) {
  const { usdFromInr } = useBacktestCurrency();
  return (
    <>
      <td className={profitClass(amount)}>
        {amount === undefined ? "—" : signedInr.format(Number(amount))}
      </td>
      <td className={profitClass(amount)}>
        {amount === undefined ? "—" : usdFromInr(Number(amount))}
      </td>
      <td className={profitClass(percent)}>
        {percent == null ? "—" : signedPercent.format(Number(percent) / 100)}
      </td>
    </>
  );
}

function LegFillCells({
  leg,
  entryDate,
}: {
  leg: StraddleLegFill;
  entryDate: string;
}) {
  const { inrFromUsd } = useBacktestCurrency();
  return (
    <>
      {(
        [
          [leg.entry_ist, leg.entry_price],
          [leg.exit_ist, leg.exit_price],
        ] as const
      ).map(([stamp, price], index) => (
        <td key={stamp}>
          <time dateTime={stamp}>
            {stamp.slice(0, 10) === entryDate
              ? stamp.slice(11, 16)
              : displayDate(stamp.slice(0, 10)) + " " + stamp.slice(11, 16)}
          </time>
          <strong>{premiumPrice.format(Number(price))}</strong>
          {index === 1 && leg.observed_exit_price != null && (
            <small className="secondary-amount">
              Observed {premiumPrice.format(Number(leg.observed_exit_price))}
            </small>
          )}
          <small className="secondary-amount">
            {inrFromUsd(Number(price))}
          </small>
        </td>
      ))}
      <ProfitCells amount={leg.gross_pnl_inr} percent={leg.return_pct} />
    </>
  );
}

const TRADE_BATCH_SIZE = 10;

function DailyTrades({
  trades,
  entryTotals,
  totalPnl,
  totalPercent,
}: {
  trades: StraddleTradeRow[];
  entryTotals?: StraddleEntryTotals;
  totalPnl: string;
  totalPercent?: string | null;
}) {
  const { inrFromUsd, rate } = useBacktestCurrency();
  const [limit, setLimit] = useState(TRADE_BATCH_SIZE);
  const more = useRef<HTMLButtonElement>(null);
  const hasMore = limit < trades.length;
  useEffect(() => {
    if (
      !more.current ||
      !hasMore ||
      typeof IntersectionObserver === "undefined"
    )
      return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        observer.disconnect();
        setLimit((count) => count + TRADE_BATCH_SIZE);
      }
    });
    observer.observe(more.current);
    return () => observer.disconnect();
  }, [limit, hasMore]);
  return (
    <section
      className="straddle-trades"
      aria-labelledby="straddle-trades-heading"
    >
      <div className="summary-heading">
        <h3 id="straddle-trades-heading">Trade Log</h3>
        <button
          type="button"
          onClick={() => {
            const rows = trades.flatMap((trade) => {
              const day = {
                date: trade.date,
                strike: trade.strike,
                exit_reason: trade.exit_reason,
                holding_minutes: trade.holding_minutes,
              };
              return [
                ...(["ce", "pe"] as const).map((leg) => ({
                  ...day,
                  leg: leg.toUpperCase(),
                  ...trade[leg],
                  gross_pnl_usd:
                    trade[leg].gross_pnl_inr == null
                      ? undefined
                      : (Number(trade[leg].gross_pnl_inr) / rate).toFixed(2),
                })),
                {
                  ...day,
                  leg: "Combined",
                  entry_price: trade.combined_entry_price_usd,
                  exit_price:
                    Number(trade.ce.exit_price) + Number(trade.pe.exit_price),
                  gross_pnl_inr: trade.gross_pnl_inr,
                  gross_pnl_usd: (Number(trade.gross_pnl_inr) / rate).toFixed(
                    2,
                  ),
                  return_pct: trade.return_pct,
                },
              ];
            });
            downloadCsv(rows, "straddle-trades.csv");
          }}
        >
          Export Trades CSV
        </button>
      </div>
      <p>
        Times in IST. Entry and exit marks are per BTC. P&L reflects the
        selected lot size. Return is gross P&amp;L divided by entry premium.
        When an observed exit mark is shown, the main exit value is the
        simulated fill.
      </p>
      <div
        className="scroll"
        role="region"
        aria-label="Trade log table"
        tabIndex={0}
      >
        <table aria-labelledby="straddle-trades-heading">
          <colgroup>
            <col className="trade-col-date" />
            <col className="trade-col-leg" />
            <col className="trade-col-mark" span={2} />
            <col className="trade-col-pnl" span={2} />
            <col className="trade-col-return" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Leg</th>
              <th scope="col">Entry</th>
              <th scope="col">Exit</th>
              <th scope="col">P&amp;L (INR)</th>
              <th scope="col">P&amp;L (USD)</th>
              <th scope="col">Return</th>
            </tr>
          </thead>
          {trades.slice(0, limit).map((trade) => (
            <tbody key={trade.date}>
              <tr>
                <th rowSpan={3} scope="rowgroup" className="trade-date">
                  <time dateTime={trade.date}>{displayDate(trade.date)}</time>
                  {trade.strike && <small>Strike {trade.strike}</small>}
                  {trade.spot_at_entry && (
                    <small>
                      BTC {premiumPrice.format(Number(trade.spot_at_entry))}
                    </small>
                  )}
                  {trade.holding_minutes != null && (
                    <small>
                      {Math.floor(trade.holding_minutes / 60)}h{" "}
                      {trade.holding_minutes % 60}m held
                    </small>
                  )}
                  {trade.exit_reason && (
                    <small>
                      {
                        {
                          scheduled_exit: "Scheduled exit",
                          take_profit: "Profit target",
                          stop_loss: "Stop loss",
                        }[trade.exit_reason]
                      }
                    </small>
                  )}
                </th>
                <th scope="row" title={trade.ce.symbol}>
                  CE
                </th>
                <LegFillCells leg={trade.ce} entryDate={trade.date} />
              </tr>
              <tr>
                <th scope="row" title={trade.pe.symbol}>
                  PE
                </th>
                <LegFillCells leg={trade.pe} entryDate={trade.date} />
              </tr>
              <tr className="trade-day-total">
                <th scope="row">Day P&amp;L</th>
                <td>
                  {trade.combined_entry_price_usd === undefined
                    ? "—"
                    : premiumPrice.format(
                        Number(trade.combined_entry_price_usd),
                      )}
                  {trade.combined_entry_price_usd != null && (
                    <small className="secondary-amount">
                      {inrFromUsd(Number(trade.combined_entry_price_usd))}
                    </small>
                  )}
                </td>
                <td>
                  {premiumPrice.format(
                    Number(trade.ce.exit_price) + Number(trade.pe.exit_price),
                  )}
                  <small className="secondary-amount">
                    {inrFromUsd(
                      Number(trade.ce.exit_price) + Number(trade.pe.exit_price),
                    )}
                  </small>
                </td>
                <ProfitCells
                  amount={trade.gross_pnl_inr}
                  percent={trade.return_pct}
                />
              </tr>
            </tbody>
          ))}
          <tfoot>
            <tr>
              <th scope="row" colSpan={2}>
                Full backtest total
              </th>
              <td>
                {entryTotals && (
                  <>
                    {premiumPrice.format(Number(entryTotals.combined_usd))}
                    <small>
                      {inrFromUsd(Number(entryTotals.combined_usd))}
                    </small>
                    <small>
                      {premiumPrice.format(Number(entryTotals.credit_usd))} /{" "}
                      {inrFromUsd(Number(entryTotals.credit_usd))} entry credit
                    </small>
                  </>
                )}
              </td>
              <td />
              <ProfitCells amount={totalPnl} percent={totalPercent} />
            </tr>
          </tfoot>
        </table>
      </div>
      <div className="trade-pagination">
        <span role="status">
          Showing {Math.min(limit, trades.length)} of {trades.length} trading
          days
        </span>
        {hasMore && (
          <button
            type="button"
            ref={more}
            onClick={() => setLimit((count) => count + TRADE_BATCH_SIZE)}
          >
            View more trades
          </button>
        )}
      </div>
    </section>
  );
}

function PremiumField({
  label,
  name,
  summary,
}: {
  label: string;
  name: string;
  summary: boolean;
}) {
  return (
    <div className={summary ? undefined : "straddle-threshold"}>
      <label>
        {summary ? `${label} (points)` : label}
        <input
          name={name}
          type="number"
          defaultValue="500"
          min="0.0001"
          step="0.0001"
          required
        />
      </label>
      {!summary && (
        <label>
          Unit
          <select
            defaultValue="points"
            name={`${name}_unit`}
            aria-label={`${label} unit`}
          >
            <option value="percent">Percent (%)</option>
            <option value="points">Points</option>
          </select>
        </label>
      )}
    </div>
  );
}

function submitError(error: unknown) {
  if (isAxiosError(error)) {
    const detail = error.response?.data?.detail;
    if (Array.isArray(detail) && typeof detail[0]?.msg === "string") {
      return detail[0].msg.replace(/^Value error, /, "");
    }
    if ([401, 403].includes(error.response?.status ?? 0)) {
      return "Check the operator token in Settings.";
    }
  }
  return "Could not queue the backtest. Try again.";
}

export default function StraddleBacktest({
  summary = false,
}: {
  summary?: boolean;
}) {
  const run = useMutation({
    mutationFn: (data: FormData) => {
      const value = (name: string) => String(data.get(name) ?? "");
      const period = {
        start_date: value("start_date"),
        end_date: value("end_date"),
        entry_time: value("entry_time"),
        exit_time: value("exit_time") || null,
      };
      if (summary) {
        return submitStraddleSummary({
          ...period,
          lot_size: Number(value("lot_size")),
          max_exit_usd: value("max_exit_usd") || null,
          stop_loss_points: value("stop_loss"),
          take_profit_points: value("take_profit"),
        });
      }
      return submitStraddle({
        ...period,
        stop_loss: {
          value: value("stop_loss"),
          unit: value("stop_loss_unit") as PremiumUnit,
        },
        take_profit: {
          value: value("take_profit"),
          unit: value("take_profit_unit") as PremiumUnit,
        },
      });
    },
  });
  const jobId = run.data?.job_id;
  const job = useQuery({
    queryKey: ["straddle-backtest", jobId],
    queryFn: () => straddleJob(jobId!),
    enabled: Boolean(jobId),
    refetchInterval: ({ state }) =>
      terminalStates.includes(state.data?.status ?? "") ? false : 2000,
  });
  const status = job.data?.status;
  const result = job.data?.result;
  const exchangeRate =
    result && "gross_pnl_inr" in result ? Number(result.inr_per_usd ?? 85) : 85;
  const running = Boolean(jobId) && !terminalStates.includes(status ?? "");

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    run.mutate(new FormData(event.currentTarget));
  }

  return (
    <section
      className={summary ? "straddle-panel analytics-panel" : "straddle-panel"}
      aria-labelledby="straddle-heading"
    >
      <h2 id="straddle-heading">BTC ATM Short Straddle</h2>
      <p>
        Sell a BTC call and put at the strike nearest the BTC spot price at
        entry.
      </p>
      <form onSubmit={onSubmit}>
        <fieldset>
          <legend>Backtest period</legend>
          <ReplayCalendar />
          <p id="straddle-period">
            Both dates are included. Select up to 366 days.
          </p>
        </fieldset>
        <fieldset>
          <legend>Trading Hours (IST)</legend>
          <div className="straddle-fields straddle-time-fields">
            <label>
              Entry time
              <input
                name="entry_time"
                type="text"
                pattern="([01][0-9]|2[0-3]):[0-5][0-9]"
                title="Use 24-hour time, HH:MM"
                placeholder="HH:MM"
                defaultValue="21:30"
                required
              />
            </label>
            <label>
              Exit time (optional)
              <input
                name="exit_time"
                type="text"
                pattern="([01][0-9]|2[0-3]):[0-5][0-9]"
                title="Use 24-hour time, HH:MM"
                placeholder="HH:MM"
                aria-describedby="straddle-exit"
              />
            </label>
          </div>
          <p id="straddle-exit">
            Use 24-hour IST times. Leave exit blank for expiry at 17:30. Entries
            at or after 17:30 use the next day’s expiry.
          </p>
        </fieldset>
        <fieldset>
          <legend>Combined premium exits</legend>
          <div className="straddle-fields">
            <PremiumField
              label="Stop loss"
              name="stop_loss"
              summary={summary}
            />
            <PremiumField
              label="Take profit"
              name="take_profit"
              summary={summary}
            />
          </div>
          {summary && (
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
          )}
          <p>
            Stop loss measures a rise in the combined premium. Take profit
            measures a fall.{" "}
            {summary
              ? "The USD cap assumes a fill at the threshold. Clear it to use observed minute-close marks."
              : "Percent uses the entry premium as the base."}
          </p>
        </fieldset>
        <div className="backtest-actions">
          {summary && (
            <label>
              Lot size (lots per leg)
              <input
                name="lot_size"
                type="number"
                defaultValue="100"
                min="1"
                step="1"
                required
              />
            </label>
          )}
          <button type="submit" disabled={run.isPending || running}>
            {run.isPending
              ? "Queueing…"
              : running
                ? "Backtest running…"
                : "Run straddle backtest"}
          </button>
        </div>
      </form>
      {run.isError && <p role="alert">{submitError(run.error)}</p>}
      {job.isError && <p role="status">Could not check status. Retrying…</p>}
      {running && !job.isError && (
        <p role="status">
          {status === "STARTED" ? "Backtest running." : "Backtest queued."}{" "}
          Longer date ranges may take a few minutes.
        </p>
      )}
      {(status === "FAILURE" || status === "REVOKED") && (
        <p role="alert">
          {job.data?.error ?? "The backtest did not complete. Try again."}
        </p>
      )}
      <BacktestExchangeRate.Provider value={exchangeRate}>
        {result && (
          <section className="straddle-result" aria-label="Backtest result">
            <div className="summary-heading">
              <h3>
                {"report_id" in result
                  ? `Report #${result.report_id}`
                  : "Backtest summary"}
              </h3>
              <p>
                {result.traded_sessions} of {result.requested_sessions} daily
                sessions traded
              </p>
              <button
                type="button"
                onClick={() => {
                  const {
                    trades: _trades,
                    entry_price_totals,
                    ...fields
                  } = "gross_pnl_inr" in result
                    ? result
                    : {
                        ...result,
                        trades: undefined,
                        entry_price_totals: undefined,
                      };
                  const currencyFields = Object.fromEntries(
                    Object.entries(fields)
                      .filter(([key]) => key.endsWith("_inr"))
                      .map(([key, value]) => [
                        key.replace(/_inr$/, "_usd"),
                        (Number(value) / exchangeRate).toFixed(2),
                      ]),
                  );
                  downloadCsv(
                    [
                      {
                        ...Object.fromEntries(run.variables?.entries() ?? []),
                        ...fields,
                        ...entry_price_totals,
                        ...currencyFields,
                      },
                    ],
                    "straddle-summary.csv",
                  );
                }}
              >
                Export Summary CSV
              </button>
            </div>
            {"gross_pnl_inr" in result ? (
              <>
                <dl className="straddle-summary-metrics">
                  <div>
                    <dt>Overall gross P&amp;L</dt>
                    <dd className={profitClass(result.gross_pnl_inr)}>
                      {signedInr.format(Number(result.gross_pnl_inr))}
                      <span className="summary-amount-details">
                        <span>
                          <DollarEquivalent inr={result.gross_pnl_inr} />
                        </span>
                        {result.return_pct != null && (
                          <span>
                            {signedPercent.format(
                              Number(result.return_pct) / 100,
                            )}{" "}
                            return
                          </span>
                        )}
                      </span>
                    </dd>
                  </div>
                  <div>
                    <dt>Max drawdown</dt>
                    <dd>
                      {inr.format(Number(result.max_drawdown_inr))}
                      <span className="summary-amount-details">
                        <DollarEquivalent inr={result.max_drawdown_inr} />
                      </span>
                    </dd>
                  </div>
                </dl>
                <RunAnalytics result={result} inputs={run.variables} />
                <p>
                  Before fees and slippage. Drawdown uses one-minute marks. One
                  BTC lot is 0.001 BTC, with USD converted at ₹{exchangeRate}{" "}
                  per dollar.
                </p>
              </>
            ) : (
              <dl>
                <div>
                  <dt>Compounded return on premium</dt>
                  <dd>{result.return_pct.toFixed(2)}%</dd>
                </div>
                <div>
                  <dt>Drawdown</dt>
                  <dd>{result.drawdown_pct.toFixed(2)}%</dd>
                </div>
              </dl>
            )}
          </section>
        )}
        {result && "trades" in result && result.trades && (
          <DailyTrades
            key={jobId}
            trades={result.trades}
            entryTotals={result.entry_price_totals}
            totalPnl={result.gross_pnl_inr}
            totalPercent={result.return_pct}
          />
        )}
      </BacktestExchangeRate.Provider>
    </section>
  );
}
