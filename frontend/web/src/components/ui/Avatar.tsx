import { avatarColour, initials } from './avatarColours.ts';
import './ui.css';

export interface AvatarProps {
  id: string;
  name: string;
  size?: number;
}

export function Avatar({ id, name, size = 48 }: AvatarProps) {
  return (
    <span
      className="cu-avatar"
      aria-hidden="true"
      style={{ width: size, height: size, fontSize: size * 0.38, background: avatarColour(id) }}
    >
      {initials(name)}
    </span>
  );
}
