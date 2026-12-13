import { Orchestra, harmony, instruments } from './audio.mjs?v=3';
import { createTrack, describe, assign, trackPose } from './motion.mjs?v=3';
import { Stage, colors } from './stage.mjs';
import { createVision } from './vision.mjs?v=4';
import { JointTracker } from './flow.mjs?v=3';

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(el => [el.id, el]));
const stage = new Stage(ui);
const sound = new Orchestra();
const parts = {
  arm: ['手臂', '抬手选音，横向急停敲鼓', 'A S D F G'],
  foot: ['脚步', '左右落脚，敲出两种鼓声', 'J K'],
  core: ['躯干', '下沉触发低音', 'L'],
  head: ['头部', '点头触发高音', 'H'],
};
const defaults = ['harp','cello','piano','marimba','bass','kit'];
const players = defaults.map((kind, id) => ({
  id, kind, muted:false, enabled:{arm:true,foot:true,core:true,head:true},
  lastNote:null, activity:{}, state:'待入镜',
}));
const group = () => players.slice(0, Number(ui.count.value));
const pan = id => group().length < 2 ? 0 : (id/(group().length-1) - .5)*.88;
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

function audioBlocked(player, part) {
  if (sound.volume === 0) audioStatus('总音量为零，点击顶部扬声器恢复声音。',true);
  else if (player.muted) audioStatus('舞者 '+(player.id+1)+' 已静音，请点击乐器旁的扬声器。',true);
  else if (part && !player.enabled[part]) audioStatus(parts[part][0]+'声部已关闭，可在「身体声部」中开启。',true);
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
  audioStatus('正在加载音色，首次打开可能需要一点时间…');
  try {
    await sound.start();
    if (id !== previewId || audioBlocked(player)) return;
    const started = performance.now();
    sound.preview(player.kind);
    audioStatus('正在试奏'+instruments[player.kind]+'…');
    setTimeout(() => {
      if (id !== previewId || audioBlocked(player)) return;
      if (lastOutput >= started) {
        audioStatus('已检测到声音输出。若仍听不到，请检查浏览器标签页静音和电脑的输出设备。');
      } else {
        audioStatus('浏览器未输出音频，请用 Edge 或 Chrome 打开本页后再点「试音」。',true);
      }
    }, 850);
  } catch (error) {
    audioStatus(error.message,true);
  } finally {
    ui.testSound.disabled = false;
  }
};

function stopPlayer(player) {
  sound.silence(player.id);
  player.lastNote = null;
  player.activity = {};
  stage.highlight(player.id,null);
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

function changeMeasure(delta) {
  sound.setBar(sound.bar + delta);
  ui.chord.textContent = harmony[sound.bar].name;
  ui.measure.textContent = '第 '+(sound.bar+1)+' 小节';
  for (const player of group()) stopPlayer(player);
}
ui.back.onclick = () => changeMeasure(-1);
ui.next.onclick = () => changeMeasure(1);

function choose(id) {
  endManual();
  previewId++;
  audioStatus('');
  selected = id;
  ui.current.textContent = '舞者 '+(id+1);
  for (const player of group()) {
    player.row.classList.toggle('selected', player.id === id);
    player.who.setAttribute('aria-pressed', String(player.id === id));
  }
  ui.parts.replaceChildren();
  for (const [key, [name, action, shortcut]] of Object.entries(parts)) {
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
      if (!player.enabled[key] && key === 'arm') endArm(player);
      audioStatus('');
    };
    row.append(toggle);
    ui.parts.append(row);
  }
  if (!session) ui.tip.textContent = '舞者 '+(id+1)+' · '+instruments[players[id].kind];
}

function renderPlayers() {
  ui.players.replaceChildren();
  for (const player of group()) {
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
      stopPlayer(player);
      player.kind = select.value;
      choose(player.id);
      select.blur();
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
      stopPlayer(player);
      muteButton();
      audioStatus(player.muted ? '舞者 '+(player.id+1)+' 已静音。' : '',player.muted);
    };
    row.append(who,select,mute);
    ui.players.append(row);
  }
  choose(Math.min(selected, group().length-1));
}
ui.count.onchange = () => {
  endManual();
  players.forEach(stopPlayer);
  renderPlayers();
  message(group().length === 1 ? originalMessage : '按画面从左到右选乐器。'+group().length+' 人全部入镜后自动开始。');
  ui.count.blur();
};
renderPlayers();

function flash(player,key,description) {
  player.activity[key] = {text:description, until:performance.now()+330};
}

function endArm(player) {
  if (player.lastNote === null) return;
  sound.arm(player.id, player.kind, null);
  player.lastNote = null;
  stage.highlight(player.id,null);
}

function moveArm(player, gesture) {
  if (!gesture || player.muted || !player.enabled.arm) {
    endArm(player);
    return;
  }
  const changed = player.lastNote !== gesture.degree;
  // Do not replay a decayed piano or harp sample merely because the hand is still up.
  if (changed || sound.leads.has(player.id)) {
    sound.arm(player.id,player.kind,gesture,pan(player.id));
  }
  player.lastNote = gesture.degree;
  if (changed) stage.highlight(player.id,gesture.degree);
  flash(player,'arm', '手臂');
}

function trigger(player, part, power = .75, side = 0) {
  const key = part === 'hit' ? 'arm' : part;
  if (player.muted || !player.enabled[key]) return;
  sound.accent(player.id,player.kind,part,power,pan(player.id),side);
  flash(player,key,part === 'hit' ? '急停' : parts[key][0]);
}

setInterval(() => {
  const now = performance.now();
  for (const player of group()) {
    const active = Object.entries(player.activity).filter(([,a]) => a.until > now);
    player.row.classList.toggle('playing', active.length>0 && !player.muted);
    const text = player.muted ? '已静音' : active.map(([,a])=>a.text).join(' · ') || player.state;
    if (player.label.textContent !== text) player.label.textContent = text;
    if (player.id === selected) {
      for (const el of ui.parts.children) {
        el.classList.toggle('active', active.some(([part]) => part === el.dataset.part));
      }
      ui.part.textContent = active.map(([,a])=>a.text).join(' · ');
    }
  }
  if (session?.bound && now-session.lastResult > 470) {
    for (const player of group()) {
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
  if (manual) endArm(manual.player);
  manual = undefined;
}

async function playManual(gesture, key) {
  endManual();
  if (audioBlocked(players[selected],'arm')) return;
  const action = manual = {player:players[selected], gesture, key};
  try {
    await sound.start();
    if (manual === action) {
      action.ready = true;
      moveArm(action.player, action.gesture);
      if (action.released) endManual();
    }
  } catch (error) {
    if (manual === action) endManual();
    audioStatus(error.message,true);
  }
}
ui.strings.onpointerdown = event => {
  if (session || event.button !== 0) return;
  ui.strings.setPointerCapture(event.pointerId);
  playManual(stage.gesture(event),event.pointerId);
};
ui.strings.onpointermove = event => {
  if (manual?.key !== event.pointerId) return;
  manual.gesture = stage.gesture(event);
  if (manual.ready) moveArm(manual.player,manual.gesture);
};
ui.strings.onlostpointercapture = event => {
  if (manual?.key === event.pointerId) endManual(true);
};
const keys = ['KeyA','KeyS','KeyD','KeyF','KeyG'];
const percussion = {KeyJ:'foot',KeyK:'foot',KeyH:'head',KeyL:'core',Space:'hit'};
window.addEventListener('keydown',async event => {
  if (event.repeat || event.metaKey || event.altKey || event.ctrlKey) return;
  if (event.code === 'Escape') {
    if (session) shutdown();
    else { endManual(); group().forEach(stopPlayer); }
    return;
  }
  if (event.target.matches('select') || (event.code === 'Space' && event.target.matches('button'))) return;
  if (event.target.matches('input') && event.code.startsWith('Arrow')) return;
  if (session) return;
  const degree = keys.indexOf(event.code);
  if (degree >= 0) playManual({degree,force:.76,openness:.7}, event.code);
  else if (event.code in percussion) {
    event.preventDefault();
    const player = players[selected];
    if (audioBlocked(player, event.code === 'Space' ? 'arm' : percussion[event.code])) return;
    try {
      await sound.start();
      if (!session) trigger(player,percussion[event.code],.8,Number(event.code === 'KeyK'));
    } catch (error) { message(error.message,true); }
  } else if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
    changeMeasure(event.code === 'ArrowRight' ? 1 : -1);
  }
});
window.addEventListener('keyup',event => { if (manual?.key === event.code) endManual(true); });
window.addEventListener('blur',()=>endManual());

function resetBinding() {
  for (const player of group()) {
    stopPlayer(player);
    player.state = '等待入镜';
  }
  session.bound = false;
  session.tracks = [];
  ui.mode.textContent = '等待入镜';
  ui.tip.textContent = '请让双肩和手腕入镜';
  message(group().length === 1 ? '入镜后抬手到肩膀高度即可演奏。' : '首次入镜时，按画面从左到右分配乐器。');
}
ui.rebind.onclick = resetBinding;

function shutdown(reason = originalMessage, error = false) {
  const old = session;
  session = undefined;
  old?.vision?.close();
  if (old?.frameId) {
    if (ui.cameraFeed.cancelVideoFrameCallback) ui.cameraFeed.cancelVideoFrameCallback(old.frameId);
    else cancelAnimationFrame(old.frameId);
  }
  old?.stream?.getTracks().forEach(track => track.stop());
  ui.cameraFeed.srcObject = null;
  for (const player of group()) {
    stopPlayer(player);
    player.state = '待入镜';
    player.select.disabled = false;
  }
  ui.cameraLabel.textContent = '开启摄像头';
  ui.camera.classList.remove('stop');
  ui.rebind.hidden = true;
  ui.count.disabled = false;
  ui.stats.textContent = '';
  ui.mode.textContent = '自由试奏';
  ui.tip.textContent = '舞者 '+(selected+1)+' · '+instruments[players[selected].kind];
  stage.showCamera(false);
  message(reason,error);
}

function updateLive(landmarks, time) {
  const video = ui.cameraFeed;
  const poses = landmarks.map(p => describe(p,video.videoWidth/video.videoHeight)).filter(Boolean);
  const band = group();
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
    stage.drawPoses(poses,poses.map(p => sorted.indexOf(p)),names);
    for (const [i,p] of band.entries()) p.state = sorted[i] ? '已入镜' : '等待入镜';
    if (poses.length !== band.length) {
      ui.tip.textContent = band.length === 1 ? '请正对镜头，露出双肩和手腕' :
        '还需 '+(band.length-poses.length)+' 人入镜，单人试奏可结束后将人数设为 1';
      return;
    }
    if (sorted.some((p,i) => i>0 && sorted[i-1].center.x-p.center.x < .055)) {
      ui.tip.textContent = '请稍微分开，让每个人的双肩都入镜';
      return;
    }
    state.tracks = sorted.map(pose => createTrack(pose,time));
    state.bound = true;
    ui.mode.textContent = '现场演奏';
    message('抬手选音，放下收音。离开后回到画面即可继续，按 Esc 结束。');
  }
  const matches = assign(state.tracks,poses,time);
  let missingFeet = false;
  for (const [id,index] of matches.entries()) {
    const track = state.tracks[id];
    const player = band[id];
    if (index < 0) {
      // Bridge a blink in detection without replaying the same sustained note.
      if (time-track.seen > 180 && !track.paused) {
        stopPlayer(player);
        track.paused = true;
        player.state = '等待回到画面';
      }
      continue;
    }
    const pose = poses[index];
    track.paused = false;
    trackPose(track,pose,time);
    const result = track.body.update(pose,time);
    if (!result.feetVisible && player.enabled.foot) missingFeet = true;
    player.state = '已追踪';
    if (id === 0 && result.change && player.enabled.arm && !player.muted) changeMeasure(1);
    moveArm(player,result.arm);
    for (const event of result.events) trigger(player,event.part,event.power,event.side);
  }
  const lost = state.tracks.some(track=>track.paused);
  ui.tip.textContent = lost ? (band.length === 1 ? '回到镜头前即可继续' : '暂时失去跟踪的舞者入镜后会自动恢复') :
    missingFeet ? '脚踝未入镜，后退一步可使用脚步声部' : '举起双手约一秒切换和声';
  stage.drawPoses(poses, poses.map((_,i)=>matches.indexOf(i)),names);
}

function capture(state) {
  const video = ui.cameraFeed;
  const tracker = new JointTracker(video);
  Object.assign(state,{frames:0,reportAt:performance.now(),fps:0,cost:0});
  const schedule = () => {
    if (session !== state) return;
    state.frameId = video.requestVideoFrameCallback ?
      video.requestVideoFrameCallback(frame) : requestAnimationFrame(frame);
  };
  async function frame() {
    if (session !== state) return;
    schedule();
    if (document.hidden || video.readyState < 2 || state.mediaTime === video.currentTime) return;
    state.mediaTime = video.currentTime;
    const time = performance.now();
    const snapshot = tracker.frame(video,time);
    updateLive(snapshot,time);
    if (state.busy) return;
    state.busy = true;
    try {
      const poses = await state.vision.detect(video,time);
      if (session !== state) return;
      const duration = performance.now()-time;
      state.cost = state.cost ? .8*state.cost + .2*duration : duration;
      tracker.detect(poses,snapshot,performance.now());
    } catch (error) {
      if (session === state) shutdown('姿态检测中断，请重开摄像头。'+error.message,true);
    } finally { state.busy = false; }
  }
  schedule();
}

async function openCamera() {
  endManual();
  previewId++;
  audioStatus('');
  const state = session = {};
  group().forEach(player => { stopPlayer(player); player.select.disabled = true; });
  ui.count.disabled = true;
  ui.cameraLabel.textContent = '取消启动';
  ui.camera.classList.add('stop');
  ui.mode.textContent = '启动中';
  message('正在准备摄像头、姿态模型和音色，首次加载约需下载 20 MB…');
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('请用 Chrome、Edge 或 Safari 打开 HTTPS 演奏页，允许摄像头访问。');
    await Promise.all([
      sound.start(),
      createVision(group().length).then(vision => {
        if (session !== state) vision.close();
        else state.vision = vision;
      }),
      navigator.mediaDevices.getUserMedia({
        video:{width:{ideal:960},height:{ideal:540},facingMode:'user'},audio:false,
      }).then(stream => {
        if (session !== state) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        state.stream = stream;
        stream.getVideoTracks()[0].onended = () => {
          if (session === state) shutdown('摄像头连接已断开。',true);
        };
        ui.cameraFeed.srcObject = stream;
        return ui.cameraFeed.play();
      }),
    ]);
    if (session !== state) return;
    stage.showCamera(true);
    ui.cameraLabel.textContent = '结束演奏';
    ui.rebind.hidden = group().length === 1;
    resetBinding();
    capture(state);
  } catch (error) {
    if (session !== state) return;
    const text = {
      NotAllowedError:'请在浏览器中允许摄像头权限，再开启演奏。',
      NotFoundError:'未找到摄像头。连接后可重试，也可以用琴弦实时演奏。',
      NotReadableError:'摄像头正被占用，请关闭占用它的程序后重试。',
    };
    shutdown(text[error.name] || '启动失败。'+error.message,true);
  }
}
ui.camera.onclick = () => session ? shutdown() : openCamera();
window.addEventListener('pagehide',()=>shutdown());
document.addEventListener('visibilitychange',()=>{
  if (document.hidden) {
    endManual();
    for (const player of group()) stopPlayer(player);
  }
});
