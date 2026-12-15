// Synthetic wrist streams exercise the production detector, body and audio paths.
// Run with node research/trajectory-test.mjs. These are not human accuracy scores.
import assert from 'node:assert/strict';
import { HandPath } from '../trajectory.mjs';
import { describe, BodyController } from '../motion.mjs';
import { Orchestra, instruments, harmony } from '../audio.mjs';
import { PitchGate } from '../phrasing.mjs';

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
const low=stream('wave',960,40,1,-.22)[0], high=stream('wave',960,40,1,.4)[0];
assert(high.height-low.height>.35);
assert(stream('wave',700,40)[0].speed>stream('wave',1250,40)[0].speed);
assert(low.extent>0 && low.extent<=1);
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

// A hand wave should stop at the hand, even with the torso part off.
// Each live key must be played at the current observation, never in advance.
function armWave(duration) {
  const input=t=>skeleton(shape('wave',(t-250)/duration),0,.24,1,t);
  const controller=new BodyController(input(0)), audio=new Orchestra(), notes=[];
  audio.context={currentTime:0};
  audio.note=(id,kind,pitch,gain,pan,sustain,delay)=>{
    assert.equal(delay,0);
    notes.push({time:audio.context.currentTime*1000,pitch});
    return {id,pitch};
  };
  audio.release=()=>{};
  const phases=[];
  for (let t=0;t<=duration+900;t+=40) {
    audio.context.currentTime=t/1000;
    const {waveMotion:frame}=controller.update(input(t),t,false,{core:false});
    if (!frame) continue;
    assert.equal(frame.variant,'arm');
    if (frame.phase!==phases.at(-1)) phases.push(frame.phase);
    audio.followRoll(0,'piano',frame);
  }
  assert.deepEqual(phases,[2,3]);
  assert(notes.length>=4);
  assert(notes.at(-1).time<=duration+290);
  assert(new Set(notes.map(n=>n.pitch)).size>=3);
  return notes.at(-1).time-notes[0].time;
}
assert(armWave(2200)>2*armWave(650));
for (const step of [33,40,50,80,100]) {
  const path=new HandPath(), events=[];
  for(let t=0;t<1500;t+=step) {
    const u=clamp(Math.min((t-250)/160,1-(t-410)/205));
    const e=path.update({x:.12+.74*u,y:.25},t);
    if(e) events.push([e.type,e.direction]);
  }
  assert.deepEqual(events,[['flick',1]]);
}

// Gesture recognition stays live while intermediate height bands are skipped.
// The same wrist trace is used for the offline Web Audio listening comparison.
function dance(t) {
  const point = t<1600 ? shape('wave',(t-200)/1050) :
    t<3250 ? shape('circle',(t-1870)/1100) : shape('flick',(t-3500)/155);
  if (t<120 || (t>=1470 && t<1730) || (t>=3060 && t<3360) || t>=4080) point.y=-.86;
  return skeleton(point,0,.24,1,0);
}
const body = new BodyController(dance(0)), gate = new PitchGate();
const onsets = [], actions = [];
for (let t=0;t<4800;t+=40) {
  const {arm,trajectory} = body.update(dance(t),t);
  if (trajectory) {
    actions.push([t,trajectory.type]);
    gate.articulate(trajectory,t);
  } else if (arm) {
    const degree = gate.update(arm,t);
    if (degree !== null && gate.lastAttack === t) onsets.push(t);
  } else gate.reset();
}
assert.deepEqual(actions,[[880,'wave'],[2800,'circle'],[3760,'flick']]);
assert.deepEqual(onsets,[120,1760,3360]);

for (const step of [33,50,80,100,125]) {
  const pitch = new PitchGate();
  const hand = degree => ({x:.2, y:degree*.32-.32, degree});
  assert.equal(pitch.update(hand(0),0),0);
  for (let i=1;i<=4;i++) assert.equal(pitch.update(hand(i),i*step),0);
  const landed = 4*step+Math.ceil(Math.max(130,290-4*step)/step)*step;
  assert.equal(pitch.update(hand(4),landed),4);
  pitch.articulate({type:'wave',degree:3},1100);
  for (let t=1100+step;t<2000;t+=step) assert.equal(pitch.update(hand(2),t),null);
  assert.equal(pitch.update(hand(3),2050),null);
  assert.equal(pitch.update(hand(3),2220),3);
  pitch.reset();
  assert.equal(pitch.update(hand(3),2230),3);
}

const shown = dance(3360), hidden = dance(3360);
hidden.points[15].visibility=0;
const tracked = new BodyController(shown);
assert(tracked.update(shown,0).arm);
assert.equal(tracked.update(hidden,90).arm.occluded,true);
assert.equal(tracked.update(hidden,160).arm,null);
const pending = new PitchGate();
pending.update({x:0,y:0,degree:0},0);
pending.update({x:0,y:.3,degree:1},200);
assert.equal(pending.update({occluded:true},350),null);
assert.equal(pending.update({x:0,y:.3,degree:1},390),0);

const drum = new Orchestra();
drum.context = {currentTime:1};
drum.note = (id,kind,pitch) => drum.voices.add({id,kind,pitch,started:drum.context.currentTime});
drum.accent(0,'kit','foot',.8);
drum.context.currentTime=1.045;
drum.accent(0,'kit','core',.8);
assert.equal(drum.voices.size,1);
drum.accent(0,'kit','arm',.8,0,1);
drum.accent(1,'kit','arm',.8);
drum.context.currentTime=1.09;
drum.accent(0,'kit','arm',.8);
assert.equal(drum.voices.size,4);

// Check the Web Audio automation, including both stereo directions on the same pitch.
for(const kind of Object.keys(instruments)){
  const audio=new Orchestra(), calls=[];
  audio.context={currentTime:0,state:'running'};
  audio.note=(id,k,pitch,gain,pan,sustain,delay)=>{
    const record={id,k,pitch,gain,pan,delay};
    calls.push(record);
    const control={setValueAtTime(){},cancelScheduledValues(){},
      linearRampToValueAtTime(){},exponentialRampToValueAtTime(){}};
    return {kind:k,pitch,level:1,root:pitch,started:0,gain:{gain:control},position:{},filter:{frequency:control},source:{playbackRate:{
      setValueAtTime(v){record.from=v;},exponentialRampToValueAtTime(v){record.to ??= v;},
    }}};
  };
  audio.release=(voice,tail,hold)=>{if (voice) calls.at(-1).hold=hold;};
  const play=(type,direction=1)=>{
    calls.length=0;
    audio.trajectory(4,kind,{type,direction,power:.7,degree:2},0);
    assert(calls.every(c=>c.id===4 && c.k===kind));
  };
  play('wave');
  assert(calls.length>=5);
  assert.equal(calls[0].delay,0);
  assert(calls.at(-1).delay>1.45);
  assert(calls.every((n,i)=>!i || n.delay>calls[i-1].delay));
  assert(calls.every(c=>c.from===undefined && c.to===undefined));
  if (kind!=='kit') {
    const peak=Math.max(...calls.map(c=>c.pitch));
    assert(peak>calls[0].pitch && peak>calls.at(-1).pitch);
  } else assert(calls.every(c=>c.pitch===2));
  play('circle');
  assert.deepEqual(calls.map(c=>c.delay),[0,.155,.31]);
  assert(calls.every(c=>c.pitch===calls[0].pitch));
  assert(calls[1].pan<0 && calls[2].pan>0 && calls[0].gain>calls[1].gain && calls[1].gain>calls[2].gain);
  assert(calls[1].gain<=calls[0].gain*.35 && calls[2].gain<=calls[0].gain*.16);
  play('circle',-1);
  assert(calls[1].pan>0 && calls[2].pan<0);
  play('flick');
  assert.equal(calls.length,1);
  assert(calls[0].hold<.1 && calls[0].pan>0);
  if (kind==='harp') assert.equal(calls[0].pitch,harmony[0].tones[2]);
  for (const side of [0,1]) {
    const [front,back]=[1,-1].map(direction=>{
      calls.length=0;
      audio.trajectory(4,kind,{type:'flick',axis:'depth',side,direction,power:.7,degree:2});
      assert.equal(calls.length,1);
      return calls[0];
    });
    assert.equal(front.pitch,back.pitch);
    assert.equal(front.pan,back.pan);
    assert(front.hold<back.hold);
  }
}
console.log('Gesture and audio tests passed across 8–30 fps, both directions, 2 dancers and 6 instruments.');
