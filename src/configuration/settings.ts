import * as vscode from 'vscode';
import type { SortDirection, SortMode } from '../explorer/sorting';
import type { ScanPolicy } from '../filesystem/size-service';
import { compileMatcher, type PathMatcher } from './matcher';

export const SECTION = 'groupedExplorer';

export interface ViewSettings {
  sortBy: SortMode;
  sortDirection: SortDirection;
  showEmptyGroups: boolean;
  showDotFiles: boolean;
  showSizes: boolean;
  autoRefresh: boolean;
}

export interface RootSettings {
  isViewExcluded: PathMatcher;
  policy: ScanPolicy;
}

type Override = Exclude<keyof ViewSettings, 'autoRefresh'>;

export class Settings {
  private readonly roots = new Map<string, RootSettings>();

  constructor(private readonly state: vscode.Memento) {}

  view(): ViewSettings {
    const configuration = vscode.workspace.getConfiguration(SECTION);
    const read = <K extends keyof ViewSettings>(key: K) =>
      this.state.get<ViewSettings[K]>(key) ?? (configuration.get(key) as ViewSettings[K]);
    return {
      sortBy: read('sortBy'),
      sortDirection: read('sortDirection'),
      showEmptyGroups: read('showEmptyGroups'),
      showDotFiles: read('showDotFiles'),
      showSizes: read('showSizes'),
      autoRefresh: configuration.get('autoRefresh') as boolean,
    };
  }

  root(rootId: string): RootSettings {
    let settings = this.roots.get(rootId);
    if (!settings) {
      const configuration = vscode.workspace.getConfiguration(SECTION, vscode.Uri.parse(rootId));
      const mode = configuration.get('sizeMode') as ScanPolicy['mode'];
      const maxEntries = Math.max(1, Number(configuration.get('scanMaxEntries')) || 1);
      const sizeExclude = configuration.get<string[]>('sizeExclude', []);
      settings = {
        isViewExcluded: compileMatcher(configuration.get<string[]>('viewExclude', [])),
        policy: {
          key: JSON.stringify([mode, maxEntries, sizeExclude]),
          mode,
          maxEntries,
          isSizeExcluded: compileMatcher(sizeExclude),
        },
      };
      this.roots.set(rootId, settings);
    }
    return settings;
  }

  /** `undefined` returns the value to the user's settings. */
  async override<K extends Override>(key: K, value: ViewSettings[K] | undefined): Promise<void> {
    await this.state.update(key, value);
  }

  reload(): void {
    this.roots.clear();
  }
}
