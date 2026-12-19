import { createContext, useContext, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

// Keep page-specific data and handlers with their forms while rendering one consistent header action.
const Slot = createContext<HTMLDivElement | null>(null);
const Register = createContext<((element: HTMLDivElement | null) => void) | null>(null);

export function PageActionProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<HTMLDivElement | null>(null);
  return <Register.Provider value={setTarget}><Slot.Provider value={target}>{children}</Slot.Provider></Register.Provider>;
}

export function PageActionSlot() {
  return <div className="g-page-action" ref={useContext(Register)} />;
}

export function PageAction({ children }: { children: ReactNode }) {
  const target = useContext(Slot);
  const registered = useContext(Register);
  return target ? createPortal(children, target) : registered ? null : <>{children}</>;
}
