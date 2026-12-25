import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { compileMatcher } from '../../src/configuration/matcher';
import { LocalFileSystem, type FileSystem } from '../../src/filesystem/filesystem';
import type { ScanPolicy, SizeTarget } from '../../src/filesystem/size-service';
import type { DirEntry, Metadata } from '../../src/filesystem/types';

export function policy(overrides: Partial<ScanPolicy> = {}): ScanPolicy {
  return {
    key: 'test',
    mode: 'recursive',
    maxEntries: 1000,
    isSizeExcluded: compileMatcher(['**/.git']),
    ...overrides,
  };
}

export async function createProject() {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'grouped-')));
  const project = path.join(base, 'project');
  const external = path.join(base, 'external');
  await fs.mkdir(path.join(project, 'nested'), { recursive: true });
  await fs.mkdir(path.join(project, '.git'));
  await fs.mkdir(path.join(project, 'empty'));
  await fs.mkdir(external);
  await fs.writeFile(path.join(project, 'a'), Buffer.alloc(2048));
  await fs.writeFile(path.join(project, 'nested', 'b'), Buffer.alloc(900));
  await fs.writeFile(path.join(project, '.git', 'blob'), Buffer.alloc(4096));
  await fs.writeFile(path.join(external, 'huge'), Buffer.alloc(65536));
  await fs.symlink(project, path.join(project, 'loop'));
  await fs.symlink(external, path.join(project, 'out'));

  const root = { id: 'project', path: project };
  const directory = (...parts: string[]): SizeTarget => ({
    root,
    path: path.join(project, ...parts),
    kind: 'directory',
  });
  return { project, external, root, directory, remove: () => fs.rm(base, { recursive: true, force: true }) };
}

export class RecordingFileSystem implements FileSystem {
  readonly listed: string[] = [];
  private readonly inner = new LocalFileSystem();

  list(directory: string): Promise<DirEntry[]> {
    this.listed.push(directory);
    return this.inner.list(directory);
  }

  iterate(directory: string): AsyncIterable<DirEntry> {
    this.listed.push(directory);
    return this.inner.iterate(directory);
  }

  stat(target: string): Promise<Metadata> {
    return this.inner.stat(target);
  }

  assertDirectory(root: string, directory: string): Promise<void> {
    return this.inner.assertDirectory(root, directory);
  }
}
