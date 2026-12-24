import './ui.css';

const COLOURS = ['#c4513f', '#b8651b', '#7a5cc9', '#3a8a3e', '#1f8296', '#2f74c0', '#bd4c7e'];

/** The same person or group always gets the same colour. */
function avatarColour(id: string): string {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return COLOURS[hash % COLOURS.length]!;
}

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = Array.from(words[0] ?? '?')[0] ?? '?';
  const last = words.length > 1 ? (Array.from(words[words.length - 1]!)[0] ?? '') : '';
  return (first + last).toUpperCase();
}

export interface AvatarProps {
  id: string;
  name: string;
  size?: number;
}

export function Avatar({ id, name, size = 48 }: AvatarProps) {
  return (
    <span className="cu-avatar" aria-hidden="true"
      style={{ width: size, height: size, fontSize: size * 0.38, background: avatarColour(id) }}>
      {initials(name)}
    </span>
  );
}

/** The colour of a sender's name above their messages. */
export function nameColourIndex(id: string): number {
  return COLOURS.indexOf(avatarColour(id));
}
