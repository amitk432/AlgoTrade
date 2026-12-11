import { useId, useState } from "react";
import { Icon, type IconName } from "../ui/Icon";

export interface ProcessStage {
  title: string;
  description: string;
  icon: IconName;
}

interface ProcessSceneProps {
  title: string;
  stages: readonly ProcessStage[];
  status?: string;
  busy?: boolean;
}

export function ProcessScene({ title, stages, status, busy = false }: ProcessSceneProps) {
  const id = useId();
  const [selected, setSelected] = useState(0);
  const stage = stages[selected] ?? stages[0];

  return (
    <section className="spatial-process" aria-labelledby={id} data-busy={busy || undefined}>
      <header className="spatial-process-head">
        <h2 id={id}>{title}</h2>
        {status && <p role="status">{status}</p>}
      </header>
      <div className="spatial-stages" role="group" aria-label={`${title} stages`}>
        {stages.map((item, index) => (
          <button
            type="button"
            key={item.title}
            className="secondary spatial-stage"
            aria-pressed={item === stage}
            aria-controls={`${id}-detail`}
            onClick={() => setSelected(index)}
          >
            <span className="spatial-node" aria-hidden="true"><Icon name={item.icon} width="19" height="19" /></span>
            <span>{item.title}</span>
          </button>
        ))}
      </div>
      <p id={`${id}-detail`} className="spatial-stage-detail" aria-live="polite">{stage.description}</p>
    </section>
  );
}

export const STRADDLE_STAGES = [
  { title: "Market archive", icon: "database", description: "Historical option and spot records supply the replay. Sessions without usable contract coverage can be skipped." },
  { title: "Entry and pricing", icon: "sliders", description: "The replay finds the at-the-money call and put, then applies the entry schedule, pricing source and premium filters." },
  { title: "Protection and exit", icon: "shield", description: "The configured profit target, stops, breakeven, trailing rules and scheduled exit determine when the trade closes." },
  { title: "Results", icon: "activity", description: "The run aggregates session P&L and costs. The results tab provides analytics, the trade log and individual trade replays." },
] satisfies ProcessStage[];

export const FUTURES_STAGES = [
  { title: "Market archive", icon: "database", description: "The selected Gold archive snapshot supplies historical bars and instrument data." },
  { title: "Strategy signal", icon: "sliders", description: "The selected strategy template evaluates the configured indicators and entry filters on historical bars." },
  { title: "Position and exit", icon: "shield", description: "Position sizing, stop and target rules, costs and fill assumptions determine the simulated outcome." },
  { title: "Results", icon: "activity", description: "Review the equity curve, market regimes and closed trades, then export or revisit the saved run." },
] satisfies ProcessStage[];

export const EXECUTION_STAGES = [
  { title: "Market feed", icon: "database", description: "The exchange feed supplies spot, expiry, option marks and bid/ask quotes for the selected asset." },
  { title: "Entry checks", icon: "sliders", description: "The engine checks the strategy schedule, current cycle and configured market and premium filters." },
  { title: "Trade cycle", icon: "zap", description: "The selected paper or live mode determines how eligible entries execute. Exit rules apply to the resulting trade cycle." },
  { title: "Execution records", icon: "history", description: "The strategy views show cycle P&L, orders and evaluation logs. Opening a cycle reveals its available intraday price and stop history." },
] satisfies ProcessStage[];

export const SETTINGS_STAGES = [
  { title: "Account", icon: "key", description: "Manage sign-in, linked accounts, operator credentials and personal trading defaults in the relevant settings sections." },
  { title: "Connections", icon: "server", description: "The Delta Exchange section manages the encrypted API connection. AI and email settings manage their own integrations." },
  { title: "Protection", icon: "shield", description: "The Protection section configures loss, breakeven and trailing thresholds for the account." },
  { title: "Appearance", icon: "sliders", description: "Choose a color theme and table density for this workspace." },
] satisfies ProcessStage[];

export const HEALTH_STAGES = [
  { title: "Connections", icon: "server", description: "Connection diagnostics show the backend probe, execution mode and configured integrations." },
  { title: "Market archive", icon: "database", description: "Archive diagnostics report historical option and spot coverage and the sources that supply replay data." },
  { title: "Worker schedules", icon: "history", description: "Worker schedules document the background services that maintain market data and evaluate trading tasks." },
] satisfies ProcessStage[];

export const TERMINAL_STAGES = [
  { title: "Market data", icon: "database", description: "Check BTC and Gold option chains, at-the-money quotes, spot prices and historical archive coverage." },
  { title: "Research", icon: "sliders", description: "Configure and replay BTC options, Gold options or Gold futures. Compare saved runs and inspect their trades." },
  { title: "Trading", icon: "zap", description: "Set up paper or live strategies, review evaluations and follow working orders and open positions." },
  { title: "Portfolio and risk", icon: "shield", description: "Reconcile fills and account history, inspect Greeks and margin, and configure balance protection." },
] satisfies ProcessStage[];

export const PORTFOLIO_STAGES = {
  overview: [
    { title: "Wallet", icon: "portfolio", description: "The overview uses the exchange wallet and shows available balance, blocked margin and deposits or withdrawals." },
    { title: "Reconciliation", icon: "history", description: "The daily ledger combines exchange orders and fills with account movements for the selected date range." },
    { title: "Performance", icon: "activity", description: "Performance views show net P&L, fees, balances and results grouped by contract type." },
  ],
  active: [
    { title: "Positions and orders", icon: "activity", description: "The positions workspace shows current exchange positions and working orders." },
    { title: "Intraday samples", icon: "history", description: "The timeline tracks captured account and position values, with timestamps in IST." },
    { title: "Order ticket", icon: "sliders", description: "The order ticket exposes supported order fields and the existing execution and confirmation controls." },
  ],
  history: [
    { title: "Order events", icon: "history", description: "The orders table records submission, execution and cancellation states reported by the exchange." },
    { title: "Fills", icon: "activity", description: "Fills show executed size, price, side and fees for the selected history range." },
    { title: "Net P&L", icon: "portfolio", description: "Realized P&L and fees are summarized in the account history and available for export." },
  ],
} satisfies Record<string, ProcessStage[]>;
