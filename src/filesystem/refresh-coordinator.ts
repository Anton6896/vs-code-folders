import type { Root } from './directory-snapshots';
import { isSameOrInside } from './paths';

export interface Invalidatable {
  markStale?(root: Root, changed?: string): void;
  invalidate(root: Root, changed?: readonly string[]): void;
  dropRoot?(rootId: string): void;
}

export interface Subscription {
  dispose(): void;
}

export interface RefreshOptions {
  targets: readonly Invalidatable[];
  watch: (root: Root, onChange: (changed: string) => void) => Subscription;
  onRefresh: () => void;
  delayMs?: number;
}

export class RefreshCoordinator {
  private roots: readonly Root[] = [];
  private watchers: Subscription[] = [];
  private readonly pending = new Map<string, { root: Root; paths: Set<string> }>();
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly options: RefreshOptions) {}

  setRoots(roots: readonly Root[], watching: boolean): void {
    for (const removed of this.roots.filter((root) => !roots.some((next) => next.id === root.id))) {
      this.pending.delete(removed.id);
      this.options.targets.forEach((target) => target.dropRoot?.(removed.id));
    }
    this.roots = roots;
    this.watchers.splice(0).forEach((watcher) => watcher.dispose());
    if (watching) {
      this.watchers = roots.map((root) => this.options.watch(root, (changed) => this.notify(changed)));
    }
  }

  refreshAll(): void {
    this.clearPending();
    for (const root of this.roots) {
      for (const target of this.options.targets) {
        target.markStale?.(root);
        target.invalidate(root);
      }
    }
    this.options.onRefresh();
  }

  dispose(): void {
    this.clearPending();
    this.watchers.splice(0).forEach((watcher) => watcher.dispose());
  }

  private notify(changed: string): void {
    for (const root of this.roots) {
      if (!isSameOrInside(root.path, changed)) {
        continue;
      }
      this.options.targets.forEach((target) => target.markStale?.(root, changed));
      const entry = this.pending.get(root.id) ?? { root, paths: new Set<string>() };
      entry.paths.add(changed);
      this.pending.set(root.id, entry);
    }
    // A fixed window, not a sliding one: constant churn must not postpone the refresh forever.
    if (this.pending.size > 0) {
      this.timer ??= setTimeout(() => this.flush(), this.options.delayMs ?? 400);
    }
  }

  private flush(): void {
    this.timer = undefined;
    for (const { root, paths } of this.pending.values()) {
      this.options.targets.forEach((target) => target.invalidate(root, [...paths]));
    }
    this.pending.clear();
    this.options.onRefresh();
  }

  private clearPending(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending.clear();
  }
}
