import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';

let vite: ViteDevServer;
test.before(async () => {
  vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
});
test.after(async () => {
  await vite.close();
});

const baseMessage = {
  messageId: 'm-1',
  groupId: 'g-1',
  senderId: 'u-1',
  type: 'LOCATION' as const,
  body: 'Live location · 15 min',
  createdAt: '2026-12-26T04:00:00Z',
  deleted: false,
  referenceId: 's-1',
};

test('renders Telegram-style Live Location bubble with updated status and countdown ring', async () => {
  const { LocationCardView } = await vite.ssrLoadModule('/src/features/chat/cards/LocationCard.tsx');
  const now = Date.parse('2026-12-26T04:00:05Z');
  const html = renderToStaticMarkup(React.createElement(LocationCardView, {
    message: baseMessage,
    own: true,
    read: true,
    chatEnabled: true,
    updatedAt: now - 3000,
    now,
    host: {
      currentUserId: 'u-1',
      memberName: () => 'You',
      authorizedFetch: async () => new Response(),
      onOpenLocation: () => undefined,
    },
    marker: {
      shareId: 's-1',
      userId: 'u-1',
      name: 'Arjun Chen',
      type: 'LIVE',
      lat: 12.9716,
      lng: 77.5946,
      label: null,
      expiresAt: '2026-12-26T04:15:00Z',
    },
  }));
  assert.match(html, /cu-chat-location-live-card/);
  assert.match(html, /href="https:\/\/www\.google\.com\/maps\/dir\/\?api=1&amp;destination=12\.971600%2C77\.594600"/);
  assert.match(html, /target="_blank"/);
  assert.match(html, /Live Location/);
  assert.match(html, /updated just now/);
  assert.match(html, /15 minutes remaining/);
  assert.match(html, />15<\/span>/);
});

test('renders pure clean map bubble for shared current location and ended fallback when inactive', async () => {
  const { LocationCardView } = await vite.ssrLoadModule('/src/features/chat/cards/LocationCard.tsx');
  const pinHtml = renderToStaticMarkup(React.createElement(LocationCardView, {
    message: { ...baseMessage, body: 'Pinned location' },
    own: true,
    read: false,
    chatEnabled: true,
    marker: {
      shareId: 's-1',
      userId: 'u-1',
      name: 'You',
      type: 'PIN',
      lat: 12.9716,
      lng: 77.5946,
      label: null,
      expiresAt: null,
    },
  }));
  assert.match(pinHtml, /cu-chat-location-map-only/);
  assert.doesNotMatch(pinHtml, /cu-chat-location-live-card/);
  assert.match(pinHtml, /cu-chat-location-overlay-meta/);

  const endedHtml = renderToStaticMarkup(React.createElement(LocationCardView, {
    message: baseMessage,
    own: true,
    read: false,
    chatEnabled: true,
    marker: null,
    ended: true,
  }));
  assert.doesNotMatch(endedHtml, /cu-chat-location-map-only/);
  assert.match(endedHtml, /Sharing ended/);
});

test('renders searched place name and address footer safely for labeled pins', async () => {
  const { LocationCardView } = await vite.ssrLoadModule('/src/features/chat/cards/LocationCard.tsx');
  const html = renderToStaticMarkup(React.createElement(LocationCardView, {
    message: { ...baseMessage, body: 'Pinned location · Book Fair Grounds' },
    own: true,
    read: true,
    chatEnabled: true,
    marker: {
      shareId: 's-2',
      userId: 'u-1',
      name: 'You',
      type: 'PIN',
      lat: 11.6141975,
      lng: 79.4972459,
      label: 'Book Fair Grounds, Neyveli Township, Tamil Nadu <script>',
      expiresAt: null,
    },
  }));
  assert.match(html, /cu-chat-location-place-footer/);
  assert.match(html, /href="https:\/\/www\.google\.com\/maps\/dir\/\?api=1&amp;destination=11\.614197%2C79\.497246"/);
  assert.match(html, /Navigate to Book Fair Grounds in Google Maps/);
  assert.match(html, /Book Fair Grounds/);
  assert.match(html, /Neyveli Township, Tamil Nadu &lt;script&gt;/);
  assert.doesNotMatch(html, /cu-chat-location-overlay-meta/);
});
