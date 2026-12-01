import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, writeFile, copyFile, readFile, cp } from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { noJavaPolicy } from './no-java-policy.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Every session owns its process, profile and vault. It never attaches to the
 * user's Obsidian or copies the user's settings, drafts or notes. */
export async function desktopSession({ appPath = process.env.OBSIDIAN_APP || '/Applications/Obsidian.app/Contents/MacOS/Obsidian', prefix = 'mermaid-', resumeDirectory, communityOnly = false } = {}) {
  await mkdir(path.join(root, '.test-artifacts'), { recursive: true });
  if (resumeDirectory && (path.relative(path.join(root, '.test-artifacts'), path.resolve(resumeDirectory)).startsWith('..') || path.isAbsolute(path.relative(path.join(root, '.test-artifacts'), path.resolve(resumeDirectory))))) throw new Error('Only an owned test directory can be resumed');
  const directory = resumeDirectory ?? await mkdtemp(path.join(root, '.test-artifacts', prefix));
  const vault = path.join(directory, 'vault'), profile = path.join(directory, 'profile');
  const plugin = path.join(vault, '.obsidian/plugins/diagram-ink');
  await mkdir(plugin, { recursive: true }); await mkdir(profile, { recursive: true });
  for (const file of ['main.js', 'manifest.json', 'styles.css']) await copyFile(path.join(root, file), path.join(plugin, file));
  if (!communityOnly) await cp(path.join(root, 'resources'), path.join(plugin, 'resources'), { recursive: true, filter: name => !name.endsWith('.jar') });
  if (!resumeDirectory) {
    await writeFile(path.join(vault, '.obsidian/community-plugins.json'), JSON.stringify(['diagram-ink']));
    await writeFile(path.join(vault, '.obsidian/app.json'), JSON.stringify({ livePreview: true, showLineNumber: true }));
    await writeFile(path.join(profile, 'obsidian.json'), JSON.stringify({ vaults: { 'cccc555566667777': { path: vault, ts: Date.now(), open: true } } }));
  }
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  let log = '', browser;
  const enforceNoJava = process.platform === 'darwin';
  const appProcess = spawn(enforceNoJava ? '/usr/bin/sandbox-exec' : appPath, [...(enforceNoJava ? ['-p', noJavaPolicy, appPath] : []), '--no-sandbox', `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' });
  appProcess.stdout.on('data', d => log += d); appProcess.stderr.on('data', d => log += d);
  appProcess.once('error', error => { log += `Application startup failed: ${error.message}\n`; });
  const killOwned = () => {
    if (!appProcess.pid || appProcess.exitCode !== null) return;
    if (process.platform === 'win32') {
      const killer = spawn(path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(appProcess.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      killer.once('error', () => appProcess.kill('SIGKILL'));
    } else { try { process.kill(-appProcess.pid, 'SIGKILL'); } catch { appProcess.kill('SIGKILL'); } }
  };
  let closed = false;
  const close = async () => {
    if (closed) return; closed = true;
    try {
      await browser?.contexts()[0]?.pages()[0]?.evaluate(async () => { await app.plugins.disablePlugin('diagram-ink'); }).catch(() => {});
      appProcess.kill('SIGTERM');
      await Promise.race([new Promise(resolve => appProcess.once('exit', resolve)), new Promise(resolve => setTimeout(resolve, 2500))]);
      if (appProcess.exitCode === null) killOwned();
    } finally { await browser?.close().catch(() => {}); await writeFile(path.join(directory, 'app.log'), log, { flag: 'a' }); }
  };
  try {
    let ready = false;
    for (let i = 0; i < 150; i++) {
      try { if ((await fetch(`http://127.0.0.1:${port}/json/version`)).ok) { ready = true; break; } } catch {}
      if (appProcess.exitCode !== null) throw new Error(`Isolated Obsidian exited: ${log.slice(-1500)}`);
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (!ready) throw new Error('Isolated Obsidian did not expose a debugging endpoint');
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    const page = browser.contexts()[0].pages()[0];
    page.on('pageerror', error => { log += `\nPage error: ${error.stack}\n`; });
    page.on('console', message => { if (message.type() === 'error') log += `\nConsole error: ${message.text()}\n`; });
    await page.bringToFront();
    await page.waitForFunction(() => typeof app !== 'undefined' && app.workspace, { timeout: 30000 });
    await page.evaluate(() => new Promise(resolve => app.workspace.onLayoutReady(resolve)));
    const trust = page.getByRole('button', { name: /信任仓库作者并启用插件|Trust author and enable plugins/ });
    if (await trust.count()) await trust.click();
    await page.waitForFunction(() => {
      const plugin = app.plugins.plugins['diagram-ink'];
      return !!plugin?.diagrams && !!plugin?.capabilities;
    }, { timeout: 30000 });
    // Trusting a fresh vault can leave Settings in a separate window. Obsidian
    // creates Modals in activeDocument, so return ownership to the tested view.
    await page.evaluate(() => {
      if (activeWindow !== window && /^(?:设置|Settings)\s*[-–]/.test(activeWindow.document.title)) activeWindow.close();
    }).catch(error => { if (!/Resulting promise was garbage collected/.test(error.message)) throw error; });
    await page.waitForTimeout(250);
    await page.bringToFront();
    await page.evaluate(() => { window.dispatchEvent(new Event('focus')); });
    const session = { page, directory, vault, profile, plugin, close, noJavaEnforced: enforceNoJava,
      async restart() {
        await page.evaluate(async () => { for (const leaf of app.workspace.getLeavesOfType('markdown')) await leaf.view.save?.(); });
        await close();
        const next = await desktopSession({ appPath, resumeDirectory: directory, communityOnly });
        Object.assign(session, next); return next.page;
      },
      async report(name, value) { await writeFile(path.join(directory, name), JSON.stringify(value, null, 2) + '\n'); }
    };
    return session;
  } catch (error) { await close(); throw error; }
}
