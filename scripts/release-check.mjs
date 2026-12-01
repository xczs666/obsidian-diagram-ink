#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFile, lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log(`Check the tracked release candidate and reachable Git history locally.
Usage: node scripts/release-check.mjs [--root PATH] [--forbid REGEX]
--root PATH     Git checkout to inspect; defaults to this script's parent.
--forbid REGEX  Additional private-content pattern; repeatable. No config files.
Checks allowed paths, secrets, personal home paths, private network addresses,
version consistency, public npm registry URLs and every reachable text blob.
No network or file writes.
Only file names, object IDs and rule IDs are reported; matched text is redacted.
Exit 0 means these automated checks pass; exit 1 means a finding or check failure.
Images and release attachments still require a separate human review.
Example: npm run release:check`);
  process.exit(0);
}
try {
  let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const extra = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--root' && args[i + 1] && !args[i + 1].startsWith('--')) root = path.resolve(args[++i]);
    else if (args[i] === '--forbid' && args[i + 1] && !args[i + 1].startsWith('--')) extra.push(new RegExp(args[++i], 'i'));
    else throw new Error(`Unknown or incomplete argument: ${args[i]}`);
  }
  root = await realpath(root);
  const git = (...argv) => execFileSync('git', argv, { cwd: root, maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }).toString('utf8');
  if (path.resolve(git('rev-parse', '--show-toplevel').trim()) !== root) throw new Error('The candidate must be an independent Git root');
  const rules = [
    ['personal-home', /(?:\/Users\/|\/home\/)[\w.-]+\//],
    ['private-ip', /\b(?:10\.(?:\d{1,3}\.){2}\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/],
    ['private-key', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
    ['access-token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|sk-[A-Za-z0-9_-]{32,})\b/],
    ...extra.map((pattern, index) => [`private-pattern-${index + 1}`, pattern]),
  ];
  const allowed = name => /^(?:src\/.*\.ts|tests\/.*\.(?:ts|json)|scripts\/.*\.mjs|examples\/.*\.(?:md|puml|mmd|json)|docs\/.*\.md|resources\/(?:licenses\/.*\.txt|plantuml-(?:license|notice)\.txt|plantuml-native\.sha256)|\.github\/workflows\/.*\.ya?ml|(?:README|LICENSE|THIRD_PARTY_NOTICES|CHANGELOG)(?:\.md)?|(?:package(?:-lock)?|manifest|versions|tsconfig)\.json|styles\.css|\.gitignore)$/.test(name);
  const findings = [];
  const inspect = (label, bytes) => {
    if (bytes.includes(0)) { findings.push({ file: label, rule: 'unexpected-binary' }); return; }
    const text = bytes.toString('utf8');
    for (const [rule, pattern] of rules) if (pattern.test(text)) findings.push({ file: label, rule });
    for (const match of text.matchAll(/"resolved"\s*:\s*"([^"]+)"/g)) {
      let publicRegistry = false;
      try {
        const url = new URL(match[1]);
        publicRegistry = url.protocol === 'https:' && url.hostname === 'registry.npmjs.org' && !url.port && !url.username && !url.password;
      } catch { /* A package reference must be an explicit public registry URL. */ }
      if (!publicRegistry) { findings.push({ file: label, rule: 'non-public-package-registry' }); break; }
    }
  };
  const files = git('ls-files', '-z').split('\0').filter(Boolean);
  if (!files.length) throw new Error('No tracked release candidate files were found');
  for (const name of files) {
    if (!allowed(name)) findings.push({ file: name, rule: 'path-not-allowed' });
    const file = path.join(root, name), info = await lstat(file);
    if (!info.isFile() || info.size > 5 * 1024 * 1024) { findings.push({ file: name, rule: 'unexpected-file-size-or-type' }); continue; }
    inspect(name, await readFile(file));
  }
  const manifest = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
  const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  const versions = JSON.parse(await readFile(path.join(root, 'versions.json'), 'utf8'));
  if (manifest.version !== pkg.version || manifest.minAppVersion !== versions[manifest.version] || manifest.id !== 'diagram-ink' || manifest.isDesktopOnly !== true) findings.push({ file: 'manifest.json', rule: 'version-or-identity' });
  const objects = git('rev-list', '--objects', '--all').trim().split('\n').filter(Boolean);
  let blobs = 0;
  for (const entry of objects) {
    const sha = entry.split(' ')[0];
    const type = git('cat-file', '-t', sha).trim();
    if (!['blob', 'commit', 'tag'].includes(type)) continue;
    const size = Number(git('cat-file', '-s', sha));
    if (size > 5 * 1024 * 1024) { findings.push({ object: sha, rule: 'unexpected-history-blob-size' }); continue; }
    const bytes = execFileSync('git', ['cat-file', type, sha], { cwd: root, maxBuffer: 6 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
    inspect(`git:${sha}`, bytes); blobs++;
  }
  console.log(JSON.stringify({ files: files.length, historyBlobs: blobs, findings }, null, 2));
  if (findings.length) process.exitCode = 1;
} catch (error) { console.error(`Release check failed: ${error instanceof SyntaxError ? 'Invalid JSON or regular expression' : error.message}`); process.exitCode = 1; }
