// node research/replay.mjs <folder> <train|val|test> [code folder] [result name]
import fs from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createInterface} from 'node:readline';
const [dir,split,code='.',name='result']=process.argv.slice(2);
const {BodyController,describe}=await import(pathToFileURL(resolve(code,'motion.mjs')));
const keys=[0,11,12,13,14,15,16,23,24,25,26,27,28];
const output=fs.createWriteStream(resolve(dir,name+'-'+split+'.ndjson'));
const groups={};
for await (const line of createInterface({input:fs.createReadStream(resolve(dir,'poses.ndjson'))})) {
  if (!line.includes('"split":"'+split+'"')) continue;
  const {source,clip,action,fps,frames}=JSON.parse(line);
  const label=action===9 || (source==='UTD' && action===10);
  const lateral=source==='UTD' ? action===3 : [1,2,11].includes(action);
  const events=[], candidates=[], axes=[];
  let body;
  for (let i=0;i<frames.length+Math.round(.2*fps);i++) {
    const frame=frames[Math.min(i,frames.length-1)];
    if (!frame) continue;
    const points=Array(33);
    frame.forEach(([x,y,z],j)=>{points[keys[j]]={x,y,z};});
    const pose=describe(points,4/3);
    if (!pose) continue;
    if (!body) {
      body=new BodyController(pose);
      if(['circle','sweep'].includes(name) && split!=='test') body.paths.forEach((p,side)=>{
        // Freeze both learned decisions during extraction, independently
        // of previously installed weights. Keep raw motion and rule gates.
        p.observeCircle=p.observeSweep=()=>{};
        p[name==='circle'?'observeCircle':'observeSweep']=(f,t)=>candidates.push({side,t,f:f.map(x=>+x.toFixed(6))});
      });
    }
    const result=body.update(pose,1000*i/fps);
    if (result.trajectory) {
      events.push(result.trajectory.variant || result.trajectory.type);
      axes.push(result.trajectory.axis??'-');
    }
  }
  output.write(JSON.stringify({source,clip,action,label,lateral,events,axes,candidates})+'\n');
  const stats=groups[source]??={clips:0,circles:0,hits:0,errors:0,lateral:0,arm:0,mixed:0,can:0};
  stats.clips++;
  if (label) {
    stats.circles++;
    if (events.includes('circle')) stats.hits++;
    if (events.some(e=>e!=='circle')) stats.mixed++;
    if (candidates.length) stats.can++;
  } else if (events.includes('circle')) stats.errors++;
  if (lateral) {stats.lateral++;if(events.includes('wave')) stats.arm++;}
  else if(events.includes('wave')) stats.nonWave=(stats.nonWave??0)+1;
}
output.end();
console.table(groups);
