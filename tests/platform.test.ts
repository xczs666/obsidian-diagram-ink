import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { platformInfo, browserCandidates, searchDirectories, toolNames, hardwareArchitecture } from '../src/platform';
import { acceptsBinary, binaryInfo, findExecutable, nativeEnvironment, ToolResolver, ToolError, NATIVE_CATALOG } from '../src/tools';
import { textKeyMatches, textKeyLabel, loadSettings } from '../src/settings';
import { CapabilityService, type CapabilityProbes } from '../src/capabilities';

test('Desktop target matrix keeps Windows ARM x64 emulation distinct from native architectures', () => {
  for (const os of ['darwin', 'win32', 'linux'] as const) for (const arch of ['x64', 'arm64']) assert.ok(platformInfo(os, arch).supported);
  assert.equal(platformInfo('android', 'arm64').supported, false);
  assert.equal(platformInfo('linux', 'ia32').supported, false);
  assert.ok(acceptsBinary({ os: 'win32', arches: ['x64'] }, platformInfo('win32', 'arm64')));
  assert.ok(!acceptsBinary({ os: 'darwin', arches: ['arm64'] }, platformInfo('darwin', 'x64')));
  assert.ok(!acceptsBinary({ os: 'linux', arches: ['x64'] }, platformInfo('darwin', 'x64')));
  assert.equal(hardwareArchitecture('AMD64', 'x64', { PROCESSOR_ARCHITEW6432: 'ARM64' }), 'arm64');
  assert.ok(!acceptsBinary({ os: 'win32', arches: ['x64'] }, { ...platformInfo('win32', 'arm64'), osRelease: '10.0.19045' }));
  assert.ok(acceptsBinary({ os: 'win32', arches: ['x64'] }, { ...platformInfo('win32', 'arm64'), osRelease: '10.0.26100' }));
});
test('Executable headers identify ELF, PE, Mach-O and universal Mac binaries and reject wrappers', () => {
  const elf = Buffer.alloc(64); elf.set([0x7f, 69, 76, 70, 2, 1]); elf.writeUInt16LE(183, 18);
  assert.deepEqual(binaryInfo(elf), { os: 'linux', arches: ['arm64'] });
  const pe = Buffer.alloc(128); pe.write('MZ'); pe.writeUInt32LE(80, 60); pe.write('PE\0\0', 80); pe.writeUInt16LE(0x8664, 84);
  assert.deepEqual(binaryInfo(pe), { os: 'win32', arches: ['x64'] });
  const mac = Buffer.alloc(32); mac.writeUInt32BE(0xcffaedfe); mac.writeUInt32LE(0x100000c, 4);
  assert.deepEqual(binaryInfo(mac), { os: 'darwin', arches: ['arm64'] });
  const universal = Buffer.alloc(48); universal.writeUInt32BE(0xcafebabe); universal.writeUInt32BE(2, 4); universal.writeUInt32BE(0x1000007, 8); universal.writeUInt32BE(0x100000c, 28);
  assert.deepEqual(binaryInfo(universal), { os: 'darwin', arches: ['x64', 'arm64'] });
  assert.equal(binaryInfo(Buffer.from('#!/bin/sh\nexec java -jar plantuml.jar')), undefined);
  pe.writeUInt32LE(1024 * 1024, 60); assert.equal(binaryInfo(pe), undefined);
});
test('Windows discovery uses executable names and Windows paths without inheriting host separators', () => {
  const info = platformInfo('win32', 'arm64');
  assert.deepEqual(toolNames(['dot'], info), ['dot.exe', 'dot']);
  assert.deepEqual(searchDirectories(info, { Path: 'C:\\Tools;D:\\中文 空格', SystemRoot: 'C:\\Windows' }), ['C:\\Tools', 'D:\\中文 空格', 'C:\\Windows\\System32', 'C:\\Windows']);
  assert.ok(browserCandidates(info, { LOCALAPPDATA: 'C:\\Users\\Example\\AppData\\Local' }).includes('C:\\Users\\Example\\AppData\\Local\\Microsoft\\Edge\\Application\\msedge.exe'));
});
test('Missing explicit paths and Java wrappers never fall back to another native tool', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'diagram-ink-tools-'));
  try {
    const wrapper = path.join(dir, '中文 renderer'); await writeFile(wrapper, '#!/bin/sh\nexit 99\n'); await chmod(wrapper, 0o755);
    await assert.rejects(new ToolResolver().native(wrapper), (e: unknown) => e instanceof ToolError && e.code === 'wrong_format');
    await assert.rejects(new ToolResolver().native(path.join(dir, 'missing')), (e: unknown) => e instanceof ToolError && e.code === 'invalid_path');
    await assert.rejects(findExecutable('relative-executable', ['dot']), (e: unknown) => e instanceof ToolError && e.code === 'invalid_path');
    assert.equal(await findExecutable(wrapper, ['dot']), wrapper);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('Automatic native discovery continues past wrappers and incompatible candidates without running them', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'diagram-ink-native-search-'));
  try {
    const wrapper = path.join(dir, 'legacy-wrapper');
    await writeFile(wrapper, '#!/bin/sh\nexit 99\n'); await chmod(wrapper, 0o755);
    const wrong = Buffer.alloc(128);
    if (process.platform === 'darwin') { wrong.write('MZ'); wrong.writeUInt32LE(80, 60); wrong.write('PE\0\0', 80); wrong.writeUInt16LE(0x8664, 84); }
    else { wrong.writeUInt32BE(0xcffaedfe); wrong.writeUInt32LE(0x100000c, 4); }
    const info = platformInfo(), name = NATIVE_CATALOG[info.key as keyof typeof NATIVE_CATALOG].name;
    const incompatible = path.join(dir, name); await writeFile(incompatible, wrong); await chmod(incompatible, 0o755);
    await assert.rejects(new ToolResolver(wrapper, () => [dir]).native(), (e: unknown) => e instanceof ToolError && e.code === 'wrong_arch');
    await assert.rejects(new ToolResolver(wrapper, () => [dir]).native(wrapper), (e: unknown) => e instanceof ToolError && e.code === 'wrong_format');
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('Native child environment always provides an explicit external DOT choice and strips JVM injection', () => {
  const env = nativeEnvironment('/tools/native-plantuml');
  assert.equal(env.GRAPHVIZ_DOT, path.join('/tools/native-plantuml', 'diagram-ink-no-dot'));
  assert.equal(nativeEnvironment('/tools/native-plantuml', '/tools/dot').GRAPHVIZ_DOT, '/tools/dot');
  assert.equal(env.PLANTUML_SECURITY_PROFILE, 'INSECURE');
  assert.equal(env.JAVA_TOOL_OPTIONS, undefined);
});
test('Mod shortcuts use Command on Mac and Control on Windows/Linux, retaining exact modifier checks', () => {
  for (const mac of [true, false]) {
    const event = { key: 'Enter', metaKey: mac, ctrlKey: !mac, shiftKey: false, altKey: false } as KeyboardEvent;
    assert.ok(textKeyMatches(event, 'Mod-Enter', mac));
    assert.ok(!textKeyMatches({ ...event, shiftKey: true } as KeyboardEvent, 'Mod-Enter', mac));
    assert.ok(!textKeyMatches({ ...event, metaKey: true, ctrlKey: true } as KeyboardEvent, 'Mod-Enter', mac));
  }
  assert.equal(textKeyLabel('Mod-Enter', true), '⌘Enter'); assert.equal(textKeyLabel('Mod-Enter', false), 'Ctrl+Enter');
  const old = loadSettings({ javaPath: 'legacy', jarPath: 'legacy.jar', extensionSetting: 3 });
  assert.equal(old.nativePath, ''); assert.equal(old.javaPath, 'legacy'); assert.equal((old as unknown as Record<string, unknown>).extensionSetting, 3);
});
const probes = (overrides: Partial<CapabilityProbes> = {}): CapabilityProbes => ({ plantuml: async () => ({ version: '1.2026.10' }), graphviz: async () => ({}), mermaid: async () => ({}), pdf: async () => ({}), ...overrides });
test('Capability checks merge concurrent requests, isolate failures/timeouts and redact unexpected output', async () => {
  let calls = 0, aborted = false;
  const service = new CapabilityService(probes({
    plantuml: async () => { calls++; throw new ToolError('missing', '/private/path secret'); },
    graphviz: signal => new Promise(() => { signal.addEventListener('abort', () => { aborted = true; }); }),
    pdf: async () => ({ version: '/private/path', architecture: 'secret', mode: 'token=secret' }),
  }), 50);
  const one = service.check(), two = service.check(); assert.equal(one, two);
  const result = await one;
  assert.deepEqual(result.map(r => r.state), ['missing', 'timeout', 'ready', 'ready']);
  assert.equal(calls, 1); assert.ok(aborted);
  const text = service.diagnostic('0.4.0', '1.15.1'); assert.doesNotMatch(text, /secret|private|token/); assert.match(text, /missing/);
  service.close();
});
test('Disabling capability checks cancels owned probes and invalidation prevents stale results', async () => {
  let aborted = 0;
  const service = new CapabilityService(probes({ plantuml: signal => new Promise(() => signal.addEventListener('abort', () => aborted++)) }), 5000);
  const pending = service.check(); await new Promise(resolve => setTimeout(resolve, 0)); service.invalidate();
  assert.equal((await pending)[0].state, 'cancelled'); assert.equal(aborted, 1); assert.deepEqual(service.results, []);
  const next = service.check(); service.close(); assert.equal((await next)[0].state, 'cancelled');
  assert.ok((await service.check()).every(result => result.state === 'cancelled'));
});
