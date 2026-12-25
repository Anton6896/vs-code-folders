import * as vscode from 'vscode';
import type { Settings } from './configuration/settings';
import type { EntryNode } from './explorer/nodes';
import type { SortMode } from './explorer/sorting';

export interface CommandContext {
  settings: Settings;
  refresh: () => void;
  redraw: () => void;
}

async function selectSort({ settings, redraw }: CommandContext): Promise<void> {
  const { sortBy } = settings.view();
  const choices: { label: string; mode?: SortMode }[] = [
    { label: 'Size', mode: 'size' },
    { label: 'Name', mode: 'name' },
    { label: 'Modified', mode: 'modified' },
    { label: 'Use Settings' },
  ];
  const choice = await vscode.window.showQuickPick(
    choices.map((item) => ({ ...item, description: item.mode === sortBy ? 'current' : undefined })),
    { placeHolder: 'Sort each group by' },
  );
  if (!choice) {
    return;
  }
  await settings.override('sortBy', choice.mode);
  // Names read A to Z; sizes and dates are most useful largest and newest first.
  await settings.override('sortDirection', choice.mode && (choice.mode === 'name' ? 'asc' : 'desc'));
  redraw();
}

export function registerCommands(context: CommandContext): vscode.Disposable[] {
  const { settings, redraw } = context;
  const commands: Record<string, (node?: EntryNode) => unknown> = {
    refresh: context.refresh,
    selectSort: () => selectSort(context),
    toggleDirection: async () => {
      await settings.override('sortDirection', settings.view().sortDirection === 'asc' ? 'desc' : 'asc');
      redraw();
    },
    toggleSizes: async () => {
      await settings.override('showSizes', !settings.view().showSizes);
      redraw();
    },
    toggleDotFiles: async () => {
      await settings.override('showDotFiles', !settings.view().showDotFiles);
      redraw();
    },
    toggleEmptyGroups: async () => {
      await settings.override('showEmptyGroups', !settings.view().showEmptyGroups);
      redraw();
    },
    openFile: (node) => node?.kind === 'file' && vscode.commands.executeCommand('vscode.open', vscode.Uri.file(node.path)),
    revealInNativeExplorer: async (node) => {
      if (!node) {
        return;
      }
      try {
        // Not part of the documented command list, so it may disappear.
        await vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(node.path));
      } catch {
        void vscode.window.showInformationMessage('This version of VS Code cannot reveal the file in the Explorer.');
      }
    },
  };
  return Object.entries(commands).map(([name, run]) =>
    vscode.commands.registerCommand(`groupedExplorer.${name}`, run),
  );
}
