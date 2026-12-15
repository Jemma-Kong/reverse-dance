// Wave figures use discrete acoustic attacks. Pitches are fixed for the
// lifetime of each key, string or shaker stroke. Times are audio seconds.
export const rollPreview = [
  {at:0, phase:1, power:.56},
  {at:1.12, phase:2, power:.93},
  {at:2.52, phase:3, power:.74},
];

// Adapt the ascending/descending RH scale in Mozart K.545 I, m.6
// (Breitkopf & Härtel, 1878, p.174). Height shifts the starting degree.
// The measured excursion selects the portion of the octave to traverse.
const mozart = [67,69,71,72,74,76,77,79,77,76,74,72,71,69,67];
const unit = x => Math.max(0,Math.min(1,x));
const arch = notes => notes.concat(notes.slice(0,-1).reverse());
function repeatRange(keys,n) {
  const cycle=arch(keys).slice(0,-1);
  return Array.from({length:n},(_,i)=>cycle[i%cycle.length]);
}

export function waveFigure(kind,tones,{degree=2,height=degree/4,extent=.6}) {
  const h=unit(height), a=unit(extent);
  if (kind==='piano') {
    const offset=Math.round(6*h)+(tones[1]===62 ? 1 : tones[0]===59 ? -1 : 0);
    const key=i=>{
      const n=i+offset;
      return mozart[(n+7)%7]+12*(Math.floor(n/7)-1);
    };
    const steps=2+Math.round(5*a);
    const range=Array.from({length:steps+1},(_,i)=>key(i));
    const lower=range.slice(0,2+Math.round(2*a));
    const upper=range.slice(Math.min(steps-1,Math.ceil(steps*.65)));
    const turn=arch(lower);
    return {
      range,low:repeatRange(lower,5+Math.round(4*a)),
      high:repeatRange(upper,6+Math.round(5*a)),
      hand:arch(range).concat(turn.slice(1)),
    };
  }

  // Bach BWV 846, mm.1–4, Kroll (1866), opening broken chords. Limit
  // the excursion to each recorded instrument's useful register.
  if (kind==='kit') {
    const hits=n=>Array(n).fill(2);
    return {range:hits(3),low:hits(4),high:hits(4+Math.round(3*a)),hand:hits(7+Math.round(4*a))};
  }
  const bass=kind==='bass', bowed=kind==='cello';
  const shift=h<.32 ? -1 : h>.67 ? 1 : 0;
  const pitches=[tones[2]-12,...tones,tones[2]+12];
  // The lower recorded bass strings cover only the first three degrees.
  const start=1+(bass ? Math.min(0,shift) : shift);
  const span=bass ? 1+Math.round(a) : 2+Math.round(2*a);
  const range=pitches.slice(start,start+span+1);
  const [first,second]=range;
  const low=range.slice(0,3), high=range.slice(-3);
  if (bass || bowed) return {
    range,low:[first,second],high:arch(high),hand:arch(range),
  };
  if (kind==='harp') return {
    range,low:range.concat(high),high:high.concat(high,high.slice(0,-1)),
    hand:range.concat(high,range.slice(0,-1).reverse(),arch(low).slice(1)),
  };
  return {range,low:arch(low),high:arch(high),hand:arch(range).concat(arch(low).slice(1))};
}

// A short overlap lets the piano ring between keystrokes. A bowed sample
// needs more time to speak, a mallet or shaker much less.
const articulation={
  piano:   {step:.14, level:.51, hold:.12, tail:.36},
  harp:    {step:.155,level:.48, hold:.17, tail:.48},
  marimba: {step:.205,level:.46, hold:.12, tail:.32},
  cello:   {step:.39, level:.48, hold:.39, tail:.46},
  bass:    {step:.42, level:.45, hold:.3,  tail:.4},
  kit:     {step:.23, level:.41, hold:.09, tail:.16},
};

export function createWave(kind,tones,frame,now,preview,ensemble) {
  return {kind,variant:frame.variant,live:!!frame.variant && !preview,
    tones,degree:frame.degree,ensemble,notes:[],
    phase:0,first:now,stopAt:now,travel:0,index:0};
}

function attack(run,frame,play,pitch,pan,at,strength,final,spacing) {
  const spec=articulation[run.kind];
  const level=spec.level*(.57+.25*frame.power+.34*run.controls.extent)*strength;
  const hold=(run.kind==='cello' ? spacing*.94 : spec.hold)+(final ? spec.hold*.85 : 0);
  const tail=spec.tail*(final ? 1.16 : 1);
  play(pitch,level,Math.max(-.85,Math.min(.85,pan)),at,hold,tail);
  run.notes.push({pitch,at,phase:run.phase});
  run.stopAt=at+hold+tail+.02;
}

// The camera advances the score by observed travel. No next attack is
// queued. A missed frame can skip keys, but it cannot build up a backlog.
function perform(run,frame,figure,pan,now,play) {
  const {phase,travel=0,follow=0,direction=1}=frame;
  const previous=run.notes.at(-1);
  const changed=phase!==run.phase;
  if (changed) run.index=0;
  run.phase=phase;
  const arm=run.variant==='arm';
  const side=run.variant==='side';
  const final=phase===3;
  // On a hand stop the last moving frame already sounded the last key.
  if (arm && final) return;
  const spacing=articulation[run.kind].step*(run.ensemble && run.kind!=='piano' ? 1.16 : 1);
  const since=previous ? now-previous.at : Infinity;
  const distance=travel-run.travel;
  const moved=travel>(run.observed??-1);
  run.observed=travel;
  const stride=spacing*(arm ? .81 : .31);
  if (!changed && (!moved || distance<stride || since<Math.max(.073,spacing*.42))) return;
  if (!changed && phase===1 && run.index>=4) return;
  // A stage boundary gets priority over the preceding ornament.
  if (!final && previous && since<.073) return;
  const {range,low,high}=figure;
  let pitch;
  if (arm) {
    pitch=range[Math.round(unit(frame.position)*(range.length-1))];
    if (pitch===previous?.pitch && run.kind!=='kit' && distance<2*stride) return;
  } else if (final) {
    pitch=range[0];
  } else if (phase===1) {
    pitch=low[run.index%low.length];
  } else if (follow>.14 && run.index>0) {
    // A side roll resolves as the torso crosses back towards the centre.
    // At higher speeds leave more space for the observed final key.
    if (follow>(side ? .74 : .87)-.36*run.controls.speed) return;
    // The chest is retreating while the hips approach. Descend *during*
    // that transfer instead of appending a fixed phrase after confirmation.
    const index=Math.max(1,Math.round((1-unit(follow))*(range.length-1)));
    pitch=range[index];
    if (pitch===previous?.pitch && run.kind!=='kit') return;
  } else {
    pitch=high[run.index%high.length];
    if (pitch===previous?.pitch && high.length>1) pitch=high[(run.index+1)%high.length];
  }
  const strength=final ? .66 : (.67+.33*frame.power)*(run.index%2 ? .91 : 1);
  const sweep=side ? direction*(phase===1 ? -.2 : .5*(1-follow)) : 0;
  attack(run,frame,play,pitch,pan+sweep,now,strength,final,spacing);
  run.index++;
  run.travel=travel;
}

export function advanceWave(run,frame,pan,now,play) {
  const {phase=0,direction=1,extent=.6,height=frame.degree/4,speed=.5}=frame;
  run.controls={height,extent,speed};
  const figure=waveFigure(run.kind,run.tones,frame);
  if (run.live) return perform(run,frame,figure,pan,now,play);

  // Only the manual demo has a tempo selected in advance.
  run.phase=phase;
  const {low,high,range,hand}=figure;
  const down=range.slice(1,-1).reverse();
  const keys=phase===1 ? low : phase===2 ? high.slice(0,Math.max(1,high.length-down.length)).concat(down) :
    phase===3 ? [range[0]] : hand;
  const stretch=frame.scale ?? 1.32-.64*speed;
  const span=phase===1 ? rollPreview[1].at : rollPreview[2].at-rollPreview[1].at;
  const spacing=stretch*(phase && phase!==3 ? span/keys.length : articulation[run.kind].step);
  for (const [i,pitch] of keys.entries()) {
    const t=i/Math.max(1,keys.length-1);
    const curve=phase===1 ? .68+.21*t : phase===2 ? .87+.13*Math.sin(Math.PI*t) :
      phase===3 ? .65 : .73+.25*Math.sin(Math.PI*t);
    const accent=run.kind==='kit' ? (i%2 ? .53 : 1) : (i%4===0 ? 1 : .9);
    const sweep=run.variant==='side' ? direction*(phase===1 ? -.25 : phase===2 ? .49*(1-t) : 0) : 0;
    attack(run,frame,play,pitch,pan+sweep,now+i*spacing,curve*accent,
      i===keys.length-1 && (phase===3 || !phase),spacing);
  }
}
