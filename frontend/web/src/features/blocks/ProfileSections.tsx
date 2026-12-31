import { Icon, type IconName } from '../../components/ui/index.ts';

export type ProfileSection = 'photos' | 'videos' | 'folders' | 'expenses' | 'payments' | 'events' | 'map';

const SECTIONS: readonly [ProfileSection, IconName, string][] = [
  ['photos', 'image', 'Photos'],
  ['videos', 'video', 'Videos'],
  ['folders', 'archive', 'Folders'],
  ['expenses', 'receipt', 'Expenses'],
  ['payments', 'card', 'Payments'],
  ['events', 'calendar', 'Events'],
  ['map', 'pin', 'Map'],
];

export interface ProfileSectionsProps {
  label: string;
  onOpen: (section: ProfileSection) => void;
  hidden?: readonly ProfileSection[];
}

/** The row on the page of a group or a person that opens what belongs to their chat. */
export function ProfileSections({ label, onOpen, hidden = [] }: ProfileSectionsProps) {
  return (
    <nav className="cu-info-sections" aria-label={label}>
      {SECTIONS.filter(([id]) => !hidden.includes(id)).map(([id, icon, name]) => (
        <button key={id} type="button" onClick={() => onOpen(id)}>
          <span className="cu-info-section-icon" aria-hidden="true">
            <Icon name={icon} size={16} />
          </span>
          <span>{name}</span>
        </button>
      ))}
    </nav>
  );
}
