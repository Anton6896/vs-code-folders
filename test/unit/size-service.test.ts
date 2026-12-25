import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { test } from 'node:test';
import { Limiter } from '../../src/filesystem/limiter';
import { SizeService } from '../../src/filesystem/size-service';
import type { DirEntry } from '../../src/filesystem/types';
import { createProject, policy, RecordingFileSystem } from './support';

test('totals logical sizes without following links or counting exclusions', async (t) => {
  const project = await createProject();
  t.after(project.remove);
  const fileSystem = new RecordingFileSystem();
  const sizes = new SizeService(fileSystem, { onPublish: () => {}, batchMs: 0 });
  const targets = [project.directory(), project.directory('empty'), project.directory('.git')];

  sizes.request('group', targets, policy(), true);
  await sizes.whenIdle();

  const links = (await fs.lstat(path.join(project.project, 'loop'))).size +
    (await fs.lstat(path.join(project.project, 'out'))).size;
  assert.deepEqual(sizes.get(targets[0], policy()).size, {
    state: 'known', bytes: 2948 + links, hasExclusions: true,
  });
  assert.deepEqual(sizes.get(targets[1], policy()).size, { state: 'known', bytes: 0, hasExclusions: false });
  assert.deepEqual(sizes.get(targets[2], policy()).size, { state: 'excluded' });
  for (const listed of fileSystem.listed) {
    assert.ok(!/(loop|out|external|\.git)/.test(path.relative(project.project, listed)), listed);
  }
});

test('reports an exhausted budget and a failing read as incomplete', async (t) => {
  const project = await createProject();
  t.after(project.remove);
  const nested = path.join(project.project, 'nested');
  class Failing extends RecordingFileSystem {
    override async *iterate(directory: string): AsyncIterable<DirEntry> {
      if (directory === nested || directory === path.join(project.project, 'empty')) {
        throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
      }
      yield* super.iterate(directory);
    }
  }
  const sizes = new SizeService(new Failing(), { onPublish: () => {}, batchMs: 0 });
  const root = project.directory();
  const empty = project.directory('empty');
  const limited = policy({ key: 'limited', maxEntries: 2 });

  sizes.request('group', [root, empty], policy(), true);
  sizes.request('limited', [root], limited, true);
  await sizes.whenIdle();

  const failed = sizes.get(root, policy()).size;
  assert.equal(failed.state, 'partial');
  assert.ok(failed.state === 'partial' && failed.bytes >= 2048 && failed.reason.includes('EACCES'));
  assert.equal(sizes.get(empty, policy()).size.state, 'unknown');
  assert.equal(sizes.get(root, limited).size.state, 'partial');
});

test('keeps concurrent operations and scans within their limits', async (t) => {
  const project = await createProject();
  t.after(project.remove);
  let active = 0;
  let maximum = 0;
  const track = async <T>(work: () => Promise<T>) => {
    maximum = Math.max(maximum, ++active);
    try {
      await new Promise((resolve) => setImmediate(resolve));
      return await work();
    } finally {
      active--;
    }
  };

  const limiter = new Limiter(2);
  await Promise.all([1, 2, 3, 4, 5].map(() => limiter.run(() => track(async () => {}))));
  assert.equal(maximum, 2);

  maximum = 0;
  class Tracking extends RecordingFileSystem {
    override async *iterate(directory: string): AsyncIterable<DirEntry> {
      const entries = await track(async () => {
        const found: DirEntry[] = [];
        for await (const entry of super.iterate(directory)) {
          found.push(entry);
        }
        return found;
      });
      yield* entries;
    }
  }
  const sizes = new SizeService(new Tracking(), { onPublish: () => {}, batchMs: 0, scanSlots: 1 });
  sizes.request('group', [project.directory(), project.directory('nested'), project.directory('empty')], policy(), true);
  await sizes.whenIdle();
  assert.equal(maximum, 1);
});
