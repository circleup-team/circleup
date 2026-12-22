import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { Badge } from './Badge.tsx';
import './ui.css';

export interface TabItem<T extends string = string> {
  id: T;
  label: string;
  badge?: string | number;
  disabled?: boolean;
  panel?: ReactNode;
}

export interface TabsProps<T extends string = string> {
  items: readonly TabItem<T>[];
  value: T;
  onChange: (nextValue: T) => void;
  ariaLabel?: string;
  wrap?: boolean;
  className?: string;
}

export function Tabs<T extends string = string>({
  items,
  value,
  onChange,
  ariaLabel = 'Tabs',
  wrap = false,
  className,
}: TabsProps<T>) {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const activeTab = items.find((item) => item.id === value);

  function focusAndSelect(nextIndex: number) {
    const target = items[nextIndex];
    if (!target || target.disabled) {
      return;
    }
    buttonRefs.current[nextIndex]?.focus();
    onChange(target.id);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) {
    const enabledIndices = items
      .map((item, idx) => (item.disabled ? -1 : idx))
      .filter((idx) => idx >= 0);
    if (enabledIndices.length === 0) {
      return;
    }
    const pos = enabledIndices.indexOf(currentIndex);
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      focusAndSelect(enabledIndices[(pos + 1) % enabledIndices.length]!);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      focusAndSelect(
        enabledIndices[(pos - 1 + enabledIndices.length) % enabledIndices.length]!
      );
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusAndSelect(enabledIndices[0]!);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusAndSelect(enabledIndices[enabledIndices.length - 1]!);
    }
  }

  return (
    <div className={['cu-tabs', className ?? ''].filter(Boolean).join(' ')}>
      <div
        role="tablist"
        aria-label={ariaLabel}
        className={['cu-tablist', wrap ? 'cu-tablist-wrap' : ''].filter(Boolean).join(' ')}
      >
        {items.map((item, index) => {
          const selected = item.id === value;
          return (
            <button
              key={item.id}
              ref={(el) => {
                buttonRefs.current[index] = el;
              }}
              type="button"
              role="tab"
              id={`cu-tab-${item.id}`}
              aria-selected={selected}
              aria-controls={item.panel ? `cu-tabpanel-${item.id}` : undefined}
              tabIndex={selected ? 0 : -1}
              disabled={item.disabled}
              className={['cu-tab', selected ? 'cu-tab-active' : '']
                .filter(Boolean)
                .join(' ')}
              onClick={() => onChange(item.id)}
              onKeyDown={(event) => handleKeyDown(event, index)}
            >
              <span>{item.label}</span>
              {item.badge !== undefined && (
                <Badge tone={selected ? 'accent' : 'neutral'}>{item.badge}</Badge>
              )}
            </button>
          );
        })}
      </div>

      {activeTab?.panel !== undefined && (
        <div
          role="tabpanel"
          id={`cu-tabpanel-${activeTab.id}`}
          aria-labelledby={`cu-tab-${activeTab.id}`}
          className="cu-tabpanel"
        >
          {activeTab.panel}
        </div>
      )}
    </div>
  );
}
