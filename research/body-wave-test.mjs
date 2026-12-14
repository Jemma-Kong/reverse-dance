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

// One voice per wave, no automatic backing notes. Test both stereo directions
// and the changing filter for devices with only one audio channel.
for (const kind of Object.keys(instruments)) {
  for (const [variant,direction] of [['front',1],['side',-1],['side',1]]) {
    const sound=new Orchestra();
    let count=0;
    const param=()=>({values:[],cancelScheduledValues(){},setValueAtTime(v){this.values.push(v);},
      exponentialRampToValueAtTime(v){this.values.push(v);},
      linearRampToValueAtTime(v){this.values.push(v);}});
    const pan=param(),frequency=param(),rate=param(),gain=param();
    sound.note=(id,k,pitch)=>{
      count++;
      return {started:0,kind:k,pitch,level:1,root:pitch,gain:{gain},position:{pan},filter:{frequency},source:{playbackRate:rate}};
    };
    sound.release=()=>{};
    sound.trajectory(0,kind,{type:'wave',variant,degree:2,direction,power:.7,duration:650},.3);
    assert.equal(count,1);
    assert.equal(frequency.values.length,7);
    for (let i=1;i<=5;i+=2) {
      assert(frequency.values[i]>frequency.values[i-1] && frequency.values[i]>frequency.values[i+1]);
      assert(gain.values[i+1]>gain.values[i] && gain.values[i+1]>gain.values[i+2]);
    }
    if (variant==='front') {
      assert(rate.values[1]>rate.values[0] && frequency.values[1]>frequency.values[0]);
    } else {
      assert((pan.values[1]-pan.values[0])*direction>0);
      assert(frequency.values[1]>frequency.values[0] && frequency.values[2]<frequency.values[1]);
    }
  }
}
console.log('Body waves:',positives,'positive and',negatives,'negative synthetic streams, 3 dancers and 6 instruments passed.');
