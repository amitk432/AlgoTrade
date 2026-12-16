import type { ComponentPropsWithoutRef } from "react";
import { createPortal } from "react-dom";

export function ModalBackdrop({ className, ...props }: ComponentPropsWithoutRef<"div">) {
  return createPortal(
    <div {...props} className={className ? `modal-backdrop ${className}` : "modal-backdrop"} />,
    document.body,
  );
}
