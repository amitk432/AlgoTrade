import type { OptionsPreviewResponse } from "../../api/algoApi";
import { Bento, KpiCard } from "../../design/Glass";
import "../../design/pages/backtest.css";

/** Live ATM straddle figures from Delta Exchange, shared by the BTC and Gold backtests. */
export function OptionsFeedKpis({ feed, spotLabel, lots = 100 }: { feed: OptionsPreviewResponse; spotLabel: string; lots?: number }) {
  const atm = feed.atm;
  return (
    <Bento className="bt-feed">
      <KpiCard
        title={spotLabel}
        icon="activity"
        value={<span>{feed.spot_usd != null ? `$${feed.spot_usd.toLocaleString()}` : "—"}</span>}
        foot={`${feed.contract_count} listed contracts · ${feed.settlement_ist}`}
      />
      <KpiCard
        title="ATM straddle strike"
        icon="target"
        value={<span>{atm?.strike != null ? `$${atm.strike.toLocaleString()}` : "—"}</span>}
        foot={`Expiry ${atm?.expiry_date ?? feed.active_expiry ?? "—"}`}
      />
      <KpiCard
        title="Combined ATM premium"
        icon="dollar"
        value={<span>{atm ? `$${atm.combined_mark_usd.toFixed(2)}` : "—"}</span>}
        foot={atm ? `Bid $${atm.combined_bid_usd.toFixed(2)} · ${lots} lots = $${(atm.combined_mark_usd * lots * 0.001).toFixed(2)}` : "No matching ATM pair"}
      />
      <KpiCard
        title="ATM call / put legs"
        icon="pie"
        value={<span className="bt-legs">{atm?.call && atm?.put ? `CE $${atm.call.mark_price.toFixed(2)} · PE $${atm.put.mark_price.toFixed(2)}` : "—"}</span>}
        foot={
          atm?.call?.mark_iv != null && atm?.put?.mark_iv != null
            ? `IV ${atm.call.mark_iv.toFixed(2)}% / ${atm.put.mark_iv.toFixed(2)}%`
            : "Live mark & IV"
        }
      />
    </Bento>
  );
}
