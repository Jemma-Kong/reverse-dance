import {circleScore,circleThreshold} from './circle-model.mjs';
import {sweepScore,sweepThreshold} from './sweep-model.mjs';
// Coordinates are relative to the shoulder midpoint, in torso lengths.
// +x is right in the mirrored preview, +y is up. All windows use milliseconds.
const clamp = x => Math.min(1,Math.max(0,x));
const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
const tau = 2*Math.PI;

// Search short and long arcs independently of the quick accent buffer.
// Project the wrist into its enclosing ellipse, then measure winding,
// backtracking, curvature, shape and sustained height. No future frames.
function loop(path,observe) {
  const end=path.at(-1);
  let left=end.x,right=left,top=end.y,bottom=top,best;
  for(let i=path.length-2;i>=0;i--) {
    const p=path[i],n=path.length-i;
    left=Math.min(left,p.x); right=Math.max(right,p.x);
    top=Math.max(top,p.y); bottom=Math.min(bottom,p.y);
    if(n<7 || end.t-p.t<300) continue;
    const w=right-left,h=top-bottom,size=Math.min(w,h),ratio=size/Math.max(w,h);
    if(size<.32 || ratio<.32 || top<-.12) continue;
    const closure=Math.hypot((end.x-p.x)/w,(end.y-p.y)/h);
    if(closure>.52) continue;
    let turn=0,total=0,dev=0,minR=2,maxStep=0,sharp=0,corners=0,length=0,area=0;
    let last,prevX,prevY,heading;
    for(let j=i;j<path.length;j++) {
      const x=(2*path[j].x-right-left)/w,y=(2*path[j].y-top-bottom)/h;
      const angle=Math.atan2(y,x),r=Math.hypot(x,y);
      minR=Math.min(minR,r);
      dev+=Math.abs(1-r);
      if(j>i) {
        let a=angle-last;
        if(a>Math.PI) a-=tau;
        if(a<-Math.PI) a+=tau;
        turn+=a; total+=Math.abs(a);
        const dx=x-prevX,dy=y-prevY,step=Math.hypot(dx,dy);
        area+=prevX*y-prevY*x;
        maxStep=Math.max(step,maxStep);
        length+=step;
        const dir=Math.atan2(dy,dx);
        if(heading!==undefined) {
          const bend=1-Math.cos(dir-heading);
          sharp=Math.max(sharp,bend);
          corners+=bend*bend;
        }
        heading=dir;
      }
      last=angle; prevX=x; prevY=y;
    }
    const spin=Math.abs(turn);
    if(spin<5.27 || spin>7.4 || spin<.73*total || minR<.22) continue;
    const f=[ratio,closure,spin/total,Math.abs(spin-tau),dev/n,minR,
      maxStep,sharp,corners,Math.abs(area)/tau,length/tau];
    observe?.(f,end.t);
    const score=circleScore(f);
    if(!best || score>best.score) best={type:'circle',direction:Math.sign(turn),
      power:clamp(.25+.48*(w+h)),score};
  }
  if(!observe && best?.score>=circleThreshold) return best;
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

// A lift and the first quick reversal often precede a lateral wave. Look
// backwards over the raised part even if an earlier stroke was accented.
function lateralWave(points,t,observe) {
  const end=points.at(-1);
  if(!end || end.y<-.82 || end.t!==t) return;
  let dy=0,elbows=0,level=0,elbowMotion=0;
  let left=end.x,right=left,low=end.y,high=low,travel=0;
  for(let i=points.length-2;i>=0;i--) {
    const p=points[i],duration=t-p.t;
    if(duration>2050 || p.y<-.86) break;
    left=Math.min(left,p.x); right=Math.max(right,p.x);
    low=Math.min(low,p.y); high=Math.max(high,p.y);
    travel+=Math.abs(p.x-points[i+1].x);
    dy+=Math.abs(p.y-points[i+1].y);
    if(p.elbow!=null && points[i+1].elbow!=null) {
      elbows++;
      level+=p.y-p.elbow;
      elbowMotion+=Math.abs(p.elbow-points[i+1].elbow);
    }
    const w=right-left;
    if(duration<280 || points.length-i<6 || w<.32 || high-low>w*.77 || travel<1.56*w) continue;
    const direction=oscillation(points.slice(i),'x',Math.max(.17,.28*w));
    if(!direction) continue;
    const f=[w,(high-low)/w,travel/w,travel*1000/duration,dy/travel,
      Math.abs(right+left)*.5,(high+low)*.5,elbows ? level/elbows : .35,elbowMotion/travel];
    observe?.(f,t);
    if(observe || sweepScore(f)<sweepThreshold) continue;
    return {type:'wave',direction,power:clamp(.3+.54*w),
      height:clamp(((high+low)*.5+.55)/1.45),extent:clamp((w-.24)/1.12),
      speed:clamp((travel*1000/duration-.45)/2.8),duration,axis:'x',low:left,high:right};
  }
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
  // A travelling vertical wave. Lateral sweeps have their own recognizer.
  const vertical = w>.43 && h>.23 && w>.76*h && bottom>-.7 &&
    Math.abs(end.x-start.x)>.68*travel
    && oscillation(path,'y',.165);
  // Also accept an arm ripple where the elbow crests before the wrist.
  let ripple = false;
  if (w<.35 && end.elbow != null && end.y>-.24) {
    const recent=path.filter(p=>end.t-p.t<=1250 && p.elbow!=null);
    const peak=recent.reduce((a,b)=>a.elbow>b.elbow?a:b);
    const delay=end.t-peak.t;
    ripple=delay>=75 && delay<760 && peak.elbow>-.24 && peak.y>-.62 &&
      peak.elbow-end.elbow>.13 && end.y-peak.y>.31 &&
      recent.some(p=>p.t<peak.t && peak.elbow-p.elbow>.17);
  }
  if (vertical || ripple) return {
    type:'wave',direction:vertical || 1,power:clamp(.35+.58*Math.max(w,h)),
    height:clamp(((top+bottom)/2+.55)/1.45),
    extent:clamp((Math.hypot(w,h)-.28)/1.1),
    speed:clamp((length*1000/(end.t-start.t)-.45)/2.8),
    duration:end.t-start.t, axis:'y',low:bottom,high:top,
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
    this.arc=[];
    this.sweepAfter=-Infinity;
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
    if (t-frame.moved>245) frame.phase=3;
    const v=point[frame.axis];
    frame.low=Math.min(v,frame.low);
    frame.high=Math.max(v,frame.high);
    frame.position=clamp((v-frame.low)/Math.max(.17,frame.high-frame.low));
    frame.extent=Math.max(frame.extent,clamp((frame.high-frame.low-.18)/.86));
    this.waveFrame=frame;
  }

  update(point,t) {
    if (!point || !Number.isFinite(point.x+point.y) || point.y<-1.48) {
      if(t-this.last>145 || point) this.reset();
      return null;
    }
    if (t<=this.last) return null;
    const frameGap = t-this.last;
    if (frameGap>265) this.reset();
    this.last=t;
    const path=this.path;
    const previous=path.at(-1);
    // Abrupt corrections after a missed pose must not sound like a fling.
    if (previous && distance(previous,point)>Math.min(1.36,.33+.008*frameGap)) {
      path.length=0;
      this.arc.length=0;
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
    const arc=this.arc;
    while(arc.length && t-arc[0].t>3100) arc.shift();
    let circle;
    if(!arc.length || (t-arc.at(-1).t>=27 && distance(point,arc.at(-1))>.061)) {
      arc.push({...point,t});
      if(arc.length>=7) circle=loop(arc,this.observeCircle);
    }
    const sweep=!circle && !this.waveFrame && t>=this.sweepAfter && lateralWave(arc,t,this.observeSweep);
    if (!circle && !sweep && (path.length<2 || t<this.until || point.y<-.53)) return null;
    const result=circle || sweep || (moving ? undulation(path) || rebound(path) : flick(path,t));
    if (!result) return null;
    if(circle) arc.splice(0,arc.length-1);
    this.until=t+({circle:330,wave:410,flick:550})[result.type];
    path.splice(0,path.length,path.at(-1));
    const degree=Math.min(4,Math.max(0,Math.floor((point.y+.48)/.32)));
    const action={...result,degree};
    if (result.type==='wave') {
      this.sweepAfter=t+920;
      this.follow(point,t,action);
    }
    else this.waveFrame=null;
    return action;
  }
}
