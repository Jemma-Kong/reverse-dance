// Run with Node 22+ from a clean checkout. No browser, camera or network required.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import manifest from '../pose-manifest.mjs';
import {loadAssets} from '../pose-assets.mjs';

const root = new URL('../vendor/mediapipe/',import.meta.url);
const calls = new Map();
const stored = new Map();
const model = manifest['pose.task'];
const broken = model.parts.at(-1).hash;
const flaky = model.parts[0].hash;
const urlOf = hash => new URL('parts/'+hash+'.bin',root).href;
const jobs = [];
let offline = true;
const originalFetch = globalThis.fetch;
globalThis.caches = {
  async open() {
    return {
      match: async url => stored.get(url)?.clone(),
      put: async (url, response) => stored.set(url,response),
    };
  },
};
globalThis.fetch = async url => {
  const times = (calls.get(url) || 0) + 1;
  calls.set(url,times);
  if (offline && url === urlOf(broken)) throw new Error('Simulated interruption');
  const bytes = await readFile(new URL(url));
  if (offline && url === urlOf(flaky) && times === 1) bytes[0] ^= 1;
  return new Response(bytes);
};

const signal = new AbortController().signal;
await assert.rejects(loadAssets(AbortSignal.abort()),{name:'AbortError'});
assert.equal(calls.size,0);
await assert.rejects(loadAssets(signal,p => jobs.push(p)),{code:'download'});
assert(jobs.some(p => p.retry === 2));
assert.equal(calls.get(urlOf(broken)),3);
assert.equal(calls.get(urlOf(flaky)),2);
assert(jobs.at(-1).loaded > 0 && jobs.at(-1).loaded < jobs.at(-1).total);

offline = false;
const resumed = [];
const assets = await loadAssets(signal, p => resumed.push(p));
assert.equal(calls.get(urlOf(broken)),4);
assert.equal(calls.get(urlOf(flaky)),2);
assert.equal(resumed.at(-1).loaded,resumed.at(-1).total);
assert(resumed.every((p,i) => !i || p.loaded >= resumed[i-1].loaded));
assert.equal(await loadAssets(signal),assets);
assert.deepEqual(Buffer.from(assets.model),await readFile(new URL('pose.task',root)));
const wasm = await originalFetch(assets.fileset.wasmBinaryPath);
assert.deepEqual(Buffer.from(await wasm.arrayBuffer()),await readFile(new URL('wasm/vision_wasm_internal.wasm',root)));

// Simulate a fresh page, followed by one corrupted entry in persistent storage.
calls.clear();
const fresh = await import('../pose-assets.mjs?fresh');
await fresh.loadAssets(signal);
assert.equal(calls.size,0);
stored.set(urlOf(flaky),new Response('broken'));
const repair = await import('../pose-assets.mjs?repair');
await repair.loadAssets(signal);
assert.deepEqual([...calls.entries()],[[urlOf(flaky),1]]);
console.log('Pose downloads passed cancellation, integrity, retry, resume and cache checks.',resumed.at(-1).total,'bytes');
