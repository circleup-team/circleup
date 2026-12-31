import { createPortal } from 'react-dom';
import { Spinner } from '../../components/ui/index.ts';
import './calls.css';

/** Stands in for the call screen while its code loads, so that accepting never shows the page behind. */
export function CallOpeningScreen() {
  const node = (
    <div className="cu-call-overlay cu-call-opening">
      <Spinner size="md" label="Connecting to the call..." />
    </div>
  );
  return typeof document === 'undefined' ? node : createPortal(node, document.body);
}
