import { edges, visible } from './motion.mjs';

export const colors = ['#ffcb89','#bbabff','#8be6e2','#ffa69c','#9ae4bc','#d7d5ff'];
const palette = ['#84ded5','#9ed1ff','#bca7ff','#f0abcc','#ffcd8e'];
const keyNames = ['A','S','D','F','G'];
const levelY = degree => .834 - degree*.112;
const tau = 2 * Math.PI;

export class Stage {
  constructor(ui) {
    this.ui = ui;
    this.ctx = ui.strings.getContext('2d');
    this.dynamic = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.highlights = new Map();
    this.trails = new Map();
    this.keys = keyNames.map((key, degree) => {
      const el = document.createElement('kbd');
      el.textContent = key;
      el.style.top = levelY(degree)*100 + '%';
      el.style.setProperty('--tint', palette[degree]);
      ui.pitchKeys.append(el);
      return el;
    });
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => this.resize()).observe(ui.surface);
    else window.addEventListener('resize', () => this.resize());
    this.resize();
    this.showCamera(false);
  }

  // Redraw the strings on interaction only. A software renderer otherwise
  // spends time compositing the full canvas even when nobody is playing.
  invalidate() {
    if (this.camera || this.queued) return;
    this.queued = true;
    requestAnimationFrame(time => {
      this.queued = false;
      if (!this.camera) this.drawStrings(time);
    });
  }

  resize() {
    const rect = this.ui.surface.getBoundingClientRect();
    const scale = Math.min(devicePixelRatio, 1.5);
    if (this.width===rect.width && this.height===rect.height && this.scale===scale) return;
    this.scale = scale;
    this.width = rect.width;
    this.height = rect.height;
    this.ui.strings.width = Math.round(rect.width * scale);
    this.ui.strings.height = Math.round(rect.height * scale);
    this.ctx.setTransform(scale,0,0,scale,0,0);
    this.invalidate();
  }

  showCamera(enabled) {
    this.trails.clear();
    this.camera = enabled;
    this.showInstrument(this.drums);
    this.ui.surface.classList.toggle('camera', enabled);
    this.ui.cameraFeed.hidden = !enabled;
    this.ui.intro.hidden = this.ui.pitchKeys.hidden = enabled;
    this.ui.strings.style.cursor = enabled ? 'default' : 'crosshair';
    this.ui.strings.style.touchAction = enabled ? 'auto' : 'none';
    this.ctx.clearRect(0,0,this.width,this.height);
    this.invalidate();
  }

  showInstrument(drums) {
    this.drums = drums;
    const showPads = drums && !this.camera;
    this.ui.surface.classList.toggle('drums', showPads);
    this.ui.drumPads.hidden = !showPads;
    this.ui.introTitle.textContent = drums ? '用身体，带动节奏' : '用身体，弹出第一声';
    this.ui.introText.textContent = drums ? '点下方试音，或左右手轮流抬到肩高' : '按住琴弦画波浪、画圈，或用 A S D F G 试奏';
  }

  highlight(id, degree) {
    if (degree === null) this.highlights.delete(id);
    else this.highlights.set(id, degree);
    for (const [i, key] of this.keys.entries()) {
      key.classList.toggle('on', Array.from(this.highlights.values()).includes(i));
    }
    this.invalidate();
  }

  pointer(event) {
    const rect = this.ui.strings.getBoundingClientRect();
    return {x:(event.clientX-rect.left-rect.width/2)*2.1/rect.height,
      y:(.65-(event.clientY-rect.top)/rect.height)*2.1};
  }

  gesture(event) {
    const rect = this.ui.strings.getBoundingClientRect();
    const x = Math.max(0,Math.min(1,(event.clientX-rect.left)/rect.width));
    const y = (event.clientY-rect.top)/rect.height;
    const time = this.dynamic && Number.isFinite(this.lastDraw) ? this.lastDraw * .00044 : 0;
    let best = Infinity;
    let degree = 0;
    for (let i=0; i<5; i++) {
      const gap = Math.abs(y - this.wave(x, i, time, 0));
      if (gap < best) {
        best = gap;
        degree = i;
      }
    }
    return {degree, force:.22+.76*x, openness:x};
  }

  wave(x, degree, time, offset) {
    const bulge = Math.sin(Math.PI*x);
    const bend = Math.sin(tau*x + degree*.62 + time) * .054
      + Math.sin(2*tau*x - time*.8 + degree*.71) * .023;
    return levelY(degree) + bulge*(bend + offset*Math.cos(x*tau + time + degree*.36));
  }

  drawStrings(now) {
    const c = this.ctx, w = this.width, h = this.height;
    if (!w || !h) return;
    this.lastDraw = now;
    const time = this.dynamic ? now*.00044 : 0;
    const wash = c.createRadialGradient(w*.59,h*.7,0,w*.55,h*.69,Math.max(w,h)*.71);
    wash.addColorStop(0,'#2e2542');
    wash.addColorStop(.55,'#1b192e');
    wash.addColorStop(1,'#11131c');
    c.fillStyle = wash;
    c.fillRect(0,0,w,h);
    for (let i=0;i<92;i++) {
      const x = ((i*67.391)%97)/97;
      const y = ((i*i*37.45)%113)/113;
      c.fillStyle = 'rgba(224,215,255,'+(.1+.06*Math.sin(time+i))+')';
      c.fillRect(x*w,y*h,1.2,1.2);
    }

    c.globalCompositeOperation = 'lighter';
    for (const [degree, color] of palette.entries()) {
      const active = this.keys[degree].classList.contains('on');
      c.strokeStyle = color;
      for (let i=-9;i<=9;i+=3) {
        const center = i===0;
        c.globalAlpha = center ? (active ? .98 : .73) : (active ? .23 : .14)*(1-Math.abs(i)/14);
        c.lineWidth = center ? (active?3:1.45) : .9;
        c.beginPath();
        for (let j=0;j<=120;j++) {
          const x = j/120;
          const y = this.wave(x,degree,time,i*.006);
          c.lineTo(x*w,y*h);
        }
        c.stroke();
      }
      const x = .52 + .32*Math.sin(time*.68+degree*1.4);
      const y = this.wave(x,degree,time,0);
      c.globalAlpha = active ? 1 : .72;
      c.shadowColor = color;
      c.shadowBlur = active ? 25 : 9;
      c.fillStyle = color;
      c.beginPath();
      c.arc(x*w,y*h,active?6.4:3.1,0,tau);
      c.fill();
      c.shadowBlur = 0;
    }
    c.globalCompositeOperation = 'source-over';
    c.globalAlpha = 1;
  }

  drawWrist(id, joint, point, x, y, now) {
    const key = id*2+joint-15;
    const points = this.trails.get(key) || [];
    const previous = points.at(-1);
    if (!visible(point) || (previous && (now-previous.time>180 ||
        Math.hypot(previous.x-point.x,previous.y-point.y)>.38))) points.length=0;
    if (!visible(point)) return;
    points.push({x:point.x,y:point.y,time:now});
    while (now-points[0].time>390) points.shift();
    this.trails.set(key,points);
    const c = this.ctx;
    c.save();
    for (let i=1;i<points.length;i++) {
      const strength = 1-(now-points[i].time)/400;
      c.globalAlpha = strength*.78;
      c.lineWidth = 1+3*strength;
      c.beginPath();
      c.moveTo(x(points[i-1]),y(points[i-1]));
      c.lineTo(x(points[i]),y(points[i]));
      c.stroke();
    }
    c.restore();
  }

  drawPoses(poses, ids, instruments, guideDuo = false) {
    const {width, height, ctx:c} = this;
    const video = this.ui.cameraFeed;
    const scale = Math.min(width/video.videoWidth, height/video.videoHeight);
    const w = video.videoWidth*scale, h = video.videoHeight*scale;
    const x = p => width/2 + (.5-p.x)*w;
    const y = p => height/2 + (p.y-.5)*h;
    const now = performance.now();
    c.clearRect(0,0,width,height);
    c.lineCap = 'round';
    c.lineWidth = 2;
    if (guideDuo) {
      c.save();
      c.setLineDash([6,8]);
      c.strokeStyle = '#ffffff9e';
      c.beginPath();
      c.moveTo(width/2,height/2-h*.35);
      c.lineTo(width/2,height/2+h*.35);
      c.stroke();
      c.font = '600 13px system-ui';
      c.textAlign = 'center';
      for (const side of [0,1]) {
        if (ids.includes(side)) continue;
        const label = '舞者 '+(side+1)+' · '+instruments[side];
        const cx = width/2 + (side ? .25 : -.25)*w;
        const size = c.measureText(label).width+24;
        c.fillStyle = '#12131be0';
        c.beginPath();
        c.roundRect(cx-size/2,height/2-16,size,32,12);
        c.fill();
        c.fillStyle = colors[side];
        c.fillText(label,cx,height/2+5);
      }
      c.restore();
    }
    for (const [i, pose] of poses.entries()) {
      const id = ids[i];
      if (id === undefined || id < 0) continue;
      const color = colors[id];
      const p = pose.points;
      c.strokeStyle = color;
      if (this.dynamic) {
        for (const joint of [15,16]) this.drawWrist(id,joint,p[joint],x,y,now);
      }
      c.globalAlpha = .72;
      c.beginPath();
      for (const [a,b] of edges) {
        if (!visible(p[a]) || !visible(p[b])) continue;
        c.moveTo(x(p[a]),y(p[a]));
        c.lineTo(x(p[b]),y(p[b]));
      }
      c.stroke();
      c.globalAlpha = 1;
      c.fillStyle = color;
      for (const n of [0,11,12,15,16,23,24,27,28]) {
        if (!visible(p[n])) continue;
        c.beginPath();
        c.arc(x(p[n]), y(p[n]), n===15||n===16 ? 5 : 3, 0, tau);
        c.fill();
      }
      const label = (id+1)+' · '+instruments[id];
      c.font = 'bold 13px system-ui';
      const size = c.measureText(label).width + 18;
      const left = Math.max(3, Math.min(width-size-3, x(pose.shoulders)-size/2));
      const top = Math.max(3, y(pose.shoulders)-.64*pose.scale*h-25);
      c.beginPath();
      c.roundRect(left,top,size,23,7);
      c.fill();
      c.fillStyle = '#15131c';
      c.fillText(label,left+9,top+16);
    }
  }
}
