import { Link } from "react-router-dom";
import { PipelineScene } from "../components/visuals/PipelineScene";
import { useState } from "react";
import { WorkspaceViews } from "../components/ui/WorkspaceViews";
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
  const [view, setView] = useState<"services" | "archive" | "workers">("services");
  const health = useQuery({
    queryKey: ["system-health"],
    queryFn: async () => (await axios.get<{ status: string }>("/health")).data,
    refetchInterval: 30_000,
  });

  const completeness = useQuery({
    queryKey: ["archive-completeness"],
    queryFn: archiveCompleteness,
    staleTime: 300_000,
  });

  return (
    <div className="stack">
      <div className="mode-bar">
        <div>
          <h1>System Health Center</h1>
          <p className="hint">
            Check service availability, exchange credentials, archive coverage, and worker schedules.
          </p>
        </div>
      </div>

      <WorkspaceViews label="System diagnostics" value={view} onChange={setView}
        options={[{ value: "services", label: "Connections" }, { value: "archive", label: "Market archive" }, { value: "workers", label: "Worker schedules" }]} />
      {view === "services" && (
        <PipelineScene title="Service map" description="Each node is one connection the workspace depends on. Light flows up to the furthest connection that is working."
          nodes={[
            { label: "API backend", state: health.isPending ? "active" : health.data?.status === "ok" ? "done" : "error",
              detail: health.isPending ? "checking" : health.data?.status === "ok" ? "healthy" : "unreachable" },
            { label: "Delta Exchange", state: user?.delta_configured ? "done" : "idle", detail: user?.delta_configured ? "key saved" : "not configured" },
            { label: `${execution.toUpperCase()} execution`, state: execution === "live" ? "active" : "done", detail: execution === "live" ? "live orders on" : "no live orders" },
            { label: "NVIDIA NIM AI", state: user?.nvidia_nim_configured ? "done" : "idle", detail: user?.nvidia_nim_configured ? "key saved" : "not configured" },
          ]} />
      )}
      {view === "services" && <section className="panel">
        <SectionHeading
          title="Core Services & Connectivity"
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
              {user?.delta_configured ? "Key saved" : "Not Configured"}
              <small><Link to="/profile?section=delta">{user?.delta_key_hint ?? "Configure exchange"}</Link></small>
            </dd>
          </div>
          <div>
            <dt>NVIDIA NIM AI</dt>
            <dd className={user?.nvidia_nim_configured ? "gain" : ""}>
              {user?.nvidia_nim_configured ? "Key saved" : "Not Configured"}
              <small><Link to="/profile?section=ai">{user?.nvidia_nim_model ?? "Configure AI"}</Link></small>
            </dd>
          </div>
        </dl>
      </section>}

      {view === "archive" && <section className="panel">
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
              <dt>Option Records</dt>
              <dd>
                {(
                  (completeness.data.total_option_records ??
                    (completeness.data.delta_ticks ?? 0) +
                      (completeness.data.deribit_daily_ticks ?? 0) +
                      (completeness.data.delta_option_1m_bars ?? 0)) / 1e6
                ).toFixed(2)}M
                <small>{completeness.data.start_date} → {completeness.data.end_date}</small>
              </dd>
            </div>
            <div>
              <dt>Spot Index 1m Bars</dt>
              <dd>
                {(
                  (completeness.data.total_index_bars ??
                    (completeness.data.delta_index_1m_bars ?? 0) + (completeness.data.deribit_index_1m_bars ?? 0)) / 1e6
                ).toFixed(2)}M
                <small>Continuous 1-minute spot history</small>
              </dd>
            </div>
            <div>
              <dt>Covered Trading Days</dt>
              <dd>
                {completeness.data.total_covered_days.toLocaleString()}
                <small>Unified daily expiry coverage</small>
              </dd>
            </div>
            <div>
              <dt>Portfolio Protection</dt>
              <dd className={user?.balance_protection_enabled ? "gain" : ""}>
                <Icon name="shield" width="16" height="16" /> {user?.balance_protection_enabled ? "Armed" : "Off"}
                <small>
                  {user?.balance_protection_enabled
                    ? `Max ${user.balance_protection_max_loss_unit === "percent" ? `-${user.balance_protection_max_loss_usd || "10"}% Day` : `-$${user.balance_protection_max_loss_usd || "50"}`}${user.balance_protection_trailing_enabled ? ` · Trail +$${user.balance_protection_trail_activation_usd || "15"}` : ""}`
                    : "Enable in Settings"}
                </small>
              </dd>
            </div>
          </dl>
        ) : null}
      </section>}

      {view === "workers" && <section className="panel">
        <SectionHeading
          title="Configured worker schedules"
          description="Configured intervals are shown below. Worker heartbeat telemetry is unavailable here."
        />
        <div className="scroll" tabIndex={0} role="region" aria-label="Worker schedule table">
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
                <td><code>protection</code> service</td>
                <td><code>app.workers.protection_loop</code></td>
                <td>Every 250 ms</td>
                <td>Portfolio hard loss (net exit P&amp;L from the live order book), breakeven &amp; trailing floors</td>
              </tr>
              <tr>
                <td><code>run-active-algos-1s</code></td>
                <td><code>app.workers.portfolio_tasks.run_active_algos</code></td>
                <td>Every second</td>
                <td>Algo entries in their window and SL / TP / trailing / scheduled exits for open cycles</td>
              </tr>
              <tr>
                <td><code>send-scheduled-digests-1m</code></td>
                <td><code>app.workers.portfolio_tasks.send_scheduled_digests</code></td>
                <td>Every 60 seconds</td>
                <td>AI account digest emails when each user's interval has elapsed</td>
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
      </section>}
    </div>
  );
}
