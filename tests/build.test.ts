import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat, mkdtemp, mkdir, writeFile, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runProcess } from '../src/runtime';

test('Build help and argument failures work without packages or native tools and never modify outputs', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'diagram-ink-build-'));
  try {
    await mkdir(path.join(dir, 'scripts'));
    const script = path.join(dir, 'scripts/build.mjs'), output = path.join(dir, 'main.js');
    await copyFile('scripts/build.mjs', script); await writeFile(output, 'untouched');
    const before = (await stat(output)).mtimeMs;
    const help = await runProcess(process.execPath, [script, '--help'], { env: { ...process.env, PLANTUML_NATIVE: '/missing-native' } });
    assert.equal(help.code, 0); assert.match(help.stdout, /--package/); assert.match(help.stdout, /--sourcemap/);
    for (const args of [['--invalid'], ['--native', '/missing-native']]) {
      const invalid = await runProcess(process.execPath, [script, ...args]);
      assert.notEqual(invalid.code, 0); assert.match(invalid.stderr, /Unknown or incomplete/);
    }
    assert.equal((await stat(output)).mtimeMs, before); assert.equal(await readFile(output, 'utf8'), 'untouched');
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('Community package is exactly three files with licenses inside the loadable JavaScript', async () => {
  const built = await runProcess(process.execPath, ['scripts/build.mjs', '--package'], { timeoutMs: 30000, env: { ...process.env, PLANTUML_NATIVE: '/missing-native' } });
  assert.equal(built.code, 0, built.stderr);
  const { version } = JSON.parse(await readFile('manifest.json', 'utf8'));
  const archive = path.resolve(`dist/obsidian-diagram-ink-${version}.zip`);
  assert.equal(built.stdout.trim(), archive);
  const { unzipSync, strFromU8 } = await import('fflate');
  const files = unzipSync(await readFile(archive));
  assert.deepEqual(Object.keys(files).sort(), ['main.js', 'manifest.json', 'styles.css'].map(n => `diagram-ink/${n}`).sort());
  for (const name of ['main.js', 'manifest.json', 'styles.css']) assert.deepEqual(Buffer.from(files[`diagram-ink/${name}`]), await readFile(`dist/community/${name}`));
  const manifest = JSON.parse(strFromU8(files['diagram-ink/manifest.json']));
  assert.equal(manifest.isDesktopOnly, true); assert.equal(manifest.id, 'diagram-ink');
  const entry = strFromU8(files['diagram-ink/main.js']);
  assert.match(entry, /module.exports/); assert.match(entry, /Permission is hereby granted/);
  assert.doesNotMatch(entry, /sourceMappingURL|\/Users\//);
});

test('Desktop test help has no application or plugin prerequisites and invalid arguments fail', async () => {
  const help = await runProcess(process.execPath, ['scripts/obsidian-test.mjs', '--help', '--app', '/missing/app']);
  assert.equal(help.code, 0); assert.match(help.stdout, /isolated/); assert.match(help.stdout, /--plugins/); assert.match(help.stdout,/--baseline-only/); assert.match(help.stdout,/--inline-only/);
  const invalid = await runProcess(process.execPath, ['scripts/obsidian-test.mjs', '--invalid']);
  assert.notEqual(invalid.code, 0); assert.match(invalid.stderr, /Unknown or incomplete/);
  const conflict = await runProcess(process.execPath,['scripts/obsidian-test.mjs','--inline-only','--baseline-only']);
  assert.notEqual(conflict.code,0);assert.match(conflict.stderr,/mutually exclusive/);
});

test('Mermaid test help and invalid scopes never start an application', async () => {
  const help = await runProcess(process.execPath, ['scripts/mermaid-test.mjs', '--help', '--app', '/missing/app']);
  assert.equal(help.code, 0); assert.match(help.stdout, /isolated/);
  for (const args of [['--invalid'], ['--app'], ['--probe-only', '--fields-only']]) {
    const result = await runProcess(process.execPath, ['scripts/mermaid-test.mjs', ...args]);
    assert.notEqual(result.code, 0); assert.match(result.stderr, /Unknown or incomplete|mutually exclusive/);
  }
});

test('Cold-start test help is safe and invalid sample counts fail before starting an application', async () => {
  const help = await runProcess(process.execPath, ['scripts/cold-start-test.mjs', '--help', '--app', '/missing/app']);
  assert.equal(help.code, 0); assert.match(help.stdout, /isolated/);
  for (const args of [['--invalid'], ['--samples'], ['--samples', '0'], ['--samples', '21']]) {
    const result = await runProcess(process.execPath, ['scripts/cold-start-test.mjs', ...args]);
    assert.notEqual(result.code, 0); assert.match(result.stderr, /Unknown or incomplete|between 1 and 20/);
  }
});
