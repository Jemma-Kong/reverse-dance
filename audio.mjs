import { createWave, advanceWave, rollPreview } from './wave-sound.mjs';
import { satie, keysFor, readSatie, audition } from './satie.mjs';

// Live, gesture-timed adaptation of Bach's BWV 846, Prelude, mm. 1–4.
// Source: Franz Kroll, Bach-Gesellschaft XIV (1866), p. 1.
// Each column is one successive pitch from the opening five attacks in a measure.
export const harmony = [
  { name: 'C', tones: [60, 64, 67, 72, 76] },
  { name: 'Dm7/C', tones: [60, 62, 69, 74, 77] },
  { name: 'G7/B', tones: [59, 62, 67, 74, 77] },
  { name: 'C', tones: [60, 64, 67, 72, 76] },
];

export const instruments = {
  harp: '竖琴', cello: '大提琴', piano: '立式钢琴',
  marimba: '马林巴', bass: '低音提琴', kit: '鼓点',
};

// Recorded roots measured from the samples. Octave naming differs by source.
const roots = {
  piano: [47.94, 54.96, 59.98, 66.95, 71.99],
  harp: [54.91, 61.86, 64.99, 71.89],
  cello: [53.01, 60.03, 67.01],
  marimba: [64.99, 72.05, 78.98],
  bass: [35.9, 39.9],
  kit: [0, 1, 2],
};

const clamp = (x, low, high) => Math.max(low, Math.min(high, x));
const rateFor = (note, root) => Math.pow(2, (note - root) / 12);
const pitchFor = (kind, tone) => tone - ({cello:12, bass:24}[kind] ?? 0);
// Balance the recorded attacks before the shared compressor. The drum
// transients and upper piano/harp samples peak well above the middle notes.
const trim = {
  harp: [1, 1, 1, .83],
  piano: [1, 1, 1, .83, .86],
  cello: [1, 1, 1],
  marimba: [.93, .83, .8],
  bass: [.76, .73],
  kit: [.53, .64, .56],
};

// The published HTML includes the same recorded attacks and sustain lengths.
// Decode them synchronously into Web Audio, with no network or media decoder.
function unpack(context, bank, key) {
  const [rate, length, encoded] = bank.samples[key];
  const bytes = atob(encoded);
  if (bytes.length !== Math.ceil(length/2)) throw new Error('音色数据不完整，请刷新网页。');
  const buffer = context.createBuffer(1,length,rate);
  const samples = buffer.getChannelData(0);
  let value = 0, index = 0;
  for (let i=0; i<length; i++) {
    const byte = bytes.charCodeAt(i >> 1);
    const code = i % 2 ? byte & 15 : byte >> 4;
    const step = bank.steps[index];
    let change = step >> 3;
    if (code & 4) change += step;
    if (code & 2) change += step >> 1;
    if (code & 1) change += step >> 2;
    value = clamp(value + (code & 8 ? -change : change),-32768,32767);
    index = clamp(index + bank.adjust[code & 7],0,88);
    samples[i] = value / 32768;
  }
  return buffer;
}

// Only for the repository's fixed 44-byte header, mono PCM16 WAV files.
function readRecording(context,data) {
  const view = new DataView(data);
  if (data.byteLength <= 44 || data.byteLength % 2 || view.getUint32(0) !== 0x52494646 ||
      view.getUint32(8) !== 0x57415645 || view.getUint16(20,true) !== 1 ||
      view.getUint16(22,true) !== 1 || view.getUint32(24,true) !== 32000 ||
      view.getUint16(34,true) !== 16 || view.getUint32(36) !== 0x64617461 ||
      view.getUint32(40,true) !== data.byteLength-44) {
    throw new Error('音色文件不完整，请重新加载。');
  }
  const buffer = context.createBuffer(1,(data.byteLength-44)/2,32000);
  const samples = buffer.getChannelData(0);
  for (let i=0; i<samples.length; i++) samples[i] = view.getInt16(44+i*2,true)/32768;
  return buffer;
}

function roomReverb(context) {
  const impulse = context.createBuffer(2, Math.round(context.sampleRate * 2.45), context.sampleRate);
  for (let side = 0; side < 2; side++) {
    const data = impulse.getChannelData(side);
    for (let i = Math.ceil(.026 * context.sampleRate); i < data.length; i++) {
      const t = i / context.sampleRate - .026;
      data[i] = (Math.random()*2-1) * Math.min(1,t/.065) * Math.exp(-3.05*t);
    }
  }
  const room = context.createConvolver();
  room.buffer = impulse;
  return room;
}

export class Orchestra {
  constructor(bank = null) {
    this.bank = bank;
    this.compact = new Set();
    this.buffers = new Map();
    this.voices = new Set();
    this.leads = new Map();
    this.waves = new Map();
    this.protect = true;
    this.bed = [];
    this.bedLevel = .32;
    this.volume = .64;
    this.mixGain = 1;
    this.bar = 0;
    this.score='bach';
    this.leadId=0;
    this.loading = new Map();
  }

  async start(kinds) {
    if (!this.context || this.context.state === 'closed') this.setup();
    // Call resume within the tap, even if iOS interrupted a previously active context.
    await Promise.all([this.activate(),this.load(kinds)]);
  }

  async activate() {
    const ctx = this.context;
    if (ctx.state === 'running') return;
    let timer;
    try {
      await Promise.race([
        ctx.resume(),
        new Promise(resolve => { timer = setTimeout(resolve,3000); }),
      ]);
    } catch {
      throw new Error('浏览器未允许播放，请回到本页再点「试音」。');
    } finally {
      clearTimeout(timer);
    }
    if (ctx.state !== 'running') throw new Error('音频已暂停，请回到本页再点「试音」恢复。');
  }

  setup() {
    const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Context) throw new Error('浏览器缺少音频功能，请用新版 Safari 或 Chrome 打开。');
    const ctx = this.context = new Context({ latencyHint: 'interactive' });
    ctx.onstatechange = () => {
      if (ctx === this.context) this.onState?.(ctx.state);
    };
    this.bus = ctx.createGain();
    this.bus.gain.value = this.mixGain;
    this.level = ctx.createGain();
    this.level.gain.value = this.volume;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -12;
    limiter.knee.value = 12;
    limiter.ratio.value = 6;
    limiter.attack.value = .004;
    limiter.release.value = .24;
    this.bus.connect(limiter);
    // Keep the direct path immediate. Only the soft stereo tail is delayed
    // and band-limited, so low drum hits don't wash over the melody.
    const highpass = ctx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 245;
    highpass.Q.value = .5;
    const lowpass = ctx.createBiquadFilter();
    lowpass.frequency.value = 5100;
    lowpass.Q.value = .55;
    const wet = ctx.createGain();
    wet.gain.value = .58;
    this.bus.connect(highpass).connect(lowpass).connect(roomReverb(ctx)).connect(wet).connect(limiter);
    this.meter = ctx.createAnalyser();
    this.meter.fftSize = 2048;
    this.samples = new Float32Array(this.meter.fftSize);
    limiter.connect(this.level).connect(this.meter).connect(ctx.destination);
  }

  outputPeak() {
    if (this.context?.state !== 'running') return 0;
    this.meter.getFloatTimeDomainData(this.samples);
    let peak = 0;
    for (const sample of this.samples) peak = Math.max(peak, Math.abs(sample));
    return peak;
  }

  async load(kinds = Object.keys(roots)) {
    // start() resumes the context synchronously inside the user's click.
    // Bound the wait for the rest of the HTML before trying the WAVs.
    if (this.bankReady && !this.bank) {
      let timer;
      try {
        await Promise.race([this.bankReady,new Promise(resolve=>{timer=setTimeout(resolve,3500);})]);
      } finally {
        clearTimeout(timer);
        this.bankReady=null;
      }
    }
    return Promise.all([...new Set(kinds)].flatMap(kind =>
      roots[kind].map((_, i) => {
        const key = kind + i;
        if (this.buffers.has(key)) return;
        if (!this.bank?.samples[key]) return this.loadSample(key);
        this.buffers.set(key,unpack(this.context,this.bank,key));
        this.compact.add(key);
      })));
  }

  loadSample(key) {
    if (this.loading.has(key)) return this.loading.get(key);
    const fetchSample = async () => {
      const control = new AbortController();
      const timer = setTimeout(() => control.abort(), 12000);
      try {
        const response = await fetch('./sounds/' + key + '.wav', {signal:control.signal});
        if (!response.ok) throw new Error();
        const data = await response.arrayBuffer();
        this.buffers.set(key,readRecording(this.context,data));
      } catch {
        throw new Error('音色未能加载，请点「试音」重试。');
      } finally {
        clearTimeout(timer);
      }
    };
    const pending = fetchSample().finally(() => this.loading.delete(key));
    this.loading.set(key, pending);
    return pending;
  }

  setVolume(level) {
    this.volume = level;
    if (this.level) this.level.gain.setTargetAtTime(level, this.context.currentTime, .02);
  }

  setPlayers(count) {
    this.playerCount=count;
    this.ensemble = count>=3;
    this.mixGain = 1 / Math.sqrt(1 + .37 * Math.max(0,count-1));
    if (this.bus) this.bus.gain.setTargetAtTime(this.mixGain,this.context.currentTime,.07);
  }

  get current() {
    return (this.score==='satie' ? satie : harmony)[this.bar];
  }
  keys(kind) {
    return this.score==='satie' ? keysFor(kind,this.current) : this.current.tones;
  }
  setScore(score) {
    if(this.score===score) return;
    this.score=score;
    this.setBar(0);
  }
  setBar(index) {
    const sustaining=this.bed.length>0;
    const size=this.score==='satie' ? satie.length : harmony.length;
    this.bar = (index%size + size) % size;
    // Let a ringing piano key finish while the strings crossfade.
    if(this.score==='satie') this.stopBed();
    else this.silence();
    if (sustaining) this.startBed();
  }

  // Sustain a reduction of the selected score in the cello register.
  // This layer has no metronome, timer, or attack on every pose frame.
  startBed() {
    if (this.bed.length) return;
    const [lo,hi]=this.current.tones;
    for (const [i,pitch] of (this.current.strings ?? [lo-12,hi]).entries()) {
      const v=this.note('bed','cello',pitch,0,[-.19,.19,.07][i],true,0,'bed');
      if (!v) {
        this.stopBed();
        throw new Error('弦乐底音未能启动，请点「播放底音」重试。');
      }
      this.bed.push(v);
    }
    this.bedAt=-Infinity;
    this.shapeBed();
  }

  stopBed() {
    for (const v of this.bed) this.release(v,.65);
    this.bed=[];
  }

  shapeBed(motion) {
    if (!this.bed.length) return;
    const now=this.context.currentTime;
    if (motion && now-this.bedAt<.065 && motion.extent<=this.bedEnergy) return;
    this.bedEnergy=motion?.extent ?? 0;
    this.bedAt=now;
    const height=motion?.height ?? .45;
    const energy=motion ? clamp(motion.extent*.7+motion.speed*.3,0,1) : 0;
    for (const [i,v] of this.bed.entries()) {
      const idle=v.level*this.bedLevel*(this.score==='satie' ? [.24,.135,.082][i] : i ? .185 : .36);
      const open=i ? .8*height : -.18;
      const smooth=(p,base,active)=>{
        p.cancelScheduledValues(now);
        p.setTargetAtTime(active,now,motion ? .14 : .38);
        if (motion) p.setTargetAtTime(base,now+.34,.63);
      };
      smooth(v.gain.gain,idle,idle*(1+open*energy));
      smooth(v.filter.frequency,920,920+(350+1450*height)*energy);
    }
  }

  protected(player) {
    return this.protect && player.effect?.lockedUntil>this.context?.currentTime;
  }

  release(voice, tail = .1, minimum = 0) {
    if (!voice) return;
    const releaseAt = Math.max(this.context.currentTime, voice.started + minimum);
    if (voice.stopAt <= releaseAt + tail + .02) return;
    voice.stopAt = releaseAt + tail + .02;
    const level = voice.gain.gain;
    level.cancelScheduledValues(releaseAt);
    voice.gain.gain.setTargetAtTime(0, releaseAt, tail / 4);
    voice.source.stop(voice.stopAt);
    if (this.leads.get(voice.id) === voice) this.leads.delete(voice.id);
  }

  silence(id, effectsOnly = false) {
    if (!effectsOnly && (id===undefined || id==='bed')) this.bed=[];
    if (id===undefined) this.waves.clear();
    else this.waves.delete(id);
    for (const voice of this.voices) {
      if (id !== undefined && voice.id !== id) continue;
      if (effectsOnly && !voice.effect) continue;
      if (voice.started > this.context.currentTime) {
        voice.source.stop(this.context.currentTime);
        voice.stopAt=this.context.currentTime;
      } else {
        this.release(voice, effectsOnly ? .36 : .075);
      }
    }
  }

  note(id, kind, pitch, velocity, pan, sustained = false, delay = 0, articulation = '') {
    const ctx = this.context;
    if (ctx?.state !== 'running') return;
    const pitches = roots[kind];
    const index = pitches.reduce((best, p, i) =>
      Math.abs(p - pitch) < Math.abs(pitches[best] - pitch) ? i : best, 0);
    const key = kind + index;
    const buffer = this.buffers.get(key);
    if (!buffer) return;
    const now = ctx.currentTime + delay;
    const source = ctx.createBufferSource();
    const root = pitches[index];
    source.buffer = buffer;
    source.playbackRate.value = rateFor(pitch, root);
    const bowed = kind === 'cello' && sustained;
    if (bowed) {
      source.loop = true;
      source.loopStart = 1.05;
      source.loopEnd = 3.65;
    }
    const gain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    const echo = delay > 0;
    const wave = articulation === 'wave';
    filter.frequency.value = wave ? 3500+6400*velocity :
      echo ? 1850 : articulation==='circle' ? 3300 : 2100+5700*velocity;
    filter.Q.value = .42;
    const position = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain();
    if (position.pan) position.pan.value = clamp(pan, -.65, .65);
    gain.gain.value = 0;
    const attack = kind === 'kit' ? .002 : wave ? (kind==='cello' ? .036 : .003) :
      echo ? .042 : articulation==='circle' ? .029 :
      articulation === 'flick' ? .004 : kind === 'cello' ? .027 : .009;
    const level = trim[kind][index];
    gain.gain.setTargetAtTime(velocity*level, now, attack);
    source.connect(filter).connect(gain).connect(position).connect(this.bus);
    const voice = { id, source, root, gain, filter, kind, pitch, bowed, level, position, started:now };
    source.onended = () => {
      this.voices.delete(voice);
      const run=this.waves.get(id);
      if (run?.lastVoice===voice) {
        if (!run.live || run.phase===3) this.waves.delete(id);
        else run.lastVoice=null;
      }
      if (this.leads.get(id) === voice) this.leads.delete(id);
      for (const node of [source, gain, filter, position]) node.disconnect();
    };
    this.voices.add(voice);
    // The bowed recordings start very softly. Short gestures need the body
    // of the same recording, with a fresh envelope to avoid a click.
    source.start(now, kind === 'cello' ? (bowed ? .19 : .78) : 0);
    // Upgrade only after playback begins. A failed download leaves the local
    // buffer intact and never retries on every frame of a sustained gesture.
    if (this.compact.delete(key)) this.loadSample(key).catch(() => {});
    return voice;
  }

  // A held gesture is a single voice. New camera frames modulate it without retriggering.
  arm(id, kind, gesture, pan = 0) {
    if (kind === 'kit') return;
    const previous = this.leads.get(id);
    if (!gesture) {
      // A click can end in the same render quantum as its attack, especially on first use.
      this.release(previous, .39, previous?.bowed ? .22 : .145);
      return;
    }
    const { degree, force, openness } = gesture;
    this.shapeBed({height:degree/4,extent:openness,speed:force});
    const tones = this.keys(kind);
    // A partner changing harmony cannot retrigger a stationary hand.
    const pitch = previous?.kind===kind && previous.degree===degree ?
      previous.pitch : pitchFor(kind, tones[degree]);
    const volume = (.29 + .31 * force) * (kind === 'cello' ? .78 : 1) *
      (this.score==='satie' && gesture.x!=null ? .74 : 1);
    const location = pan + clamp(gesture.x ?? 0,-1,1)*.16;
    if (previous && previous.kind === kind &&
        (previous.pitch === pitch || (previous.bowed && Math.abs(pitch-previous.root) <= 6))) {
      const now = this.context.currentTime;
      if (previous.bowed && previous.pitch !== pitch) {
        previous.source.playbackRate.setTargetAtTime(rateFor(pitch, previous.root), now, .037);
      }
      previous.gain.gain.setTargetAtTime(volume*previous.level, now, .078);
      previous.filter.frequency.setTargetAtTime(1450 + 4900 * openness, now, .08);
      previous.position.pan?.setTargetAtTime(location,now,.1);
      previous.degree = degree;
      previous.pitch = pitch;
      return;
    }
    this.silence(id,true);
    if (previous) this.release(previous, .47);
    const voice = this.note(id, kind, pitch, volume, location, true);
    if (voice) {
      voice.degree = degree;
      this.leads.set(id, voice);
    }
  }

  preview(kind) {
    const pitch = this.keys(kind)[2];
    const note = kind === 'kit' ? 1 : pitchFor(kind, pitch);
    this.silence('preview');
    const voice = this.note('preview', kind, note, .62, 0);
    if (!voice) throw new Error('试音未能启动，请再点一次「试音」。');
    this.release(voice, .32, .78);
  }

  // Only the preview schedules ahead. In live mode a new attack must
  // correspond to movement already observed for this dancer.
  followRoll(id,kind,frame,pan=0,preview=false) {
    let run=this.waves.get(id);
    if (!frame) {
      if (run?.live && run.phase<3) {
        if(run.bar) this.waves.delete(id);
        else this.silence(id,true);
      }
      return;
    }
    const now=this.context.currentTime;
    if (frame.extent!=null) this.shapeBed(frame);
    if (!frame.variant && run && !run.variant && run.kind===kind && run.degree===frame.degree &&
        now-run.first<.28) return run.stopAt-now;
    const continuing=run?.live && !preview && run.kind===kind && run.started===frame.started &&
      run.variant===frame.variant && run.phase<3 && run.phase<=frame.phase;
    if (!continuing) {
      this.arm(id,kind,null);
      this.silence(id,true);
      run=createWave(kind,this.current.tones,frame,now,preview,this.ensemble && !preview);
      run.started=frame.started;
      if(this.score==='satie') {
        run.bar=this.current;
        run.support=!preview && this.playerCount>1 && id!==this.leadId;
      }
      this.waves.set(id,run);
    }
    const play=(tone,level,position,at,hold,tail)=>{
      const pitch=kind==='kit' ? tone : pitchFor(kind,tone);
      const delay=Math.max(0,at-this.context.currentTime);
      const voice=this.note(id,kind,pitch,level,position,false,delay,'wave');
      if (!voice) return;
      if(run.bar && kind==='cello' && run.lastVoice && !delay) {
        // Shorten the previous bow only once its successor has arrived.
        this.release(run.lastVoice,.32,.13);
      }
      voice.effect=true;
      run.lastVoice=voice;
      this.release(voice,tail,hold);
    };
    if(run.bar) {
      run.controls={height:frame.height??.5,extent:frame.extent??.6,speed:frame.speed??.5};
      if(preview || !frame.variant) audition(run,frame,pan,now,play);
      else readSatie(run,frame,pan,now,play);
    } else if (preview) {
      const scale=1.32-.64*(frame.speed ?? .5);
      for (const point of rollPreview) {
        const at=now+point.at*scale;
        advanceWave(run,{...frame,...point,scale},pan,at,play);
      }
    } else advanceWave(run,frame,pan,now,play);
    if (run.phase===3 && !run.lastVoice) this.waves.delete(id);
    return Math.max(0,run.stopAt-now);
  }

  trajectory(id, kind, action, pan = 0) {
    const {type,degree,power,direction,variant} = action;
    if (type==='wave') return this.followRoll(id,kind,action,pan,!!variant && action.phase==null);
    const kit = kind === 'kit';
    const tones = this.keys(kind);
    const soft=this.score==='satie';
    const backFlick=action.axis==='depth' && direction<0;
    const key=soft && type==='flick' ? clamp(degree+(backFlick ? -1 : 1),0,4) : degree;
    const pitch = kit ? Number(degree>=2) : pitchFor(kind,tones[key]);
    const volume = (.35 + .29*power)*(kind==='cello' ? .85 : 1);
    this.shapeBed({height:degree/4,extent:power,speed:type==='flick' ? 1 : .5});
    this.silence(id,true);
    const play = (level,side,delay=0) => {
      const voice = this.note(id,kind,pitch,level,clamp(pan+side,-.64,.64),false,delay,type);
      if (voice) voice.effect = true;
      return voice;
    };
    const depth=action.axis==='depth';
    const offset=depth ? (action.side ? .16 : -.16) : direction*.26;
    const voice = play(volume*(soft ? .76 : 1),type==='flick' ? offset : 0);
    if (!voice) return;
    if (type === 'circle') {
      if(soft) {
        // A single resonating string traces the direction of the circle.
        const p=voice.position?.pan, now=this.context.currentTime;
        if(p) {
          p.setTargetAtTime(clamp(pan-.47*direction,-.65,.65),now,.075);
          p.setTargetAtTime(clamp(pan+.47*direction,-.65,.65),now+.23,.18);
          p.setTargetAtTime(pan,now+.62,.25);
        }
        this.release(voice,1.1,.48);
        return;
      }
      this.release(voice,.72,.39);
      const first = play(volume*.33,-direction*.56,.155);
      const second = play(volume*.15,direction*.56,.31);
      if (first) this.release(first,.59,.28);
      if (second) this.release(second,.59,.28);
    } else {
      const back=depth && direction<0;
      voice.filter.frequency.value = back ? 4200 : 7200;
      this.release(voice,back ? .29 : .19,back ? .13 : .09);
    }
  }

  accent(id, kind, part, power, pan = 0, side = 0) {
    const tones = this.keys(kind);
    const force = clamp(power, .1, 1);
    // One landing can produce a foot, arm and torso event together. Merge
    // only near-simultaneous attacks on the same player's same sample.
    const hit = (pitch,level) => {
      if (this.context) {
        const now = this.context.currentTime;
        for (const v of this.voices) {
          if (v.id === id && v.kind === kind && v.pitch === pitch &&
              v.started <= now && now-v.started < .075) return;
        }
      }
      return this.note(id, kind, pitch, level, pan);
    };
    if (kind === 'kit') {
      if (part === 'arm' || part === 'foot') hit(side ? 1 : 0, .32 + .58 * force);
      else if (part === 'head') hit(2, .36 * force);
      else if (part === 'core') hit(0, .28 + .46 * force);
    } else if (part === 'head' || part === 'core') {
      const high = part === 'head';
      const voice = hit(pitchFor(kind, tones[high ? 4 : 0]), high ? .08 + .13 * force : .17 + .22 * force);
      if (voice?.source) this.release(voice,.52,high ? .15 : .24);
    }
  }
}
