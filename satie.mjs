// Erik Satie, Première Gymnopédie (1888), opening accompaniment and
// first melody, mm.1–9. The dancer controls timing, register, dynamics
// and which part of the written material is repeated. No autonomous clock.
export const satie = [
  {name:'Gmaj7', tones:[55,59,62,66,71], strings:[55,62,66]},
  {name:'Dmaj7', tones:[57,61,62,66,69], strings:[50,57,66]},
];
// Melody reduced by one octave, including the long A at the end.
const theme=[66,69,67,66,61,59,61,62,57];
const limit=(n,a,b)=>Math.max(a,Math.min(b,n));
const unit=n=>limit(n,0,1);
const register={piano:[52,78],harp:[51,77],cello:[57,80],marimba:[59,82],bass:[56,70]};

function fold(kind,pitch) {
  const [lo,hi]=register[kind];
  while(pitch<lo) pitch+=12;
  while(pitch>hi) pitch-=12;
  return pitch;
}

// Reduce a chord into the range of this instrument, with no octave skips
// at the ends of its sample bank. Bass and cello transpose in Orchestra.
export function keysFor(kind,bar) {
  if(kind==='kit') return [0,1,2];
  const [lo,hi]=register[kind];
  const keys=Array.from({length:hi-lo+1},(_,i)=>i+lo)
    .filter(p=>bar.tones.some(n=>n%12===p%12));
  const offset=limit(keys.indexOf(bar.tones[2])-2,0,Math.max(0,keys.length-5));
  return Array.from({length:5},(_,i)=>keys[Math.min(keys.length-1,i+offset)]);
}

const slow=kind=>kind==='bass' || kind==='cello';
const stepTime={piano:.19,harp:.21,marimba:.245,cello:.355,bass:.41,kit:.29};

// Diatonic transposition of the printed phrase within the score's key.
// The shoulder level establishes a register. Use hysteresis during a roll
// so a noisy band boundary cannot transpose two successive attacks.
function melodicPitch(run,n,height) {
  const scale=[62,64,66,67,69,71,73];
  const position=(unit(height)-.5)*6;
  if(run.shift==null || Math.abs(position-run.shift)>.83) run.shift=Math.round(position);
  const degree=scale.findIndex(p=>p%12===n%12)+run.shift;
  const pitch=scale[(degree+7)%7]+12*(Math.floor((n-62)/12)+Math.floor(degree/7));
  return fold(run.kind,pitch);
}

export function readSatie(run,frame,pan,now,play) {
  const {kind,variant,ensemble}=run;
  const arm=variant==='arm' || !variant;
  const kit=kind==='kit';
  const {height=.5,extent=.6,speed=.5,follow=0,direction=1,power=.6}=frame;
  const lead=!kit && !run.support && kind!=='bass';
  const keys=keysFor(kind,run.bar);
  const phase=frame.phase ?? 2;
  const end=phase===3;
  const travel=frame.travel ?? 0;
  const changed=run.phase!==phase;
  const prev=run.notes.at(-1), elapsed=now-(prev?.at ?? -Infinity);
  const step=stepTime[kind]*(1.31-.56*unit(speed))*(run.support ? 1.35 : ensemble ? 1.08 : 1);
  const stride=(arm ? .155 : .078)*(slow(kind) ? 1.6 : 1)*(run.support ? 1.55 : 1);
  const moving=travel>(run.seen ?? -1);
  run.seen=travel;
  run.phase=phase;
  if(end && arm) return;
  if(!changed && (!moving || travel-run.travel<stride || elapsed<step)) return;
  if(!end && elapsed<Math.max(.095,.46*step)) return;
  // Do not squeeze another ornament between a braking hip and its arrival.
  if(!arm && !changed && follow>.89-.47*speed) return;

  // One head pickup, then the chest takes the melody. A pause holds
  // the previous sound. Only measured travel can advance an inner note.
  if(!changed && phase===1) return;
  const index=limit(Math.round(unit(height)*2),0,2);
  const span=1+Math.round(unit(extent)*2);
  // Alternate the opening turn with the lower answer as the written
  // harmonies change. Side waves use the answer on the opposite bar.
  const answer=(run.bar===satie[1]) !== (variant==='side');
  let pitch;
  if(kit) pitch=end ? 0 : phase===1 ? 2 : 1;
  else if(arm) {
    const k=unit(frame.position ?? .5);
    pitch=keys[Math.min(4,index+Math.round(k*span))];
  } else if(end) {
    const resolution=answer ? theme[8]+(kind==='marimba' || height>.6 ? 12 : 0) :
      height<.34 && kind!=='marimba' ? 57 : height>.74 ? 69 : theme[7];
    pitch=lead ? fold(kind,resolution) : keys[0];
  } else if(!lead) {
    pitch=keys[phase===1 ? index : Math.min(4,index+Math.round((1-unit(follow))*span))];
  } else if(answer) {
    // The second turn begins on B and opens toward D.
    const entry=height>.6 || kind==='marimba' ? 12 : 0;
    // Retrace the score's lower turn only while the torso returns.
    const cursor=phase===1 ? 5 : changed ? 6 :
      follow>.55 && extent>.5 ? 5 : follow>.27 ? 6 : 7;
    pitch=melodicPitch(run,theme[cursor]+entry,.5+(height-.5)*.42);
  } else {
    // Small gestures take the first turn of the phrase. Broad chest
    // movements reveal the longer descent and the second turn.
    const turn=extent<.38 ? 3 : extent<.71 ? 5 : 6;
    if(phase===1) run.cursor=0;
    else if(changed) run.cursor=1;
    else run.cursor=Math.min(turn,Math.max((run.cursor??0)+1,1+Math.round(unit(follow)*4)));
    pitch=melodicPitch(run,theme[run.cursor],height);
    // Keep upward octave shifts inside a connected register.
    if(prev && Math.abs(prev.pitch-pitch)>8) {
      const closer=fold(kind,pitch+12*Math.sign(prev.pitch-pitch));
      if(Math.abs(closer-prev.pitch)<Math.abs(pitch-prev.pitch)) pitch=closer;
    }
  }
  if(prev && (pitch===prev.pitch || (end && elapsed<.075))) return;
  const soft=run.support ? .67 : ensemble ? .88 : 1;
  const level=soft*(.26+.09*power+.1*extent+.065*speed)*
    (end ? .81 : phase===1 ? .72 : 1)*(kit ? .72 : 1);
  const sweep=(variant==='side' ? direction*(phase===1 ? -.12 : end ? 0 : .28*(1-follow)) :
    arm ? ((frame.position??.5)-.5)*.34 : 0);
  const hold=kit ? .09 : slow(kind) ? step+.10 : .17+.16*(1-speed);
  const tail=kit ? .15 : (end ? 1.43 : slow(kind) ? .69 : .96);
  play(pitch,level,limit(pan+sweep,-.68,.68),now,hold,tail);
  run.notes.push({pitch,phase,at:now});
  if(run.notes.length>48) run.notes.shift();
  run.travel=travel;
  run.stopAt=now+hold+tail+.02;
}

// The audition sends the same engine a sample of joint progression.
// It never runs in camera mode or for a dragged wrist.
export function audition(run,frame,pan,now,play) {
  const arm=!frame.variant;
  const speed=frame.speed??.5;
  const duration=(slow(run.kind) ? 3.95 : 2.85)*(1.39-.78*speed);
  for(let i=0;i<=60;i++) {
    const u=i/60;
    const phase=i===60 ? 3 : arm || u>=.23 ? 2 : 1;
    const motion={...frame,phase,position:.5-.5*Math.cos(u*3*Math.PI),
      follow:unit((u-.53)/.47),travel:u*(arm ? 2.8 : 1.03)};
    readSatie(run,motion,pan,now+u*duration,play);
  }
}
