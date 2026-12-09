const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
// Grid divisions are independent of magnetic audio anchors.
export function gridLines(start,span,width,grid){
 const beat=grid?.period>0?grid.period:1,phase=grid?.phase??0;
 const minSpace=12;
 const subdivisions=[1/16,1/8,1/4,1/2,1,2,4,8,16,32];
 const factor=subdivisions.find(f=>beat*f/span*width>=minSpace)??32;
 const step=beat*factor;
 const first=Math.ceil((start-phase)/step-1e-8),last=Math.floor((start+span-phase)/step+1e-8);
 const lines=[];
 for(let i=first;i<=last;i++){
   const time=phase+i*step, beatIndex=i*factor;
   const isBeat=Math.abs(beatIndex-Math.round(beatIndex))<1e-7;
   const isBar=isBeat&&Math.round(beatIndex)%4===0;
   lines.push({time,x:(time-start)/span*width,major:isBar,beat:isBeat,label:isBar?(grid?String(Math.floor(beatIndex/4)+1):time.toFixed(0)+'s'):''});
 }
 return {step,lines};
}
export function zoomWindow({start,span,duration,anchor,fraction,ratio}){
 const next=clamp(span/Math.max(.01,ratio),Math.min(.5,duration),Math.min(64,duration));
 const left=clamp(anchor-next*clamp(fraction,0,1),0,Math.max(0,duration-next));
 return {start:left,span:next};
}
// A dedicated fifth track carries the upper melody; backing rhythm keeps its
// original lane. For the full-mix fallback split its midrange by local pitch.
export function fiveTrackChart(notes,frames=[]){
 let i=0;
 return notes.map(n=>{
   while(i+1<frames.length&&frames[i+1].t<=n.t)i++;
   const f=frames[i];
   const map=n.source==='lead'?lane=>lane+1:n.source==='rhythm'?lane=>lane:
     lane=>lane===0?0:lane===1?(f?.pitch>300?2:1):lane+1;
   return {...n,lane:map(n.lane),...(n.other!==undefined?{other:map(n.other)}:{}),...(n.to!==undefined?{to:map(n.to)}:{})};
 });
}
