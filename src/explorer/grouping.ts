import type { EntryKind } from '../filesystem/types';

export type GroupKind = 'dotfiles' | 'folders' | 'files';

export const GROUP_ORDER: readonly GroupKind[] = ['dotfiles', 'folders', 'files'];

export function classify(name: string, kind: EntryKind): GroupKind {
  if (name.startsWith('.')) {
    return 'dotfiles';
  }
  return kind === 'directory' ? 'folders' : 'files';
}
