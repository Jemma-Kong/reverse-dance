// Exercise the real sampler, sample loops and voice lifetime without hardware.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Orchestra,instruments} from '../audio.mjs';

const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
const bank=JSON.parse(html.match(/id="soundBank" type="application\/json">([^<]+)/)[1]);
const param=()=>({
  events:[],setValueAtTime(v,t){this.events.push([t,v]);},
  linearRampToValueAtTime(v,t){this.events.push([t,v]);},
  exponentialRampToValueAtTime(v,t){this.events.push([t,v]);},
  setTargetAtTime(v,t){this.events.push([t,v]);},
  cancelScheduledValues(t){this.events=this.events.filter(([at])=>at<t);},
});
const node={connect(x){return x;},disconnect(){}};
const ctx={
  currentTime:0,state:'running',
  createBuffer(channels,length,sampleRate){
    assert.equal(channels,1);
    const data=new Float32Array(length);
    return {sampleRate,length,getChannelData:()=>data};
  },
  createBufferSource(){return {...node,playbackRate:param(),start(){},stop(t){this.end=t;}};},
  createGain(){return {...node,gain:param()};},
  createStereoPanner(){return {...node,pan:param()};},
  createBiquadFilter(){return {...node,frequency:param(),Q:{}};},
};
globalThis.fetch=async path=>new Response(await readFile(new URL('../'+path,import.meta.url)));
const wave={type:'wave',degree:2,power:.8,direction:1};
for (const data of [bank,null]) {
  const sound=new Orchestra(data);
  sound.context=ctx;
  await sound.load(Object.keys(instruments));
  sound.compact.clear(); // keep the chosen bank throughout this test
  for (const kind of Object.keys(instruments)) {
    for (const degree of [0,1,2,3,4]) {
      for (const variant of ['front','side',undefined]) {
        ctx.currentTime=0;
        const action={...wave,degree,variant};
        const duration=sound.trajectory(1,kind,action);
        const voice=sound.waves.get(1);
        const src=voice.source;
        assert.equal(src.loop,true);
        assert(variant ? duration>2.5 && duration<2.7 : duration>=2.95 && duration<=3.7);
        assert(src.loopStart>0 && src.loopStart<src.loopEnd);
        assert.equal(src.loopEnd,src.buffer.length/src.buffer.sampleRate);
        const samples=src.buffer.getChannelData(0);
        assert(samples.every(Number.isFinite));
        assert(samples.some(x=>Math.abs(x)>.02));
        if (variant) {
          // Button previews demonstrate all three stages without a camera.
          const rates=src.playbackRate.events.map(([,value])=>value);
          assert.equal(rates.length,5);
          assert(rates[0]<rates[1] && rates[1]<rates[2]);
          assert(rates[2]>rates[3] && rates[3]>rates[4]);
          assert.equal(rates[0],rates.at(-1));
          assert.equal(src.end,duration);
        } else {
          assert.equal(voice.wave.valleys.length,3);
          const originalEnd=src.end;
          ctx.currentTime=.46;
          sound.trajectory(1,kind,action);
          assert.equal(sound.waves.get(1),voice);
          assert(src.end>originalEnd);
          const extended=src.end;
          // Ten quick detections must not queue ten extra envelopes.
          for(let i=0;i<10;i++) {
            ctx.currentTime+=.012;
            sound.trajectory(1,kind,action);
            assert.equal(src.end,extended);
          }
        }
        assert.equal(sound.voices.size,1);
        const events=voice.gain.gain.events;
        assert(events.every(([t,v],i)=>Number.isFinite(t+v) && (i===0 || t>=events[i-1][0])));
        ctx.currentTime=1;
        sound.silence(1);
        assert(!sound.waves.has(1));
        assert(src.end<=1.1);
        src.onended();
      }
    }
  }
  ctx.currentTime=0;
  sound.trajectory(0,'harp',wave);
  sound.trajectory(1,'harp',wave);
  const first=sound.waves.get(0),second=sound.waves.get(1);
  ctx.currentTime=1.1;
  sound.trajectory(0,'harp',{...wave,degree:3});
  assert(first.stopAt<1.5);
  first.source.onended();
  assert.notEqual(sound.waves.get(0).pitch,first.pitch);
  sound.trajectory(0,'harp',{...wave,type:'flick'});
  assert(!sound.waves.has(0));
  assert.equal(sound.waves.get(1),second);
  sound.setBar(1);
  assert.equal(sound.waves.size,0);
  assert(second.stopAt<1.2);
}
console.log('Body slides, hand swells, seamless renewal, finite release, switching and per-player cancellation passed on both sample banks.');
