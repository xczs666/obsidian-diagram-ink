import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, writeFile, rm, access } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { browserExecutable, printPdf } from '../../src/pdf';

const profiles = async () => (await readdir(tmpdir())).filter(name => name.startsWith('crossnote-chrome-'));
async function fixture(ready: boolean, run: (html: string, before: Set<string>) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(path.join(tmpdir(), 'diagram-ink-pdf-test-'));
  const before = new Set(await profiles());
  try {
    const html = path.join(directory, 'snapshot.html');
    await writeFile(html, `<!doctype html><html data-crossnote-snapshot="${ready ? 'ready' : 'pending'}"><meta charset="utf-8"><title>Synthetic PDF</title><p>Example 中文</p></html>`);
    await run(html, before);
  } finally {
    await rm(directory, { recursive: true, force: true });
    assert.deepEqual((await profiles()).filter(name => !before.has(name)), [], 'PDF export must remove its own temporary browser profile');
  }
}
const browser = () => browserExecutable(process.env.DIAGRAM_INK_BROWSER || '');

test('Real local browser produces a PDF and cleans its isolated profile', async () => {
  await fixture(true, async html => {
    const bytes = await printPdf(html, await browser(), 15000);
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
    assert.ok(bytes.length > 1000);
  });
});
test('Cancelling an active PDF browser rejects promptly and cleans its profile', async () => {
  await fixture(false, async (html, before) => {
    const controller = new AbortController();
    const running = printPdf(html, await browser(), 15000, controller.signal);
    const rejected = assert.rejects(running, /cancelled/);
    try {
      const deadline = Date.now() + 10000;
      let active = false;
      while (!active && Date.now() < deadline) {
        for (const name of await profiles()) if (!before.has(name)) {
          try { await access(path.join(tmpdir(), name, 'DevToolsActivePort')); active = true; } catch { /* The owned browser is still starting. */ }
        }
        if (!active) await new Promise(resolve => setTimeout(resolve, 50));
      }
      assert.ok(active, 'The test must cancel an active browser, rather than an unstarted task');
    } finally { controller.abort(); await rejected; }
  });
});
test('PDF timeout rejects an unfinished snapshot and cleans its profile', async () => {
  await fixture(false, async html => {
    await assert.rejects(printPdf(html, await browser(), 2000), /timed out|did not become ready/);
  });
});
test('An executable that is not a browser fails without leaving a profile', async () => {
  await fixture(true, async html => {
    await assert.rejects(printPdf(html, process.execPath, 5000), /exited|timed out|did not become ready/);
  });
});
