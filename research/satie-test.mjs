import assert from 'node:assert/strict';
import {Orchestra,instruments} from '../audio.mjs';
import {BodyController,describe} from '../motion.mjs';
import {WristFlick} from '../wrist-flick.mjs';

function orchestra(count=1) {
  const sound=new Orchestra();
  sound.setScore('satie');
  sound.setPlayers(count);
  sound.context={currentTime:0,state:'running'};
  sound.attacks=[];
  sound.note=(id,kind,pitch,volume,pan,sustain,delay=0,articulation='')=>{
    assert(Number.isFinite(pitch+volume+pan+delay));
    const started=sound.context.currentTime+delay;
    const gain={cancelScheduledValues(){},setTargetAtTime(){}};
    const v={id,kind,pitch,started,delay,level:1,pan,volume,articulation,
      position:{pan:gain},filter:{frequency:gain},gain:{gain},source:{stop(){}}};
    sound.voices.add(v);
    sound.attacks.push(v);
    return v;
  };
  return sound;
}
function perform({kind='piano',height=.5,extent=.9,duration=2.8,variant='front',bar=0,id=0}={}) {
  const sound=orchestra(id ? 3 : 1);
  sound.setBar(bar);
  for(let i=0;i<=80;i++) {
    const u=i/80;
    const now=sound.context.currentTime=u*duration;
    const phase=i===80?3:u<.23?1:2;
    const frame={type:'wave',variant,degree:2,phase,direction:1,started:0,
      height,extent,speed:Math.min(1,1.4/duration),power:.7,
      travel:u*extent*1.55,follow:Math.max(0,(u-.5)*2)};
    sound.followRoll(id,kind,frame);
    const last=sound.attacks.at(-1);
    assert(last.started<=now && last.delay===0 && last.kind===kind);
    if(i===34) {
      const n=sound.attacks.length;
      for(let j=0;j<8;j++) sound.followRoll(id,kind,frame);
      assert.equal(sound.attacks.length,n);
    }
  }
  return sound.attacks;
}
const notes=a=>a.map(v=>v.pitch);
for(const kind of Object.keys(instruments)) for(const bar of [0,1]) {
  const events=perform({kind,bar});
  assert(events.length>=2);
  assert.equal(events[0].started,0);
  assert(events.every((v,i)=>!i || v.started-events[i-1].started>=.074));
  if(kind!=='kit') assert(events.some(v=>v.pitch!==events[0].pitch));
}
const a=perform(),b=perform({duration:1.2}),c=perform({height:.85});
assert.notDeepEqual(notes(a),notes(c));
assert.notDeepEqual(notes(a),notes(perform({bar:1})));
assert.notDeepEqual(notes(a),notes(perform({variant:'side'})));
assert(perform({extent:.27}).length<a.length);
assert(a.at(-1).started>b.at(-1).started);
assert.equal(a.at(-1).started,2.8);
assert(perform({id:1}).length<a.length);

const sound=orchestra(3);
const gesture={degree:3,force:.65,openness:.5,x:.3};
sound.arm(1,'piano',gesture);
const ringing=sound.leads.get(1);
sound.startBed();
assert.equal(sound.bed.length,3);
sound.setBar(1);
sound.arm(1,'piano',gesture);
assert.equal(sound.leads.get(1),ringing);
assert.equal(ringing.stopAt,undefined);
assert.equal(sound.bed.length,3);
sound.stopBed();
assert.equal(sound.bed.length,0);
const accent={type:'flick',axis:'depth',degree:2,power:.75};
sound.trajectory(2,'harp',{...accent,direction:1});
const forward=sound.attacks.at(-1).pitch;
sound.trajectory(2,'harp',{...accent,direction:-1});
assert(sound.attacks.at(-1).pitch<forward);

// Wrist-height crossings should not cause a rapid swap between two hands.
const skeleton=d=>{
  const p=Array(33);
  for(const j of [0,1]) {
    p[11+j]={x:.4+.2*j,y:.36};
    p[23+j]={x:.42+.16*j,y:.6};
    p[15+j]={x:.32+.36*j,y:.28+(j?d:0)};
  }
  return describe(p);
};
const body=new BodyController(skeleton(.01));
for(let i=0;i<20;i++) {
  body.update(skeleton(i%2 ? -.008 : .008),i*40);
  assert.equal(body.lastArm.side,0);
}
body.update(skeleton(-.08),800);
assert.equal(body.lastArm.side,1);

// A small bend is optional. Reversing jitter alone must not trigger.
function bend(sensitivity,max) {
  const detector=new WristFlick();
  const events=[];
  for(let t=0;t<700;t+=40) {
    const palm=t<240 ? .004*Math.sin(t) : Math.min(1,(t-240)/120)*max;
    const e=detector.update({palm,x:.3,y:0,reach:.3,relative:0},t,sensitivity);
    if(e) events.push(e);
  }
  return events;
}
assert.equal(bend(.75,.053).length,0);
assert.equal(bend(1.3,.053).length,1);
console.log('Satie live timing, variants, harmony transitions, hand ownership and wrist controls passed.');
