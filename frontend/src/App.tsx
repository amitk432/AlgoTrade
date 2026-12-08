import { useBalanceVisibility } from "./components/ui/BalanceVisibility";
import { useCallback, lazy, Suspense, useEffect, useRef, useState } from "react";
import { ThemeSwitch } from "./components/ui/ThemeSwitch";
import { TradingModeControl } from "./components/ui/TradingModeControl";
import { EmergencyStopControl } from "./components/ui/TradingModeControl";
import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getSession, logoutSession } from "./api/authApi";
import { saveAuthToken, storedToken } from "./api/axios";
import { archiveCompleteness } from "./api/backtestApi";
import type { ReplaySeed } from "./navigation";
import { Icon, type IconName } from "./components/ui/Icon";
import { displayDate } from "./components/forms/backtestDate";
import { ProfileSettingsModal, type ProfileModalSection } from "./components/modals/ProfileModals";
import { CommandPalette } from "./components/ui/CommandPalette";
import { MarketTicker } from "./components/ui/MarketTicker";
import { DataState, Notice, requestError, useDialogA11y } from "./components/ui/Workspace";
import { NavRail, BottomNav } from "./components/ui/NavRail";
import { Topbar } from "./components/ui/Topbar";
import { WorkspaceDock } from "./components/ui/WorkspaceDock";
import AuthPage, { GoogleCallbackPage } from "./pages/AuthPage";

const Backtesting = lazy(() => import("./pages/Backtesting"));
const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const AlgoTradePage = lazy(() => import("./pages/AlgoTradePage"));
const PortfolioPage = lazy(() => import("./pages/PortfolioPage"));
const ProfilePage = lazy(() => import("./pages/ProfilePage"));
const SystemHealthPage = lazy(() => import("./pages/SystemHealthPage"));
const PortfolioRiskPage = lazy(() => import("./pages/PortfolioRiskPage"));
const GoldPage = lazy(() => import("./pages/GoldPage"));

type NavItem = {
  to: string;
  label: string;
  icon: IconName;
  asset?: "btc" | "gold";
  match?: (path: string, search: URLSearchParams) => boolean;
};

const NAV: { title: string; items: NavItem[] }[] = [
  {
    title: "Overview",
    items: [
      { to: "/", label: "Terminal", icon: "grid", match: (p) => p === "/" || p === "/dashboard" },
    ],
  },
  {
    title: "Research",
    items: [
      {
        to: "/backtesting",
        label: "BTC Backtest",
        icon: "sliders",
        asset: "btc",
        match: (p, q) => p === "/backtesting" && q.get("asset") !== "gold" && q.get("asset") !== "gold-options",
      },
      {
        to: "/backtesting?asset=gold-options",
        label: "Gold Backtest",
        icon: "sliders",
        asset: "gold",
        match: (p, q) =>
          p === "/gold" ||
          p === "/gold/backtest" ||
          (p === "/backtesting" && (q.get("asset") === "gold" || q.get("asset") === "gold-options")),
      },
    ],
  },
  {
    title: "Trading",
    items: [
      {
        to: "/algo-trade?asset=btc",
        label: "BTC Algo",
        icon: "zap",
        asset: "btc",
        match: (p, q) => p === "/algo-trade" && q.get("asset") !== "gold",
      },
      {
        to: "/algo-trade?asset=gold",
        label: "Gold Algo",
        icon: "play",
        asset: "gold",
        match: (p, q) => p === "/algo-trade" && q.get("asset") === "gold",
      },
      { to: "/portfolio/active", label: "Positions", icon: "activity" },
    ],
  },
  {
    title: "Portfolio",
    items: [
      { to: "/portfolio", label: "Portfolio", icon: "portfolio", match: (p) => p === "/portfolio" },
      { to: "/portfolio/history", label: "History", icon: "history" },
      { to: "/risk", label: "Risk Center", icon: "shield" },
    ],
  },
  {
    title: "System",
    items: [
      { to: "/profile", label: "Settings", icon: "key" },
      { to: "/system-health", label: "Health", icon: "server" },
    ],
  },
];

const BOTTOM_NAV: NavItem[] = [
  { ...NAV[0].items[0], label: "Home" },
  { ...NAV[1].items[0], label: "Backtest", match: (p) => p === "/backtesting" || p.startsWith("/gold") },
  { ...NAV[2].items[0], label: "Trade", match: (p) => p === "/algo-trade" },
  { ...NAV[3].items[0], label: "Portfolio", match: (p) => p.startsWith("/portfolio") || p === "/risk" },
];

function navActive(item: NavItem, path: string, search: URLSearchParams) {
  return item.match ? item.match(path, search) : path === item.to;
}

const PAGE_TITLES: Record<string, string> = {
  "/dashboard": "Dashboard",
  "/backtesting": "Options & Gold Backtest",
  "/gold": "Gold (XAUT) Options Backtest",
  "/gold/backtest": "Gold (XAUT) Options Backtest",
  "/algo-trade": "Algo & Paper Trading",
  "/portfolio": "Account Overview",
  "/portfolio/active": "Open Positions",
  "/portfolio/history": "Trade History",
  "/risk": "Risk Center",
  "/system-health": "System Health",
  "/profile": "Settings & Protection",
};

export default function App() {
  const [hideBalances, toggleBalances] = useBalanceVisibility();
  const [showCoverage, setShowCoverage] = useState(false);
  const coverageDialogRef = useRef<HTMLElement>(null);
  const closeCoverage = useCallback(() => setShowCoverage(false), []);
  useDialogA11y(showCoverage, closeCoverage, coverageDialogRef);

  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem("delta-sidebar-collapsed") === "1";
    } catch {
      return false;
    }
  });
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const drawer = useRef<HTMLElement>(null);
  const [narrow, setNarrow] = useState(() => matchMedia("(max-width: 64rem)").matches);
  useEffect(() => {
    const media = matchMedia("(max-width: 64rem)");
    const sync = () => {
      setNarrow(media.matches);
      if (!media.matches) setMobileNavOpen(false);
    };
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  const [notifOpen, setNotifOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [profileModal, setProfileModal] = useState<ProfileModalSection | null>(null);
  const openProfileModal = useCallback((section: string) => {
    const validSections: ProfileModalSection[] = ["profile", "protection", "delta", "ai", "smtp", "security"];
    if (validSections.includes(section as ProfileModalSection)) {
      setProfileModal(section as ProfileModalSection);
    }
  }, []);
  useEffect(() => {
    const open = (e: Event) => setProfileModal((e as CustomEvent<ProfileModalSection>).detail);
    window.addEventListener("open-profile-modal", open);
    return () => window.removeEventListener("open-profile-modal", open);
  }, []);

  const [sessionVersion, setSessionVersion] = useState(0);
  const [hasToken, setHasToken] = useState(() => Boolean(storedToken()));
  const [replaySeed, setReplaySeed] = useState<ReplaySeed | null>(null);
  const main = useRef<HTMLElement>(null);
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const cache = useQueryClient();
  const location = useLocation();
  const searchParams = new URLSearchParams(location.search);

  useEffect(() => {
    if (!mobileNavOpen || !drawer.current) return;
    const previous = document.activeElement;
    const content = drawer.current.parentElement?.querySelector<HTMLElement>(".app-main");
    if (content) content.inert = true;
    drawer.current.querySelector<HTMLButtonElement>(".drawer-close")?.focus();
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileNavOpen(false);
    };
    document.addEventListener("keydown", dismiss);
    return () => {
      document.removeEventListener("keydown", dismiss);
      if (content) content.inert = false;
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [mobileNavOpen]);

  const isGoogleCallback =
    location.pathname === "/auth/google/callback" ||
    new URLSearchParams(location.search).has("code") ||
    /(?:^|[#&])(?:access_token|error)=/.test(location.hash);

  const portfolioTab =
    location.pathname === "/portfolio/active"
      ? "active"
      : location.pathname === "/portfolio/history"
        ? "history"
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
    queryKey: ["archive-completeness"],
    queryFn: archiveCompleteness,
    enabled: authenticated,
    retry: 1,
    staleTime: 60_000,
  });

  useEffect(() => {
    const path = location.pathname;
    const title = PAGE_TITLES[path] ?? "Dashboard";
    document.title = `${title} · Delta Research Terminal`;
  }, [location.pathname]);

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

  function refreshAuth() {
    setReplaySeed(null);
    setProfileModal(null);
    setProfileMenuOpen(false);
    setPaletteOpen(false);
    setMobileNavOpen(false);
    setNotifOpen(false);
    setShowCoverage(false);
    cache.clear();
    setSessionVersion((v) => v + 1);
    setHasToken(Boolean(storedToken()));
  }

  useEffect(() => {
    const syncAccount = (event: StorageEvent) => {
      if (event.storageArea === localStorage && (event.key === "auth_token" || event.key === null)) refreshAuth();
    };
    window.addEventListener("storage", syncAccount);
    return () => window.removeEventListener("storage", syncAccount);
  }, [cache]);

  async function handleSignOut() {
    try {
      await logoutSession();
    } catch {
      // clear local token regardless
    }
    saveAuthToken("");
    refreshAuth();
  }

  if (isGoogleCallback) {
    return (
      <main className="page">
        <GoogleCallbackPage onAuthenticated={refreshAuth} />
      </main>
    );
  }

  if (hasToken && session.isError && ((session.error as any)?.response?.status !== 401)) {
    return (
      <main className="page">
        <Notice kind="error">Your session could not be verified.</Notice>
        <div className="actions">
          <button type="button" onClick={() => void session.refetch()} disabled={session.isFetching}>
            Retry connection
          </button>
          <button className="secondary" onClick={handleSignOut}>
            Sign out
          </button>
        </div>
      </main>
    );
  }

  if (!hasToken || session.isError) {
    if (hasToken && session.isError) {
      saveAuthToken("");
    }
    return (
      <>
        <header className="topbar auth-topbar">
          <div className="brand">
            <Icon name="brand" width="20" height="20" />
            <span>Delta Research</span>
          </div>
          <div className="topbar-end">
            <ThemeSwitch />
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
    operator: authenticated,
    user,
    completeness: completeness.data,
    completenessError: authenticated && completeness.isError,
    onRetryCompleteness: () => void completeness.refetch(),
    replaySeed,
  };

  function toggleSidebar() {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("delta-sidebar-collapsed", next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  }

  const notifications = [
    ...(user?.balance_protection_locked_floor_usd != null
      ? [
          {
            id: "prot-floor-lock",
            title:
              (user.balance_protection_peak_pnl_usd ?? 0) >= Number(user.balance_protection_trail_activation_usd || 20) &&
              user.balance_protection_trailing_enabled
                ? "Trailing SL Active"
                : "Breakeven Floor Locked",
            detail: `Peak +$${(user.balance_protection_peak_pnl_usd ?? 0).toFixed(2)} · Locked Floor +$${user.balance_protection_locked_floor_usd.toFixed(2)}`,
            time: "Live lock",
          },
        ]
      : []),
    ...(user?.balance_protection_last_triggered_at
      ? [
          {
            id: "prot-trigger",
            title: "Portfolio Protection Triggered",
            detail: user.balance_protection_last_reason || "Protection triggered. Review positions and fills for the outcome.",
            time: new Date(user.balance_protection_last_triggered_at).toLocaleString(),
          },
        ]
      : []),
    {
      id: "prot-status",
      title:
        user?.balance_protection_enabled ||
        user?.balance_protection_breakeven_enabled ||
        user?.balance_protection_trailing_enabled
          ? "Portfolio Protection Configured"
          : "Portfolio Protection Off",
      detail:
        user?.balance_protection_enabled ||
        user?.balance_protection_breakeven_enabled ||
        user?.balance_protection_trailing_enabled
          ? [
              user?.balance_protection_enabled ? `Max loss -$${user.balance_protection_max_loss_usd || "50"}` : null,
              user?.balance_protection_breakeven_enabled
                ? `BE ${
                    user?.balance_protection_breakeven_unit === "percent"
                      ? `${user.balance_protection_breakeven_activation_usd || "10"}% of TP`
                      : `+$${user.balance_protection_breakeven_activation_usd || "10"}`
                  }`
                : null,
              user?.balance_protection_trailing_enabled
                ? `Trail ${
                    user?.balance_protection_trail_activate_unit === "percent"
                      ? `${user.balance_protection_trail_activation_usd || "20"}% of TP`
                      : `+$${user.balance_protection_trail_activation_usd || "20"}`
                  }`
                : null,
            ]
              .filter(Boolean)
              .join(" · ")
          : "Configure hard loss, breakeven & trailing SL in Settings.",
      time: "Account settings",
    },
    {
      id: "delta-conn",
      title: user?.delta_configured ? "Delta Credentials Saved" : "Delta Exchange Not Connected",
      detail: user?.delta_configured
        ? `Key ${user.delta_key_hint ?? "saved"} · Check the dashboard for the latest sync result.`
        : "Add your Delta Exchange India API key in Settings.",
      time: "Exchange",
    },
  ];

  return (
    <div className="terminal-shell">
      <a className="skip-link" href="#workspace">
        Skip to content
      </a>

      {mobileNavOpen && (
        <button
          type="button"
          className="sidebar-backdrop"
          tabIndex={-1}
          aria-label="Dismiss navigation"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      {/* Mobile Navigation Drawer */}
      <aside
        ref={drawer}
        id="workspace-navigation"
        className={mobileNavOpen ? "sidebar terminal-mobile-drawer is-mobile-open" : "sidebar terminal-mobile-drawer"}
        aria-label="Mobile navigation"
      >
        <div className="sidebar-head">
          <Link to="/" className="sidebar-brand" aria-label="Delta Research dashboard" onClick={() => setMobileNavOpen(false)}>
            <Icon name="brand" /><span>Delta Research</span>
          </Link>
        </div>
        {mobileNavOpen && (
          <button type="button" className="secondary drawer-close" onClick={() => setMobileNavOpen(false)}>
            Close navigation
          </button>
        )}

        <nav className="sidebar-groups" aria-label="Workspace modules">
          {NAV.map((group) => (
            <div key={group.title}>
              <div className="sidebar-group-title">{group.title}</div>
              <div className="sidebar-list">
                {group.items.map((item) => (
                  <Link
                    key={item.to}
                    className="sidebar-link"
                    data-asset={item.asset}
                    to={item.to}
                    aria-label={item.label}
                    aria-current={navActive(item, location.pathname, searchParams) ? "page" : undefined}
                    onClick={() => setMobileNavOpen(false)}
                  >
                    <Icon name={item.icon} width="16" height="16" />
                    <span>{item.label}</span>
                  </Link>
                ))}
              </div>
            </div>
          ))}
        </nav>
        <div className="rail-tools">
          <ThemeSwitch />
          <button className="secondary rail-tool" onClick={() => { setMobileNavOpen(false); setPaletteOpen(true); }} aria-label="Open Command Palette">
            <Icon name="search" width="16" height="16" /><span>Command palette</span><kbd>⌘K</kbd>
          </button>
          <button className="secondary rail-tool" onClick={() => { setMobileNavOpen(false); setShowCoverage(true); }} title="Inspect BTC historical archive coverage" aria-label="Inspect archive coverage">
            <Icon name="database" width="16" height="16" /><span>Archive coverage</span>
          </button>
        </div>
      </aside>

      <div className="app-main terminal-main">
        <div className="terminal-chrome">
          <Topbar
            user={user ? {
              name: user.name,
              email: user.email ?? undefined,
              avatar_url: user.avatar_url ?? undefined,
              delta_configured: user.delta_configured,
              delta_key_hint: user.delta_key_hint ?? undefined,
              balance_protection_enabled: user.balance_protection_enabled,
              balance_protection_trailing_enabled: user.balance_protection_trailing_enabled,
              balance_protection_breakeven_enabled: user.balance_protection_breakeven_enabled,
              balance_protection_peak_pnl_usd: user.balance_protection_peak_pnl_usd ?? undefined,
              balance_protection_locked_floor_usd: user.balance_protection_locked_floor_usd ?? undefined,
              balance_protection_trail_activation_usd: user.balance_protection_trail_activation_usd ? Number(user.balance_protection_trail_activation_usd) : undefined,
              balance_protection_breakeven_profit_usd: user.balance_protection_breakeven_profit_usd ? Number(user.balance_protection_breakeven_profit_usd) : undefined,
              balance_protection_max_loss_usd: user.balance_protection_max_loss_usd ? Number(user.balance_protection_max_loss_usd) : undefined,
              balance_protection_breakeven_unit: user.balance_protection_breakeven_unit,
              balance_protection_breakeven_activation_usd: user.balance_protection_breakeven_activation_usd ? Number(user.balance_protection_breakeven_activation_usd) : undefined,
              balance_protection_trail_activate_unit: user.balance_protection_trail_activate_unit,
              balance_protection_last_triggered_at: user.balance_protection_last_triggered_at ?? undefined,
              balance_protection_last_reason: user.balance_protection_last_reason ?? undefined,
              trading_mode: user.trading_mode,
            } : {
              name: 'Guest',
              email: undefined,
              avatar_url: undefined,
              delta_configured: false,
              delta_key_hint: undefined,
              balance_protection_enabled: false,
              balance_protection_trailing_enabled: false,
              balance_protection_breakeven_enabled: false,
              balance_protection_peak_pnl_usd: 0,
              balance_protection_locked_floor_usd: 0,
              balance_protection_trail_activation_usd: 0,
              balance_protection_breakeven_profit_usd: 0,
              balance_protection_max_loss_usd: 50,
              balance_protection_breakeven_unit: 'usd',
              balance_protection_breakeven_activation_usd: 10,
              balance_protection_trail_activate_unit: 'usd',
              balance_protection_last_triggered_at: undefined,
              balance_protection_last_reason: undefined,
              trading_mode: 'disconnected' as const,
            }}
            isOperator={Boolean(session.data?.is_operator)}
            onOpenProfileModal={openProfileModal}
            onOpenAiSettings={() => openProfileModal("ai")}
            onSignOut={handleSignOut}
            onToggleSidebar={toggleSidebar}
            sidebarCollapsed={sidebarCollapsed}
            mobileNavOpen={mobileNavOpen}
            onMobileNavToggle={() => setMobileNavOpen((o) => !o)}
            showCoverage={showCoverage}
            onShowCoverage={() => setShowCoverage(true)}
            paletteOpen={paletteOpen}
            onPaletteToggle={() => setPaletteOpen((o) => !o)}
            notifOpen={notifOpen}
            onNotifToggle={(open) => setNotifOpen(open)}
            profileMenuOpen={profileMenuOpen}
            onProfileMenuToggle={(open) => setProfileMenuOpen(open)}
            hideBalances={hideBalances}
            onToggleBalances={toggleBalances}
          />

          <WorkspaceDock />
        </div>

        <main id="workspace" className="page terminal-page" tabIndex={-1} ref={main}>
          <Suspense fallback={<DataState kind="loading" title="Loading workspace module…" />}>
            <Routes>
              <Route path="/" element={<DashboardPage onOpenAiSettings={() => setProfileModal("ai")} />} />
              <Route path="/dashboard" element={<DashboardPage onOpenAiSettings={() => setProfileModal("ai")} />} />
              <Route path="/backtesting" element={<Backtesting {...workspaceProps} />} />
              <Route path="/gold" element={<Navigate to="/gold/backtest" replace />} />
              <Route path="/gold/backtest" element={<GoldPage />} />
              <Route path="/gold/paper" element={<Navigate to="/algo-trade?asset=gold" replace />} />
              <Route path="/algo-trade" element={<AlgoTradePage />} />
              <Route
                path="/portfolio"
                element={<PortfolioPage tab={portfolioTab} user={user} onOpenKeys={() => setProfileModal("delta")} />}
              />
              <Route
                path="/portfolio/active"
                element={<PortfolioPage tab="active" user={user} onOpenKeys={() => setProfileModal("delta")} />}
              />
              <Route
                path="/portfolio/history"
                element={<PortfolioPage tab="history" user={user} onOpenKeys={() => setProfileModal("delta")} />}
              />
              <Route path="/risk" element={<PortfolioRiskPage user={user} />} />
              <Route
                path="/system-health"
                element={<SystemHealthPage user={user} execution={session.data?.execution ?? "paper"} />}
              />
              <Route path="/profile" element={<ProfilePage onProfileUpdated={() => void session.refetch()} />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </main>

        <BottomNav />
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
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowCoverage(false);
          }}
        >
          <section
            ref={coverageDialogRef}
            className="panel modal-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="cov-title"
          >
            <div className="panel-head">
              <div>
                <h2 id="cov-title">Historical Market Archive Coverage</h2>
                <p>Unified BTC options &amp; spot dataset ready for daily strategy replay.</p>
              </div>
              <button type="button" className="icon-button" aria-label="Close" onClick={() => setShowCoverage(false)}>
                <Icon name="close" width="18" height="18" />
              </button>
            </div>
            {completeness.data ? (
              <div className="stack">
                <dl className="kpis">
                  <div>
                    <dt>Archive Span</dt>
                    <dd>
                      {displayDate(completeness.data.start_date)}
                      <small>Through {displayDate(completeness.data.end_date)}</small>
                    </dd>
                  </div>
                  <div>
                    <dt>Covered Sessions</dt>
                    <dd>
                      {completeness.data.total_covered_days.toLocaleString()}
                      <small>Daily expiry sessions</small>
                    </dd>
                  </div>
                  <div>
                    <dt>Option Records</dt>
                    <dd>
                      {(
                        completeness.data.total_option_records ??
                        (completeness.data.delta_ticks ?? 0) +
                          (completeness.data.deribit_daily_ticks ?? 0) +
                          (completeness.data.delta_option_1m_bars ?? 0)
                      ).toLocaleString()}
                      <small>Trades &amp; 1m option quotes</small>
                    </dd>
                  </div>
                  <div>
                    <dt>Spot Index 1m Bars</dt>
                    <dd>
                      {(
                        completeness.data.total_index_bars ??
                        (completeness.data.delta_index_1m_bars ?? 0) + (completeness.data.deribit_index_1m_bars ?? 0)
                      ).toLocaleString()}
                      <small>Continuous 1-minute BTC spot</small>
                    </dd>
                  </div>
                </dl>
                <Notice kind="info">
                  Unified archive spans <strong>{displayDate(completeness.data.start_date)}</strong> →{" "}
                  <strong>{displayDate(completeness.data.end_date)}</strong> across{" "}
                  {completeness.data.total_covered_days.toLocaleString()} daily sessions.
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
          ...NAV.flatMap((group) =>
            group.items.map((item) => ({
              id: item.to,
              label: item.label,
              group: group.title,
              icon: item.icon,
              to: item.to,
            })),
          ),
          { id: "ticket", label: "Open live order ticket", group: "Trading", icon: "portfolio", to: "/portfolio/active?view=ticket" },
          { id: "ledger", label: "Inspect daily balance ledger", group: "Portfolio", icon: "history", to: "/portfolio?view=ledger" },
          { id: "protection", label: "Configure balance protection", group: "Account", icon: "shield", to: "/profile?section=protection" },
          ...["light", "dark", "system"].map((m) => ({
            id: `act-theme-${m}`,
            label: `Theme: ${m[0].toUpperCase() + m.slice(1)}`,
            group: "Appearance",
            icon: (m === "light" ? "sun" : m === "dark" ? "moon" : "screen") as IconName,
            action: () => { /* theme handled by ThemeSwitch */ },
          })),
          {
            id: "act-sidebar",
            label: sidebarCollapsed ? "Expand Sidebar" : "Collapse Sidebar",
            group: "Actions",
            icon: sidebarCollapsed ? "chevronRight" : "chevronLeft",
            action: toggleSidebar,
          },
          {
            id: "act-keys",
            label: "Manage API Keys",
            group: "Settings",
            icon: "key",
            action: () => setProfileModal("delta"),
          },
        ]}
      />
    </div>
  );
}