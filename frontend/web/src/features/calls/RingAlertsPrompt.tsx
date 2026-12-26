import { useState } from 'react';
import { Badge, Button, Card } from '../../components/ui/index.ts';
import { useOptionalCalls } from './callsContext.ts';
import { describeRingAlertPermission, type RingAlertPermission } from './ringAlerts.ts';
import './calls.css';
import { BRAND_NAME } from '../../shared/brand.ts';

export interface RingAlertsPromptProps {
  onEnable: () => void;
  onDismiss: () => void;
}

/**
 * Asks once to turn on call alerts, so a call can ring while CircleUp is in the background. Browsers
 * only show the permission question after a click, so it cannot be asked when a call arrives.
 */
export function RingAlertsPrompt({ onEnable, onDismiss }: RingAlertsPromptProps) {
  return (
    <div className="cu-ring-prompt" role="region" aria-label="Call alerts">
      <div className="cu-ring-prompt-text">
        <strong>Hear group calls in the background</strong>
        <span>Turn on notifications so a call rings even when {BRAND_NAME} is not the open tab or app.</span>
      </div>
      <div className="cu-ring-prompt-actions">
        <Button variant="ghost" size="sm" onClick={onDismiss}>
          Not now
        </Button>
        <Button variant="primary" size="sm" onClick={onEnable}>
          Turn on
        </Button>
      </div>
    </div>
  );
}

export interface RingAlertsSettingsViewProps {
  permission: RingAlertPermission;
  soundOn: boolean;
  busy?: boolean;
  /** Result of the last test alert: shown, or could not be shown. */
  testResult?: 'sent' | 'failed' | null;
  onEnable: () => void;
  onToggleSound: () => void;
  onTest: () => void;
}

const PERMISSION_BADGE: Record<RingAlertPermission, { tone: 'success' | 'danger' | 'neutral' | 'warning'; label: string }> = {
  granted: { tone: 'success', label: 'Notifications on' },
  denied: { tone: 'danger', label: 'Blocked' },
  default: { tone: 'neutral', label: 'Notifications off' },
  unsupported: { tone: 'warning', label: 'Not available' },
};

/** Call alert settings on /calls: notification permission, ringtone, and a test alert. */
export function RingAlertsSettingsView({
  permission,
  soundOn,
  busy = false,
  testResult = null,
  onEnable,
  onToggleSound,
  onTest,
}: RingAlertsSettingsViewProps) {
  const badge = PERMISSION_BADGE[permission];
  return (
    <Card title="Call alerts" subtitle="How an incoming call reaches you on this device." actions={<Badge tone={badge.tone}>{badge.label}</Badge>}>
      <div className="cu-ring-settings">
        <p className="cu-ring-settings-text">{describeRingAlertPermission(permission)}</p>
        <div className="cu-ring-settings-actions">
          {permission === 'default' && (
            <Button variant="primary" size="sm" loading={busy} onClick={onEnable}>
              Turn on notifications
            </Button>
          )}
          {permission === 'granted' && (
            <Button variant="secondary" size="sm" loading={busy} onClick={onTest}>
              Send a test alert
            </Button>
          )}
          <button
            type="button"
            className={`cu-call-toggle${soundOn ? ' cu-call-toggle-on' : ''}`}
            aria-pressed={soundOn}
            onClick={onToggleSound}
          >
            {soundOn ? 'Ringtone on' : 'Ringtone off'}
          </button>
        </div>
        {testResult === 'sent' && (
          <p className="cu-ring-settings-text" role="status">
            Test alert sent. Switch to another tab or app to see how calls will look.
          </p>
        )}
        {testResult === 'failed' && (
          <p className="cu-ring-settings-text" role="alert">
            The browser did not show the alert. Check that notifications are allowed for this site and for the browser.
          </p>
        )}
      </div>
    </Card>
  );
}

/** {@link RingAlertsSettingsView} wired to the calls context; renders nothing outside a CallsProvider. */
export function RingAlertsSettings() {
  const calls = useOptionalCalls();
  const [busy, setBusy] = useState(false);
  const [testResult, setTestResult] = useState<'sent' | 'failed' | null>(null);
  if (!calls) {
    return null;
  }
  const { ringAlerts } = calls;

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    try {
      await task();
    } finally {
      setBusy(false);
    }
  };

  return (
    <RingAlertsSettingsView
      permission={ringAlerts.permission}
      soundOn={ringAlerts.soundOn}
      busy={busy}
      testResult={testResult}
      onEnable={() =>
        void run(async () => {
          await ringAlerts.enable();
        })
      }
      onToggleSound={() => ringAlerts.setSoundOn(!ringAlerts.soundOn)}
      onTest={() =>
        void run(async () => {
          setTestResult((await ringAlerts.sendTest()) ? 'sent' : 'failed');
        })
      }
    />
  );
}
