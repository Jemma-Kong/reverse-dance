import { Orchestra, instruments } from './audio.mjs?v=17';
import { HandPath } from './trajectory.mjs';
import { createTrack, describe, assign, trackPose, visible } from './motion.mjs';
import { Stage, colors } from './stage.mjs?v=10';
import { makeBand, setInstrument, partsFor } from './ensemble.mjs?v=8';
import { createVision } from './vision.mjs?v=8';
import { JointTracker } from './flow.mjs?v=3';

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(el => [el.id, el]));
const stage = new Stage(ui);
const sound = new Orchestra();
sound.setScore('satie');
// Only audio needs to wait for the embedded recordings. A truncated bank
// still leaves the camera and ensemble controls usable with WAV loading.
function installBank() {
  const tag=document.getElementById('soundBank');
  if (!tag) return;
  try {
    const bank=JSON.parse(tag.textContent);
    if (bank.samples && bank.steps && bank.adjust) sound.bank=bank;
  } catch {
    console.warn('内置音色不完整，改用原始录音。');
  } finally {
    tag.remove();
  }
}
if (document.readyState==='loading') {
  sound.bankReady=new Promise(resolve=>{
    document.addEventListener('DOMContentLoaded',()=>{
      installBank();
      resolve();
    },{once:true});
  });
} else installBank();
const bands = Array.from({length:6}, (_, i) => makeBand(i+1));
let players = bands[0];
const sizeButtons = ui.lineup.querySelectorAll('button');
const pan = id => players.length < 2 ? 0 : (id/(players.length-1) - .5)*.88;
const leader = () => players.find(player => player.kind !== 'kit');
const drummer = () => players.find(player => player.kind === 'kit');
const silentIcon = '<svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4zM16 9l6 6m0-6l-6 6"/></svg>';
const speakerIcon = ui.mute.innerHTML;
const originalMessage = ui.message.textContent;
let selected = 0;
let session;
let manual;
let previousVolume = .64;
let previewId = 0;
let displayPeak = 0;
let lastOutput = -Infinity;

function message(text, error = false) {
  ui.message.textContent = text;
  ui.message.classList.toggle('error', error);
}

function audioStatus(text, error = false) {
  ui.audioStatus.hidden = !text;
  ui.audioStatus.textContent = text;
  ui.audioStatus.classList.toggle('error', error);
}

const interrupted = '音频已暂停，点顶部「试音」恢复。';
sound.onState = state => {
  if (state === 'interrupted' || state === 'suspended') {
    stopBed();
    audioStatus(interrupted,true);
    if (session) players.forEach(stopPlayer);
  } else if (state === 'running' && ui.audioStatus.textContent === interrupted) {
    audioStatus('');
  }
};

function audioBlocked(player, part) {
  if (sound.volume === 0) audioStatus('总音量为零，点击顶部扬声器恢复声音。',true);
  else if (player.muted) audioStatus('舞者 '+(player.id+1)+' 已静音，请点击乐器旁的扬声器。',true);
  else if (part && !player.enabled[part]) audioStatus(partsFor(player)[part][0]+'声部已关闭，可在「身体声部」中开启。',true);
  else return false;
  return true;
}

// Measure actual samples downstream of master volume, independently of pose labels.
setInterval(() => {
  if (!sound.context) return;
  const peak = sound.outputPeak();
  if (peak > .0005) lastOutput = performance.now();
  const value = Math.round(Math.min(1, Math.sqrt(peak * 7)) * 100);
  if (value !== displayPeak || value > 0) {
    displayPeak = Math.max(value, Math.floor(displayPeak * .82));
    ui.signal.style.transform = 'scaleX(' + displayPeak / 100 + ')';
    ui.meter.setAttribute('aria-valuenow',displayPeak);
  }
}, 35);

ui.testSound.onclick = async () => {
  const player = players[selected];
  const id = ++previewId;
  if (audioBlocked(player)) return;
  ui.testSound.disabled = true;
  audioStatus('正在开启声音…');
  try {
    await sound.start([player.kind]);
    if (id !== previewId || audioBlocked(player)) return;
    if (session) {
      session.sounds[player.id] = 'ready';
      for (const p of players) {
        if (session.sounds[p.id] === 'failed') prepareInstrument(session,p);
      }
    }
    const started = performance.now();
    sound.preview(player.kind);
    audioStatus('正在试奏'+instruments[player.kind]+'…');
    setTimeout(() => {
      if (id !== previewId || audioBlocked(player)) return;
      if (lastOutput >= started) {
        audioStatus('已检测到声音输出。若听不到，请检查静音、媒体音量和蓝牙设备。');
      } else {
        audioStatus('浏览器未输出音频，请回到本页点「试音」。也可以用 Safari 或 Chrome 重新打开。',true);
      }
    }, 850);
  } catch (error) {
    if (id === previewId) audioStatus(error.message,true);
  } finally {
    ui.testSound.disabled = false;
  }
};

function stopPlayer(player) {
  sound.silence(player.id);
  player.phrase.reset();
  player.effect = null;
  player.lastNote = null;
  player.activity = {};
  player.accentAfter=0;
  stage.highlight(player.id,null);
}

// An instrument change must not pause another dancer or revive an obsolete choice.
async function prepareInstrument(state,player) {
  const request = {};
  state.sounds[player.id] = request;
  try {
    await sound.start([player.kind]);
    if (state.sounds[player.id] === request) state.sounds[player.id] = 'ready';
  } catch (error) {
    if (session !== state || state.sounds[player.id] !== request) return;
    state.sounds[player.id] = 'failed';
    audioStatus('舞者 '+(player.id+1)+' · '+instruments[player.kind]+'。'+error.message,true);
  }
}

function updateVolume(value) {
  sound.setVolume(value);
  ui.mute.innerHTML = value === 0 ? silentIcon : speakerIcon;
  ui.mute.title = value === 0 ? '恢复声音' : '静音';
  ui.mute.setAttribute('aria-label',ui.mute.title);
  ui.volume.value = Math.round(100*value);
  ui.level.value = ui.volume.value+'%';
  if (value > 0) previousVolume = value;
  audioStatus(value === 0 ? '总音量为零，点击顶部扬声器恢复声音。' : '',true);
}
ui.volume.oninput = () => updateVolume(Number(ui.volume.value)/100);
ui.mute.onclick = () => updateVolume(sound.volume === 0 ? previousVolume : 0);

let bedRequest=0, autoBed=true;
function bedButton(active) {
  ui.bed.setAttribute('aria-pressed',String(active));
  ui.bed.textContent=active ? '停止底音' : '播放底音';
}
function stopBed() {
  bedRequest++;
  sound.stopBed();
  bedButton(false);
}
async function startBed() {
  const request=++bedRequest;
  bedButton(true);
  try {
    await sound.start(['cello']);
    if (request===bedRequest) sound.startBed();
  } catch (error) {
    if (request!==bedRequest) return;
    stopBed();
    audioStatus(error.message,true);
  }
}
ui.bed.onclick=()=>{
  autoBed=ui.bed.getAttribute('aria-pressed')!=='true';
  if (autoBed) return startBed();
  stopBed();
};
ui.bedMix.oninput=()=>{
  sound.bedLevel=Number(ui.bedMix.value)/100;
  sound.shapeBed();
};
ui.protect.onclick=()=>{
  sound.protect=!sound.protect;
  ui.protect.setAttribute('aria-pressed',String(sound.protect));
  ui.protect.textContent=sound.protect ? '完整奏完 · 开' : '完整奏完 · 关';
};

function showMeasure() {
  ui.chord.textContent=sound.current.name;
  ui.measure.textContent='第 '+(sound.bar+1)+' 小节';
}
function changeMeasure(delta) {
  if (!leader()) return;
  sound.setBar(sound.bar + delta);
  showMeasure();
  if(sound.score!=='satie') players.forEach(stopPlayer);
}
ui.score.value=sound.score;
ui.score.onchange=()=>{
  endManual();
  players.forEach(stopPlayer);
  sound.setScore(ui.score.value);
  showMeasure();
  describeBand();
  ui.score.blur();
};
ui.wristGain.oninput=()=>{
  const value=Number(ui.wristGain.value);
  players[selected].sensitivity=value/100;
  ui.wristValue.textContent=value+'%';
};
showMeasure();
ui.back.onclick = () => changeMeasure(-1);
ui.next.onclick = () => changeMeasure(1);

function describeBand() {
  const n = players.length;
  const drums = drummer();
  const lead = leader();
  ui.bandTitle.textContent = ['单人独奏','双人合奏','三人合奏'][n-1] || n+' 人合奏';
  ui.order.textContent = n === 1 ? '选择你的乐器' : '每人可随时选乐器';
  ui.harmonyControls.hidden = !lead;
  ui.instructions.textContent = (n > 1 ? '从左到右入镜。每人都能换乐器，旋律乐器可重复选。选「鼓点」会与原鼓手交换乐器。' : '选「鼓点」可以单独练鼓。') +
    (lead ? sound.score==='satie' ? '领奏者完成 Wave 后，弦乐会自然换和声。' :
      '领奏者双手举过头顶约一秒切换和声。' : '左右手各抬一次，放下后再抬。');
  if (n === 1) return drums ? '先放下双手，再抬至肩高。左手低鼓，右手手鼓，点头摇沙锤。' : originalMessage;
  const role = drums ? '舞者 '+(drums.id+1)+' 负责鼓点。' : '当前没有鼓手。';
  return role+n+' 人在同一台摄像头前从左到右站好，入镜后自动开始。';
}

function liveMessage() {
  const drums = drummer();
  message(drums ? '舞者 '+(drums.id+1)+' 负责鼓点，左右手从胸前抬到肩高各响一次，放下再抬。' :
    '前 Wave 按头、胸、胯带动音符，停住时保留余音。甩手时露出手指和手肘，手腕向前或向后快速一甩。');
}

function choose(id) {
  endManual();
  sound.silence('preview');
  previewId++;
  audioStatus('');
  selected = id;
  ui.wristGain.value=String(Math.round(100*(players[id].sensitivity??1)));
  ui.wristValue.textContent=ui.wristGain.value+'%';
  showWaveNotes();
  const drums = players[id].kind === 'kit';
  stage.showInstrument(drums);
  ui.current.textContent = '舞者 '+(id+1)+' · '+(drums ? '鼓手' : instruments[players[id].kind]);
  for (const player of players) {
    player.row.classList.toggle('selected', player.id === id);
    player.who.setAttribute('aria-pressed', String(player.id === id));
  }
  ui.parts.replaceChildren();
  for (const [key, [name, action, shortcut]] of Object.entries(partsFor(players[id]))) {
    const row = document.createElement('div');
    row.className = 'part';
    row.dataset.part = key;
    row.innerHTML = '<div><strong>'+name+'</strong><small>'+action+'</small></div><kbd>'+shortcut+'</kbd>';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'switch';
    toggle.setAttribute('role','switch');
    toggle.setAttribute('aria-label', '舞者 '+(id+1)+' '+name+'声部');
    toggle.setAttribute('aria-checked', players[id].enabled[key]);
    toggle.onclick = () => {
      const player = players[id];
      player.enabled[key] = !player.enabled[key];
      toggle.setAttribute('aria-checked', player.enabled[key]);
      if (key === 'arm') {
        session?.tracks?.[id]?.body.resetHands();
        if (!player.enabled.arm) endArm(player);
      }
      if (key === 'core') session?.tracks?.[id]?.body.resetWaves();
      if (!player.enabled[key]) {
        delete player.activity[key];
        if (player.effect?.part === key) {
          sound.silence(player.id,true);
          player.effect = null;
          player.phrase.reset();
        }
      }
      audioStatus('');
    };
    row.append(toggle);
    ui.parts.append(row);
  }
  const instructions = describeBand();
  if (!session) {
    ui.tip.textContent = ui.current.textContent;
    message(instructions);
  }
}

function renderPlayers() {
  const updateMix = () => {
    sound.setPlayers(players.filter(p=>!p.muted).length);
    sound.leadId=players.find(p=>!p.muted && p.kind!=='kit')?.id ?? -1;
  };
  updateMix();
  ui.players.replaceChildren();
  for (const player of players) {
    const row = player.row = document.createElement('div');
    row.className = 'person';
    row.style.setProperty('--tint', colors[player.id]);
    const who = player.who = document.createElement('button');
    who.className = 'who';
    who.innerHTML = '<i class="dot"></i><span>舞者 '+(player.id+1)+'<small>待入镜</small></span>';
    who.onclick = () => choose(player.id);
    player.label = who.querySelector('small');
    const select = player.select = document.createElement('select');
    select.setAttribute('aria-label','舞者 '+(player.id+1)+' 的乐器');
    for (const [key,name] of Object.entries(instruments)) select.add(new Option(name,key));
    select.value = player.kind;
    select.onchange = () => {
      const before = players.map(p => p.kind);
      setInstrument(players,player,select.value);
      updateMix();
      for (const p of players) {
        if (before[p.id] === p.kind) continue;
        stopPlayer(p);
        p.select.value = p.kind;
        if (session) {
          prepareInstrument(session,p);
          if (session.bound) session.tracks[p.id].resetGesture = true;
        }
      }
      choose(player.id);
      if (session?.bound) liveMessage();
      if (!session) select.blur();
    };
    const mute = document.createElement('button');
    mute.className = 'listen bare';
    function muteButton() {
      mute.setAttribute('aria-pressed', player.muted);
      mute.title = (player.muted ? '恢复' : '静音')+'舞者 '+(player.id+1);
      mute.setAttribute('aria-label',mute.title);
      mute.innerHTML = player.muted ? silentIcon : speakerIcon;
    }
    muteButton();
    mute.onclick = () => {
      player.muted = !player.muted;
      updateMix();
      stopPlayer(player);
      muteButton();
      audioStatus(player.muted ? '舞者 '+(player.id+1)+' 已静音。' : '',player.muted);
    };
    const picker = document.createElement('label');
    picker.className = 'instrument';
    picker.textContent = '乐器';
    picker.append(select);
    row.append(who,picker,mute);
    ui.players.append(row);
  }
  choose(Math.min(selected, players.length-1));
}
function changeSize(count) {
  if (count === players.length || ui.lineup.disabled) return;
  const stream = session?.stream;
  if (session) shutdown(undefined,false,true);
  endManual();
  players.forEach(stopPlayer);
  players = bands[count-1];
  selected = 0;
  for (const button of sizeButtons) button.setAttribute('aria-pressed', Number(button.dataset.count) === count);
  ui.more.value = count > 3 ? String(count) : '';
  ui.more.classList.toggle('active',count > 3);
  renderPlayers();
  if (stream) return openCamera(stream);
}
for (const button of sizeButtons) button.onclick = () => changeSize(Number(button.dataset.count));
ui.more.onchange = () => { changeSize(Number(ui.more.value)); ui.more.blur(); };
renderPlayers();

function flash(player,key,description) {
  player.activity[key] = {text:description, until:performance.now()+330};
}

function endArm(player) {
  player.phrase.reset();
  if (player.lastNote === null) return;
  sound.arm(player.id, player.kind, null);
  player.lastNote = null;
  stage.highlight(player.id,null);
}

function playTrajectory(player,action) {
  if (!action || player.muted) return;
  const {type,direction,variant,part='arm'} = action;
  if (!player.enabled[part]) return;
  const label = variant==='front' ? '前 Wave' : variant==='side' ? (direction>0 ? '侧 Wave →' : '← 侧 Wave') :
    type==='wave' ? '手臂 Wave' : type==='circle' ?
    (direction<0 ? '↻ 画圈' : '↺ 画圈') : action.axis==='depth' ?
    (action.side ? '右手' : '左手')+(direction>0 ? '前甩' : '后甩') : (direction>0 ? '甩手 →' : '← 甩手');
  const now = performance.now();
  player.effect = {shape:variant || type,part,label,until:now+850,hold:now+({wave:310,circle:245,flick:125})[type]};
  if (variant) player.effect.previewAt = now;
  if (player.kind !== 'kit' && player.enabled.arm && (session || manual?.player === player)) {
    player.phrase.articulate(action,now);
    player.lastNote = action.degree;
    stage.highlight(player.id,action.degree);
  }
  sound.arm(player.id,player.kind,null);
  const tail = sound.trajectory(player.id,player.kind,action,pan(player.id));
  if (tail) player.effect.until = now+tail*1000;
  if (type==='wave' || type==='circle') {
    // Keep the stereo sweep or classical echoes clear of other attacks.
    const lock=type==='circle' && session ? .42 : tail ?? 1.19;
    player.effect.lockedUntil=sound.context.currentTime+lock;
  }
  flash(player,part,label);
}

for (const button of ui.gestures.children) button.onclick = async () => {
  const player = players[selected];
  const shape = button.dataset.shape;
  const body = shape==='front' || shape==='side';
  const part = body ? 'core' : 'arm';
  if (audioBlocked(player,part)) return;
  const revision = ++previewId;
  audioStatus('');
  try {
    await sound.start([player.kind]);
    if (revision!==previewId || audioBlocked(player,part)) return;
    if (session) session.sounds[player.id]='ready';
    playTrajectory(player,{type:body ? 'wave' : shape,variant:body ? shape : undefined,part,
      degree:player.lastNote ?? 2,power:.8,direction:shape==='circle' ? -1 : 1,
      height:Number(ui.demoHeight.value??50)/100,extent:Number(ui.demoRange.value??62)/100,
      speed:Number(ui.demoSpeed.value??50)/100});
  } catch (error) {
    if (revision===previewId) audioStatus(error.message,true);
  }
};

function moveArm(player, gesture) {
  if (!gesture || player.kind === 'kit' || player.muted || !player.enabled.arm) {
    endArm(player);
    return;
  }
  // A key press is already a deliberate note. Only continuous input needs
  // settling, and its dynamics still reach the sampler on every frame.
  const now = performance.now();
  const degree = gesture.x == null ? gesture.degree : player.phrase.update(gesture,now);
  if (degree === null) return;
  const changed = player.lastNote !== degree || player.phrase.lastAttack === now;
  // Do not replay a decayed piano or harp sample merely because the hand is still up.
  if (changed || sound.leads.has(player.id)) {
    if (changed && player.effect) player.effect = null;
    sound.arm(player.id,player.kind,{...gesture,degree},pan(player.id));
  }
  player.lastNote = degree;
  if (changed) stage.highlight(player.id,degree);
  flash(player,'arm', '手臂');
}

function trigger(player, part, power = .75, side = 0) {
  const info = partsFor(player)[part];
  if (!info || player.muted || !player.enabled[part]) return;
  sound.accent(player.id,player.kind,part,power,pan(player.id),side);
  const label = part === 'head' ? '沙锤' : side ? '手鼓' : '低鼓';
  flash(player,part,player.kind === 'kit' ? label : info[0]);
}

// Keep the strongest enabled accent per dancer outside the movement
// of a lead gesture. A drummer can still play both hands independently.
function playAccents(player,result,time) {
  if(player.muted || sound.protected(player)) return;
  const kit=player.kind==='kit';
  if(result.trajectory || result.waveMotion) {
    player.accentAfter=time+(kit ? 125 : 310);
    return;
  }
  if(time<player.accentAfter) return;
  const active=result.events.filter(e=>player.enabled[e.part]);
  const strokes=active.filter(e=>e.part==='arm' || e.part==='foot');
  const strongest=active.sort((a,b)=>b.power-a.power)[0];
  for(const e of strokes.length ? strokes : strongest ? [strongest] : []) {
    if(e.part==='arm' && player.effect?.hold>time) continue;
    if(!kit && player.phrase.lastAttack>time-180) continue;
    trigger(player,e.part,e.power,e.side);
    player.accentAfter=time+(kit ? 70 : 300);
  }
}
// The pose detector may also send a confirmed trajectory on the final
// frame. Consume that frame once here, never replay the button preview.
function playMotion(player,result) {
  if (sound.protected(player)) return;
  const {id,kind}=player;
  const wave=result.waveMotion;
  const part=wave?.part ?? 'core';
  if (wave && player.enabled[part] && !player.muted) {
    const now=performance.now();
    const shape=wave.variant==='arm' ? 'wave' : wave.variant;
    const first=player.effect?.start!==wave.started || player.effect?.shape!==shape;
    if (first) {
      const degree=player.lastNote ?? wave.degree;
      player.effect={shape,part,start:wave.started,degree};
    }
    const effect=player.effect;
    const action={...wave,degree:effect.degree};
    const tail=sound.followRoll(id,kind,action,pan(id));
    if (player.enabled.arm && kind!=='kit') {
      player.phrase.articulate(action,now);
      if (first) {
        player.lastNote=action.degree;
        stage.highlight(id,action.degree);
      }
    }
    const front=wave.variant==='front';
    effect.phase=wave.phase;
    if (wave.phase===3) effect.lockedUntil=sound.context.currentTime+Math.min(.17,tail);
    effect.label=shape==='wave' ? '手臂 Wave' :
      front ? ['','前 Wave · 头起音','前 Wave · 胸推高','前 Wave · 胯回落'][wave.phase] :
      ['','侧 Wave · 侧倾','侧 Wave · 提肩',wave.direction>0 ? '侧 Wave →' : '← 侧 Wave'][wave.phase];
    effect.until=now+1000*Math.max(.23,tail ?? 0);
    effect.hold=now+230;
    flash(player,part,effect.label);
    return;
  }
  if (player.effect?.phase<3) {
    sound.followRoll(id,kind,null);
    delete player.activity[player.effect.part];
    player.effect=null;
  }
  if (result.trajectory) playTrajectory(player,result.trajectory);
  else if (kind!=='kit') moveArm(player,result.arm);
}

// Show only notes the audio clock has reached, including during a preview.
function showWaveNotes() {
  const player=players[selected], kind=player.kind;
  const wave=sound.waves.get(player.id);
  const now=sound.context?.currentTime ?? 0;
  const notes=wave?.notes.filter(n=>n.at<=now).slice(-10) ?? [];
  const name=instruments[kind];
  const degrees=['C','C♯','D','D♯','E','F','F♯','G','G♯','A','B♭','B'];
  const line=notes.map(n=>kind==='kit' ? '●' : degrees[n.pitch%12]).join(' ');
  const label=line ? name+' · '+line+(sound.protected(player) ? '  · 完整演奏中' : '') :
    '点「前 Wave」试听'+name+'，头起音，胸推高，胯回落';
  if (ui.waveReadout.textContent!==label) ui.waveReadout.textContent=label;
  ui.waveReadout.classList.toggle('playing',!!line);
  if (ui.motionLevels.hidden!==!wave?.controls) ui.motionLevels.hidden=!wave?.controls;
  if (wave?.controls) {
    const c=wave.controls;
    if (ui.heightMeter.value!==c.height) ui.heightMeter.value=c.height;
    if (ui.extentMeter.value!==c.extent) ui.extentMeter.value=c.extent;
    if (ui.speedMeter.value!==c.speed) ui.speedMeter.value=c.speed;
  }
}

setInterval(() => {
  const now = performance.now();
  showWaveNotes();
  for (const button of ui.gestures.children) {
    const matches=p=>p.effect?.until>now && p.effect.shape===button.dataset.shape;
    const player=matches(players[selected]) ? players[selected] : players.find(matches);
    button.classList.toggle('active', !!player);
    const effect=player?.effect;
    const phase=effect?.previewAt==null ? effect?.phase :
      sound.waves.get(player.id)?.notes.filter(n=>n.at<=sound.context.currentTime).at(-1)?.phase;
    for (const step of button.querySelectorAll('[data-phase]')) {
      step.classList.toggle('sounding',Number(step.dataset.phase)===phase);
    }
  }
  for (const player of players) {
    const active = Object.entries(player.activity).filter(([,a]) => a.until > now);
    if (player.effect?.until>now) {
      const {part,label} = player.effect;
      const current = active.find(([key])=>key===part);
      if (current) current[1]={text:label};
      else active.unshift([part,{text:label}]);
    }
    player.row.classList.toggle('playing', active.length>0 && !player.muted);
    const role = player.kind === 'kit' ? '鼓手 · ' : '';
    const status = session?.sounds[player.id];
    const text = player.muted ? '已静音' : status === 'failed' ? '请重试音色' :
      status && status !== 'ready' ? '音色加载中' : active.map(([,a])=>a.text).join(' · ') || role+player.state;
    if (player.label.textContent !== text) player.label.textContent = text;
    if (player.id === selected) {
      for (const el of ui.parts.children) {
        el.classList.toggle('active', active.some(([part]) => part === el.dataset.part));
      }
      const activeParts = active.map(([,a])=>a.text).join(' · ');
      if (ui.part.textContent !== activeParts) ui.part.textContent = activeParts;
      if (!ui.drumPads.hidden) {
        for (const pad of ui.drumPads.children) pad.classList.toggle('on',active.some(([,a])=>a.text === pad.firstChild.textContent));
      }
    }
  }
  if (session?.bound && now-session.lastResult > 470) {
    for (const player of players) {
      if (sound.protected(player)) continue;
      stopPlayer(player);
      player.state = '等待画面';
    }
  }
},85);

// Pointer and keyboard preview go through the same sampler as the live gestures.
function endManual(released = false) {
  if (released && manual && !manual.ready) {
    // Preserve a quick first tap while the audio context is still starting.
    manual.released = true;
    return;
  }
  if (manual) {
    cancelAnimationFrame(manual.frame);
    if (manual.path?.waveFrame && manual.player.effect?.phase===2)
      playMotion(manual.player,{waveMotion:{...manual.path.waveFrame,phase:3}});
    endArm(manual.player);
  }
  manual = undefined;
}

async function playManual(gesture, key) {
  endManual();
  if (audioBlocked(players[selected],'arm')) return;
  const action = manual = {player:players[selected], gesture, key};
  try {
    await sound.start([action.player.kind]);
    if (manual === action) {
      action.ready = true;
      const play = () => {
        if (manual !== action) return;
        moveArm(action.player,action.gesture);
        if (action.player.phrase.pending) action.frame = requestAnimationFrame(play);
      };
      action.play = play;
      play();
      if (action.released) endManual();
    }
  } catch (error) {
    if (manual === action) endManual();
    audioStatus(error.message,true);
  }
}
ui.strings.onpointerdown = event => {
  if (session || players[selected].kind === 'kit' || event.button !== 0) return;
  ui.strings.setPointerCapture(event.pointerId);
  playManual({...stage.gesture(event),...stage.pointer(event)},event.pointerId);
  if (manual) {
    manual.path = new HandPath();
    manual.path.update(stage.pointer(event),event.timeStamp);
  }
};
ui.strings.onpointermove = event => {
  if (manual?.key !== event.pointerId) return;
  const point = stage.pointer(event);
  manual.gesture = {...stage.gesture(event),...point};
  const action = manual.path?.update(point,event.timeStamp);
  if (manual.ready) {
    cancelAnimationFrame(manual.frame);
    if (manual.path?.waveFrame) playMotion(manual.player,{waveMotion:manual.path.waveFrame});
    else if (action) playTrajectory(manual.player,{...action,degree:manual.gesture.degree});
    else manual.play();
  }
};
ui.strings.onpointerup = event => {
  if (manual?.key !== event.pointerId || !manual.ready) return;
  const action = manual.path?.update(stage.pointer(event),event.timeStamp+85);
  if (manual.path?.waveFrame) {
    if (action?.type==='wave') playMotion(manual.player,{waveMotion:manual.path.waveFrame});
    if (manual.player.effect?.phase===2)
      playMotion(manual.player,{waveMotion:{...manual.path.waveFrame,phase:3}});
  } else if (action) playTrajectory(manual.player,{...action,degree:manual.gesture.degree});
};
ui.strings.onlostpointercapture = event => {
  if (manual?.key === event.pointerId) endManual(true);
};
const keys = ['KeyA','KeyS','KeyD','KeyF','KeyG'];
const drumKeys = {KeyA:['arm',0], KeyS:['arm',1], KeyJ:['foot',0], KeyK:['foot',1]};
const bodyKeys = {KeyH:['head',0], KeyL:['core',0]};
async function playPart(code) {
  const player = players[selected];
  const action = bodyKeys[code] || (player.kind === 'kit' && drumKeys[code]);
  if (!action || session || audioBlocked(player,action[0])) return;
  const revision = previewId;
  try {
    await sound.start([player.kind]);
    if (!session && revision === previewId) trigger(player,action[0],.8,action[1]);
  } catch (error) { audioStatus(error.message,true); }
}
for (const pad of ui.drumPads.children) pad.onclick = () => playPart(pad.dataset.code);
window.addEventListener('keydown',async event => {
  if (event.repeat || event.metaKey || event.altKey || event.ctrlKey) return;
  if (event.code === 'Escape') {
    if (session) shutdown();
    else { endManual(); players.forEach(stopPlayer); stopBed(); }
    return;
  }
  if (event.target.matches('select') || (event.code === 'Space' && event.target.matches('button'))) return;
  if (event.target.matches('input') && event.code.startsWith('Arrow')) return;
  if (session) return;
  const degree = keys.indexOf(event.code);
  if (degree >= 0 && players[selected].kind !== 'kit') playManual({degree,force:.76,openness:.7}, event.code);
  else if (event.code in bodyKeys || (players[selected].kind === 'kit' && event.code in drumKeys)) {
    event.preventDefault();
    await playPart(event.code);
  } else if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
    changeMeasure(event.code === 'ArrowRight' ? 1 : -1);
  }
});
window.addEventListener('keyup',event => { if (manual?.key === event.code) endManual(true); });
window.addEventListener('blur',()=>endManual());

function resetBinding() {
  for (const player of players) {
    stopPlayer(player);
    player.state = '等待入镜';
  }
  session.bound = false;
  session.tracks = [];
  stage.trails.clear();
  ui.mode.textContent = '等待入镜';
  ui.tip.textContent = '请让双肩和手腕入镜';
  message(players.length === 1 ? (drummer() ? '先放下双手，再轮流抬至肩高。' : '入镜后抬手到肩膀高度即可演奏。') : '首次入镜时，按画面从左到右分配乐器。');
}
ui.rebind.onclick = resetBinding;

function shutdown(reason, error = false, keepStream = false) {
  if (!keepStream) stopBed();
  const old = session;
  session = undefined;
  if (old) audioStatus('');
  clearTimeout(old?.hintTimer);
  old?.abort?.abort();
  old?.vision?.close();
  if (old?.frameId) {
    if (ui.cameraFeed.cancelVideoFrameCallback) ui.cameraFeed.cancelVideoFrameCallback(old.frameId);
    else cancelAnimationFrame(old.frameId);
  }
  if (!keepStream) {
    old?.stream?.getTracks().forEach(track => track.stop());
    ui.cameraFeed.srcObject = null;
  }
  for (const player of players) {
    stopPlayer(player);
    player.state = '待入镜';
  }
  ui.cameraLabel.textContent = '开启摄像头';
  ui.camera.classList.remove('stop');
  ui.rebind.hidden = true;
  ui.retryVision.hidden = true;
  ui.lineup.disabled = false;
  ui.stats.textContent = '';
  ui.mode.textContent = '自由试奏';
  ui.tip.textContent = ui.current.textContent;
  stage.showCamera(false);
  message(reason ?? describeBand(),error);
}

function updateLive(landmarks, time) {
  const video = ui.cameraFeed;
  const poses = landmarks.map((p,i) => {
    const pose=describe(p,video.videoWidth/video.videoHeight);
    if (pose) pose.depthPose=session.depthPoses?.[i];
    return pose;
  }).filter(Boolean);
  const band = players;
  const names = band.map(p=>instruments[p.kind]);
  const sorted = [...poses].sort((a,b) => b.center.x - a.center.x);
  const state = session;
  state.lastResult = performance.now();
  state.frames++;
  if (time - state.reportAt > 750) {
    state.fps = Math.round(state.frames * 1000 / (time-state.reportAt));
    state.frames = 0;
    state.reportAt = time;
  }
  const stats = poses.length+' / '+band.length+' 人 · 跟踪 '+state.fps+' fps · 推理 '+Math.round(state.cost)+' ms';
  if (ui.stats.textContent !== stats) ui.stats.textContent = stats;
  if (!state.bound) {
    const duo = band.length === 2;
    const ids = poses.map(p => duo && poses.length === 1 ? Number(p.shoulders.x < .5) : sorted.indexOf(p));
    stage.drawPoses(poses,ids,names,duo && poses.length < 2);
    for (const [i,p] of band.entries()) p.state = ids.includes(i) ? '已入镜' : '等待入镜';
    if (poses.length !== band.length) {
      ui.tip.textContent = duo ? (poses.length ? '请另一人站到画面'+(ids[0] ? '左' : '右')+'侧，露出双肩' :
        '左右各站一人，让头、双肩和手肘入镜') :
        band.length === 1 ? '请正对镜头，露出双肩和手腕' :
        '还需 '+(band.length-poses.length)+' 人入镜，也可以直接切换顶部人数';
      return;
    }
    if (sorted.some((p,i) => i>0 && sorted[i-1].center.x-p.center.x < .055)) {
      ui.tip.textContent = '请稍微分开，让每个人的双肩都入镜';
      return;
    }
    state.tracks = sorted.map(pose => createTrack(pose,time));
    state.bound = true;
    ui.mode.textContent = '现场演奏';
    liveMessage();
  }
  const matches = assign(state.tracks,poses,time);
  state.feedback=players[selected].muted ? '当前舞者已静音' : '';
  let missingFeet = false;
  for (const [id,index] of matches.entries()) {
    const track = state.tracks[id];
    const player = band[id];
    if (index < 0) {
      // Bridge a blink in detection without replaying the same sustained note.
      if (time-track.seen > 250 && !track.paused && !sound.protected(player)) {
        stopPlayer(player);
        track.paused = true;
        player.state = '等待回到画面';
      }
      continue;
    }
    const pose = poses[index];
    track.paused = false;
    // Maintain identity while the confirmed figure finishes. Discard the
    // intervening gesture history, so ignored motions cannot play later.
    if (sound.protected(player)) {
      trackPose(track,pose,time);
      names[id]+=' · 完整演奏中';
      track.resumeAfterWave=true;
      continue;
    }
    if (track.resumeAfterWave) {
      track.resumeAfterWave=false;
      // Drop the gesture, not the dancer's neutral standing height.
      track.body.resetHands();
      if (player.lastNote!=null) {
        player.phrase.articulate({type:'wave',degree:player.lastNote},performance.now());
      }
    }
    trackPose(track,pose,time);
    const isDrummer = player.kind === 'kit';
    const result = track.body.update(pose,time,isDrummer,player.enabled,state.depthTime,player.sensitivity);
    if (id===selected && isDrummer && !result.feetVisible && player.enabled.foot && !player.muted) missingFeet = true;
    player.state = '已追踪';
    if (state.sounds[id] !== 'ready' || sound.context?.state !== 'running') continue;
    if (result.change && sound.score!=='satie' && player === leader() && player.enabled.arm && !player.muted &&
        !band.some(p=>sound.protected(p))) changeMeasure(1);
    playMotion(player,result);
    if(sound.score==='satie' && id===sound.leadId && result.waveMotion?.phase===3 &&
        player.enabled[result.waveMotion.part] && !player.muted && time>=(state.changeAfter??0)) {
      changeMeasure(1);
      state.changeAfter=time+2300;
    }
    playAccents(player,result,time);
    if (result.waveHint && !player.muted) names[id]+=' · '+result.waveHint;
    else if (player.effect?.until>time) names[id]+=' · '+player.effect.label;
    else if (!player.muted && !isDrummer && result.arm && !result.arm.occluded) {
      names[id]+=' · '+(result.arm.degree+1)+' / 5';
    }
    if(id===selected && !player.muted) {
      const hands=[15,16].filter(j=>visible(pose.points[j]));
      const status=result.waveHint || (player.effect?.until>time ? player.effect.label :
        !hands.length ? '请让手腕入镜' : !pose.hipsVisible && player.enabled.core ?
        '手臂可用，身体 Wave 需露出胯部' :
        !isDrummer && result.arm ? '音区 '+(result.arm.degree+1)+' / 5' : '已就绪');
      state.feedback='舞者 '+(id+1)+' · '+status;
    }
  }
  const lost = state.tracks.some(track=>track.paused);
  ui.tip.textContent = lost ? (band.length === 1 ? '回到镜头前即可继续' : '暂时失去跟踪的舞者入镜后会自动恢复') :
    missingFeet ? '鼓手可抬手演奏，脚踝入镜后也可踏步' :
    state.feedback || '正在确认舞者位置和音色';
  stage.drawPoses(poses, poses.map((_,i)=>matches.indexOf(i)),names);
}

function capture(state) {
  const video = ui.cameraFeed;
  const tracker = new JointTracker(video);
  const vision = state.vision;
  Object.assign(state,{frames:0,reportAt:performance.now(),fps:0,cost:0,busy:false,mediaTime:null});
  const schedule = () => {
    if (session !== state || state.vision !== vision) return;
    state.frameId = video.requestVideoFrameCallback ?
      video.requestVideoFrameCallback(frame) : requestAnimationFrame(frame);
  };
  async function frame() {
    if (session !== state || state.vision !== vision) return;
    schedule();
    if (document.hidden || video.readyState < 2 || state.mediaTime === video.currentTime) return;
    const time = performance.now();
    if (time - state.sampledAt < 32) return;
    state.sampledAt = time;
    state.mediaTime = video.currentTime;
    let sent = false;
    try {
      const snapshot = tracker.frame(video,time);
      if (state.busy) {
        if(time-state.lastResult>=25) updateLive(snapshot,time);
        return;
      }
      sent = state.busy = true;
      const poses = await vision.detect(video,time);
      if (session !== state || state.vision !== vision) return;
      const duration = performance.now()-time;
      state.cost = state.cost ? .8*state.cost + .2*duration : duration;
      const received=performance.now();
      tracker.detect(poses,snapshot,received);
      state.depthTime=time;
      state.depthPoses=poses.map(p=>describe(p,video.videoWidth/video.videoHeight));
      // Submit the corrected joints immediately, without waiting for the
      // following camera frame. Depth and fingertips share one capture ID.
      updateLive(tracker.poses,received);
    } catch (error) {
      if (session === state && state.vision === vision) previewOnly(state, error);
    } finally {
      if (sent && state.vision === vision) state.busy = false;
    }
  }
  schedule();
}

function previewOnly(state, error) {
  clearTimeout(state.hintTimer);
  state.abort?.abort();
  state.vision?.close();
  state.vision = null;
  state.bound = false;
  for (const player of players) {
    stopPlayer(player);
    player.state = '等待识别';
  }
  stage.showCamera(true);
  const download = error.code === 'download';
  if (!download) ui.stats.textContent = '';
  ui.mode.textContent = '摄像头预览';
  ui.tip.textContent = download ? '下载中断，已保留进度' : '识别引擎未能启动';
  ui.retryVision.hidden = false;
  ui.rebind.hidden = true;
  message(download ? '请检查网络后点「重试识别」，只补下载缺失的文件，无需重新开摄像头。' :
    error.code === 'browser' ? '浏览器缺少识别所需功能。请用新版 Chrome 或 Edge 打开演奏台网址。' :
    '识别引擎启动或运行失败。请点「重试识别」，若仍失败，请用独立的 Chrome 或 Edge 窗口打开并检查硬件加速。',true);
  console.warn('Pose recognition unavailable',error);
}

async function startTracking(state) {
  const abort = state.abort = new AbortController();
  ui.retryVision.hidden = true;
  ui.mode.textContent = '摄像头已开启';
  ui.tip.textContent = '正在加载动作识别…';
  function progress({loaded,total,retry,starting}) {
    if (state !== session || abort.signal.aborted) return;
    if (starting || loaded === total) {
      ui.stats.textContent = '100%';
      ui.tip.textContent = '正在启动人体识别…';
      message('识别文件已就绪。请让双肩和手腕出现在画面里。');
      return;
    }
    ui.stats.textContent = '识别加载 ' + Math.floor(100*loaded/total) + '%';
    ui.tip.textContent = '已校验 ' + (loaded/1e6).toFixed(1) + ' / ' + (total/1e6).toFixed(1) + ' MB';
    message(retry ? '网络不稳定，正在自动重试（'+retry+'/2），已完成的部分会保留。' :
      '正在准备人体识别，首次下载可能需要一些时间。完成后自动开始，无需重新开启摄像头。');
  }
  try {
    const vision = await createVision(players.length,{signal:abort.signal,progress});
    if (state !== session || abort.signal.aborted) {
      vision.close();
      return;
    }
    ui.stats.textContent = '';
    state.vision = vision;
    ui.retryVision.hidden = true;
    ui.rebind.hidden = players.length === 1;
    resetBinding();
    capture(state);
  } catch (error) {
    if (session === state && !abort.signal.aborted) previewOnly(state,error);
  }
}

ui.retryVision.onclick = () => {
  if (!session?.stream || session.vision) return;
  session.abort?.abort();
  clearTimeout(session.hintTimer);
  return startTracking(session);
};

async function openCamera(existingStream) {
  endManual();
  sound.silence('preview');
  previewId++;
  audioStatus('');
  const state = session = {stream:existingStream,sounds:[]};
  players.forEach(stopPlayer);
  ui.lineup.disabled = true;
  ui.cameraLabel.textContent = '取消启动';
  ui.camera.classList.add('stop');
  ui.mode.textContent = existingStream ? '切换人数' : '等待摄像头';
  ui.tip.textContent = existingStream ? '正在切换人数…' : '请在浏览器提示中允许使用摄像头';
  message(existingStream ? '正在切换至'+ui.bandTitle.textContent+'…' : '正在请求摄像头。请在地址栏附近的权限提示中选择「允许」。');
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('当前页面无法调用摄像头。请复制网址到 Edge 或 Chrome，使用 HTTPS 或本机地址打开。');
    state.hintTimer = setTimeout(() => {
      if (session !== state) return;
      message('还在等待摄像头权限。请检查地址栏的摄像头图标。如果没有弹窗，请用 Edge 或 Chrome 单独打开此页面。',true);
    },7000);
    const pending = existingStream || navigator.mediaDevices.getUserMedia({
      video:{width:{ideal:960},height:{ideal:540},facingMode:'user'},audio:false,
    });
    // Unlock sound inside the click, but never gate video or pose loading on audio.
    for (const player of players) prepareInstrument(state,player);
    const stream = await pending;
    if (session !== state) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    clearTimeout(state.hintTimer);
    state.stream = stream;
    const track = stream.getVideoTracks()[0];
    if (!track || track.readyState === 'ended') throw new DOMException('没有可用的视频轨道','NotFoundError');
    track.onended = () => {
      if (session === state) shutdown('摄像头连接已断开，请重新开启。',true);
    };
    const video = ui.cameraFeed;
    stage.showCamera(true);
    video.muted = true;
    if (video.srcObject !== stream) video.srcObject = stream;
    ui.cameraLabel.textContent = '结束演奏';
    ui.mode.textContent = '正在打开画面';
    ui.tip.textContent = '正在等待摄像头画面…';
    message('摄像头已授权，正在读取画面。');
    state.hintTimer = setTimeout(() => {
      if (session === state) shutdown('摄像头未返回画面，请检查镜头遮挡开关和其他相机应用，然后重试。',true);
    },12000);
    await video.play();
    if (session !== state) return;
    if (autoBed) startBed();
    clearTimeout(state.hintTimer);
    ui.lineup.disabled = false;
    await startTracking(state);
  } catch (error) {
    if (session !== state) return;
    const text = {
      NotAllowedError:'摄像头权限被拒绝。请点地址栏左侧的网站设置，允许摄像头后重试。内置浏览器无法授权时，请用 Edge 或 Chrome 打开。',
      NotFoundError:'未找到摄像头。连接后可重试，也可以用琴弦实时演奏。',
      NotReadableError:'无法读取摄像头，请检查镜头开关，并关闭可能占用摄像头的会议应用后重试。',
      SecurityError:'当前浏览器限制了摄像头。请复制网址到 Edge 或 Chrome 单独打开。',
      AbortError:'摄像头启动中断，请关闭其他使用摄像头的应用后重试。',
    };
    shutdown(text[error.name] || '启动失败。'+error.message,true);
  }
}
ui.camera.onclick = () => session ? shutdown() : openCamera();
ui.startup.hidden = true;
window.addEventListener('pagehide',()=>shutdown());
document.addEventListener('visibilitychange',()=>{
  if (document.hidden) {
    stopBed();
    endManual();
    for (const player of players) stopPlayer(player);
  } else if (sound.context && sound.context.state !== 'running') {
    audioStatus(interrupted,true);
  } else if (session?.stream && autoBed) {
    startBed();
  }
});
