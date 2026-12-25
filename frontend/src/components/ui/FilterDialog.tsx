import { type ReactNode, useRef, useState } from "react";
import { Icon } from "./Icon";
import { AnchoredPopover } from "./AnchoredPopover";

export function FilterDialog<T>({ title, summary, value, defaults, apply, validate, children }: {
  title: string;
  summary?: string;
  value: T;
  defaults: T;
  apply: (value: T) => void;
  validate?: (value: T) => string;
  children: (draft: T, change: (next: T) => void) => ReactNode;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const close = () => { setOpen(false); trigger.current?.focus({preventScroll:true}); };
  const error = open && validate?.(draft);
  return <>
    <button ref={trigger} type="button" className="secondary pill-btn" aria-haspopup="dialog" aria-expanded={open}
      onClick={() => { setDraft(value); setOpen(!open); }}>
      <Icon name="sliders" width="15" height="15" /> Filters{summary && " · " + summary}
    </button>
    {open && <AnchoredPopover anchor={trigger} label={title} dismiss={()=>setOpen(false)} stayOpen className="filter-dialog stack">
        <header className="modal-head">
          <h2>{title}</h2>
          <button className="icon-button" type="button" aria-label="Close filters" onClick={close}><Icon name="close" /></button>
        </header>
        {children(draft, setDraft)}
        {error && <p role="alert" className="filter-error">{error}</p>}
        <div className="actions spread">
          <button className="ghost" type="button" onClick={() => setDraft(defaults)}>Reset</button>
          <button className="secondary" type="button" onClick={close}>Cancel</button>
          <button type="button" disabled={!!error} onClick={() => { apply(draft); close(); }}>Apply filters</button>
        </div>
    </AnchoredPopover>}
  </>;
}
