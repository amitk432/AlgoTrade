import { PageAction } from "../ui/PageAction";
import { useCallback, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../../api/axios";
import { Icon } from "../ui/Icon";
import { ModalBackdrop } from "../ui/ModalBackdrop";
import { Notice, requestError, useDialogA11y } from "../ui/Workspace";

type Candidate = { title: string; values: string; apply: () => void };
type Pick = { index: number; why: string };

export function StrategyIdeas({ market, context, candidates }: {
  market: string;
  context: Record<string, unknown>;
  candidates: Candidate[];
}) {
  const dialog = useRef<HTMLElement>(null);
  const [options, setOptions] = useState<Candidate[]>([]);
  const [applied, setApplied] = useState("");
  const close = useCallback(() => setOptions([]), []);
  useDialogA11y(options.length > 0, close, dialog);
  const rank = useMutation({
    mutationFn: async () => (await api.post<Pick[]>("/ai/strategies", {
      market, context, candidates: candidates.map(c => c.title + " · " + c.values),
    })).data,
  });
  const choices = rank.data ?? options.slice(0, 3).map((_, index) => ({ index, why: "" }));
  return <>
    <PageAction><button className="ai-btn pill-btn" type="button" disabled={!candidates.length}
      aria-haspopup="dialog" onClick={() => { setOptions(candidates); rank.mutate(); }}>
      <Icon name="sparkles" width="15" height="15" /> AI strategies
    </button></PageAction>
    {applied && <small role="status">Applied {applied}. Review the form before running.</small>}
    {options.length > 0 && <ModalBackdrop onClick={e => { if (e.target === e.currentTarget) close(); }}>
      <section className="panel modal-dialog stack" ref={dialog} role="dialog" aria-modal="true" aria-labelledby="ideas-title">
        <header className="modal-head">
          <h2 id="ideas-title">{market} strategies to test</h2>
          <button className="icon-button" type="button" onClick={close} aria-label="Close strategies"><Icon name="close" /></button>
        </header>
        <p>Apply only the values shown. Your dates, capital and trading costs stay unchanged.</p>
        {rank.isPending ? <p role="status">Comparing strategy ideas…</p> : <>
          {rank.isError && <Notice kind="info">{requestError(rank.error, "AI unavailable.")} Showing built-in examples. <Link to="/profile?section=ai">AI settings</Link></Notice>}
          {choices.map(({ index, why }) => {
            const option = options[index];
            return option && <article key={index} className="stack strategy-candidate">
              <h3>{option.title}</h3><p>{option.values}</p>
              {why && <p>{why}</p>}
              <button type="button" className="secondary" onClick={() => {
                option.apply(); setApplied(option.title); close();
              }}>Apply to form</button>
            </article>;
          })}
        </>}
      </section>
    </ModalBackdrop>}
  </>;
}
