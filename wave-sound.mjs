// Sustain a single recorded note without repeating its attack. Only the Wave
// articulation uses this copy. Ordinary notes retain the original decay.
const cache = new WeakMap();
const clamp = (x,lo,hi) => Math.min(hi,Math.max(lo,x));

export function waveLoop(context,buffer,kind,root) {
  if (cache.has(buffer)) return cache.get(buffer);
  const rate = buffer.sampleRate;
  const count = t => Math.round(t*rate);
  const shaker = kind==='kit';
  const [entry,exit,blend] = (shaker ? [.024,.103,.023] :
    kind==='cello' ? [.91,1.92,.14] :
    kind==='bass' ? [.11,.41,.09] :
    kind==='marimba' ? [.095,.34,.07] : [.13,.54,.08]).map(count);
  const input = buffer.getChannelData(0);
  const period = shaker ? 0 : Math.ceil(rate/(440*2**((root-69)/12)));
  const length = exit+period+blend+1;
  // A moving energy estimate brings out the quiet resonance. Bound the
  // compensation to keep low-level recording noise out of the foreground.
  const radius = count(shaker ? .008 : .047);
  const sums = new Float64Array(length+radius+1);
  for (let i=0;i<sums.length-1;i++) sums[i+1]=sums[i]+input[i]*input[i];
  const tone = new Float32Array(length);
  for (let i=0;i<length;i++) {
    const lo=Math.max(0,i-radius), hi=i+radius;
    const rms=Math.sqrt((sums[hi]-sums[lo])/(hi-lo));
    tone[i]=input[i]*clamp((shaker ? .072 : .128)/Math.max(.005,rms),.4,5.2);
  }
  // Search at most one period for the closest phase match at the join.
  let join=exit,best=-Infinity;
  for (let j=exit;j<=exit+period;j++) {
    let cross=0,energy=0;
    for (let i=0;i<blend;i+=4) {
      const a=tone[entry+i], b=tone[j+i];
      cross+=a*b;
      energy+=a*a+b*b;
    }
    const score=2*cross/(energy+1e-9);
    if (score>best) { join=j; best=score; }
  }
  const out=context.createBuffer(1,join+blend,rate);
  const data=out.getChannelData(0);
  data.set(tone.subarray(0,data.length));
  for (let i=0;i<blend;i++) {
    const w=(1-Math.cos(Math.PI*i/(blend-1)))/2;
    const correction=Math.sqrt(1-2*w*(1-w)*(1-Math.max(0,best)));
    data[join+i]=((1-w)*tone[join+i]+w*tone[entry+i])/correction;
  }
  const loop={buffer:out,start:(entry+blend)/rate,end:data.length/rate};
  cache.set(buffer,loop);
  return loop;
}

// Only the hand gesture uses a decaying echo of the original movement.
// Body rolls are driven by pose samples below, never by these scheduled peaks.
export function shapeWave(voice,action,volume,pan,from) {
  const {direction,power,duration=750}=action;
  const kit=voice.kind==='kit';
  const span=clamp(.81*Math.sqrt(duration/750),.75,1.22);
  const start=from ?? voice.started;
  const rate=voice.source.playbackRate, gain=voice.gain.gain;
  const filter=voice.filter.frequency;
  const target=2**((voice.pitch-voice.root)/12);
  const bend=2**(-direction*(kit ? .18 : (.8+.9*power)/12));
  const level=volume*voice.level;
  const low=kit ? 3300 : 980, high=kit ? 8800 : 4800;
  if (from!=null) {
    for (const p of [rate,gain,filter]) p.cancelScheduledValues(start+.0001);
  } else {
    gain.cancelScheduledValues(start);
    gain.setValueAtTime(0,start);
    gain.linearRampToValueAtTime(level*.39,start+.053);
    rate.setValueAtTime(target*bend,start);
    filter.setValueAtTime(low,start);
  }
  const valleys=[];
  for (let i=0;i<3;i++) {
    const crest=start+span*(i+.37), valley=start+span*(i+1);
    const strength=[1,.82,.64][i];
    gain.linearRampToValueAtTime(level*strength,crest);
    gain.linearRampToValueAtTime(level*strength*.31,valley);
    filter.exponentialRampToValueAtTime(high*strength,crest);
    filter.exponentialRampToValueAtTime(low,valley);
    rate.exponentialRampToValueAtTime(target,crest);
    rate.exponentialRampToValueAtTime(i===2 ? target : target*bend**(.65*strength),valley);
    valleys.push(valley);
  }
  voice.wave={valleys:from==null ? valleys : [from,...valleys]};
  return valleys[2];
}

// The nose starts the actual sample, the chest raises it and the hips
// resolve it. Only the preview supplies future frames. Live control never
// predicts a later phase or schedules a second note.
export function shapeRoll(voice,frame,pan,at) {
  const {phase,variant,direction,power,follow}=frame;
  const side=variant==='side', kit=voice.kind==='kit';
  const base=2**((voice.pitch-voice.root)/12);
  const lift=phase===2 ? (.48+.52*power)*(1-.52*follow) : 0;
  const level=phase===1 ? .14+.16*power : phase===2 ? .36+.24*power : .29;
  const glide=phase===3 ? .115 : .052;
  const set=(param,value,smoothing)=>{
    if (!param) return;
    param.cancelScheduledValues(at);
    param.setTargetAtTime(value,at,smoothing);
  };
  set(voice.source.playbackRate,base*2**((side ? .7 : 2.65)*lift/12),glide);
  set(voice.gain.gain,voice.level*level*(voice.kind==='cello' ? .85 : 1),.047);
  set(voice.filter.frequency,(kit ? 3900 : 1250)+lift*5200,glide);
  const sweep=phase===1 ? -.32 : phase===2 ? .69-.21*follow : 0;
  set(voice.position.pan,clamp(pan+(side ? direction*sweep : 0),-.85,.85),.085);
}

export const rollPreview = [
  {at:0, phase:1, power:.65, follow:0},
  {at:.49, phase:2, power:.38, follow:0},
  {at:.76, phase:2, power:1, follow:0},
  {at:1.16, phase:2, power:.9, follow:.35},
  {at:1.38, phase:3, power:.7, follow:1},
];
