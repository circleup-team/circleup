import assert from 'node:assert/strict';
import test from 'node:test';
import { droppedFiles } from '../src/features/chat/useFileDrop.ts';

const item = (name: string, isDirectory = false) => ({
  kind: 'file',
  webkitGetAsEntry: () => ({ isDirectory }),
  getAsFile: () => new File(['x'], name),
});

test('dropped files are taken, folders are reported and left out', () => {
  const drop = (items: unknown[], files: File[] = []) =>
    droppedFiles({ items, files } as unknown as Pick<DataTransfer, 'files' | 'items'>);
  const mixed = drop([item('a.png'), item('Holiday', true), item('b.pdf'), { kind: 'string' }]);
  assert.deepEqual(mixed.files.map(({ name }) => name), ['a.png', 'b.pdf']);
  assert.equal(mixed.folders, true);
  // Without items, as in older browsers.
  assert.deepEqual(drop([], [new File(['x'], 'c.txt')]).files.map(({ name }) => name), ['c.txt']);
});
