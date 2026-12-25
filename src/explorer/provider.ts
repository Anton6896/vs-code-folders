import * as path from 'node:path';
import * as vscode from 'vscode';
import type { Settings } from '../configuration/settings';
import type { DirectorySnapshots } from '../filesystem/directory-snapshots';
import { relativePosix } from '../filesystem/paths';
import type { SizeService } from '../filesystem/size-service';
import type { DirEntry } from '../filesystem/types';
import { classify, GROUP_ORDER } from './grouping';
import {
  groupId,
  type EntryNode,
  type ExplorerNode,
  type ExplorerRoot,
  type GroupNode,
  type RootNode,
} from './nodes';
import { compareEntries } from './sorting';
import { entryItem, groupItem, messageItem, rootItem } from './tree-items';

export interface ProviderDependencies {
  roots: () => ExplorerRoot[];
  snapshots: DirectorySnapshots;
  sizes: SizeService;
  settings: Settings;
}

export class GroupedExplorerProvider implements vscode.TreeDataProvider<ExplorerNode> {
  private readonly changes = new vscode.EventEmitter<ExplorerNode | undefined>();
  readonly onDidChangeTreeData = this.changes.event;
  // VS Code refreshes an element only when given the same object it received before.
  private readonly groups = new Map<string, GroupNode>();

  constructor(private readonly dependencies: ProviderDependencies) {}

  refresh(): void {
    this.groups.clear();
    this.changes.fire(undefined);
  }

  refreshGroups(ids: ReadonlySet<string>): void {
    for (const id of ids) {
      const node = this.groups.get(id);
      if (node) {
        this.changes.fire(node);
      }
    }
  }

  /** Collapsing cancels queued sizes and VS Code may keep the old children, so ask again. */
  refreshNode(node: ExplorerNode): void {
    this.changes.fire(node);
  }

  getParent(node: ExplorerNode): ExplorerNode | undefined {
    return node.parent;
  }

  getTreeItem(node: ExplorerNode): vscode.TreeItem {
    switch (node.type) {
      case 'root':
        return rootItem(node);
      case 'group':
        return groupItem(node);
      case 'message':
        return messageItem(node);
      case 'entry': {
        const { sizes, settings } = this.dependencies;
        const target = { root: node.root, path: node.path, kind: node.kind };
        return entryItem(node, sizes.get(target, settings.root(node.root.id).policy), settings.view().showSizes);
      }
    }
  }

  async getChildren(node?: ExplorerNode): Promise<ExplorerNode[]> {
    if (!node) {
      const roots = this.dependencies.roots();
      if (roots.length === 1 && roots[0].supported) {
        return this.directoryChildren(roots[0], roots[0].path);
      }
      return roots.map((root): RootNode => ({ type: 'root', root }));
    }
    if (node.type === 'root') {
      return node.root.supported ? this.directoryChildren(node.root, node.root.path, node) : [];
    }
    if (node.type === 'group') {
      return this.groupChildren(node);
    }
    if (node.type === 'entry' && node.kind === 'directory') {
      return this.directoryChildren(node.root, node.path, node);
    }
    return [];
  }

  private async visibleEntries(root: ExplorerRoot, directory: string): Promise<DirEntry[]> {
    const { isViewExcluded } = this.dependencies.settings.root(root.id);
    const { entries } = await this.dependencies.snapshots.get(root, directory);
    return entries.filter((entry) => !isViewExcluded(relativePosix(root.path, path.join(directory, entry.name))));
  }

  private async directoryChildren(
    root: ExplorerRoot,
    directory: string,
    parent?: RootNode | EntryNode,
  ): Promise<ExplorerNode[]> {
    let entries: DirEntry[];
    try {
      entries = await this.visibleEntries(root, directory);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return [{ type: 'message', root, directory, parent, text: 'Cannot read this folder', detail }];
    }
    const { showDotFiles, showEmptyGroups } = this.dependencies.settings.view();
    const present = new Set(entries.map((entry) => classify(entry.name, entry.kind)));
    return GROUP_ORDER.filter(
      (group) => (showDotFiles || group !== 'dotfiles') && (showEmptyGroups || present.has(group)),
    ).map((group) => {
      const id = groupId(root, directory, group);
      const node = this.groups.get(id) ?? { type: 'group', root, directory, group, parent };
      node.parent = parent;
      this.groups.set(id, node);
      return node;
    });
  }

  private async groupChildren(node: GroupNode): Promise<EntryNode[]> {
    const { sizes, settings } = this.dependencies;
    const { root, directory, group } = node;
    let entries: DirEntry[];
    try {
      entries = await this.visibleEntries(root, directory);
    } catch {
      return [];
    }
    const view = settings.view();
    const { policy } = settings.root(root.id);
    const members = entries
      .filter((entry) => classify(entry.name, entry.kind) === group)
      .map((entry) => ({ entry, target: { root, path: path.join(directory, entry.name), kind: entry.kind } }));

    const needsSizes = view.showSizes || view.sortBy === 'size';
    if (needsSizes || view.sortBy === 'modified') {
      sizes.request(groupId(root, directory, group), members.map((member) => member.target), policy, needsSizes);
    }

    const order = { mode: view.sortBy, direction: view.sortDirection };
    return members
      .map(({ entry, target }) => ({ entry, target, sortable: { name: entry.name, ...sizes.get(target, policy) } }))
      .sort((left, right) => compareEntries(left.sortable, right.sortable, order))
      .map(({ entry, target }) => ({
        type: 'entry',
        root,
        path: target.path,
        name: entry.name,
        kind: entry.kind,
        parent: node,
      }));
  }
}
