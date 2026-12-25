import type { ComponentPropsWithoutRef } from "react";
import { createPortal } from "react-dom";

/** Clicking outside never closes a pop-up: each one closes from its own buttons or Escape. */
export function ModalBackdrop({ className, ...props }: Omit<ComponentPropsWithoutRef<"div">, "onClick">) {
  return createPortal(
    <div {...props} className={className ? `modal-backdrop ${className}` : "modal-backdrop"} />,
    document.body,
  );
}
