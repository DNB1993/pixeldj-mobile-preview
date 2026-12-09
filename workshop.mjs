import {gridLines,zoomWindow} from './timeline-grid.mjs?v=17';
import {songSections,sectionAt,waveform,rangeNotes,copyPhrase,pastePhrase,mirrorPhrase,simplifyPhrase,chartHealth} from './festival-tools.mjs?v=17';
import { buildMusicMap, snapMusicNote, snapMusicChart } from './workshop-smart.mjs?v=17';
import { adjustObject, createObject } from './workshop-magnet.mjs?v=17';
import { analyze, detectBeatGrid, clamp, correctedSongTime, DIFFICULTIES, inputTimestamp, LANES, RhythmPlayback } from './rhythm-engine.mjs?v=17';
import { ChartEditor, gestureNotes, parseChart, readChart, songIdentity, validateNotes } from './workshop-engine.mjs?v=17';

const $ = id => document.getElementById(id);
const ws = name => $('ws-' + name);
const say = message => { ws('status').textContent = message; };
const seconds = t => t.toFixed(3) + ' s';

export function createWorkshop({ getTrack, initAudio, decoded, volume, status, updateRecord, testPlay, timingOffset = () => 0, prepare = () => {} }) {
  const screen = $('workshop'), timeline = ws('timeline'), ctx = timeline.getContext('2d');
  let task, editor, playback, lanes, selected, limit, frame, starting = false;
  let sections=[], wave=[], clipboard=null, loop=false, loopStart=0;
  const pointers=new Map();let pinch=null,viewLeft=null,zoomValue=4;
  let drag, beatGrid, musicMap, songLevel, instrumental=[], capture = false, captureFloor = 0, completed = [];
  const held = new Map();
  const playing = () => !!playback?.source;
  const position = stamp => clamp(playback.time(stamp), playing() ? playback.position : 0, limit ?? editor.target.duration);
  const capturePosition = stamp => playing() ? clamp(correctedSongTime(playback,inputTimestamp(stamp),timingOffset()),captureFloor,limit) : position(inputTimestamp(stamp));
  const span = () => Math.min(zoomValue, editor.target.duration);
  const viewStart = t => clamp(!playing()&&viewLeft!==null?viewLeft:t-span()/2,0,Math.max(0,editor.target.duration-span()));
  function resetView(){viewLeft=null;drag=null;}
  function setZoom(value){
    zoomValue=value;
    const select=ws('zoom'),key=String(+value.toFixed(3));
    select.querySelector('option[data-custom]')?.remove();
    const match=[...select.options].find(o=>Math.abs(Number(o.value)-value)<.0005);
    if(match)select.value=match.value;
    else{const opt=new Option(value.toFixed(value<2?2:1)+' s',key);opt.dataset.custom='true';select.add(opt);select.value=key;}
  }
  function zoomAt(fraction,ratio,original){
    const current=original||{start:viewStart(position()),span:span()};
    const f=clamp(fraction,0,1),anchor=current.anchor??current.start+current.span*f;
    const result=zoomWindow({...current,duration:editor.target.duration,anchor,fraction:f,ratio});
    setZoom(result.span);viewLeft=result.start;draw();
  }

  function ensureMusicMap(){
    if(!musicMap){
      const frames=analyze(playback.buffer);
      musicMap=buildMusicMap(playback.buffer,frames,instrumental);
      beatGrid=musicMap.grid;
      sections=songSections(frames,playback.buffer.duration,beatGrid);
      wave=waveform(playback.buffer);
    }
    return musicMap;
  }
  function smart(note,exclude,head=true,tail=true){
    return snapMusicNote(note,ensureMusicMap(),{head,tail,neighbors:editor.notes.filter(n=>n!==exclude),min:0,max:editor.target.duration});
  }
  function magnet(exclude) {
    const mode = ws('grid').value;
    if (mode === 'beat' || mode === 'half') return beatGrid ? {step:beatGrid.period/(mode==='half'?2:1),phase:beatGrid.phase} : {};
    if (mode === 'notes') return {anchors:editor.notes.filter(n=>n!==exclude).flatMap(n=>[n.t,...(n.end===undefined?[]:[n.end])])};
    return {step:Number(mode)||0};
  }
  function options(exclude, snap=true) {
    return {duration:editor.target.duration,lanes,magnet:snap?magnet(exclude):{}};
  }
  function change(note, changes, snap=true) {
    let next=adjustObject(note,changes,options(note,snap));
    if(snap&&ws('grid').value==='smart')next=smart(next,note,changes.t!==undefined,changes.end!==undefined);
    editor.edit(editor.notes.map(n=>n===note?next:n));
    selected=next;
    playback.position=next.t;
    refresh();
  }
  ws('grid').onchange=()=>{
    const mode=ws('grid').value;
    if(editor&&(mode==='beat'||mode==='half')&&beatGrid===undefined) {
      beatGrid=detectBeatGrid(analyze(playback.buffer),editor.target.duration);
    }
    if((mode==='beat'||mode==='half')&&!beatGrid){
      ws('grid').value='0';refresh('No reliable beat grid. Use free placement or the timing grid.');return;
    }
    if(mode==='smart')ensureMusicMap();
    draw();
  };
  ws('zoom').onchange=()=>{resetView();setZoom(Number(ws('zoom').value));draw();};

  function draw() {
    if (!editor) return;
    const t = position(), start = drag?.kind === "pan" ? viewStart(t) : drag?.start ?? viewStart(t), range = span();
    ws('time').textContent = seconds(t);
    ws('seek').value = t;
    const phrase=sectionAt(sections,t);
    if(phrase)ws('section').value=String(phrase.index);
    const w = timeline.clientWidth, h = timeline.clientHeight;
    const scale = Math.min(2, devicePixelRatio);
    if (timeline.width !== Math.round(w * scale) || timeline.height !== Math.round(h * scale)) {
      timeline.width = Math.round(w * scale);
      timeline.height = Math.round(h * scale);
    }
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const x = time => (time - start) * w / range;
    const row = h / lanes;
    // Full-size lane surfaces, time ruler and playhead.
    for(let lane=0;lane<lanes;lane++){
      ctx.fillStyle=LANES[lane].color;ctx.globalAlpha=.055;ctx.fillRect(0,lane*row,w,row);ctx.globalAlpha=1;
    }
    // Equal rows and integer-indexed subdivisions share one coordinate transform.
    const grid=gridLines(start,range,w,beatGrid);
    for (let lane = 1; lane < lanes; lane++){
      ctx.fillStyle='#62576c';ctx.fillRect(0,Math.round(row*lane),w,1);
    }
    for(const line of grid.lines){
      ctx.fillStyle=line.major?'#806897':line.beat?'#524660':'#383041';
      ctx.fillRect(Math.round(line.x),0,line.major?2:1,h);
      if(line.major){ctx.font='10px system-ui';ctx.fillStyle='#dec5f4';ctx.fillText(line.label,Math.round(line.x)+3,11);}
    }
    // Real audio envelope behind notes, with phrase borders and the musical ruler.
    ctx.fillStyle='#b4a1d7';ctx.globalAlpha=.12;
    for(let px=0;px<w;px+=2){
      const i=Math.min(wave.length-1,Math.max(0,Math.floor((start+px/w*range)/editor.target.duration*wave.length)));
      const amp=(wave[i]||0)*h*.42;ctx.fillRect(px,h/2-amp,2,amp*2);
    }
    ctx.globalAlpha=1;
    for(const phrase of sections){
      if(phrase.start<start||phrase.start>start+range)continue;
      ctx.fillStyle='#bfa5ec';ctx.globalAlpha=.55;ctx.fillRect(x(phrase.start),0,2,h);
      ctx.globalAlpha=1;ctx.font='10px system-ui';ctx.fillText(phrase.label,x(phrase.start)+4,24);
    }
    // Magnetic audio targets are small ruler ticks, not additional grid lines.
    if(ws('grid').value==='smart'&&musicMap){
      for(const a of musicMap.anchors){
        if(a.t<start)continue;if(a.t>start+range)break;
        if(a.kind==='grid')continue;
        ctx.fillStyle=a.kind==='instrument'||a.kind==='melody'?'#c8a0ff':a.kind==='release'?'#80bfae':'#826f9c';
        ctx.globalAlpha=.7;ctx.fillRect(Math.round(x(a.t)),13,2,a.kind==='instrument'?6:3);
      }ctx.globalAlpha=1;
    }
    ctx.font = '11px system-ui';
    LANES.slice(0, lanes).forEach(({ key, color }, lane) => {
      ctx.fillStyle = color;
      ctx.fillText(String(lane+1)+' · '+key, 5, row * (lane + .5) + 4);
    });
    const visible=editor.notes.filter(n=>!(drag?.preview&&drag.note===n));
    if(drag?.preview)visible.push(drag.preview);
    for (const note of visible) {
      if ((note.end ?? note.t) < start || note.t > start + range) continue;
      const head=x(note.t), tail=x(note.end??note.t);
      const active=note===selected||note===drag?.preview;
      const height=Math.min(34,row*.52);
      if(note.type==='chord'){
        ctx.strokeStyle='#e5d7f5';ctx.lineWidth=3;
        ctx.beginPath();ctx.moveTo(head,row*(note.lane+.5));ctx.lineTo(head,row*(note.other+.5));ctx.stroke();
      }
      for (const lane of note.type === 'chord' ? [note.lane,note.other] : [note.lane]) {
        const y=row*(lane+.5), top=y-height/2;
        ctx.fillStyle=LANES[lane].color;
        if(note.type==='hold'){
          ctx.globalAlpha=.6;ctx.fillRect(head,top,Math.max(8,tail-head),height);ctx.globalAlpha=1;
          ctx.fillRect(tail-4,top-3,8,height+6);
        }
        ctx.fillRect(head-6,top,12,height);
        if(active){
          ctx.strokeStyle='white';ctx.lineWidth=1.5;ctx.strokeRect(head-8,top-3,Math.max(16,tail-head+14),height+6);
        }
      }
    }
    ctx.fillStyle = '#fff';
    ctx.fillRect(clamp(x(t), 0, w - 2), 0, 2, h);
  }

  function refresh(message) {
    if (!editor) return;
    if (!editor.notes.includes(selected)) selected = null;
    if (!playing()) {
      ws('notes').replaceChildren(new Option('Select note · ' + editor.notes.length, ''));
      editor.notes.forEach((n, i) => {
        const names = LANES[n.lane].name + (n.type === 'chord' ? ' + ' + LANES[n.other].name : '');
        ws('notes').add(new Option(seconds(n.t) + ' · ' + names + ' ' + n.type, i));
      });
      ws('notes').value = selected ? String(editor.notes.indexOf(selected)) : '';
      for (const name of ['delete', 'earlier', 'later', 'move']) ws(name).disabled = !selected;
      ws('undo').disabled = !editor.undoStack.length;
      ws('redo').disabled = !editor.redoStack.length;
      ws('test').disabled = !editor.notes.length;
      ws('properties').hidden = !selected;
      ws('tail-label').hidden = selected?.type !== 'hold';
      ws('other-label').hidden = selected?.type !== 'chord';
      if(selected){
        ws('lane').value=selected.lane;
        if(selected.type==='hold')ws('length').value=(selected.end-selected.t).toFixed(3);
        if(selected.type==='chord')ws('other').value=selected.other;
      }
    }
    try { validateNotes(editor.notes, editor.target); }
    catch (error) { message = error.message; }
    say(message || (playing() ? (capture ? 'Recording · tap or hold the pads' : 'Listening · no notes recorded') : editor.dirty ? 'Unsaved edits · ' + editor.notes.length + ' notes' : 'Navigate freely · choose + Tap, Sustain or Chord to add.'));
    draw();
  }

  function flush() {
    if (!completed.length) return;
    const grid = ws('grid').value !== '0';
    let notes = gestureNotes(completed);
    if(ws('grid').value==='smart') notes=snapMusicChart(notes,ensureMusicMap(),{min:captureFloor,max:limit,neighbors:editor.notes});
    else if(grid) notes=notes.map(n=>adjustObject(n,{t:n.t},options(n)));
    // A snap at a punch boundary must never put the replacement into a neighboring range.
    if (grid && notes.some(n => n.t < captureFloor || n.t >= limit || n.end > limit)) {
      notes = gestureNotes(completed);
    }
    const split = completed.length > 2 && notes.length === completed.length;
    completed = [];
    editor.edit([...editor.notes, ...notes]);
    selected = notes.at(-1);
    refresh(split ? 'Recorded individual notes. Chords support two short presses.' : undefined);
  }

  function pause(message) {
    if (!playing()) return;
    playback.pause();
    playback.position = clamp(playback.position, 0, limit);
    for (const p of held.values()) completed.push({ ...p, end: Math.max(p.t, playback.position) });
    held.clear();
    for (const pad of ws('pads').children) pad.classList.remove('active');
    flush();
    editor.endRange();
    captureFloor = 0;
    cancelAnimationFrame(frame);
    screen.classList.remove('live','listening');
    capture = false;
    ws('play').textContent = '● Record';
    ws('listen').textContent = '▶ Listen';
    ws('listen').disabled = ws('play').disabled = false;
    ws('rate').disabled = false;
    limit = editor.target.duration;
    refresh(message);
  }

  function tick() {
    if (!playing()) return;
    if(playback.time()>=limit){
      if(loop&&!capture){playback.position=loopStart;playback.start(0,Number(ws('rate').value));}
      else return pause('End of recording range.');
    }
    draw();
    frame = requestAnimationFrame(tick);
  }

  async function start(range, record = true) {
    if (!editor || starting || playing()) return;
    const session = task;
    starting = true;
    try {
      await initAudio();
      if (task !== session || document.hidden) return;
      resetView();
      capture = record;
      ws("edit").hidden = true;
      if (range) {
        if(record)editor.beginRange(...range);
        playback.position = range[0];
      } else if (playback.position >= editor.target.duration) playback.position = 0;
      limit = range?.[1] ?? editor.target.duration;
      playback.start(0, Number(ws('rate').value));
      captureFloor = playback.position;
      screen.classList.add('live');
      screen.classList.toggle('listening',!capture);
      ws('play').textContent = capture ? 'Ⅱ Pause' : '● Record';
      ws('listen').textContent = capture ? '▶ Listen' : 'Ⅱ Pause';
      ws('play').disabled = !capture;
      ws('listen').disabled = capture;
      ws('rate').disabled = true;
      refresh();
      tick();
    } catch (error) {
      if (editor?.recordingRange) { editor.endRange(); editor.undo(); }
      limit = editor?.target.duration;
      refresh(error.message);
    }
    finally { if (session === task) starting = false; }
  }

  function down(id, lane, stamp) {
    if (held.has(id) || !playing() || !capture) return;
    const t = capturePosition(stamp);
    if (t >= limit) return say('Move the cursor before the end to add a note.');
    held.set(id, { t, lane });
    ws('pads').children[lane].classList.add('active');
  }

  function up(id, stamp, canceled) {
    const p = held.get(id);
    if (!p) return;
    held.delete(id);
    if (!canceled) completed.push({ ...p, end: Math.max(p.t, capturePosition(stamp)) });
    if (![...held.values()].some(n => n.lane === p.lane)) ws('pads').children[p.lane].classList.remove('active');
    if (!held.size) flush();
    if (canceled) say('Interrupted press canceled.');
  }

  function close() {
    if (playing()) pause();
    loop=false;
    if (editor?.dirty && !confirm('Leave Workshop and discard unsaved edits?')) return false;
    task?.abort();
    playback?.dispose();
    editor = playback = selected = task = null;
    starting = false;
    drag = null;pointers.clear();pinch=null;viewLeft=null;
    held.clear();
    completed = [];
    ws('edit').hidden = true;
    screen.hidden = true;
    $('dashboard').hidden = false;
    document.body.classList.remove('workshop-open');
    updateRecord();
    ws('open').focus();
    return true;
  }

  async function open() {
    const track = getTrack(), level = $('rh-level').value;
    if (!track) return status('Select or import a song first.');
    prepare();
    const session = new AbortController();
    task = session;
    ws('track').textContent = track.title + ' · ' + level;
    ws('ready').hidden = true;
    $('dashboard').hidden = true;
    screen.hidden = false;
    screen.scrollTop = 0;
    ws('back').focus();
    document.body.classList.add('workshop-open');
    say('Opening audio…');
    try {
      const context = await initAudio();
      session.signal.throwIfAborted();
      const [buffer, song] = await Promise.all([decoded(track, context, session.signal), songIdentity(track)]);
      session.signal.throwIfAborted();
      const target = { song, level, duration: buffer.duration };
      editor = new ChartEditor(target, readChart(localStorage, target));
      playback = new RhythmPlayback(context, buffer, volume());
      context.addEventListener('statechange', () => {
        if (context.state !== 'running') pause('Audio interrupted.');
      }, { signal: session.signal });
      lanes = DIFFICULTIES[level].lanes;
      screen.style.setProperty('--ws-lanes',lanes);
      limit = buffer.duration;
      ws('from').value = 0;
      ws('to').value = ws('seek').max = limit;
      ws('grid').value = 'smart';ws('type').value='navigate';resetView();pointers.clear();pinch=null;setZoom(4);beatGrid=undefined;musicMap=undefined;instrumental=[];songLevel=null;ws('load-level').hidden=true;
      if(track.melodyChart){
        try{
          const res=await fetch(track.melodyChart,{signal:session.signal});
          if(res.ok){
            const data=await res.json();
            if(data.song===track.url&&Math.abs(data.duration-buffer.duration)<.025){
              instrumental=data.charts?.expert||[];
              const notes=(data.charts?.[level]||[]).map(({source,...n})=>n);
              try{validateNotes(notes,target);if(notes.length){songLevel=notes;ws('load-level').hidden=false;}}catch{}
            }
          }
        }catch(e){if(session.signal.aborted)throw e;}
      }
      session.signal.throwIfAborted();
      ensureMusicMap();
      loop=false;clipboard=null;ws('loop').setAttribute('aria-pressed','false');
      ws('section').replaceChildren(...sections.map(s=>new Option(s.label+' · '+s.start.toFixed(1)+'s',s.index)));
      for(const name of ['lane','other'])ws(name).replaceChildren(...LANES.slice(0,lanes).map((l,i)=>new Option(l.name,i)));
      ws('pads').replaceChildren(...LANES.slice(0, lanes).map(({ name, color }, lane) => {
        const pad = document.createElement('button');
        pad.textContent = String(lane+1)+' · '+name;
        pad.style.setProperty('--lane', color);
        pad.onpointerdown = e => {
          if (e.button !== 0) return;
          if (e.isTrusted) pad.setPointerCapture(e.pointerId);
          down(e.pointerId, lane, e.timeStamp);
        };
        pad.onpointerup = e => up(e.pointerId, e.timeStamp, false);
        pad.onpointercancel = pad.onlostpointercapture = e => up(e.pointerId, e.timeStamp, true);
        pad.onclick = e => {
          if (!e.detail && !playing() && !e.pointerType && ['tap','hold','chord'].includes(ws('type').value)) place(lane, playback.position);
        };
        return pad;
      }));
      ws('ready').hidden = false;
      refresh();
    } catch (error) { if (task === session) say(error.message); }
  }

  function place(lane, t) {
    if (!["tap","hold","chord"].includes(ws("type").value)) return;
    if (t >= limit) return say('Move the cursor before the end to add a note.');
    let note = createObject(ws('type').value,t,lane,options());
    if(ws('grid').value==='smart')note=smart(note,null,true,note.type==='hold');
    selected = note;
    editor.edit([...editor.notes, note]);
    refresh();
  }

  function laneKey(event, pressed) {
    if (!editor || !ws('edit').hidden || event.ctrlKey || event.altKey || event.metaKey ||
        event.target.closest?.('input, select, textarea')) return;
    const lane = LANES.slice(0, lanes).findIndex(l => event.code === 'Key' + l.key);
    if (lane < 0) return;
    event.preventDefault();
    if (pressed && !event.repeat) down(event.code, lane, event.timeStamp);
    if (!pressed) up(event.code, event.timeStamp, false);
  }
  window.addEventListener('keydown', e => laneKey(e, true));
  window.addEventListener('keyup', e => laneKey(e, false));

  ws('open').onclick = open;
  ws('back').onclick = close;
  ws('play').onclick = () => playing() ? pause() : start();
  ws('listen').onclick = () => {
    if(playing())return pause();
    if(loop){const p=sectionAt(sections,position());loopStart=p.start;return start([p.start,p.end],false);}
    return start(undefined,false);
  };
  function jump(i){
    if(!editor||playing())return;
    const p=sections[Math.max(0,Math.min(sections.length-1,i))];if(!p)return;
    resetView();playback.position=p.start;draw();
  }
  ws('section').onchange=()=>jump(Number(ws('section').value));
  ws('prev').onclick=()=>jump(Number(ws('section').value)-1);
  ws('next').onclick=()=>jump(Number(ws('section').value)+1);
  ws('loop').onclick=()=>{loop=!loop;ws('loop').setAttribute('aria-pressed',String(loop));say(loop?'Loop phrase · press Listen':'Loop off');};
  const bounds=()=>[ws('from').valueAsNumber,ws('to').valueAsNumber];
  const checkRange=()=>{const [a,b]=bounds();if(b>editor.target.duration)throw Error('Range exceeds song');rangeNotes(editor.notes,a,b);return [a,b];};
  function reportHealth(){
    const h=chartHealth(editor.notes,editor.target.duration);
    ws('health').textContent=h.count+' notes · '+h.density.toFixed(1)+'/s · '+h.overlap+' overlaps · '+h.close+' very close pairs. Range: '+bounds().map(t=>t.toFixed(2)).join('–')+' s';
  }
  function transform(fn,message){
    try{const notes=fn();validateNotes(notes,editor.target);editor.edit(notes);selected=null;refresh(message);ws('edit').hidden=true;}
    catch(e){say(e.message);ws('health').textContent=e.message;}
  }
  ws('copy').onclick=()=>{try{clipboard=copyPhrase(editor.notes,...checkRange());ws('health').textContent='Copied '+clipboard.notes.length+' notes';}catch(e){ws('health').textContent=e.message;}};
  ws('paste').onclick=()=>transform(()=>pastePhrase(editor.notes,clipboard,position(),editor.target.duration),'Phrase pasted · Undo available');
  ws('mirror').onclick=()=>transform(()=>mirrorPhrase(editor.notes,...checkRange(),lanes),'Range mirrored · Undo available');
  ws('thin').onclick=()=>transform(()=>simplifyPhrase(editor.notes,...checkRange()),'Range simplified · Undo available');
  ws('snap-range').onclick=()=>transform(()=>{
    const [a,b]=checkRange(),group=rangeNotes(editor.notes,a,b),rest=editor.notes.filter(n=>!group.includes(n));
    return [...rest,...snapMusicChart(group,ensureMusicMap(),{min:a,max:b,neighbors:rest})].sort((a,b)=>a.t-b.t);
  },'Range snapped · Undo available');
  ws('use-phrase').onclick=()=>{const p=sectionAt(sections,position());ws('from').value=p.start;ws('to').value=p.end;reportHealth();};
  ws('type').onchange = () => {drag=null;draw();say(ws('type').value==='navigate'?'Navigate · swipe to seek · pinch to zoom':ws('type').value==='edit'?'Edit · drag objects; swipe empty space to navigate':'Tap to add · swipe empty space to navigate');};
  ws('more').onclick = () => {ws('edit').hidden=false;};
  ws('tools-close').onclick = () => {ws('edit').hidden=true;};
  for(const button of ws('tool-tabs').querySelectorAll('button'))button.onclick=()=>{
    for(const b of ws('tool-tabs').querySelectorAll('button'))b.setAttribute('aria-pressed',String(b===button));
    for(const tab of ['note','range','files','phrase'])ws('tool-'+tab).hidden=tab!==button.dataset.tool;
    if(button.dataset.tool==='phrase')reportHealth();
  };
  ws('seek').oninput = e => {
    const value = Number(e.target.value);
    pause();
    resetView();playback.position = value;
    draw();
  };
  ws('notes').onchange = e => {
    selected = editor.notes[e.target.value];
    if (selected) {resetView();playback.position = clamp(selected.t, 0, limit);}
    refresh();
  };
  function point(e, start) {
    const rect = timeline.getBoundingClientRect();
    return {
      t: start + clamp((e.clientX - rect.left) / rect.width, 0, 1) * span(),
      lane: clamp(Math.floor((e.clientY - rect.top) / rect.height * lanes), 0, lanes - 1),
    };
  }

  timeline.onpointerdown = e => {
    if (!editor || playing() || e.button !== 0) return;
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(e.isTrusted)timeline.setPointerCapture(e.pointerId);
    if(pointers.size===2){
      const [a,b]=[...pointers.values()],rect=timeline.getBoundingClientRect();
      const fraction=clamp(((a.x+b.x)/2-rect.left)/rect.width,0,1);
      const start=viewStart(position()),width=span();
      pinch={distance:Math.max(8,Math.hypot(a.x-b.x,a.y-b.y)),start,span:width,anchor:start+width*fraction};
      drag=null;draw();return;
    }
    if(pinch||pointers.size>1||drag)return;
    const start = viewStart(position()), { t, lane } = point(e, start);
    const margin = 12 / timeline.clientWidth * span();
    const note = editor.notes.find(n => (n.lane === lane || n.other === lane)
      && n.t <= t + margin && (n.end ?? n.t) >= t - margin);
    const resize=note?.type==='hold'&&Math.abs(note.end-t)<margin&&Math.abs(note.end-t)<Math.abs(note.t-t);
    drag = { id: e.pointerId, start, note, t, lane, x: e.clientX, y:e.clientY, cursor:position(), viewLeft, resize, kind:note&&ws('type').value!=='navigate'?'object':'pending', moved:false };
    if (note && drag.kind==='object') { selected = note; refresh(resize?'Drag the tail to resize.':'Drag to move this object.'); }
  };
  function preview(e, origin) {
    const {t,lane}=point(e,origin.start);
    let next = origin.resize
      ? adjustObject(origin.note,{end:origin.note.end+t-origin.t},options(origin.note))
      : adjustObject(origin.note,{t:origin.note.t+t-origin.t,lane:origin.note.lane+lane-origin.lane},options(origin.note));
    if(ws('grid').value==='smart')next=smart(next,origin.note,!origin.resize,origin.resize);
    return next;
  }
  timeline.onpointermove=e=>{
    if(pointers.has(e.pointerId))pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(pinch){
      if(pointers.size>=2){
        const [a,b]=[...pointers.values()],rect=timeline.getBoundingClientRect();
        const fraction=clamp(((a.x+b.x)/2-rect.left)/rect.width,0,1);
        zoomAt(fraction,Math.hypot(a.x-b.x,a.y-b.y)/pinch.distance,pinch);
      }return;
    }
    if(drag?.id!==e.pointerId||playing())return;
    if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)>7)drag.moved=true;
    if(drag.kind!=='object' && drag.moved){
      drag.kind='pan';
      const delta=-(e.clientX-drag.x)/timeline.clientWidth*span();
      if(drag.viewLeft!==null)viewLeft=clamp(drag.viewLeft+delta,0,Math.max(0,limit-span()));
      playback.position=clamp(drag.cursor+delta,0,limit);
      draw();return;
    }
    if(drag.kind==='object'&&drag.note&&drag.moved)try{drag.preview=preview(e,drag);draw();}catch{}
  };
  timeline.onpointerup = e => {
    pointers.delete(e.pointerId);
    if(pinch){if(!pointers.size)pinch=null;drag=null;draw();return;}
    if (drag?.id !== e.pointerId) return;
    const origin=drag;drag=null;
    if(playing())return;
    const {t,lane}=point(e,origin.start);
    if(origin.kind!=='object'){
      if(origin.moved || Math.hypot(e.clientX-origin.x,e.clientY-origin.y)>7){
        const delta=-(e.clientX-origin.x)/timeline.clientWidth*span();
        if(origin.viewLeft!==null)viewLeft=clamp(origin.viewLeft+delta,0,Math.max(0,limit-span()));
        playback.position=clamp(origin.cursor+delta,0,limit);
        draw();return;
      }
      playback.position=t;
      if(!['tap','hold','chord'].includes(ws('type').value)){selected=origin.note||null;refresh('Swipe to navigate · select Edit to adjust objects');}
      else place(lane,t);
      return;
    }
    if(origin.moved||Math.hypot(e.clientX-origin.x,e.clientY-origin.y)>7){
      try{
        selected=preview(e,origin);
        editor.edit(editor.notes.map(n=>n===origin.note?selected:n));
        playback.position=selected.t;refresh();
      }catch(error){refresh(error.message);}
    }else{playback.position=origin.note.t;refresh();}
  };
  timeline.onpointercancel=timeline.onlostpointercapture=e=>{
    pointers.delete(e.pointerId);if(pinch&&!pointers.size)pinch=null;
    if(drag?.id===e.pointerId){drag=null;draw();}
  };
  timeline.addEventListener('wheel',e=>{
    if(!editor||playing())return;
    e.preventDefault();const rect=timeline.getBoundingClientRect();
    if(e.ctrlKey||e.metaKey)zoomAt((e.clientX-rect.left)/rect.width,Math.exp(-e.deltaY*.006));
    else{
      const delta=(e.deltaX||e.deltaY)/rect.width*span();
      viewLeft=clamp(viewStart(position())+delta,0,Math.max(0,limit-span()));draw();
    }
  },{passive:false});
  timeline.ondblclick=e=>{e.preventDefault();};
  function move(t,lane=selected.lane,snap=true){
    try{change(selected,{t,lane},snap);}catch(error){say(error.message);}
  }
  ws('earlier').onclick=()=>move(selected.t-.01,selected.lane,false);
  ws('later').onclick=()=>move(selected.t+.01,selected.lane,false);
  ws('move').onclick=()=>move(position());
  ws('lane').onchange=()=>{if(selected)move(selected.t,Number(ws('lane').value),false);};
  ws('length').onchange=()=>{
    if(selected?.type!=='hold')return;
    try{change(selected,{end:selected.t+ws('length').valueAsNumber},false);}catch(error){refresh(error.message);}
  };
  ws('other').onchange=()=>{
    if(selected?.type!=='chord')return;
    const other=Number(ws('other').value);
    if(other===selected.lane){refresh('Choose a different chord lane.');return;}
    const next={...selected,other};
    editor.edit(editor.notes.map(n=>n===selected?next:n));selected=next;refresh();
  };
  ws('load-level').onclick=()=>{
    if(!songLevel)return;
    if(editor.notes.length&&!confirm('Replace the current draft with the built-in song level? Undo is available.'))return;
    editor.edit(songLevel.map(n=>({...n})));
    selected=null;playback.position=0;ws('edit').hidden=true;
    refresh('Song level loaded · '+editor.notes.length+' notes · Save to keep your edits');
  };
  ws('snap').onclick=()=>{
    if(!editor.notes.length)return say('No notes to snap.');
    const next=snapMusicChart(editor.notes,ensureMusicMap());
    try{validateNotes(next,editor.target);}catch(e){return say('Snap would create a conflict. Adjust the overlapping objects first.');}
    const moved=next.filter((n,i)=>n.t!==editor.notes[i].t||n.end!==editor.notes[i].end).length;
    if(moved){editor.edit(next);selected=null;refresh('Smart snapped '+moved+' notes · Undo available');}
    else refresh('Notes already aligned or no reliable nearby sound.');
    ws('edit').hidden=true;
  };
  ws('delete').onclick = () => { editor.remove(selected); refresh(); };
  ws('undo').onclick = () => { editor.undo(); refresh(); };
  ws('redo').onclick = () => { editor.redo(); refresh(); };
  ws('replace').onclick = () => {
    const startAt = ws('from').valueAsNumber, endAt = ws('to').valueAsNumber;
    if (!(startAt >= 0 && startAt < endAt && endAt <= editor.target.duration)) return say('Choose a range within the song.');
    if (confirm('Delete notes from ' + seconds(startAt) + ' up to ' + seconds(endAt) + ' and record this range?')) start([startAt, endAt]);
  };
  function save() {
    try { editor.save(localStorage); refresh('Chart saved on this device.'); return true; }
    catch (error) { say(error.message); return false; }
  }
  ws('save').onclick = save;
  ws('test').onclick = () => { if (save() && close()) testPlay(); };
  ws('export').onclick = () => {
    try {
      const blob = new Blob([JSON.stringify(editor.document(), null, 2)], { type: 'application/json' });
      const link = document.createElement('a');
      link.download = 'PixelDJ-' + editor.target.level + '.json';
      link.href = URL.createObjectURL(blob);
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch (error) { say(error.message); }
  };
  ws('import').onchange = async e => {
    const file = e.target.files[0], session = task;
    e.target.value = '';
    if (!file) return;
    try {
      const json = await file.text();
      if (task !== session || playing()) return;
      const chart = parseChart(json, editor.target);
      if (editor.notes.length && !confirm('Replace this draft with ' + chart.notes.length + ' imported notes?')) return;
      editor.edit(chart.notes);
      refresh('Chart imported. Save to keep your edits.');
    } catch (error) { if (task === session) say(error.message); }
  };
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause('Recording paused.'); });
  window.addEventListener('blur', () => pause('Recording paused.'));
  window.addEventListener('resize', draw);
  window.addEventListener('beforeunload', e => {
    if (editor?.dirty || held.size) { e.preventDefault(); e.returnValue = ''; }
  });
  return { isOpen: () => !screen.hidden };
}
