import assert from 'node:assert/strict';
import {BodyController,describe} from '../motion.mjs';

// Simulated shoulder-local coordinates. A positive z points forward.
const clamp=x=>Math.max(0,Math.min(1,x));
function frame(name,t,{side=0,sign=1,step=40,yaw=0,start=300,duration=165,noise=.004}={}) {
  const aspect=side ? .75 : 16/9, scale=side ? .23 : .19;
  const pts=Array.from({length:33},()=>({x:0,y:0,visibility:0}));
  const c=Math.cos(yaw),s=Math.sin(yaw);
  const u=clamp((t-start)/(name==='slow'?640:duration));
  const rebound=name==='rebound' || name==='return';
  const f=rebound ? Math.min(u,clamp(1-(t-start-duration)/210)) : u;
  const arm=['reach','return','slow','hiddenTips'].includes(name) ? sign*.26*f : 0;
  const bend=['bend','rebound','hidden','disabled'].includes(name) ? sign*.123*f :
    name==='spike' && t>=380 && t<380+step ? .15 : 0;
  function put(i,x,y,z) {
    const dz=(name==='shift'?f*.35:0)+noise*Math.sin(i+t);
    pts[i]={x:.5+(x*c+z*s)*scale/aspect,y:.35+y*scale,
      z:(x*s-z*c+dz)*scale/aspect,visibility:1};
  }
  for (const [i,k] of [1,-1].entries()) {
    put(11+i,k*.34,0,0);
    put(23+i,k*.22,1,0);
  }
  const k=side ? -1 : 1;
  const height=name==='lift' ? .6-f*1.2 : 0;
  put(13+side,k*.52,.32,.18);
  put(15+side,k*.5,height,.32+arm);
  if (name!=='hiddenTips') for (const i of [17,19,21])
    put(i+side,k*.51,height-.16,.33+arm+bend+(name==='rotate'?f*(i-19)*.06:0));
  if (name==='hidden' && t>=start && t<start+duration) pts[15+side].visibility=.25;
  return describe(pts,aspect);
}

function trace(name,opts) {
  const body=new BodyController(frame(name,0,opts)), hits=[];
  for(let t=0;t<1500;t+=opts.step) {
    const p=frame(name,t,opts);
    const result=body.update(p,t,false,{arm:name!=='disabled'},t);
    if (result.trajectory) hits.push({...result.trajectory,t});
    // A display update with old depth must not count as a brake.
    if (opts.flow) assert(!body.update(p,t+16,false,{},t).trajectory);
  }
  return hits;
}

let positives=0,controls=0;
for (const step of [32,40,50,67,80,100,125]) {
  for (const yaw of [-.47,0,.47]) {
    for (const side of [0,1]) {
      for (const sign of [-1,1]) {
        const opts={side,sign,step,yaw,flow:true};
        for (const name of ['reach','bend','rebound','return','hiddenTips']) {
          const hits=trace(name,opts);
          assert.deepEqual(hits.map(e=>[e.type,e.axis,e.direction,e.side]),
            [['flick','depth',sign,side]],JSON.stringify({name,opts,hits}));
          assert(hits[0].t>=415 && hits[0].t<=465+2*step);
          positives++;
        }
      }
      for (const name of ['shift','spike','slow','hidden','rotate','disabled','lift','jitter']) {
        const opts={side,step,yaw};
        assert.deepEqual(trace(name,opts),[],JSON.stringify({name,opts}));
        controls++;
      }
    }
  }
}
// A small head lead should not swallow a wrist snap. Once the chest is
// engaged, the body wave owns the gesture until the hips catch up.
for (const full of [false,true]) {
  const body=new BodyController(frame('bend',0));
  const actions=[],phases=[];
  for (let t=0;t<=1600;t+=40) {
    const pose=frame('bend',t,{start:full?610:300});
    const bump=center=>Math.exp(-(((t-center)/175)**2));
    const depth=.19/(16/9);
    const hip=full ? .2*bump(1000):0;
    for (const p of pose.points) if (p.visibility) p.z+=hip*depth;
    for (const i of [23,24]) pose.points[i].z=0;
    pose.points[0]={x:.5,y:.26,z:(hip-.25-.22*bump(430))*depth,visibility:1};
    if (full) for (const i of [11,12]) pose.points[i].z-=.22*bump(700)*depth;
    const {trajectory:e,waveMotion:w}=body.update(pose,t);
    if (w && w.phase!==phases.at(-1)) phases.push(w.phase);
    if (e) actions.push(e.axis ?? e.variant);
  }
  assert.deepEqual(phases,full ? [1,2,3] : [1]);
  assert.deepEqual(actions,[full?'front':'depth']);
}

console.log('Depth flicks:',positives,'synthetic wrist/forearm gestures and',controls,'controls passed.');
