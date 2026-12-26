import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import {
  buildGoogleMapsDirectionsUrl,
  formatPinLabel,
  searchPlaces,
  splitPinLabel,
} from '../src/features/location/placeSearch.ts';

let vite: ViteDevServer;
test.before(async () => {
  vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
});
test.after(async () => {
  await vite.close();
});

test('searchPlaces parses Photon results, biases near coords, dedupes, and filters invalid entries', async () => {
  let seenUrl = '';
  const mockFetch: typeof fetch = async (input) => {
    seenUrl = String(input);
    return Response.json({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {
            osm_type: 'W',
            osm_id: 338725612,
            name: 'Book Fair Grounds',
            district: 'Neyveli Township',
            state: 'Tamil Nadu',
            country: 'India',
          },
          geometry: { type: 'Point', coordinates: [79.4972459, 11.6141975] },
        },
        // Duplicate at same rounded coordinates with same name
        {
          type: 'Feature',
          properties: {
            osm_type: 'N',
            osm_id: 999,
            name: 'Book Fair Grounds',
            state: 'Tamil Nadu',
          },
          geometry: { type: 'Point', coordinates: [79.49724, 11.61419] },
        },
        // Invalid latitude
        {
          type: 'Feature',
          properties: { name: 'Bad Coord' },
          geometry: { type: 'Point', coordinates: [79.5, 95] },
        },
        // Second valid result
        {
          type: 'Feature',
          properties: {
            osm_type: 'N',
            osm_id: 11219229792,
            name: 'Blossom Book Fair',
            housenumber: '12',
            street: 'Press Club Road',
            city: 'Ernakulam',
            state: 'Kerala',
            country: 'India',
          },
          geometry: { type: 'Point', coordinates: [76.279, 9.974] },
        },
      ],
    });
  };

  assert.deepEqual(await searchPlaces('a', { fetchImpl: mockFetch }), []);
  assert.equal(seenUrl, '');

  const results = await searchPlaces('book fair', {
    near: { lat: 11.0168, lng: 76.9558 },
    limit: 5,
    fetchImpl: mockFetch,
  });

  const parsed = new URL(seenUrl);
  assert.equal(parsed.origin, 'https://photon.komoot.io');
  assert.equal(parsed.searchParams.get('q'), 'book fair');
  assert.equal(parsed.searchParams.get('limit'), '5');
  assert.equal(parsed.searchParams.get('lat'), '11.01680');
  assert.equal(parsed.searchParams.get('lon'), '76.95580');

  assert.equal(results.length, 2);
  assert.deepEqual(results[0], {
    id: 'W:338725612',
    name: 'Book Fair Grounds',
    address: 'Neyveli Township, Tamil Nadu, India',
    lat: 11.6141975,
    lng: 79.4972459,
  });
  assert.equal(results[1]!.name, 'Blossom Book Fair');
  assert.equal(results[1]!.address, '12 Press Club Road, Ernakulam, Kerala, India');
});

test('searchPlaces surfaces clean errors on failure without leaking internals', async () => {
  await assert.rejects(
    () => searchPlaces('book fair', { fetchImpl: async () => new Response('boom', { status: 503 }) }),
    /temporarily unavailable/,
  );
  await assert.rejects(
    () => searchPlaces('book fair', { fetchImpl: async () => Response.json({ wrong: true }) }),
    /Could not search places/,
  );
});

test('formatPinLabel respects 255-char limit and splitPinLabel separates title and address', () => {
  const short = formatPinLabel({ name: 'Book Fair Grounds', address: 'Neyveli Township, Tamil Nadu' });
  assert.equal(short, 'Book Fair Grounds, Neyveli Township, Tamil Nadu');
  assert.deepEqual(splitPinLabel(short), {
    title: 'Book Fair Grounds',
    subtitle: 'Neyveli Township, Tamil Nadu',
  });
  assert.deepEqual(splitPinLabel('Central Library'), { title: 'Central Library', subtitle: '' });

  const longLabel = formatPinLabel({ name: 'A'.repeat(200), address: 'B'.repeat(200) });
  assert.equal(longLabel.length, 255);
  assert.ok(longLabel.endsWith('…'));
});

test('buildGoogleMapsDirectionsUrl builds safe directions URLs and searchPlaces dedupes address segments', async () => {
  assert.equal(
    buildGoogleMapsDirectionsUrl({ lat: 11.0089412, lng: 76.9598123 }),
    'https://www.google.com/maps/dir/?api=1&destination=11.008941%2C76.959812',
  );
  assert.equal(buildGoogleMapsDirectionsUrl({ lat: 95, lng: 76.9 }), null);

  const results = await searchPlaces('Brookefields', {
    fetchImpl: async () =>
      Response.json({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {
              osm_type: 'W',
              osm_id: 1,
              name: 'Brookefields Mall',
              locality: 'Coimbatore, Tamil Nadu',
              district: 'Ward 25',
              city: 'Coimbatore',
              state: 'Tamil Nadu',
              country: 'India',
            },
            geometry: { type: 'Point', coordinates: [76.9598, 11.0089] },
          },
        ],
      }),
  });
  assert.equal(results[0]!.address, 'Coimbatore, Tamil Nadu, India');
});

test('PlaceSearchBox renders accessible combobox markup in both modal and inline variants', async () => {
  const { PlaceSearchBox } = await vite.ssrLoadModule('/src/features/location/PlaceSearchBox.tsx');
  const modalHtml = renderToStaticMarkup(React.createElement(PlaceSearchBox, { onSelect: () => undefined }));
  assert.match(modalHtml, /role="combobox"/);
  assert.match(modalHtml, /Search for a place/);
  assert.doesNotMatch(modalHtml, /cu-loc-search-inline/);

  const inlineHtml = renderToStaticMarkup(
    React.createElement(PlaceSearchBox, { variant: 'inline', onSelect: () => undefined }),
  );
  assert.match(inlineHtml, /cu-loc-search-inline/);
});

test('the event place picker has the same place search as the Location window', async () => {
  const { createServer } = await import('vite');
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const vite = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error' });
  try {
    const { PlacePicker, PlaceField } = await vite.ssrLoadModule('/src/features/events/PlacePicker.tsx');
    const props = { point: null, onChange: () => undefined, onClose: () => undefined };
    const picker = renderToStaticMarkup(React.createElement(PlacePicker, props));
    assert.match(picker, /aria-label="Search for a place"/);
    assert.match(picker, /Use my location/);
    assert.match(renderToStaticMarkup(React.createElement(PlaceField, props)), /Search or choose on map/);
  } finally {
    await vite.close();
  }
});
