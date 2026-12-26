import { useEffect, useRef, useState } from 'react';
import type * as Leaflet from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Button, Icon } from '../../components/ui/index.ts';
import { PlaceSearchBox } from '../location/PlaceSearchBox.tsx';
import { formatPinLabel } from '../location/placeSearch.ts';
import '../location/location.css';
import type { EventPoint } from './eventLogic.ts';

const INDIA: Leaflet.LatLngTuple = [20.5937, 78.9629];
const PIN =
  '<svg viewBox="0 0 24 24" width="36" height="36" aria-hidden="true"><path d="M12 22s7-6.200 7-12a7 7 0 0 0-14 0c0 5.800 7 12 7 12Z" fill="#e5484d" stroke="#fff" stroke-width="1.500"/><circle cx="12" cy="10" r="2.600" fill="#fff"/></svg>';

/** About a metre; more digits say nothing and look odd. */
function rounded(point: EventPoint): EventPoint {
  return { lat: Number(point.lat.toFixed(5)), lng: Number(point.lng.toFixed(5)) };
}

function findMe(options: PositionOptions): Promise<EventPoint> {
  return new Promise((resolve, reject) => {
    if (!window.isSecureContext || !navigator.geolocation) {
      reject(new Error('Your browser does not share its location here. Tap the map instead.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ lat: coords.latitude, lng: coords.longitude }),
      (error) =>
        reject(
          new Error(
            error.code === 1
              ? 'Allow location access in your browser, or tap the map instead.'
              : 'Could not find your location. Tap the map instead.',
          ),
        ),
      options,
    );
  });
}

export interface PlacePickerProps {
  point: EventPoint | null;
  onChange: (point: EventPoint | null) => void;
  /** Name and address of a place chosen from the search. */
  onPlaceName?: (name: string) => void;
  onClose: () => void;
}

/** Finds the place of an event: search for it, or tap the map; the pin can be dragged. */
export function PlacePicker({ point, onChange, onPlaceName, onClose }: PlacePickerProps) {
  const host = useRef<HTMLDivElement>(null);
  const [canvas, setCanvas] = useState<{ L: typeof Leaflet; map: Leaflet.Map } | null>(null);
  const marker = useRef<Leaflet.Marker | null>(null);
  const [me, setMe] = useState<EventPoint | null>(null);
  const [locating, setLocating] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [firstPoint] = useState(point);
  const touched = useRef(point !== null);
  const change = useRef(onChange);
  // On a phone the search results would open below what is visible of the form.
  useEffect(() => {
    host.current?.parentElement?.scrollIntoView({ block: 'start' });
  }, []);

  useEffect(() => {
    change.current = onChange;
  }, [onChange]);

  useEffect(() => {
    const node = host.current!;
    let disposed = false;
    let map: Leaflet.Map | undefined;
    let resize: ResizeObserver | undefined;
    void import('leaflet')
      .then((L) => {
        if (disposed) return;
        map = L.map(node, { worldCopyJump: true }).setView(firstPoint ?? INDIA, firstPoint ? 16 : 4);
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
        })
          .on('tileerror', () => setProblem('The map could not be loaded. You can still type the place.'))
          .addTo(map);
        map.on('click', (event) => {
          touched.current = true;
          change.current(rounded(event.latlng.wrap()));
        });
        map.on('dragstart zoomstart', () => {
          touched.current = true;
        });
        resize = new ResizeObserver(() => map?.invalidateSize({ animate: false }));
        resize.observe(node);
        setCanvas({ L, map });
      })
      .catch(() => {
        if (!disposed) setProblem('The map could not be loaded. You can still type the place.');
      });
    return () => {
      disposed = true;
      resize?.disconnect();
      marker.current = null;
      map?.remove();
    };
  }, [firstPoint]);

  // Show the area only where the browser may already tell it: opening the map asks for nothing.
  useEffect(() => {
    if (!canvas || touched.current || !navigator.permissions) return;
    let cancelled = false;
    navigator.permissions
      .query({ name: 'geolocation' })
      .then(({ state }) => (state === 'granted' ? findMe({ timeout: 8_000, maximumAge: 300_000 }) : null))
      .then((found) => {
        if (!found || cancelled) return;
        setMe(found);
        if (!touched.current) canvas.map.setView(found, 13, { animate: false });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [canvas]);

  useEffect(() => {
    if (!canvas) return;
    if (!point) {
      marker.current?.remove();
      marker.current = null;
      return;
    }
    if (marker.current) {
      marker.current.setLatLng(point);
      return;
    }
    const pin = canvas.L.marker(point, {
      draggable: true,
      alt: 'Event place',
      icon: canvas.L.divIcon({ html: PIN, className: 'cu-event-pin', iconSize: [36, 36], iconAnchor: [18, 33] }),
    }).addTo(canvas.map);
    pin.on('dragend', () => change.current(rounded(pin.getLatLng().wrap())));
    marker.current = pin;
  }, [canvas, point]);

  async function goToMyLocation() {
    setLocating(true);
    setProblem(null);
    try {
      const found = rounded(await findMe({ enableHighAccuracy: true, timeout: 10_000, maximumAge: 15_000 }));
      touched.current = true;
      setMe(found);
      onChange(found);
      canvas?.map.setView(found, 16);
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setLocating(false);
    }
  }

  return (
    <div className="cu-event-picker">
      <PlaceSearchBox
        near={me}
        variant="inline"
        onSelect={(place) => {
          const found = rounded(place);
          touched.current = true;
          setProblem(null);
          onChange(found);
          onPlaceName?.(formatPinLabel(place));
          canvas?.map.setView(found, 16);
        }}
      />
      <div ref={host} className="cu-event-picker-map" role="region" aria-label="Map: tap to set the place" />
      <p className="cu-event-picker-hint" role="status">
        {problem ?? (point ? 'Drag the pin or tap again to move it.' : 'Search for the place, or tap the map where the event is.')}
      </p>
      <div className="cu-event-picker-actions">
        <Button type="button" variant="secondary" size="sm" loading={locating} onClick={() => void goToMyLocation()}>
          Use my location
        </Button>
        <Button type="button" size="sm" onClick={onClose}>
          Done
        </Button>
      </div>
    </div>
  );
}

/** Under the typed location: the chosen point, or the button that opens the map. */
export function PlaceField({ point, onChange, onPlaceName }: Omit<PlacePickerProps, 'onClose'>) {
  const [open, setOpen] = useState(false);
  return (
    <div className="cu-event-place-field">
      <div className="cu-event-place-row">
        <Button type="button" variant="secondary" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="cu-event-place-button">
            <Icon name="pin" size={16} /> {point ? 'Change on map' : 'Search or choose on map'}
          </span>
        </Button>
        {point && (
          <>
            <span className="cu-event-place-set">Place set on the map</span>
            <Button type="button" variant="ghost" size="sm" onClick={() => onChange(null)}>
              Remove
            </Button>
          </>
        )}
      </div>
      {open && (
        <PlacePicker point={point} onChange={onChange} onPlaceName={onPlaceName} onClose={() => setOpen(false)} />
      )}
    </div>
  );
}
