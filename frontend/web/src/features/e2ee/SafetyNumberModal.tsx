import { useEffect, useState } from 'react';
import { Button, Modal } from '../../components/ui/index.ts';

export interface SafetyNumberModalProps {
  open: boolean;
  title: string;
  loadFingerprint: () => Promise<string | null>;
  onClose: () => void;
}

/** Shows the 60-digit safety number so users can verify no server key swap occurred. */
export function SafetyNumberModal({ open, title, loadFingerprint, onClose }: SafetyNumberModalProps) {
  const [fingerprint, setFingerprint] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setFingerprint(null);
    loadFingerprint()
      .then((value) => {
        if (!cancelled) setFingerprint(value);
      })
      .catch(() => {
        if (!cancelled) setFingerprint(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, loadFingerprint]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      subtitle="Compare these 60 digits with the other member in person or over another trusted channel."
      size="sm"
      footer={
        <Button size="sm" variant="secondary" onClick={onClose}>
          Done
        </Button>
      }
    >
      {loading ? (
        <p className="cu-chat-hint">Calculating safety number…</p>
      ) : fingerprint ? (
        <pre
          style={{
            margin: 0,
            padding: '14px',
            borderRadius: '10px',
            background: 'var(--panel)',
            border: '1px solid var(--border)',
            textAlign: 'center',
            fontSize: '1rem',
            letterSpacing: '0.06em',
            lineHeight: 1.7,
            whiteSpace: 'pre-wrap',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {fingerprint}
        </pre>
      ) : (
        <p className="cu-chat-hint">Encryption keys are not yet registered for all participants.</p>
      )}
    </Modal>
  );
}
