import { formatMoney } from "../../utils/finance";
import { DataScene } from "../visuals/DataScene";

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
  return (
    <DataScene title="Gold price replay" description="XAUT/USD hourly archive for 1 December 2026."
      points={hourlyBars.map(([open, high, low, close], hour) => ({
        label: `${String(hour).padStart(2, "0")}:00 UTC`,
        value: close,
        reference: high,
        detail: `Open ${formatMoney(open, "USD")} · Low ${formatMoney(low, "USD")}`,
      }))}
      autoLoop
      baseline="range"
      referenceLabel="High"
      format={(value) => formatMoney(value, "USD")}
    />
  );
}
