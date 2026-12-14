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

export function waveFigure(kind,tones,{degree=2,height=degree/4,extent=.6,speed=.5}) {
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
      low:repeatRange(lower,5+Math.round(4*a)),
      high:repeatRange(upper,6+Math.round(5*a)),
      hand:arch(range).concat(turn.slice(1)),
      fall(last) {
        // Descend from the last *audible* note, then play a smaller
        // portion of the same scale. Never jump to an unplayed summit.
        const down=range.filter(p=>p<last).reverse();
        const finish=down.length ? down : [range[0]];
        let width=Math.min(range.length,2+Math.round(2*a+speed));
        while (finish.length<Math.round(6+2*a+2*speed)) {
          finish.push(...arch(range.slice(0,width)).slice(1));
          width=Math.max(2,width-1);
        }
        return finish;
      },
    };
  }

  // Bach BWV 846, mm.1–4, Kroll (1866), opening broken chords. Limit
  // the excursion to each recorded instrument's useful register.
  if (kind==='kit') {
    const hits=n=>Array(n).fill(2);
    return {low:hits(4),high:hits(4+Math.round(3*a)),hand:hits(7+Math.round(4*a)),fall:()=>hits(4)};
  }
  const bass=kind==='bass', bowed=kind==='cello';
  const shift=h<.32 ? -1 : h>.67 ? 1 : 0;
  const pitches=[tones[2]-12,...tones,tones[2]+12];
  // The lower recorded bass strings cover only the first three degrees.
  const start=1+(bass ? Math.min(0,shift) : shift);
  const span=bass ? 1+Math.round(a) : 2+Math.round(2*a);
  const range=pitches.slice(start,start+span+1);
  const [first,second]=range, last=range.at(-1);
  const low=range.slice(0,3), high=range.slice(-3);
  if (bass || bowed) return {
    low:[first,second],high:arch(high),hand:arch(range),
    fall:()=>range.slice(0,-1).reverse().concat(bass && span===1 ? [second,first] : []),
  };
  if (kind==='harp') return {
    low:range.concat(high),high:high.concat(high,high.slice(0,-1)),
    hand:range.concat(high,range.slice(0,-1).reverse(),arch(low).slice(1)),
    fall:()=>[last,...range.slice(0,-1).reverse(),...arch(low).slice(1)],
  };
  return {low:arch(low),high:arch(high),hand:arch(range).concat(arch(low).slice(1)),
    fall:()=>range.slice(0,-1).reverse().concat(arch(low).slice(1))};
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
    phase:0,first:now,next:now,stopAt:now};
}

// The first two phases see only a short look-ahead of the current phase.
// Neither future motion nor a finish is inferred from an elapsed timer.
// The camera supplies each transition. Only the button previews all three.
export function advanceWave(run,frame,pan,now,play) {
  const {phase=0,power,direction=1,extent=.6,height=frame.degree/4,speed=.5}=frame;
  const spec=articulation[run.kind];
  const side=run.variant==='side';
  const live=run.live;
  const transition=!run.keys || phase!==run.phase;
  const motion=unit(speed);
  const spacing=run.ensemble && run.kind!=='piano' ? 1.24 : 1;
  // Re-evaluate the range before every scheduled attack. Previously the
  // first wrist height froze the entire run, even on later camera frames.
  const f=waveFigure(run.kind,run.tones,frame);
  run.controls={height,extent,speed:motion};
  if (transition) {
    run.phase=phase;
    run.index=0;
    run.keys=phase===1 ? f.low : phase===2 ? f.high :
      phase===3 ? f.fall(run.notes.at(-1)?.pitch) : f.hand;
    // Limit unconfirmed motion. A held head tilt cannot play the full run.
    if (live && phase===1) run.keys=run.keys.slice(0,Math.ceil(f.low.length/2));
    if (live && phase>1) {
      const previous=run.notes.at(-1);
      const earliest=previous ? previous.at+Math.min(.17,spec.step*.8) : now;
      run.next=Math.min(run.next,Math.max(earliest,now+.065));
    }
    if (!live) run.next=now;
    const span=phase===1 ? rollPreview[1].at : rollPreview[2].at-rollPreview[1].at;
    run.step=(!live && (phase===1 || phase===2) ? span/run.keys.length : spec.step*spacing)*(frame.scale ?? 1);
  } else if (phase===1 || phase===2) {
    run.keys=phase===1 ? f.low.slice(0,Math.ceil(f.low.length/2)) : f.high;
  }
  if (live || !phase) {
    const timing=live && phase>1 ? unit(1.22-(now-run.first)/((phase-1)*.62)) : motion;
    const pace=live ? motion*.65+timing*.35 : motion;
    run.step=spec.step*(1.32-.64*pace)*spacing;
  }
  run.next=Math.max(now,run.next);
  const horizon=live && phase<3 ? now+.105 : Infinity;
  while (run.index<run.keys.length && run.next<=horizon) {
    const i=run.index++, t=i/Math.max(1,run.keys.length-1);
    const pitch=run.keys[i];
    const curve=phase===1 ? .68+.21*t : phase===2 ? .9+.1*Math.sin(Math.PI*t) :
      phase===3 ? .93-.4*t : .73+.25*Math.sin(Math.PI*t);
    const accent=run.kind==='kit' ? (i%2 ? .53 : 1) : (i%4===0 ? 1 : .9);
    const volume=spec.level*(.57+.25*power+.34*extent)*curve*accent;
    const sweep=side ? direction*(phase===1 ? -.25 : phase===2 ? .49 : .49*(1-t)) : 0;
    const at=run.next, final=run.index===run.keys.length && (phase===3 || !phase);
    const hold=(run.kind==='cello' ? run.step*.94 : spec.hold)+(final ? spec.hold*1.4 : 0);
    const tail=spec.tail*(final ? 1.32 : 1);
    play(pitch,volume,Math.max(-.85,Math.min(.85,pan+sweep)),at,hold,tail);
    run.notes.push({pitch,at,phase});
    run.stopAt=at+hold+tail+.02;
    run.next+=run.step*(phase===3 && t>.65 ? 1+(t-.65)*.75 : 1);
  }
}
