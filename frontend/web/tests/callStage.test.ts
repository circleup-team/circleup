import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import {
  gridLayout,
  nextSpeaker,
  selfLarge,
  selfTile,
  speakerLayout,
  SPEAKER_HOLD_MS,
  SPEAKER_SWITCH_MS,
  type TileRect,
} from '../src/features/calls/callLayout.ts';
import { askForDevices, describeDeviceProblem, willAskForDevices } from '../src/features/calls/callDevices.ts';

const noop = () => undefined;
const columns = (tiles: (TileRect | null)[]) => tiles.filter((t) => t?.top === 0).length;
const overlap = (a: TileRect, b: TileRect) =>
  a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;

test('grid: one fills the stage, two share it, four make 2 x 2, and none overlap or stick out', () => {
  assert.deepEqual(gridLayout(1, 980, 550).tiles, [{ left: 0, top: 0, width: 980, height: 550 }]);
  assert.equal(columns(gridLayout(2, 980, 550).tiles), 2, 'side by side on a wide screen');
  assert.equal(columns(gridLayout(2, 316, 480).tiles), 1, 'one above the other on a phone');
  assert.equal(columns(gridLayout(4, 980, 550).tiles), 2);
  assert.equal(columns(gridLayout(4, 316, 412).tiles), 2);
  for (const [width, height] of [[980, 650], [644, 600], [316, 412]] as const) {
    for (let count = 1; count <= 9; count += 1) {
      const tiles = gridLayout(count, width, height).tiles as TileRect[];
      assert.equal(tiles.length, count);
      tiles.forEach((tile, i) => {
        assert.ok(tile.left >= -0.01 && tile.left + tile.width <= width + 0.01, `${count} people at ${width}`);
        tiles.slice(i + 1).forEach((other) => assert.equal(overlap(tile, other), false));
      });
    }
  }
});

test('grid: a big group on a phone scrolls instead of shrinking to stamps', () => {
  const { tiles, height } = gridLayout(20, 316, 412);
  assert.ok(height > 412);
  assert.ok((tiles as TileRect[]).every((tile) => tile.height >= 110 && tile.width >= 110));
  assert.deepEqual(gridLayout(3, 0, 0).tiles, [], 'before the stage is measured');
});

test('speaker: one large, the others small beside it and clear of your own preview', () => {
  for (const [width, height] of [[980, 650], [316, 480]] as const) {
    const self = selfTile(width, height);
    const { tiles } = speakerLayout(9, 2, width, height);
    const main = tiles[2]!;
    const small = tiles.filter((tile, i): tile is TileRect => i !== 2 && tile !== null);
    assert.ok(small.length > 0 && tiles.includes(null), 'those without room are left out');
    for (const tile of small) {
      assert.ok(tile.width * tile.height * 4 < main.width * main.height);
      assert.equal(overlap(tile, self) || overlap(tile, main), false);
    }
    assert.equal(overlap(main, self), false);
  }
  assert.deepEqual(speakerLayout(1, 0, 980, 550), gridLayout(1, 980, 550));
});

test('you large: you and whoever was large change places, nobody else moves', () => {
  const two = selfLarge(1, 0, 980, 550);
  assert.deepEqual(two.self, { left: 0, top: 0, width: 980, height: 550 });
  assert.deepEqual(two.tiles, [selfTile(980, 550)]);
  const before = speakerLayout(4, 2, 980, 650).tiles;
  const after = selfLarge(4, 2, 980, 650);
  assert.deepEqual(after.self, before[2]);
  assert.deepEqual(after.tiles, before.map((tile, i) => (i === 2 ? selfTile(980, 650) : tile)));
});

test('the picture follows whoever talks, not a cough, and goes back to everyone after a while', () => {
  const others = ['ravi', 'meera'];
  assert.equal(nextSpeaker(null, [], others), null);
  assert.deepEqual(nextSpeaker(null, ['meera'], others), { id: 'meera', afterMs: SPEAKER_SWITCH_MS });
  assert.equal(nextSpeaker('meera', ['ravi', 'meera'], others), null, 'stays while they talk');
  assert.deepEqual(nextSpeaker('meera', ['ravi'], others), { id: 'ravi', afterMs: SPEAKER_SWITCH_MS });
  assert.deepEqual(nextSpeaker('meera', [], others), { id: null, afterMs: SPEAKER_HOLD_MS });
  assert.equal(nextSpeaker(null, ['me'], others), null, 'your own voice does not move it');
  assert.deepEqual(nextSpeaker('left', ['ravi'], others), { id: null, afterMs: 0 });
});

const fail = (name: string) => Object.assign(new Error(name), { name });
function browser(answers: { audio?: string; video?: string }, states: Record<string, string> = {}) {
  const asked: string[] = [];
  let stopped = 0;
  const nav = {
    mediaDevices: {
      getUserMedia: async ({ audio, video }: MediaStreamConstraints) => {
        asked.push([audio && 'microphone', video && 'camera'].filter(Boolean).join('+'));
        const error = (audio && answers.audio) || (video && answers.video);
        if (error) throw fail(error);
        return { getTracks: () => [{ stop: () => (stopped += 1) }] } as unknown as MediaStream;
      },
    },
    permissions: { query: async ({ name }: { name: string }) => ({ state: states[name] ?? 'prompt' }) },
  };
  return { nav, asked, stopped: () => stopped };
}

test('devices are asked for with one question, and released again', async () => {
  const { nav, asked, stopped } = browser({});
  assert.deepEqual(await askForDevices(['microphone', 'camera'], nav), {});
  assert.deepEqual(asked, ['microphone+camera']);
  assert.equal(stopped(), 1);
});

test('without a camera the microphone still works; a refusal is not asked again', async () => {
  const noCamera = browser({ video: 'NotFoundError' });
  assert.deepEqual(await askForDevices(['microphone', 'camera'], noCamera.nav), { camera: 'missing' });
  const refused = browser({ audio: 'NotAllowedError', video: 'NotAllowedError' });
  assert.deepEqual(await askForDevices(['microphone', 'camera'], refused.nav), { microphone: 'blocked', camera: 'blocked' });
  assert.equal(refused.asked.length, 1);
  const cameraOnly = browser({ video: 'NotAllowedError' }, { microphone: 'granted', camera: 'denied' });
  assert.deepEqual(await askForDevices(['microphone', 'camera'], cameraOnly.nav), { camera: 'blocked' });
  assert.deepEqual(await askForDevices(['camera'], {}), { camera: 'insecure' });
});

test('the page explains the question only when the browser is going to ask', async () => {
  assert.equal(await willAskForDevices(['microphone', 'camera'], browser({}, { microphone: 'granted' }).nav), true);
  assert.equal(await willAskForDevices(['microphone', 'camera'], browser({}, { microphone: 'granted', camera: 'denied' }).nav), false);
  assert.equal(await willAskForDevices(['camera'], {}), false);
});

test('a blocked device is explained in plain words, for the browser in use', () => {
  const desktop = describeDeviceProblem(['camera'], 'blocked', 'Chrome');
  assert.equal(desktop.title, 'Your camera is blocked, so others see your initials');
  assert.match(desktop.help, /icon to the left of the web address/);
  assert.match(describeDeviceProblem(['microphone'], 'blocked', 'iPhone').help, /Website Settings/);
  assert.match(describeDeviceProblem(['camera', 'microphone'], 'blocked', '').title, /camera and microphone are blocked/);
});

let vite: ViteDevServer;
test.before(async () => {
  vite = await createServer({
    server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true },
  });
});
test.after(async () => {
  await vite.close();
});

test('while the browser asks, the page says why and offers to join without', async () => {
  const { CallPermissionView } = await vite.ssrLoadModule('/src/features/calls/index.ts');
  const render = (devices: string[]) =>
    renderToStaticMarkup(React.createElement(CallPermissionView, { groupName: 'Trip', devices, onSkip: noop }));
  assert.match(render(['microphone', 'camera']), /Allow your camera and microphone[\s\S]*see and hear you[\s\S]*Join without them/);
  assert.match(render(['microphone']), /Allow your microphone[\s\S]*can hear you[\s\S]*Join without it/);
});

test('one notice when both devices are blocked, two when the problems differ', async () => {
  const { DeviceNotices } = await vite.ssrLoadModule('/src/features/calls/CallControls.tsx');
  const count = (problems: object) =>
    (renderToStaticMarkup(React.createElement(DeviceNotices, { problems, onDismiss: noop, onRetry: async () => undefined }))
      .match(/role="status"/g) ?? []).length;
  assert.equal(count({}), 0);
  assert.equal(count({ camera: 'blocked', microphone: 'blocked' }), 1);
  assert.equal(count({ camera: 'missing', microphone: 'blocked' }), 2);
});
