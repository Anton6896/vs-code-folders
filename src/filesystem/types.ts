export type EntryKind = 'directory' | 'file' | 'link' | 'other';

export interface DirEntry {
  name: string;
  kind: EntryKind;
}

export interface Metadata {
  kind: EntryKind;
  bytes: number;
  mtimeMs: number;
}

export type SizeResult =
  | { state: 'pending' }
  | { state: 'known'; bytes: number; hasExclusions: boolean }
  | { state: 'partial'; bytes: number; hasExclusions: boolean; reason: string }
  | { state: 'unknown'; reason: string }
  | { state: 'excluded' };
