import { createWorkshop } from './workshop.mjs?v=15';
import { createRhythmGame } from './rhythm-game.mjs?v=15';

import { audibleContextTime } from './rhythm-engine.mjs?v=12';
import { latestCueIndex } from './rhythm-concert.mjs?v=10';

let concertAnalysis, concertEvents, lastCue = -1;

function clearConcert() {
  concertAnalysis?.abort();
  concertAnalysis = concertEvents = undefined;
  lastCue = -1;
}

function prepareConcert() {
  if (concertAnalysis) return concertAnalysis.ready;
  const task = new AbortController();
  concertAnalysis = task;
  task.ready = game.prepareAnalysis(tracks[idx].url, ac, task.signal)
    .then(events => {
      if (!task.signal.aborted) concertEvents = events;
    })
    .catch(() => {
      // Media that plays but cannot be decoded still has the live analyser.
      if (!task.signal.aborted) concertAnalysis = undefined;
    });
  return task.ready;
}

function concertAttack() {
  const songTime = audio.currentTime + audibleContextTime(ac) - ac.currentTime;
  const index = latestCueIndex(concertEvents, songTime);
  const fresh = index >= 0 && index !== lastCue && songTime - concertEvents[index].t < 0.10;
  lastCue = index;
  return fresh;
}

'use strict';const $=s=>document.getElementById(s),out=$('stage'),og=out.getContext('2d',{alpha:false}),pix=document.createElement('canvas'),g=pix.getContext('2d',{alpha:false});let W=270,H=480;const audio=new Audio();audio.preload='metadata';audio.volume=.8;let ac,an,source,dest,bins,wave,tracks=[],idx=-1,rec,saved,recording=false;let last=0,low=0,mid=0,high=0,rms=0,baseline=.02,fluxAvg=.005,lastBeat=-1000,beatPulse=0,beatCount=0,intervals=[],prev=new Float32Array(512),section='IDLE',energyTrend=0,sectionAt=0,themeIndex=0,confetti=[],energyHistory=[];const palettes=[['#ff49db','#42e8ff','#ffd06a','#7220ae'],['#ff6d48','#ffb0eb','#ffe15e','#a13572'],['#61b9ff','#77ffe5','#b4a5ff','#2039a9']];let seed=123;function rand(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}const city=Array.from({length:75},()=>({x:rand(),w:5+rand()*14,h:15+rand()*85,seed:rand()}));const people=Array.from({length:180},()=>({x:rand(),z:rand(),p:rand()*6.283,c:Math.floor(rand()*5),arm:rand()>.35,hat:rand()>.7})).sort((a,b)=>a.z-b.z);
function status(s){$('status').textContent=s}function reset(){lastCue=-1;resetShow();low=mid=high=rms=beatPulse=0;baseline=.02;fluxAvg=.005;prev.fill(0);lastBeat=-1000;intervals=[];beatCount=0;section='IDLE';sectionAt=0;energyTrend=0;confetti=[];energyHistory=[];themeIndex=0}
function init(){if(!ac){ac=new (window.AudioContext||window.webkitAudioContext)();an=ac.createAnalyser();an.fftSize=1024;an.smoothingTimeConstant=.58;bins=new Uint8Array(an.frequencyBinCount);wave=new Uint8Array(an.fftSize);source=ac.createMediaElementSource(audio);dest=ac.createMediaStreamDestination();source.connect(an);an.connect(ac.destination);an.connect(dest)}return ac.resume()}
function format(){const v=$('format').value==='vertical';W=v?270:480;H=v?480:270;pix.width=W;pix.height=H;out.width=v?1080:1920;out.height=v?1920:1080;og.imageSmoothingEnabled=false}format();$('format').onchange=format;
function updateOptions() {
  const select = $('song');
  select.replaceChildren(new Option('Select a track', ''));
  tracks.forEach((track, index) => select.add(new Option(track.title, index)));
  if (idx >= 0) select.value = idx;
}

function selectTrack(index) {
  if (recording || !tracks[index]) return;
  audio.pause();
  clearConcert();
  idx = index;
  audio.src = tracks[index].url;
  reset();
  updateOptions();
  game.updateRecord();
  status(tracks[index].title);
}

async function play() {
  if (idx < 0) {
    if (!tracks.length) {
      status('Import an audio file.');
      return;
    }
    selectTrack(0);
  }
  try {
    const selected = tracks[idx], mode = workspace;
    await init();
    if (mode === 'concert' && workspace === mode && selected === tracks[idx]) await prepareConcert();
    if (workspace === mode && selected === tracks[idx]) await audio.play();
  } catch (error) { status(error.message); }
}

$('song').onchange = () => {
  if ($('song').value === '') {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    clearConcert();
    idx = -1;
    reset();
    game.updateRecord();
    return;
  }
  selectTrack(Number($('song').value));
  if (workspace !== 'game') play();
};
$('file').onchange = (event) => {
  if (!event.target.files.length) return;
  const first = tracks.length;
  for (const file of event.target.files) {
    tracks.push({ file, title: file.name.replace(/\.[^.]+$/, ''), url: URL.createObjectURL(file) });
  }
  if (workspace === 'game' || idx < 0) selectTrack(first);
  else {
    updateOptions();
    status(`${tracks.length} tracks available.`);
  }
  event.target.value = '';
};
$('play').onclick = () => audio.paused ? play() : audio.pause();
$('restart').onclick = () => {
  if (recording) return;
  audio.currentTime = 0;
  reset();
  play();
};
$('volume').oninput = (event) => { audio.volume = +event.target.value; };
$('seek').oninput = (event) => {
  if (!recording && Number.isFinite(audio.duration)) {
    audio.currentTime = audio.duration * +event.target.value;
    reset();
  }
};
audio.onplay = () => {
  show.demo = false;
  $('demo').textContent = 'Preview';
  $('play').textContent = '❚❚ Pause';
};
audio.onpause = () => { $('play').textContent = '▶ Play'; };
audio.onerror = () => status('Audio could not be played.');
audio.onended = () => {
  if (recording) finish();
  else status('Performance finished.');
};
const fmt = (time) => Number.isFinite(time)
  ? Math.floor(time / 60) + ':' + String(Math.floor(time % 60)).padStart(2, '0') : '0:00';
function updateClock() {
  $('clock').textContent = fmt(audio.currentTime) + ' / ' + fmt(audio.duration);
  $('seek').value = audio.duration ? audio.currentTime / audio.duration : 0;
}
audio.ontimeupdate = audio.onloadedmetadata = audio.onemptied = updateClock;

function analyze(t,dt){if(!an||audio.paused){low*=.94;mid*=.94;high*=.94;rms*=.94;beatPulse*=.86;section=audio.ended?'FINALE':'IDLE';return}an.getByteFrequencyData(bins);an.getByteTimeDomainData(wave);let sum=0;for(const v of wave)sum+=((v-128)/128)**2;const R=Math.sqrt(sum/wave.length);const hz=ac.sampleRate/an.fftSize;function band(a,b){let start=Math.max(1,Math.floor(a/hz)),end=Math.min(bins.length,Math.max(start+1,Math.ceil(b/hz))),s=0;for(let i=start;i<end;i++)s+=bins[i]/255;return s/(end-start)}const l=band(30,180),m=band(180,2500),h=band(2500,10000);low=.72*low+.28*l;mid=.76*mid+.24*m;high=.78*high+.22*h;rms=.8*rms+.2*R;let flux=0;for(let i=1;i<Math.min(120,bins.length);i++){let v=bins[i]/255;flux+=Math.max(0,v-prev[i]);prev[i]=v}flux/=119;baseline=.985*baseline+.015*l;fluxAvg=.965*fluxAvg+.035*flux;beatPulse*=Math.pow(.89,dt*60);const liveAttack=t-lastBeat> .23&&R>.018&&((l>baseline*1.15&&flux>Math.max(.007,fluxAvg*1.45))||flux>Math.max(.028,fluxAvg*2.5));if(concertEvents ? concertAttack() : liveAttack){let gap=t-lastBeat;if(gap>.28&&gap<1.1){intervals.push(gap);if(intervals.length>12)intervals.shift()}lastBeat=t;beatCount++;beatPulse=1;if(beatCount%16===0)themeIndex=(themeIndex+1)%3;for(let i=0;i<5;i++)confetti.push({x:W*.2+Math.random()*W*.6,y:H*.42,vx:(Math.random()-.5)*45,vy:-15-Math.random()*28,life:1+Math.random(),c:i%3});if(confetti.length>90)confetti.splice(0,confetti.length-90)}
energyTrend=.995*energyTrend+.005*rms;energyHistory.push(rms);if(energyHistory.length>180)energyHistory.shift();let next=rms<.012?'QUIET':rms>Math.max(.10,energyTrend*1.38)&&low>.45?'PEAK':rms<energyTrend*.66?'BREAKDOWN':rms>energyTrend*1.12?'BUILD':'GROOVE';if(next!==section&&t-sectionAt>1.1){section=next;sectionAt=t} }
function R(x,y,w,h,c){g.fillStyle=c;g.fillRect(Math.round(x),Math.round(y),Math.max(0,Math.round(w)),Math.max(0,Math.round(h)))}function P(points,c){g.fillStyle=c;g.beginPath();points.forEach(([x,y],i)=>i?g.lineTo(Math.round(x),Math.round(y)):g.moveTo(Math.round(x),Math.round(y)));g.closePath();g.fill()}function L(x,y,X,Y,c,w=1){g.strokeStyle=c;g.lineWidth=w;g.beginPath();g.moveTo(Math.round(x)+.5,Math.round(y)+.5);g.lineTo(Math.round(X)+.5,Math.round(Y)+.5);g.stroke()}function ring(x,y,r,c,bg){for(let j=-r;j<=r;j++)for(let i=-r;i<=r;i++){let d=i*i+j*j;if(d<=r*r)R(x+i,y+j,1,1,d>=(r-2)*(r-2)?c:bg)}}function txt(s,x,y,n,c,align='center'){g.fillStyle=c;g.textAlign=align;g.font='900 '+n+'px monospace';g.fillText(s,Math.round(x),Math.round(y))}
function panel(x,y,w,h,c){R(x,y,w,h,'#10091f');R(x,y,w,1,c);R(x,y+h-1,w,1,c);R(x,y,1,h,'#70518b');R(x+w-1,y,1,h,'#39274f')}
function render(now){requestAnimationFrame(render);if(game.isOpen() || workshop.isOpen()){last=now/1000;return}let t=now/1000,dt=Math.min(.06,Math.max(.001,t-(last||t)));last=t;analyze(t,dt);
const calm = game.reducedEffects();
if (calm) t = 0;
const portrait=W<H,C=W/2,sy=H*(portrait?.20:.12),floor=H*(portrait?.70:.77),sw=portrait?W*.92:W*.84,sl=C-sw/2,sr=C+sw/2,choice=$('theme').value,p=palettes[choice==='auto'?themeIndex:choice==='neon'?0:choice==='sunset'?1:2],a=p[0],b=p[1],c=p[2],d=p[3],live=!audio.paused&&!calm,drive=calm?0:show.demo&&!live?.8:Math.min(1,rms*4+low*.22),pulse=calm?0:show.demo&&!live?Math.pow(Math.max(0,1-(t*2)%1),4):beatPulse*drive;
for(let y=0;y<H;y++){let q=y/H;R(0,y,W,1,'rgb('+Math.round(13+q*18)+','+Math.round(8+q*4)+','+Math.round(36+q*18)+')')}
for(let i=0;i<80;i++){let x=(i*97+17)%W,y=(i*53+11)%Math.floor(sy+15);R(x,y,1+(i%13===0),1,i%3===0?'#8163ae':'#34294d')}
let sunY=sy*.64,sunR=portrait?41:35;for(let y=-sunR;y<=sunR;y++){let xx=Math.sqrt(sunR*sunR-y*y);if(y>0&&Math.floor(y/4)%2===1)continue;R(C-xx,sunY+y,xx*2,1,y< -12?'#ffd072':y<8?'#ff8a89':'#ee408f')}
for(let i=0;i<city.length;i++){const o=city[i],x=o.x*W,w=o.w,h=o.h*(portrait?1:.62),y=sy+34-h;R(x,y,w,h,'#160f32');R(x,y,1,h,'#332047');if(i%5===0)R(x+w*.5,y-7,1,7,'#59427c');for(let j=3;j<h-2;j+=5)for(let k=2;k<w-2;k+=4)if((j*17+k*3+i*31)%7<3)R(x+k,y+j,1,2,i%2?'#61427a':'#244b72')}
R(0,sy+28,W,3,'#3b2153');R(0,sy+31,W,1,a);let stageTop=sy+7,stageH=floor-stageTop;if(!calm)cueShow(t,dt,live,sl,sr,floor,stageTop,drive);R(sl,stageTop,sw,stageH,'#100c22');R(sl-3,stageTop-2,sw+6,6,'#322043');for(let x=sl;x<sr;x+=12){L(x,stageTop-2,x+9,stageTop+3,'#7d5096');L(x+9,stageTop+3,x+12,stageTop-2,'#54306f')}for(let s of [-1,1]){let x=C+s*(sw/2);R(x-3,stageTop,6,stageH,'#36234d');for(let y=stageTop;y<floor;y+=9){L(x-3,y,x+3,y+8,'#77508c');L(x+3,y,x-3,y+8,'#77508c')}}
let logoY=stageTop+13;panel(C-sw*.31,logoY-12,sw*.62,portrait?32:26,a);txt('PixelDJ',C,logoY+3,portrait?22:25,'#23153e');txt('PixelDJ',C,logoY+1,portrait?22:25,'#f6e3ff');R(C-sw*.25,logoY+7,sw*.5,2,b);txt('LIVE  •  ON AIR',C,logoY+16,7,c);
let wallY=logoY+23,wallH=Math.max(20,floor-wallY-14),wallW=sw*.78;drawWall(C-wallW/2,wallY,wallW,wallH,t,p,live,drive,pulse);
for(let s of [-1,1]){let x=C+s*sw*.455;panel(x-9,wallY+1,18,wallH+5,b);for(let j=0;j<3;j++){let y=wallY+9+j*Math.max(9,(wallH-9)/3),r=j===0?4:6;ring(x,y,r,j%2?a:b,'#241439');ring(x,y,Math.max(1,Math.floor(r*.44+pulse)), '#51316e','#080716')}}
if(!calm)drawFX('back',p);lasers(t,sl,sr,stageTop,floor,p,drive,pulse,live);
let boothY=floor-13,bw=sw*.45,djY=boothY-16-((live||show.demo)?Math.round(Math.sin(t*5)*drive*2+pulse*2):0);R(C-11,djY-9,22,15,'#271644');R(C-10,djY-10,20,3,a);R(C-12,djY-5,3,8,b);R(C+9,djY-5,3,8,b);R(C-7,djY-6,14,11,'#e5a67f');R(C-7,djY-8,14,4,'#d347a7');R(C-8,djY-3,16,3,'#211938');R(C-6,djY-3,5,1,b);R(C+2,djY-3,5,1,b);R(C-2,djY+3,4,1,'#6c344c');R(C-10,djY+6,20,14,'#30214a');R(C-3,djY+8,6,7,a);let armY=djY+10-((live||show.demo)?Math.round(pulse*9):0);P([[C-10,djY+7],[C-15,armY-4],[C-18,armY-10],[C-21,armY-8],[C-16,djY+14],[C-10,djY+17]],'#d6947b');P([[C+10,djY+7],[C+20,djY+16],[C+18,djY+19],[C+7,djY+14]],'#d6947b');R(C-20,armY-9,4,2,b);
P([[C-bw/2,boothY],[C+bw/2,boothY],[C+bw/2+5,floor+6],[C-bw/2-5,floor+6]],'#201633');R(C-bw/2,boothY,bw,3,b);R(C-bw/2+4,boothY-2,10,3,'#8965b2');R(C+bw/2-14,boothY-2,10,3,'#8965b2');txt('▰',C,floor+3,16,c);for(let i=0;i<12;i++){let h=live&&bins?Math.round(bins[i*4+2]/255*8):1;R(C-bw/2+5+i*2,floor+3-h,1,h,a);R(C+bw/2-6-i*2,floor+3-h,1,h,b)}R(sl-6,floor+6,sw+12,4,'#38254f');R(sl-6,floor+6,sw+12,1,a);
fixtures(sl,sr,floor,p);if(!calm)drawFX('front',p);
for(let j=0;j<people.length;j++){const o=people[j],z=o.z,x=o.x*W,y=floor+14+z*(H-floor+7),r=Math.round(2+z*(portrait?6:5)),bounce=(live||show.demo)?Math.round((Math.sin(t*(2.4+drive*4)+o.p)*drive+pulse*.8)*r*.5):0,yy=y-bounce,coat=['#241b48','#322052','#182d49','#40234e','#2d1641'][o.c],rim=o.c%2?a:b;R(x-r,yy-r,r*2,r*2,'#151225');R(x-r+1,yy-r-1,r*2-2,1,'#2e214b');if(o.hat)R(x-r-1,yy-r-1,r*2+3,2,coat);P([[x-r,yy+r-1],[x+r,yy+r-1],[x+r*2,yy+r*2],[x+r*2,yy+r*5],[x-r*2,yy+r*5],[x-r*2,yy+r*2]],coat);R(x-r,yy-r+1,1,r*2,rim);R(x-r*2,yy+r*2,1,r*3,rim);if(o.arm){let side=o.c%2?1:-1,ax=x+side*(r*2+1+Math.round(Math.sin(t*3+o.p)*drive*3)),ay=yy-r*(1.5+drive*.8);L(x+side*r,yy+r*2,ax,ay,'#705075',Math.max(1,r*.6));R(ax-1,ay-2,2,3,rim);if(j%7===0)R(ax,ay-r,2,r+2,j%2?c:b)}if(z>.65&&j%8===0){R(x-r,yy+r*2,r*2,1,rim);R(x-r+2,yy+r*2+2,r*2-4,1,rim)}}
for(let i=calm?-1:confetti.length-1;i>=0;i--){let q=confetti[i];q.life-=dt;q.x+=q.vx*dt;q.y+=q.vy*dt;q.vy+=32*dt;if(q.life<=0){confetti.splice(i,1);continue}g.globalAlpha=Math.min(1,q.life);R(q.x,q.y,2,2,p[q.c]);g.globalAlpha=1}
if(portrait){R(8,8,4,4,a);txt('PIXELDJ',15,13,8,'#f5d8ff','left')}else{R(8,8,4,4,a);txt('PIXELDJ',15,13,8,'#f5d8ff','left')}
og.imageSmoothingEnabled=false;og.drawImage(pix,0,0,out.width,out.height);$('meter').firstElementChild.style.width=Math.min(100,rms*350)+'%';$('phase').textContent=show.demo&&!live?'SHOW PREVIEW':section;$('beat').textContent=intervals.length>3?'BEAT ~'+Math.round(60/(intervals.slice().sort((a,b)=>a-b)[Math.floor(intervals.length/2)]))+' BPM':'BEAT '+(beatCount||'—');}

// PixelDJ V3 concert director and pixel LED renderer.
const show={particles:[],beat:-1,part:'IDLE',steam:-99,flame:-99,spark:-99,burst:-99,screen:0,screenAt:0,demo:false,stats:{steam:0,flame:0,spark:0,burst:0}};
function resetShow(){show.particles=[];show.beat=-1;show.part='IDLE';show.steam=show.flame=show.spark=show.burst=-99;show.screen=0;show.screenAt=0;show.stats={steam:0,flame:0,spark:0,burst:0}}
function fxRand(a,b){return a+Math.random()*(b-a)}
function emit(kind,x,y,n,scale=1){
 for(let i=0;i<n;i++){let life,vx,vy,r;
 if(kind==='steam'){life=fxRand(.8,1.75);vx=fxRand(-9,9)*scale;vy=fxRand(-125,-85)*scale;r=fxRand(2,5)}
 else if(kind==='flame'){life=fxRand(.22,.58);vx=fxRand(-8,8)*scale;vy=fxRand(-120,-65)*scale;r=fxRand(2,5)}
 else if(kind==='spark'){life=fxRand(.65,1.2);vx=fxRand(-34,34)*scale;vy=fxRand(-115,-50)*scale;r=fxRand(1,2)}
 else if(kind==='burst'){let ang=fxRand(0,Math.PI*2),v=fxRand(22,75)*scale;life=fxRand(.8,1.7);vx=Math.cos(ang)*v;vy=Math.sin(ang)*v;r=fxRand(1,2)}
 else {life=fxRand(2,4);vx=fxRand(-12,12);vy=fxRand(-6,1);r=fxRand(4,9)}
 show.particles.push({kind,x:x+fxRand(-2,2),y:y+fxRand(-2,2),vx,vy,r,life,max:life,seed:Math.random(),px:x,py:y})}
 if(show.particles.length>440)show.particles.splice(0,show.particles.length-440)
}
function cueShow(t,dt,live,sl,sr,floor,stageTop,drive){
 const demo=show.demo&&!live,active=live||demo,energy=demo?.78:drive,beat=demo?Math.floor(t*2):beatCount,part=demo?'PEAK':section,hit=active&&beat!==show.beat;
 const peak=part==='PEAK',drop=peak&&show.part!=='PEAK',intensity=+$('fx').value;
 if(intensity===0)show.particles=[];if(active&&hit){show.beat=beat;let w=sr-sl;
 if(intensity>0&&energy>.24&&(drop||beat%8===0)&&t-show.steam>3.2){show.steam=t;show.stats.steam++}
 if(intensity>0&&energy>.37&&(drop||beat%16===0)&&t-show.flame>5){show.flame=t;show.stats.flame++}
 if(intensity>0&&energy>.25&&(drop||beat%4===0)&&t-show.spark>2.5){show.spark=t;show.stats.spark++}
 if(intensity>0&&energy>.37&&(drop||beat%32===0)&&t-show.burst>8){show.burst=t;show.stats.burst++;for(let s of [-1,1])emit('burst',(sl+sr)/2+s*w*.38,stageTop-13,Math.ceil(32*intensity),.8)}
 if(beat%8===0&&t-show.screenAt>2){show.screen=(show.screen+1)%4;show.screenAt=t}
 }
 if(hit)show.part=part;if(active){let w=sr-sl;for(let s of [-1,1]){let x=(sl+sr)/2+s*w*.35;
 if(t-show.steam<.65)emit('steam',x,floor+2,Math.ceil(dt*85*intensity));
 if(t-show.flame<.35)emit('flame',(sl+sr)/2+s*w*.23,floor+2,Math.ceil(dt*120*intensity));
 if(t-show.spark<.6)emit('spark',(sl+sr)/2+s*w*.46,floor+2,Math.ceil(dt*60*intensity))}
 if(Math.random()<dt*6*intensity)emit('haze',sl+Math.random()*w,floor+1,1)
 }
 for(let i=show.particles.length-1;i>=0;i--){let q=show.particles[i];q.life-=dt;if(q.life<=0){show.particles.splice(i,1);continue}q.px=q.x;q.py=q.y;q.x+=q.vx*dt;q.y+=q.vy*dt;
 if(q.kind==='spark'||q.kind==='burst')q.vy+=75*dt;else if(q.kind==='steam'){q.vy*=Math.pow(.47,dt);q.vx+=Math.sin(t*4+q.seed*20)*dt*6;q.r+=dt*9}else if(q.kind==='flame'){q.r+=dt*3;q.vy*=Math.pow(.6,dt)}else q.r+=dt*3}
}
function drawFX(layer,p){g.save();for(let q of show.particles){let v=q.life/q.max,k=q.kind;if(layer==='back'&&k!=='haze'&&k!=='burst')continue;if(layer==='front'&&(k==='haze'||k==='burst'))continue;
 if(k==='steam'||k==='haze'){let r=Math.max(1,Math.round(q.r)),a=(k==='steam'?.38:.09)*v;g.globalAlpha=a;R(q.x-r,q.y-r*.55,r*2,r*1.1,'#b9c8e2');R(q.x-r*.7,q.y-r,r*1.4,r*2,'#d8e5fa');g.globalAlpha=a*.7;R(q.x-r*.5,q.y-r*.8,r,r*.8,'#ffffff')}
 else if(k==='flame'){g.globalAlpha=Math.min(1,v*1.8);let r=q.r;R(q.x-r,q.y-r,r*2,r*2,v>.5?'#ff711d':'#922a3f');R(q.x-r*.5,q.y-r*.6,r,r*1.3,v>.6?'#fff6b7':'#ffbe4b')}
 else{g.globalAlpha=v;L(q.px,q.py,q.x,q.y,k==='burst'?p[Math.floor(q.seed*3)]:'#ffab45',1);R(q.x,q.y,Math.max(1,q.r),1,v>.65?'#fff5ce':k==='burst'?p[Math.floor(q.seed*3)]:'#ff9b40')}
 }g.restore()}
function drawWall(x,y,w,h,t,p,live,drive,pulse){
 g.save();g.beginPath();g.rect(x+2,y+2,w-4,h-4);g.clip();R(x,y,w,h,'#08091a');let sel=$('visual').value,mode=sel==='auto'?show.screen:+sel,cx=x+w/2,cy=y+h/2,amp=show.demo?.7:drive;
 // Spatial depth, glowing perspective graphics and discrete LED pixels.
 if(mode===0){for(let j=0;j<11;j++){let z=((j/11+t*(.18+amp*.11))%1),r=4+z*z*Math.max(w,h)*.68;g.globalAlpha=.18+z*.62;const pts=[[cx,cy-r*.64],[cx+r,cy],[cx,cy+r*.64],[cx-r,cy],[cx,cy-r*.64]];for(let i=0;i<4;i++)L(pts[i][0],pts[i][1],pts[i+1][0],pts[i+1][1],p[j%2],1+Math.floor(z*2))}g.globalAlpha=.25;for(let i=0;i<12;i++){let a=i*Math.PI/6;L(cx,cy,cx+Math.cos(a)*w,cy+Math.sin(a)*h,p[1])}}
 if(mode===1){for(let j=0;j<8;j++){let y0=y+h*(j+1)/9;for(let i=0;i<w;i+=2){let yy=y0+Math.sin(i*.065+t*(1.8+j*.15)+j)*h*.085+Math.sin(i*.12-t*2)*h*.04;g.globalAlpha=.25+j*.065;R(x+i,yy,2,2+Math.round(amp*2),p[j%3])}}}
 if(mode===2){for(let j=0;j<80;j++){let xx=(j*61+t*(2+j%7))%w,yy=(j*37+t*(1+j%4))%h;g.globalAlpha=.25+(j%7)*.09;R(x+xx,y+yy,j%9===0?3:1,j%9===0?2:1,p[j%3])}g.globalAlpha=.75;for(let j=0;j<5;j++){let r=h*(.1+j*.12)+Math.sin(t+j)*3;for(let i=0;i<80;i++){let q=i*Math.PI/40+t*.3;R(cx+Math.cos(q)*r*1.45,cy+Math.sin(q)*r*.66,2,1,p[j%3])}}}
 if(mode===3){for(let j=0;j<14;j++){let z=j/14;g.globalAlpha=.18+z*.6;let sx=cx+Math.sin(t*.65+j*.6)*w*.28,sz=h*(.1+z*.46);const pts=[[sx,cy-sz],[sx+sz*1.2,cy-sz*.3],[sx+sz*.8,cy+sz],[sx-sz*.8,cy+sz],[sx-sz*1.2,cy-sz*.3],[sx,cy-sz]];for(let k=0;k<5;k++)L(pts[k][0],pts[k][1],pts[k+1][0],pts[k+1][1],p[j%3])}}
 g.globalAlpha=.8;for(let i=0;i<48;i++){let v=show.demo?.35+.3*Math.sin(t*4+i*.4):live&&bins?bins[Math.floor(1+Math.pow(i/47,1.7)*120)]/255:0;let bh=Math.max(1,Math.round(v*h*.34/3)*3),bw=(w-6)/48;for(let j=0;j<bh;j+=3)R(x+3+i*bw,y+h-4-j,Math.max(1,bw-1),2,j>h*.17?p[2]:i%2?p[0]:p[1])}
 g.globalAlpha=1;let n=Math.floor(Math.min(w*.145,h*.29));txt('PixelDJ',cx+1,cy+Math.round(n*.34)+2,n,'#100a20');txt('PixelDJ',cx,cy+Math.round(n*.34),n,'#f7eaff');R(cx-w*.13,cy+n*.46,w*.26,1,p[2]);txt(['HYPERSPACE','WAVEFORM','STARFIELD','PRISM'][mode],cx,cy+n*.46+8,6,p[1]);g.globalAlpha=.16;for(let i=y+2;i<y+h;i+=3)R(x,i,w,1,'#050612');g.restore();
 R(x-2,y-2,w+4,2,p[1]);R(x-2,y+h,w+4,2,p[0]);for(let i=x;i<x+w;i+=12){R(i,y-3,3,1,p[2]);R(i,y+h+2,3,1,p[2])}
}
function lasers(t,sl,sr,top,floor,p,drive,pulse,live){
 let demo=show.demo&&!live,energy=demo?.74:drive;g.save();g.globalCompositeOperation='screen';const n=6;for(let i=0;i<n;i++){let x=sl+8+i*(sr-sl-16)/(n-1),y=top+3,side=i<3?-1:1,phase=t*(.32+energy*.28)+i*.95,tx=W/2+Math.sin(phase)*W*.53,ty=floor+H*.07;
 // lamp housing, motorized yoke, soft volumetric beam and bright core.
 g.globalAlpha=.12+energy*.14;P([[x-2,y],[x+2,y],[tx+14,ty],[tx-14,ty]],p[i%3]);g.globalAlpha=.42+energy*.28;L(x,y,tx,ty,p[i%3],1);g.globalAlpha=.85;R(x-3,y-2,6,4,'#554368');R(x-2,y+1,4,2,p[i%3]);if(i===0||i===5){let lx=x,ly=y+4;for(let j=-3;j<=3;j++){let ex=W/2+side*W*.25+Math.sin(t*.55+i)*W*.25+j*(7+energy*6),ey=H*.76;g.globalAlpha=.23+energy*.35;L(lx,ly,ex,ey,p[(i+j+12)%3],1);g.globalAlpha=.08;P([[lx,ly],[ex-3,ey],[ex+3,ey]],p[(i+j+12)%3])}}}g.restore()
}
function fixtures(sl,sr,floor,p){let w=sr-sl,c=(sl+sr)/2;for(let s of [-1,1])for(let k of [.23,.35,.46]){let x=c+s*w*k;R(x-3,floor,6,5,'#0b0813');R(x-3,floor,6,1,'#746382');R(x-1,floor-1,2,1,k===.35?'#d8e5fa':k===.23?'#ffa24e':p[2])}}

$('demo').onclick=()=>{show.demo=!show.demo;resetShow();$('demo').textContent=show.demo?'Stop':'Preview';};

const game = createRhythmGame({
  getTrack: () => tracks[idx],
  async initAudio() {
    await init();
    return ac;
  },
  prepare() {
    audio.pause();
    show.demo = false;
    $('demo').textContent = 'Preview';
  },
  volume: () => audio.volume,
  status,
});

const workshop = createWorkshop({
  getTrack: () => tracks[idx], initAudio: async () => { await init(); return ac; },
  prepare() { audio.pause(); clearConcert(); show.demo = false; }, timingOffset: game.timingOffset,
  decoded: game.decoded, volume: () => audio.volume, status, updateRecord: game.updateRecord,
  testPlay() { $('rh-part').value = 'custom'; game.loadGame(); },
});

let workspace = 'game';
const modes = [...document.querySelectorAll('#modebar [data-mode]')];
for (const button of modes) {
  button.addEventListener('click', () => {
    workspace = button.dataset.mode;
    if (workspace !== 'concert') clearConcert();
    else if (!audio.paused && idx >= 0 && ac) void prepareConcert();
    $('dashboard').dataset.mode = workspace;
    for (const tab of modes) tab.setAttribute('aria-pressed', tab === button);
    $('gamebar').hidden = workspace !== 'game';
    $('transport').hidden = $('concert-meter').hidden = workspace === 'game';
    $('studio').hidden = workspace !== 'studio';
    if (workspace === 'game') {
      audio.pause();
      show.demo = false;
      $('demo').textContent = 'Preview';
    }
  });
}

fetch('./library.json?v=15')
  .then((response) => {
    if (!response.ok) throw new Error('Library unavailable.');
    return response.json();
  })
  .then((library) => {
    tracks.push(...library.map((track) => ({ ...track, library: true })));
    updateOptions();
    if (idx < 0 && tracks.length) selectTrack(0);
  })
  .catch(() => { if (idx < 0) status('Import music to begin.'); });

function report(message) {
  if (game.isOpen()) game.notify(message);
  else status(message);
}

const app = $('app');
const fullscreenButtons = [$('full'), $('rh-full')];
async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (document.fullscreenEnabled && app.requestFullscreen) await app.requestFullscreen();
    else report('Browser fullscreen is unavailable.');
  } catch (error) {
    report(error.message);
  }
}
for (const button of fullscreenButtons) button.onclick = toggleFullscreen;
document.addEventListener('fullscreenchange', () => {
  for (const button of fullscreenButtons) {
    button.textContent = document.fullscreenElement ? '✕' : '⛶';
    button.setAttribute('aria-label', document.fullscreenElement ? 'Exit fullscreen' : 'Enter fullscreen');
  }
});

function lockRecording(value) {
  recording = value;
  for (const id of ['format', 'song', 'file', 'seek', 'restart', 'play', 'record', 'ws-open']) $(id).disabled = value;
  for (const button of modes) button.disabled = value;
  $('stop').disabled = !value;
}

function finish() {
  if (rec?.state === 'recording') rec.stop();
}

$('record').onclick = async () => {
  if (recording) return;
  if (idx < 0) {
    if (!tracks.length) { status('Import a track first.'); return; }
    selectTrack(0);
  }
  if (!window.MediaRecorder || !out.captureStream) {
    status('Recording is unavailable in this browser.');
    return;
  }

  lockRecording(true);
  $('stop').disabled = true;
  audio.pause();
  let videoTracks = [];
  let failure;
  try {
    await init();
    audio.currentTime = 0;
    reset();
    const chunks = [];
    videoTracks = out.captureStream(30).getVideoTracks();
    const stream = new MediaStream([...videoTracks, ...dest.stream.getAudioTracks()]);
    const mime = ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/mp4']
      .find((type) => MediaRecorder.isTypeSupported(type));
    const session = new MediaRecorder(stream, {
      ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: 6000000, audioBitsPerSecond: 192000,
    });
    rec = session;
    session.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    session.onerror = (event) => { failure = event.error?.message || 'Recording failed.'; };
    session.onstop = () => {
      videoTracks.forEach((track) => track.stop());
      audio.pause();
      rec = null;
      lockRecording(false);
      if (failure || !chunks.length) {
        status(failure || 'No video was recorded.');
        return;
      }
      const type = session.mimeType || 'video/webm';
      const blob = new Blob(chunks, { type });
      if (saved) URL.revokeObjectURL(saved);
      saved = URL.createObjectURL(blob);
      $('dl').href = saved;
      $('dl').download = `PixelDJ-${Date.now()}.${type.includes('mp4') ? 'mp4' : 'webm'}`;
      $('dl').hidden = false;
      status(`Video ready to save · ${(blob.size / 1048576).toFixed(1)} MB`);
    };
    session.start(1000);
    $('stop').disabled = false;
    await audio.play();
    void prepareConcert();
    if (session.state === 'recording') status('Recording full song · stops at song end');
  } catch (error) {
    failure = `Recording: ${error.message}`;
    if (rec?.state === 'recording') {
      rec.stop();
    } else {
      videoTracks.forEach((track) => track.stop());
      rec = null;
      lockRecording(false);
    }
    status(failure);
  }
};
$('stop').onclick = finish;
requestAnimationFrame(render);
