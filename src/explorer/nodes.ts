import * as vscode from 'vscode';
import type { Root } from '../filesystem/directory-snapshots';
import type { EntryKind } from '../filesystem/types';
import type { GroupKind } from './grouping';

export interface ExplorerRoot extends Root {
  uri: vscode.Uri;
  name: string;
  supported: boolean;
}

export interface RootNode {
  type: 'root';
  root: ExplorerRoot;
  parent?: undefined;
}

export interface GroupNode {
  type: 'group';
  root: ExplorerRoot;
  directory: string;
  group: GroupKind;
  parent?: RootNode | EntryNode;
}

export interface EntryNode {
  type: 'entry';
  root: ExplorerRoot;
  path: string;
  name: string;
  kind: EntryKind;
  parent: GroupNode;
}

export interface MessageNode {
  type: 'message';
  root: ExplorerRoot;
  directory: string;
  text: string;
  detail: string;
  parent?: RootNode | EntryNode;
}

export type ExplorerNode = RootNode | GroupNode | EntryNode | MessageNode;

export function groupId(root: ExplorerRoot, directory: string, group: GroupKind): string {
  return JSON.stringify(['group', root.id, directory, group]);
}

export function nodeId(node: ExplorerNode): string {
  switch (node.type) {
    case 'root':
      return JSON.stringify(['root', node.root.id]);
    case 'group':
      return groupId(node.root, node.directory, node.group);
    case 'entry':
      return JSON.stringify(['entry', node.root.id, node.path, node.kind, node.parent.group]);
    case 'message':
      return JSON.stringify(['message', node.root.id, node.directory]);
  }
}

export function workspaceRoots(): ExplorerRoot[] {
  return (vscode.workspace.workspaceFolders ?? []).map((folder) => ({
    id: folder.uri.toString(),
    path: folder.uri.fsPath,
    uri: folder.uri,
    name: folder.name,
    supported: folder.uri.scheme === 'file',
  }));
}
