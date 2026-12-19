import { Link } from "react-router-dom";
import { useState } from "react";
import { WorkspaceViews } from "../components/ui/WorkspaceViews";
import { useQuery } from "@tanstack/react-query";
import axios from "axios";
import { HAS_ALGO, HAS_BACKTEST } from "../appMode";
import { archiveCompleteness } from "../api/backtestApi";
import type { UserProfile } from "../api/authApi";
import { DataError, DataState } from "../components/ui/Workspace";
import { Icon } from "../components/ui/Icon";
import { Bento, HeroCard, KpiCard, PageHero, Panel, Pill, Row, Rows, SegBar, todayLine, type Tone } from "../design/Glass";
import "../design/pages/health.css";

const WORKERS = [
  ...(HAS_ALGO
    ? [
        { name: "protection service", task: "app.workers.protection_loop", cadence: "200 ms", unit: "loop", purpose: "Portfolio hard loss (net exit P&L from the live order book), breakeven & trailing floors" },
        { name: "run-active-algos", task: "app.workers.algo_loop", cadence: "250–500 ms", unit: "WS event loop", purpose: "Algo entries in their window and SL / TP / trailing / scheduled exits for open cycles" },
        { name: "send-scheduled-digests-1m", task: "app.workers.portfolio_loop", cadence: "60 s", unit: "every minute", purpose: "AI account digest emails when each user's interval has elapsed" },
        { name: "track-active-portfolio-1m", task: "app.workers.portfolio_loop", cadence: "60 s", unit: "every minute", purpose: "Captures 1-minute intraday MTM snapshots for active Delta portfolios" },
      ]
    : []),
  ...(HAS_BACKTEST
    ? [
        { name: "On-demand", task: "app.workers.backtest_tasks.*", cadence: "Queued", unit: "on demand", purpose: "Executes Strategy Backtest replays, Parameter Optimization sweeps & .csv.gz exports" },
      ]
    : []),
];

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
    enabled: HAS_BACKTEST,
    staleTime: 300_000,
  });

  const apiOk = health.data?.status === "ok";
  const apiTone: Tone = health.isPending ? "warn" : apiOk ? "gain" : "loss";
  const apiLabel = health.isPending ? "Checking…" : apiOk ? "Healthy" : "Unreachable";
  const ready = [apiOk, Boolean(user?.delta_configured), Boolean(user?.nvidia_nim_configured)].filter(Boolean).length;
  const probed = health.dataUpdatedAt || health.errorUpdatedAt;
  const lastProbe = probed ? new Date(probed).toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—";
  const isLive = execution === "live";
  const execLabel = (execution.charAt(0).toUpperCase() + execution.slice(1).toLowerCase()).replace(/_/g, " ");
  const c = completeness.data;
  const keyPill = (configured: boolean | undefined) => (
    <Pill tone={configured ? "gain" : "neutral"}>{configured ? "Key saved" : "Not configured"}</Pill>
  );

  return (
    <div className="g-page health-page">
      <PageHero
        kicker={<>{todayLine()} · Services, credentials, archives and workers</>}
        title="System health"
        subtitle="Check service availability, exchange credentials, archive coverage, and worker schedules."
        actions={
          <WorkspaceViews label="System diagnostics" value={view} onChange={setView}
            options={[
              { value: "services", label: "Connections" },
              ...(HAS_BACKTEST ? [{ value: "archive" as const, label: "Market archive" }] : []),
              { value: "workers", label: "Worker schedules" },
            ]} />
        }
        strip={[
          { ring: ready / 3, label: "Connections ready", value: <>{ready}<small>/3</small></> },
          { icon: "zap", label: "Execution", value: execLabel },
          { icon: "shield", label: "Protection", value: user?.balance_protection_enabled ? "Armed" : "Off" },
        ]}
        aside={
          <HeroCard
            live={apiOk}
            label="Overall status"
            tag="API"
            value={health.isPending ? "Checking" : apiOk ? "Operational" : "Down"}
            delta={<Pill tone={apiTone}>Backend {apiLabel.toLowerCase()}</Pill>}
            foot={<>Last probe {lastProbe} IST · every 30 s</>}
          />
        }
      />


      {view === "services" && (
        <Panel id="health-services" title="Core services & connectivity" subtitle="Live health probes and account integration status (credentials are never exposed)">
          <Rows label="Core services">
            <Row lead={<span className="g-chip-icon" aria-hidden="true"><Icon name="server" width="15" height="15" /></span>}
              title="FastAPI backend" meta={`/health probe · last seen ${lastProbe} IST`}>
              <Pill tone={apiTone}>{apiLabel}</Pill>
            </Row>
            <Row lead={<span className="g-chip-icon" aria-hidden="true"><Icon name="zap" width="15" height="15" /></span>}
              title="Execution mode" meta="Global workspace context">
              <Pill tone={isLive ? "warn" : "gain"}>{isLive ? "Live orders on" : execLabel}</Pill>
            </Row>
            <Row to="/profile?section=delta" lead={<span className="g-chip-icon" aria-hidden="true"><Icon name="key" width="15" height="15" /></span>}
              title="Delta Exchange API" meta={user?.delta_key_hint ?? "Configure exchange"}>
              {keyPill(user?.delta_configured)}
            </Row>
            <Row to="/profile?section=ai" lead={<span className="g-chip-icon" aria-hidden="true"><Icon name="sparkles" width="15" height="15" /></span>}
              title="NVIDIA NIM AI" meta={user?.nvidia_nim_model ?? "Configure AI"}>
              {keyPill(user?.nvidia_nim_configured)}
            </Row>
          </Rows>
        </Panel>
      )}

      {view === "archive" && (
        completeness.isPending ? (
          <DataState kind="loading" title="Loading DuckDB archive metadata…" />
        ) : completeness.isError ? (
          <DataError error={completeness.error} retry={() => void completeness.refetch()} title="Could not load archive metadata" />
        ) : c ? (
          <Bento cols="repeat(4, minmax(0, 1fr))">
            <KpiCard
              title="Option records"
              icon="database"
              value={`${((c.total_option_records ?? (c.delta_ticks ?? 0) + (c.deribit_daily_ticks ?? 0) + (c.delta_option_1m_bars ?? 0)) / 1e6).toFixed(2)}M`}
              foot={`DuckDB archive · ${c.start_date} → ${c.end_date}`}
            />
            <KpiCard
              title="Spot index 1m bars"
              icon="trendUp"
              value={`${((c.total_index_bars ?? (c.delta_index_1m_bars ?? 0) + (c.deribit_index_1m_bars ?? 0)) / 1e6).toFixed(2)}M`}
              foot="Continuous 1-minute spot history"
            />
            <KpiCard
              title="Covered trading days"
              icon="calendar"
              viz={c.days_full_ticks != null && c.total_covered_days ? (
                <SegBar value={c.days_full_ticks / c.total_covered_days} label="Share of days with full tick data" />
              ) : undefined}
              value={c.total_covered_days.toLocaleString()}
              foot={c.days_full_ticks != null ? `${c.days_full_ticks.toLocaleString()} with full ticks` : "Unified daily expiry coverage"}
            />
            <KpiCard
              title="Portfolio protection"
              icon="shield"
              tone={user?.balance_protection_enabled ? "gain" : "neutral"}
              value={user?.balance_protection_enabled ? "Armed" : "Off"}
              foot={user?.balance_protection_enabled
                ? `Max ${user.balance_protection_max_loss_unit === "percent" ? `-${user.balance_protection_max_loss_usd || "10"}% Day` : `-$${user.balance_protection_max_loss_usd || "50"}`}${user.balance_protection_trailing_enabled ? ` · Trail +$${user.balance_protection_trail_activation_usd || "15"}` : ""}`
                : <Link to="/profile?section=protection">Enable in Settings</Link>}
            />
          </Bento>
        ) : null
      )}

      {view === "workers" && (
        <Panel id="health-workers" title="Configured worker schedules" subtitle="Configured intervals are shown below. Worker heartbeat telemetry is unavailable here.">
          <Rows label="Worker schedules">
            {WORKERS.map((w) => (
              <Row key={w.name}
                lead={<span className="g-time"><b>{w.cadence}</b><small>{w.unit}</small></span>}
                title={w.name}
                meta={<><code>{w.task}</code> · {w.purpose}</>}
              >
                <Pill tone="neutral">Configured</Pill>
              </Row>
            ))}
          </Rows>
        </Panel>
      )}
    </div>
  );
}
