import BacktestAutomations from "./BacktestAutomations";
import { submit } from "../api/backtestApi";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import StraddleBacktest from "../components/forms/StraddleBacktest";
import Records from "../components/tables/Records";

function SavedStrategyBacktest() {
  const client = useQueryClient();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          const v = (k: string) => String(data.get(k));
          setBusy(true);
          try {
            const result = await submit(
              Number(v("strategy_id")),
              v("symbol"),
              Number(v("start")),
              Number(v("end")),
            );
            setMessage(
              "job_id" in result ? "Queued " + result.job_id : "Saved",
            );
            await client.invalidateQueries();
          } catch {
            setMessage("Request failed. Check inputs and operator token.");
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          Strategy ID <input name="strategy_id" required placeholder="" />
        </label>
        <label>
          Symbol <input name="symbol" required placeholder="BTCUSD" />
        </label>
        <label>
          Start (Unix seconds){" "}
          <input name="start" required placeholder="Unix seconds" />
        </label>
        <label>
          End (Unix seconds){" "}
          <input name="end" required placeholder="Unix seconds" />
        </label>
        <button disabled={busy}>Queue backtest</button>
      </form>
      <p role="status">{message}</p>
    </>
  );
}

export default function Backtesting() {
  const [params] = useSearchParams();
  const selection = params.get("strategy");
  const savedSelected = selection === "saved";
  const automationSelected = selection === "automations";
  const summarySelected = selection === "result";

  return (
    <>
      <div className="backtest-heading">
        <h1>Backtesting</h1>
        <div
          className="backtest-links"
          role="navigation"
          aria-label="Backtesting modules"
        >
          <Link
            to="?strategy=result"
            aria-current={summarySelected ? "page" : undefined}
          >
            Straddle Backtest
          </Link>
          <Link
            to="?strategy=btc-atm-straddle"
            aria-current={
              !savedSelected && !summarySelected && !automationSelected
                ? "page"
                : undefined
            }
          >
            Straddle Reports
          </Link>
          <Link
            to="?strategy=saved"
            aria-current={savedSelected ? "page" : undefined}
          >
            Saved Strategy Backtests
          </Link>
          <Link
            to="?strategy=automations"
            aria-current={automationSelected ? "page" : undefined}
          >
            Backtest Automations
          </Link>
        </div>
      </div>
      {automationSelected ? (
        <BacktestAutomations />
      ) : savedSelected ? (
        <SavedStrategyBacktest />
      ) : (
        <StraddleBacktest
          key={summarySelected ? "summary" : "straddle"}
          summary={summarySelected}
        />
      )}
      {!summarySelected && !automationSelected && (
        <>
          <h2>Backtest reports</h2>
          <Records resource="backtests" />
        </>
      )}
    </>
  );
}
