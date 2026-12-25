import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareEntries, type SortableEntry, type SortOrder } from '../../src/explorer/sorting';

const known = (name: string, bytes: number, mtimeMs?: number): SortableEntry => ({
  name,
  size: { state: 'known', bytes, hasExclusions: false },
  mtimeMs,
});

const sorted = (entries: SortableEntry[], mode: SortOrder['mode'], direction: SortOrder['direction']) =>
  [...entries].sort((a, b) => compareEntries(a, b, { mode, direction })).map((entry) => entry.name);

test('sorts numerically and keeps incomplete entries last', () => {
  const entries: SortableEntry[] = [
    { name: 'pending', size: { state: 'pending' } },
    known('small', 900),
    { name: 'partial', size: { state: 'partial', bytes: 999999, hasExclusions: false, reason: 'budget' } },
    known('file10', 5),
    known('zero', 0),
    { name: 'excluded', size: { state: 'excluded' } },
    known('big', 2048),
    known('file2', 5),
    { name: 'unknown', size: { state: 'unknown', reason: 'EACCES' } },
  ];
  const incomplete = ['excluded', 'partial', 'pending', 'unknown'];

  assert.deepEqual(sorted(entries, 'size', 'desc'), ['big', 'small', 'file2', 'file10', 'zero', ...incomplete]);
  assert.deepEqual(sorted(entries, 'size', 'asc'), ['zero', 'file2', 'file10', 'small', 'big', ...incomplete]);
});

test('sorts by own modification time and by natural name', () => {
  const entries = [known('file10', 1, 100), known('dir', 1, 300), known('file2', 1, 200), known('gone', 1)];

  assert.deepEqual(sorted(entries, 'modified', 'desc'), ['dir', 'file2', 'file10', 'gone']);
  assert.deepEqual(sorted(entries, 'modified', 'asc'), ['file10', 'file2', 'dir', 'gone']);
  assert.deepEqual(sorted(entries, 'name', 'asc'), ['dir', 'file2', 'file10', 'gone']);
  assert.deepEqual(sorted(entries, 'name', 'desc'), ['gone', 'file10', 'file2', 'dir']);
});
