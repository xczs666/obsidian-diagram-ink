#!/usr/bin/env node

import { readFile, writeFile, mkdir, copyFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log(`Build Diagram Ink without a native renderer or system archive tool.
Usage: node scripts/build.mjs [--package] [--sourcemap]

--package    Replace dist/community/ and dist/obsidian-diagram-ink-VERSION.zip.
             Both contain only main.js, manifest.json and styles.css.
--sourcemap  Write main.js.map for local debugging; never include it in a package.
Default      Build main.js only. Requires npm ci (Node 22+); no tool downloads.
Paths        All outputs are relative to this checkout; no environment overrides.
Example: npm run package
Native PlantUML, Graphviz and a PDF browser are installed separately by the user.`);
  process.exit(0);
}
try {
  for (const arg of args) if (!['--package', '--sourcemap'].includes(arg)) throw new Error(`Unknown or incomplete argument: ${arg}`);
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const manifest = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
  const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  const versions = JSON.parse(await readFile(path.join(root, 'versions.json'), 'utf8'));
  if (manifest.version !== pkg.version || versions[manifest.version] !== manifest.minAppVersion || manifest.id !== 'diagram-ink' || manifest.isDesktopOnly !== true) throw new Error('Package, manifest and versions.json must agree and preserve the desktop plugin identity');
  const licenses = await Promise.all(['ws', 'lezer-common', 'lezer-highlight', 'lezer-markdown'].map(async name => `${name}\n${await readFile(path.join(root, 'resources/licenses', `${name}.txt`), 'utf8')}`));
  const { build } = await import('esbuild');
  await build({ entryPoints: [path.join(root, 'src/main.ts')], outfile: path.join(root, 'main.js'), bundle: true, platform: 'node', format: 'cjs', target: 'es2022', external: ['obsidian', 'electron', '@codemirror/state', '@codemirror/view', '@codemirror/language', '@codemirror/commands'], sourcemap: args.includes('--sourcemap'), logLevel: 'warning', banner: { js: `/*! Diagram Ink | MIT\nThird-party license texts for bundled JavaScript:\n${licenses.join('\n\n').replace(/\*\//g, '* /')}\n*/` } });
  if (!args.includes('--sourcemap')) await rm(path.join(root, 'main.js.map'), { force: true });
  if (args.includes('--package')) {
    const { zipSync } = await import('fflate');
    const staging = path.join(root, 'dist/community');
    await rm(staging, { recursive: true, force: true });
    await mkdir(staging, { recursive: true });
    const entries = {};
    for (const file of ['main.js', 'manifest.json', 'styles.css']) {
      await copyFile(path.join(root, file), path.join(staging, file));
      entries[`diagram-ink/${file}`] = [new Uint8Array(await readFile(path.join(staging, file))), { mtime: new Date(1980, 0, 1) }];
    }
    const archive = path.join(root, 'dist', `${pkg.name}-${manifest.version}.zip`);
    await writeFile(archive, zipSync(entries, { level: 6 }));
    console.log(archive);
  } else console.log('Built main.js; native tools are independent of the plugin build');
} catch (error) { console.error(`Build failed: ${error.message}`); process.exitCode = 1; }
