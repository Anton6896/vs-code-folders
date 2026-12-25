import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { runTests } from '@vscode/test-electron';

async function main(): Promise<void> {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'grouped-smoke-')));
  const first = path.join(base, 'first');
  const second = path.join(base, 'second');
  await fs.mkdir(path.join(first, '.git'), { recursive: true });
  await fs.mkdir(path.join(first, 'src', '.hidden'), { recursive: true });
  await fs.mkdir(second);
  await fs.writeFile(path.join(first, '.env'), 'A=1\n');
  await fs.writeFile(path.join(first, '.git', 'HEAD'), 'ref: x\n');
  await fs.writeFile(path.join(first, 'README.md'), '# fixture\n');
  await fs.writeFile(path.join(first, 'src', 'a.ts'), 'export {};\n');
  await fs.writeFile(path.join(second, 'other.txt'), 'x');
  await fs.symlink(path.join(first, 'src'), path.join(first, 'link'));
  const workspace = path.join(base, 'fixture.code-workspace');
  await fs.writeFile(workspace, JSON.stringify({ folders: [{ path: 'first' }, { path: 'second' }] }));

  try {
    await runTests({
      version: '1.150.0',
      extensionDevelopmentPath: path.resolve(__dirname, '../../..'),
      extensionTestsPath: path.join(__dirname, 'smoke.test'),
      launchArgs: [
        workspace,
        '--no-sandbox',
        '--disable-gpu',
        '--disable-extensions',
        '--disable-workspace-trust',
        `--user-data-dir=${path.join(base, 'user-data')}`,
      ],
    });
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
