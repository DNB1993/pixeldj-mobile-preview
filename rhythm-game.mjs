import {songSections,sectionAt,performanceReport} from './festival-tools.mjs?v=17';
import {
  analyze, detectBeatGrid, audibleContextTime, correctedSongTime, calibrationOffset, clamp, concertCues, DIFFICULTIES, inputTimestamp, LANES,
  makeChart, makeMelodyChart, RhythmPlayback, RhythmRun, trackFingerprint,
} from './rhythm-engine.mjs?v=17';

import { readChart, songIdentity } from './workshop-engine.mjs?v=17';
import { concertLayer, hapticCue } from './rhythm-concert.mjs?v=16';

const $ = (id) => document.getElementById(id);
const COUNTDOWN = 3;
const SETTINGS_KEY = 'pixeldj.settings.v1';
const records = new Map();

function readLocal(key) {
  try { return JSON.parse(localStorage.getItem(key)); }
  catch { return null; }
}

function writeLocal(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch { /* The session can continue if browser storage is unavailable. */ }
}

function getRecord(key) {
  return records.get(key) ?? readLocal(key);
}

function eventTime(event) {
  return inputTimestamp(event.timeStamp);
}

export function createRhythmGame({ getTrack, initAudio, prepare, volume, status }) {
  const screen = $('rh-game'), field = $('rh-field'), canvas = $('rh-stage');
  const ctx = canvas.getContext('2d'), padGrid = $('tap-pads'), receptorGrid = $('rh-receptors');
  const panel = $('rh-panel'), overlay = $('rh-overlay');
  const difficulty = $('rh-level'), menuTitle = $('rh-menu-title'), menuMessage = $('rh-menu-message');
  const counter = $('rh-countdown'), feedback = $('rh-feedback');
  const stage = concertLayer($('rh-concert'));
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const settings = {
    offset: 0, haptics: false, reduced: false,
    ...readLocal(SETTINGS_KEY),
  };
  settings.offset = clamp(Number(settings.offset) || 0, -250, 250);

  let part = "melody", chartKey, runRecordKey;
  let practice=false, phrases=[], phraseIndex=0, practiceEnd=Infinity, practiceRate=1;
  let phase = 'closed', menuView, settingsFromHome = false, load, cache, track, level, run, playback, audioContext;
  let pads = [], receptors = [], geometry, animation = 0, calibration, pendingStart;
  const reduced = () => motion.matches || settings.reduced;
  const strikes = new Map();
  let lastBuzz = -Infinity, previousFrame, frameSum, frameCount;
  let seenRevision = 0, lastFeedback = -Infinity, toastUntil = -Infinity;
  const inputs = new Map();

  function updateSettings() {
    $('rh-haptics').checked = !!settings.haptics;
    $('rh-haptics').disabled = typeof navigator.vibrate !== 'function';
    $('rh-reduced').checked = reduced();
    $('rh-reduced').disabled = motion.matches;
    $('rh-latency').value = settings.offset;
    $('rh-ms').value = `${settings.offset > 0 ? '+' : ''}${settings.offset} ms`;
  }

  function saveSettings() {
    updateSettings();
    writeLocal(SETTINGS_KEY, settings);
  }

  $("rh-part").addEventListener("change", updateRecord);
  function updateRecord() {
    const selected = getTrack();
    const id = selected?.library ? selected.url : cache?.url === selected?.url ? cache?.fingerprint : null;
    const mode = $('rh-part').value;
    let key;
    if (mode === 'custom') {
      const song = selected?.library ? selected.url : selected?.contentId;
      if (song && cache?.url === selected.url) {
        try {
          const chart = readChart(localStorage, { song, level: difficulty.value, duration: cache.buffer.duration });
          if (chart) key = recordKey(song, difficulty.value, mode, chart.revision);
        } catch { /* Play reports invalid saved data. */ }
      }
    } else if (id) key = recordKey(id, difficulty.value, mode === 'melody' && selected.melodyChart ? 'stem' : mode);
    const record = key && getRecord(key);
    $('rh-home-record').hidden = !record;
    if (record) $('rh-home-record').textContent = `Best ${record.score.toLocaleString()} · ${record.accuracy}%`;
  }

  function recordKey(id, level, mode, revision) {
    if (mode === 'custom') return 'pixeldj.record.custom.v1:' + JSON.stringify([id, level, revision]);
    return `pixeldj.record.v1:${id}:${level}${mode === 'melody' ? ':melody-v10' : mode === 'stem' ? ':melody-smart-v15' : ''}`;
  }

  function setPhase(value) {
    phase = value;
    screen.dataset.phase = value;
  }

  function setMenu(view, title = '', message = '') {
    menuView = view;
    overlay.hidden = !view;
    for (const id of ['rh-toolbar', 'rh-hud', 'rh-field', 'tap-pads']) $(id).inert = !!view;
    for (const name of ['paused', 'settings', 'results', 'loading']) $(`rh-${name}`).hidden = name !== view;
    menuTitle.textContent = title;
    menuMessage.textContent = message;
    menuMessage.hidden = !message;
    if (view) panel.focus({ preventScroll: true });
    else if (phase !== 'closed') $('rh-pause').focus({ preventScroll: true });
  }

  function setOpen(open) {
    $('dashboard').hidden = open;
    screen.hidden = !open;
    document.body.classList.toggle('rhythm-open', open);
    if (open) {
      window.scrollTo(0, 0);
      if (!animation) animation = requestAnimationFrame(frame);
    } else {
      cancelAnimationFrame(animation);
      animation = 0;
    }
  }

  function populateLanes(count) {
    padGrid.replaceChildren();
    receptorGrid.replaceChildren();
    screen.style.setProperty('--lanes', count);
    for (const [index, lane] of LANES.slice(0, count).entries()) {
      const pad = document.createElement('button');
      pad.type = 'button';
      pad.className = 'tap-pad';
      pad.dataset.lane = index;
      pad.style.setProperty('--lane', lane.color);
      pad.setAttribute('aria-label', `Tap ${lane.name.toLowerCase()} lane`);
      const key = document.createElement('span'), name = document.createElement('small');
      key.className = 'pad-key';
      key.textContent = lane.key;
      name.textContent = lane.name;
      pad.append(key, name);
      padGrid.append(pad);

      const receptor = document.createElement('div');
      receptor.className = 'rh-receptor';
      receptor.dataset.lane = index;
      receptor.style.setProperty('--lane', lane.color);
      receptorGrid.append(receptor);
    }
    pads = [...padGrid.children];
    receptors = [...receptorGrid.children];
    measure();
    updatePadLighting();
  }

  function measure() {
    stage.resize(screen.clientWidth, screen.clientHeight);
    const bounds = field.getBoundingClientRect();
    if (!bounds.width || !bounds.height || !receptors.length) {
      geometry = null;
      return;
    }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.round(bounds.width * dpr), height = Math.round(bounds.height * dpr);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.setTransform(width / bounds.width, 0, 0, height / bounds.height, 0, 0);
    geometry = {
      width: bounds.width, height: bounds.height,
      targets: receptors.map((receptor) => {
        const rect = receptor.getBoundingClientRect();
        return { x: rect.left - bounds.left + rect.width / 2, y: rect.top - bounds.top + rect.height / 2,
          width: rect.width };
      }),
    };
  }

  new ResizeObserver(measure).observe(field);
  window.addEventListener('resize', measure);

  function updatePadLighting() {
    const heldLanes = new Set(inputs.values());
    pads.forEach((pad, lane) => {
      pad.classList.toggle('lit', heldLanes.has(lane));
      receptors[lane].classList.toggle('lit', heldLanes.has(lane));
    });
  }

  function clearInputs() {
    const captured = [...inputs.keys()].filter((id) => id.startsWith('pointer:'));
    inputs.clear();
    for (const id of captured) {
      const pointerId = Number(id.slice(8));
      if (padGrid.hasPointerCapture(pointerId)) padGrid.releasePointerCapture(pointerId);
    }
    updatePadLighting();
  }

  function updateScores() {
    $('rh-score').textContent = (run?.score ?? 0).toLocaleString();
    $('rh-combo').textContent = `${run?.combo ?? 0}×`;
    $('rh-accuracy').textContent = run?.judged ? `${run.accuracy}%` : '—';
    $('rh-count').textContent = `${run?.judged ?? 0} / ${run?.notes.length ?? 0}`;
    screen.dataset.boost = !!run?.boost;
  }

  function react(now, hitsBefore) {
    if (seenRevision === run.revision) return;
    seenRevision = run.revision;
    updateScores();
    lastFeedback = now;
    if (run.hits > hitsBefore) {
      const { lane, other, points } = run.judgment;
      if (!points) return;
      strikes.set(lane, now);
      if (other !== undefined) strikes.set(other, now);
      const cue = hapticCue(points, run.feedback.includes('Power'), now - lastBuzz,
        settings.haptics === true && typeof navigator.vibrate === 'function');
      if (cue) {
        lastBuzz = now;
        navigator.vibrate(cue);
      }
    }
  }

  function observeContext(context) {
    if (audioContext === context) return;
    audioContext = context;
    context.addEventListener('statechange', () => {
      if (context.state === 'running') return;
      pause('Audio was interrupted.');
      if (calibration) $('rh-calibration-status').textContent = 'Audio was interrupted. Start calibration again.';
      cancelCalibration();
    });
  }

  async function decoded(track, context, signal) {
    signal.throwIfAborted();
    if (cache?.url === track.url) return cache.buffer;
    const response = await fetch(track.url, { signal });
    if (!response.ok) throw new Error('The track could not be loaded.');
    const buffer = await context.decodeAudioData(await response.arrayBuffer());
    signal.throwIfAborted();
    cache = { url: track.url, buffer, fingerprint: trackFingerprint(buffer), charts: new Map() };
    return buffer;
  }

  async function prepareAnalysis(url, context, signal) {
    const buffer = await decoded({ url }, context, signal);
    signal.throwIfAborted();
    if (!cache.cues) {
      cache.frames = analyze(buffer);
      cache.cues = concertCues(cache.frames, buffer.duration);
    }
    return cache.cues;
  }

  async function loadGame(practiceMode=false) {
    if (phase !== 'closed') return;
    track = getTrack();
    if (!track) {
      status('Select or import a song first.');
      return;
    }
    practice=practiceMode===true;phraseIndex=0;practiceRate=1;
    level = difficulty.value;
    part = $("rh-part").value;
    chartKey = level + ":" + part;
    const task = new AbortController();
    load = task;
    settingsFromHome = false;
    setPhase('loading');
    prepare();
    setOpen(true);
    populateLanes(DIFFICULTIES[level].lanes);
    $('rh-title').textContent = track.title;
    $('rh-difficulty').textContent = `${level[0].toUpperCase()}${level.slice(1)} · ${pads.length} lanes · ${part === "melody" ? "Melody" : part === "custom" ? "Custom" : "Mix"}`;
    setMenu('loading', 'Analyzing audio', track.title);
    try {
      const context = await initAudio();
      if (task.signal.aborted) return;
      observeContext(context);
      await prepareAnalysis(track.url, context, task.signal);
      if (task.signal.aborted) return;
      if (part === 'custom') {
        const song = await songIdentity(track);
        if (task.signal.aborted) return;
        const chart = readChart(localStorage, { song, level, duration: cache.buffer.duration });
        if (!chart?.notes.length) throw new Error('Save a Custom chart with notes in Workshop first.');
        cache.charts.set(chartKey, chart.notes);
        runRecordKey = recordKey(song, level, part, chart.revision);
      } else if (part === 'melody' && track.melodyChart) {
        chartKey = level + ':smart-v15';
        if (!cache.charts.has(chartKey)) {
          const response = await fetch(track.melodyChart + '?v=17', {signal: task.signal});
          if (!response.ok) throw new Error('Instrumental chart could not be loaded. Try Full mix or Workshop.');
          const chart = await response.json();
          task.signal.throwIfAborted();
          const notes = chart.charts?.[level], lanes = DIFFICULTIES[level].lanes;
          if (chart.version !== 1 || chart.song !== track.url || !Number.isFinite(chart.duration)
              || Math.abs(chart.duration - cache.buffer.duration) > .025 || !Array.isArray(notes) || !notes.length)
            throw new Error('Instrumental chart does not match this song.');
          let last = -1;
          for (const n of notes) {
            if (!['tap','hold','slide','chord','roll'].includes(n.type)
                || !Number.isFinite(n.t) || n.t < last || n.t < 0 || n.t >= cache.buffer.duration
                || !Number.isInteger(n.lane) || n.lane < 0 || n.lane >= lanes
                || (['hold','slide'].includes(n.type) && (!Number.isFinite(n.end) || n.end <= n.t || n.end > cache.buffer.duration))
                || (n.type === 'slide' && (!Number.isInteger(n.to) || n.to < 0 || n.to >= lanes || n.to === n.lane))
                || (n.type === 'chord' && (!Number.isInteger(n.other) || n.other < 0 || n.other >= lanes || n.other === n.lane)))
              throw new Error('Invalid instrumental chart.');
            last = n.end ?? n.t;
          }
          cache.charts.set(chartKey,notes);
        }
        $('rh-difficulty').textContent = level + ' · Smart-locked melody';
        runRecordKey = recordKey(track.url,level,'stem');
      } else {
        if (!cache.charts.has(chartKey)) cache.charts.set(chartKey, (part === "melody" ? makeMelodyChart : makeChart)(cache.buffer, level, cache.frames));
        if (!cache.charts.get(chartKey).length) throw new Error('No clear note onsets were found in this track.');
        runRecordKey = recordKey(track.library ? track.url : cache.fingerprint, level, part);
      }
      cache.grid=detectBeatGrid(cache.frames,cache.buffer.duration);
      phrases=songSections(cache.frames,cache.buffer.duration,cache.grid);
      if(practice){
        const all=cache.charts.get(chartKey);
        phrases=phrases.filter(p=>all.some(n=>n.t>=p.start&&(n.end??n.t)<p.end));
        if(!phrases.length)throw Error('No playable practice phrases.');
      }
      $('rh-practice-tools').hidden=!practice;
      $('rh-results-next').hidden=!practice;
      $('rh-practice-rate').value='1';
      load = null;
      resetRun();
      if (document.hidden || context.state !== 'running') {
        setPhase('paused');
        setMenu('paused', 'Paused', 'Resume to start the countdown.');
      } else {
        schedule();
      }
    } catch (error) {
      if (!task.signal.aborted) close(`Rhythm game: ${error.message}`);
    }
  }

  function resetRun() {
    playback?.dispose();
    playback = new RhythmPlayback(audioContext, cache.buffer, volume());
    const all=cache.charts.get(chartKey);
    const p=practice?phrases[phraseIndex]:null;
    practiceEnd=p?.end??cache.buffer.duration;
    playback.position=p?.start??0;
    run = new RhythmRun(p?all.filter(n=>n.t>=p.start&&(n.end??n.t)<p.end):all, level);
    if(p)$('rh-difficulty').textContent='Practice · '+p.label;
    $('rh-prev-phrase').disabled=phraseIndex===0;
    $('rh-next-phrase').disabled=$('rh-results-next').disabled=phraseIndex>=phrases.length-1;
    seenRevision = 0;
    frameCount = frameSum = 0;
    previousFrame = undefined;
    strikes.clear();
    lastFeedback = toastUntil = -Infinity;
    clearInputs();
    updateScores();
  }

  function schedule() {
    playback.start(COUNTDOWN,practice?practiceRate:1);
    setPhase('countdown');
    counter.textContent = COUNTDOWN;
    counter.hidden = false;
    setMenu(null);
  }

  async function countdown(retry) {
    if (!run || pendingStart || !['paused', 'results'].includes(phase)) return;
    if (phase === 'paused' && menuView !== 'paused') return;
    const start = {};
    pendingStart = start;
    try {
      await initAudio();
      if (pendingStart !== start || document.hidden || phase === 'paused' && menuView !== 'paused') return;
      if (retry) resetRun();
      schedule();
    } catch (error) {
      if (pendingStart === start) {
        menuMessage.hidden = false;
        menuMessage.textContent = error.message;
      }
    } finally {
      if (pendingStart === start) pendingStart = null;
    }
  }

  function pause(message = '') {
    if (phase !== 'playing' && phase !== 'countdown') return;
    const playing = phase === 'playing';
    playback.pause();
    if (playing) run.pause(playback.position);
    clearInputs();
    counter.hidden = true;
    feedback.textContent = '';
    previousFrame = undefined;
    strikes.clear();
    setPhase('paused');
    updateScores();
    setMenu('paused', 'Paused', message);
  }

  function close(message) {
    load?.abort();
    load = null;
    pendingStart = null;
    cancelCalibration();
    playback?.dispose();
    playback = run = null;
    clearInputs();
    counter.hidden = true;
    setPhase('closed');
    setOpen(false);
    setMenu(null);
    updateRecord();
    if (message) status(message);
    $(settingsFromHome ? 'rh-home-settings' : 'rh-mode').focus({ preventScroll: true });
  }

  function finish() {
    playback.stop();
    run.finish();
    clearInputs();
    updateScores();
    setPhase('results');
    const key = runRecordKey;
    const previous = getRecord(key);
    const record = { score: run.score, accuracy: run.accuracy, combo: run.bestCombo };
    const improved = !previous || record.score > previous.score
      || record.score === previous.score && record.accuracy > previous.accuracy;
    if (improved && !practice) {
      records.set(key, record);
      writeLocal(key, record);
    }
    $('rh-frame-time').textContent = frameCount ? (frameSum / frameCount).toFixed(1) + ' ms' : '—';
    $('rh-final-score').textContent = run.score.toLocaleString();
    $('rh-final-accuracy').textContent = `${run.accuracy}%`;
    $('rh-final-combo').textContent = `${run.bestCombo}×`;
    $('rh-final-count').textContent = `${run.hits} / ${run.misses}`;
    $('rh-final-record').textContent = practice?'Practice · unranked':(improved ? record : previous).score.toLocaleString();
    const report=performanceReport(run.notes,phrases);
    const timing=report.mean===null?'No scored taps':Math.abs(report.mean).toFixed(1)+' ms '+(report.mean<0?'early':'late')+' average · '+report.p95.toFixed(0)+' ms p95';
    const lane=report.lanes.filter(l=>l.total).sort((a,b)=>a.hits/a.total-b.hits/b.total)[0];
    $('rh-report').textContent=timing+(lane?' · Work on '+LANES[lane.lane].name:'')+(report.weakest?' · Phrase '+(report.weakest.index+1):'');
    setMenu('results', practice?'Phrase complete':'Song complete', practice?'Practice scores do not affect records':improved && run.hits ? 'New local record' : track.title);
  }

  function startPlaying(songTime) {
    if (phase !== 'countdown' || songTime < playback.position) return;
    setPhase('playing');
    counter.hidden = true;
  }

  function judge(input, lane, event, action, canceled = false) {
    const timestamp = eventTime(event);
    const songTime = playback?.time(timestamp);
    startPlaying(songTime);
    if (phase !== 'playing' || audioContext.state !== 'running') return false;
    const hits = run.hits, time = correctedSongTime(playback,timestamp,settings.offset);
    if (action === 'press') run.press(lane, input, time);
    else if (action === 'move') run.move(input, lane, time);
    else run.release(input, time, canceled);
    react(performance.now(), hits);
    return true;
  }

  function press(input, lane, event) {
    if (inputs.has(input) || !judge(input, lane, event, 'press')) return false;
    inputs.set(input, lane);
    updatePadLighting();
    return true;
  }

  function release(input, event, canceled = false) {
    if (!inputs.delete(input)) return;
    judge(input, -1, event, 'release', canceled);
    updatePadLighting();
  }

  padGrid.addEventListener('pointerdown', (event) => {
    const pad = event.target.closest('.tap-pad');
    if (!pad || event.button !== 0) return;
    event.preventDefault();
    if (press(`pointer:${event.pointerId}`, +pad.dataset.lane, event)) {
      try { padGrid.setPointerCapture(event.pointerId); }
      catch { /* A synthetic event or a pointer already released need not be captured. */ }
    }
  });
  padGrid.addEventListener('pointermove', (event) => {
    const input = `pointer:${event.pointerId}`;
    if (!inputs.has(input)) return;
    const rect = padGrid.getBoundingClientRect();
    let lane = -1;
    if (event.clientY >= rect.top - 10 && event.clientY <= rect.bottom + 10
        && event.clientX >= rect.left && event.clientX < rect.right) {
      lane = pads.findIndex((pad, i) => {
        if (i === pads.length - 1) return true;
        const end = pad.getBoundingClientRect().right, start = pads[i + 1].getBoundingClientRect().left;
        return event.clientX < (start + end) / 2;
      });
    }
    if (inputs.get(input) === lane) return;
    inputs.set(input, lane);
    judge(input, lane, event, 'move');
    updatePadLighting();
  });
  window.addEventListener('pointerup', (event) => release(`pointer:${event.pointerId}`, event));
  window.addEventListener('pointercancel', (event) => release(`pointer:${event.pointerId}`, event, true));
  padGrid.addEventListener('lostpointercapture', (event) => release(`pointer:${event.pointerId}`, event, true));
  padGrid.addEventListener('click', (event) => {
    const pad = event.target.closest('.tap-pad');
    if (!pad || event.detail || event.pointerType) return;
    if (press('assistive', +pad.dataset.lane, event)) release('assistive', event);
  });

  document.addEventListener('keydown', (event) => {
    if (phase === 'closed' || event.repeat) return;
    if (event.key === 'Tab' && menuView) {
      const buttons = [...panel.querySelectorAll('button, input')].filter((item) => !item.disabled && item.getClientRects().length);
      const first = buttons[0], last = buttons.at(-1);
      if (event.shiftKey && [first, panel].includes(document.activeElement)) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
      return;
    }
    if (event.key === 'Escape') {
      if (menuView === 'loading') close();
      else if (menuView === 'settings') backFromSettings();
      else if (menuView === 'paused') countdown(false);
      else pause();
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const lane = LANES.findIndex((item) => item.key === event.key.toUpperCase());
    if (lane >= 0 && lane < pads.length && press(`key:${lane}`, lane, event)) event.preventDefault();
  });
  document.addEventListener('keyup', (event) => {
    const lane = LANES.findIndex((item) => item.key === event.key.toUpperCase());
    release(`key:${lane}`, event);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      pause('Game paused when the page went out of view.');
      if (calibration) $('rh-calibration-status').textContent = 'Calibration paused. Start again when ready.';
      cancelCalibration();
    }
  });
  window.addEventListener('pagehide', () => pause('Game paused when the page went out of view.'));
  window.addEventListener('blur', () => {
    const time = performance.now();
    for (const input of inputs.keys()) release(input, { timeStamp: time }, true);
  });

  function line(x, y, endX, endY, color, width = 1) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(endX, endY);
    ctx.stroke();
  }

  function draw(now, time) {
    if (!geometry) return;
    const { width, height, targets } = geometry;
    const hit = targets[0].y;
    ctx.clearRect(0, 0, width, height);
    for (const [lane, started] of strikes) {
      const age = Math.max(0, now - started) / 220;
      if (age >= 1 || reduced()) { strikes.delete(lane); continue; }
      const { x, y, width: size } = targets[lane];
      ctx.globalAlpha = (1 - age) * 0.85;
      ctx.strokeStyle = ctx.fillStyle = LANES[lane].color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(x, y, size * (0.46 + age * 0.12), 6 + age * 7, 0, 0, Math.PI * 2);
      ctx.stroke();
      for (const side of [-1, 1]) {
        ctx.fillRect(x + side * size * (0.45 + age * 0.12), y - 7 - age * 11, 2, 2);
      }
    }
    for (const [lane, target] of targets.entries()) {
      ctx.globalAlpha = 0.045;
      ctx.fillStyle = LANES[lane].color;
      ctx.fillRect(target.x - target.width / 2, 0, target.width, hit);
    }
    ctx.globalAlpha = 1;
    for (const fraction of [0.25, 0.5, 0.75]) line(0, hit * fraction, width, hit * fraction, '#241a32');
    line(0, hit, width, hit, '#cdb9ed');
    if (run) {
      const lead = DIFFICULTIES[level].lead;
      const yAt = (at) => hit - (at - time) / lead * (hit + 6);
      const grid=cache?.grid;
      if(grid){
        const step=grid.period;
        for(let t=grid.phase+Math.ceil((time-grid.phase)/step)*step;t<=time+lead;t+=step){
          const y=yAt(t);line(0,y,width,y,'#b69bd54a',1);
        }
      }
      const drawNote = (note) => {
        if (note.state === 'hit' || note.state === 'miss') return;
        const { x, width: laneWidth } = targets[note.lane];
        const y = note.state === 'active' && note.type !== 'chord' ? hit : yAt(note.t);
        const end = note.end === undefined ? y : yAt(note.end);
        const color = LANES[note.lane].color;
        if (note.end !== undefined) {
          const endX = targets[note.to ?? note.lane].x;
          ctx.globalAlpha = 0.48;
          line(x, y, endX, end, color, Math.max(6, laneWidth * 0.14));
          ctx.globalAlpha = 1;
          ctx.strokeStyle = LANES[note.to ?? note.lane].color;
          ctx.lineWidth = 2;
          ctx.strokeRect(endX - laneWidth * 0.26, end - 5, laneWidth * 0.52, 10);
        }
        if (note.type === 'chord') line(x, y, targets[note.other].x, y, '#f6d9ff', 3);
        for (const lane of note.type === 'chord' ? [note.lane, note.other] : [note.lane]) {
          const center = targets[lane].x, noteWidth = targets[lane].width;
          ctx.globalAlpha = note.pressed?.has(lane) ? 0.35 : 1;
          ctx.fillStyle = LANES[lane].color;
          ctx.fillRect(center - noteWidth / 2, y - 6, noteWidth, 12);
          ctx.fillStyle='#ffffff66';ctx.fillRect(center-noteWidth/2+2,y-5,noteWidth-4,2);
          ctx.fillStyle = '#171022';
          if (note.power) {
            ctx.font = '900 10px system-ui';
            ctx.textAlign = 'center';
            ctx.fillText('★', center, y + 4);
          } else if (note.type === 'roll') {
            for (let i = -1; i <= 1; i++) ctx.fillRect(center + i * 6 - 1, y - 3, 2, 6);
          } else if (note.type === 'slide') {
            ctx.font = '900 14px system-ui';
            ctx.textAlign = 'center';
            ctx.fillText(note.to > lane ? '→' : '←', center, y + 5);
          } else {
            ctx.fillRect(center - noteWidth * 0.32, y + 2, noteWidth * 0.64, 2);
          }
        }
        ctx.globalAlpha = 1;
      };
      for (const note of run.active) {
        if (note.type !== 'chord') drawNote(note);
      }
      for (let i = run.cursor; i < run.notes.length; i++) {
        const note = run.notes[i];
        if (note.t - time > lead) break;
        if (note.state !== 'active' || note.type === 'chord') drawNote(note);
      }
    }
  }

  function frame(now) {
    animation = requestAnimationFrame(frame);
    tickCalibration(now);
    const songTime = playback?.time(now) ?? 0;
    startPlaying(songTime);
    const time = songTime;
    if (phase === 'countdown') {
      const numeral = String(Math.max(1, Math.ceil((playback.position - songTime)/(practice?practiceRate:1))));
      if (counter.textContent !== numeral) counter.textContent = numeral;
    } else if (phase === 'playing') {
      if (previousFrame !== undefined) {
        frameSum += now - previousFrame;
        frameCount++;
      }
      previousFrame = now;
      const before = run.hits;
      run.advance(time - Math.max(0,settings.offset)/1000*(practice?practiceRate:1) - 0.025);
      react(now, before);
      if (songTime >= practiceEnd + 0.035
          && (run.judged === run.notes.length || time >= practiceEnd)) finish();
    }
    if (now >= toastUntil) {
      const offset = run?.judgment?.offset;
      const timing = offset == null ? '' : offset === 0 ? ' · 0 ms' : ' · ' + Math.abs(offset) + ' ms ' + (offset < 0 ? 'early' : 'late');
      const text = phase === 'playing' && now - lastFeedback < 620 ? run.feedback + timing : '';
      if (feedback.textContent !== text) feedback.textContent = text;
    }
    const p=sectionAt(phrases,songTime);
    const start=practice?phrases[phraseIndex]?.start??0:0;
    $('rh-progress').firstElementChild.style.width=run?Math.max(0,Math.min(100,100*(songTime-start)/Math.max(.01,practiceEnd-start)))+'%':'0%';
    stage.draw(now, songTime, cache?.cues ?? [], reduced() || !!menuView,p?.kind,run?.combo??0);
    if (!menuView) draw(now, time);
  }

  function settingsMenu(home) {
    settingsFromHome = home;
    if (home) {
      setPhase('settings');
      $('rh-title').textContent = 'PixelDJ';
      $('rh-difficulty').textContent = 'Rhythm settings';
      populateLanes(DIFFICULTIES[difficulty.value].lanes);
      setOpen(true);
      measure();
    }
    $('rh-calibration-status').textContent = 'Tap with the clicks to measure your timing offset.';
    updateSettings();
    setMenu('settings', 'Settings');
  }

  function backFromSettings() {
    cancelCalibration();
    if (settingsFromHome) close();
    else setMenu('paused', 'Paused');
  }

  function cancelCalibration() {
    if (!calibration) return;
    const current = calibration;
    calibration = null;
    for (const tone of current.tones) {
      tone.stop();
      tone.disconnect();
    }
    current.gain?.disconnect();
    $('rh-calibrate').textContent = 'Calibrate';
  }

  function tapCalibration(event) {
    if (!calibration?.context) return;
    const time = audibleContextTime(calibration.context, eventTime(event));
    const beat = calibration.beats.find((at) => Math.abs(at - time) <= 0.25 && !calibration.taps.has(at));
    if (beat !== undefined) {
      calibration.taps.set(beat, time - beat);
      $('rh-calibration-status').textContent = `${calibration.taps.size} of 8 clicks tapped`;
    }
  }

  async function calibrate() {
    const current = { beats: [], taps: new Map(), tones: [] };
    calibration = current;
    try {
      const context = await initAudio();
      if (calibration !== current) return;
      observeContext(context);
      current.context = context;
      current.gain = context.createGain();
      current.gain.gain.value = 0.32;
      current.gain.connect(context.destination);
      const first = context.currentTime + 0.7;
      for (let i = 0; i < 8; i++) {
        const at = first + i * 0.6;
        const tone = context.createOscillator(), envelope = context.createGain();
        tone.frequency.value = i === 0 ? 1200 : 900;
        envelope.gain.setValueAtTime(0.001, at);
        envelope.gain.exponentialRampToValueAtTime(0.7, at + 0.003);
        envelope.gain.exponentialRampToValueAtTime(0.001, at + 0.055);
        tone.connect(envelope).connect(current.gain);
        tone.start(at);
        tone.stop(at + 0.06);
        current.beats.push(at);
        current.tones.push(tone);
      }
      $('rh-calibrate').textContent = 'Tap';
      $('rh-calibration-status').textContent = 'Listen for the first click.';
    } catch (error) {
      cancelCalibration();
      $('rh-calibration-status').textContent = error.message;
    }
  }

  function tickCalibration(now) {
    if (!calibration?.beats.length || audibleContextTime(calibration.context, now) < calibration.beats.at(-1) + 0.32) return;
    const offset = calibrationOffset([...calibration.taps.values()]);
    cancelCalibration();
    if (offset === null) {
      $('rh-calibration-status').textContent = 'Tap at least four clicks consistently to set the offset.';
    } else {
      settings.offset = offset;
      saveSettings();
      $('rh-calibration-status').textContent = `Timing offset saved (${$('rh-ms').value}).`;
    }
  }

  motion.addEventListener('change', updateSettings);
  difficulty.addEventListener('change', updateRecord);
  $('rh-mode').addEventListener('click', () => loadGame(false));
  $('rh-practice-home').onclick=()=>loadGame(true);
  function changePhrase(delta){
    if(!practice||!['paused','results'].includes(phase))return;
    const next=phraseIndex+delta;
    if(next<0||next>=phrases.length)return;
    phraseIndex=next;countdown(true);
  }
  $('rh-prev-phrase').onclick=()=>changePhrase(-1);
  $('rh-next-phrase').onclick=$('rh-results-next').onclick=()=>changePhrase(1);
  $('rh-practice-rate').onchange=e=>{practiceRate=Number(e.target.value);};
  $('rh-home-settings').onclick = () => { prepare(); settingsMenu(true); };
  $('rh-pause').onclick = () => pause();
  $('rh-resume').onclick = () => countdown(false);
  $('rh-retry').onclick = $('rh-results-retry').onclick = () => countdown(true);
  $('rh-quit').onclick = $('rh-results-quit').onclick = () => close();
  $('rh-cancel').onclick = () => close();
  $('rh-settings-open').onclick = () => settingsMenu(false);
  $('rh-settings-back').onclick = backFromSettings;
  $('rh-haptics').onchange = (event) => { settings.haptics = event.target.checked; saveSettings(); };
  $('rh-reduced').onchange = (event) => { settings.reduced = event.target.checked; saveSettings(); };
  $('rh-latency').oninput = (event) => { settings.offset = Number(event.target.value); saveSettings(); };
  $('rh-calibrate').addEventListener('pointerdown', (event) => {
    if (calibration && event.button === 0) tapCalibration(event);
  });
  $('rh-calibrate').addEventListener('click', (event) => {
    if (!calibration) calibrate();
    else if (!event.detail) tapCalibration(event);
  });

  return {
    timingOffset: () => settings.offset,
    prepareAnalysis,
    decoded,
    loadGame,
    reducedEffects: reduced,
    isOpen: () => phase !== 'closed',
    updateRecord,
    notify(message) {
      feedback.textContent = message;
      toastUntil = performance.now() + 2500;
    },
  };
}
