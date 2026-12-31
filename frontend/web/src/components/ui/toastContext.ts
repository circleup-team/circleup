import { createContext, useContext } from 'react';
import type { AlertTone } from './Alert.tsx';

export interface ToastInput {
  id?: string;
  tone?: AlertTone;
  title?: string;
  message: string;
  durationMs?: number;
}

export interface ToastItem extends Required<Pick<ToastInput, 'id' | 'tone' | 'message'>> {
  title?: string;
}

/** The only messages that still pop up; every other toast stays off (#306). */
export type NoticeText = 'Saved' | 'Group created' | 'Link copied' | 'Request sent' | 'Friend added';

export interface ToastContextValue {
  toasts: readonly ToastItem[];
  showToast: (toast: ToastInput) => string;
  dismissToast: (id: string) => void;
  clearToasts: () => void;
  /** Shows a short confirmation for a moment. */
  showNotice: (text: NoticeText) => void;
}

export const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return ctx;
}
