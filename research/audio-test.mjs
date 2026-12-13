// Run with Node 22+ after python build.py. No sound hardware or network needed.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Orchestra, instruments} from '../audio.mjs';

const html = await readFile(new URL('../index.html',import.meta.url),'utf8');
const bank = JSON.parse(html.match(/<script id="soundBank" type="application\/json">([^<]+)<\/script>/)[1]);
const keys = Object.keys(bank.samples);
assert.equal(keys.length,20);
const sound = new Orchestra(bank);
let resumed = 0;
sound.context = {
  state:'interrupted',
  resume() {
    resumed++;
    this.state = 'running';
    return Promise.resolve();
  },
  createBuffer(channels,length,sampleRate) {
    assert.equal(channels,1);
    const samples = new Float32Array(length);
    return {sampleRate, length, getChannelData:() => samples};
  },
  decodeAudioData() { throw new Error('Native decoding not available'); },
};
let requests = 0;
globalThis.fetch = async () => { requests++; throw new Error('Offline'); };
const startup = sound.start(Object.keys(instruments));
assert.equal(resumed,1,'must resume during the tap');
await startup;
assert.equal(requests,0);
assert.equal(sound.buffers.size,keys.length);
const embedded = new Map(sound.buffers);
await Promise.all(keys.map(async key => {
  await assert.rejects(sound.loadSample(key));
  assert.equal(sound.buffers.get(key),embedded.get(key));
}));
assert.equal(sound.loading.size,0);
globalThis.fetch = async url => new Response(await readFile(new URL('../'+url,import.meta.url)));
await Promise.all(keys.map(key => sound.loadSample(key)));

for (const key of keys) {
  const light = embedded.get(key), original = sound.buffers.get(key);
  assert.notEqual(light,original);
  assert.equal(original.sampleRate,32000);
  const ratio = original.sampleRate/light.sampleRate;
  assert.equal(light.length,Math.ceil(original.length/ratio));
  const a = light.getChannelData(0), b = original.getChannelData(0);
  let dot=0, aa=0, bb=0;
  for (let i=0; i<a.length; i++) {
    const x = a[i], y = b[i*ratio];
    dot += x*y;
    aa += x*x;
    bb += y*y;
  }
  assert(dot/Math.sqrt(aa*bb) > .97, key+' must match its recording');
}
sound.context.state = 'interrupted';
sound.context.resume = () => Promise.reject(new Error('Blocked'));
await assert.rejects(sound.start(['harp']),/播放/);
sound.context.resume = () => new Promise(()=>{});
await assert.rejects(sound.start(['harp']),/音频已暂停/);
console.log('All 20 compact samples, original PCM upgrades, offline startup and interruption checks passed.');
