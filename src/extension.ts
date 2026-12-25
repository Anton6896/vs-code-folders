import * as vscode from 'vscode';
import { registerCommands } from './commands';
import { SECTION, Settings } from './configuration/settings';
import { GROUP_ORDER } from './explorer/grouping';
import { groupId, workspaceRoots, type ExplorerNode } from './explorer/nodes';
import { GroupedExplorerProvider } from './explorer/provider';
import { DirectorySnapshots, type Root } from './filesystem/directory-snapshots';
import { LocalFileSystem } from './filesystem/filesystem';
import { RefreshCoordinator } from './filesystem/refresh-coordinator';
import { SizeService } from './filesystem/size-service';

function watch(root: Root, onChange: (changed: string) => void): vscode.Disposable {
  const watcher = vscode.workspace.createFileSystemWatcher(
    new vscode.RelativePattern(vscode.Uri.file(root.path), '**/*'),
  );
  const notify = (uri: vscode.Uri) => onChange(uri.fsPath);
  return vscode.Disposable.from(
    watcher,
    watcher.onDidCreate(notify),
    watcher.onDidChange(notify),
    watcher.onDidDelete(notify),
  );
}

export function activate(context: vscode.ExtensionContext): void {
  const settings = new Settings(context.workspaceState);
  const fileSystem = new LocalFileSystem();
  const snapshots = new DirectorySnapshots(fileSystem);
  const sizes: SizeService = new SizeService(fileSystem, { onPublish: (ids) => provider.refreshGroups(ids) });
  const provider: GroupedExplorerProvider = new GroupedExplorerProvider({
    roots: workspaceRoots,
    snapshots,
    sizes,
    settings,
  });
  const coordinator = new RefreshCoordinator({
    targets: [snapshots, sizes],
    watch,
    onRefresh: () => provider.refresh(),
  });
  const watchRoots = () =>
    coordinator.setRoots(
      workspaceRoots().filter((root) => root.supported),
      settings.view().autoRefresh,
    );
  watchRoots();

  const view = vscode.window.createTreeView<ExplorerNode>('groupedExplorer', { treeDataProvider: provider });

  // Drop queued and running size work: the redraw asks again for what is still shown.
  const redraw = () => {
    sizes.pause();
    if (view.visible) {
      sizes.resume();
    }
    provider.refresh();
  };

  context.subscriptions.push(
    view,
    coordinator,
    sizes,
    { dispose: () => snapshots.clear() },
    ...registerCommands({
      settings,
      refresh: () => coordinator.refreshAll(),
      redraw,
    }),
    view.onDidChangeVisibility(({ visible }) => {
      if (visible) {
        sizes.resume();
        provider.refresh();
      } else {
        sizes.pause();
      }
    }),
    view.onDidCollapseElement(({ element }) => {
      if (element.type === 'group') {
        sizes.cancel(groupId(element.root, element.directory, element.group));
      } else if (element.type === 'entry') {
        GROUP_ORDER.forEach((group) => sizes.cancel(groupId(element.root, element.path, group)));
      }
    }),
    view.onDidExpandElement(({ element }) => provider.refreshNode(element)),
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      settings.reload();
      watchRoots();
      provider.refresh();
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (!event.affectsConfiguration(SECTION)) {
        return;
      }
      settings.reload();
      watchRoots();
      const rescan = ['sizeMode', 'sizeExclude', 'scanMaxEntries', 'autoRefresh'].some((key) =>
        event.affectsConfiguration(`${SECTION}.${key}`),
      );
      if (rescan) {
        coordinator.refreshAll();
      } else {
        redraw();
      }
    }),
  );
}
