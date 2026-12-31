import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon.tsx';
import { ToastContext, type NoticeText, type ToastInput, type ToastItem } from './toastContext.ts';
import './ui.css';

export interface ToastProviderProps {
  children: ReactNode;
  defaultDurationMs?: number;
  maxVisible?: number;
}

const EMPTY_TOASTS: ToastItem[] = [];
const NOTICE_MS = 2500;

/** Provides the toast context: toasts are disabled across the workspace, only the few notices show. */
export function ToastProvider({ children }: ToastProviderProps) {
  const nextIdRef = useRef(1);

  const dismissToast = useCallback((_id: string) => {}, []);
  const clearToasts = useCallback(() => {}, []);
  const showToast = useCallback((input: ToastInput) => input.id ?? `cu-toast-${nextIdRef.current++}`, []);

  const [notice, setNotice] = useState<{ id: number; text: NoticeText } | null>(null);
  const showNotice = useCallback((text: NoticeText) => setNotice({ id: nextIdRef.current++, text }), []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const value = useMemo(
    () => ({ toasts: EMPTY_TOASTS, showToast, dismissToast, clearToasts, showNotice }),
    [showToast, dismissToast, clearToasts, showNotice]
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      {typeof document !== 'undefined' &&
        createPortal(
          <div className="cu-notice-region" role="status">
            {notice && (
              <div key={notice.id} className="cu-notice">
                <Icon name="check" size={18} />
                {notice.text}
              </div>
            )}
          </div>,
          document.body,
        )}
    </ToastContext.Provider>
  );
}
