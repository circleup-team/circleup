import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Button, Spinner } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { locationApi, type Marker, type Point, type Share } from './api.ts';
import { feed } from './live.ts';
import { PlaceSearchBox } from './PlaceSearchBox.tsx';
import { formatPinLabel, type PlaceResult } from './placeSearch.ts';
import { mapSession } from './session.ts';
import { MapCanvas } from './MapCanvas.tsx';
import './location.css';
import { formatClock } from '../../shared/preferences/index.ts';

type Props = {
  groupId: string;
  groupName: string;
  /** Group owners and admins may delete the pins of others. */
  canDeletePins?: boolean;
};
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

function Workspace({ groupId, groupName, canDeletePins, userId }: Props & { userId: string }) {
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
    <header><h2>Location</h2>
      {rules && <span className={connected ? 'online' : ''}>{live ? "I'm sharing" : connected ? 'Live updates' : groupName}</span>}
      <Button variant="secondary" size="sm" disabled={busy} onClick={session.refresh}>Refresh</Button>
    </header>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!rules && !error && <Spinner label="Loading location..." />}
    {rules && <>
      <ShareSheet key={rules.maxLiveShareDurationMinutes} session={session} live={live} max={rules.maxLiveShareDurationMinutes}
        busy={busy} tracking={tracking} />
      <MapPreview markers={markers} userId={userId} />
      <Locations markers={markers} user={userId} busy={busy} canDeletePins={canDeletePins} remove={session.remove} />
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

function ShareSheet({ session, live, max, busy, tracking }: {
  session: Session; live?: Share; max: number; busy: boolean; tracking: boolean;
}) {
  const [choice, choose] = useState(max >= 15 ? '15' : String(max));
  const [pickedPlace, setPickedPlace] = useState<PlaceResult | null>(null);
  const duration = Number(choice);
  const start = () => {
    let geo: Geolocation | undefined;
    try { geo = navigator.geolocation; } catch { /* blocked by the browser */ }
    void session.start(duration, geo, window.isSecureContext);
  };
  const sendCurrent = () => {
    let geo: Geolocation | undefined;
    try { geo = navigator.geolocation; } catch { /* blocked by the browser */ }
    if (!geo || !window.isSecureContext) {
      void session.start(duration, geo, window.isSecureContext);
      return;
    }
    geo.getCurrentPosition(({ coords }) => {
      void session.pin({ lat: coords.latitude, lng: coords.longitude }, '');
    }, () => {
      void session.start(duration, undefined, true);
    }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 });
  };
  const sendPlace = async () => {
    if (!pickedPlace) return;
    await session.pin({ lat: pickedPlace.lat, lng: pickedPlace.lng }, formatPinLabel(pickedPlace));
    setPickedPlace(null);
  };
  return <div className="cu-map-share">
    {live ? <div className="cu-loc-sharing-banner" role="status">
      <span className="cu-loc-sharing-dot" aria-hidden="true" />
      <div className="cu-loc-sharing-text">
        <strong>Location</strong>
        <span>{tracking ? "I'm sharing" : 'Share active · paused'} · <Countdown end={live.expiresAt!} /></span>
      </div>
      {!tracking && <Button size="sm" disabled={busy} onClick={start}>Resume</Button>}
      <Button size="sm" variant="danger" disabled={busy} onClick={() => void session.stop()}>Stop</Button>
    </div> : <>
      <PlaceSearchBox
        variant="inline"
        disabled={busy}
        onSelect={setPickedPlace}
        onClear={() => setPickedPlace(null)}
      />
      {pickedPlace && (
        <div className="cu-loc-selected-place" role="status">
          <div className="cu-loc-selected-place-copy">
            <strong>{pickedPlace.name}</strong>
            {pickedPlace.address && <span>{pickedPlace.address}</span>}
          </div>
          <Button type="button" size="sm" disabled={busy} onClick={() => void sendPlace()}>Send place</Button>
          <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => setPickedPlace(null)}>Clear</Button>
        </div>
      )}
      <form onSubmit={e => { e.preventDefault(); start(); }}>
        <label>Live duration
          <select value={choice} onChange={e => choose(e.target.value)}>
            {[15, 60, 480].filter(n => n <= max).map(n =>
              <option key={n} value={n}>{n === 15 ? '15 minutes' : n === 60 ? '1 hour' : '8 hours'}</option>)}
          </select>
        </label>
        <Button type="button" variant="secondary" disabled={busy} onClick={sendCurrent}>Send Current Location</Button>
        <Button type="submit" disabled={busy}>Share Live Location</Button>
      </form>
    </>}
  </div>;
}

function MapPreview({ markers, userId }: { markers: Marker[]; userId: string }) {
  const select = useCallback((_p: Point) => undefined, []);
  return <MapCanvas markers={markers} select={select} currentUserId={userId} />;
}

export function Locations({ markers, user, busy, canDeletePins = false, remove }: {
  markers: Marker[]; user: string; busy: boolean; canDeletePins?: boolean; remove: (id: string) => void;
}) {
  if (!markers.length) return <p>No live positions or pins here yet.</p>;
  return <ul>{markers.map(m => <li key={m.shareId}>
    <strong>{m.type === 'LIVE' ? 'Live' : 'Pin'}</strong>
    <span>{m.name} · {m.type === 'LIVE' ? 'Until ' + formatClock(new Date(m.expiresAt!)) : m.label || 'Shared location'}</span>
    {m.type === 'PIN' && (canDeletePins || m.userId === user) &&
      <Button size="sm" variant="danger" disabled={busy} onClick={() => remove(m.shareId)}>Delete pin</Button>}
  </li>)}</ul>;
}
