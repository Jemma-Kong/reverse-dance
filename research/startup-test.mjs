// Run after python build.py. Exercise the actual published entry point with
// no network, no camera, and the last (audio) part of the HTML still in flight.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

const [source,html]=await Promise.all(['stage.html','index.html'].map(file=>
  readFile(new URL('../'+file,import.meta.url),'utf8')));
function destination(text,url) {
  const location=new URL(url);
  let next=null;
  location.replace=value=>{next=value;};
  runInNewContext(text.match(/<script>([\s\S]*?)<\/script>/)[1],{location});
  return next;
}
const live='https://jemma-kong.github.io/reverse-dance/';
assert.equal(destination(source,'file:///D:/reverse-dance/stage.html'),live);
assert.equal(destination(source,'http://127.0.0.1:8766/stage.html'),null);
assert.equal(destination(html,'file:///D:/reverse-dance/index.html'),null);
assert.equal(destination(html,live),null);

const [shell,rest]=html.split('<script id="soundBank" type="application/json">');
const app=shell.match(/<script id="stageApp">([\s\S]*?)<\/script>/);
assert(app,'the non-deferred controls must be available before the sample bank');
const noop=()=>{};
function element(){
  return {children:[],textContent:'',innerHTML:'',style:{setProperty:noop},dataset:{},
    classList:{toggle:noop,add:noop,remove:noop},setAttribute:noop,add:noop,blur:noop,
    getContext:()=>({setTransform:noop,clearRect:noop}),
    getBoundingClientRect:()=>({width:800,height:480}),
    append(...items){this.children.push(...items);},
    replaceChildren(){this.children=[];},
    querySelectorAll(){return this.children;},querySelector:()=>element()};
}
const ui=Object.fromEntries([...shell.matchAll(/ id="([^"]+)"/g)].map(([,id])=>[id,{...element(),id}]));
ui.lineup.children=[1,2,3].map(count=>({...element(),dataset:{count}}));
const handlers={};
const document={
  baseURI:live,readyState:'loading',createElement:element,
  querySelectorAll:()=>Object.values(ui),getElementById:id=>ui[id],
  addEventListener(name,fn){handlers[name]=fn;},
};
const timers=[];
let ask;
const navigator={mediaDevices:{getUserMedia:()=>new Promise((_,reject)=>{ask=reject;})}};
const env={document,navigator,URL,window:{addEventListener:noop},Option:class{},
  performance,devicePixelRatio:1,matchMedia:()=>({matches:true}),requestAnimationFrame:noop,
  clearTimeout,setTimeout,setInterval:fn=>timers.push(fn)};
runInNewContext(app[1],env,{filename:'stageApp.js'});
assert(ui.startup.hidden);
for (const count of [2,3,1]) {
  ui.lineup.children[count-1].onclick();
  assert.equal(ui.players.children.length,count);
}
assert.equal(typeof ui.testSound.onclick,'function');
const camera=ui.camera.onclick();
assert.equal(typeof ask,'function');
assert.equal(ui.cameraLabel.textContent,'取消启动');
ask(new DOMException('Permission denied','NotAllowedError'));
await camera;
assert.equal(ui.lineup.disabled,false);
assert.match(ui.message.textContent,/权限被拒绝/);

ui.soundBank={textContent:rest.split('</script>')[0],remove(){delete ui.soundBank;}};
handlers.DOMContentLoaded();
assert(!ui.soundBank);
ui.lineup.children[1].onclick();
assert.equal(ui.players.children.length,2);
const hidden=ui.motionLevels.hidden;
Object.defineProperty(ui.motionLevels,'hidden',{get:()=>hidden,set(){assert.fail('idle DOM mutation');}});
for(const tick of timers)tick();
console.log('Source shortcut, offline entry, early controls, camera denial recovery and idle readout passed.');
