import { useCallback, useMemo, useRef, type ReactNode } from 'react';
import { ToastContext, type ToastInput, type ToastItem } from './toastContext.ts';
import './ui.css';

export interface ToastProviderProps {
  children: ReactNode;
  defaultDurationMs?: number;
  maxVisible?: number;
}

const EMPTY_TOASTS: ToastItem[] = [];

/** Provides the toast context with popups disabled across the workspace. */
export function ToastProvider({ children }: ToastProviderProps) {
  const nextIdRef = useRef(1);

  const dismissToast = useCallback((_id: string) => {}, []);
  const clearToasts = useCallback(() => {}, []);
  const showToast = useCallback((input: ToastInput) => input.id ?? `cu-toast-${nextIdRef.current++}`, []);

  const value = useMemo(
    () => ({ toasts: EMPTY_TOASTS, showToast, dismissToast, clearToasts }),
    [showToast, dismissToast, clearToasts]
  );

  return <ToastContext.Provider value={value}>{children}</ToastContext.Provider>;
}
