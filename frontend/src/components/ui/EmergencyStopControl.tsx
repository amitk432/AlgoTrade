import { useCallback, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import { emergencyStop, type EmergencyStopResult } from "../../api/algoApi";
import { Icon } from "./Icon";
import { Notice, requestError, useDialogA11y } from "./Workspace";

const CLOSE_CONFIRMATION = "CLOSE ALL";

/** Always-reachable kill switch: pause algos + cancel opening orders, optionally close every position. */
export default function EmergencyStopControl({ connected }: { connected: boolean }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [flatten, setFlatten] = useState(false);
  const [typed, setTyped] = useState("");
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<EmergencyStopResult | null>(null);
  const [error, setError] = useState("");
  const dialogRef = useRef<HTMLElement>(null);

  const blocked = flatten && typed.trim().toUpperCase() !== CLOSE_CONFIRMATION;

  const close = useCallback(() => {
    if (running) return;
    setOpen(false);
    setFlatten(false);
    setTyped("");
    setResult(null);
    setError("");
  }, [running]);

  useDialogA11y(open, close, dialogRef, running);

  async function run() {
    setRunning(true);
    setError("");
    try {
      setResult(await emergencyStop(flatten));
    } catch (err) {
      setError(requestError(err, "Emergency stop request failed. Retry, or act directly on Delta Exchange."));
    } finally {
      setRunning(false);
      for (const key of ["algo-strategies", "portfolio-active", "portfolio-overview"]) void qc.invalidateQueries({ queryKey: [key] });
    }
  }

  return (
    <>
      <button type="button" className="danger emergency-trigger" onClick={() => setOpen(true)} title="Emergency stop">
        <Icon name="warning" width="16" height="16" />
        <span>Stop</span>
      </button>
      {open && createPortal(
        // Portal: the glass topbar uses backdrop-filter, which would trap a fixed-position dialog inside the header.
        <div className="modal-backdrop confirm-backdrop" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
          <section ref={dialogRef} className="panel modal-dialog confirm-dialog confirm-tone-danger" role="alertdialog" aria-modal="true" aria-labelledby="estop-title" aria-describedby="estop-desc">
            <header className="modal-head confirm-head">
              <div className="confirm-head-main">
                <span className="confirm-badge confirm-badge-danger" aria-hidden="true">
                  <Icon name="warning" width="18" height="18" />
                </span>
                <div className="confirm-head-copy">
                  <div className="confirm-title-row">
                    <h2 id="estop-title">Emergency stop</h2>
                    <span className="pill pill-loss">KILL SWITCH</span>
                  </div>
                  <p id="estop-desc" className="hint confirm-desc">Takes effect immediately. Stop-loss and reduce-only orders on Delta are never cancelled.</p>
                </div>
              </div>
              <button type="button" className="icon-button" onClick={close} aria-label="Close" disabled={running}>
                <Icon name="close" width="18" height="18" />
              </button>
            </header>

            {result ? (
              <StopReport result={result} />
            ) : (
              <>
                <fieldset className="estop-options" disabled={running}>
                  <legend className="sr-only">What to stop</legend>
                  <label className={`estop-option${!flatten ? " is-selected" : ""}`}>
                    <input type="radio" name="estop" checked={!flatten} onChange={() => setFlatten(false)} />
                    <span>
                      <strong>Pause algos and cancel entry orders</strong>
                      <small>No new trades. Open positions stay open and keep their stop-loss, take-profit and balance protection.</small>
                    </span>
                  </label>
                  <label className={`estop-option${flatten ? " is-selected is-danger" : ""}`}>
                    <input type="radio" name="estop" checked={flatten} onChange={() => setFlatten(true)} disabled={!connected} />
                    <span>
                      <strong>…and close every open position now</strong>
                      <small>
                        {connected
                          ? "Market reduce-only orders for all positions on your Delta account, including manual ones. Fills at the current book, which can be far from mark on thin options."
                          : "Connect a Delta API key to close positions from here."}
                      </small>
                    </span>
                  </label>
                </fieldset>
                {flatten && (
                  <label className="confirm-verify-field">
                    <span>Type <strong className="mono">{CLOSE_CONFIRMATION}</strong> to confirm</span>
                    <input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus autoComplete="off" disabled={running} />
                  </label>
                )}
                {error && <Notice kind="error">{error}</Notice>}
                <div className="actions spread confirm-actions">
                  <button type="button" className="secondary" onClick={close} disabled={running}>Cancel</button>
                  <button type="button" className="danger solid" onClick={run} disabled={running || blocked}>
                    {running ? "Stopping…" : flatten ? "Stop and close all positions" : "Stop new trading"}
                  </button>
                </div>
              </>
            )}
            {result && (
              <div className="actions confirm-actions">
                <button type="button" className="secondary" onClick={close}>Done</button>
              </div>
            )}
          </section>
        </div>,
        document.body,
      )}
    </>
  );
}

function StopReport({ result }: { result: EmergencyStopResult }) {
  const ok = result.errors.length === 0;
  return (
    <div className="stack">
      <Notice kind={ok ? "success" : "error"}>
        {ok ? "Emergency stop complete." : "Emergency stop finished with problems. Check Delta Exchange now."}
      </Notice>
      <dl className="estop-report">
        <dt>Algos paused</dt>
        <dd>{result.paused_count ? result.paused.join(", ") : "None were active"}</dd>
        <dt>Entry orders cancelled</dt>
        <dd>{result.cancelled.length ? result.cancelled.map((c) => `${c.symbol ?? "?"} #${c.id}`).join(", ") : "None open"}</dd>
        {result.flatten && (
          <>
            <dt>Positions closed</dt>
            <dd>
              {result.closed.length}/{result.positions_found}
              {result.closed.length ? ` · ${result.closed.map((c) => c.symbol).join(", ")}` : ""}
            </dd>
          </>
        )}
      </dl>
      {!ok && (
        <ul className="estop-errors">
          {result.errors.map((e) => <li key={e}>{e}</li>)}
        </ul>
      )}
    </div>
  );
}
