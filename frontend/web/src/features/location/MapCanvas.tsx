import { useEffect, useRef, useState } from 'react';
import type * as Leaflet from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Marker, Point } from './api.ts';

type Canvas = { L: typeof Leaflet; map: Leaflet.Map };
export function MapCanvas({ markers, select }: { markers: Marker[]; select: (p: Point) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const [canvas, setCanvas] = useState<Canvas>();
  const [failed, setFailed] = useState(false);
  const layers = useRef(new Map<string, Leaflet.CircleMarker>());
  const previous = useRef(new Map<string, Marker>());
  const fitted = useRef(false);

  useEffect(() => {
    const node = host.current!;
    let disposed = false;
    let map: Leaflet.Map | undefined;
    let resize: ResizeObserver | undefined;
    void import('leaflet').then(L => {
      if (disposed) return;
      map = L.map(node, { worldCopyJump: true }).setView([0, 0], 2);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).on('tileerror', () => setFailed(true)).addTo(map);
      map.on('click', event => {
        const p = event.latlng.wrap();
        select({ lat: p.lat, lng: p.lng });
      });
      resize = new ResizeObserver(() => map?.invalidateSize());
      resize.observe(node);
      setCanvas({ L, map });
    }).catch(() => { if (!disposed) setFailed(true); });
    return () => { disposed = true; resize?.disconnect(); map?.remove(); };
  }, [select]);

  useEffect(() => {
    if (!canvas) return;
    const { L, map } = canvas;
    const points: Leaflet.LatLngTuple[] = [];
    const ids = new Set(markers.map(m => m.shareId));
    for (const [id, layer] of layers.current) {
      if (!ids.has(id)) {
        layer.closePopup().remove();
        layers.current.delete(id);
        previous.current.delete(id);
      }
    }
    for (const m of markers) {
      const point: Leaflet.LatLngTuple = [m.lat, m.lng];
      points.push(point);
      if (previous.current.get(m.shareId) === m) continue;
      previous.current.set(m.shareId, m);
      let layer = layers.current.get(m.shareId);
      if (!layer) {
        layer = L.circleMarker(point, {
          radius: m.type === 'PIN' ? 8 : 11, color: '#fff', weight: 3, fillOpacity: 1,
          fillColor: m.type === 'PIN' ? '#ae4b14' : '#08695f', bubblingMouseEvents: false,
        }).addTo(map);
        layers.current.set(m.shareId, layer);
      }
      layer.setLatLng(point);
      const popup = document.createElement('div');
      popup.textContent = m.name + ' · ' + (m.type === 'PIN' ? m.label || 'Pin'
        : 'Live until ' + new Date(m.expiresAt!).toLocaleTimeString());
      if (layer.getPopup()) layer.setPopupContent(popup);
      else layer.bindPopup(popup, { maxWidth: 155, autoPanPaddingTopLeft: [48, 12] });
    }
    if (!fitted.current && points.length) {
      map.fitBounds(points, { animate: false, padding: [32, 32], maxZoom: 14 });
      fitted.current = true;
    }
  }, [canvas, markers]);

  return <>
    <div className="cu-map-canvas" ref={host} role="region" aria-label="Interactive group map" />
    {failed && <p role="alert">Map tiles unavailable. Group locations are listed below.</p>}
  </>;
}
