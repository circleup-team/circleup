import { useState, type FormEvent } from 'react';
import { Alert, Button, Icon, Input } from '../../components/ui/index.ts';
import { useE2ee } from './E2eeProvider.tsx';

/** Settings panel for MLS E2EE status and recovery passphrase backup / restore. */
export function E2eeSettings() {
  const { enabled, ready, deviceId, error: initError, createBackup, restoreBackup } = useE2ee();
  const [backupPass, setBackupPass] = useState('');
  const [backupConfirm, setBackupConfirm] = useState('');
  const [restorePass, setRestorePass] = useState('');
  const [busy, setBusy] = useState<'backup' | 'restore' | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  if (!enabled) return null;

  async function handleSaveBackup(event: FormEvent) {
    event.preventDefault();
    setNotice(null);
    if (backupPass.trim().length < 8) {
      setNotice({ tone: 'danger', text: 'Recovery passphrase must be at least 8 characters.' });
      return;
    }
    if (backupPass !== backupConfirm) {
      setNotice({ tone: 'danger', text: 'Passphrases do not match.' });
      return;
    }
    setBusy('backup');
    try {
      const saved = await createBackup(backupPass);
      setBackupPass('');
      setBackupConfirm('');
      setNotice({
        tone: 'success',
        text: `Encrypted key backup saved (version ${saved.version}). Keep your passphrase safe — CircleUp cannot reset it.`,
      });
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Unable to save recovery backup.' });
    } finally {
      setBusy(null);
    }
  }

  async function handleRestore(event: FormEvent) {
    event.preventDefault();
    setNotice(null);
    if (!restorePass.trim()) {
      setNotice({ tone: 'danger', text: 'Enter your recovery passphrase.' });
      return;
    }
    setBusy('restore');
    try {
      const ok = await restoreBackup(restorePass);
      setRestorePass('');
      setNotice(
        ok
          ? { tone: 'success', text: 'Encryption keys and message history restored on this device.' }
          : { tone: 'danger', text: 'No recovery backup was found for this account.' },
      );
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Unable to restore recovery backup.' });
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="cu-settings-group" aria-label="End-to-end encryption">
      <div className="cu-settings-row">
        <span className="cu-settings-icon" aria-hidden="true">
          <Icon name="lock" />
        </span>
        <span className="cu-settings-text">
          <strong>End-to-end encryption (MLS)</strong>
          <small>
            {ready && deviceId
              ? `Active on this device · ID ${deviceId.slice(0, 8)}`
              : initError ?? 'Initializing encryption keys…'}
          </small>
        </span>
      </div>

      {notice && (
        <div style={{ padding: '0 16px 12px' }}>
          <Alert tone={notice.tone} onDismiss={() => setNotice(null)}>
            {notice.text}
          </Alert>
        </div>
      )}

      <form onSubmit={(e) => void handleSaveBackup(e)} style={{ padding: '0 16px 16px', display: 'grid', gap: '10px' }}>
        <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-muted)' }}>
          Save a passphrase-encrypted backup of your MLS keys so you can unlock encrypted chats on a new browser or laptop.
        </p>
        <Input
          label="Recovery passphrase"
          type="password"
          autoComplete="new-password"
          value={backupPass}
          onChange={(e) => setBackupPass(e.target.value)}
          placeholder="At least 8 characters"
        />
        <Input
          label="Confirm passphrase"
          type="password"
          autoComplete="new-password"
          value={backupConfirm}
          onChange={(e) => setBackupConfirm(e.target.value)}
          placeholder="Re-enter passphrase"
        />
        <div>
          <Button type="submit" size="sm" loading={busy === 'backup'} disabled={!ready || busy !== null}>
            Save recovery backup
          </Button>
        </div>
      </form>

      <form
        onSubmit={(e) => void handleRestore(e)}
        style={{ padding: '12px 16px 16px', borderTop: '1px solid var(--border)', display: 'grid', gap: '10px' }}
      >
        <Input
          label="Restore from recovery passphrase"
          type="password"
          autoComplete="current-password"
          value={restorePass}
          onChange={(e) => setRestorePass(e.target.value)}
          placeholder="Enter saved recovery passphrase"
        />
        <div>
          <Button type="submit" variant="secondary" size="sm" loading={busy === 'restore'} disabled={busy !== null}>
            Restore keys on this device
          </Button>
        </div>
      </form>
    </section>
  );
}
