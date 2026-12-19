import { PageAction } from "../ui/PageAction";
import { useNavigate } from "react-router-dom";
import { ModalBackdrop } from "../../components/ui/ModalBackdrop";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { type AiAdviceResponse, type AiModule, getNimModels, requestAiAdvice } from "../../api/aiApi";
import { CustomSelect } from "../ui/CustomSelect";
import { Icon } from "../ui/Icon";
import { DataState, Notice, requestError, useDialogA11y } from "../ui/Workspace";

const QUICK_PROMPTS: Record<AiModule, string[]> = {
  terminal: ["Which desk metrics need attention?"],
  risk: ["What are the largest risk concentrations?"],
  mt5_algo: ["Which execution checks are missing?"],
  mt5_replay: ["How reliable is this replay?"],
  gold_futures: ["Which assumptions should I stress test?"],
  delta_neutral: ["How should I evaluate the rebalancing risk?"],
  settings: ["What should I check in this section?"],
  health: ["What can I verify from these checks?"],
  manual_backtest: [
    "Is this backtest robust enough or curve-fit?",
    "Suggest SL/TP or entry-time tweaks to cut drawdown.",
    "What alternative strategy variations should I test next?",
  ],
  algo_trade: [
    "Are my entry/exit IST times and sideways % appropriate for this asset?",
    "Suggest safer leverage, trailing SL offset & breakeven lock.",
    "Review my saved algo cycles and how to improve win rate.",
  ],
  portfolio_overview: [
    "Summarize account health, fee drag & drawdown.",
    "How should I adjust position sizing given current margin?",
  ],
  portfolio_active: [
    "Should I hold, close, or take profit on open positions now?",
    "Check my net Delta/Theta risk & peak-to-current MTM.",
  ],
  portfolio_history: [
    "Where am I losing edge — fees, sizing, or contract type?",
    "How can I improve win/loss expectancy?",
  ],
};

function stanceTone(stance: string) {
  const s = stance.toUpperCase();
  if (s === "BUY") return "pill-gain";
  if (s === "SELL") return "pill-warn";
  if (s === "CAUTION") return "pill-loss";
  return "pill-accent";
}

export function AiAdvisorModal({
  open,
  onClose,
  module,
  context,
}: {
  open: boolean;
  onClose: () => void;
  module: AiModule;
  context: Record<string, unknown>;
}) {
  const navigate = useNavigate();
  const [question, setQuestion] = useState("");
  const [modelOverride, setModelOverride] = useState("");
  const [advice, setAdvice] = useState<AiAdviceResponse | null>(null);
  const dialogRef = useRef<HTMLElement>(null);

  useDialogA11y(open, onClose, dialogRef);

  const catalog = useQuery({
    queryKey: ["nvidia-nim-models", false],
    queryFn: () => getNimModels(false),
    enabled: open,
    staleTime: 60_000 * 10,
  });

  const adviseMut = useMutation({
    mutationFn: ({ q, model }: { q?: string; model?: string }) =>
      requestAiAdvice({
        module,
        context,
        question: q?.trim() || undefined,
        model: model || modelOverride || undefined,
      }),
    onSuccess: (res) => setAdvice(res),
  });

  useEffect(() => {
    if (!open) return;
    setAdvice(null);
    setQuestion("");
    if (catalog.data?.configured) {
      adviseMut.mutate({});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, module, catalog.data?.configured]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const modelOptions = useMemo(() => {
    const activeDefault = catalog.data?.selected_model || catalog.data?.default_model || "";
    const opts = (catalog.data?.models ?? []).map((m) => ({
      value: m.id,
      label: m.label,
      description: `${m.category} · ${m.id}`,
    }));
    if (activeDefault && !opts.some((o) => o.value === activeDefault)) {
      opts.unshift({ value: activeDefault, label: activeDefault, description: "Saved AI model" });
    }
    return opts;
  }, [catalog.data]);

  if (!open) return null;

  const activeModel = modelOverride || catalog.data?.selected_model || catalog.data?.default_model || "";

  function submitFollowUp(e: FormEvent) {
    e.preventDefault();
    adviseMut.mutate({ q: question });
  }

  return (
    <ModalBackdrop role="presentation" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section ref={dialogRef} className="panel modal-dialog modal-wide ai-modal" role="dialog" aria-modal="true" aria-labelledby="ai-modal-title">
        <header className="modal-head">
          <div>
            <h2 id="ai-modal-title" className="ai-modal-title">
              <Icon name="sparkles" width="18" height="18" />
              <span>AI suggestions</span>
            </h2>
            <p>{advice?.module_title || "Advisory analysis of module metrics. AI output never places or triggers orders."}</p>
          </div>
          <button type="button" className="icon-button" aria-label="Close AI suggestions" onClick={onClose}>
            <Icon name="close" width="18" height="18" />
          </button>
        </header>

        {catalog.isPending ? (
          <DataState kind="loading" title="Checking AI configuration…" />
        ) : catalog.isError ? (
          <DataState title="Could not check AI settings" action={<button onClick={() => void catalog.refetch()}>Retry</button>} />
        ) : !catalog.data?.configured ? (
          <DataState
            title="Connect your AI API key"
            detail="Choose a model and save your API key in Settings to get suggestions for this page."
            action={
              <button
                type="button"
                className="button"
                onClick={() => {
                  onClose();
                  navigate("/profile?section=ai");
                }}
              >
                <Icon name="key" width="16" height="16" /> Open AI Keys &amp; Models
              </button>
            }
          />
        ) : (
          <div className="stack">
            <div className="actions spread">
              <div className="ai-model-pick">
                <CustomSelect
                  compact
                  ariaLabel="AI Model"
                  value={activeModel}
                  options={modelOptions}
                  onChange={(next) => {
                    setModelOverride(next);
                    adviseMut.mutate({ q: question, model: next });
                  }}
                />
              </div>
              <button
                type="button"
                className="secondary pill-btn"
                disabled={adviseMut.isPending}
                onClick={() => adviseMut.mutate({ q: question })}
              >
                <Icon name="refresh" width="14" height="14" /> {adviseMut.isPending ? "Analyzing…" : "Re-analyze"}
              </button>
            </div>

            {adviseMut.isError && (
              <Notice kind="error">
                {requestError(adviseMut.error, "AI could not generate suggestions right now.")}
              </Notice>
            )}

            {adviseMut.isPending && !advice && (
              <DataState kind="loading" title="Generating AI analysis for current module data…" />
            )}

            {advice && (
              <div className={`stack ai-report${adviseMut.isPending ? " is-refreshing" : ""}`}>
                <div className="ai-verdict-bar">
                  <div className="summary-meta">
                    <span className={`pill ai-stance ${stanceTone(advice.stance)}`}>{advice.stance}</span>
                    <strong className="ai-verdict-text">{advice.verdict}</strong>
                  </div>
                  <span className="pill">Confidence: {advice.confidence}</span>
                </div>

                <p className="ai-summary">{advice.summary}</p>

                {advice.observations.length > 0 && (
                  <div className="ai-section">
                    <h3>Key Observations</h3>
                    <ul className="ai-list">
                      {advice.observations.map((item, i) => <li key={i}>{item}</li>)}
                    </ul>
                  </div>
                )}

                {advice.next_steps.length > 0 && (
                  <div className="ai-section">
                    <h3>Recommended Next Steps</h3>
                    <ol className="ai-list">
                      {advice.next_steps.map((item, i) => <li key={i}>{item}</li>)}
                    </ol>
                  </div>
                )}

                {advice.alternatives.length > 0 && (
                  <div className="ai-section">
                    <h3>Strategies &amp; Alternatives to Consider</h3>
                    <ul className="ai-list">
                      {advice.alternatives.map((item, i) => <li key={i}>{item}</li>)}
                    </ul>
                  </div>
                )}

                {advice.reasoning && (
                  <details className="disclosure">
                    <summary>Model Reasoning Trace</summary>
                    <pre className="nim-code">{advice.reasoning}</pre>
                  </details>
                )}

                <p className="hint ai-meta-foot">
                  Model: <span className="mono">{advice.model}</span>
                  {advice.usage?.total_tokens ? ` · ${advice.usage.total_tokens.toLocaleString()} tokens` : ""}
                </p>
              </div>
            )}

            <div className="modal-sep stack">
              <div className="ai-quick-chips">
                {QUICK_PROMPTS[module].map((p) => (
                  <button
                    key={p}
                    type="button"
                    className="chip-btn"
                    disabled={adviseMut.isPending}
                    onClick={() => {
                      setQuestion(p);
                      adviseMut.mutate({ q: p });
                    }}
                  >
                    {p}
                  </button>
                ))}
              </div>
              <form className="ai-ask-form" onSubmit={submitFollowUp}>
                <input
                  type="text"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder="Ask a specific follow-up question about this module's data…"
                  maxLength={1000}
                />
                <button type="submit" disabled={adviseMut.isPending}>
                  <Icon name="sparkles" width="15" height="15" /> {adviseMut.isPending ? "Thinking…" : "Ask AI"}
                </button>
              </form>
            </div>
          </div>
        )}
      </section>
    </ModalBackdrop>
  );
}

export function AiAdvisorControl({
  module,
  getContext,
  label = "AI",
}: {
  module: AiModule;
  getContext: () => Record<string, unknown>;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<Record<string, unknown>>({});

  return (
    <>
      <PageAction><button
        type="button"
        className="ai-btn pill-btn"
        onClick={() => {
          setSnapshot(getContext());
          setOpen(true);
        }}
      >
        <Icon name="sparkles" width="14" height="14" />
        <span>{label}</span>
      </button></PageAction>
      {open && (
        <AiAdvisorModal
          open={open}
          onClose={() => setOpen(false)}
          module={module}
          context={snapshot}
        />
      )}
    </>
  );
}
