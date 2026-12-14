import { PitchGate } from './phrasing.mjs';

// Store each arrangement separately for the lifetime of the page.
const melodic = ['harp', 'cello', 'piano', 'marimba', 'bass'];

export function makeBand(count) {
  if (!Number.isInteger(count) || count < 1 || count > 6) throw new RangeError('请选择 1 到 6 人');
  const kinds = count === 1 ? ['piano'] : [...melodic.slice(0, count - 1), 'kit'];
  return kinds.map((kind, id) => ({
    id, kind, muted:false, enabled:{arm:true, foot:true, core:true, head:true},
    lastNote:null, phrase:new PitchGate(), activity:{}, state:'待入镜',
  }));
}

export function setInstrument(band, player, kind) {
  if (kind === 'kit') {
    const drummer = band.find(p => p.kind === 'kit');
    if (drummer) drummer.kind = player.kind;
  }
  player.kind = kind;
}

const melodyParts = {
  arm: ['手臂', '抬手即响，换高度后稍停换音', 'A S D F G'],
  core: ['躯干', '前 Wave、侧 Wave，下沉奏低音', 'L'],
  head: ['头部', '点头奏出高音', 'H'],
};
const drumParts = {
  arm: ['手臂', '左手低鼓，右手手鼓，抬到肩高', 'A S'],
  foot: ['脚步', '左脚低鼓，右脚手鼓', 'J K'],
  core: ['躯干', '前 Wave、侧 Wave，下沉奏低鼓', 'L'],
  head: ['头部', '点头触发沙锤', 'H'],
};
export const partsFor = player => player.kind === 'kit' ? drumParts : melodyParts;
