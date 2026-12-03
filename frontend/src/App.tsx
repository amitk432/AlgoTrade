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
import { CommandPalette } from "./components/ui/CommandPalette";
import { DataState, Notice, requestError } from "./components/ui/Workspace";
import AuthPage, { GoogleCallbackPage } from "./pages/AuthPage";

const Backtesting = lazy(() => import("./pages/Backtesting"));
const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const AlgoTradePage = lazy(() => import("./pages/AlgoTradePage"));
const PortfolioPage = lazy(() => import("./pages/PortfolioPage"));
const ProfilePage = lazy(() => import("./pages/ProfilePage"));
const SystemHealthPage = lazy(() => import("./pages/SystemHealthPage"));
const StrategyComparePage = lazy(() => import("./pages/StrategyComparePage"));
const PortfolioRiskPage = lazy(() => import("./pages/PortfolioRiskPage"));
const DataExplorerPage = lazy(() => import("./pages/DataExplorerPage"));
const OptionBuyingPage = lazy(() => import("./pages/OptionBuyingPage"));
const QuantLabPage = lazy(() => import("./pages/QuantLabPage"));
const JournalPage = lazy(() => import("./pages/JournalPage"));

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
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try { return localStorage.getItem("delta-sidebar-collapsed") === "1"; } catch { return false; }
  });
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [profileModal, setProfileModal] = useState<ProfileModalSection | null>(null);
  const [sessionVersion, setSessionVersion] = useState(0);
  const [hasToken, setHasToken] = useState(() => Boolean(storedToken()));
  const [replaySeed, setReplaySeed] = useState<ReplaySeed | null>(null);
  const [automationSeed, setAutomationSeed] = useState<AutomationSeed | null>(null);
  const main = useRef<HTMLElement>(null);
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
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
  const isGoogleCallback =
    location.pathname === "/auth/google/callback" ||
    new URLSearchParams(location.search).has("code") ||
    /(?:^|[#&])(?:access_token|error)=/.test(location.hash);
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
    function onGlobalKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    }
    window.addEventListener("keydown", onGlobalKey);
    return () => window.removeEventListener("keydown", onGlobalKey);
  }, []);

  useEffect(() => {
    if (!profileMenuOpen) return;
    function onDocClick(e: MouseEvent) {
      const target = e.target as Element | null;
      if (target?.closest?.(".cselect-portal")) return;
      if (profileMenuRef.current && !profileMenuRef.current.contains(target)) {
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

  useEffect(() => {
    if (!notifOpen) return;
    function onDocClick(e: MouseEvent) {
      const target = e.target as Element | null;
      if (target?.closest?.(".cselect-portal")) return;
      if (notifRef.current && !notifRef.current.contains(target)) {
        setNotifOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setNotifOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [notifOpen]);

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
    onOpenKeys: () => setProfileModal("delta"),
  };

  function toggleSidebar() {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try { localStorage.setItem("delta-sidebar-collapsed", next ? "1" : "0"); } catch {}
      return next;
    });
  }

  const notifications = [
    ...(user?.balance_protection_locked_floor_usd != null
      ? [{
          id: "prot-floor-lock",
          title: (user.balance_protection_peak_pnl_usd ?? 0) >= Number(user.balance_protection_trail_activation_usd || 20) && user.balance_protection_trailing_enabled
            ? "Trailing SL Active"
            : "Breakeven Floor Locked",
          detail: `Peak +$${(user.balance_protection_peak_pnl_usd ?? 0).toFixed(2)} · Locked Floor +$${user.balance_protection_locked_floor_usd.toFixed(2)}`,
          time: "Live lock",
        }]
      : []),
    ...(user?.balance_protection_last_triggered_at
      ? [{
          id: "prot-trigger",
          title: "Portfolio Protection Triggered",
          detail: user.balance_protection_last_reason || "Positions closed by protection rule.",
          time: new Date(user.balance_protection_last_triggered_at).toLocaleString(),
        }]
      : []),
    {
      id: "prot-status",
      title: user?.balance_protection_enabled || user?.balance_protection_breakeven_enabled || user?.balance_protection_trailing_enabled
        ? "Portfolio Protection Armed"
        : "Portfolio Protection Off",
      detail: user?.balance_protection_enabled || user?.balance_protection_breakeven_enabled || user?.balance_protection_trailing_enabled
        ? [
            user?.balance_protection_enabled ? `Max loss -$${user.balance_protection_max_loss_usd || "50"}` : null,
            user?.balance_protection_breakeven_enabled
              ? `BE ${
                  user?.balance_protection_breakeven_unit === "percent"
                    ? `${user.balance_protection_breakeven_activation_usd || "10"}% of TP`
                    : user?.balance_protection_breakeven_unit === "percent_sl"
                      ? `${user.balance_protection_breakeven_activation_usd || "10"}% of SL`
                      : `+$${user.balance_protection_breakeven_activation_usd || "10"}`
                }`
              : null,
            user?.balance_protection_trailing_enabled
              ? `Trail ${
                  user?.balance_protection_trail_activate_unit === "percent"
                    ? `${user.balance_protection_trail_activation_usd || "20"}% of TP`
                    : user?.balance_protection_trail_activate_unit === "percent_sl"
                      ? `${user.balance_protection_trail_activation_usd || "20"}% of SL`
                      : `+$${user.balance_protection_trail_activation_usd || "20"}`
                }`
              : null,
          ]
            .filter(Boolean)
            .join(" · ")
        : "Configure hard loss, breakeven & trailing SL in Settings.",
      time: "3s monitor",
    },
    {
      id: "delta-conn",
      title: user?.delta_configured ? "Delta Exchange Connected" : "Delta Exchange Not Connected",
      detail: user?.delta_configured
        ? `Key ${user.delta_key_hint ?? "active"} ready for live sync & orders.`
        : "Add your Delta Exchange India API key in Settings.",
      time: "Exchange",
    },
  ];

  const isLiveExecution = (session.data?.execution || "").toLowerCase() === "live" && Boolean(user?.delta_configured);

  return (
    <div className={sidebarCollapsed ? "app-shell is-collapsed" : "app-shell"}>
      <a className="skip-link" href="#workspace">Skip to content</a>

      {mobileNavOpen && (
        <div className="sidebar-backdrop" role="presentation" onClick={() => setMobileNavOpen(false)} />
      )}

      <aside className={mobileNavOpen ? "sidebar is-mobile-open" : "sidebar"} aria-label="Primary navigation">
        <button
          type="button"
          className="icon-button sidebar-toggle"
          onClick={toggleSidebar}
          aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          <Icon name={sidebarCollapsed ? "chevronRight" : "chevronLeft"} width="14" height="14" />
        </button>

        <nav className="sidebar-groups" aria-label="Workspace modules">
          <div>
            <div className="sidebar-group-title">Overview</div>
            <div className="sidebar-list">
              <Link className="sidebar-link" to="/" title={sidebarCollapsed ? "Dashboard" : undefined} aria-current={isDashboardRoute ? "page" : undefined} onClick={() => setMobileNavOpen(false)}>
                <Icon name="grid" width="16" height="16" />
                <span>Dashboard</span>
              </Link>
            </div>
          </div>

          <div>
            <div className="sidebar-group-title">Research &amp; Backtesting</div>
            <div className="sidebar-list">
              <Link className="sidebar-link" to="/backtesting" title={sidebarCollapsed ? "Strategy Backtest" : undefined} aria-current={isBacktestRoute && activeMode === "manual" ? "page" : undefined} onClick={() => setMobileNavOpen(false)}>
                <Icon name="sliders" width="16" height="16" />
                <span>Strategy Backtest</span>
              </Link>
              <Link className="sidebar-link" to="/option-buying" title={sidebarCollapsed ? "Option Buying" : undefined} aria-current={location.pathname === "/option-buying" ? "page" : undefined} onClick={() => setMobileNavOpen(false)}>
                <Icon name="zap" width="16" height="16" />
                <span>Option Buying</span>
              </Link>
              <Link className="sidebar-link" to="/automation" title={sidebarCollapsed ? "Parameter Optimization" : undefined} aria-current={isBacktestRoute && activeMode === "automation" ? "page" : undefined} onClick={() => setMobileNavOpen(false)}>
                <Icon name="layers" width="16" height="16" />
                <span>Parameter Optimization</span>
              </Link>
              <Link className="sidebar-link" to="/compare" title={sidebarCollapsed ? "Strategy Comparison" : undefined} aria-current={location.pathname === "/compare" ? "page" : undefined} onClick={() => setMobileNavOpen(false)}>
                <Icon name="activity" width="16" height="16" />
                <span>Strategy Comparison</span>
              </Link>
              <Link className="sidebar-link" to="/quant-lab" title={sidebarCollapsed ? "Quant Lab" : undefined} aria-current={location.pathname === "/quant-lab" ? "page" : undefined} onClick={() => setMobileNavOpen(false)}>
                <Icon name="sliders" width="16" height="16" />
                <span>Quant Lab</span>
              </Link>
              <Link className="sidebar-link" to="/data-explorer" title={sidebarCollapsed ? "Data Explorer" : undefined} aria-current={location.pathname === "/data-explorer" ? "page" : undefined} onClick={() => setMobileNavOpen(false)}>
                <Icon name="database" width="16" height="16" />
                <span>Data Explorer</span>
              </Link>
            </div>
          </div>

          <div>
            <div className="sidebar-group-title">Algo Trading</div>
            <div className="sidebar-list">
              <Link className="sidebar-link" to="/algo-trade" title={sidebarCollapsed ? "Algo Trading" : undefined} aria-current={isAlgoRoute ? "page" : undefined} onClick={() => setMobileNavOpen(false)}>
                <Icon name="zap" width="16" height="16" />
                <span>Algo Trading</span>
              </Link>
            </div>
          </div>

          <div>
            <div className="sidebar-group-title">Portfolio</div>
            <div className="sidebar-list">
              <Link className="sidebar-link" to="/portfolio" title={sidebarCollapsed ? "Portfolio Overview" : undefined} aria-current={location.pathname === "/portfolio" ? "page" : undefined} onClick={() => setMobileNavOpen(false)}>
                <Icon name="portfolio" width="16" height="16" />
                <span>Portfolio Overview</span>
              </Link>
              <Link className="sidebar-link" to="/portfolio/active" title={sidebarCollapsed ? "Live Positions" : undefined} aria-current={location.pathname === "/portfolio/active" ? "page" : undefined} onClick={() => setMobileNavOpen(false)}>
                <Icon name="activity" width="16" height="16" />
                <span>Live Positions</span>
              </Link>
              <Link className="sidebar-link" to="/portfolio/history" title={sidebarCollapsed ? "Trade History" : undefined} aria-current={location.pathname === "/portfolio/history" ? "page" : undefined} onClick={() => setMobileNavOpen(false)}>
                <Icon name="history" width="16" height="16" />
                <span>Trade History</span>
              </Link>
              <Link className="sidebar-link" to="/portfolio/chain" title={sidebarCollapsed ? "Option Chain" : undefined} aria-current={location.pathname === "/portfolio/chain" ? "page" : undefined} onClick={() => setMobileNavOpen(false)}>
                <Icon name="search" width="16" height="16" />
                <span>Option Chain</span>
              </Link>
              <Link className="sidebar-link" to="/risk" title={sidebarCollapsed ? "Risk Center" : undefined} aria-current={location.pathname === "/risk" ? "page" : undefined} onClick={() => setMobileNavOpen(false)}>
                <Icon name="shield" width="16" height="16" />
                <span>Risk Center</span>
              </Link>
              <Link className="sidebar-link" to="/journal" title={sidebarCollapsed ? "Trading Journal" : undefined} aria-current={location.pathname === "/journal" ? "page" : undefined} onClick={() => setMobileNavOpen(false)}>
                <Icon name="edit" width="16" height="16" />
                <span>Trading Journal</span>
              </Link>
            </div>
          </div>

          <div>
            <div className="sidebar-group-title">Settings &amp; Ops</div>
            <div className="sidebar-list">
              <Link className="sidebar-link" to="/profile" title={sidebarCollapsed ? "Settings & Protection" : undefined} aria-current={isProfileRoute ? "page" : undefined} onClick={() => setMobileNavOpen(false)}>
                <Icon name="shield" width="16" height="16" />
                <span>Settings &amp; Protection</span>
              </Link>
              <Link className="sidebar-link" to="/system-health" title={sidebarCollapsed ? "System Health" : undefined} aria-current={location.pathname === "/system-health" ? "page" : undefined} onClick={() => setMobileNavOpen(false)}>
                <Icon name="server" width="16" height="16" />
                <span>System Health</span>
              </Link>
            </div>
          </div>
        </nav>
      </aside>

      <div className="app-main">
      <header className="topbar">
        <button
          type="button"
          className="icon-button mobile-menu-btn"
          aria-label="Open navigation menu"
          onClick={() => setMobileNavOpen((o) => !o)}
        >
          <Icon name="menu" width="18" height="18" />
        </button>

        <Link className="topbar-brand" to="/" onClick={() => setMobileNavOpen(false)}>
          <Icon name="brand" width="20" height="20" />
          <span>Delta Research</span>
        </Link>

        <div className="topbar-end">
          <button
            type="button"
            className="secondary pill-btn"
            onClick={() => setPaletteOpen(true)}
            title="Open Command Palette (Cmd+K / Ctrl+K)"
            aria-label="Open Command Palette"
          >
            <Icon name="search" width="14" height="14" />
            <span>⌘K</span>
          </button>
          <button
            type="button"
            className="secondary pill-btn"
            onClick={() => setShowCoverage(true)}
            title="Inspect combined Deribit + Delta archive completeness"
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

          <div className="notif-wrap" ref={notifRef}>
            <button
              type="button"
              className="icon-button"
              onClick={() => setNotifOpen((o) => !o)}
              aria-label="Notifications"
              title="Notifications & Protection Alerts"
            >
              <Icon name="bell" width="18" height="18" />
              {user?.balance_protection_last_triggered_at && <span className="notif-badge">1</span>}
            </button>
            {notifOpen && (
              <div className="notif-popover" role="region" aria-label="Notifications">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <strong style={{ fontSize: "var(--text-sm)" }}>Alerts &amp; Protection Status</strong>
                  <button type="button" className="icon-button" aria-label="Close notifications" onClick={() => setNotifOpen(false)}>
                    <Icon name="close" width="14" height="14" />
                  </button>
                </div>
                {notifications.map((n) => (
                  <div key={n.id} className="notif-item">
                    <div style={{ display: "flex", justifyContent: "space-between", gap: "8px" }}>
                      <strong>{n.title}</strong>
                      <span className="muted">{n.time}</span>
                    </div>
                    <span className="muted">{n.detail}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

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
                  onClick={() => { setProfileMenuOpen(false); setProfileModal("protection"); }}
                >
                  <Icon name="shield" width="15" height="15" />
                  <span>Portfolio Balance Protection</span>
                </button>
                <button
                  type="button"
                  className="profile-drop-item"
                  role="menuitem"
                  onClick={() => { setProfileMenuOpen(false); setProfileModal("delta"); }}
                >
                  <Icon name="key" width="15" height="15" />
                  <span>Delta Exchange API</span>
                </button>
                <button
                  type="button"
                  className="profile-drop-item"
                  role="menuitem"
                  onClick={() => { setProfileMenuOpen(false); setProfileModal("ai"); }}
                >
                  <Icon name="sparkles" width="15" height="15" />
                  <span>AI API Configs</span>
                </button>
                <button
                  type="button"
                  className="profile-drop-item"
                  role="menuitem"
                  onClick={() => { setProfileMenuOpen(false); setProfileModal("smtp"); }}
                >
                  <Icon name="bell" width="15" height="15" />
                  <span>SMTP &amp; Email Alerts</span>
                </button>
                <button
                  type="button"
                  className="profile-drop-item"
                  role="menuitem"
                  onClick={() => { setProfileMenuOpen(false); setProfileModal("security"); }}
                >
                  <Icon name="lock" width="15" height="15" />
                  <span>Security &amp; Operator</span>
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
            <Route path="/" element={<DashboardPage onOpenKeys={() => setProfileModal("delta")} />} />
            <Route path="/dashboard" element={<DashboardPage onOpenKeys={() => setProfileModal("delta")} />} />
            <Route path="/backtesting" element={<Backtesting {...workspaceProps} />} />
            <Route path="/option-buying" element={<OptionBuyingPage />} />
            <Route path="/automation" element={<Backtesting {...workspaceProps} mode="automation" />} />
            <Route path="/algo-trade" element={<AlgoTradePage onOpenKeys={() => setProfileModal("delta")} />} />
            <Route path="/portfolio" element={<PortfolioPage tab={portfolioTab} user={user} onSeedReplay={setReplaySeed} onOpenKeys={() => setProfileModal("delta")} />} />
            <Route path="/portfolio/active" element={<PortfolioPage tab="active" user={user} onSeedReplay={setReplaySeed} onOpenKeys={() => setProfileModal("delta")} />} />
            <Route path="/portfolio/history" element={<PortfolioPage tab="history" user={user} onSeedReplay={setReplaySeed} onOpenKeys={() => setProfileModal("delta")} />} />
            <Route path="/portfolio/chain" element={<PortfolioPage tab="chain" user={user} onSeedReplay={setReplaySeed} onOpenKeys={() => setProfileModal("delta")} />} />
            <Route path="/profile" element={<ProfilePage onProfileUpdated={() => void session.refetch()} />} />
            <Route path="/compare" element={<StrategyComparePage />} />
            <Route path="/quant-lab" element={<QuantLabPage />} />
            <Route path="/data-explorer" element={<DataExplorerPage />} />
            <Route path="/risk" element={<PortfolioRiskPage user={user} />} />
            <Route path="/journal" element={<JournalPage />} />
            <Route path="/system-health" element={<SystemHealthPage user={user} execution={session.data?.execution ?? "paper"} />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </main>
      </div>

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

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        extraCommands={[
          { id: "act-theme", label: `Switch Theme (next: ${nextTheme})`, group: "Actions", icon: themeIcons[nextTheme], action: () => chooseTheme(nextTheme) },
          { id: "act-sidebar", label: sidebarCollapsed ? "Expand Sidebar" : "Collapse Sidebar", group: "Actions", icon: sidebarCollapsed ? "chevronRight" : "chevronLeft", action: toggleSidebar },
          { id: "act-keys", label: "Manage API Keys", group: "Settings", icon: "key", action: () => setProfileModal("delta") },
        ]}
      />
    </div>
  );
}
