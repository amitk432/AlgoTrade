import type { OptionsPreviewResponse } from "../../api/algoApi";

/** Live ATM straddle figures from Delta Exchange, shared by the BTC and Gold backtests. */
export function OptionsFeedKpis({ feed, spotLabel }: { feed: OptionsPreviewResponse; spotLabel: string }) {
  const atm = feed.atm;
  return (
    <dl className="kpis">
      <div>
        <dt>{spotLabel}</dt>
        <dd className="mono">
          {feed.spot_usd != null ? `$${feed.spot_usd.toLocaleString()}` : "—"}
          <small>{feed.contract_count} listed contracts · {feed.settlement_ist}</small>
        </dd>
      </div>
      <div>
        <dt>ATM Straddle Strike</dt>
        <dd className="mono">
          {atm?.strike != null ? `$${atm.strike.toLocaleString()}` : "—"}
          <small>Expiry {atm?.expiry_date ?? feed.active_expiry ?? "—"}</small>
        </dd>
      </div>
      <div>
        <dt>Combined ATM Premium</dt>
        <dd className="mono">
          {atm ? `$${atm.combined_mark_usd.toFixed(2)}` : "—"}
          <small>
            {atm
              ? `Bid $${atm.combined_bid_usd.toFixed(2)} · 100 lots = $${atm.credit_100_lots_usd.toFixed(2)}`
              : "No matching ATM pair"}
          </small>
        </dd>
      </div>
      <div>
        <dt>ATM Call / Put Legs</dt>
        <dd className="mono" style={{ fontSize: "0.95rem" }}>
          {atm?.call && atm?.put ? `CE $${atm.call.mark_price.toFixed(2)} · PE $${atm.put.mark_price.toFixed(2)}` : "—"}
          <small>
            {atm?.call?.mark_iv != null && atm?.put?.mark_iv != null
              ? `IV ${atm.call.mark_iv.toFixed(2)}% / ${atm.put.mark_iv.toFixed(2)}%`
              : "Live mark & IV"}
          </small>
        </dd>
      </div>
    </dl>
  );
}
