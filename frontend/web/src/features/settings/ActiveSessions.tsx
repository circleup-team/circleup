import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Icon, Spinner } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { timeAgo } from '../chat/presence.ts';
import { deviceName, isPhone } from './deviceName.ts';
import { createPrivacyClient, type SessionDto } from './privacyClient.ts';

/** Where you are signed in, and signing those devices out. */
export function ActiveSessions() {
  const { authorizedFetch } = useAuth();
  const client = useMemo(() => createPrivacyClient(authorizedFetch), [authorizedFetch]);
  const [sessions, setSessions] = useState<SessionDto[] | null>(null);
  const [ending, setEnding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () => client.listSessions().then(setSessions, (problem: Error) => setError(problem.message)),
    [client],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const end = async (what: string, action: () => Promise<void>) => {
    setEnding(what);
    setError(null);
    try {
      await action();
    } catch (problem) {
      setError((problem as Error).message);
    }
    await load(); // Also after a failure: the device may have signed out by itself.
    setEnding(null);
  };

  return <SessionList sessions={sessions} ending={ending} error={error}
    onEnd={(id) => void end(id, () => client.endSession(id))}
    onEndOthers={() => void end('others', () => client.endOtherSessions())} />;
}

export function SessionList({ sessions, ending, error, onEnd, onEndOthers }: {
  sessions: SessionDto[] | null;
  /** The session being signed out, or "others". */
  ending: string | null;
  error: string | null;
  onEnd: (id: string) => void;
  onEndOthers: () => void;
}) {
  // This device first; the others stay in the server's order, last used first.
  const rows = [...(sessions ?? [])].sort((a, b) => Number(b.current) - Number(a.current));
  const canEndOthers = rows.some((session) => session.current) && rows.length > 1;
  return (
    <section className="cu-settings-group" aria-labelledby="cu-settings-sessions">
      <h2 className="cu-settings-heading cu-settings-heading-row" id="cu-settings-sessions">
        Active sessions
      </h2>
      {error && <Alert tone="danger">{error}</Alert>}
      {!sessions && !error && <Spinner size="sm" label="Loading your devices..." />}
      <ul className="cu-settings-storage cu-settings-sessions">
        {rows.map((session) => {
          const name = deviceName(session.userAgent);
          return (
            <li key={session.id}>
              <Icon name={isPhone(session.userAgent) ? 'mobile' : 'monitor'} />
              <span className="cu-settings-session-name">
                {name}
                <small>{session.current ? 'This device' : `Active ${timeAgo(session.lastUsedAt)}`}</small>
              </span>
              {!session.current && (
                <Button
                  variant="secondary"
                  size="sm"
                  aria-label={`Sign out ${name}`}
                  loading={ending === session.id}
                  disabled={ending !== null}
                  onClick={() => onEnd(session.id)}
                >
                  Sign out
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {canEndOthers && (
        <button
          type="button"
          className="cu-settings-item cu-settings-item-danger"
          disabled={ending !== null}
          onClick={onEndOthers}
        >
          <Icon name="leave" />
          <span className="cu-settings-item-label">Sign out all other devices</span>
        </button>
      )}
    </section>
  );
}
