import { HAS_ALGO } from "../../appMode";
import { useQuery } from "@tanstack/react-query";
import { useRef } from "react";
import { Link } from "react-router-dom";
import { getMarketTicker } from "../../api/dashboardApi";

const PRICE = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const STALE_MS = 60_000;

type Dir = "up" | "down" | "flat";

/** Header market strip. Direction compares with the previous poll only; it is never inferred or invented. */
export function MarketTicker() {
  const q = useQuery({
    queryKey: ["market-ticker"],
    queryFn: getMarketTicker,
    refetchInterval: 3_000,
    refetchIntervalInBackground: false,
    staleTime: 2_000,
    retry: 1,
  });
  const prev = useRef<Record<string, { v: number; dir: Dir }>>({});

  const quote = (key: "btc" | "xaut", v: number | null | undefined): { v: number | null; dir: Dir } => {
    if (v == null || !Number.isFinite(v)) return { v: null, dir: "flat" };
    const last = prev.current[key];
    const dir: Dir = !last || last.v === v ? last?.dir ?? "flat" : v > last.v ? "up" : "down";
    prev.current[key] = { v, dir };
    return { v, dir };
  };

  const at = q.data?.at ? Date.parse(q.data.at) : NaN;
  const stale = q.isError || (Number.isFinite(at) && Date.now() - at > STALE_MS);
  const rows = [
    { key: "btc" as const, sym: "BTC", name: "Bitcoin spot", to: HAS_ALGO ? "/algo-trade?asset=btc" : "/backtesting", ...quote("btc", q.data?.btc_spot_usd) },
    { key: "xaut" as const, sym: "Gold", name: "Tether Gold perpetual", to: HAS_ALGO ? "/algo-trade?asset=gold" : "/gold/backtest", ...quote("xaut", q.data?.xaut_spot_usd) },
  ];

  return (
    <div className={`market-strip${stale ? " is-stale" : ""}`} role="group" aria-label="Market prices (USD)">
      {rows.map((r) => (
        <Link key={r.key} to={r.to} className="market-chip" data-asset={r.key === "btc" ? "btc" : "gold"}
          title={`${r.name}${Number.isFinite(at) ? ` · as of ${new Date(at).toLocaleTimeString()}` : ""}${stale ? " · stale" : ""}`}>
          <span className="market-chip-sym">{r.sym}</span>
          <span className={`market-chip-px tick-${r.dir}`}>
            {r.v == null ? "—" : PRICE.format(r.v)}
            {r.dir !== "flat" && <span aria-hidden="true">{r.dir === "up" ? " ▲" : " ▼"}</span>}
            <span className="sr-only">{r.dir === "up" ? " (up since last update)" : r.dir === "down" ? " (down since last update)" : ""}</span>
          </span>
        </Link>
      ))}
      {stale && <span className="market-stale" role="status">Stale</span>}
    </div>
  );
}
