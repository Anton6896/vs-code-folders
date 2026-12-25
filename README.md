# Grouped Explorer

A VS Code view that lists every folder as three groups — **Dot Files**, **Folders**, **Files** — each sorted on its own, by name (A to Z) by default. It has its own Activity Bar icon and does not change the built-in Explorer.

## Install

```bash
npm ci
npm run package
code --install-extension grouped-explorer-0.1.0.vsix
```

Or run **Extensions: Install from VSIX...** in the Command Palette. Requires VS Code 1.150 or later.

## Use

Click the folders icon in the Activity Bar. The view title has **Sort By** and **Refresh**; the `⋯` menu toggles sort direction, sizes, dot files and empty groups. Sizes are hidden by default. Right-click a file for **Reveal in Explorer**.

Choices made in the view are remembered per workspace and override your settings. Picking **Name** sorts A to Z; picking **Size** or **Modified** sorts largest or newest first. **Sort By → Use Settings** clears the sort overrides.

## Settings

All keys start with `groupedExplorer.`.

| Key | Default | Meaning |
| --- | --- | --- |
| `sortBy` | `name` | `size`, `name` or `modified` (a folder's own modification time) |
| `sortDirection` | `asc` | `asc` or `desc` |
| `showEmptyGroups` | `false` | Show groups with no entries |
| `showDotFiles` | `true` | Show the Dot Files group |
| `showSizes` | `false` | Show sizes next to entries |
| `autoRefresh` | `true` | Refresh on file changes |
| `sizeMode` | `recursive` | `recursive` or `metadata` |
| `viewExclude` | `[]` | Globs hidden from the view |
| `sizeExclude` | `.git`, `node_modules`, `.venv`, `__pycache__`, `dist`, `build`, `.next`, `.pytest_cache` | Globs left out of folder totals |
| `scanMaxEntries` | `100000` | Entry limit for one folder scan |

Globs are matched case-sensitively against paths relative to the workspace folder, for example `**/node_modules` (any depth), `build` (only at the root) or `**/*.log`.

## What the sizes mean

- **recursive**: the sum of the *logical* file sizes below a folder. This is not disk usage: sparse or compressed files differ, and hard links are counted once per name.
- **metadata**: the entry's own size, like `ls -ldh`. For folders this is the directory record, not its contents. Exclusions do not apply.
- Symbolic links are never followed. A link counts as its own few bytes.
- `Excluded`: the entry matches `sizeExclude`. It can still be expanded, and its contents are sized normally. Parent totals do not include it — the tooltip says so. Set `sizeExclude` to `[]` for complete totals.
- `≥ N (partial)`: the scan hit `scanMaxEntries` or could not read something. `Unknown`: nothing could be read. Partial and unknown entries sort after known ones.

## Limitations

- Local folders only. Virtual workspaces are not supported; non-`file` folders are listed as unsupported.
- Automatic refresh depends on VS Code's file watcher, which honours `files.watcherExclude` (by default parts of `.git` and `node_modules`). Use **Refresh** when something is stale.
- Under constant file churn a large folder scan restarts and may stay `Pending` until the writes stop.
- In one group, only the first 10,000 entries are sized; the rest stay `Pending`.
- Developed for macOS. Automated tests run on Linux in Docker.

## Development

Press `F5` to start the Extension Development Host. Tests run in a container:

```bash
docker build -f Dockerfile.test -t grouped-explorer-test .
docker run --rm grouped-explorer-test npm test
docker run --rm grouped-explorer-test xvfb-run -a npm run test:integration
```

| Path | Responsibility |
| --- | --- |
| `src/extension.ts`, `src/commands.ts` | Wiring and commands |
| `src/explorer/` | Tree provider, tree items, grouping, sorting |
| `src/filesystem/` | File access, listing snapshots, size scans, cache, refresh |
| `src/configuration/` | Settings and glob matching |
