/** Delta Research mark: an open delta peak (Λ) in the current text colour, with a teal price tick rising through it to a live dot.
 *  Animation is pure CSS (design/glass.css: .g-logo): the peak draws, the tick follows, the dot pops then breathes. */
export function LogoMark({ size = 30 }: { size?: number }) {
  return (
    <svg className="g-logo-mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path className="g-logo-peak" d="M4.5 27 16 5l11.5 22" fill="none" stroke="currentColor" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" pathLength={1} />
      <path className="g-logo-tick" d="M10 22.5 15 18l3 2.2 5.8-6" fill="none" stroke="var(--logo-tick)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" pathLength={1} />
      <circle className="g-logo-dot" cx="25.6" cy="12.4" r="2.4" fill="var(--logo-tick)" />
    </svg>
  );
}

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="g-logo">
      <LogoMark />
      {!compact && <span className="g-logo-word">Delta</span>}
    </span>
  );
}
