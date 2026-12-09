// Shared, deterministic song structure, editor transforms, and performance analysis.
export function songSections(frames,duration,grid){
  if(!(duration>0))return [];
  const span=grid?.period>0?grid.period*16:8;
  const phase=grid?.phase||0;
  const cuts=[0];
  for(let t=phase+span;t<duration-2;t+=span)if(t>2)cuts.push(t);
  cuts.push(duration);
  let cursor=0;
  const sections=cuts.slice(0,-1).map((start,i)=>{
    const end=cuts[i+1];let sum=0,count=0;
    while(cursor<frames.length&&frames[cursor].t<end){sum+=frames[cursor].energy||0;count++;cursor++;}
    return {start,end,energy:sum/Math.max(1,count),index:i};
  });
  const sorted=sections.map(s=>s.energy).sort((a,b)=>a-b);
  const mid=sorted[Math.floor(sorted.length/2)]||1;
  return sections.map(s=>({...s,kind:s.energy<mid*.72?'Break':s.energy>mid*1.13?'Peak':'Groove',
    label:String(s.index+1).padStart(2,'0')+' · '+(s.energy<mid*.72?'Break':s.energy>mid*1.13?'Peak':'Groove')}));
}
export function sectionAt(sections,t){
  return sections.find(s=>t>=s.start&&t<s.end)||sections.at(-1);
}
export function waveform(buffer,points=1800){
  const count=Math.min(points,buffer.length),out=new Float32Array(count),channels=Array.from({length:Math.min(2,buffer.numberOfChannels)},(_,i)=>buffer.getChannelData(i));
  for(let i=0;i<count;i++){
    const a=Math.floor(i*buffer.length/count),b=Math.floor((i+1)*buffer.length/count);
    let peak=0;for(let j=a;j<b;j+=Math.max(1,Math.floor((b-a)/120)))for(const c of channels)peak=Math.max(peak,Math.abs(c[j]));
    out[i]=peak;
  }
  return out;
}
export function rangeNotes(notes,start,end){
  if(!(Number.isFinite(start)&&Number.isFinite(end)&&start>=0&&end>start))throw Error('Choose a valid range.');
  if(notes.some(n=>n.end!==undefined&&[start,end].some(t=>n.t<t&&n.end>t)))throw Error('Range cuts through a sustain.');
  return notes.filter(n=>n.t>=start&&n.t<end);
}
export function copyPhrase(notes,start,end){
  const group=rangeNotes(notes,start,end);
  return {duration:end-start,notes:group.map(n=>({...n,t:n.t-start,...(n.end!==undefined?{end:n.end-start}:{})}))};
}
export function pastePhrase(notes,clip,at,duration){
  if(!clip?.notes?.length)throw Error('Copy a phrase first.');
  if(!(at>=0&&at+clip.duration<=duration))throw Error('Phrase does not fit in the song.');
  if(rangeNotes(notes,at,at+clip.duration).length)throw Error('Destination contains notes. Choose an empty range.');
  return [...notes,...clip.notes.map(n=>({...n,t:n.t+at,...(n.end!==undefined?{end:n.end+at}:{})}))].sort((a,b)=>a.t-b.t);
}
export function mirrorPhrase(notes,start,end,lanes){
  const group=new Set(rangeNotes(notes,start,end));
  return notes.map(n=>!group.has(n)?n:{...n,lane:lanes-1-n.lane,...(n.other!==undefined?{other:lanes-1-n.other}:{})});
}
export function simplifyPhrase(notes,start,end){
  const group=rangeNotes(notes,start,end),remove=new Set();
  let i=0;for(const n of group)if(n.type==='tap'&&i++%2===1)remove.add(n);
  return notes.filter(n=>!remove.has(n));
}
export function chartHealth(notes,duration){
  let close=0,overlap=0;const laneCounts=[0,0,0,0,0];let longest=0;
  for(let i=0;i<notes.length;i++){
    const n=notes[i],prev=notes[i-1];laneCounts[n.lane]++;if(n.other!==undefined)laneCounts[n.other]++;
    if(prev){if(n.t-prev.t<.085)close++;if(n.t<(prev.end??prev.t)||n.t<=prev.t)overlap++;longest=Math.max(longest,n.t-prev.t);}
  }
  return {count:notes.length,close,overlap,laneCounts,density:notes.length/Math.max(1,duration),longest};
}
export function performanceReport(notes,sections){
  const hits=notes.filter(n=>n.state==='hit'),offsets=hits.map(n=>n.delta*1000).filter(Number.isFinite);
  const mean=offsets.length?offsets.reduce((a,b)=>a+b,0)/offsets.length:null;
  const abs=offsets.map(Math.abs).sort((a,b)=>a-b);
  const lanes=[0,1,2,3,4].map(lane=>{
    const group=notes.filter(n=>n.lane===lane||n.other===lane);
    return {lane,total:group.length,hits:group.filter(n=>n.state==='hit').length};
  });
  const phrases=sections.map(s=>{const group=notes.filter(n=>n.t>=s.start&&n.t<s.end);return {...s,total:group.length,hits:group.filter(n=>n.state==='hit').length};}).filter(s=>s.total);
  const weakest=phrases.slice().sort((a,b)=>a.hits/a.total-b.hits/b.total||b.total-a.total)[0];
  return {mean,p95:abs.length?abs[Math.ceil(abs.length*.95)-1]:null,lanes,weakest};
}
