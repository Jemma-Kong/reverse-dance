// Synthetic pose streams, not a measure of dancer recognition accuracy.
import assert from 'node:assert/strict';
import { BodyController, describe } from '../motion.mjs';
import { Orchestra, instruments } from '../audio.mjs';

function pose(kind, time, {sign=1, aspect=16/9, scale=.22, yaw=0, knees=true, duration=1120}={}) {
  const u = (time-260)/duration;
  const bump = (center,width=.16) => Math.exp(-(((u-center)/width)**2));
  const points = Array.from({length:33},()=>({visibility:0,x:0,y:0}));
  let face=0, shoulder=0, pelvis=0, neck=0, lean=0, lift=0, hipLift=0, translation=0, vertical=0;
  if (['front','reverse','headOnly','noHip','together','back','gap','hidden','handOff'].includes(kind)) {
    const first = kind==='reverse' ? .76 : .22;
    const last = kind==='reverse' ? .22 : .76;
    const polarity = kind==='back' ? -1 : 1;
    face=.205*bump(first)*polarity;
    shoulder=kind==='headOnly' ? 0 : .205*bump(.48)*polarity;
    pelvis=['headOnly','noHip'].includes(kind) ? 0 : .19*bump(last)*polarity;
    if (kind==='together') face=shoulder=pelvis=.23*bump(.4);
  }
  if (['side','tilt','shrug','hipFinish'].includes(kind)) {
    neck=kind==='shrug' ? 0 : .21*bump(.23);
    lean=kind==='shrug' ? 0 : kind==='hipFinish' ? .034*bump(.35) : .22*bump(.38,.26);
    lift=kind==='tilt' ? 0 : .15*bump(.56) - .055*bump(.25);
    hipLift=kind==='hipFinish' ? .14*bump(.8) : 0;
  }
  if (kind==='step') translation=.43*bump(.39);
  if (kind==='squat') vertical=.28*bump(.43);
  const c=Math.cos(yaw),s=Math.sin(yaw);
  const put=(i,x,y,z=0) => {
    const noise=.004*Math.sin(i*2.69+time*.037);
    points[i]={
      x:.5 + (x*c+z*s+translation+noise)*scale/aspect,
      y:.35 + (y+vertical+noise)*scale,
      // As in the detector, the midpoint of the hips has zero depth.
      z:(x*s-(z-pelvis)*c+noise)*scale/aspect,
      visibility:1,
    };
  };
  put(0,-sign*(lean+neck),-.43+(kind==='nod' ? .17*bump(.23) : 0),face+.25);
  for (const [i,k] of [1,-1].entries()) {
    put(11+i,k*.34-sign*lean,sign*k*lift/2,shoulder);
    put(23+i,k*.22,1+sign*k*hipLift/2,pelvis);
    if (knees) put(25+i,k*.18,1.73);
    if (kind==='handOff') put(15+i,k*.46,.82);
  }
  if (kind==='hidden' && u>.36 && u<.6) points[23].visibility=0;
  return describe(points,aspect);
}

function stream(kind,options={}) {
  const body = new BodyController(pose(kind,0,options));
  const actions=[],events=[],hints=[];
  const {step=40, enabled, drummer=false, duration=1120} = options;
  for (let t=0;t<duration+1240;t+=step) {
    if (kind==='gap' && t>duration*.32+260 && t<duration*.32+700) continue;
    const r=body.update(pose(kind,t,options),t,drummer,enabled);
    if (r.trajectory) actions.push({...r.trajectory,t});
    events.push(...r.events);
    if (r.waveHint) hints.push(r.waveHint);
  }
  return {actions,events,hints};
}
const labels=r=>r.actions.map(a=>[a.variant,a.direction]);
let positives=0,negatives=0;
for (const step of [33,50,80,100,125]) {
  for (const duration of [900,1400]) {
    const cfg={step,duration};
    for (const yaw of [-.52,0,.52]) {
      const f=stream('front',{...cfg,yaw,aspect:yaw===0?16/9:.75,scale:yaw===0?.18:.24});
      assert.deepEqual(labels(f),[['front',1]],JSON.stringify({cfg,yaw,f}));
      assert(f.actions[0].t<duration+500 && f.actions[0].part==='core');
      assert.deepEqual(f.events,[]);
      assert(f.hints.some(x=>x.includes('胸')) && f.hints.some(x=>x.includes('胯')));
      positives++;
    }
    for (const sign of [-1,1]) {
      for (const kind of ['side','hipFinish']) {
        const s=stream(kind,{...cfg,sign});
        assert.deepEqual(labels(s),[['side',sign]],JSON.stringify({cfg,sign,kind,s}));
        assert.deepEqual(s.events,[]);
        positives++;
      }
    }
    for (const kind of ['still','reverse','back','headOnly','noHip','together','tilt','shrug',
                         'step','squat','nod','hidden','gap']) {
      assert.deepEqual(labels(stream(kind,cfg)),[],JSON.stringify({cfg,kind}));
      negatives++;
    }
  }
}
assert.deepEqual(labels(stream('front',{knees:false})),[['front',1]]);
assert.deepEqual(labels(stream('noHip',{knees:false})),[]);
assert.deepEqual(labels(stream('handOff',{drummer:true})),[['front',1]]);
assert.deepEqual(labels(stream('front',{enabled:{arm:false}})),[['front',1]]);
for(const kind of ['front','side']) assert.deepEqual(labels(stream(kind,{enabled:{core:false}})),[]);
assert.deepEqual(stream('squat').events.map(e=>e.part),['core']);
assert.deepEqual(stream('nod').events.map(e=>e.part),['head']);

// A completed wave must not move the baseline to the hip or shoulder peak.
for (const kind of ['front','side']) {
  for (const period of [1060,1300,1600,2000]) {
    const cfg={duration:Math.min(period-220,1300)};
    const body = new BodyController(pose(kind,0,cfg));
    const hits=[];
    for(let t=0;t<period*5;t+=40) {
      const r=body.update(pose(kind,t%period,cfg),t);
      if (r.trajectory) hits.push([Math.floor(t/period),r.trajectory.variant]);
    }
    assert.deepEqual(hits,[0,1,2,3,4].map(i=>[i,kind]));
  }
}

// Concurrent dancers may complete different waves on the same frame.
const dancers=['front','side','side'].map((kind,i)=>({kind,sign:i===2?-1:1,
  body:new BodyController(pose(kind,0)), hits:[]}));
for (let t=0;t<2000;t+=40) {
  for (const {kind,sign,body,hits} of dancers) {
    const action=body.update(pose(kind,t,{sign}),t).trajectory;
    if (action) hits.push([action.variant,action.direction]);
  }
}
assert.deepEqual(dancers.map(d=>d.hits),[[['front',1]],[['side',1]],[['side',-1]]]);

// Exercise the real-time camera path. No note may precede the motion driving it.
function perform(kind,variant,options={}) {
  const sound=new Orchestra(), notes=[], phases=[], times=[], runs=new Set();
  sound.context={currentTime:0,state:'running'};
  sound.note=(id,k,pitch,gain,pan,sustained,delay,articulation)=>{
    assert.equal(k,kind);
    assert.equal(articulation,'wave');
    const voice={id,kind:k,pitch,pan,started:sound.context.currentTime+delay,
      gain:{gain:{cancelScheduledValues(){},setTargetAtTime(){}}},
      source:{stop(t){this.end=t;}}};
    sound.voices.add(voice);
    notes.push(voice);
    return voice;
  };
  const body=new BodyController(pose(variant,0,options));
  for (let t=0;t<6000;t+=options.step??40) {
    const now=sound.context.currentTime=t/1000;
    const {pauseAt=Infinity,pause=0,freezeAt=Infinity}=options;
    const position=t<=pauseAt ? t : Math.max(pauseAt,t-pause);
    let input=pose(variant,Math.min(position,freezeAt),options);
    if (options.dropout && t===800) {
      input.points[options.dropout].visibility=0;
      input=describe(input.points,input.aspect);
    }
    if (options.lift || options.amplitude) {
      const base=pose(variant,0,options);
      for (const [i,p] of input.points.entries()) {
        p.y-=(options.lift??0)*Math.min(1,t/300);
        p.z=base.points[i].z+(p.z-base.points[i].z)*(options.amplitude??1);
      }
      input=describe(input.points,input.aspect);
    }
    const {waveMotion:frame,trajectory}=body.update(input,t,kind==='kit');
    sound.followRoll(0,kind,frame,.1);
    if (!frame) continue;
    if (frame.phase!==phases.at(-1)) {
      phases.push(frame.phase);
      times.push(t);
    }
    const run=sound.waves.get(0);
    runs.add(run);
    assert.equal(!!trajectory,frame.phase===3);
    assert.equal(run.phase,frame.phase);
    assert.equal(run.live,true);
    assert(run.notes.every(n=>n.at<=now && n.phase<=frame.phase));
    if (frame.phase===3) assert.equal(run.notes.at(-1).at,now);
    if (frame.phase===1) assert.equal(run.notes[0].at,times[0]/1000);
  }
  if (phases.at(-1)!==3) assert.equal(sound.waves.size,0);
  for (const v of notes) assert(v.source.end<6);
  const heard=notes.filter(v=>v.source.end>v.started);
  assert(heard.every((v,i)=>!i || v.started-heard[i-1].started>.072));
  return {phases,times,runs:runs.size,heard};
}
for (const kind of Object.keys(instruments)) {
  for (const [variant,sign] of [['front',1],['side',-1],['side',1]]) {
    const results=[900,1500].map(duration=>perform(kind,variant,{duration,sign}));
    for (const {phases,runs,heard} of results) {
      assert.deepEqual(phases,[1,2,3]);
      assert.equal(runs,1);
      assert(heard.length>=4);
      assert.equal(heard.at(-1).pan,.1);
      if (variant==='side') assert(heard.some(v=>(v.pan-.1)*sign>0));
      if (kind==='piano') {
        assert(heard.length>=6);
        assert.equal(heard.at(-1).pitch,60);
        assert(heard.some(n=>n.pitch>=65));
      }
    }
    const [fast,slow]=results.map(r=>r.times.map(t=>t-r.times[0]));
    assert(slow[1]>fast[1] && slow[2]>fast[2]);
  }
}
for (const step of [33,50,80,100,125]) {
  const p=perform('piano','front',{step});
  assert.deepEqual(p.phases,[1,2,3]);
  assert(p.heard.length>=5);
  assert.equal(p.heard.at(-1).started*1000,p.times.at(-1));
}
for (const variant of ['front','side']) {
  const fast=perform('piano',variant,{duration:820});
  const slow=perform('piano',variant,{duration:3500});
  assert.deepEqual(slow.phases,[1,2,3]);
  const span=r=>r.heard.at(-1).started-r.heard[0].started;
  assert(span(slow)>span(fast)*2);
  assert(slow.heard.length>fast.heard.length);
}
const regular=perform('piano','front',{duration:1450});
for (const pause of [640,1200]) {
  const pauseAt=960;
  const held=perform('piano','front',{duration:1450,pauseAt,pause});
  assert.deepEqual(held.phases,[1,2,3]);
  assert.equal(held.runs,1);
  assert(!held.heard.some(n=>n.started*1000>pauseAt && n.started*1000<=pauseAt+pause));
  assert(Math.abs(held.times[2]-regular.times[2]-pause)<=40);
  assert.deepEqual(held.times.slice(0,2),regular.times.slice(0,2));
}
// Compare against the actual hip crest, independently of the phase labels.
// Interleave display frames with repeated depth readings at 6–25 Hz.
for (const duration of [820,1450,2200,3500]) {
  for (const cadence of [40,80,120,160]) {
    const body=new BodyController(pose('front',0,{duration}));
    let frame, observedAt;
    const finishes=[];
    for (let t=0;t<duration+950;t+=40) {
      if (t%cadence===0) {
        observedAt=t;
        frame=pose('front',t,{duration});
      }
      const {trajectory}=body.update(frame,t,false,{},observedAt);
      if (trajectory) finishes.push(t);
    }
    assert.equal(finishes.length,1);
    const crest=260+.76*duration;
    assert(Math.abs(finishes[0]-crest)<=Math.max(90,1.4*cadence));
  }
}
for (const kind of ['headOnly','noHip','hidden']) {
  const r=perform('piano',kind);
  assert.equal(r.runs,1);
  assert.deepEqual(r.phases,kind==='noHip' ? [1,2] : [1]);
  if (kind!=='noHip') assert(r.heard.every(n=>n.pitch<=64));
}
for (const kind of ['front','side']) {
  const r=perform('piano',kind,{freezeAt:520});
  assert.equal(r.runs,1);
  assert.deepEqual(r.phases,[1]);
  assert(r.heard.length<=4);
}
for (const kind of ['back','reverse','nod','still']) assert.equal(perform('harp',kind).heard.length,0);
for (const dropout of [0,23,25]) {
  const r=perform('piano','front',{dropout});
  assert.deepEqual(r.phases,[1,2,3]);
  assert.equal(r.runs,1);
}
const play=options=>perform('piano','front',options).heard;
const spread=voices=>Math.max(...voices.map(v=>v.pitch))-Math.min(...voices.map(v=>v.pitch));
const interval=voices=>(voices.at(-1).started-voices[0].started)/(voices.length-1);
assert(play({lift:.06})[0].pitch>play({lift:-.06})[0].pitch);
assert(spread(play({amplitude:1.4}))>spread(play({amplitude:.77})));
assert(interval(play({duration:850}))<interval(play({duration:1800})));
// Hold the top of a high roll for several seconds, then come back to rest.
const standing=new BodyController(pose('front',0));
for (let t=0;t<4800;t+=40) {
  const p=pose('front',t);
  const lift=.075*Math.max(0,Math.min(1,t/300,(3500-t)/380));
  for(const pt of p.points) pt.y-=lift;
  const result=standing.update(describe(p.points,p.aspect),t);
  assert(!result.events.some(e=>e.part==='core'));
}
console.log('Body waves:',positives,'positive and',negatives,'negative synthetic streams, 3 dancers, 6 instruments, timed runs and interruptions passed.');
