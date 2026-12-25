import * as path from 'node:path';
import { LruCache } from './cache';
import type { Root } from './directory-snapshots';
import type { FileSystem } from './filesystem';
import { isRelated, relativePosix } from './paths';
import type { EntryKind, Metadata, SizeResult } from './types';

export interface ScanPolicy {
  key: string;
  mode: 'recursive' | 'metadata';
  maxEntries: number;
  isSizeExcluded(relativePath: string): boolean;
}

export interface SizeTarget {
  root: Root;
  path: string;
  kind: EntryKind;
}

export interface EntryInfo {
  size: SizeResult;
  mtimeMs?: number;
}

export interface SizeServiceOptions {
  onPublish: (owners: ReadonlySet<string>) => void;
  scanSlots?: number;
  cacheItems?: number;
  batchMs?: number;
}

interface Job {
  key: string;
  target: SizeTarget;
  policy: ScanPolicy;
  recursive: boolean;
  owners: Set<string>;
  aborted: boolean;
}

interface Cached {
  rootId: string;
  path: string;
}

type CachedMetadata = Cached & { metadata: Metadata };
type CachedSize = Cached & { size: SizeResult; visited: number };

interface Lane {
  queue: Map<string, Job>;
  active: Set<Job>;
  slots: number;
  run: (job: Job) => Promise<void>;
}

const sizeKey = (target: SizeTarget, policy: ScanPolicy) => `${target.root.id}\0${policy.key}\0${target.path}`;
const metadataKey = (target: SizeTarget) => `${target.root.id}\0${target.path}`;
const isExcluded = (target: SizeTarget, policy: ScanPolicy) =>
  policy.mode === 'recursive' && policy.isSizeExcluded(relativePosix(target.root.path, target.path));

export class SizeService {
  private readonly metadata: LruCache<CachedMetadata>;
  private readonly sizes: LruCache<CachedSize>;
  private readonly capacity: number;
  private readonly metadataLane: Lane;
  private readonly scanLane: Lane;
  private readonly dirtyRoots = new Set<string>();
  private readonly changedOwners = new Set<string>();
  private idleWaiters: (() => void)[] = [];
  private publishTimer: NodeJS.Timeout | undefined;
  private paused = false;

  constructor(
    private readonly fileSystem: FileSystem,
    private readonly options: SizeServiceOptions,
  ) {
    this.capacity = options.cacheItems ?? 20_000;
    this.metadata = new LruCache(this.capacity);
    this.sizes = new LruCache(this.capacity);
    this.metadataLane = { queue: new Map(), active: new Set(), slots: 16, run: (job) => this.readMetadata(job) };
    this.scanLane = {
      queue: new Map(),
      active: new Set(),
      slots: options.scanSlots ?? 2,
      run: (job) => this.scanDirectory(job),
    };
  }

  get(target: SizeTarget, policy: ScanPolicy): EntryInfo {
    const metadata = this.metadata.get(metadataKey(target))?.metadata;
    const mtimeMs = metadata?.mtimeMs;
    if (isExcluded(target, policy)) {
      return { size: { state: 'excluded' }, mtimeMs };
    }
    const scanned = this.sizes.get(sizeKey(target, policy))?.size;
    if (metadata && (policy.mode === 'metadata' || metadata.kind !== 'directory')) {
      return { size: { state: 'known', bytes: metadata.bytes, hasExclusions: false }, mtimeMs };
    }
    return { size: scanned ?? { state: 'pending' }, mtimeMs };
  }

  /** `recursive` is false when only metadata (modification time) is needed for directories. */
  request(owner: string, targets: readonly SizeTarget[], policy: ScanPolicy, recursive: boolean): void {
    // Asking for more than the cache holds would evict and re-request forever.
    for (const target of targets.slice(0, this.capacity / 2)) {
      if (this.isSatisfied(target, policy, recursive)) {
        continue;
      }
      const key = sizeKey(target, policy);
      const existing = this.findJob(key);
      if (existing) {
        existing.owners.add(owner);
        existing.recursive ||= recursive;
        continue;
      }
      const job: Job = { key, target, policy, recursive, owners: new Set([owner]), aborted: false };
      const lane = this.metadata.get(metadataKey(target)) ? this.scanLane : this.metadataLane;
      lane.queue.set(key, job);
    }
    this.pump();
  }

  /** Drops queued work nobody is waiting for any more. */
  cancel(owner: string): void {
    for (const lane of this.lanes()) {
      for (const [key, job] of lane.queue) {
        job.owners.delete(owner);
        if (job.owners.size === 0) {
          lane.queue.delete(key);
        }
      }
    }
    this.settle();
  }

  /** Discards running work affected by a change and holds the root until `invalidate`. */
  markStale(root: Root, changed?: string): void {
    this.dirtyRoots.add(root.id);
    for (const lane of this.lanes()) {
      for (const job of lane.active) {
        const target = job.target;
        if (!job.aborted && target.root.id === root.id && (!changed || isRelated(target.path, changed))) {
          job.aborted = true;
          this.metadataLane.queue.set(job.key, { ...job, aborted: false });
        }
      }
    }
  }

  invalidate(root: Root, changed?: readonly string[]): void {
    const stale = (item: Cached) =>
      item.rootId === root.id && (!changed || changed.some((target) => isRelated(target, item.path)));
    this.metadata.deleteWhere(stale);
    this.sizes.deleteWhere(stale);
    this.dirtyRoots.delete(root.id);
    this.pump();
  }

  dropRoot(rootId: string): void {
    for (const lane of this.lanes()) {
      for (const job of lane.active) {
        job.aborted ||= job.target.root.id === rootId;
      }
      for (const [key, job] of lane.queue) {
        if (job.target.root.id === rootId) {
          lane.queue.delete(key);
        }
      }
    }
    this.metadata.deleteWhere((item) => item.rootId === rootId);
    this.sizes.deleteWhere((item) => item.rootId === rootId);
    this.dirtyRoots.delete(rootId);
    this.settle();
  }

  pause(): void {
    this.paused = true;
    for (const lane of this.lanes()) {
      lane.queue.clear();
      for (const job of lane.active) {
        job.aborted = true;
      }
    }
    this.settle();
  }

  resume(): void {
    this.paused = false;
    this.pump();
  }

  whenIdle(): Promise<void> {
    return new Promise((resolve) => {
      this.idleWaiters.push(resolve);
      this.settle();
    });
  }

  dispose(): void {
    this.pause();
    clearTimeout(this.publishTimer);
    this.metadata.clear();
    this.sizes.clear();
  }

  private lanes(): Lane[] {
    return [this.metadataLane, this.scanLane];
  }

  private findJob(key: string): Job | undefined {
    for (const lane of this.lanes()) {
      const job = lane.queue.get(key) ?? [...lane.active].find((item) => item.key === key && !item.aborted);
      if (job) {
        return job;
      }
    }
    return undefined;
  }

  private isSatisfied(target: SizeTarget, policy: ScanPolicy, recursive: boolean): boolean {
    const metadata = this.metadata.get(metadataKey(target))?.metadata;
    const scanned = this.sizes.get(sizeKey(target, policy));
    if (!metadata) {
      // A failed lstat is remembered as a size result so it is not retried.
      return scanned?.size.state === 'unknown';
    }
    const needsScan =
      recursive && policy.mode === 'recursive' && metadata.kind === 'directory' && !isExcluded(target, policy);
    return !needsScan || scanned !== undefined;
  }

  private pump(): void {
    if (!this.paused) {
      for (const lane of this.lanes()) {
        this.start(lane);
      }
    }
    this.settle();
  }

  private start(lane: Lane): void {
    for (const [key, job] of lane.queue) {
      if (lane.active.size >= lane.slots) {
        return;
      }
      if (this.dirtyRoots.has(job.target.root.id)) {
        continue;
      }
      lane.queue.delete(key);
      lane.active.add(job);
      void lane.run(job).finally(() => {
        lane.active.delete(job);
        this.pump();
      });
    }
  }

  private settle(): void {
    if (this.lanes().every((lane) => lane.active.size === 0 && lane.queue.size === 0)) {
      this.idleWaiters.splice(0).forEach((resolve) => resolve());
    }
  }

  private async readMetadata(job: Job): Promise<void> {
    const { target } = job;
    const cached = { rootId: target.root.id, path: target.path };
    try {
      const metadata = await this.fileSystem.stat(target.path);
      if (job.aborted) {
        return;
      }
      this.metadata.set(metadataKey(target), { ...cached, metadata });
      if (!this.isSatisfied(target, job.policy, job.recursive)) {
        this.scanLane.queue.set(job.key, job);
      }
    } catch (error) {
      if (job.aborted) {
        return;
      }
      this.sizes.set(job.key, { ...cached, size: { state: 'unknown', reason: message(error) }, visited: 0 });
    }
    this.publish(job);
  }

  private async scanDirectory(job: Job): Promise<void> {
    const { target, policy } = job;
    const top = target.path;
    const stack = [top];
    let bytes = 0;
    let visited = 0;
    let counted = 0;
    let topListed = false;
    let hasExclusions = false;
    let exhausted = false;
    let failure: string | undefined;

    while (stack.length > 0 && !exhausted) {
      const directory = stack.pop() as string;
      try {
        await this.fileSystem.assertDirectory(target.root.path, directory);
        for await (const entry of this.fileSystem.iterate(directory)) {
          if (job.aborted) {
            return;
          }
          if (++visited > policy.maxEntries) {
            exhausted = true;
            break;
          }
          const child = path.join(directory, entry.name);
          if (policy.isSizeExcluded(relativePosix(target.root.path, child))) {
            hasExclusions = true;
            counted++;
          } else if (entry.kind === 'directory') {
            const reused = this.sizes.get(sizeKey({ ...target, path: child }, policy));
            if (reused?.size.state === 'known') {
              bytes += reused.size.bytes;
              hasExclusions ||= reused.size.hasExclusions;
              visited += reused.visited;
              exhausted = visited > policy.maxEntries;
              counted++;
            } else {
              stack.push(child);
            }
          } else if (entry.kind === 'other') {
            counted++;
          } else {
            try {
              bytes += (await this.fileSystem.stat(child)).bytes;
              counted++;
            } catch (error) {
              failure = message(error);
            }
          }
        }
        // The path may have been swapped for a link while it was being read.
        await this.fileSystem.assertDirectory(target.root.path, directory);
        topListed ||= directory === top;
      } catch (error) {
        failure = message(error);
      }
    }
    if (job.aborted) {
      return;
    }

    const reason = exhausted ? `Scan stopped after ${policy.maxEntries} entries` : failure;
    let size: SizeResult;
    if (reason === undefined) {
      size = { state: 'known', bytes, hasExclusions };
    } else if (!exhausted && !topListed && counted === 0) {
      size = { state: 'unknown', reason };
    } else {
      size = { state: 'partial', bytes, hasExclusions, reason };
    }
    this.sizes.set(job.key, { rootId: target.root.id, path: top, size, visited });
    this.publish(job);
  }

  private publish(job: Job): void {
    job.owners.forEach((owner) => this.changedOwners.add(owner));
    this.publishTimer ??= setTimeout(() => {
      this.publishTimer = undefined;
      const owners = new Set(this.changedOwners);
      this.changedOwners.clear();
      this.options.onPublish(owners);
    }, this.options.batchMs ?? 200);
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
