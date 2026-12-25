import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { test } from 'node:test';
import { RefreshCoordinator } from '../../src/filesystem/refresh-coordinator';
import { SizeService } from '../../src/filesystem/size-service';
import type { Metadata } from '../../src/filesystem/types';
import { createProject, policy, RecordingFileSystem } from './support';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
}

test('a scan that started before a change never publishes over the newer result', async (t) => {
  const project = await createProject();
  t.after(project.remove);
  const changed = path.join(project.project, 'nested', 'b');
  const oldRead = deferred();
  const releaseOld = deferred();
  let reads = 0;

  class Controlled extends RecordingFileSystem {
    override async stat(target: string): Promise<Metadata> {
      const metadata = await super.stat(target);
      if (target === changed && ++reads === 1) {
        oldRead.resolve();
        await releaseOld.promise;
      }
      return metadata;
    }
  }

  const published = deferred();
  const sizes: SizeService = new SizeService(new Controlled(), {
    batchMs: 0,
    onPublish: () => {
      const { size } = sizes.get(project.directory('nested'), policy());
      if (size.state === 'known' && size.bytes === 3000) {
        published.resolve();
      }
    },
  });
  const nested = project.directory('nested');
  const empty = project.directory('empty');
  let change: (target: string) => void = () => {};
  const refreshed = deferred();
  const coordinator = new RefreshCoordinator({
    targets: [sizes],
    watch: (_root, onChange) => {
      change = onChange;
      return { dispose: () => {} };
    },
    onRefresh: refreshed.resolve,
    delayMs: 0,
  });
  t.after(() => coordinator.dispose());
  coordinator.setRoots([project.root], true);

  sizes.request('group', [empty], policy(), true);
  await sizes.whenIdle();
  sizes.request('group', [nested], policy(), true);
  await oldRead.promise;

  await fs.writeFile(changed, Buffer.alloc(3000));
  change(changed);
  await refreshed.promise;
  assert.deepEqual(sizes.get(empty, policy()).size, { state: 'known', bytes: 0, hasExclusions: false });
  await published.promise;
  releaseOld.resolve();
  await sizes.whenIdle();

  assert.deepEqual(sizes.get(nested, policy()).size, { state: 'known', bytes: 3000, hasExclusions: false });
});
