// Positive depth means towards the dancer's front, accounting for camera
// mirroring and a small turn of the shoulders. Units are torso lengths.
export function wristSample(pose, side, visible) {
  const {points:p,aspect,scale}=pose;
  const shoulder=p[11+side], elbow=p[13+side], wrist=p[15+side];
  const usable=q=>visible(q) && Number.isFinite(q.z);
  if (![p[11],p[12],wrist].every(usable)) return null;
  const dx=p[11].x-p[12].x, dz=p[11].z-p[12].z;
  const span=Math.hypot(dx,dz);
  if (span*aspect<scale*.25 || Math.abs(dx)<.3*span) return null;
  const forward=(a,b)=>((a.x-b.x)*Math.sign(dx)*dz-(a.z-b.z)*Math.abs(dx))*aspect/(span*scale);
  const fingers=[p[17+side],p[19+side],p[21+side]].filter(usable);
  const tips=fingers.map(q=>forward(q,wrist)).sort((a,b)=>a-b);
  // Use a local hand measurement for a bent wrist, and the forearm
  // separately so an arm extension also works with hidden fingertips.
  const palm=tips.length>=2 ? (tips.length===3 ? tips[1] : (tips[0]+tips[1])/2) : null;
  const relative=usable(elbow) ? forward(wrist,elbow) : null;
  if (relative===null && palm===null) return null;
  return {palm,relative,reach:forward(wrist,shoulder),elbow:usable(elbow) ?
    [(elbow.x-shoulder.x)*aspect/scale,(elbow.y-shoulder.y)/scale,forward(elbow,shoulder)] : null,
    x:(wrist.x-shoulder.x)*aspect/scale,y:(shoulder.y-wrist.y)/scale};
}

export class WristFlick {
  constructor(){ this.reset(); }
  reset(){
    this.samples=[];
    this.until=-Infinity;
    this.last=-Infinity;
    this.recovery=null;
    this.noise={palm:0,relative:0};
  }
  update(sample,time,sensitivity=1) {
    // The optical-flow frames have updated x/y but *old* depth. Only
    // fresh model samples may be used for a speed or a reversal.
    if (!Number.isFinite(time) || time<=this.last) return null;
    const gap=time-this.last;
    this.last=time;
    const h=this.samples;
    if (!sample || sample.y<-.85) {
      h.length=0;
      return null;
    }
    if (gap>230) {
      h.length=0;
      this.noise={palm:0,relative:0};
    }
    const current={...sample,t:time};
    // Learn rest jitter from small reversing changes, not smooth bends.
    const prev=h.at(-1),older=h.at(-2);
    if(older && Math.hypot(current.x-older.x,current.y-older.y)<.085) {
      for(const k of ['palm','relative']) {
        if([current,prev,older].some(p=>p[k]==null)) continue;
        const d=current[k]-prev[k],last=prev[k]-older[k];
        if(d*last<=0 && Math.abs(d)<(k==='palm' ? .067 : .14))
          this.noise[k]+=.15*(Math.abs(d)-this.noise[k]);
      }
    }
    h.push(current);
    while (h.length && time-h[0].t>530) h.shift();
    if (time<this.until || h.length<3) return null;
    const end=h.at(-2);
    const brake=time-end.t;
    for (const key of ['palm','relative']) {
      const bend=key==='palm';
      if (end[key]===null || current[key]===null) continue;
      const min=Math.max((bend ? .058 : .15)/sensitivity,2.9*this.noise[key]);
      let length=0;
      for (let i=h.length-3;i>=0;i--) {
        const a=h[i],dt=end.t-a.t;
        if (dt>295 || a[key]===null) break;
        length+=Math.abs(h[i+1][key]-a[key]);
        const delta=end[key]-a[key],dir=Math.sign(delta),d=Math.abs(delta);
        const speed=d*1000/dt;
        // At 8–10 fps the peak can fall between observations. Admit a
        // lower average speed only if a substantial return is already visible.
        const returning=brake>=95 && (current[key]-end[key])*dir < -.3*d;
        const minimumSpeed=(bend ? (returning ? .32 : .38) : (returning ? .79 : .93))/sensitivity;
        if (dt<50 || d<min || speed<minimumSpeed || d<length*.83) continue;
        // A lone bad detection can also look like the *start* of a reverse stroke.
        if (i>0 && h[i-1][key]!=null && (a[key]-h[i-1][key])*dir<-.8*d &&
            Math.abs(end[key]-h[i-1][key])<min*.5) continue;
        // Do not turn a single outlying z reading into a flick. At low
        // frame rates one observed jump needs a held start AND finish.
        const after=(current[key]-end[key])*dir;
        if (after*1000/brake>speed*.48 || after<-.9*d) continue;
        if (i===h.length-3 && (dt<85 || i===0 || h[i-1][key]===null ||
            Math.abs(a[key]-h[i-1][key])>.25*d || Math.abs(after)>.52*d)) continue;
        const intermediate=h.slice(i+1,-2);
        if (intermediate.length && !intermediate.some(v=>{
          const progress=(v[key]-a[key])/delta;
          return progress>.1 && progress<.9;
        })) continue;
        const xy=Math.hypot(end.x-a.x,end.y-a.y);
        if (bend) {
          if (xy>Math.max(.31,d*3.6) || Math.abs(end.palm)>.46 || Math.abs(a.palm)>.46) continue;
        } else {
          if ((end.reach-a.reach)*dir<.12 || xy>Math.min(.3,1.1*d)) continue;
          if(a.elbow && end.elbow &&
            Math.hypot(...a.elbow.map((v,j)=>v-end.elbow[j]))>Math.min(.21,d*.73)) continue;
          // A long sideways sweep can shorten the projected forearm at
          // its turning point. Check the approach as well as the brake.
          const approach=h.find(q=>end.t-q.t<=260);
          if(approach && Math.hypot(end.x-approach.x,end.y-approach.y)>.4) continue;
        }
        // A rebound toward the starting point is the end of this stroke.
        const prev=this.recovery;
        if (prev && time-prev.at<670 && prev.dir===-dir && prev.start[key]!=null &&
            Math.abs(end[key]-prev.start[key])<Math.max(min*.85,bend ? .07 : .13)) continue;
        this.until=time+290;
        this.recovery={at:time,start:a,dir};
        h.splice(0,h.length,current);
        return {type:'flick',axis:'depth',direction:dir,part:'arm',
          power:Math.min(1,.24+speed/(bend ? 1.55 : 3.7)),
          degree:Math.max(0,Math.min(4,Math.floor((end.y+.48)/.32)))};
      }
    }
    return null;
  }
}
