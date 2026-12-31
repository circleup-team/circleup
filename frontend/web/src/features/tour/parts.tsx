import type { CSSProperties, ReactNode } from 'react';
import { Avatar, Icon, type IconName } from '../../components/ui/index.ts';
import { press } from './press.ts';

/* What the clips of the tour are drawn with: small copies of our own screens, in the user's theme. */

export function Face({ name, size = 28 }: { name: string; size?: number }) {
  return <Avatar id={`tour-${name}`} name={name} size={size} />;
}

export function Two({ title, note }: { title: string; note?: ReactNode }) {
  return (
    <span className="cu-tour-two">
      <strong>{title}</strong>
      {note && <small>{note}</small>}
    </span>
  );
}

export function Phone({ bar, children }: { bar: ReactNode; children: ReactNode }) {
  return (
    <div className="cu-tour-phone">
      <div className="cu-tour-bar">{bar}</div>
      <div className="cu-tour-screen">{children}</div>
    </div>
  );
}

export function Heading({ children }: { children: string }) {
  return <strong>{children}</strong>;
}

export function ChatBar() {
  return (
    <>
      <Face name="Goa Trip" size={26} />
      <Two title="Goa Trip" note="4 members" />
    </>
  );
}

/** Letters that appear one after the other. */
export function Typed({ children }: { children: string }) {
  return (
    <span className="cu-tour-typed" style={{ '--letters': children.length } as CSSProperties}>
      {children}
    </span>
  );
}

export function Field({ label, children, pressed = false }: { label?: string; children?: ReactNode; pressed?: boolean }) {
  return (
    <div className="cu-tour-label">
      {label && <small>{label}</small>}
      <div className="cu-tour-field" {...press(pressed)}>
        {children}
      </div>
    </div>
  );
}

export function Key({ children, plain = false, pressed = false }: { children: ReactNode; plain?: boolean; pressed?: boolean }) {
  return (
    <span className={plain ? 'cu-tour-btn-plain' : 'cu-tour-btn'} {...press(pressed)}>
      {children}
    </span>
  );
}

/** Something that has just come: it fades in. */
export function Pop({ className = '', children }: { className?: string; children: ReactNode }) {
  return <div className={`cu-tour-pop ${className}`.trim()}>{children}</div>;
}

export type Attachment = 'Location' | 'Split expense' | 'Event';

const ATTACHMENTS: readonly [IconName, Attachment][] = [
  ['pin', 'Location'],
  ['receipt', 'Split expense'],
  ['calendar', 'Event'],
];

/** The message box. First its paper clip is pressed, then an entry of the menu. */
export function MessageBox({ clip = false, choose }: { clip?: boolean; choose?: Attachment }) {
  return (
    <div className="cu-tour-foot">
      {choose && (
        <Pop className="cu-tour-menu">
          {ATTACHMENTS.map(([icon, label]) => (
            <span key={label} className="cu-tour-item" {...press(label === choose)}>
              <Icon name={icon} size={15} />
              {label}
            </span>
          ))}
        </Pop>
      )}
      <div className="cu-tour-write">
        <span>Message</span>
        <span className="cu-tour-clip" {...press(clip)}>
          <Icon name="attach" size={16} />
        </span>
      </div>
    </div>
  );
}

/** A piece of a map. The pin glides to its next place. */
export function MapView({ x = 50, y = 50, small = false }: { x?: number; y?: number; small?: boolean }) {
  return (
    <div className={small ? 'cu-tour-map cu-tour-map-small' : 'cu-tour-map'}>
      <svg viewBox="0 0 200 100" preserveAspectRatio="xMidYMid slice">
        <path d="M-5 74 70 52 130 68 205 36M48 -5 70 52 62 105M150 -5 130 68 142 105M-5 24 58 19 150 10" />
      </svg>
      <span className="cu-tour-pin" style={{ left: `${x}%`, top: `${y}%` }}>
        <Icon name="pin" size={26} />
      </span>
    </div>
  );
}
