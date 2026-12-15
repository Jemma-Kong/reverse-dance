// Coordinates are relative to the shoulder midpoint, in torso lengths.
// +x is right in the mirrored preview, +y is up. All windows use milliseconds.
const clamp = x => Math.min(1,Math.max(0,x));
const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
const tau = 2*Math.PI;

function loop(path) {
  const end = path.at(-1);
  let left=end.x, right=left, top=end.y, bottom=top;
  for (let i=path.length-2; i>=0; i--) {
    const p = path[i];
    left = Math.min(left,p.x); right = Math.max(right,p.x);
    top = Math.max(top,p.y); bottom = Math.min(bottom,p.y);
    if (end.t-p.t < 330 || path.length-i < 7) continue;
    const w = right-left, h = top-bottom;
    if (Math.min(w,h) < .39 || Math.min(w,h) < .47*Math.max(w,h)) continue;
    if (Math.hypot((p.x-end.x)/w,(p.y-end.y)/h) > .47) continue;
    // Unwrap the angle around the ellipse. Reject backtracking and paths
    // through its center, including a straight return and a figure eight.
    let turn=0, total=0, last, deviation=0;
    for (let j=i;j<path.length;j++) {
      const x = (2*path[j].x-left-right)/w;
      const y = (2*path[j].y-top-bottom)/h;
      const angle = Math.atan2(y,x);
      const radius = Math.hypot(x,y);
      if (radius < .4) { turn=0; break; }
      deviation += Math.abs(1-radius);
      if (j>i) {
        let diff = angle-last;
        if (diff > Math.PI) diff -= tau;
        if (diff < -Math.PI) diff += tau;
        if (Math.abs(diff)>1.85) { turn=0; break; }
        turn += diff; total += Math.abs(diff);
      }
      last = angle;
    }
    if (Math.abs(turn)>5.27 && Math.abs(turn)>.79*total && deviation/(path.length-i)<.24)
      return {type:'circle',direction:Math.sign(turn),power:clamp(.25+.48*(w+h))};
  }
}

// Find a rise, fall and second rise (or the inverse), ignoring small tremors.
function oscillation(points,axis,threshold) {
  let high=points[0][axis], low=high, sign=0, turns=0;
  for (const p of points) {
    const v=p[axis];
    if (sign>=0 && high-v>=threshold) {
      if (sign) turns++;
      sign=-1; low=v;
    } else if (sign<=0 && v-low>=threshold) {
      if (sign) turns++;
      sign=1; high=v;
    }
    high=Math.max(v,high); low=Math.min(v,low);
  }
  return turns>=2 ? sign : 0;
}

function undulation(points) {
  const end = points.at(-1);
  const path = points.filter(p=>end.t-p.t<=2400);
  const start = path[0];
  if (path.length<6 || end.t-start.t<300) return;
  let left=start.x, right=left, bottom=start.y, top=bottom, travel=0, length=0;
  for (let i=1;i<path.length;i++) {
    const p=path[i];
    left=Math.min(left,p.x); right=Math.max(right,p.x);
    bottom=Math.min(bottom,p.y); top=Math.max(top,p.y);
    travel+=Math.abs(p.x-path[i-1].x);
    length+=distance(p,path[i-1]);
  }
  const w=right-left, h=top-bottom;
  // A travelling vertical wave, or a repeated lateral wave at shoulder level.
  const vertical = w>.33 && h>.23 && Math.abs(end.x-start.x)>.55*travel
    && oscillation(path,'y',.165);
  const horizontal = w>.4 && h<w*.61 && oscillation(path,'x',.27);
  // Also accept an arm ripple where the elbow crests before the wrist.
  let ripple = false;
  if (w<.35 && end.elbow != null && end.y>-.24) {
    const recent=path.filter(p=>end.t-p.t<=1250 && p.elbow!=null);
    const peak=recent.reduce((a,b)=>a.elbow>b.elbow?a:b);
    const delay=end.t-peak.t;
    ripple=delay>=75 && delay<760 && peak.elbow-end.elbow>.13 && end.y-peak.y>.23 &&
      recent.some(p=>p.t<peak.t && peak.elbow-p.elbow>.17);
  }
  if (vertical || horizontal || ripple) return {
    type:'wave',direction:vertical || horizontal || 1,power:clamp(.35+.58*Math.max(w,h)),
    height:clamp(((top+bottom)/2+.55)/1.45),
    extent:clamp((Math.hypot(w,h)-.28)/1.1),
    speed:clamp((length*1000/(end.t-start.t)-.45)/2.8),
    duration:end.t-start.t, axis:horizontal?'x':'y',
    low:horizontal?left:bottom, high:horizontal?right:top,
  };
}

function flick(points,stop,reversed=false) {
  // Require both a fast, nearly straight stroke and a visible brake. A lift
  // alone selects pitch, a solitary jump in the landmarks is not a stroke.
  const end=points.at(-1);
  if ((!reversed && stop-end.t<74) || stop-end.t>245) return;
  let length=0;
  for (let i=points.length-2; i>=0; i--) {
    const start=points[i], dt=end.t-(start.held ?? start.t);
    if (dt>290) break;
    length+=distance(start,points[i+1]);
    if (dt<46) continue;
    const dx=end.x-start.x, d=distance(start,end);
    const speed=d*1000/dt;
    // At low rates the entire stroke may fit between two observations. In
    // that case insist on a longer stroke, a stable start and a held finish.
    if (points.length-i===2 && (reversed || !(dt>=100 && start.held && d>.6 && stop-end.t>=95))) continue;
    const sparse = points.length-i===3 && dt>205 && d>.7 && stop-end.t>=95;
    if (Math.abs(dx)<.35 || Math.abs(dx)<.62*d || d<.46 || d<length*.95 || speed<(sparse ? 2.8 : 3.23)) continue;
    // Do not accent a fast return along the path we just traversed.
    for (let j=i-1;j>=0 && end.t-points[j].t<880;j--) {
      if (distance(end,points[j])<.48*d) return;
    }
    return {type:'flick',direction:Math.sign(dx),power:clamp(speed/6)};
  }
}

function rebound(path) {
  if (path.length<4) return;
  const [a,b,c]=path.slice(-3);
  if ((b.x-a.x)*(c.x-b.x)>=0 || Math.abs(c.x-b.x)<.05 || c.t-b.t>165) return;
  return flick(path.slice(0,-1),c.t,true);
}

export class HandPath {
  constructor() { this.reset(); }

  reset() {
    this.path=[];
    this.waveFrame=null;
    this.last=-Infinity;
    this.until=-Infinity;
  }

  follow(point,t,result) {
    const prev=this.waveFrame;
    if (!result && !prev) return;
    if (!result && prev.phase===3) {
      this.waveFrame=null;
      return;
    }
    const frame=result ? {...result,variant:'arm',part:'arm',phase:2,started:t,
      travel:0,moved:t,anchor:point} : {...prev};
    const d=distance(frame.anchor,point);
    if (d>.034) {
      const speed=clamp((d*1000/Math.max(16,t-frame.moved)-.35)/2.8);
      frame.speed+=.45*(speed-frame.speed);
      frame.travel+=Math.min(.42,d);
      frame.anchor=point;
      frame.moved=t;
    }
    if (t-frame.moved>180) frame.phase=3;
    const v=point[frame.axis];
    frame.low=Math.min(v,frame.low);
    frame.high=Math.max(v,frame.high);
    frame.position=clamp((v-frame.low)/Math.max(.17,frame.high-frame.low));
    frame.extent=Math.max(frame.extent,clamp((frame.high-frame.low-.18)/.86));
    this.waveFrame=frame;
  }

  update(point,t) {
    if (!point || !Number.isFinite(point.x+point.y) || point.y<-.93) {
      this.reset();
      return null;
    }
    if (t<=this.last) return null;
    const frameGap = t-this.last;
    if (frameGap>265) this.reset();
    this.last=t;
    const path=this.path;
    const previous=path.at(-1);
    // Abrupt corrections after a missed pose must not sound like a fling.
    if (previous && distance(previous,point)>Math.min(1.15,.28+.006*frameGap)) {
      path.length=0;
      this.waveFrame=null;
    }
    while (path.length && t-path[0].t>2550) path.shift();
    const moving=!path.length || distance(path.at(-1),point)>.053;
    if (moving) {
      // Retain a stationary starting point at the time motion actually began.
      if (path.length && t-previous.t>275 && (path.length<3 || t-previous.t>900))
        path.splice(0,path.length,{...previous,t:previous.held ?? previous.t});
      path.push({...point,t});
    } else if (t-previous.t>=65) previous.held=t;
    this.follow(point,t);
    if (path.length<2 || t<this.until || point.y<-.53) return null;
    const result=moving ? loop(path) || undulation(path) || rebound(path) : flick(path,t);
    if (!result) return null;
    this.until=t+({circle:330,wave:410,flick:550})[result.type];
    path.splice(0,path.length,path.at(-1));
    const degree=Math.min(4,Math.max(0,Math.floor((point.y+.48)/.32)));
    const action={...result,degree};
    if (result.type==='wave') this.follow(point,t,action);
    else this.waveFrame=null;
    return action;
  }
}
