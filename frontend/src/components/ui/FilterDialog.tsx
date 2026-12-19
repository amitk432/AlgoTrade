import { type ReactNode, useCallback, useId, useRef, useState } from "react";
import { Icon } from "./Icon";
import { ModalBackdrop } from "./ModalBackdrop";
import { useDialogA11y } from "./Workspace";

export function FilterDialog<T>({ title, summary, value, defaults, apply, validate, children }: {
  title: string;
  summary?: string;
  value: T;
  defaults: T;
  apply: (value: T) => void;
  validate?: (value: T) => string;
  children: (draft: T, change: (next: T) => void) => ReactNode;
}) {
  const id = useId();
  const dialog = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const close = useCallback(() => setOpen(false), []);
  useDialogA11y(open, close, dialog);
  const error = open && validate?.(draft);
  return <>
    <button type="button" className="secondary pill-btn" aria-haspopup="dialog" aria-expanded={open}
      onClick={() => { setDraft(value); setOpen(true); }}>
      <Icon name="sliders" width="15" height="15" /> Filters{summary && " · " + summary}
    </button>
    {open && <ModalBackdrop onClick={e => { if (e.target === e.currentTarget) close(); }}>
      <section ref={dialog} className="panel modal-dialog filter-dialog stack" role="dialog" aria-modal="true" aria-labelledby={id}>
        <header className="modal-head">
          <h2 id={id}>{title}</h2>
          <button className="icon-button" type="button" aria-label="Close filters" onClick={close}><Icon name="close" /></button>
        </header>
        {children(draft, setDraft)}
        {error && <p role="alert" className="filter-error">{error}</p>}
        <div className="actions spread">
          <button className="ghost" type="button" onClick={() => setDraft(defaults)}>Reset</button>
          <button className="secondary" type="button" onClick={close}>Cancel</button>
          <button type="button" disabled={!!error} onClick={() => { apply(draft); close(); }}>Apply filters</button>
        </div>
      </section>
    </ModalBackdrop>}
  </>;
}
