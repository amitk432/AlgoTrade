import { APP_BRAND_TITLE, HAS_ALGO, HAS_BACKTEST, IS_BACKTEST_MODE } from "./appMode";
import { ModalBackdrop } from "./components/ui/ModalBackdrop";
import { useBalanceVisibility } from "./components/ui/BalanceVisibility";
import { PageActionProvider } from "./components/ui/PageAction";
import { useCallback, lazy, Suspense, useEffect, useRef, useState } from "react";
import { useConfirmDialog } from "./components/ui/ConfirmDialog";
import TradingModeControl from "./components/ui/TradingModeControl";
import EmergencyStopControl from "./components/ui/EmergencyStopControl";
import { ThemeSwitch } from "./components/ui/ThemeSwitch";
import { THEME_MODES, setThemeMode } from "./theme";
import { isAxiosError } from "axios";
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getSession, logoutSession } from "./api/authApi";
import { saveAuthToken, storedToken } from "./api/axios";
import { archiveCompleteness } from "./api/backtestApi";
import type { ReplaySeed } from "./navigation";
import { Icon, type IconName } from "./components/ui/Icon";
import { displayDate } from "./utils/date";
import { CommandPalette } from "./components/ui/CommandPalette";
import { MarketTicker } from "./components/ui/MarketTicker";
import { DataState, Notice, requestError, useDialogA11y } from "./components/ui/Workspace";
import AuthPage, { GoogleCallbackPage } from "./pages/AuthPage";
import { MotionLayer } from "./motion/MotionLayer";
import { Logo } from "./design/Logo";
import { TopNav, type TopEntry } from "./design/TopNav";
import { NotificationCenter, type EventNote } from "./design/Notifications";

const EmptyView = () => null;
const Backtesting = import.meta.env.VITE_APP_MODE === "algo" ? EmptyView : lazy(() => import("./pages/Backtesting"));
const DashboardPage = import.meta.env.VITE_APP_MODE === "backtesting" ? EmptyView : lazy(() => import("./pages/DashboardPage"));
const AlgoTradePage = import.meta.env.VITE_APP_MODE === "backtesting" ? EmptyView : lazy(() => import("./pages/AlgoTradePage"));
const DeltaNeutralPage = lazy(() => import("./pages/DeltaNeutralPage"));
const SwingReversalPage = import.meta.env.VITE_APP_MODE === "algo" ? EmptyView : lazy(() => import("./pages/SwingReversalPage"));
const Mt5AlgoPage = import.meta.env.VITE_APP_MODE === "backtesting" ? EmptyView : lazy(() => import("./pages/Mt5AlgoPage"));
const PortfolioPage = import.meta.env.VITE_APP_MODE === "backtesting" ? EmptyView : lazy(() => import("./pages/PortfolioPage"));
const ProfilePage = lazy(() => import("./pages/ProfilePage"));
const SystemHealthPage = lazy(() => import("./pages/SystemHealthPage"));
const PortfolioRiskPage = import.meta.env.VITE_APP_MODE === "backtesting" ? EmptyView : lazy(() => import("./pages/PortfolioRiskPage"));
const GoldPage = import.meta.env.VITE_APP_MODE === "algo" ? EmptyView : lazy(() => import("./pages/GoldPage"));

type NavItem = {
  to: string;
  label: string;
  icon: IconName;
  asset?: "btc" | "gold";
  match?: (path: string, search: URLSearchParams) => boolean;
};

const NAV: { title: string; items: NavItem[] }[] = [
  ...(HAS_ALGO
    ? [
        {
          title: "Overview",
          items: [
            { to: "/", label: "Terminal", icon: "grid" as IconName, match: (p: string) => p === "/" || p === "/dashboard" },
          ],
        },
      ]
    : []),
  ...(HAS_BACKTEST
    ? [
        {
          title: "Research",
          items: [
            {
              to: "/backtesting",
              label: "BTC Backtest",
              icon: "sliders" as IconName,
              asset: "btc" as const,
              match: (p: string, q: URLSearchParams) => (p === "/backtesting" || (IS_BACKTEST_MODE && p === "/")) && q.get("asset") !== "gold" && q.get("asset") !== "gold-options" && q.get("asset") !== "mt5",
            },
            {
              to: "/backtesting?asset=gold-options",
              label: "Gold Backtest",
              icon: "sliders" as IconName,
              asset: "gold" as const,
              match: (p: string, q: URLSearchParams) =>
                p === "/gold" ||
                p === "/gold/backtest" ||
                ((p === "/backtesting" || (IS_BACKTEST_MODE && p === "/")) && (q.get("asset") === "gold" || q.get("asset") === "gold-options")),
            },
            { to: "/backtesting?asset=gold", label: "Futures", icon: "sliders" as IconName, match: (p: string, q: URLSearchParams) => (p === "/backtesting" || (IS_BACKTEST_MODE && p === "/")) && (q.get("asset") === "mt5" || q.get("asset") === "gold") },
          ],
        },
      ]
    : []),
  {
    title: HAS_ALGO ? "Trading" : "Research",
    items: [
      ...(HAS_ALGO
        ? [
            {
              to: "/algo-trade?asset=btc",
              label: "BTC Algo",
              icon: "zap" as IconName,
              asset: "btc" as const,
              match: (p: string, q: URLSearchParams) => p === "/algo-trade" && q.get("asset") !== "gold" && q.get("asset") !== "mt5",
            },
            {
              to: "/algo-trade?asset=gold",
              label: "Gold Algo",
              icon: "play" as IconName,
              asset: "gold" as const,
              match: (p: string, q: URLSearchParams) => p === "/algo-trade" && q.get("asset") === "gold",
            },
            { to: "/algo-trade?asset=mt5", label: "MT5 Algo", icon: "zap" as IconName, match: (p: string, q: URLSearchParams) => p === "/algo-trade" && (q.get("asset") === "mt5" || q.get("asset") === "gold") },
          ]
        : []),
      ...(HAS_BACKTEST ? [{ to: "/swing-reversal", label: "Swing Reversal", icon: "activity" as IconName }] : []),
      { to: "/delta-neutral", label: "Delta Neutral", icon: "activity" as IconName },
      ...(HAS_ALGO ? [{ to: "/portfolio/active", label: "Positions", icon: "activity" as IconName }] : []),
    ],
  },
  ...(HAS_ALGO
    ? [
        {
          title: "Portfolio",
          items: [
            { to: "/portfolio", label: "Portfolio", icon: "portfolio" as IconName, match: (p: string) => p === "/portfolio" },
            { to: "/portfolio/history", label: "History", icon: "history" as IconName },
            { to: "/risk", label: "Risk Center", icon: "shield" as IconName },
          ],
        },
      ]
    : []),
  {
    title: "Settings",
    items: [
      { to: "/profile", label: "Settings", icon: "key" },
    ],
  },
];

function navActive(item: NavItem, path: string, search: URLSearchParams) {
  return item.match ? item.match(path, search) : path === item.to;
}

const NAV_ITEMS = NAV.flatMap((g) => g.items);
const byTo = (to: string) => NAV_ITEMS.find((i) => i.to === to);

const BOTTOM_NAV: NavItem[] = [
  ...(byTo("/") ? [{ ...byTo("/")!, label: "Home" }] : []),
  ...(byTo("/backtesting") ? [{ ...byTo("/backtesting")!, label: "Backtest", match: (p: string) => (p === "/backtesting" || (IS_BACKTEST_MODE && p === "/")) || p.startsWith("/gold") }] : []),
  ...(byTo("/algo-trade?asset=btc") ? [{ ...byTo("/algo-trade?asset=btc")!, label: "Trade", match: (p: string) => p === "/algo-trade" }] : []),
  ...(byTo("/portfolio") ? [{ ...byTo("/portfolio")!, label: "Portfolio", match: (p: string) => p.startsWith("/portfolio") || p === "/risk" }] : []),
  ...(IS_BACKTEST_MODE && byTo("/delta-neutral") ? [{ ...byTo("/delta-neutral")!, label: "Neutral" }] : []),
  ...(IS_BACKTEST_MODE && byTo("/profile") ? [{ ...byTo("/profile")!, label: "Settings" }] : []),
];

const TOP_NAV: { label: string; items: { item: NavItem; detail: string }[] }[] = [
  ...(HAS_ALGO && byTo("/") ? [{ label: "Terminal", items: [{ item: byTo("/")!, detail: "" }] }] : []),
  ...(HAS_BACKTEST && byTo("/backtesting")
    ? IS_BACKTEST_MODE
      ? [
          {
            label: "Options",
            items: [
              { item: byTo("/backtesting")!, detail: "BTC options straddle replay" },
              { item: byTo("/backtesting?asset=gold-options")!, detail: "Gold options straddle replay" },
              ...(byTo("/delta-neutral") ? [{ item: byTo("/delta-neutral")!, detail: "Delta Neutral short-option rebalancing" }] : []),
            ],
          },
          {
            label: "Futures",
            items: [
              { item: byTo("/backtesting?asset=gold")!, detail: "Gold futures & MT5 broker replay" },
              ...(byTo("/swing-reversal") ? [{ item: byTo("/swing-reversal")!, detail: "Swing Reversal probability engine (1m / 5m / 15m)" }] : []),
            ],
          },
        ]
      : [{
          label: "Backtest",
          items: [
            { item: byTo("/backtesting")!, detail: "BTC options straddle replay" },
            { item: byTo("/backtesting?asset=gold-options")!, detail: "Gold options" },
            { item: byTo("/backtesting?asset=gold")!, detail: "Delta Gold futures & MT5 broker replay" },
          ],
        }]
    : []),
  ...(HAS_ALGO && byTo("/algo-trade?asset=btc")
    ? [{
        label: "Algos",
        items: [
          { item: byTo("/algo-trade?asset=btc")!, detail: "Live & paper BTC straddles" },
          { item: byTo("/algo-trade?asset=gold")!, detail: "Live & paper Gold straddles" },
          { item: byTo("/algo-trade?asset=mt5")!, detail: "Paper & broker-authorized MT5 strategies" },
          { item: byTo("/delta-neutral")!, detail: "Delta Neutral strategies" },
        ],
      }]
    : []),
  ...(!IS_BACKTEST_MODE && HAS_BACKTEST && byTo("/delta-neutral") ? [{ label: "Delta Neutral", items: [{ item: byTo("/delta-neutral")!, detail: "" }] }] : []),
  ...(HAS_ALGO && byTo("/portfolio")
    ? [{
        label: "Portfolio",
        items: [
          { item: byTo("/portfolio")!, detail: "Balances & daily performance" },
          { item: byTo("/portfolio/active")!, detail: "Open positions & order ticket" },
          { item: byTo("/portfolio/history")!, detail: "Closed trades & ledger" },
        ],
      }]
    : []),
  ...(HAS_ALGO && byTo("/risk") ? [{ label: "Risk", items: [{ item: byTo("/risk")!, detail: "" }] }] : []),
  { label: "Settings", items: [{ item: byTo("/profile")!, detail: "" }] },
];

function topNav(path: string, search: URLSearchParams): TopEntry[] {
  const entries: TopEntry[] = TOP_NAV.map(({ label, items }) => {
    const links = items.map(({ item, detail }) => ({ to: item.to, label: item.label, detail, icon: item.icon, active: navActive(item, path, search) || (item.to === "/profile" && path === "/system-health") }));
    const active = links.some((l) => l.active);
    return links.length === 1 ? { label, to: links[0].to, active } : { label, active, items: links };
  });
  return entries;
}

const PAGE_TITLES: Record<string, string> = {
  "/dashboard": "Dashboard",
  "/backtesting": "Options & Gold Backtest",
  "/gold": "Gold Options Backtest",
  "/gold/backtest": "Gold Options Backtest",
  "/algo-trade": "Algo & Paper Trading",
  "/delta-neutral": "Delta Neutral",
  "/swing-reversal": "Swing Reversal Engine",
  "/portfolio": "Account Overview",
  "/portfolio/active": "Open Positions",
  "/portfolio/history": "Trade History",
  "/risk": "Risk Center",
  "/system-health": "System Health",
  "/profile": "Settings",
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
  const [brokenAvatar, setBrokenAvatar] = useState<string | null>(null);
  const navigate = useNavigate();
  const confirm = useConfirmDialog();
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
    enabled: authenticated && HAS_BACKTEST,
    retry: 1,
    staleTime: 60_000,
  });

  useEffect(() => {
    const path = location.pathname;
    const title = (IS_BACKTEST_MODE && path === "/" ? "Backtesting" : PAGE_TITLES[path]) ?? (IS_BACKTEST_MODE ? "Backtesting" : "Dashboard");
    document.title = `${authenticated ? title : "Sign in"} · ${APP_BRAND_TITLE}`;
  }, [location.pathname, authenticated]);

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
      note: HAS_ALGO ? "Server-side Balance Protection and active scheduled algos continue running independently of your browser session." : "Saved runs will remain available.",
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
          {HAS_BACKTEST && (
            <button className="secondary rail-tool" onClick={() => { setMobileNavOpen(false); setShowCoverage(true); }} title="Inspect BTC historical archive coverage" aria-label="Inspect archive coverage">
              <Icon name="database" width="16" height="16" /><span>Archive coverage</span>
            </button>
          )}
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
              {HAS_ALGO && (
                <>
                  <TradingModeControl
                    user={user}
                    isOperator={Boolean(session.data?.is_operator)}
                    onChanged={() => void session.refetch()}
                  />
                  <EmergencyStopControl connected={Boolean(user?.delta_configured)} />
                </>
              )}
            {HAS_ALGO && <NotificationCenter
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
            />}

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
                {user?.avatar_url && user.avatar_url !== brokenAvatar ? (
                  <img src={user.avatar_url} alt="" className="profile-avatar" width="34" height="34" decoding="async" referrerPolicy="no-referrer" onError={() => setBrokenAvatar(user.avatar_url ?? null)} />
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
                    ...(HAS_ALGO ? [["/profile?section=delta", "Exchange connection", "key"] as const] : []),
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
            <PageActionProvider>
            <Routes>
              {HAS_ALGO ? (
                <>
                  <Route path="/" element={<DashboardPage />} />
                  <Route path="/dashboard" element={<DashboardPage />} />
                  <Route path="/gold/paper" element={<Navigate to="/algo-trade?asset=gold" replace />} />
                  <Route
                    path="/portfolio"
                    element={<PortfolioPage tab={portfolioTab} user={user} onOpenKeys={() => navigate("/profile?section=delta")} />}
                  />
                  <Route
                    path="/portfolio/active"
                    element={<PortfolioPage tab="active" user={user} onOpenKeys={() => navigate("/profile?section=delta")} />}
                  />
                  <Route
                    path="/portfolio/history"
                    element={<PortfolioPage tab="history" user={user} onOpenKeys={() => navigate("/profile?section=delta")} />}
                  />
                  <Route path="/risk" element={<PortfolioRiskPage user={user} />} />
                </>
              ) : (
                <Route path="/" element={<Backtesting {...workspaceProps} />} />
              )}
              {HAS_BACKTEST && (
                <>
                  <Route path="/backtesting" element={<Backtesting {...workspaceProps} />} />
                  <Route path="/gold" element={<Navigate to="/gold/backtest" replace />} />
                  <Route path="/gold/backtest" element={<GoldPage />} />
                </>
              )}
              <Route path="/delta-neutral" element={<DeltaNeutralPage />} />
              {HAS_BACKTEST && <Route path="/swing-reversal" element={<SwingReversalPage />} />}
              {HAS_ALGO && <Route
                path="/algo-trade"
                element={
                  searchParams.get("asset") === "mt5"
                    ? <Mt5AlgoPage key={user?.id ?? "operator"} authorized={authenticated} />
                    : <AlgoTradePage onAction={notifyAlgoAction} />
                }
              />}
              <Route
                path="/system-health"
                element={<SystemHealthPage user={user} execution={session.data?.execution ?? "paper"} />}
              />
              <Route path="/profile" element={<ProfilePage onProfileUpdated={() => void session.refetch()} />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
            </PageActionProvider>
          </Suspense>
        </main>

        <footer className="g-foot">
          <span>{APP_BRAND_TITLE} · © {new Date().getFullYear()}</span>
          <MarketTicker />
          {HAS_ALGO && <span><i className={user?.delta_configured ? "g-dot is-live" : "g-dot"} />{user?.delta_configured ? "Exchange key saved" : "Exchange not connected"}</span>}
          {HAS_ALGO && <span>{session.data?.execution === "live" ? "Live execution" : "Paper execution"}</span>}
          {HAS_BACKTEST && (
            <button type="button" className="g-foot-btn" onClick={() => setShowCoverage(true)} aria-label="Inspect archive coverage" title="Historical archive coverage">
              <Icon name="database" width="14" height="14" /> Archive coverage
            </button>
          )}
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
          ...(HAS_ALGO
            ? [
                { id: "ticket", label: "Open live order ticket", group: "Trading", icon: "portfolio" as IconName, to: "/portfolio/active?view=ticket" },
                { id: "ledger", label: "Inspect daily balance ledger", group: "Portfolio", icon: "history" as IconName, to: "/portfolio?view=ledger" },
                { id: "protection", label: "Configure balance protection", group: "Account", icon: "shield" as IconName, to: "/profile?section=protection" },
              ]
            : []),
          { id: "act-ai", label: "Open AI Settings", group: "AI", icon: "sparkles" as IconName, action: () => navigate("/profile?section=ai") },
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
          ...(HAS_ALGO ? [{
            id: "act-keys",
            label: "Manage API Keys",
            group: "Settings",
            icon: "key" as IconName,
            action: () => navigate("/profile?section=delta"),
          }] : []),
        ]}
      />
      {confirm.dialog}
    </div>
  );
}
