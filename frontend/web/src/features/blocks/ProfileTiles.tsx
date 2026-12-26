import { Icon, type IconName } from '../../components/ui/index.ts';
import './blocks.css';

export interface ProfileTile {
  id: string;
  icon: IconName;
  label: string;
  /** For screen readers and the tooltip, when the label alone does not say enough. */
  title?: string;
  busy?: boolean;
  disabled?: boolean;
  danger?: boolean;
  /** Set on a tile that opens a menu: whether it is open. */
  expanded?: boolean;
  onSelect: () => void;
}

/** What can be done with someone, as equal tiles with the icon above the label. */
export function ProfileTiles({ tiles }: { tiles: readonly ProfileTile[] }) {
  return (
    <div className="cu-tiles">
      {tiles.map(({ id, icon, label, title, busy, disabled, danger, expanded, onSelect }) => (
        <button
          key={id}
          type="button"
          className={danger ? 'cu-tile cu-tile-danger' : 'cu-tile'}
          aria-label={title}
          title={title}
          aria-busy={busy}
          aria-haspopup={expanded === undefined ? undefined : 'menu'}
          aria-expanded={expanded}
          disabled={disabled || busy}
          onClick={onSelect}
        >
          <Icon name={icon} size={24} />
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
}
