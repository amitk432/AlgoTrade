import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { RunProgress } from "../../api/backtestApi";
import "../../design/pages/run-progress.css";

export function BacktestProgress({ busy, complete, progress, label }: {
  busy: boolean;
  complete?: boolean;
  progress?: RunProgress | number | null;
  label: string;
}) {
  const [finished, setFinished] = useState(false);
  useEffect(() => {
    if (busy || !complete) { setFinished(false); return; }
    setFinished(true);
    const timer = setTimeout(() => setFinished(false), 2200);
    return () => clearTimeout(timer);
  }, [busy, complete]);
  if (!busy && !(complete && finished)) return null;

  const counts = progress && typeof progress === "object" && progress.total > 0 ? progress : null;
  const raw = !busy ? 100 : counts ? 100 * counts.processed / counts.total : typeof progress === "number" ? progress : 0;
  const percent = Number.isFinite(raw) ? Math.min(100, Math.max(0, Math.floor(raw))) : 0;
  const detail = !busy ? "Backtest complete" : percent === 100 ? "Saving results…"
    : counts ? counts.processed.toLocaleString()+" of "+counts.total.toLocaleString()+" "+counts.unit
    : typeof progress === "string" && progress ? progress : label;
  return createPortal(<div className="run-progress" data-no-motion="">
    <div className="run-progress-head" role="status">
      <span className="run-bars" aria-hidden="true"><i/><i/><i/><i/><i/></span>
      <span>{detail}</span><strong>{percent}%</strong>
    </div>
    <div className="run-track" role="progressbar" aria-label="Backtest data processed"
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
      <span style={{width: percent+"%"}}/>
    </div>
  </div>, document.body);
}
