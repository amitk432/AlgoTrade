import { useState } from "react";
import { Link, NavLink, Routes, Route, useLocation } from "react-router-dom";
import OptionArchive from "./components/tables/OptionArchive";
import Markets from "./pages/Markets";
import Strategies from "./pages/Strategies";
import Backtesting from "./pages/Backtesting";
import Orders from "./pages/Orders";
import Positions from "./pages/Positions";
import Trades from "./pages/Trades";
import Dashboard from "./pages/Dashboard";
import Users from "./pages/Users";
import Settings from "./pages/Settings";
const sections = [
  {
    title: "Research",
    links: [
      [
        "/",
        "Dashboard",
        "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
      ],
      ["/markets", "Markets", "M2 16l5-6 4 3 8-9 M14 4h5v5"],
      [
        "/btc-options",
        "BTC Options Archive",
        "M3 6l9-4 9 4-9 4z M3 12l9 4 9-4 M3 17l9 4 9-4",
      ],
      ["/strategies", "Strategies", "M5 5v14h14 M5 14h5V9h5V5h5"],
      [
        "/backtesting",
        "Backtesting",
        "M3 11a9 9 0 1 1 2 7 M3 4v7h7 M12 7v5l4 2",
      ],
    ],
  },
  {
    title: "Trading",
    links: [
      ["/orders", "Orders", "M5 4h14v16H5z M8 8h8 M8 12h8 M8 16h5"],
      ["/positions", "Positions", "M3 8h18v12H3z M8 8V4h8v4 M3 13h18"],
      ["/trades", "Trades", "M3 7h16l-4-4 M21 17H5l4 4"],
    ],
  },
  {
    title: "Workspace",
    links: [
      [
        "/users",
        "Users",
        "M14 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M2 21v-3a7 7 0 0 1 14 0v3 M17 4a4 4 0 0 1 0 7 M18 14q4 1 4 6",
      ],
      [
        "/settings",
        "Settings",
        "M3 6h6m4 0h8 M3 12h12m4 0h2 M3 18h2m4 0h12 M9 3v6 M15 9v6 M6 15v6",
      ],
    ],
  },
];
export default function App() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(
    () => localStorage.getItem("sidebar-collapsed") === "true",
  );
  const { pathname } = useLocation();
  const current = sections.find((section) =>
    section.links.some(([path]) => path === pathname),
  );
  const route = current?.links.find(([path]) => path === pathname);
  return (
    <div className={collapsed ? "terminal sidebar-collapsed" : "terminal"}>
      <a className="skip-link" href="#workspace">
        Skip to content
      </a>
      <aside id="sidebar" className={menuOpen ? "rail is-open" : "rail"}>
        <Link className="brand" onClick={() => setMenuOpen(false)} to="/">
          <span className="delta-mark" aria-hidden="true">
            Δ
          </span>
          <span>
            Delta<small>Research terminal</small>
          </span>
        </Link>
        <button
          className="menu-toggle"
          aria-expanded={menuOpen}
          aria-controls="site-nav"
          onClick={() => setMenuOpen(!menuOpen)}
        >
          {menuOpen ? "Close menu" : "Menu"}
        </button>
        <nav id="site-nav" aria-label="Main navigation" className="rail-nav">
          {sections.map((group) => (
            <div key={group.title}>
              <p>{group.title}</p>
              {group.links.map(([path, label, icon]) => (
                <NavLink
                  onClick={() => setMenuOpen(false)}
                  key={path}
                  end
                  to={path}
                >
                  <svg
                    viewBox="0 0 24 24"
                    width="18"
                    height="18"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d={icon} />
                  </svg>
                  {label}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
      </aside>
      <div className="workspace">
        <header className="location-bar">
          <button
            type="button"
            className="rail-toggle"
            aria-controls="sidebar"
            aria-expanded={!collapsed}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => {
              setCollapsed(!collapsed);
              localStorage.setItem("sidebar-collapsed", String(!collapsed));
            }}
          >
            <svg
              aria-hidden="true"
              width="19"
              height="19"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
            >
              <rect x="2" y="4" width="20" height="16" rx="2" />
              <path d="M9 4v16" />
              <path d={collapsed ? "m13 9 3 3-3 3" : "m17 9-3 3 3 3"} />
            </svg>
          </button>
          <span>
            {current?.title} <i aria-hidden="true">/</i>{" "}
            <strong>{route?.[1]}</strong>
          </span>
          <span className="paper-mode">Paper trading</span>
        </header>
        <main id="workspace" tabIndex={-1}>
          <Routes>
            <Route path="/markets" element={<Markets />} />
            <Route path="/btc-options" element={<OptionArchive />} />
            <Route path="/strategies" element={<Strategies />} />
            <Route path="/backtesting" element={<Backtesting />} />
            <Route path="/orders" element={<Orders />} />
            <Route path="/positions" element={<Positions />} />
            <Route path="/trades" element={<Trades />} />
            <Route path="/" element={<Dashboard />} />
            <Route path="/users" element={<Users />} />
            <Route path="/settings" element={<Settings />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}
