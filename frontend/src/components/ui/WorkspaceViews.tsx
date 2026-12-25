/** Related tasks within the current workspace. */
export function WorkspaceViews<T extends string>({ label, options, value, onChange }: {
  label: string;
  options: readonly { value: T; label: string; disabled?: boolean }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="workspace-views" role="group" aria-label={label}>
      {options.map(option => (
        <button key={option.value} type="button" aria-pressed={value === option.value}
          disabled={option.disabled}
          onClick={event => {
            event.currentTarget.scrollIntoView({ inline: "center", block: "nearest" }); // tabs scroll sideways on phones
            onChange(option.value);
          }}>
          {option.label}
        </button>
      ))}
    </div>
  );
}
