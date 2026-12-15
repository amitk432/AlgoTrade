import { useState } from "react";
import type { OptionsPreviewResponse } from "../../api/algoApi";
import { formatMoney } from "../../utils/finance";
import { Segmented, ThinBars, type BarPoint } from "../../design/Glass";

type Side = "call" | "put";

/** Option marks by strike as theme thin bars; hover a bar for strike, mark and the other leg. */
export function OptionChainScene({ asset, feed }: { asset: string; feed: OptionsPreviewResponse }) {
  const [side, setSide] = useState<Side>("call");
  const rows = feed.chain.filter((r) => r.call && r.put);
  const money = (v: number) => formatMoney(v, "USD");
  const data: BarPoint[] = rows.map((r) => {
    const other = side === "call" ? r.put! : r.call!;
    return {
      label: `Strike ${money(r.strike)}`,
      value: (side === "call" ? r.call! : r.put!).mark_price,
      detail: `${side === "call" ? "put" : "call"} ${money(other.mark_price)}${r.strike === feed.atm?.strike ? " · ATM" : ""}`,
    };
  });
  const atmIdx = rows.findIndex((r) => r.strike === feed.atm?.strike);
  const axis = rows.length > 1 ? [money(rows[0].strike), money(rows[rows.length - 1].strike)] : undefined;

  return (
    <section className="g-marks" aria-label={`${asset} option marks by strike`}>
      <header className="g-marks-head">
        <div>
          <h3>{asset} option marks by strike</h3>
          <p>{rows.length} strikes · expiry {feed.active_expiry ?? "—"}{atmIdx >= 0 ? ` · ATM ${money(rows[atmIdx].strike)} in teal` : ""}. Hover a bar to compare both legs.</p>
        </div>
        <Segmented label="Option side" value={side} onChange={setSide}
          options={[{ value: "call", label: "Calls" }, { value: "put", label: "Puts" }]} />
      </header>
      {data.length ? <ThinBars data={data} format={money} height={200} axisLabels={axis} mark={atmIdx} /> : <p className="g-marks-empty">No strikes with both legs quoted.</p>}
    </section>
  );
}
