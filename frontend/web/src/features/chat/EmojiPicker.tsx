import { useEffect, useRef } from 'react';
import { EMOJI_GROUPS } from './emoji.ts';

export interface EmojiPickerProps {
  onPick: (emoji: string) => void;
  onClose: () => void;
}

/** A small emoji panel above the composer; it stays open so several can be picked. */
export function EmojiPicker({ onPick, onClose }: EmojiPickerProps) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element;
      // The emoji button closes the panel with its own click.
      if (!ref.current?.contains(target) && !target.closest('[aria-label="Emoji"]')) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  return (
    <div className="cu-emoji-picker" ref={ref} role="dialog" aria-label="Choose an emoji">
      {EMOJI_GROUPS.map((group) => (
        <section key={group.label}>
          <h3>{group.label}</h3>
          <div className="cu-emoji-grid">
            {group.emoji.map((emoji) => (
              <button key={emoji} type="button" onClick={() => onPick(emoji)}>
                {emoji}
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
