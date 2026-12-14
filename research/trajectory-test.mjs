// Synthetic wrist streams exercise the production detector, body and audio paths.
// Run with node research/trajectory-test.mjs. These are not human accuracy scores.
import assert from 'node:assert/strict';
import { HandPath } from '../trajectory.mjs';
import { describe, BodyController } from '../motion.mjs';
import { Orchestra, instruments, harmony } from '../audio.mjs';

const clamp = x => Math.max(0,Math.min(1,x));
const tau = 2*Math.PI;

function shape(kind,u,sign=1) {
  u=clamp(u);
  if (kind==='wave') return {x:sign*(u-.5),y:.18+.29*Math.sin(1.5*tau*u)};
  if (kind==='circle') return {x:.38*Math.cos(tau*u),y:.21+sign*.32*Math.sin(tau*u)};
  if (kind==='flick') return {x:sign*(.84*u-.42),y:.2};
  if (kind==='ripple') return {x:.4,elbow:-.3+.38*Math.exp(-(((u-.35)*4)**2)),y:-.23+.76*Math.exp(-(((u-.86)*3)**2))};
  if (kind==='lift') return {x:.38,y:1.4*u-.72};
  if (kind==='drift') return {x:1.3*u-.62,y:.2};
  return {x:0,y:.2};
}

function stream(kind, duration, step, sign=1, yOffset=0) {
  const hand=new HandPath(), detected=[];
  for(let t=0;t<duration+700;t+=step){
    const p=shape(kind,(t-250)/duration,sign);
    p.y+=yOffset+.009*Math.sin(t);
    const event=hand.update(p,t);
    if(event) detected.push({...event,t});
  }
  return detected;
}
for (const step of [33,50,80,100,125]) {
  for (const sign of [1,-1]) {
    const round=stream('circle',1100,step,sign);
    assert.deepEqual(round.map(e=>[e.type,e.direction]),[['circle',sign]]);
    assert(round[0].t<1500);
    assert.deepEqual(stream('wave',1050,step,sign).map(e=>e.type),['wave']);
    const snap=stream('flick',155,step,sign);
    assert.deepEqual(snap.map(e=>[e.type,e.direction]),[['flick',sign]]);
    assert(snap[0].t<660);
  }
  for (const kind of ['still','lift','drift']) assert.deepEqual(stream(kind,950,step),[]);
}
assert.deepEqual(stream('ripple',640,40).map(e=>e.type),['wave']);
assert(stream('flick',160,40,1,.45)[0].degree>stream('flick',160,40,1,-.4)[0].degree);
for(const lost of [true,false]){
  const hand=new HandPath();
  for(let t=0;t<940;t+=40){
    const p = t===320 && lost ? null : {x:t<320?-.44:.44,y:.12};
    assert.equal(hand.update(p,t),null);
  }
}

function skeleton(arm,side,scale,aspect,t) {
  const center=.5+.05*Math.sin(t/500);
  const y=.38+.03*Math.sin(t/320);
  const points=Array.from({length:33},()=>({x:center,y,visibility:0}));
  function set(i,x,h){points[i]={x:center-x*scale/aspect,y:y-h*scale,visibility:1};}
  for(let i=0;i<2;i++) {
    set(11+i,i?.34:-.34,0);
    set(23+i,i?.25:-.25,-1);
  }
  set(15+side,arm.x,arm.y);
  return describe(points,aspect);
}
const bodies=[0,1].map(i=>new BodyController(skeleton({x:0,y:0},i,.24,1,0)));
const hits=[[],[]];
for(let t=0;t<1500;t+=40) {
  for(const side of [0,1]) {
    const point=shape(side?'wave':'circle',t/1100,-1);
    const pose=skeleton(point,side,side?.19:.31,side? .75:16/9,t);
    const event=bodies[side].update(pose,t,side===1).trajectory;
    if(event) hits[side].push([event.type,event.side]);
  }
}
assert.deepEqual(hits,[[['circle',0]],[['wave',1]]]);

// Check the Web Audio automation, including both stereo directions on the same pitch.
for(const kind of Object.keys(instruments)){
  const audio=new Orchestra(), calls=[];
  audio.note=(id,k,pitch,gain,pan,sustain,delay)=>{
    const record={id,k,pitch,gain,pan,delay};
    calls.push(record);
    return {root:pitch,started:0,filter:{frequency:{}},source:{playbackRate:{
      setValueAtTime(v){record.from=v;},exponentialRampToValueAtTime(v){record.to=v;},
    }}};
  };
  audio.release=(voice,tail,hold)=>{calls.at(-1).hold=hold;};
  const play=(type,direction=1)=>{
    calls.length=0;
    audio.trajectory(4,kind,{type,direction,power:.7,degree:2},0);
    assert(calls.every(c=>c.id===4 && c.k===kind));
  };
  play('wave');
  assert(calls[0].from<calls[0].to);
  play('circle');
  assert.deepEqual(calls.map(c=>c.delay),[0,.155,.31]);
  assert(calls.every(c=>c.pitch===calls[0].pitch));
  assert(calls[1].pan<0 && calls[2].pan>0 && calls[0].gain>calls[1].gain && calls[1].gain>calls[2].gain);
  play('circle',-1);
  assert(calls[1].pan>0 && calls[2].pan<0);
  play('flick');
  assert.equal(calls.length,1);
  assert(calls[0].hold<.1 && calls[0].pan>0);
  if (kind==='harp') assert.equal(calls[0].pitch,harmony[0].tones[2]);
}
console.log('Gesture and audio tests passed across 8–30 fps, both directions, 2 dancers and 6 instruments.');
