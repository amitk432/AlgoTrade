import { type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";

export function AnchoredPopover({ anchor, label, className, dismiss, children, align = "right", stayOpen = false }: {
  anchor: RefObject<HTMLElement>;
  label: string;
  className: string;
  dismiss: () => void;
  children: ReactNode;
  align?: "left" | "right";
  /** Ignore clicks and focus outside; the content must offer its own close button. */
  stayOpen?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const onDismiss = useRef(dismiss);
  onDismiss.current = dismiss;
  useLayoutEffect(() => {
    const trigger = anchor.current;
    const el = panel.current;
    if (!trigger || !el) return;
    const place = () => {
      const rect = trigger.getBoundingClientRect();
      const below = window.innerHeight - rect.bottom - 18;
      const above = rect.top - 18;
      const beside = el.scrollHeight > Math.max(above, below) && rect.left > el.offsetWidth + 20;
      const flip = el.scrollHeight > below && above > below;
      el.style.maxHeight = Math.min(window.innerHeight - 20, beside ? window.innerHeight : Math.max(260, flip ? above : below)) + "px";
      const left = beside ? rect.left - el.offsetWidth - 8 : align === "right" ? rect.right - el.offsetWidth : rect.left;
      const top = beside ? rect.top - el.offsetHeight/2 : flip ? rect.top - el.offsetHeight - 8 : rect.bottom + 8;
      el.style.left = Math.max(10, Math.min(left, window.innerWidth - el.offsetWidth - 10)) + "px";
      el.style.top = Math.max(10, Math.min(top, window.innerHeight - el.offsetHeight - 10)) + "px";
    };
    const outside = (event: Event) => {
      if (stayOpen) return;
      const node = event.target;
      if (!(node instanceof Element) || trigger.contains(node) || el.contains(node) || node.closest(".cselect-portal")) return;
      onDismiss.current();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || document.querySelector(".cselect-portal")) return;
      const panels = document.querySelectorAll(".anchored-popover");
      if (panels[panels.length - 1] !== el) return;
      event.stopPropagation();
      onDismiss.current();
      (trigger.querySelector<HTMLElement>("button") ?? trigger).focus({preventScroll:true});
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(el);
    observer.observe(trigger);
    el.focus({preventScroll:true});
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [anchor, align, stayOpen]);
  return createPortal(<div ref={panel} role="dialog" tabIndex={-1} aria-label={label}
    className={"anchored-popover " + className}>{children}</div>, document.body);
}
