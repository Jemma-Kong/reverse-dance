import { createLandingDetector } from './landing.mjs';
import { HandPath } from './trajectory.mjs';
import { WristFlick, wristSample } from './wrist-flick.mjs';
import { FrontWave, SideWave, frontPose, sidePose } from './body-wave.mjs';

export const edges = [[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],
  [12,24],[23,24],[23,25],[25,27],[24,26],[26,28],[27,31],[28,32]];

const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
const midpoint = (a,b) => ({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
const clip = value => Math.min(1, Math.max(0, value));
export const visible = p => p && (p.visibility ?? 1) >= .58 &&
  (p.presence ?? 1) >= .5 && p.y >= 0 && p.y <= 1 && p.x >= 0 && p.x <= 1;

export function describe(points, aspect = 1) {
  if (![11,12].every(i => visible(points[i]))) return null;
  const shoulders = midpoint(points[11], points[12]);
  const hipsVisible = visible(points[23]) && visible(points[24]);
  // Near a laptop camera the hips may lie outside the picture. Estimate scale
  // from shoulder span for arm/head control only, never infer a dip from it.
  const span = Math.hypot((points[11].x-points[12].x)*aspect, points[11].y-points[12].y);
  const hips = hipsVisible ? midpoint(points[23], points[24]) :
    {x:shoulders.x,y:shoulders.y + span*1.35};
  const scale = Math.hypot((hips.x - shoulders.x) * aspect, hips.y - shoulders.y);
  if (scale < .06) return null;
  // Switching between measured and estimated hips must not move the tracking anchor.
  const center = {x:shoulders.x * aspect, y:shoulders.y};
  return {points, center, scale, shoulders, hips, hipsVisible, aspect};
}

const recoveryAfter = 400;
const missCost = .67;

function matchCost(track, pose, now) {
  const gap = now - track.seen;
  const sizeChange = Math.min(1, Math.abs(Math.log(pose.scale/track.scale)));
  if (gap > recoveryAfter) {
    // Retain a missing musician's slot indefinitely. Prefer a recent track
    // over a dormant one, then use the last position to resolve multiple returns.
    const separation = distance(track.center, pose.center);
    return .34 + .23*separation/(.4+separation) + .035*sizeChange;
  }
  const dt = Math.min(.24, gap/1000);
  const predicted = {x:track.center.x+track.vx*dt, y:track.center.y+track.vy*dt};
  const cost = distance(pose.center,predicted) + .065*sizeChange;
  return cost < .24 ? cost : Infinity;
}

// Do not transfer an active voice during a crossing. Once separated, dancers
// can return without having to line the entire group up again.
export function assign(tracks, poses, now) {
  if (!poses.length) return tracks.map(() => -1);
  if (tracks.length === 1 && poses.length === 1) return [0];
  const costs = tracks.map(track => poses.map(pose => matchCost(track,pose,now)));
  let best = Infinity;
  const options = [];
  function search(row, used, picked, cost) {
    if (cost > best + .025) return;
    if (row === tracks.length) {
      best = Math.min(best, cost);
      options.push({picked, cost});
      return;
    }
    for (const [i, value] of costs[row].entries()) {
      if (value === Infinity || (used & (1 << i))) continue;
      search(row+1, used | (1 << i), [...picked,i], cost+value);
    }
    search(row+1, used, [...picked,-1], cost+missCost);
  }
  search(0,0,[],0);
  const winner = options.find(option => option.cost === best);
  const matches = winner.picked.map((i,row) => options.some(option =>
    option.cost-best < .025 && option.picked[row] !== i) ? -1 : i);
  const missing = tracks.map((_,i)=>i).filter(i=>matches[i]<0);
  if (missing.length>1 && tracks.length===poses.length &&
      missing.every(i=>now-tracks[i].seen>1800)) {
    // Lost together and still indistinguishable by cost. Reuse their last
    // horizontal order only once separate silhouettes are visible again.
    const free = poses.map((_,i)=>i).filter(i=>!matches.includes(i));
    free.sort((a,b)=>poses[a].center.x-poses[b].center.x);
    if (free.every((i,j)=>j===0 || poses[i].center.x-poses[free[j-1]].center.x>.08)) {
      missing.sort((a,b)=>tracks[a].center.x-tracks[b].center.x);
      missing.forEach((i,j)=>{matches[i]=free[j];});
    }
  }
  return matches;
}

export function trackPose(track, pose, now) {
  const dt = (now-track.seen)/1000;
  if (track.resetGesture || dt > .32 || distance(track.center,pose.center) > Math.max(.12,track.scale*.65)) {
    track.resetGesture = false;
    track.vx = track.vy = 0;
    // Discard pre-gap motion so the first frame back cannot count as a lift or step.
    track.body = new BodyController(pose);
  } else if (dt > 0) {
    track.vx = .52*track.vx + .48*(pose.center.x-track.center.x)/dt;
    track.vy = .52*track.vy + .48*(pose.center.y-track.center.y)/dt;
  }
  Object.assign(track, {center:pose.center, scale:pose.scale, seen:now});
}

// Casiez et al., CHI 2012. Filter cutoff follows movement speed.
export class OneEuro {
  sample(value, time) {
    const dt = (time - this.time)/1000;
    if (!(dt > 0) || dt > .35) {
      this.velocity = 0;
      this.value = value;
    } else {
      const alpha = cutoff => 1 / (1 + 1 / (2*Math.PI*cutoff*dt));
      const velocity = (value - this.raw) / dt;
      this.velocity += alpha(1.3) * (velocity - this.velocity);
      this.value += alpha(1.35 + 2.6*Math.abs(this.velocity)) * (value - this.value);
    }
    this.raw = value;
    this.time = time;
    return this.value;
  }
}

export function createTrack(pose, time) {
  return {
    center: pose.center, scale: pose.scale, seen: time, vx: 0, vy: 0,
    body: new BodyController(pose),
  };
}

export class BodyController {
  constructor(pose) {
    this.floorScale = pose.scale;
    this.standingY = pose.shoulders.y;
    this.hipRest = pose.hips.y;
    this.handFilter = new OneEuro();
    this.paths = [new HandPath(),new HandPath()];
    this.flicks = [new WristFlick(),new WristFlick()];
    this.front = new FrontWave();
    this.sideWave = new SideWave();
    this.nextEffect = -Infinity;
    this.pathAfter = -Infinity;
    this.headFilter = new OneEuro();
    this.coreFilter = new OneEuro();
    this.readyAt = [null, null];
    this.feet = createLandingDetector();
    this.cooldown = {};
    this.lastFrame = -Infinity;
    this.degree = null;
  }

  update(pose, time, drummer = false, enabled = {}, depthTime = time, sensitivity=1) {
    const {points, shoulders, hips, aspect, scale} = pose;
    const dt = time - this.lastFrame;
    const events = [];
    const emit = (part, power, cooldown, side = 0) => {
      if (time - (this.cooldown[part] ?? -Infinity) < cooldown) return;
      events.push({part, power, side});
      this.cooldown[part] = time;
    };
    const relative = (a,b) => (a-b) / this.floorScale;
    const feet = drummer ? [0,1].map(side => {
      const knee = points[25+side], ankle = points[27+side];
      if (!visible(ankle) || !visible(knee)) return null;
      return {knee:knee.y/this.floorScale, ankle:ankle.y/this.floorScale};
    }) : [];
    for (const contact of drummer ? this.feet.update(time, feet) : []) {
      emit('foot', contact.strength, 110, contact.side);
    }

    const wrists = [points[15],points[16]];
    const bodyOn = enabled.core !== false;
    const rawPose=pose.depthPose===undefined ? pose : pose.depthPose;
    const forward=bodyOn && rawPose ? frontPose(rawPose,visible) : null;
    const lateral=bodyOn ? sidePose(pose,visible) : null;
    // Do not advance head and chest on repeated depth observations.
    const fresh=depthTime>this.depthAt || this.depthAt===undefined;
    const front = fresh ? this.front.update(forward,time,depthTime) : null;
    if(fresh) this.depthAt=depthTime;
    const sideWave = this.sideWave.update(lateral,time);
    // A single roll can move on both axes. Keep its original direction
    // from the first attack instead of restarting when the estimates cross.
    if (this.front.stage && this.sideWave.stage) {
      const other=this.front.start<=this.sideWave.start ? this.sideWave : this.front;
      other.stage=0;
    }
    const bodyWave = sideWave || front;
    const leading = this.sideWave.stage > this.front.stage ? this.sideWave : this.front;
    let waveMotion = bodyWave ? {...bodyWave,phase:3,follow:1,started:time-bodyWave.duration} :
      leading.motion();
    if (waveMotion) {
      waveMotion.degree = enabled.arm === false ? 2 : this.degree ?? 2;
      const detector=waveMotion.variant==='front' ? this.front : this.sideWave;
      const {filtered:f,rest:b}=detector;
      const coords=detector===this.front ? ['head','chest','hip'] : ['head','lean','shoulder'];
      const offsets=coords.map(k=>f[k]===null ? 0 : f[k]-b[k]);
      const high=enabled.arm===false ? [] : wrists.filter(visible).map(w=>(shoulders.y-w.y)/scale);
      const raised=Math.max(...high);
      const level=raised>-.62 ? clip((raised+.55)/1.45) : clip(.5+(this.standingY-shoulders.y)/this.floorScale);
      const old=this.roll;
      const same=old && old.variant===waveMotion.variant && Math.abs(old.start-waveMotion.started)<1;
      const delta=same ? Math.hypot(...offsets.map((x,i)=>x-old.offsets[i])) : 0;
      const smoothing=1-Math.exp(-Math.max(0,dt)/115);
      const velocity=clip((1000*delta/Math.max(16,dt)-.12)/2.4);
      waveMotion.height=same ? old.height+(level-old.height)*smoothing : level;
      const displacement=Math.max(...offsets.map(Math.abs));
      waveMotion.extent=Math.max(same ? old.extent : 0,clip((displacement-.065)/.235));
      waveMotion.speed=same ? old.speed+(velocity-old.speed)*smoothing : .48;
      // Absolute distance on the measured joint path drives the score.
      // Small changes accumulate against an anchor, not frame by frame.
      const step=same ? Math.hypot(...offsets.map((x,i)=>x-old.anchor[i])) : 0;
      // A smoothing filter can still be catching up to a held pose.
      // Require a change in the observation as well as in the filter.
      const raw=detector===this.front ? forward : lateral;
      const moving=raw && old?.raw && coords.some(k=>Math.abs(raw[k]-old.raw[k])>.002);
      const advanced=step>.017 && moving && !detector.missing;
      waveMotion.travel=(same ? old.travel : 0)+(advanced ? Math.min(step,.32) : 0);
      this.roll={variant:waveMotion.variant,start:waveMotion.started,offsets,raw,
        anchor:same && !advanced ? old.anchor : offsets, travel:waveMotion.travel,
        height:waveMotion.height,extent:waveMotion.extent,speed:waveMotion.speed};
    } else {
      this.roll=null;
      if (Math.abs(shoulders.y-this.standingY)<this.floorScale*.16)
        this.standingY+=(shoulders.y-this.standingY)*Math.min(.05,dt/3000);
    }
    if (bodyWave) {
      // One gesture can move both shoulders and wrists. Do not repeat it
      // on another axis or count the trailing motion as a wrist flourish.
      // Keep the standing baseline. At the instant a wave finishes the
      // hips can still be at their furthest point from neutral.
      for (const wave of [this.front,this.sideWave]) {
        wave.stage = 0;
        wave.until = time+300;
      }
      this.resetHands();
    }
    const rolling = !!(bodyWave || this.front.stage || this.sideWave.stage || time<this.front.until);
    let trajectory = null;
    for (const [side,wrist] of wrists.entries()) {
      const elbow = points[13+side];
      const point = enabled.arm !== false && visible(wrist) ? {
        x:(shoulders.x-wrist.x)*aspect/scale,
        y:(shoulders.y-wrist.y)/scale,
        elbow:visible(elbow) ? (shoulders.y-elbow.y)/scale : null,
      } : null;
      // Fingers are not optical-flow joints. Compare all three depths
      // from the same original capture, even if the wrist has since moved.
      const depthPose=pose.depthPose===undefined ? pose : pose.depthPose;
      const sample=point && !(waveMotion?.phase>=2) && depthPose && depthTime>this.flicks[side].last ?
        wristSample(depthPose,side,visible) : null;
      const snap=this.flicks[side].update(sample,depthTime,sensitivity);
      const trace=this.paths[side].update(waveMotion?.phase>=2 ? null : point,time);
      const action=trace?.type==='circle' || trace?.type==='wave' ? trace : snap ?? trace;
      // A complete path carries more evidence than a brake at its first
      // turn. Keep the cooldown for repeated impulses only.
      if (action && (time>=this.nextEffect || ((action.type==='circle' || action.axis==='x') && time>=this.pathAfter)) &&
          (!trajectory || (trajectory.type==='flick' && action.type!=='flick') ||
            (trajectory.type===action.type && action.power>trajectory.power)))
        trajectory = {...action,side};
    }
    // Merely looking forward is a tentative start. A verified wrist snap
    // can supersede it, but never interrupt a confirmed chest or shoulder.
    if (waveMotion?.phase===1 && (trajectory || this.waveHand!=null)) {
      leading.stage=0;
      leading.armed=false;
      leading.ready=time+180;
      this.roll=waveMotion=null;
    }
    if (bodyWave) {
      trajectory = {...waveMotion};
      this.nextEffect = time+150;
    } else if (trajectory) this.nextEffect = time+220;
    if(trajectory && trajectory.type!=='flick') this.pathAfter=this.nextEffect;
    // Only the hand that started the wave may continue it. A new
    // recognized gesture or a body wave takes over without a queued tail.
    if (waveMotion || trajectory) this.waveHand=trajectory?.type==='wave' ? trajectory.side : null;
    if (!waveMotion && this.waveHand!=null) {
      waveMotion=this.paths[this.waveHand].waveFrame;
      if (!waveMotion || waveMotion.phase===3) this.waveHand=null;
    }
    const raised = wrists.filter(visible).sort((a,b) => a.y-b.y);
    let arm = null;
    if (drummer) {
      // Each hand must first be seen below the shoulder. Holding it high,
      // moving sideways or reappearing above the threshold cannot retrigger it.
      for (const [side, wrist] of wrists.entries()) {
        if (dt > 320 || !visible(wrist)) this.readyAt[side] = null;
        if (!visible(wrist)) continue;
        const height = (shoulders.y - wrist.y) / scale;
        if (height <= -.32) this.readyAt[side] = time;
        if (height >= 0 && this.readyAt[side] !== null) {
          const elapsed = Math.max(1, time - this.readyAt[side]);
          events.push({part:'arm', power:clip(.25 + 85 / elapsed), side});
          this.readyAt[side] = null;
        }
      }
    } else if (this.lastArm && time-this.lastArm.time <= 125 &&
               !visible(wrists[this.lastArm.side])) {
      // A sleeve or the other hand can hide the lead wrist briefly. Keep
      // the existing note, without feeding guessed points to HandPath.
      arm = {...this.lastArm.gesture, occluded:true};
    } else if (raised.length) {
      // Avoid alternating control between wrists that are nearly level.
      const last=this.lastArm && wrists[this.lastArm.side];
      const high=visible(last) && last.y-raised[0].y<.11*scale ? last : raised[0];
      if(last && last!==high) this.handFilter=new OneEuro();
      const rawHeight = (shoulders.y - high.y) / scale;
      const height = this.handFilter.sample(rawHeight, time);
      const position = (height + .48) / .32;
      if (height < -.58) this.degree = null;
      else if (height > -.44 && this.degree === null) {
        // A fast lift can already be at shoulder level while the filter is
        // still crossing the lowest band. Start on the observed wrist.
        this.degree = Math.max(0, Math.min(4, Math.floor((rawHeight+.48)/.32)));
        this.changeTime = time;
      }
      if (this.degree !== null) {
        const lastChange = time - (this.changeTime ?? -Infinity);
        const outside = position < this.degree - .15 || position > this.degree + 1.15;
        if (outside && lastChange >= 92) {
          this.degree = Math.max(0, Math.min(4, Math.floor(position)));
          this.changeTime = time;
        }
        const openness = clip(Math.abs(high.x-shoulders.x)*aspect/scale / 1.15);
        arm = {
          degree:this.degree,
          x:(shoulders.x-high.x)*aspect/scale, y:height,
          force:clip(.18 + .67*openness + Math.abs(this.handFilter.velocity)*.055),
          openness,
        };
        this.lastArm = {gesture:arm, side:wrists.indexOf(high), time};
      }
    } else {
      this.degree = null;
    }
    if (!arm) this.lastArm = null;

    // A nod moves the nose relative to the shoulders. A dip moves the pelvis.
    if (visible(points[0])) {
      const chin = this.headFilter.sample((points[0].y - shoulders.y) / scale, time);
      if (this.noseRest === undefined || dt > 340) {
        this.noseRest = chin;
        this.nodding = false;
      }
      const nod = chin - this.noseRest;
      if (nod > .092 && !this.nodding && this.headFilter.velocity > .22) {
        if (!rolling) emit('head', clip(nod*5), 380);
        this.nodding = true;
      }
      if (nod < .045) this.nodding = false;
      if (!this.nodding) this.noseRest += (chin-this.noseRest)*Math.min(.12,dt/1550);
    } else {
      this.noseRest = undefined;
    }
    if (!pose.hipsVisible || !this.hadHips) {
      this.hipRest = hips.y;
      this.lowered = false;
      this.coreFilter = new OneEuro();
    }
    this.hadHips = pose.hipsVisible;
    const depth = this.coreFilter.sample(relative(hips.y,this.hipRest), time);
    if (!this.lowered && depth > .19 && this.coreFilter.velocity > .2) {
      if (!rolling) emit('core', clip(depth*2.9), 420);
      this.lowered = true;
    }
    if (depth < .075) this.lowered = false;
    // A prolonged high pose must not make returning upright count as a dip.
    if (!rolling && !this.lowered && Math.abs(hips.y-this.hipRest)<this.floorScale*.15 && dt<340)
      this.hipRest += (hips.y-this.hipRest)*Math.min(.06, dt/2400);

    const bothUp = !drummer && raised.length === 2 && raised.every(w => (shoulders.y-w.y)/scale > .69);
    if (!bothUp || dt > 340) this.bothSince = undefined;
    if (bothUp) this.bothSince ??= time;
    const change = !rolling && !waveMotion && bothUp && time-this.bothSince > 730 && !this.didChange;
    if (change) this.didChange = true;
    if (!bothUp) this.didChange = false;
    this.lastFrame = time;
    const waveHint = !leading.stage ? '' : leading===this.sideWave ?
      (leading.stage===1 ? '侧 Wave · 头回正，提肩' : '侧 Wave · 上身回正') :
      (leading.stage===1 ? '前 Wave · 胸往前' : '前 Wave · 胯跟上');
    return {arm, trajectory, waveMotion, events, change, waveHint, feetVisible:feet.some(Boolean)};
  }

  resetWaves() {
    this.front.reset();
    this.sideWave.reset();
  }

  resetHands() {
    this.waveHand=null;
    this.paths.forEach(p=>p.reset());
    this.flicks.forEach(p=>p.reset());
  }
}
