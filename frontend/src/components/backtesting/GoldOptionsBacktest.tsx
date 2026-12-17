import type { ComponentProps } from "react";
import StraddleBacktest from "./StraddleBacktest";
import { XAUT_ASSET } from "./straddleAsset";

export function GoldOptionsBacktest(props: Omit<ComponentProps<typeof StraddleBacktest>, "asset" | "seed" | "completeness">) {
  return <StraddleBacktest {...props} asset={XAUT_ASSET} />;
}
