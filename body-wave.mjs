// Relative displacements, in torso lengths. Depth is relative to the hips
// in MediaPipe, so an absolute hip z coordinate cannot measure a hip push.
const mid = (a,b) => ({x:(a.x+b.x)/2, z:(a.z+b.z)/2});
const clamp = x => Math.max(0,Math.min(1,x));

// Hold the last real stage through a brief landmark dropout. Do not
// invent a new peak from an interpolated joint or bridge a longer gap.
function gap(detector,time) {
  detector.missing=true;
  if (!detector.stage || time-detector.last>180) detector.reset();
  return null;
}

// A slow transfer can take several seconds. Keep a candidate while its
// joints make progress, but never extend it with sub-threshold tremor.
function stalled(detector,time,position) {
  if (!detector.stage) {
    detector.anchor=position;
    detector.moved=time;
    return false;
  }
  if (Math.hypot(...position.map((x,i)=>x-detector.anchor[i]))>.032) {
    detector.moved=time;
    detector.anchor=position;
  }
  return time-detector.moved>1650 || time-detector.start>5800;
}

export function frontPose({points:p,aspect,scale,hipsVisible}, visible) {
  if (!hipsVisible || !visible(p[0])) return null;
  const nose = p[0], chest = mid(p[11],p[12]), hips = mid(p[23],p[24]);
  if (!Number.isFinite(nose.z+chest.z+hips.z)) return null;
  // Project onto the forward normal of the shoulder line. The image is
  // mirrored only on screen, never in the tracking data.
  const dx = p[11].x-p[12].x, dz = p[11].z-p[12].z;
  const span = Math.hypot(dx,dz);
  if (span*aspect < scale*.28 || Math.abs(dx) < span*.32) return null;
  const fx = Math.sign(dx)*dz/span, fz = -Math.abs(dx)/span;
  const along = (a,b) => ((a.x-b.x)*fx + (a.z-b.z)*fz)*aspect/scale;
  const knees = visible(p[25]) && visible(p[26]) ? mid(p[25],p[26]) : null;
  return {
    head:along(nose,chest),
    chest:along(chest,hips),
    hip:knees && Number.isFinite(knees.z) ? along(hips,knees) : null,
    turn:fx,
  };
}

// Each dancer has independent history. A head lead, a delayed chest lead
// and the hips catching up are required, in that order, on separate frames.
export class FrontWave {
  constructor() { this.reset(); }

  // Report the current movement while it is happening. Only update() can
  // confirm the whole sequence, so a partial roll never counts as a hit.
  motion() {
    if (!this.stage) return null;
    const f=this.filtered, b=this.rest;
    const head=f.head-b.head, chest=f.chest-b.chest;
    const hip=f.hip===null ? -chest : f.hip-b.hip-this.hipStart;
    const retreat=this.stage===2 ? (this.chestPeak-chest)/Math.max(.12,this.chestPeak) : 0;
    const amount=this.stage===1 ? head : this.chestPeak;
    return {type:'wave',variant:'front',part:'core',direction:1,phase:this.stage,
      power:clamp(amount/.24), follow:this.stage===1 ? 0 : clamp(Math.max(hip/.19,retreat*.52)), started:this.start};
  }

  reset() {
    this.last = -Infinity;
    this.until = -Infinity;
    this.stage = 0;
    this.rest = this.filtered = null;
  }

  update(sample, time, observedAt=time) {
    if (!sample) return gap(this,time);
    if (time <= this.last) return null;
    const dt = time-this.last;
    this.last = time;
    const lost=this.missing && dt>180;
    this.missing=false;
    if (dt > 315 || lost || !this.rest || Math.abs(sample.turn-this.rest.turn) > .36) {
      this.rest = {...sample};
      this.filtered = {...sample};
      this.stage = 0;
      this.armed = true;
      this.ready = time+130;
      return null;
    }
    const f = this.filtered, base = this.rest;
    // Knee visibility often flickers at the bottom of a phone frame.
    // Keep the head/chest calibration and use the torso-only finish.
    if (sample.hip===null) f.hip=base.hip=null;
    if (!this.stage && base.hip===null && sample.hip!==null) f.hip=base.hip=sample.hip;
    const alpha = 1-Math.exp(-dt/54);
    for (const key of ['head','chest','hip','turn']) {
      if (sample[key] !== null && f[key]!==null) f[key] += alpha*(sample[key]-f[key]);
    }
    const head = f.head-base.head, chest = f.chest-base.chest;
    const hip = f.hip === null ? null : f.hip-base.hip;
    if (time<this.until) return null;
    if (stalled(this,time,[head,chest,hip??0])) {
      this.stage = 0;
      this.ready = time+160;
    }
    if (!this.stage) {
      // A held extension and the rebound from a backwards roll must not
      // start new voices. Re-arm after returning close to neutral.
      if (head<-.09 || chest<-.1) this.armed=false;
      if (Math.abs(head)<.04 && Math.abs(chest)<.055) this.armed=true;
      if (this.armed && time>=this.ready && head>.075 &&
          Math.abs(chest)<.085 && (hip===null || Math.abs(hip)<.095)) {
        this.armed = false;
        this.stage = 1;
        this.start = this.changed = time;
        this.initialChest = chest;
        this.headPeak = head;
      } else {
        // Drift with slow changes in standing position, freeze during a wave.
        for (const key of ['head','chest','hip','turn']) {
          if (f[key] !== null) base[key] += (f[key]-base[key])*Math.min(.16,dt/1250);
        }
      }
      return null;
    }
    if (this.stage === 1) {
      this.headPeak = Math.max(this.headPeak,head);
      if (hip!==null && hip>.14 && chest<.08) {
        this.stage = 0;
        this.ready = time+180;
      } else if (time-this.changed>=70 && chest>.1 && chest-this.initialChest>.075) {
        this.stage = 2;
        this.changed = time;
        this.chestPeak = chest;
        this.hipStart = hip;
        this.finish=null;
      }
      return null;
    }
    this.chestPeak = Math.max(this.chestPeak,chest);
    // With knees out of view, require the hips to pass the neutral torso
    // line. Merely undoing a forward lean is not enough.
    // Crossing the hip threshold begins the last push. Wait for the crest
    // or a clear brake, rather than finishing while the hips accelerate.
    // Optical flow can repeat a previous z value between detections.
    const prev=this.finish;
    if (prev && observedAt<=prev.t) return null;
    const reach=hip===null ? base.chest-sample.chest : sample.hip-base.hip;
    const speed=prev ? (reach-prev.reach)*1000/(observedAt-prev.t) : 0;
    const peak=Math.max(prev?.peak ?? 0,speed);
    const caughtUp=hip===null ? chest<-.075 : hip>.085 && hip-this.hipStart>.075;
    const ready=prev?.ready || (caughtUp && this.chestPeak-chest>=.085 && head<=this.headPeak-.035);
    this.finish={t:observedAt,reach,peak,ready};
    if (!ready || !prev || time-this.changed<70 || time-this.start<205 ||
        speed>Math.max(.085,peak*.46)) return null;
    this.stage = 0;
    this.armed = true;
    const power = clamp(.22+1.25*(this.headPeak+this.chestPeak+Math.max(0,hip ?? -chest)));
    return {type:'wave',variant:'front',part:'core',direction:1,power,duration:time-this.start};
  }
}

// Screen-right is +1 in the mirrored camera. Measure the head against
// the shoulders and the shoulders against the pelvis, not the screen.
export function sidePose({points:p,aspect,scale,hipsVisible,shoulders,hips}, visible) {
  if (!hipsVisible || !visible(p[0]) || Math.abs(p[11].x-p[12].x)*aspect < scale*.32) return null;
  const lift = i => (p[i].y-p[i+1].y)*Math.sign(p[i].x-p[i+1].x)/scale;
  return {
    head:(shoulders.x-p[0].x)*aspect/scale,
    lean:(hips.x-shoulders.x)*aspect/scale,
    shoulder:lift(11), hip:lift(23),
  };
}

export class SideWave {
  constructor() { this.reset(); }

  motion() {
    if (!this.stage) return null;
    const f=this.filtered, b=this.rest, d=this.direction;
    const amount=this.stage===1 ? f.head-b.head : f.shoulder-b.shoulder;
    const returned=this.leanPeak-d*(f.lean-b.lean);
    return {type:'wave',variant:'side',part:'core',direction:d,phase:this.stage,
      power:clamp(d*amount/.2),follow:clamp(Math.max(returned/Math.max(.1,this.leanPeak*.8),d*(f.hip-b.hip)/.12)),
      started:this.start};
  }

  reset() {
    this.last = this.until = -Infinity;
    this.stage = 0;
    this.rest = this.filtered = null;
  }

  update(sample,time) {
    if (!sample) return gap(this,time);
    if (time <= this.last) return null;
    const dt = time-this.last;
    this.last = time;
    const lost=this.missing && dt>180;
    this.missing=false;
    if (dt>315 || lost || !this.rest) {
      this.rest = {...sample};
      this.filtered = {...sample};
      this.ready = time+130;
      this.stage = 0;
      this.armed = true;
      return null;
    }
    const f = this.filtered, base = this.rest;
    const alpha = 1-Math.exp(-dt/55);
    for (const key of Object.keys(sample)) f[key] += alpha*(sample[key]-f[key]);
    if (time<this.until) return null;
    if (stalled(this,time,[f.head-base.head,f.lean-base.lean,f.shoulder-base.shoulder])) {
      this.stage = 0;
      this.ready = time+160;
    }
    const d = this.stage ? this.direction : Math.sign(f.head-base.head);
    const head = d*(f.head-base.head), lean = d*(f.lean-base.lean);
    const shoulder = d*(f.shoulder-base.shoulder), hip = d*(f.hip-base.hip);
    if (!this.stage) {
      if (head<.05) this.armed=true;
      if (this.armed && time>=this.ready && head>.09 && lean>-.035 &&
          (lean>.04 || head>.145) && shoulder<.065) {
        this.armed = false;
        this.stage = 1;
        this.direction = d;
        this.start = this.changed = time;
        this.headPeak = head;
        this.leanPeak = lean;
        this.initialShoulder = shoulder;
      } else {
        for (const key of Object.keys(base)) base[key] += (f[key]-base[key])*Math.min(.16,dt/1250);
      }
      return null;
    }
    this.leanPeak = Math.max(this.leanPeak,lean);
    if (this.stage===1) {
      this.headPeak = Math.max(this.headPeak,head);
      if (time-this.start>=75 && this.headPeak-head>.055 && head<.72*this.headPeak &&
          shoulder>.06 && shoulder-this.initialShoulder>.07) {
        this.stage = 2;
        this.changed = time;
        this.hipStart = hip;
      }
      return null;
    }
    // Two common finishes: the raised shoulder leads the torso upright,
    // or the hip on the same side lifts after the shoulder.
    const returnToCenter = this.leanPeak>.085 && this.leanPeak-lean>.065 && lean<this.leanPeak*.32;
    const hipLift = hip>.055 && hip-this.hipStart>.04;
    if (time-this.changed<60 || time-this.start<205 || head>.095 || !(returnToCenter || hipLift)) return null;
    this.stage = 0;
    this.armed = true;
    const power = clamp(.26+1.35*(this.headPeak+this.leanPeak+Math.max(0,hip)));
    return {type:'wave',variant:'side',part:'core',direction:d,power,duration:time-this.start};
  }
}
