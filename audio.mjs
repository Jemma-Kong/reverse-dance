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

function shortRoom(context) {
  const impulse = context.createBuffer(2, Math.round(context.sampleRate * 1.15), context.sampleRate);
  for (let side = 0; side < 2; side++) {
    const data = impulse.getChannelData(side);
    for (let i = Math.floor(.019 * context.sampleRate); i < data.length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-6.3 * i / data.length);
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
    this.volume = .64;
    this.bar = 0;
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
    this.level = ctx.createGain();
    this.level.gain.value = this.volume;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -11;
    limiter.knee.value = 8;
    limiter.ratio.value = 10;
    limiter.attack.value = .002;
    limiter.release.value = .18;
    this.bus.connect(limiter);
    const wet = ctx.createGain();
    wet.gain.value = .14;
    this.bus.connect(shortRoom(ctx)).connect(wet).connect(limiter);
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

  load(kinds = Object.keys(roots)) {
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

  setBar(index) {
    this.bar = (index + harmony.length) % harmony.length;
    this.silence();
  }

  release(voice, tail = .1, minimum = 0) {
    if (!voice || voice.released) return;
    const releaseAt = Math.max(this.context.currentTime, voice.started + minimum);
    voice.released = true;
    voice.gain.gain.cancelScheduledValues(releaseAt);
    voice.gain.gain.setTargetAtTime(0, releaseAt, tail / 4);
    voice.source.stop(releaseAt + tail + .02);
    if (this.leads.get(voice.id) === voice) this.leads.delete(voice.id);
  }

  silence(id) {
    for (const voice of this.voices) {
      if (id !== undefined && voice.id !== id) continue;
      if (voice.started > this.context.currentTime) {
        voice.source.stop(this.context.currentTime);
      } else {
        if (voice.effect) voice.released = false;
        this.release(voice, .075);
      }
    }
  }

  note(id, kind, pitch, velocity, pan, sustained = false, delay = 0) {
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
    source.buffer = buffer;
    const root = pitches[index];
    source.playbackRate.value = rateFor(pitch, root);
    const bowed = kind === 'cello' && sustained;
    if (bowed) {
      source.loop = true;
      source.loopStart = 1.05;
      source.loopEnd = 3.65;
    }
    const gain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.frequency.value = 2000 + 9200 * velocity;
    filter.Q.value = .22;
    const position = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain();
    if (position.pan) position.pan.value = clamp(pan, -.65, .65);
    gain.gain.value = 0;
    gain.gain.setTargetAtTime(velocity, now, bowed ? .036 : .002);
    source.connect(filter).connect(gain).connect(position).connect(this.bus);
    const voice = { id, source, root, gain, filter, kind, pitch, bowed, started:now };
    source.onended = () => {
      this.voices.delete(voice);
      if (this.leads.get(id) === voice) this.leads.delete(id);
      for (const node of [source, gain, filter, position]) node.disconnect();
    };
    this.voices.add(voice);
    source.start(now);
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
      this.release(previous, .22, previous?.bowed ? .28 : .145);
      return;
    }
    const { degree, force, openness } = gesture;
    const tones = harmony[this.bar].tones;
    const pitch = pitchFor(kind, tones[degree]);
    const volume = (.24 + .42 * force) * (kind === 'cello' ? .65 : 1);
    if (previous && previous.kind === kind && (previous.degree === degree || previous.bowed)) {
      const now = this.context.currentTime;
      if (previous.bowed) {
        previous.source.playbackRate.setTargetAtTime(rateFor(pitch, previous.root), now, .048);
      }
      previous.gain.gain.setTargetAtTime(volume, now, .04);
      previous.filter.frequency.setTargetAtTime(1700 + 8800 * openness, now, .06);
      previous.degree = degree;
      return;
    }
    if (previous) this.release(previous, .32);
    const voice = this.note(id, kind, pitch, volume, pan, true);
    if (voice) {
      voice.degree = degree;
      this.leads.set(id, voice);
    }
  }

  preview(kind) {
    const pitch = harmony[this.bar].tones[2];
    const note = kind === 'kit' ? 1 : pitchFor(kind, pitch);
    const voice = this.note('preview', kind, note, .8, 0);
    if (!voice) throw new Error('试音未能启动，请再点一次「试音」。');
    this.release(voice, .32, .78);
  }

  // Articulate one height-selected note from the current BWV 846 harmony.
  // Echoes repeat that same sample with decreasing gain and mirrored panning.
  trajectory(id, kind, {type,degree,power,direction}, pan = 0) {
    const kit = kind === 'kit';
    const tones = harmony[this.bar].tones;
    const pitch = kit ? (type==='wave' ? 2 : Number(degree>=2)) : pitchFor(kind,tones[degree]);
    const volume = (.44 + .37*power)*(kind==='cello' ? .77 : 1);
    const play = (level,side,delay=0) => {
      const voice = this.note(id,kind,pitch,level,clamp(pan+side,-.64,.64),false,delay);
      if (voice) voice.effect = true;
      return voice;
    };
    const voice = play(volume,type==='flick' ? direction*.26 : 0);
    if (!voice) return;
    if (type === 'wave') {
      const rate = voice.source.playbackRate;
      const start = voice.started;
      const target = rateFor(pitch,voice.root);
      const from = tones[degree-direction] ?? (tones[degree]-12*direction);
      const ratio = kit ? 2**(-direction*.65) : rateFor(from,tones[degree]);
      rate.setValueAtTime(target*ratio,start);
      rate.exponentialRampToValueAtTime(target,start+(kit ? .116 : .29));
      this.release(voice,.34,.42);
    } else if (type === 'circle') {
      play(volume*.54,-direction*.56,.155);
      play(volume*.28,direction*.56,.31);
    } else {
      voice.filter.frequency.value = 13500;
      this.release(voice,.066,.086);
    }
  }

  accent(id, kind, part, power, pan = 0, side = 0) {
    const tones = harmony[this.bar].tones;
    const force = clamp(power, .1, 1);
    if (kind === 'kit') {
      if (part === 'arm' || part === 'foot') this.note(id, kind, side ? 1 : 0, .32 + .58 * force, pan);
      else if (part === 'head') this.note(id, kind, 2, .36 * force, pan);
      else if (part === 'core') this.note(id, kind, 0, .28 + .46 * force, pan);
    } else if (part === 'head' || part === 'core') {
      const high = part === 'head';
      this.note(id, kind, pitchFor(kind, tones[high ? 4 : 0]), high ? .09 + .17 * force : .28 + .46 * force, pan);
    }
  }
}
