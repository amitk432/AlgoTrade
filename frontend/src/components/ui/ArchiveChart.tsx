// XAUTUSD trade candles from the local Delta archive, 1 December 2026 UTC.
const hourlyBars = [
  [3616.58, 3619.5, 3601.9, 3607.79],
  [3607.79, 3623.6, 3586.71, 3587.98],
  [3587.75, 3621.34, 3585.0, 3612.07],
  [3612.12, 3637.79, 3609.2, 3637.52],
  [3637.59, 3639.96, 3626.05, 3638.84],
  [3638.82, 3639.82, 3624.84, 3630.17],
  [3630.17, 3643.76, 3621.81, 3642.72],
  [3642.69, 3647.07, 3633.45, 3646.15],
  [3646.15, 3650.82, 3637.77, 3645.43],
  [3645.43, 3655.04, 3643.36, 3643.88],
  [3643.72, 3652.47, 3642.93, 3649.97],
  [3650.0, 3666.34, 3649.08, 3656.81],
  [3656.82, 3673.22, 3652.75, 3659.91],
  [3659.89, 3666.2, 3638.96, 3639.96],
  [3639.96, 3650.65, 3624.54, 3648.85],
  [3648.85, 3648.85, 3603.26, 3604.54],
  [3604.54, 3610.84, 3596.68, 3609.39],
  [3609.37, 3612.45, 3597.37, 3597.49],
  [3597.49, 3610.55, 3596.17, 3607.91],
  [3608.0, 3616.27, 3607.88, 3615.54],
  [3615.94, 3618.7, 3609.0, 3609.97],
  [3609.62, 3611.83, 3603.99, 3607.0],
  [3607.03, 3608.11, 3602.63, 3605.79],
  [3606.0, 3609.92, 3594.61, 3595.48],
];

export function ArchiveChart() {
  const low = Math.min(...hourlyBars.map(bar => bar[2]));
  const high = Math.max(...hourlyBars.map(bar => bar[1]));
  const y = (price: number) => 114 - (price - low) / (high - low) * 102;
  const close = hourlyBars[hourlyBars.length - 1][3];
  const change = (close / hourlyBars[0][0] - 1) * 100;
  return (
    <figure className="archive-chart">
      <figcaption><span className="instrument-id">XAUT<span>/ USD</span></span><span>Historical replay · 1H</span></figcaption>
      <div className="archive-price">{close.toLocaleString("en-US", {minimumFractionDigits: 2})}<small className={change >= 0 ? "gain" : "loss"}>{change >= 0 ? "+" : ""}{change.toFixed(2)}%</small></div>
      <svg viewBox="0 0 480 126" role="img" aria-label={`Hourly gold candles, 1 December 2026. Low ${low}, high ${high} US dollars.`}>
        {[16, 48, 80, 112].map(row => <line key={row} x1="0" x2="480" y1={row} y2={row} className="chart-guide" />)}
        {hourlyBars.map(([open, high, low, close], i) => {
          const x = 10 + i * 20;
          return <g key={i} className={close >= open ? "up-bar" : "down-bar"}>
            <line x1={x} x2={x} y1={y(high)} y2={y(low)} />
            <rect x={x - 4} width="8" y={Math.min(y(open), y(close))} height={Math.max(1.4, Math.abs(y(open) - y(close)))} />
          </g>;
        })}
      </svg>
      <div className="archive-caption"><span>01 DEC 2026</span><span>00–24 UTC</span></div>
    </figure>
  );
}
