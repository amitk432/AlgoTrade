import { useQuery } from "@tanstack/react-query";
import axios from "axios";
import { archiveCompleteness } from "../api/backtestApi";
import type { UserProfile } from "../api/authApi";
import { DataError, DataState, SectionHeading } from "../components/ui/Workspace";
import { Icon } from "../components/ui/Icon";

export default function SystemHealthPage({
  user,
  execution,
}: {
  user: UserProfile | null;
  execution: string;
}) {
  const health = useQuery({
    queryKey: ["system-health"],
    queryFn: async () => (await axios.get<{ status: string }>("/health")).data,
    refetchInterval: 30_000,
  });

  const completeness = useQuery({
    queryKey: ["completeness"],
    queryFn: archiveCompleteness,
    staleTime: 300_000,
  });

  return (
    <div className="stack">
      <div className="mode-bar">
        <div>
          <h1>System Health Center</h1>
          <p className="hint">
            Service connectivity, DuckDB historical archive coverage, Celery scheduler cadence, and exchange/AI readiness.
          </p>
        </div>
      </div>

      <section className="panel">
        <SectionHeading
          title="Core Services &amp; Connectivity"
          description="Live health probes and account integration status (credentials are never exposed)."
        />
        <dl className="kpis">
          <div>
            <dt>FastAPI Backend</dt>
            <dd className={health.data?.status === "ok" ? "gain" : "loss"}>
              {health.isPending ? "Checking…" : health.data?.status === "ok" ? "Healthy" : "Unreachable"}
              <small>/health probe</small>
            </dd>
          </div>
          <div>
            <dt>Execution Mode</dt>
            <dd>
              {execution.toUpperCase()}
              <small>Global workspace context</small>
            </dd>
          </div>
          <div>
            <dt>Delta Exchange API</dt>
            <dd className={user?.delta_configured ? "gain" : ""}>
              {user?.delta_configured ? "Connected" : "Not Configured"}
              <small>{user?.delta_key_hint ?? "Configure in Settings"}</small>
            </dd>
          </div>
          <div>
            <dt>NVIDIA NIM AI</dt>
            <dd className={user?.nvidia_nim_configured ? "gain" : ""}>
              {user?.nvidia_nim_configured ? "Ready" : "Not Configured"}
              <small>{user?.nvidia_nim_model ?? "nvidia/nemotron-3.5-bolt-e4b"}</small>
            </dd>
          </div>
        </dl>
      </section>

      <section className="panel">
        <SectionHeading
          title="Celery Worker &amp; Beat Schedules"
          description="Background task queues isolating long research sweeps from live portfolio risk monitoring."
        />
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Schedule Name</th>
                <th>Task</th>
                <th>Cadence</th>
                <th>Purpose</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><code>check-balance-protection-10s</code></td>
                <td><code>app.workers.portfolio_tasks.check_balance_protection</code></td>
                <td>Every 10 seconds</td>
                <td>Evaluates Portfolio Protection hard loss &amp; Trailing Stop-Loss floors + active Algo cycles</td>
              </tr>
              <tr>
                <td><code>track-active-portfolio-1m</code></td>
                <td><code>app.workers.portfolio_tasks.track_active_portfolios</code></td>
                <td>Every 60 seconds</td>
                <td>Captures 1-minute intraday MTM snapshots for active Delta portfolios</td>
              </tr>
              <tr>
                <td>On-demand</td>
                <td><code>app.workers.backtest_tasks.*</code></td>
                <td>Queued</td>
                <td>Executes Strategy Backtest replays, Parameter Optimization sweeps &amp; `.csv.gz` exports</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <SectionHeading
          title="DuckDB Historical Archives"
          description="Read-only historical tick and 1-minute candle coverage used by Strategy Backtest and Parameter Optimization."
        />
        {completeness.isPending ? (
          <DataState kind="loading" title="Loading DuckDB archive metadata…" />
        ) : completeness.isError ? (
          <DataError error={completeness.error} retry={() => void completeness.refetch()} title="Could not load archive metadata" />
        ) : completeness.data ? (
          <dl className="kpis">
            <div>
              <dt>Delta Option Ticks</dt>
              <dd>
                {(completeness.data.delta_ticks / 1e6).toFixed(2)}M
                <small>{completeness.data.start_date} → {completeness.data.end_date}</small>
              </dd>
            </div>
            <div>
              <dt>Deribit Option Ticks</dt>
              <dd>
                {((completeness.data.deribit_daily_ticks ?? 0) / 1e6).toFixed(2)}M
                <small>{completeness.data.days_deribit_ticks ?? 0} daily sessions (13:30 IST exp)</small>
              </dd>
            </div>
            <div>
              <dt>Covered Trading Days</dt>
              <dd>
                {completeness.data.total_covered_days.toLocaleString()}
                <small>{completeness.data.days_full_ticks} full ticks · {completeness.data.days_hybrid + completeness.data.days_candles_1m} candle/hybrid</small>
              </dd>
            </div>
            <div>
              <dt>Portfolio Protection</dt>
              <dd className={user?.balance_protection_enabled ? "gain" : ""}>
                <Icon name="shield" width="16" height="16" /> {user?.balance_protection_enabled ? "Armed" : "Off"}
                <small>
                  {user?.balance_protection_enabled
                    ? `Max -$${user.balance_protection_max_loss_usd || "50"}${user.balance_protection_trailing_enabled ? ` · Trail +$${user.balance_protection_trail_activation_usd || "15"}` : ""}`
                    : "Enable in Settings"}
                </small>
              </dd>
            </div>
          </dl>
        ) : null}
      </section>
    </div>
  );
}
