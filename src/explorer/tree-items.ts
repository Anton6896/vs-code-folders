import * as vscode from 'vscode';
import type { EntryInfo } from '../filesystem/size-service';
import type { SizeResult } from '../filesystem/types';
import { formatSize } from '../utils/format-size';
import type { GroupKind } from './grouping';
import { nodeId, type EntryNode, type GroupNode, type MessageNode, type RootNode } from './nodes';

// 'file-directory' is the folder glyph: the ids 'folder' and 'file' would switch to the file icon theme.
const GROUPS: Record<GroupKind, { label: string; icon: string }> = {
  dotfiles: { label: 'Dot Files', icon: 'eye-closed' },
  folders: { label: 'Folders', icon: 'file-directory' },
  files: { label: 'Files', icon: 'files' },
};

function describe(size: SizeResult): string {
  switch (size.state) {
    case 'pending':
      return 'Pending';
    case 'unknown':
      return 'Unknown';
    case 'excluded':
      return 'Excluded';
    case 'known':
      return formatSize(size.bytes);
    case 'partial':
      return `≥ ${formatSize(size.bytes)} (partial)`;
  }
}

function explain(size: SizeResult): string[] {
  switch (size.state) {
    case 'pending':
      return ['Size not calculated yet'];
    case 'unknown':
      return [`Size unknown: ${size.reason}`];
    case 'excluded':
      return ['Left out of folder totals by groupedExplorer.sizeExclude'];
    default:
      return [
        `${size.bytes.toLocaleString('en-US')} bytes`,
        ...(size.state === 'partial' ? [`Incomplete: ${size.reason}`] : []),
        ...(size.hasExclusions ? ['Excluded paths are not counted'] : []),
      ];
  }
}

export function rootItem({ root }: RootNode): vscode.TreeItem {
  const state = root.supported
    ? vscode.TreeItemCollapsibleState.Expanded
    : vscode.TreeItemCollapsibleState.None;
  const item = new vscode.TreeItem(root.name, state);
  item.id = nodeId({ type: 'root', root });
  item.iconPath = new vscode.ThemeIcon('root-folder');
  item.description = root.supported ? undefined : 'Not supported: not a local folder';
  return item;
}

export function groupItem(node: GroupNode): vscode.TreeItem {
  const { label, icon } = GROUPS[node.group];
  const item = new vscode.TreeItem(label, vscode.TreeItemCollapsibleState.Expanded);
  item.id = nodeId(node);
  item.iconPath = new vscode.ThemeIcon(icon);
  item.contextValue = 'group';
  return item;
}

export function entryItem(node: EntryNode, info: EntryInfo, showSize: boolean): vscode.TreeItem {
  const uri = vscode.Uri.file(node.path);
  const state =
    node.kind === 'directory' ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None;
  const item = new vscode.TreeItem(node.name, state);
  item.id = nodeId(node);
  item.resourceUri = uri;
  item.contextValue = node.kind;
  item.iconPath =
    node.kind === 'directory'
      ? vscode.ThemeIcon.Folder
      : node.kind === 'file'
        ? vscode.ThemeIcon.File
        : new vscode.ThemeIcon(node.kind === 'link' ? 'file-symlink-file' : 'question');
  if (showSize) {
    item.description = describe(info.size);
  }
  item.tooltip = [
    node.path,
    ...(node.kind === 'link' ? ['Symbolic link (not followed)'] : []),
    ...(showSize ? explain(info.size) : []),
  ].join('\n');
  if (node.kind === 'file') {
    item.command = { command: 'groupedExplorer.openFile', title: 'Open File', arguments: [node] };
  }
  return item;
}

export function messageItem(node: MessageNode): vscode.TreeItem {
  const item = new vscode.TreeItem(node.text);
  item.id = nodeId(node);
  item.iconPath = new vscode.ThemeIcon('warning');
  item.tooltip = node.detail;
  return item;
}
