export interface SwitchProps {
  label: string;
  hint?: string;
  on: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}

/** A row with an on / off switch; the whole row can be clicked. */
export function Switch({ label, hint, on, disabled = false, onChange }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={disabled}
      className="cu-settings-choice cu-settings-switch"
      onClick={() => onChange(!on)}
    >
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <span className={`cu-switch${on ? ' cu-switch-on' : ''}`} aria-hidden="true">
        <span className="cu-switch-thumb" />
      </span>
    </button>
  );
}
