import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';

let vite: ViteDevServer;

before(async () => {
  vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
});
after(() => vite.close());

const load = (path: string) => vite.ssrLoadModule(path);
const noop = () => undefined;

const TOPICS: Record<string, readonly string[]> = {
  'Find your friends': ['Answer a request', 'Message and call', 'Who can reach you'],
  'Join a group': ['Start a group', 'Invite people'],
  'Create an event': ['Say if you are coming', 'See who is coming', 'Add a place', 'Set a reminder'],
  'Send your location': ['Current location', 'Live location', 'Stop sharing', 'Another place'],
  'Split an expense': ['Split evenly', 'Split by percentages', 'Split by shares', 'Split by amounts', 'Pay your share'],
};

test('the tour covers these features, each with its details behind Read more', async () => {
  const { TOUR_STEPS } = await load('/src/features/tour/tourSteps.ts');
  const topics = TOUR_STEPS.map((step: { title: string; more: { title: string }[] }) => [step.title, step.more.map(({ title }) => title)]);
  assert.deepEqual(Object.fromEntries(topics), TOPICS);
});

test('every step can be skipped, opens its details, and can be paused', async () => {
  const { AppTour } = await load('/src/features/tour/AppTour.tsx');
  for (const [step, [title, more]] of Object.entries(TOPICS).entries()) {
    const html = renderToStaticMarkup(React.createElement(AppTour, { onDone: noop, initial: { step, part: null } }));
    const last = step === 4;
    assert.ok(html.includes(`Step ${step + 1} of 5`));
    assert.ok(html.includes(`>${title}</h1>`));
    assert.ok(html.includes(`aria-label="Read more: ${title}"`));
    assert.ok(html.includes('aria-label="Pause"'));
    assert.equal(html.includes('>Skip<'), !last);
    assert.equal(html.includes('>Done<'), last, 'the last step only has to be closed');
    assert.equal(html.includes('aria-label="Back"'), step > 0);

    for (const [part, name] of more.entries()) {
      const detail = renderToStaticMarkup(React.createElement(AppTour, { onDone: noop, initial: { step, part } }));
      assert.ok(detail.includes(`Step ${part + 1} of ${more.length}`));
      assert.ok(detail.includes(`>${title}</span>`), 'says which step it belongs to');
      assert.ok(detail.includes(`>${name}</h1>`));
      assert.ok(detail.includes('aria-label="Back"'));
      assert.ok(!detail.includes('Read more'));
      assert.equal(detail.includes('>Skip<'), !(last && part === more.length - 1));
    }
  }
});

test('the details lead on to the next step, and back to the one they belong to', async () => {
  const { nextPlace, previousPlace } = await load('/src/features/tour/tourPlace.ts');
  assert.deepEqual(nextPlace({ step: 0, part: null }), { step: 1, part: null }, 'without Read more they are left out');
  assert.deepEqual(nextPlace({ step: 1, part: 0 }), { step: 1, part: 1 });
  assert.deepEqual(nextPlace({ step: 1, part: 1 }), { step: 2, part: null });
  assert.equal(nextPlace({ step: 4, part: null }), null);
  assert.equal(nextPlace({ step: 4, part: 4 }), null);
  assert.equal(previousPlace({ step: 0, part: null }), null);
  assert.deepEqual(previousPlace({ step: 2, part: null }), { step: 1, part: null });
  assert.deepEqual(previousPlace({ step: 2, part: 0 }), { step: 2, part: null });
  assert.deepEqual(previousPlace({ step: 2, part: 3 }), { step: 2, part: 2 });
});

test('every beat of every clip is drawn, as a picture without controls, and money adds up', async () => {
  const { TOUR_STEPS } = await load('/src/features/tour/tourSteps.ts');
  type Clip = { title: string; beats: number[]; Scene: React.ComponentType<{ at: number }> };
  const clips: Clip[] = TOUR_STEPS.flatMap((step: Clip & { more: Clip[] }) => [step, ...step.more]);
  assert.equal(clips.length, 23);
  for (const { title, beats, Scene } of clips) {
    const drawn = beats.map((_, at) => renderToStaticMarkup(React.createElement(Scene, { at })));
    for (const html of drawn) {
      assert.match(html, /cu-tour-phone/, title);
      assert.doesNotMatch(html, /<button|<input|<a |NaN|undefined/, title);
      assert.ok((html.match(/data-press/g) ?? []).length <= 1, `${title} presses one thing at a time`);
    }
    assert.ok(new Set(drawn).size > 1, `${title} moves`);
    assert.doesNotMatch(drawn.at(-1)!, /data-press/, `${title} ends with its result`);
    if (/percentages|shares|amounts/.test(title)) {
      const parts = [...drawn.at(-1)!.matchAll(/₹(\d+)/g)].map(([, value]) => Number(value));
      // The first is the total, written 1,200.
      assert.equal(parts.slice(1).reduce((sum, value) => sum + value, 0), 1200, title);
    }
  }
});
