import { useState, type ButtonHTMLAttributes } from "react";
import { Icon } from "./Icon";

/** Refresh button whose icon turns from the click until `busy` ends, always finishing the turn.
 *  Background polling does not turn it, so pages that refresh themselves stay still. Reduced motion: never turns. */
export function RefreshButton({ busy = false, iconSize = 14, onClick, children, ...props }:
  ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean; iconSize?: number }) {
  const [spinning, setSpinning] = useState(false);
  return (
    <button type="button" {...props} onClick={(e) => { setSpinning(!matchMedia("(prefers-reduced-motion: reduce)").matches); onClick?.(e); }}
      onAnimationIteration={() => { if (!busy) setSpinning(false); }}>
      <Icon name="refresh" width={iconSize} height={iconSize} className={spinning ? "is-spinning" : undefined} />{children}
    </button>
  );
}
