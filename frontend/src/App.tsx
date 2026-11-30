import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getSession, logoutSession } from "./api/authApi";
import { saveAuthToken, storedToken } from "./api/axios";
import { archiveCompleteness } from "./api/backtestApi";
import type { AutomationSeed, BacktestMode, ReplaySeed } from "./navigation";
import { Icon } from "./components/ui/Icon";
import { displayDate } from "./components/forms/backtestDate";
import { ProfileSettingsModal, type ProfileModalSection } from "./components/modals/ProfileModals";
import { DataState, Notice, requestError } from "./components/ui/Workspace";
import AuthPage, { GoogleCallbackPage } from "./pages/AuthPage";

const Backtesting = lazy(() => import("./pages/Backtesting"));
const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const AlgoTradePage = lazy(() => import("./pages/AlgoTradePage"));
const PortfolioPage = lazy(() => import("./pages/PortfolioPage"));
const ProfilePage = lazy(() => import("./pages/ProfilePage"));

type Theme = "dark" | "light" | "system";
const themes: Theme[] = ["dark", "light", "system"];
const themeIcons = { system: "screen", light: "sun", dark: "moon" } as const;

function preference(): Theme {
  const value = document.documentElement.dataset.theme;
  return value === "dark" || value === "light" || value === "system" ? value : "dark";
}

function applyColor(theme: Theme) {
  document.documentElement.dataset.color = theme === "system"
    ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
    : theme;
}

export default function App() {
  const [theme, setTheme] = useState<Theme>(preference);
  const [showCoverage, setShowCoverage] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [profileModal, setProfileModal] = useState<ProfileModalSection | null>(null);
  const [sessionVersion, setSessionVersion] = useState(0);
  const [hasToken, setHasToken] = useState(() => Boolean(storedToken()));
  const [replaySeed, setReplaySeed] = useState<ReplaySeed | null>(null);
  const [automationSeed, setAutomationSeed] = useState<AutomationSeed | null>(null);
  const main = useRef<HTMLElement>(null);
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const cache = useQueryClient();
  const location = useLocation();
  const nextTheme = themes[(themes.indexOf(theme) + 1) % themes.length];

  const isDashboardRoute = location.pathname === "/" || location.pathname === "/dashboard";
  const isAlgoRoute = location.pathname === "/algo-trade";
  const isAutomationRoute =
    location.pathname === "/automation" ||
    new URLSearchParams(location.search).get("strategy") === "automations" ||
    new URLSearchParams(location.search).get("mode") === "automation";
  const isBacktestRoute = location.pathname === "/backtesting" || isAutomationRoute;
  const isPortfolioRoute = location.pathname.startsWith("/portfolio");
  const isProfileRoute = location.pathname === "/profile";
  const isGoogleCallback = location.pathname === "/auth/google/callback";
  const activeMode: BacktestMode = isAutomationRoute ? "automation" : "manual";

  const portfolioTab =
    location.pathname === "/portfolio/active"
      ? "active"
      : location.pathname === "/portfolio/history"
        ? "history"
        : location.pathname === "/portfolio/chain"
          ? "chain"
          : "overview";

  const session = useQuery({
    queryKey: ["session-status", sessionVersion],
    queryFn: getSession,
    enabled: hasToken,
    retry: false,
  });
  const authenticated = Boolean(hasToken && session.data);
  const user = session.data?.user ?? null;

  const completeness = useQuery({
    queryKey: ["archive-completeness", sessionVersion],
    queryFn: archiveCompleteness,
    enabled: authenticated,
    retry: 1,
    staleTime: 60_000,
  });

  useEffect(() => {
    const title = isDashboardRoute
      ? "Dashboard"
      : isAlgoRoute
        ? "Algo Trade"
        : isPortfolioRoute
          ? "Portfolio & Trading"
          : isProfileRoute
            ? "Profile & API Keys"
            : activeMode === "automation"
              ? "Backtest Automation"
              : "Manual Backtest";
    document.title = `${title} · Delta Research Terminal`;
  }, [activeMode, isAlgoRoute, isDashboardRoute, isPortfolioRoute, isProfileRoute]);

  useEffect(() => {
    const system = matchMedia("(prefers-color-scheme: dark)");
    function refresh() { applyColor(theme); }
    system.addEventListener("change", refresh);
    return () => system.removeEventListener("change", refresh);
  }, [theme]);

  useEffect(() => {
    if (!profileMenuOpen) return;
    function onDocClick(e: MouseEvent) {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setProfileMenuOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [profileMenuOpen]);

  function chooseTheme(value: Theme) {
    setTheme(value);
    document.documentElement.dataset.theme = value;
    applyColor(value);
    try { localStorage.setItem("delta-theme", value); } catch { /* storage unavailable */ }
  }

  function refreshAuth() {
    cache.clear();
    setSessionVersion((v) => v + 1);
    setHasToken(Boolean(storedToken()));
  }

  async function handleSignOut() {
    try {
      await logoutSession();
    } catch {
      // clear local token regardless
    }
    saveAuthToken("");
    refreshAuth();
  }

  // Handle Google OAuth callback before checking auth gate
  if (isGoogleCallback) {
    return (
      <main className="page">
        <GoogleCallbackPage onAuthenticated={refreshAuth} />
      </main>
    );
  }

  // Clear invalid/expired stored token cleanly and return to login screen
  if (!hasToken || session.isError) {
    if (hasToken && session.isError) {
      saveAuthToken("");
    }
    return (
      <>
        <header className="topbar">
          <div className="brand">
            <Icon name="brand" width="20" height="20" />
            <span>Delta Research</span>
          </div>
          <div className="topbar-end">
            <button
              type="button"
              className="icon-button"
              onClick={() => chooseTheme(nextTheme)}
              aria-label={`Color theme: ${theme}. Switch to ${nextTheme}.`}
              title={`Theme: ${theme}`}
            >
              <Icon name={themeIcons[theme]} width="18" height="18" />
            </button>
          </div>
        </header>
        <main className="page">
          <AuthPage onAuthenticated={refreshAuth} />
        </main>
        <footer className="app-footer">
          Made with ❤️ by <strong>AmiT</strong> under guidance of <strong>Sandeep</strong>
        </footer>
      </>
    );
  }

  if (session.isPending) {
    return (
      <main className="page">
        <DataState kind="loading" title="Restoring your session…" />
      </main>
    );
  }

  const workspaceProps = {
    mode: activeMode,
    operator: authenticated,
    user,
    completeness: completeness.data,
    completenessError: authenticated && completeness.isError,
    onRetryCompleteness: () => void completeness.refetch(),
    replaySeed,
    automationSeed,
    onSeedReplay: setReplaySeed,
    onSeedAutomation: setAutomationSeed,
    onOpenKeys: () => setProfileModal("keys"),
  };

  return (
    <>
      <a className="skip-link" href="#workspace">Skip to content</a>
      <header className="topbar">
        <Link className="brand" to="/">
          <Icon name="brand" width="20" height="20" />
          <span>Delta Research</span>
        </Link>

        <nav className="nav" aria-label="Workspace modules">
          <Link to="/" aria-current={isDashboardRoute ? "page" : undefined}>
            Dashboard
          </Link>
          <Link to="/backtesting" aria-current={isBacktestRoute && activeMode === "manual" ? "page" : undefined}>
            Manual Backtest
          </Link>
          <Link to="/automation" aria-current={isBacktestRoute && activeMode === "automation" ? "page" : undefined}>
            Backtest Automation
          </Link>
          <Link to="/algo-trade" aria-current={isAlgoRoute ? "page" : undefined}>
            Algo Trade
          </Link>
          <Link to="/portfolio" aria-current={isPortfolioRoute ? "page" : undefined}>
            Portfolio &amp; Trading
          </Link>
        </nav>

        <div className="topbar-end">
          <button
            type="button"
            className="secondary pill-btn"
            onClick={() => setShowCoverage(true)}
            title="Inspect 7-year combined Deribit + Delta archive completeness"
          >
            <Icon name="database" width="15" height="15" />
            <span>
              {completeness.data
                ? `${completeness.data.total_covered_days.toLocaleString()} Days · ${(
                    ((completeness.data.delta_ticks + (completeness.data.deribit_daily_ticks ?? 0)) / 1e6)
                  ).toFixed(1)}M Ticks`
                : "Data Completeness"}
            </span>
          </button>

          <button
            type="button"
            className="icon-button"
            onClick={() => chooseTheme(nextTheme)}
            aria-label={`Color theme: ${theme}. Switch to ${nextTheme}.`}
            title={`Theme: ${theme}`}
          >
            <Icon name={themeIcons[theme]} width="18" height="18" />
          </button>

          <div className="profile-menu-wrap" ref={profileMenuRef}>
            <button
              type="button"
              className="profile-trigger"
              aria-haspopup="menu"
              aria-expanded={profileMenuOpen}
              aria-label="Account and API key settings"
              onClick={() => setProfileMenuOpen((open) => !open)}
            >
              {user?.avatar_url ? (
                <img src={user.avatar_url} alt="" className="profile-avatar" />
              ) : (
                <span className="profile-avatar profile-avatar-fallback" aria-hidden="true">
                  {(user?.name || (session.data?.is_operator ? "OP" : "U")).slice(0, 2).toUpperCase()}
                </span>
              )}
              <span className="profile-trigger-name">
                {user?.name || (session.data?.is_operator ? "Operator" : "Account")}
              </span>
              <Icon name="chevronDown" width="14" height="14" />
            </button>

            {profileMenuOpen && (
              <div className="profile-dropdown" role="menu" aria-label="Account menu">
                <div className="profile-drop-head">
                  <strong>{user?.name || "Workspace Operator"}</strong>
                  <span>{user?.email || (session.data?.is_operator ? "Headless Operator Session" : "")}</span>
                  <div className="profile-drop-badges">
                    <span className={user?.delta_configured ? "pill pill-gain" : "pill"}>
                      {user?.delta_configured ? `Delta · ${user.delta_key_hint}` : "No Delta Key"}
                    </span>
                    {user?.preferred_currency && <span className="pill">{user.preferred_currency}</span>}
                  </div>
                </div>
                <button
                  type="button"
                  className="profile-drop-item"
                  role="menuitem"
                  onClick={() => { setProfileMenuOpen(false); setProfileModal("profile"); }}
                >
                  <Icon name="user" width="15" height="15" />
                  <span>Profile &amp; Trading Defaults</span>
                </button>
                <button
                  type="button"
                  className="profile-drop-item"
                  role="menuitem"
                  onClick={() => { setProfileMenuOpen(false); setProfileModal("keys"); }}
                >
                  <Icon name="key" width="15" height="15" />
                  <span>API Keys &amp; Operator Token</span>
                </button>
                <div className="profile-drop-sep" />
                <button
                  type="button"
                  className="profile-drop-item is-danger"
                  role="menuitem"
                  onClick={() => { setProfileMenuOpen(false); void handleSignOut(); }}
                >
                  <Icon name="logout" width="15" height="15" />
                  <span>Sign Out</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <main id="workspace" className="page" tabIndex={-1} ref={main}>
        <Suspense fallback={<DataState kind="loading" title="Loading workspace module…" />}>
          <Routes>
            <Route path="/" element={<DashboardPage onOpenKeys={() => setProfileModal("keys")} />} />
            <Route path="/dashboard" element={<DashboardPage onOpenKeys={() => setProfileModal("keys")} />} />
            <Route path="/backtesting" element={<Backtesting {...workspaceProps} />} />
            <Route path="/automation" element={<Backtesting {...workspaceProps} mode="automation" />} />
            <Route path="/algo-trade" element={<AlgoTradePage onOpenKeys={() => setProfileModal("keys")} />} />
            <Route path="/portfolio" element={<PortfolioPage tab={portfolioTab} user={user} onSeedReplay={setReplaySeed} onOpenKeys={() => setProfileModal("keys")} />} />
            <Route path="/portfolio/active" element={<PortfolioPage tab="active" user={user} onSeedReplay={setReplaySeed} onOpenKeys={() => setProfileModal("keys")} />} />
            <Route path="/portfolio/history" element={<PortfolioPage tab="history" user={user} onSeedReplay={setReplaySeed} onOpenKeys={() => setProfileModal("keys")} />} />
            <Route path="/portfolio/chain" element={<PortfolioPage tab="chain" user={user} onSeedReplay={setReplaySeed} onOpenKeys={() => setProfileModal("keys")} />} />
            <Route path="/profile" element={<ProfilePage onProfileUpdated={() => void session.refetch()} />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </main>

      <footer className="app-footer">
        Made with ❤️ by <strong>AmiT</strong> under guidance of <strong>Sandeep</strong>
      </footer>

      {profileModal && (
        <ProfileSettingsModal
          section={profileModal}
          onChangeSection={setProfileModal}
          onClose={() => setProfileModal(null)}
          onProfileUpdated={() => void session.refetch()}
        />
      )}

      {showCoverage && (
        <div className="modal-backdrop" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) setShowCoverage(false); }}>
          <section className="panel modal-dialog" role="dialog" aria-modal="true" aria-labelledby="cov-title">
            <div className="panel-head">
              <div>
                <h2 id="cov-title">Combined Offline Archive Completeness</h2>
                <p>Verified daily-expiry BTC options data from 04-Feb-2020 through 28-Nov-2026.</p>
              </div>
              <button type="button" className="icon-button" aria-label="Close" onClick={() => setShowCoverage(false)}>
                <Icon name="close" width="18" height="18" />
              </button>
            </div>
            {completeness.data ? (
              <div className="stack">
                <dl className="kpis">
                  <div>
                    <dt>Deribit 2020–23 Daily</dt>
                    <dd>{(completeness.data.deribit_daily_ticks ?? 0).toLocaleString()}<small>USD-converted · {completeness.data.days_deribit_ticks ?? 0} days (13:30 IST exp)</small></dd>
                  </div>
                  <div>
                    <dt>Delta India Options</dt>
                    <dd>{completeness.data.delta_ticks.toLocaleString()}<small>{completeness.data.days_full_ticks} full days (17:30 IST exp)</small></dd>
                  </div>
                  <div>
                    <dt>Delta 1m Candles</dt>
                    <dd>{completeness.data.delta_option_1m_bars.toLocaleString()}<small>{completeness.data.days_hybrid + completeness.data.days_candles_1m} hybrid/candle days</small></dd>
                  </div>
                  <div>
                    <dt>Spot Index 1m Bars</dt>
                    <dd>{(completeness.data.delta_index_1m_bars + (completeness.data.deribit_index_1m_bars ?? 0)).toLocaleString()}<small>.DEXBTUSD + Deribit index</small></dd>
                  </div>
                </dl>
                <Notice kind="info">
                  Combined daily-expiry replay spans <strong>{displayDate(completeness.data.start_date)}</strong> → <strong>{displayDate(completeness.data.end_date)}</strong> ({completeness.data.total_covered_days.toLocaleString()} daily sessions). Pre-2020 weekly-only data is excluded, and each venue uses its real settlement clock (13:30 IST Deribit / 17:30 IST Delta).
                </Notice>
              </div>
            ) : completeness.isError ? (
              <Notice kind="error">
                {requestError(completeness.error, "Could not load archive completeness.")}{" "}
                <button type="button" className="link" onClick={() => void completeness.refetch()}>
                  Retry
                </button>
              </Notice>
            ) : (
              <DataState kind="loading" title="Loading archive completeness…" />
            )}
          </section>
        </div>
      )}
    </>
  );
}
