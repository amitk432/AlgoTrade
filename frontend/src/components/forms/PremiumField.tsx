import { useId, type ReactNode } from "react";
import type { PremiumThreshold, PremiumUnit } from "../../api/backtestApi";
import { CustomSelect } from "../ui/CustomSelect";

const UNIT_OPTIONS = [
  { value: "points", label: "Points", description: "Fixed combined premium points" },
  { value: "percent", label: "%", description: "Percentage of combined entry premium" },
];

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
      <label className="field-sub" htmlFor={inputId}>{label}</label>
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
      <div className="premium-unit-select">
        <CustomSelect
          name={name ? `${name}_unit` : undefined}
          ariaLabel={`${label} unit`}
          value={threshold.unit}
          options={UNIT_OPTIONS}
          disabled={disabled}
          onChange={(val) => {
            const nextUnit = val as PremiumUnit;
            const nextValue =
              !multiple && nextUnit === "percent" && threshold.unit !== "percent"
                ? "50"
                : threshold.value;
            onChange({ ...threshold, unit: nextUnit, value: nextValue });
          }}
        />
      </div>
      {detail && <p className="hint premium-field-detail" id={`${inputId}-detail`}>{detail}</p>}
    </div>
  );
}
