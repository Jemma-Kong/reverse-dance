// Run with node research/live-test.mjs, no camera or audio hardware needed.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { describe, createTrack, trackPose, assign, BodyController, OneEuro } from '../motion.mjs';
import { correct, propagate } from '../flow.mjs';
import { makeBand, setInstrument, partsFor } from '../ensemble.mjs';
import { Orchestra } from '../audio.mjs';

function person(x, {arm = 0, body = 0, head = 0, offset = 0, both = false} = {}) {
  const points = Array.from({length:33}, () => ({x,y:.5,visibility:0}));
  const set = (n,dx,y) => {points[n]={x:x+dx,y:y+body,visibility:1};};
  set(0,0,.22+head);
  for (const [side,sign] of [-1,1].entries()) {
    set(11+side,sign*.045,.33);
    set(13+side,sign*.059,.45);
    set(15+side,sign*.067+offset,.57-(both || side===0 ? arm : 0));
    set(23+side,sign*.032,.57);
    set(25+side,sign*.038,.72-body*.7);
    set(27+side,sign*.042,.91-body);
  }
  return describe(points);
}

const tracks = [.2,.5,.8].map(x=>createTrack(person(x),0));
for (let frame=1;frame<=30;frame++) {
  const now=frame*33;
  const poses=[person(.2+frame*.02),person(.5),person(.8-frame*.02)].reverse();
  const matches=assign(tracks,poses,now);
  if (frame===15) assert.deepEqual(matches,[-1,-1,-1]);
  for (const [id,index] of matches.entries()) {
    if (index>=0) trackPose(tracks[id],poses[index],now);
  }
}
assert(tracks[0].center.x>.7 && tracks[2].center.x<.3);
assert.deepEqual(assign(tracks,[person(.8)],3000),[0,-1,-1]);

// A single player may step out, come back on the opposite side, and repeat.
const solo = createTrack(person(.1),0);
for (const [i, gap] of [65,240,1601,5000,30000,60000].entries()) {
  const now = solo.seen + gap;
  const returning = person(i%2 ? .14 : .86);
  assert.deepEqual(assign([solo],[],now-1),[-1]);
  assert.deepEqual(assign([solo],[returning],now),[0]);
  trackPose(solo,returning,now);
  assert.deepEqual(solo.body.update(returning,now).events,[]);
}

// An active musician keeps the instrument even if a lost track was closer.
const band = [.2,.5,.8].map(x=>createTrack(person(x),0));
trackPose(band[0],person(.49),5000);
trackPose(band[2],person(.83),5000);
assert.deepEqual(assign(band,[person(.50),person(.82)],5030),[0,-1,1]);
assert.deepEqual(assign(band,[person(.82),person(.48),person(.05)],5060),[1,2,0]);
assert.deepEqual(assign(band,[person(.5),person(.5),person(.5)],9000),[-1,-1,-1]);
assert.deepEqual(assign(band,[person(.85),person(.24),person(.58)],9100),[1,2,0]);

const body=new BodyController(person(.5));
let changes=0;
let heads=0;
let dips=0;
let extra=0;
for (let i=0; i<180; i++) {
  const pose=person(.5,{
    arm:i>=20 && i<=80 ? .46 : 0, both:true,
    head:i>=36 && i<42 ? .04 : 0,
    body:i>=95 && i<108 ? .065 : 0,
    offset:i===122 ? .045 : i>=123 ? .11 : 0,
  });
  const result=body.update(pose,i*40);
  if (i===30 || i===37) assert.equal(result.arm.degree,4);
  if (i<20 || i>90) assert.equal(result.arm,null);
  if (result.change) changes++;
  for (const event of result.events) {
    if (event.part==='head') heads++;
    else if (event.part==='core') dips++;
    else extra++;
  }
}
assert.deepEqual({changes,heads,dips,extra},{changes:1,heads:1,dips:1,extra:0});

// A lateral stop never adds percussion, including when the selected player is a drummer.
for (const drums of [false,true]) {
  const controller = new BodyController(person(.5));
  const events = [0,0,.045,.11,.11,.11].flatMap((offset,i) =>
    controller.update(person(.5,{offset}),40*i,drums).events);
  assert.deepEqual(events,[]);
}

const kit = new BodyController(person(.5));
const beat = (time,left,right,hideLeft=false) => {
  const p = person(.5);
  p.points[15].y = left;
  p.points[16].y = right;
  if (hideLeft) p.points[15].visibility = 0;
  const result = kit.update(p,time,true);
  assert.equal(result.arm,null);
  assert.equal(result.change,false);
  return result.events.map(e=>[e.part,e.side]);
};
assert.deepEqual(beat(0,.1,.1),[]); // enters with both hands high
assert.deepEqual(beat(40,.52,.52),[]);
assert.deepEqual(beat(120,.31,.52),[['arm',0]]);
assert.deepEqual(beat(160,.3,.29),[['arm',1]]);
for(let t=200;t<=1240;t+=40) assert.deepEqual(beat(t,.1,.1),[]);
assert.deepEqual(beat(1280,.5,.5),[]);
assert.deepEqual(beat(1320,.45,.5,true),[]);
assert.deepEqual(beat(1400,.1,.5),[]);
assert.deepEqual(beat(1800,.5,.1),[]);
assert.deepEqual(beat(1880,.3,.1),[['arm',0]]);

assert.deepEqual(makeBand(1).map(p=>p.kind),['piano']);
assert.deepEqual(makeBand(2).map(p=>p.kind),['harp','kit']);
assert.deepEqual(makeBand(3).map(p=>p.kind),['harp','cello','kit']);
for(let n=1;n<=6;n++) {
  const band=makeBand(n);
  const calls=[];
  const audio=Object.create(Orchestra.prototype);
  Object.assign(audio,{bar:0,note:(...args)=>calls.push(args)});
  for(const player of band) {
    for (const part of ['arm','foot','head','core','hit']) {
      audio.accent(player.id,player.kind,part,.75,0,1);
    }
    const notes=calls.filter(c=>c[0]===player.id);
    assert.equal(notes.length,player.kind==='kit'?4:2);
    assert(notes.every(c=>c[1]===player.kind));
    assert.equal('foot' in partsFor(player),player.kind==='kit');
  }
  for(const player of band) {
    setInstrument(band,player,'kit');
    assert.deepEqual(band.filter(p=>p.kind==='kit'),[player]);
  }
  setInstrument(band,band.at(-1),'piano');
  assert(!band.some(p=>p.kind==='kit'));
}
console.log('1–6 players, single drummer, hand resets and instrument routing passed.');

// Laptop framing often clips the hips. A raised wrist should still sound
// without synthesizing torso or foot events from missing keypoints.
const upper = person(.5,{arm:.25}).points;
for (const point of upper.slice(23)) point.visibility = 0;
const seated = describe(upper);
assert.deepEqual(seated.center,person(.5).center);
const seatedBody = new BodyController(seated);
const seatedResult = seatedBody.update(seated, 0);
assert(seatedResult.arm);
assert.deepEqual(seatedResult.events, []);
assert.equal(seatedResult.feetVisible, false);

function filterBenchmark() {
  const euro = new OneEuro();
  let ema = 0;
  const output = {raw:[],ema:[],euro:[]};
  for (let i=0;i<140;i++) {
    const input = (i>=100 ? 1 : 0) + .025*Math.sin(7.4*i) + .014*Math.cos(1.9*i);
    ema = .8*ema + .2*input;
    output.raw.push(input);
    output.ema.push(ema);
    output.euro.push(euro.sample(input,i*40));
  }
  return Object.fromEntries(Object.entries(output).map(([name,values])=>[name,{
    rms: Math.sqrt(values.slice(10,100).reduce((s,x)=>s+x*x,0)/90).toFixed(4),
    timeTo90ms: (values.findIndex(x=>x>=.90)-100)*40,
  }]));
}

function flowBenchmark() {
  const width=352, height=198;
  const tracks=[person(.22).points,person(.5).points,person(.78).points];
  function frame(offset) {
    const image = new Uint8Array(width*height);
    for (const points of tracks) {
      for (const [i,p] of points.entries()) {
        if (p.visibility===0) continue;
        const x=Math.round(p.x*width), y=Math.round(p.y*height)+(i===15 ? offset : 0);
        for(let a=-6;a<=6;a++) for(let b=-6;b<=6;b++) {
          image[(y+a)*width+x+b]=120+Math.round(65*Math.sin(a*.73+b*.33)+48*Math.cos(.62*b));
        }
      }
    }
    return image;
  }
  let old=frame(0), last=tracks;
  let time=0, holdError=0, flowError=0;
  for(let i=1;i<=120;i++) {
    const offset=-Math.round(11*(1-Math.cos(i*Math.PI/12)));
    const next=frame(offset);
    const start=performance.now();
    last=propagate(old,next,last,width,height);
    time+=performance.now()-start;
    const expected=tracks[0][15].y*height+offset;
    flowError+=Math.abs(last[0][15].y*height-expected);
    const anchor=Math.floor(i/8)*8;
    const held=-Math.round(11*(1-Math.cos(anchor*Math.PI/12)));
    holdError+=Math.abs(held-offset);
    old=next;
  }
  const aligned=correct(tracks,tracks,last);
  assert(Math.abs(aligned[0][15].y-last[0][15].y)<1e-6);
  assert(flowError<holdError);
  return {frames:120, meanMs:time/120, heldMaePx:holdError/120, flowMaePx:flowError/120};
}
console.log('Synthetic crossing, automatic re-entry, upper-body framing and gesture tests passed.');
console.log('25 Hz synthetic smoothing',filterBenchmark());
console.log('Three synthetic wrist patches, 352x198',flowBenchmark());
