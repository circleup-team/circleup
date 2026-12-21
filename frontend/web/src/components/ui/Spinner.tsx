import './ui.css';

export type SpinnerSize = 'sm' | 'md' | 'lg';

export interface SpinnerProps {
  size?: SpinnerSize;
  label?: string;
}

export function Spinner({ size = 'md', label }: SpinnerProps) {
  return (
    <span className="cu-spinner-wrap" role="status" aria-live="polite">
      <span className={`cu-spinner cu-spinner-${size}`} aria-hidden="true" />
      {label ? <span>{label}</span> : <span className="cu-sr-only">Loading</span>}
    </span>
  );
}
