import assert from 'node:assert/strict';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { Settings } from '../../src/configuration/settings';
import { workspaceRoots, type EntryNode, type ExplorerNode } from '../../src/explorer/nodes';
import { GroupedExplorerProvider } from '../../src/explorer/provider';
import { DirectorySnapshots } from '../../src/filesystem/directory-snapshots';
import { LocalFileSystem } from '../../src/filesystem/filesystem';
import { SizeService } from '../../src/filesystem/size-service';

export async function run(): Promise<void> {
  const extension = vscode.extensions.getExtension('ant-apps.grouped-explorer');
  assert.ok(extension, 'extension is installed');
  await extension.activate();
  const commands = await vscode.commands.getCommands(true);
  for (const { command } of extension.packageJSON.contributes.commands) {
    assert.ok(commands.includes(command), command);
  }
  assert.ok(commands.includes('revealInExplorer'), 'revealInExplorer');
  await vscode.commands.executeCommand('groupedExplorer.focus');

  const fileSystem = new LocalFileSystem();
  const sizes = new SizeService(fileSystem, { onPublish: () => {}, batchMs: 0 });
  const state = new Map<string, unknown>();
  const settings = new Settings({
    keys: () => [...state.keys()],
    get: <T>(key: string) => state.get(key) as T,
    update: async (key: string, value: unknown) => void state.set(key, value),
  });
  const provider = new GroupedExplorerProvider({
    roots: workspaceRoots,
    snapshots: new DirectorySnapshots(fileSystem),
    sizes,
    settings,
  });

  const groups = async (parent: ExplorerNode) => {
    const result = new Map<string, EntryNode[]>();
    for (const group of await provider.getChildren(parent)) {
      assert.equal(group.type, 'group');
      const children = (await provider.getChildren(group)) as EntryNode[];
      result.set(group.type === 'group' ? group.group : '', children);
    }
    return result;
  };
  const names = (map: Map<string, EntryNode[]>) =>
    [...map].map(([group, entries]) => [group, entries.map((entry) => entry.name).sort()]);

  const roots = await provider.getChildren();
  assert.deepEqual(roots.map((node) => node.type === 'root' && node.root.name), ['first', 'second']);

  const top = await groups(roots[0]);
  assert.deepEqual(names(top), [
    ['dotfiles', ['.env', '.git']],
    ['folders', ['src']],
    ['files', ['README.md', 'link']],
  ]);

  const source = top.get('folders')![0];
  const inner = await groups(source);
  assert.deepEqual(names(inner), [
    ['dotfiles', ['.hidden']],
    ['files', ['a.ts']],
  ]);

  const link = top.get('files')!.find((entry) => entry.name === 'link')!;
  const linkItem = provider.getTreeItem(link);
  assert.equal(linkItem.collapsibleState, vscode.TreeItemCollapsibleState.None);
  assert.equal(linkItem.command, undefined);

  assert.equal(provider.getTreeItem(source).description, undefined, 'sizes are hidden by default');
  await sizes.whenIdle();
  const target = { root: source.root, path: source.path, kind: source.kind };
  assert.equal(sizes.get(target, settings.root(source.root.id).policy).size.state, 'pending', 'hidden sizes are not scanned');
  state.set('showSizes', true);
  await provider.getChildren(source.parent);
  await sizes.whenIdle();
  assert.equal(provider.getTreeItem(source).description, '11 B');

  const file = inner.get('files')![0];
  const command = provider.getTreeItem(file).command!;
  await vscode.commands.executeCommand(command.command, ...command.arguments!);
  assert.equal(
    vscode.window.activeTextEditor?.document.uri.fsPath,
    path.join(source.path, 'a.ts'),
  );
  sizes.dispose();
}
