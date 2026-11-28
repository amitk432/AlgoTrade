import { useId, type ReactNode } from "react";
import type { PremiumThreshold, PremiumUnit } from "../../api/backtestApi";

export function PremiumField({
  label,
  name,
  threshold,
  onChange,
  takeProfit = false,
  multiple = false,
  disabled = false,
  detail,
}: {
  label: string;
  name?: string;
  threshold: PremiumThreshold;
  onChange: (threshold: PremiumThreshold) => void;
  takeProfit?: boolean;
  multiple?: boolean;
  disabled?: boolean;
  detail?: ReactNode;
}) {
  const inputId = useId();

  return (
    <div className="premium-field">
      <label htmlFor={inputId}>{label}</label>
      <input
        id={inputId}
        name={name}
        type={multiple ? "text" : "number"}
        inputMode="decimal"
        aria-describedby={detail ? `${inputId}-detail` : undefined}
        value={threshold.value}
        onChange={(event) => onChange({ ...threshold, value: event.target.value })}
        min={multiple ? undefined : "0.0001"}
        max={takeProfit && threshold.unit === "percent" && !multiple ? 100 : undefined}
        step={multiple ? undefined : "0.0001"}
        disabled={disabled}
        required
      />
      <select
        name={name ? `${name}_unit` : undefined}
        aria-label={`${label} unit`}
        value={threshold.unit}
        onChange={(event) => onChange({ ...threshold, unit: event.target.value as PremiumUnit })}
        disabled={disabled}
      >
        <option value="points">Points</option>
        <option value="percent">Percentage</option>
      </select>
      {detail && <p className="hint premium-field-detail" id={`${inputId}-detail`}>{detail}</p>}
    </div>
  );
}
