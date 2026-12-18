import { ModalBackdrop } from "./components/ui/ModalBackdrop";
import { useBalanceVisibility } from "./components/ui/BalanceVisibility";
import { useCallback, lazy, Suspense, useEffect, useRef, useState } from "react";
import { useConfirmDialog } from "./components/ui/ConfirmDialog";
import TradingModeControl from "./components/ui/TradingModeControl";
import EmergencyStopControl from "./components/ui/EmergencyStopControl";
import { ThemeSwitch } from "./components/ui/ThemeSwitch";
import { THEME_MODES, setThemeMode } from "./theme";
import { isAxiosError } from "axios";
import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getSession, logoutSession } from "./api/authApi";
import { saveAuthToken, storedToken } from "./api/axios";
import { archiveCompleteness } from "./api/backtestApi";
import type { ReplaySeed } from "./navigation";
import { Icon, type IconName } from "./components/ui/Icon";
import { displayDate } from "./utils/date";
import { ProfileSettingsModal, type ProfileModalSection } from "./components/modals/ProfileModals";
import { CommandPalette } from "./components/ui/CommandPalette";
import { MarketTicker } from "./components/ui/MarketTicker";
import { DataState, Notice, requestError, useDialogA11y } from "./components/ui/Workspace";
import AuthPage, { GoogleCallbackPage } from "./pages/AuthPage";
import { MotionLayer } from "./motion/MotionLayer";
import { Logo } from "./design/Logo";
import { TopNav, type TopEntry } from "./design/TopNav";
import { NotificationCenter, type EventNote } from "./design/Notifications";

const Backtesting = lazy(() => import("./pages/Backtesting"));
const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const AlgoTradePage = lazy(() => import("./pages/AlgoTradePage"));
const DeltaNeutralPage = lazy(() => import("./pages/DeltaNeutralPage"));
const Mt5AlgoPage = lazy(() => import("./pages/Mt5AlgoPage"));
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
        match: (p, q) => p === "/backtesting" && q.get("asset") !== "gold" && q.get("asset") !== "gold-options" && q.get("asset") !== "mt5",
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
      { to: "/backtesting?asset=mt5", label: "XM / MT5 Backtest", icon: "sliders", match: (p, q) => p === "/backtesting" && q.get("asset") === "mt5" },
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
        match: (p, q) => p === "/algo-trade" && q.get("asset") !== "gold" && q.get("asset") !== "mt5",
      },
      {
        to: "/algo-trade?asset=gold",
        label: "Gold Algo",
        icon: "play",
        asset: "gold",
        match: (p, q) => p === "/algo-trade" && q.get("asset") === "gold",
      },
      { to: "/algo-trade?asset=mt5", label: "MT5 Algo", icon: "zap", match: (p, q) => p === "/algo-trade" && q.get("asset") === "mt5" },
      { to: "/delta-neutral", label: "Delta Neutral", icon: "activity" },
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

const NAV_ITEMS = NAV.flatMap((g) => g.items);
const byTo = (to: string) => NAV_ITEMS.find((i) => i.to === to)!;
const TOP_NAV: { label: string; items: { item: NavItem; detail: string }[] }[] = [
  { label: "Terminal", items: [{ item: byTo("/"), detail: "" }] },
  { label: "Backtest", items: [
    { item: byTo("/backtesting"), detail: "BTC options straddle replay" },
    { item: byTo("/backtesting?asset=gold-options"), detail: "Gold options & futures" },
    { item: byTo("/backtesting?asset=mt5"), detail: "Offline MetaTrader 5 candle replay" },
  ] },
  { label: "Algos", items: [
    { item: byTo("/algo-trade?asset=btc"), detail: "Live & paper BTC straddles" },
    { item: byTo("/algo-trade?asset=gold"), detail: "Live & paper Gold straddles" },
    { item: byTo("/algo-trade?asset=mt5"), detail: "Paper & broker-authorized MT5 strategies" },
  ] },
  { label: "Delta Neutral", items: [{ item: byTo("/delta-neutral"), detail: "" }] },
  { label: "Portfolio", items: [
    { item: byTo("/portfolio"), detail: "Balances & daily performance" },
    { item: byTo("/portfolio/active"), detail: "Open positions & order ticket" },
    { item: byTo("/portfolio/history"), detail: "Closed trades & ledger" },
  ] },
  { label: "Risk", items: [{ item: byTo("/risk"), detail: "" }] },
  { label: "System", items: [
    { item: byTo("/profile"), detail: "Account, exchange & alerts" },
    { item: byTo("/system-health"), detail: "Workers, feeds & storage" },
  ] },
];

function topNav(path: string, search: URLSearchParams): TopEntry[] {
  return TOP_NAV.map(({ label, items }) => {
    const links = items.map(({ item, detail }) => ({ to: item.to, label: item.label, detail, icon: item.icon, active: navActive(item, path, search) }));
    const active = links.some((l) => l.active);
    return links.length === 1 ? { label, to: links[0].to, active } : { label, active, items: links };
  });
}

const PAGE_TITLES: Record<string, string> = {
  "/dashboard": "Dashboard",
  "/backtesting": "Options & Gold Backtest",
  "/gold": "Gold Options Backtest",
  "/gold/backtest": "Gold Options Backtest",
  "/algo-trade": "Algo & Paper Trading",
  "/delta-neutral": "Delta Neutral",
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
  // The top bar is transparent over the photo; once content scrolls under it, it becomes a frosted bar with normal ink.
  const chromeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onScroll = () => chromeRef.current?.classList.toggle("is-scrolled", window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  useEffect(() => {
    const media = matchMedia("(max-width: 64rem)");
    const sync = () => {
      setNarrow(media.matches);
      if (!media.matches) setMobileNavOpen(false);
    };
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [profileModal, setProfileModal] = useState<ProfileModalSection | null>(null);
  const confirm = useConfirmDialog();
  useEffect(() => {
    const open = (e: Event) => setProfileModal((e as CustomEvent<ProfileModalSection>).detail);
    window.addEventListener("open-profile-modal", open);
    return () => window.removeEventListener("open-profile-modal", open);
  }, []);

  const [actionEvents, setActionEvents] = useState<EventNote[]>([]);
  const [sessionVersion, setSessionVersion] = useState(0);
  const [hasToken, setHasToken] = useState(() => Boolean(storedToken()));
  const [replaySeed, setReplaySeed] = useState<ReplaySeed | null>(null);
  const main = useRef<HTMLElement>(null);
  const profileMenuRef = useRef<HTMLDivElement>(null);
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


  function notifyAlgoAction(title: string, detail: string, to: string) {
    const event: EventNote = {
      id: `action-${Date.now()}-${Math.random()}`,
      title, detail, to, at: new Date().toISOString(), icon: "check", tone: "gain",
    };
    setActionEvents((events) => [event, ...events].slice(0, 30));
  }

  function refreshAuth() {
    setActionEvents([]);
    setReplaySeed(null);
    setProfileModal(null);
    setProfileMenuOpen(false);
    setPaletteOpen(false);
    setMobileNavOpen(false);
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

  function requestSignOut() {
    confirm.ask({
      tone: "warning",
      icon: "logout",
      badge: "SESSION",
      title: "Sign Out of Delta Research",
      description: `End your active session${user?.email ? ` for ${user.email}` : ""}?`,
      note: "Server-side Balance Protection and active scheduled algos continue running independently of your browser session.",
      confirmLabel: "Sign Out",
      busyLabel: "Signing out…",
      onConfirm: handleSignOut,
    });
  }

  if (isGoogleCallback) {
    return (
      <main className="page">
        <GoogleCallbackPage onAuthenticated={refreshAuth} />
        {confirm.dialog}
      </main>
    );
  }

  if (hasToken && session.isError && !(isAxiosError(session.error) && session.error.response?.status === 401)) {
    return (
      <main className="page">
        <Notice kind="error">Your session could not be verified.</Notice>
        <div className="actions">
          <button type="button" onClick={() => void session.refetch()} disabled={session.isFetching}>
            Retry connection
          </button>
          <button className="secondary" onClick={requestSignOut}>
            Sign out
          </button>
        </div>
        {confirm.dialog}
      </main>
    );
  }

  if (!hasToken || session.isError) {
    if (hasToken && session.isError) {
      saveAuthToken("");
    }
    return (
      <div className="auth-landing">
        <header className="topbar auth-topbar">
          <div className="brand">
            <span className="terminal-logo-mark" aria-hidden="true"><Icon name="brand" width="19" height="19" /></span>
            <span>Delta Research</span>
          </div>
          <div className="topbar-end">
            <ThemeSwitch />
          </div>
        </header>
        <main className="page auth-landing-main">
          <AuthPage onAuthenticated={refreshAuth} />
        </main>
      </div>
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
              user?.balance_protection_enabled
                ? user.balance_protection_max_loss_unit === "percent"
                  ? `Max loss -${user.balance_protection_max_loss_usd || "10"}% day`
                  : `Max loss -$${user.balance_protection_max_loss_usd || "50"}`
                : null,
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
      <MotionLayer />
      <a className="skip-link" href="#workspace">
        Skip to content
      </a>

      {mobileNavOpen && (
        <button type="button" className="sidebar-backdrop" tabIndex={-1} aria-label="Dismiss navigation" onClick={() => setMobileNavOpen(false)} />
      )}

      {/* Mobile-only slide-over navigation drawer */}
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
            <Icon name="search" width="16" height="16" /><span>Command palette</span><kbd>⌘ K</kbd>
          </button>
          <button className="secondary rail-tool" onClick={() => { setMobileNavOpen(false); setShowCoverage(true); }} title="Inspect BTC historical archive coverage" aria-label="Inspect archive coverage">
            <Icon name="database" width="16" height="16" /><span>Archive coverage</span>
          </button>
        </div>
      </aside>

      <div className="app-main terminal-main">
        <div className="terminal-chrome" ref={chromeRef}>
          <header className="g-top">
            <button
              type="button"
              className="g-round mobile-menu-btn"
              aria-label="Open navigation menu"
              aria-controls="workspace-navigation"
              aria-expanded={mobileNavOpen}
              onClick={() => setMobileNavOpen((o) => !o)}
            >
              <Icon name="menu" width="18" height="18" />
            </button>
            <Link to="/" className="g-logo-link" aria-label="Delta Research home">
              <Logo />
            </Link>
            <TopNav entries={topNav(location.pathname, searchParams)} />
            <div className="g-top-end">
              {!narrow && (
                <button
                  type="button"
                  className="g-search"
                  onClick={() => setPaletteOpen(true)}
                  aria-label="Search features and jump to a module"
                  title="Quick jump (⌘K)"
                >
                  <Icon name="search" width="15" height="15" />
                  <span>Search…</span>
                  <kbd>⌘K</kbd>
                </button>
              )}
              <button
                type="button"
                className="g-round hide-mobile"
                aria-pressed={hideBalances}
                aria-label="Mask account balances"
                title="Mask account balances"
                onClick={toggleBalances}
              >
                <Icon name={hideBalances ? "eyeOff" : "eye"} width="16" height="16" />
              </button>
              <TradingModeControl
                user={user}
                isOperator={Boolean(session.data?.is_operator)}
                onChanged={() => void session.refetch()}
              />
              <EmergencyStopControl connected={Boolean(user?.delta_configured)} />
            <NotificationCenter
              enabled={Boolean(session.data)}
              actionEvents={actionEvents}
              hideDetails={hideBalances}
              protectionEvent={user?.balance_protection_last_triggered_at
                ? { at: user.balance_protection_last_triggered_at, reason: user.balance_protection_last_reason || "Protection triggered. Review positions and fills for the outcome." }
                : null}
              status={notifications
                .filter((n) => n.id !== "prot-trigger")
                .map(({ id, title, detail }) => ({
                  id, title, detail,
                  to: id === "delta-conn" ? "/profile?section=delta" : "/profile?section=protection",
                  tone: /Not Connected|Off$/.test(title) ? "warn" as const : "gain" as const,
                }))}
            />

            {!narrow && <ThemeSwitch />}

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
                <div className="profile-dropdown" role="menu">
                  <div className="profile-drop-head">
                    <strong>{user?.name || "Workspace Account"}</strong>
                    <span>{user?.email || (session.data?.is_operator ? "Operator Token" : "Signed in")}</span>
                  </div>
                  {([
                    ["/profile", "Workspace settings", "user"],
                    ["/profile?section=delta", "Exchange connection", "key"],
                    ["/profile?section=security", "Account security", "lock"],
                  ] as const).map(([to, label, icon]) => (
                    <Link key={to} to={to} className="profile-drop-item" role="menuitem"
                      onClick={() => setProfileMenuOpen(false)}>
                      <Icon name={icon} width="15" height="15" /> {label}
                    </Link>
                  ))}
                  <div className="profile-drop-sep" />
                  <button
                    type="button"
                    className="profile-drop-item is-danger"
                    role="menuitem"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      requestSignOut();
                    }}
                  >
                    <Icon name="logout" width="15" height="15" />
                    <span>Sign Out</span>
                  </button>
                </div>
              )}
            </div>
            </div>
          </header>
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
              <Route path="/delta-neutral" element={<DeltaNeutralPage />} />
              <Route path="/algo-trade" element={searchParams.get("asset") === "mt5" ? <Mt5AlgoPage key={user?.id ?? "operator"} authorized={authenticated} /> : <AlgoTradePage onAction={notifyAlgoAction} />} />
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

        <footer className="g-foot">
          <span>Delta Research · © {new Date().getFullYear()}</span>
          <MarketTicker />
          <span><i className={user?.delta_configured ? "g-dot is-live" : "g-dot"} />{user?.delta_configured ? "Exchange connected" : "Exchange not connected"}</span>
          <span>{session.data?.execution === "live" ? "Live execution" : "Paper execution"}</span>
          <button type="button" className="g-foot-btn" onClick={() => setShowCoverage(true)} aria-label="Inspect archive coverage" title="Historical archive coverage">
            <Icon name="database" width="14" height="14" /> Archive coverage
          </button>
        </footer>

        <nav className="bottom-nav" aria-label="Primary destinations">
          {BOTTOM_NAV.map((item) => (
            <Link
              key={item.to}
              to={item.to}
              aria-current={navActive(item, location.pathname, searchParams) ? "page" : undefined}
              onClick={() => setMobileNavOpen(false)}
            >
              <Icon name={item.icon} width="20" height="20" />
              <span>{item.label}</span>
            </Link>
          ))}
          <button
            type="button"
            aria-controls="workspace-navigation"
            aria-expanded={mobileNavOpen}
            onClick={() => setMobileNavOpen((o) => !o)}
          >
            <Icon name="menu" width="20" height="20" />
            <span>More</span>
          </button>
        </nav>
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
        <ModalBackdrop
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
        </ModalBackdrop>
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
          ...THEME_MODES.map((m) => ({
            id: `act-theme-${m}`,
            label: `Theme: ${m[0].toUpperCase() + m.slice(1)}`,
            group: "Appearance",
            icon: (m === "light" ? "sun" : m === "dark" ? "moon" : "screen") as IconName,
            action: () => setThemeMode(m),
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
      {confirm.dialog}
    </div>
  );
}
