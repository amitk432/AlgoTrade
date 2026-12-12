import type { OptionsPreviewResponse } from "../../api/algoApi";
import { formatMoney } from "../../utils/finance";
import { DataScene } from "./DataScene";

export function OptionChainScene({ asset, feed }: { asset: string; feed: OptionsPreviewResponse }) {
  const points = feed.chain.flatMap((row) => {
    if (!row.call || !row.put) return [];
    return [{
      label: `Strike ${formatMoney(row.strike, "USD")}`,
      value: row.call.mark_price,
      reference: row.put.mark_price,
      detail: row.strike === feed.atm?.strike ? "At the money" : undefined,
    }];
  });

  return (
    <DataScene title={`${asset} option marks by strike`}
      description="Columns show call marks. The dashed line tracks put marks for the same strikes."
      points={points} format={(value) => formatMoney(value, "USD")} referenceLabel="Put mark"
      playback={false}
    />
  );
}
