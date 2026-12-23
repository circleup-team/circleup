import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Button, Spinner } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { locationApi, type Marker, type Point, type Share } from './api.ts';
import { feed } from './live.ts';
import { mapSession } from './session.ts';
import { MapCanvas } from './MapCanvas.tsx';
import './location.css';

type Props = { groupId: string; groupName: string };
type Session = ReturnType<typeof mapSession>;

export function GroupMap(props: Props) {
  const { user, isInitializing, isAuthenticated } = useAuth();
  if (!user || !isAuthenticated || isInitializing) return null;
  return <Workspace key={user.id + '/' + props.groupId} {...props} userId={user.id} />;
}

function useLocationSocket(session: Session, group: string, enabled: boolean) {
  const { apiBaseUrl, accessToken } = useAuth();
  useEffect(() => {
    if (enabled && accessToken) {
      return feed(apiBaseUrl, group, accessToken, session.online, session.onEvent, session.offline);
    }
  }, [apiBaseUrl, accessToken, enabled, group, session]);
}

function Workspace({ groupId, groupName, userId }: Props & { userId: string }) {
  const { authorizedFetch } = useAuth();
  const session = useMemo(() => mapSession(groupId, userId, locationApi(groupId, authorizedFetch)),
    [groupId, userId, authorizedFetch]);
  const state = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  const { rules, markers, busy, live, tracking, error, connected, notice } = state;
  useEffect(() => {
    const visibility = () => document.hidden ? session.close() : session.open();
    visibility();
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', session.close);
    window.addEventListener('pageshow', visibility);
    const tick = setInterval(session.tick, 1000);
    const poll = setInterval(session.poll, 30000);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', session.close);
      window.removeEventListener('pageshow', visibility);
      session.close();
    };
  }, [session]);
  useLocationSocket(session, groupId, !!rules);
  return <section className="cu-location" aria-label="Group location">
    <header><h2>{groupName} map</h2>
      {rules && <span className={connected ? 'online' : ''}>{connected ? 'Live updates' : 'Snapshot · positions may be stale'}</span>}
      <Button variant="secondary" size="sm" disabled={busy} onClick={session.refresh}>Refresh map</Button>
    </header>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!rules && !error && <Spinner label="Loading map..." />}
    {rules && <>
      <ShareSheet key={rules.maxLiveShareDurationMinutes} group={groupName} session={session} live={live} max={rules.maxLiveShareDurationMinutes}
        busy={busy} tracking={tracking} />
      <PinButton markers={markers} busy={busy} session={session} />
      <Locations markers={markers} user={userId} busy={busy} remove={session.remove} />
    </>}
  </section>;
}

function Countdown({ end }: { end: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((Date.parse(end) - now) / 1000));
  return <strong role="timer" aria-label="Sharing time remaining">{Math.floor(seconds / 60)}m {seconds % 60}s left</strong>;
}

function ShareSheet({ group, session, live, max, busy, tracking }: {
  group: string; session: Session; live?: Share; max: number; busy: boolean; tracking: boolean;
}) {
  const [choice, choose] = useState(max >= 15 ? '15' : 'custom');
  const [minutes, change] = useState('');
  const duration = Number(choice === 'custom' ? minutes : choice);
  const start = () => {
    let geo: Geolocation | undefined;
    try { geo = navigator.geolocation; } catch { /* blocked by the browser */ }
    void session.start(duration, geo, window.isSecureContext);
  };
  return <div className="cu-map-share">
    <p>Members of <b>{group}</b> can see your location until you stop or time runs out.
      Leaving or hiding this map pauses device updates. Your last position may remain visible.</p>
    {live ? <div className="cu-map-session">
      <span>{tracking ? 'Sharing live' : 'Share active · device paused'}</span>
      <Countdown end={live.expiresAt!} />
      {!tracking && <Button disabled={busy} onClick={start}>Resume updates</Button>}
      <Button variant="danger" onClick={() => void session.stop()}>Stop sharing</Button>
    </div> : <form onSubmit={e => { e.preventDefault(); start(); }}>
      <label>Share for
        <select value={choice} onChange={e => choose(e.target.value)}>
          {[15, 60, 480].filter(n => n <= max).map(n =>
            <option key={n} value={n}>{n === 15 ? '15 minutes' : n === 60 ? '1 hour' : '8 hours'}</option>)}
          <option value="custom">Custom</option>
        </select>
      </label>
      {choice === 'custom' && <label>Minutes (1–{max})
        <input type="number" inputMode="numeric" min="1" max={max} required value={minutes} onChange={e => change(e.target.value)} />
      </label>}
      <Button type="submit" disabled={busy}>Start sharing</Button>
    </form>}
  </div>;
}

function PinButton({ markers, busy, session }: { markers: Marker[]; busy: boolean; session: Session }) {
  const [point, setPoint] = useState<Point>();
  const [version, bump] = useState(0);
  const select = useCallback((p: Point) => { setPoint(p); bump(n => n + 1); }, []);
  return <>
    <MapCanvas markers={markers} select={select} />
    <p>Click the map or enter coordinates to place a pin. OpenStreetMap receives tile requests for the area in view.</p>
    <form className="cu-pin-form" autoComplete="off" key={version} onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      void session.pin({ lat: Number(data.get('lat')), lng: Number(data.get('lng')) }, String(data.get('label')));
    }}>
      <label>Latitude<input name="lat" type="number" step="any" required min="-90" max="90" defaultValue={point?.lat.toFixed(6)} /></label>
      <label>Longitude<input name="lng" type="number" step="any" required min="-180" max="180" defaultValue={point?.lng.toFixed(6)} /></label>
      <label>Label (optional)<input name="label" maxLength={255} /></label>
      <Button type="submit" variant="secondary" disabled={busy}>Add pin</Button>
    </form>
  </>;
}

export function Locations({ markers, user, busy, remove }: {
  markers: Marker[]; user: string; busy: boolean; remove: (id: string) => void;
}) {
  if (!markers.length) return <p>No live positions or pins in this group yet.</p>;
  return <ul>{markers.map(m => <li key={m.shareId}>
    <strong>{m.type === 'LIVE' ? 'Live' : 'Pin'}</strong>
    <span>{m.name} · {m.type === 'LIVE' ? 'Until ' + new Date(m.expiresAt!).toLocaleTimeString() : m.label || 'Unlabelled pin'}</span>
    <span className="cu-map-coordinates">{m.lat.toFixed(5)}, {m.lng.toFixed(5)}</span>
    {m.type === 'PIN' && m.userId === user &&
      <Button size="sm" variant="danger" disabled={busy} onClick={() => remove(m.shareId)}>Delete pin</Button>}
  </li>)}</ul>;
}
