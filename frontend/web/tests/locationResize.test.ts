import assert from 'node:assert/strict';
import test from 'node:test';
import type * as Leaflet from 'leaflet';
import { resizeMap } from '../src/features/location/resizeMap.ts';

function fixture() {
  const calls: string[] = [];
  const map = {
    invalidateSize(options: { animate: boolean }) {
      assert.equal(options.animate, false);
      calls.push('resize');
    },
    fitBounds(points: Leaflet.LatLngTuple[]) {
      assert.deepEqual(points, [[1, 2], [3, 4]]);
      calls.push('fit');
    },
  } as unknown as Leaflet.Map;
  const layers = new Map<string, Leaflet.CircleMarker>();
  for (const lat of [1, 3]) {
    layers.set(String(lat), {
      getLatLng: () => ({ lat, lng: lat + 1 }),
      isPopupOpen: () => lat === 1,
      getPopup: () => ({ update: () => calls.push('popup ' + lat) }),
    } as unknown as Leaflet.CircleMarker);
  }
  return { map, layers, calls };
}

test('rotation fits all markers and updates only the open popup', () => {
  const { map, layers, calls } = fixture();
  resizeMap(map, layers, false);
  assert.deepEqual(calls, ['resize', 'fit', 'popup 1']);
});

test('resizing preserves a touch-selected view and accepts an empty map', () => {
  const { map, layers, calls } = fixture();
  resizeMap(map, layers, true);
  layers.clear();
  resizeMap(map, layers, false);
  assert.deepEqual(calls, ['resize', 'popup 1', 'resize']);
});
