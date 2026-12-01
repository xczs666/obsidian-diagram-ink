import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, mkdir, copyFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { runProcess } from '../src/process';

test('Release check help is read-only and works without a Git repository or dependencies', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'diagram-ink-release-help-'));
  try {
    const script = path.join(dir, 'check.mjs'); await copyFile('scripts/release-check.mjs', script);
    const result = await runProcess(process.execPath, [script, '--help', '--root', '/missing']);
    assert.equal(result.code, 0); assert.match(result.stdout, /--forbid/);
    const invalid = await runProcess(process.execPath, [script, '--unknown']); assert.notEqual(invalid.code, 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('Release inspection detects removed private history and extra candidate files without printing their content', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'diagram-ink-release-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  try {
    git('init'); git('config', 'user.name', 'Synthetic test'); git('config', 'user.email', 'test@example.invalid');
    await writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ id: 'diagram-ink', version: '0.4.0', minAppVersion: '1.15.1', isDesktopOnly: true }));
    await writeFile(path.join(dir, 'package.json'), JSON.stringify({ version: '0.4.0' })); await writeFile(path.join(dir, 'versions.json'), '{"0.4.0":"1.15.1"}');
    await writeFile(path.join(dir, 'README.md'), 'Synthetic release fixture\n'); git('add', '.'); git('commit', '-m', 'clean baseline');
    const script = path.resolve('scripts/release-check.mjs');
    const good = await runProcess(process.execPath, [script, '--root', dir]); assert.equal(good.code, 0, good.stderr); assert.deepEqual(JSON.parse(good.stdout).findings, []);
    const registry = ['https:', '', 'packages.example.invalid', 'fixture.tgz'].join('/');
    await writeFile(path.join(dir, 'package-lock.json'), JSON.stringify({ packages: { fixture: { resolved: registry } } })); git('add', '.'); git('commit', '-m', 'synthetic registry fixture');
    const registryCheck = await runProcess(process.execPath, [script, '--root', dir]);
    assert.equal(registryCheck.code, 1); assert.ok(JSON.parse(registryCheck.stdout).findings.some((f: { file: string; rule: string }) => f.file === 'package-lock.json' && f.rule === 'non-public-package-registry'));
    assert.ok(!registryCheck.stdout.includes(registry));
    await writeFile(path.join(dir, 'package-lock.json'), JSON.stringify({ packages: { fixture: { resolved: 'https://registry.npmjs.org/fixture/-/fixture-1.0.0.tgz' } } })); git('add', '.'); git('commit', '-m', 'use public registry');
    const registryHistory = await runProcess(process.execPath, [script, '--root', dir]);
    assert.equal(registryHistory.code, 1); assert.ok(JSON.parse(registryHistory.stdout).findings.some((f: { file: string; rule: string }) => f.file.startsWith('git:') && f.rule === 'non-public-package-registry'));
    const privateText = 'SYNTHETIC_PRIVATE_MARKER'; await writeFile(path.join(dir, 'README.md'), privateText); git('add', '.'); git('commit', '-m', 'synthetic private fixture');
    await writeFile(path.join(dir, 'README.md'), 'Restored public text'); git('add', '.'); git('commit', '-m', 'restore content');
    const history = await runProcess(process.execPath, [script, '--root', dir, '--forbid', privateText]);
    assert.equal(history.code, 1); assert.ok(JSON.parse(history.stdout).findings.some((f: { file: string }) => f.file.startsWith('git:'))); assert.ok(!history.stdout.includes(privateText));
    await mkdir(path.join(dir, 'unrelated')); await writeFile(path.join(dir, 'unrelated/notes.txt'), 'private fixture'); git('add', '.');
    const extra = await runProcess(process.execPath, [script, '--root', dir]); assert.equal(extra.code, 1); assert.ok(JSON.parse(extra.stdout).findings.some((f: { rule: string }) => f.rule === 'path-not-allowed'));
    assert.equal(await readFile(path.join(dir, 'README.md'), 'utf8'), 'Restored public text');
  } finally { await rm(dir, { recursive: true, force: true }); }
});
