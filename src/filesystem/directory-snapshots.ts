import { LruCache } from './cache';
import type { FileSystem } from './filesystem';
import { isRelated } from './paths';
import type { DirEntry } from './types';

export interface Root {
  id: string;
  path: string;
}

export interface DirectorySnapshot {
  entries: DirEntry[];
}

interface Stored {
  rootId: string;
  directory: string;
  snapshot: DirectorySnapshot;
}

interface Loading {
  rootId: string;
  directory: string;
  promise: Promise<DirectorySnapshot>;
}

export class DirectorySnapshots {
  private readonly cache = new LruCache<Stored>(128, 50_000, (stored) => stored.snapshot.entries.length);
  private readonly loading = new Map<string, Loading>();

  constructor(private readonly fileSystem: FileSystem) {}

  get(root: Root, directory: string): Promise<DirectorySnapshot> {
    const key = `${root.id}\0${directory}`;
    const stored = this.cache.get(key);
    if (stored) {
      return Promise.resolve(stored.snapshot);
    }
    const running = this.loading.get(key);
    if (running) {
      return running.promise;
    }
    const loading: Loading = { rootId: root.id, directory, promise: this.load(root, directory) };
    this.loading.set(key, loading);
    loading.promise.then(
      (snapshot) => {
        if (this.loading.get(key) === loading) {
          this.loading.delete(key);
          this.cache.set(key, { rootId: root.id, directory, snapshot });
        }
      },
      () => {
        if (this.loading.get(key) === loading) {
          this.loading.delete(key);
        }
      },
    );
    return loading.promise;
  }

  /** Drops the listing of each changed path, of its parent and of everything below it. */
  invalidate(root: Root, changed?: readonly string[]): void {
    const stale = (item: { rootId: string; directory: string }) =>
      item.rootId === root.id &&
      (!changed ||
        changed.some((target) => isRelated(target, item.directory)));
    this.cache.deleteWhere(stale);
    for (const [key, loading] of this.loading) {
      if (stale(loading)) {
        this.loading.delete(key);
      }
    }
  }

  dropRoot(rootId: string): void {
    this.invalidate({ id: rootId, path: '' });
  }

  clear(): void {
    this.cache.clear();
    this.loading.clear();
  }

  private async load(root: Root, directory: string): Promise<DirectorySnapshot> {
    await this.fileSystem.assertDirectory(root.path, directory);
    return { entries: await this.fileSystem.list(directory) };
  }
}
