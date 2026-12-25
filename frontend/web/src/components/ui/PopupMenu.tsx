import { Fragment, useEffect, useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon.tsx';
import './ui.css';

export interface MenuItem {
  id: string;
  label: string;
  icon: IconName;
  onSelect?: () => void;
  /** Shown disabled with a "Coming soon" note. */
  soon?: boolean;
  danger?: boolean;
  badge?: ReactNode;
  /** Draws a line above the item. */
  divider?: boolean;
}

export interface PopupMenuProps {
  label: string;
  items: readonly MenuItem[];
  onClose: () => void;
  className?: string;
  style?: CSSProperties;
  header?: ReactNode;
}

/** A floating menu: arrow keys move, Escape or a click outside closes. */
export function PopupMenu({ label, items, onClose, className = '', style, header }: PopupMenuProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const menu = ref.current;
    menu?.querySelector<HTMLElement>('[role=menuitem]:not(:disabled)')?.focus({ preventScroll: true });
    const onPointerDown = (event: PointerEvent) => {
      // The button that opened the menu closes it with its own click.
      const target = event.target as Node;
      if (!menu?.contains(target) && !opener?.contains(target)) onCloseRef.current();
    };
    const onWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCloseRef.current();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onWindowKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onWindowKeyDown);
      if (menu?.contains(document.activeElement) || document.activeElement === document.body) {
        opener?.focus({ preventScroll: true });
      }
    };
  }, []);

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
      return;
    }
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const buttons = [...(ref.current?.querySelectorAll<HTMLElement>('[role=menuitem]:not(:disabled)') ?? [])];
    const index = buttons.indexOf(document.activeElement as HTMLElement);
    buttons[(index + step + buttons.length) % buttons.length]?.focus();
  }

  return (
    <div ref={ref} role="menu" aria-label={label} className={`cu-popup-menu ${className}`} style={style} onKeyDown={handleKeyDown}>
      {header}
      {items.map((item) => (
        <Fragment key={item.id}>
          {item.divider && <div className="cu-popup-divider" role="separator" />}
          <button
            type="button"
            role="menuitem"
            disabled={item.soon}
            className={['cu-popup-item', item.danger ? 'cu-popup-item-danger' : ''].filter(Boolean).join(' ')}
            onClick={() => {
              onClose();
              item.onSelect?.();
            }}
          >
            <Icon name={item.icon} />
            <span className="cu-popup-label">{item.label}</span>
            {item.soon ? <span className="cu-soon">Coming soon</span> : item.badge}
          </button>
        </Fragment>
      ))}
    </div>
  );
}
