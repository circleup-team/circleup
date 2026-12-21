import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert } from './Alert.tsx';
import { ToastContext, type ToastInput, type ToastItem } from './toastContext.ts';
import './ui.css';

export interface ToastProviderProps {
  children: ReactNode;
  defaultDurationMs?: number;
  maxVisible?: number;
}

const DEFAULT_DURATION_MS = 5000;
const DEFAULT_MAX_VISIBLE = 5;

export function ToastProvider({
  children,
  defaultDurationMs = DEFAULT_DURATION_MS,
  maxVisible = DEFAULT_MAX_VISIBLE,
}: ToastProviderProps) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const nextIdRef = useRef(1);

  const dismissToast = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearToasts = useCallback(() => {
    for (const timer of timersRef.current.values()) {
      clearTimeout(timer);
    }
    timersRef.current.clear();
    setToasts([]);
  }, []);

  const showToast = useCallback(
    (input: ToastInput) => {
      const id = input.id ?? `cu-toast-${nextIdRef.current++}`;
      const duration = input.durationMs ?? defaultDurationMs;
      const item: ToastItem = {
        id,
        tone: input.tone ?? 'info',
        title: input.title,
        message: input.message,
      };

      const existingTimer = timersRef.current.get(id);
      if (existingTimer) {
        clearTimeout(existingTimer);
        timersRef.current.delete(id);
      }

      setToasts((prev) => {
        const withoutDuplicate = prev.filter((entry) => entry.id !== id);
        return [...withoutDuplicate, item].slice(-Math.max(1, maxVisible));
      });

      if (duration > 0) {
        const timer = setTimeout(() => {
          timersRef.current.delete(id);
          setToasts((prev) => prev.filter((entry) => entry.id !== id));
        }, duration);
        timersRef.current.set(id, timer);
      }

      return id;
    },
    [defaultDurationMs, maxVisible]
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const value = useMemo(
    () => ({ toasts, showToast, dismissToast, clearToasts }),
    [toasts, showToast, dismissToast, clearToasts]
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      {toasts.length > 0 && (
        <div className="cu-toast-region" aria-live="polite" aria-label="Notifications">
          {toasts.map((toast) => (
            <div key={toast.id} className="cu-toast-item">
              <Alert
                tone={toast.tone}
                title={toast.title}
                onDismiss={() => dismissToast(toast.id)}
                dismissLabel="Close notification"
              >
                {toast.message}
              </Alert>
            </div>
          ))}
        </div>
      )}
    </ToastContext.Provider>
  );
}
