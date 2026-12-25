import { type Dirent, type Stats } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { Limiter } from './limiter';
import type { DirEntry, EntryKind, Metadata } from './types';

export interface FileSystem {
  list(directory: string): Promise<DirEntry[]>;
  iterate(directory: string): AsyncIterable<DirEntry>;
  stat(target: string): Promise<Metadata>;
  /** Rejects unless `directory` is a real directory reached from `root` without crossing a symlink. */
  assertDirectory(root: string, directory: string): Promise<void>;
}

function kindOf(entry: Dirent | Stats): EntryKind {
  if (entry.isSymbolicLink()) {
    return 'link';
  }
  if (entry.isDirectory()) {
    return 'directory';
  }
  return entry.isFile() ? 'file' : 'other';
}

export class LocalFileSystem implements FileSystem {
  private readonly limiter: Limiter;

  constructor(maxOperations = 16) {
    this.limiter = new Limiter(maxOperations);
  }

  async list(directory: string): Promise<DirEntry[]> {
    const entries = await this.limiter.run(() => fs.readdir(directory, { withFileTypes: true }));
    return entries.map((entry) => ({ name: entry.name, kind: kindOf(entry) }));
  }

  async *iterate(directory: string): AsyncIterable<DirEntry> {
    const handle = await this.limiter.run(() => fs.opendir(directory));
    try {
      let entry: Dirent | null;
      while ((entry = await this.limiter.run(() => handle.read()))) {
        yield { name: entry.name, kind: kindOf(entry) };
      }
    } finally {
      await handle.close();
    }
  }

  async stat(target: string): Promise<Metadata> {
    const stats = await this.limiter.run(() => fs.lstat(target));
    return { kind: kindOf(stats), bytes: stats.size, mtimeMs: stats.mtimeMs };
  }

  async assertDirectory(root: string, directory: string): Promise<void> {
    // The workspace root itself may be a symlink the user chose to open.
    const realRoot = await this.limiter.run(() => fs.realpath(root));
    const expected = path.join(realRoot, path.relative(root, directory));
    const actual = await this.limiter.run(() => fs.realpath(directory));
    const stats = await this.limiter.run(() => fs.lstat(expected));
    if (actual !== expected || !stats.isDirectory()) {
      throw new Error(`Not a real directory inside the workspace: ${directory}`);
    }
  }
}
