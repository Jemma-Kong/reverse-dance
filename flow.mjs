// Track a small patch around each visible joint between slower pose inferences.
// Only the previous low-resolution luminance plane is retained.
const joints = [0,11,12,13,14,15,16,23,24,25,26,27,28,31,32];
const radius = 5;
const border = radius + 11;

function patchDistance(a, b, origin, offset, width) {
  let total = 0;
  // Six by six samples, spread over eleven pixels.
  for (let dy=-radius; dy<=radius; dy+=2) {
    const base = origin + dy*width;
    for (let dx=-radius; dx<=radius; dx+=2) {
      const i = base + dx;
      total += Math.abs(a[i] - b[i+offset]);
    }
  }
  return total/36;
}

function follow(previous, next, point, width, height) {
  if (!point || point.visibility < .52) return point;
  const x = Math.round(point.x*width), y = Math.round(point.y*height);
  if (x<border || x>=width-border || y<border || y>=height-border) return point;
  const origin = y*width+x;
  const still = patchDistance(previous,next,origin,0,width);
  if (still < 4) return point;
  let best = still, u = 0, v = 0;
  function search(cx,cy,limit,step) {
    for (let dy=cy-limit;dy<=cy+limit;dy+=step) {
      for (let dx=cx-limit;dx<=cx+limit;dx+=step) {
        const score = patchDistance(previous,next,origin,dy*width+dx,width)
          + .27*(Math.abs(dx)+Math.abs(dy));
        if (score < best) {
          best = score;
          u = dx;
          v = dy;
        }
      }
    }
  }
  search(0,0,9,3);
  search(u,v,2,1);
  if (best > 28 || still-best < Math.max(1.6,still*.15)) return point;
  return {...point, x:point.x+u/width, y:point.y+v/height};
}

export function propagate(previous,next,poses,width,height) {
  return poses.map(pose=>{
    const nextPose = pose.slice();
    for (const i of joints) nextPose[i] = follow(previous,next,pose[i],width,height);
    return nextPose;
  });
}

function center(p) {
  return [(p[11].x+p[12].x)/2,(p[11].y+p[12].y)/2];
}

// A detector result belongs to the capture frame, not the frame on screen now.
// Apply the displacement observed since capture before correcting the live joints.
export function correct(observations, snapshot, current) {
  const used = new Set();
  return observations.map(observation => {
    const [x,y] = center(observation);
    let index = -1;
    let closest = .13;
    for (const [i,reference] of snapshot.entries()) {
      if (used.has(i) || !current[i]) continue;
      const [a,b] = center(reference);
      const delta = Math.hypot(x-a,y-b);
      if (delta < closest) {
        closest = delta;
        index = i;
      }
    }
    if (index < 0) return observation;
    used.add(index);
    const reference = snapshot[index];
    const live = current[index];
    const adjusted = observation.slice();
    for (const j of joints) {
      const before = reference[j], after = live[j], found = observation[j];
      if (Math.min(before.visibility,after.visibility,found.visibility) < .55) continue;
      const error = Math.hypot(found.x-before.x,found.y-before.y);
      if (error > .15) continue;
      const factor = error < .015 ? .38 : .88;
      adjusted[j] = {...found,
        x:after.x + (found.x-before.x)*factor,
        y:after.y + (found.y-before.y)*factor,
      };
    }
    return adjusted;
  });
}

export class JointTracker {
  constructor(video) {
    this.width = 352;
    this.height = Math.max(96,Math.round(this.width*video.videoHeight/video.videoWidth));
    const canvas = document.createElement('canvas');
    canvas.width = this.width;
    canvas.height = this.height;
    this.context = canvas.getContext('2d',{willReadFrequently:true,alpha:false});
    this.poses = [];
    this.lastDetection = -Infinity;
    this.maxAge = 630;
  }

  frame(video, now) {
    const {context, width, height} = this;
    context.drawImage(video,0,0,width,height);
    const rgba = context.getImageData(0,0,width,height).data;
    const grey = new Uint8Array(width*height);
    for (let i=0,j=0; i<grey.length; i++,j+=4) {
      grey[i] = (rgba[j] + 2*rgba[j+1] + rgba[j+2]) >> 2;
    }
    if (now-this.lastDetection > this.maxAge) {
      this.poses = [];
    } else if (this.previous && this.poses.length && now-this.lastFrame <= 240) {
      this.poses = propagate(this.previous,grey,this.poses,width,height);
    }
    this.lastFrame = now;
    this.previous = grey;
    return this.poses;
  }

  detect(poses, snapshot, now) {
    if (Number.isFinite(this.lastDetection)) {
      this.maxAge = Math.min(1250, Math.max(630,(now-this.lastDetection)*1.65));
    }
    this.poses = correct(poses,snapshot,this.poses);
    this.lastDetection = now;
  }
}
