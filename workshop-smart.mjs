// Music-aware anchors. Never invent a sound in a silent region.
import { detectBeatGrid, musicalEvents, melodyMaster } from './rhythm-engine.mjs?v=17';
const bound=(x,a,b)=>Math.max(a,Math.min(b,x));
export function buildMusicMap(buffer, frames, instrumental=[]) {
  const grid=detectBeatGrid(frames,buffer.duration);
  const anchors=[];
  const add=(t,kind,weight,extra={})=>{
    if(Number.isFinite(t)&&t>=0&&t<buffer.duration)anchors.push({t,kind,weight,...extra});
  };
  for(const e of musicalEvents(frames)){
    if(e.contrast<1.25||e.strength<.018)continue;
    add(e.t,e.melodic?'melody':'attack',e.melodic?.82:.50+Math.min(.30,e.contrast*.04));
  }
  for(const e of melodyMaster(buffer,frames)){
    add(e.t,'melody',.91);
    if(e.release-e.t>=.12)add(e.release,'release',.80);
  }
  for(const n of instrumental){
    if(n.source!=='lead')continue;
    add(n.t,'instrument',1);
    if(n.end-n.t>=.12)add(n.end,n.type==='hold'?'release':'instrument',.96);
  }
  // Snap to subdivisions only when a nearby audible onset supports them.
  const observed=anchors.slice();
  if(grid)for(const a of observed){
    if(a.kind==='release')continue;
    const step=grid.period/4;
    const target=grid.phase+Math.round((a.t-grid.phase)/step)*step;
    if(Math.abs(target-a.t)<=.026)add(target,'grid',a.weight*.95);
  }
  anchors.sort((a,b)=>a.t-b.t);
  return {grid,anchors,duration:buffer.duration};
}
export function musicTime(raw,map,{edge='head',radius=.075,min=0,max=map.duration,blocked=[]}={}){
  if(!Number.isFinite(raw))throw Error('Invalid time');
  if(max<min)return {t:raw,anchor:null};
  const t=raw;
  const r=bound(radius,.015,.12);
  let best=t,cost=Infinity,chosen=null;
  let left=0,right=map.anchors.length;
  while(left<right){const mid=(left+right)>>1;if(map.anchors[mid].t<t-r)left=mid+1;else right=mid;}
  for(let i=left;i<map.anchors.length;i++){
    const a=map.anchors[i];
    if(a.t>t+r)break;
    if(a.t<min||a.t>max||blocked.some(x=>Math.abs(x-a.t)<.001))continue;
    if(edge==='head'&&a.kind==='release')continue;
    const distance=Math.abs(a.t-t);
    const strength=a.weight+(edge==='tail'&&a.kind==='release'?.25:0);
    // Timing proximity dominates. A close melodic attack can beat a weaker drum.
    const score=distance/r-.32*strength;
    if(score<cost){cost=score;best=a.t;chosen=a;}
  }
  return {t:best,anchor:chosen};
}
export function snapMusicNote(note,map,{min=0,max=map.duration,neighbors=[],tail=true,head=true}={}){
  const n={...note};
  // Preserve ordering and valid sustain geometry rather than merging or dropping notes.
  const previous=neighbors.filter(x=>x.t<note.t).sort((a,b)=>b.t-a.t)[0];
  const next=neighbors.filter(x=>x.t>=note.t).sort((a,b)=>a.t-b.t)[0];
  const lo=Math.max(min,previous?Math.max(previous.t+.001,previous.end??0):0);
  const hi=Math.min(max-.001,next?next.t-.001:max-.001);
  const len=note.type==='hold'?note.end-note.t:0;
  if(hi<lo||note.t<lo||note.t>hi || (note.type==='hold' && note.end>Math.min(max,next?.t??max)))return n;
  if(head){
    const upper=note.type==='hold'?Math.min(hi-.025, max-len, next?next.t-len:Infinity):hi;
    if(upper>=lo&&note.t<=upper){
      n.t=musicTime(note.t,map,{min:lo,max:upper}).t;
      if(note.type==='hold')n.end=n.t+len;
    }
  }
  if(note.type==='hold'&&tail){
    const upper=Math.min(max,next?next.t-.001:max);
    if(upper>=n.t+.025){
      const end=musicTime(note.end,map,{edge:'tail',radius:.09,min:n.t+.025,max:upper});
      if(end.anchor)n.end=end.t;
    }
  }
  return n;
}
export function snapMusicChart(notes,map,bounds={}){
  const ordered=notes.slice().sort((a,b)=>a.t-b.t);
  const result=[];
  for(let i=0;i<ordered.length;i++){
    const n=ordered[i];
    result.push(snapMusicNote(n,map,{...bounds,neighbors:[...(bounds.neighbors||[]),...result.slice(-1),...ordered.slice(i+1,i+2)]}));
  }
  return result;
}
