import { Icon, type IconName } from '../../components/ui/index.ts';

/** One line of a settings menu. */
export function SettingsRow({
  icon,
  label,
  value,
  danger = false,
  disabled = false,
  expanded,
  onClick,
}: {
  icon: IconName;
  label: string;
  value?: string;
  danger?: boolean;
  disabled?: boolean;
  /** For a row that opens something below itself. */
  expanded?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`cu-settings-item${danger ? ' cu-settings-item-danger' : ''}`}
      disabled={disabled}
      aria-expanded={expanded}
      onClick={onClick}
    >
      <Icon name={icon} />
      <span className="cu-settings-item-label">{label}</span>
      {value && <span className="cu-settings-item-value">{value}</span>}
    </button>
  );
}
