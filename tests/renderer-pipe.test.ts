import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { RendererPipe } from '../src/renderer-pipe';
import { PlantUmlRuntime, NATIVE_NAME } from '../src/runtime';
import { DEFAULTS } from '../src/settings';

test('Pipe frames split UTF-8 responses, rejects overlapping work and releases cancelled or timed-out processes', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'crossnote-pipe-'));
  const pipes: RendererPipe[] = [];
  try {
    const script = path.join(dir, 'renderer.cjs');
    await writeFile(script, `const readline=require('node:readline');
const marker=process.argv[process.argv.indexOf('-pipedelimitor')+1];
readline.createInterface({input:process.stdin}).on('line',line=>{
 if(line==='hang')return;
 const output=Buffer.from('<svg><text>'+line+'</text></svg>'+marker+'\\n');
 for(let i=0;i<output.length;i++)process.stdout.write(output.subarray(i,i+1));
});`);
    const create = () => { const p = new RendererPipe('test', process.execPath, [script], dir, process.env); pipes.push(p); return p; };
    const signal = new AbortController().signal, pipe = create();
    assert.equal(await pipe.render('中文', 2000, signal), '<svg><text>中文</text></svg>');
    assert.equal((await pipe.render('second', 2000, signal)).trim(), '<svg><text>second</text></svg>');
    const abort = new AbortController(), pending = pipe.render('hang', 2000, abort.signal);
    await assert.rejects(pipe.render('overlap', 2000, signal), /busy/);
    abort.abort(); await assert.rejects(pending, /cancelled/); assert.ok(pipe.closed);
    await assert.rejects(pipe.render('late', 2000, signal), /closed/);
    const timed = create(); await assert.rejects(timed.render('hang', 50, signal), /timed out/); assert.ok(timed.closed);
    const unloaded = create(), running = unloaded.render('hang', 2000, signal);
    unloaded.close(); await assert.rejects(running, /cancelled/); assert.ok(unloaded.closed);
  } finally {
    for (const pipe of pipes) pipe.close();
    // Windows taskkill is asynchronous; the owned process may still hold cwd.
    // Retry transient directory locks, but fail if the process never releases it.
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
