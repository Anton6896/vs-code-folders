import type { SizeResult } from '../filesystem/types';

export type SortMode = 'size' | 'name' | 'modified';
export type SortDirection = 'asc' | 'desc';

export interface SortableEntry {
  name: string;
  size: SizeResult;
  mtimeMs?: number;
}

export interface SortOrder {
  mode: SortMode;
  direction: SortDirection;
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

const compareNames = (left: string, right: string): number =>
  collator.compare(left, right) || (left < right ? -1 : left > right ? 1 : 0);

function numericKey(entry: SortableEntry, mode: SortMode): number | undefined {
  if (mode === 'modified') {
    return entry.mtimeMs;
  }
  return entry.size.state === 'known' ? entry.size.bytes : undefined;
}

export function compareEntries(left: SortableEntry, right: SortableEntry, { mode, direction }: SortOrder): number {
  const sign = direction === 'asc' ? 1 : -1;
  if (mode === 'name') {
    return sign * compareNames(left.name, right.name);
  }
  const a = numericKey(left, mode);
  const b = numericKey(right, mode);
  if (a === undefined || b === undefined) {
    if (a !== b) {
      return a === undefined ? 1 : -1;
    }
  } else if (a !== b) {
    return sign * (a - b);
  }
  return compareNames(left.name, right.name);
}
