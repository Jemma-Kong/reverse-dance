// Run with node research/duo-test.mjs. No camera or audio hardware required.
import assert from 'node:assert/strict';
import {duoRegion,fromRegion,findDuo} from '../duo.mjs';
import {makeBand,setInstrument} from '../ensemble.mjs';
import {describe,createTrack,trackPose} from '../motion.mjs';

const w = 960, h = 540;
const left = duoRegion(w,0), right = duoRegion(w,1);
function person(x) {
  const p = Array.from({length:33},()=>({x,y:.46,z:0,visibility:1}));
  p[0].y = .25;
  p[11].x -= .055;
  p[12].x += .055;
  p[23].y = p[24].y = .7;
  return p;
}
const local = (person,box) => person.map(p => ({...p,x:(p.x*w-box.x)/box.width}));
const a = person(.28), b = person(.72), center = person(.5);
const scans = [];
const pair = box => {
  scans.push(box.x);
  return [local(box.x === 0 ? a : b,box)];
};
const complete = [b,a];
assert.equal(await findDuo(complete,w,h,pair),complete);
assert.deepEqual(scans,[]);
const recovered = await findDuo([],w,h,pair);
assert.deepEqual(scans,[left.x,right.x]);
assert.deepEqual(recovered.map(p=>p[0].x),[.28,.72]);
scans.length = 0;
assert.equal((await findDuo([b],w,h,pair)).length,2);
assert.deepEqual(scans,[left.x]);
assert.equal((await findDuo([],w,h,()=>[])).length,0);
assert.equal((await findDuo([],w,h,pair,false)).length,0);
assert.equal((await findDuo([center],w,h,box=>[local(person(box.x ? .515 : .485),box)])).length,1);
assert.equal((await findDuo([center,center],w,h,()=>[])).length,1);
const hand = local(a,left);
hand[15].x = 1.12;
assert.equal(fromRegion(hand,left,w)[15].visibility,0);

const band = makeBand(2);
setInstrument(band,band[1],'harp');
assert.deepEqual(band.map(p=>p.kind),['harp','harp']);
setInstrument(band,band[0],'piano');
assert.deepEqual(band.map(p=>p.kind),['piano','harp']);
setInstrument(band,band[1],'kit');
setInstrument(band,band[0],'kit');
assert.deepEqual(band.map(p=>p.kind),['kit','piano']);
const pose = describe(a,w/h);
const track = createTrack(pose,0);
const previousBody = track.body;
track.resetGesture = true;
trackPose(track,pose,33);
assert.notEqual(track.body,previousBody);
assert.equal(track.resetGesture,false);
assert.equal(track.seen,33);
console.log('Duo recovery, crop coordinates, duplicate rejection and live instrument switches passed.');
