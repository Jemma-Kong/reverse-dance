// Wave figures use discrete acoustic attacks. Pitches are fixed for the
// lifetime of each key, string or shaker stroke. Times are audio seconds.
export const rollPreview = [
  {at:0, phase:1, power:.56},
  {at:1.12, phase:2, power:.93},
  {at:2.52, phase:3, power:.74},
];

// Mozart, K.545 I, m.6 RH (Breitkopf & Härtel, 1878, p.174).
// G4 to G5 and back. Move the scale by diatonic steps and repeat shorter
// windows for the dancer's 12321232 and 4567654567 contours.
const mozart = [67,69,71,72,74,76,77,79,77,76,74,72,71,69,67];
function keyboard(tones,degree) {
  const offset=degree-2 + (tones[1]===62 ? 1 : tones[0]===59 ? -1 : 0);
  const key=i=>{
    const n=i+offset+3; // C4 for the middle height in the first bar
    return mozart[n%7]+12*(Math.floor(n/7)-1);
  };
  const window=(start,size,count)=>{
    const up=Array.from({length:size},(_,i)=>key(start+i));
    const loop=up.concat(up.slice(1,-1).reverse());
    return Array.from({length:count},(_,i)=>loop[i%loop.length]);
  };
  const low=window(0,3,8), high=window(3,4,10);
  const down=Array.from({length:8},(_,i)=>key(7-i));
  return {
    low,high,hand:window(0,6,10).concat(low.slice(0,5)),
    fall(last) {
      // Resolve from the key actually reached. A quick chest movement
      // can turn around after only one or two keys in the upper window.
      const start=down.indexOf(last);
      const descent=down.slice(start<0 ? 1 : start+1);
      const turn=descent.length>=5 ? low.slice(1,5) : low.slice(1).concat(low[0]);
      return descent.concat(turn);
    },
  };
}

// Bach, BWV 846, Prelude mm.1–4 (Kroll, 1866, p.1). The first eight
// attacks form two overlapping broken chords. Reduce to wider beats
// for the bowed and bass registers. All pitches here precede octave shifts.
export function waveFigure(kind,tones,degree) {
  if (kind==='piano') return keyboard(tones,degree);
  const [a,b,c,d,e]=tones;
  const eight=[a,b,c,d,e,c,d,e];
  const [x,y,z]=degree<=1 ? [b,c,d] : [c,d,e];
  switch (kind) {
    case 'harp':
      return {low:eight,high:[x,y,z,x,y,z,x,y],hand:[a,b,x,y,z,x,y,z,y,x,b,a],
        fall:()=>[z,y,x,b,c,d,c,b,a]};
    case 'marimba':
      return {low:[a,b,c,b],high:[x,y,z,y,x],hand:[a,b,x,y,z,y,x,b,a],
        fall:()=>[y,x,b,c,b,a]};
    case 'cello':
      return {low:[a,b],high:[x,z,y],hand:[a,b,c,z,c,b,a],fall:()=>[c,b,a]};
    case 'bass':
      return {low:[a,b],high:[c,b,c],hand:[a,b,c,b,a],fall:()=>[b,a]};
    case 'kit':
      // Keep the original, unpitched shaker recording at its natural speed.
      return {low:[2,2,2,2],high:[2,2,2,2,2],hand:Array(9).fill(2),fall:()=>[2,2,2,2]};
  }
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
    figure:waveFigure(kind,tones,frame.degree),degree:frame.degree,ensemble,notes:[],
    phase:0,first:now,next:now,stopAt:now};
}

// The first two phases see only a short look-ahead of the current phase.
// Neither future motion nor a finish is inferred from an elapsed timer.
// The camera supplies each transition. Only the button previews all three.
export function advanceWave(run,frame,pan,now,play) {
  const {phase=0,power,direction=1}=frame;
  const spec=articulation[run.kind];
  const side=run.variant==='side';
  const live=run.live;
  if (!run.keys || phase!==run.phase) {
    const f=run.figure;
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
    const speed=live && phase>1 ? Math.max(.83,Math.min(1.18,(now-run.first)/((phase-1)*.43))) :
      !phase && frame.duration ? Math.max(.84,Math.min(1.16,frame.duration/800)) : 1;
    const spacing=run.ensemble && run.kind!=='piano' ? 1.24 : 1;
    run.step=!live && (phase===1 || phase===2) ? span/run.keys.length : spec.step*speed*spacing;
  }
  run.next=Math.max(now,run.next);
  const horizon=live && phase<3 ? now+.105 : Infinity;
  while (run.index<run.keys.length && run.next<=horizon) {
    const i=run.index++, t=i/Math.max(1,run.keys.length-1);
    const pitch=run.keys[i];
    const curve=phase===1 ? .68+.21*t : phase===2 ? .9+.1*Math.sin(Math.PI*t) :
      phase===3 ? .93-.4*t : .73+.25*Math.sin(Math.PI*t);
    const accent=run.kind==='kit' ? (i%2 ? .53 : 1) : (i%4===0 ? 1 : .9);
    const volume=spec.level*(.71+.34*power)*curve*accent;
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
