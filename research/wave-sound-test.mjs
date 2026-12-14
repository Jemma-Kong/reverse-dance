// Exercise the real recordings and per-note lifetimes without audio hardware.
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
        const voices=[...sound.voices];
        assert(voices.length>=5);
        assert(duration>1.8 && duration<6);
        assert.equal(voices[0].started,0);
        assert.equal(voices.at(-1).stopAt,duration);
        assert.equal(sound.waves.get(1).notes.length,voices.length);
        for (const [i,v] of voices.entries()) {
          assert.equal(v.kind,kind);
          assert.equal(v.id,1);
          assert(!v.source.loop);
          assert.equal(v.source.playbackRate.events.length,0);
          assert(Math.abs(12*Math.log2(v.source.playbackRate.value)-(v.pitch-v.root))<1e-8);
          assert([...sound.buffers].some(([k,b])=>k.startsWith(kind) && b===v.source.buffer));
          assert(v.source.end>v.started);
          assert(!i || v.started>voices[i-1].started+.09);
          const env=v.gain.gain.events;
          assert(env[0][1]>0 && env.at(-1)[1]===0);
          assert(env.every(([t,value],i)=>Number.isFinite(t+value) && (!i || env[i-1][0]<=t)));
        }
        if (kind==='piano' && variant && degree===2) {
          const notes=voices.map(v=>v.pitch);
          const byPhase=n=>sound.waves.get(1).notes.filter(x=>x.phase===n).map(x=>x.pitch);
          assert(Math.max(...byPhase(2))>Math.max(...byPhase(1)));
          assert.equal(notes.at(-1),notes[0]);
          assert(notes.length>=14);
        }
        if (kind==='kit') assert(voices.every(v=>v.pitch===2 && v.source.playbackRate.value===1));
        ctx.currentTime=.1;
        if (!variant) {
          sound.trajectory(1,kind,action);
          assert.equal(sound.voices.size,voices.length);
        }
        ctx.currentTime=1;
        sound.silence(1);
        assert(!sound.waves.has(1));
        for (const v of voices) {
          assert(v.source.end<=1.1);
          if (v.started>1) assert(v.source.end<=1);
          v.source.onended();
        }
        assert.equal(sound.voices.size,0);
      }
    }
  }
  ctx.currentTime=0;
  sound.trajectory(0,'harp',wave);
  sound.trajectory(1,'harp',wave);
  const first=sound.waves.get(0),second=sound.waves.get(1);
  ctx.currentTime=1.1;
  sound.trajectory(0,'piano',{...wave,degree:3});
  assert(first.lastVoice.source.end<=1.1);
  first.lastVoice.source.onended();
  assert.equal(sound.waves.get(0).kind,'piano');
  sound.trajectory(0,'piano',{...wave,type:'flick'});
  assert(!sound.waves.has(0));
  assert.equal(sound.waves.get(1),second);
  sound.setBar(1);
  assert.equal(sound.waves.size,0);
  assert(second.lastVoice.source.end<1.2);
  ctx.currentTime=2;
  sound.startBed();
  const sustained=[...sound.bed];
  assert.equal(sustained.length,2);
  assert(sustained.every(v=>v.source.loop && v.kind==='cello'));
  sound.startBed();
  assert.equal(sustained[0],sound.bed[0]);
  ctx.currentTime=2.4;
  sound.shapeBed({height:.84,extent:.72,speed:.44});
  assert(sustained[1].filter.frequency.events.some(([,f])=>f>920));
  sound.silence(0);
  assert(sustained.every(v=>v.source.end===undefined));
  sound.setBar(2);
  assert(sustained.every(v=>v.source.end<2.6));
  assert.deepEqual(sound.bed.map(v=>v.pitch),[47,62]);
  const current=sound.bed;
  sound.stopBed();
  assert(current.every(v=>v.source.end<3.1));
  assert.equal(sound.bed.length,0);
}
console.log('Discrete attacks, piano contours, recorded instrument identity, cancellation and switching passed on both banks.');
