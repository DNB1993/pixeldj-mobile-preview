export const LANES = [
  { name: 'Green', key: 'D', color: '#53f294' },
  { name: 'Red', key: 'F', color: '#ff5a65' },
  { name: 'Yellow', key: 'J', color: '#ffe063' },
  { name: 'Blue', key: 'K', color: '#59b6ff' },
];

export const DIFFICULTIES = {
  easy:   { lanes: 3, windows: [0.075, 0.125, 0.185], chord: 0.09, gap: 0.45, sensitivity: 1.65, floor: 0.065, lead: 1.8 },
  normal: { lanes: 4, windows: [0.055, 0.095, 0.145], chord: 0.075, gap: 0.26, sensitivity: 1.32, floor: 0.045, lead: 1.55 },
  hard:   { lanes: 4, windows: [0.040, 0.070, 0.110], chord: 0.06, gap: 0.165, sensitivity: 1.20, floor: 0.035, lead: 1.3 },
  expert: { lanes: 4, windows: [0.030, 0.055, 0.090], chord: 0.05, gap: 0.080, sensitivity: 1.02, floor: 0.024, lead: 1.15 },
};

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function inputTimestamp(stamp, now = performance.now(), origin = performance.timeOrigin) {
  const relative = stamp > 1e12 ? stamp - origin : stamp;
  return Number.isFinite(relative) && relative > 0 ? Math.min(relative, now) : now;
}

// In this clock, future input and animation timestamps share the output device's timeline.
export function audibleContextTime(context, time = performance.now()) {
  const stamp = context.getOutputTimestamp?.();
  if (Number.isFinite(stamp?.contextTime) && Number.isFinite(stamp.performanceTime) && stamp.performanceTime > 0) {
    return stamp.contextTime + (time - stamp.performanceTime) / 1000;
  }
  return context.currentTime - (context.baseLatency || 0) - (context.outputLatency || 0)
    + (time - performance.now()) / 1000;
}

export class RhythmPlayback {
  constructor(context, buffer, volume) {
    this.context = context;
    this.buffer = buffer;
    this.gain = context.createGain();
    this.gain.gain.value = volume;
    this.gain.connect(context.destination);
    this.position = 0;
  }

  time(timestamp) {
    if (!this.source) return this.position;
    return this.position + audibleContextTime(this.context, timestamp) - this.startsAt;
  }

  countdown(timestamp) {
    return this.position - this.time(timestamp);
  }

  start(delay = 3) {
    this.stop();
    const source = this.context.createBufferSource();
    source.buffer = this.buffer;
    source.connect(this.gain);
    this.startsAt = audibleContextTime(this.context) + delay;
    source.start(this.startsAt, this.position);
    this.source = source;
  }

  pause() {
    if (!this.source) return;
    const liveTime = this.time();
    const pauseTime = this.context.state === 'running' ? liveTime
      : Math.min(liveTime, this.position + this.context.currentTime - this.startsAt);
    this.position = clamp(pauseTime, this.position, this.buffer.duration);
    this.stop();
  }

  stop() {
    if (!this.source) return;
    this.source.stop();
    this.source.disconnect();
    this.source = null;
  }

  dispose() {
    this.stop();
    this.gain.disconnect();
  }
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return (sorted[middle] + sorted[Math.ceil(sorted.length / 2) - 1]) / 2;
};

export function calibrationOffset(samples) {
  if (samples.length < 4) return null;
  const center = median(samples);
  const consistent = samples.filter((sample) => Math.abs(sample - center) <= 0.065);
  return consistent.length >= 4 ? clamp(Math.round(median(consistent) * 1000), -250, 250) : null;
}

export function trackFingerprint(buffer) {
  const first = buffer.getChannelData(0);
  let hash = 2166136261;
  for (let i = 0; i < 2048; i++) {
    const sample = Math.round(first[Math.floor(first.length * i / 2048)] * 512);
    hash = Math.imul(hash ^ sample, 16777619);
  }
  return `${Math.round(buffer.duration * 100)}-${(hash >>> 0).toString(36)}`;
}

export function analyze(buffer) {
  const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) => buffer.getChannelData(i));
  const stride = Math.max(1, Math.floor(buffer.sampleRate / 16000));
  const rate = buffer.sampleRate / stride;
  const hop = Math.round(rate * 0.01);
  const bassMix = 1 - Math.exp(-2 * Math.PI * 150 / rate);
  const midMix = 1 - Math.exp(-2 * Math.PI * 1800 / rate);
  const filters = channels.map(() => ({ bass: 0, lowPass: 0 }));
  const frames = [];
  let bassEnergy = 0, midEnergy = 0, highEnergy = 0, count = 0;
  let previous = [0, 0, 0];
  for (let i = 0; i < buffer.length; i += stride) {
    for (let channel = 0; channel < channels.length; channel++) {
      const value = channels[channel][i];
      const filter = filters[channel];
      filter.bass += bassMix * (value - filter.bass);
      filter.lowPass += midMix * (value - filter.lowPass);
      bassEnergy += filter.bass ** 2;
      midEnergy += (filter.lowPass - filter.bass) ** 2;
      highEnergy += (value - filter.lowPass) ** 2;
    }
    if (++count < hop) continue;
    const energies = [bassEnergy, midEnergy, highEnergy].map((energy) =>
      Math.log1p(100 * Math.sqrt(energy / (count * channels.length))));
    const changes = energies.map((energy, band) => Math.max(0, energy - previous[band]));
    frames.push({
      t: Math.max(0, (i - hop * stride / 2) / buffer.sampleRate),
      bassRise: changes[0],
      flux: changes[0] * 1.5 + changes[1] + changes[2] * 0.9,
      band: changes.indexOf(Math.max(...changes)),
      bands: changes.filter((change) => change > 0.14).length,
      energy: energies[0] + energies[1] + energies[2],
    });
    previous = energies;
    bassEnergy = midEnergy = highEnergy = count = 0;
  }
  return frames;
}

// A grid is optional: only use a repeating pulse when the decoded audio supports it.
// Refine period below the 10ms analysis hop so a long track cannot accumulate drift.
const beatGridCache = new WeakMap();
export function detectBeatGrid(frames, duration) {
  if (beatGridCache.has(frames)) return beatGridCache.get(frames);
  const grid = fitBeatGrid(frames, duration);
  beatGridCache.set(frames, grid);
  return grid;
}
function fitBeatGrid(frames, duration) {
  if (duration < 12 || frames.length < 1200) return null;
  const hop = (frames.at(-1).t - frames[0].t) / (frames.length - 1);
  if (!(hop > 0)) return null;
  const values = frames.map(f => Math.max(0, f.bassRise - 0.025));
  const peaks = frames.filter((f,i) => i > 1 && i < frames.length - 2 &&
    f.flux > 0.12 && f.flux >= frames[i-1].flux && f.flux > frames[i+1].flux);
  if (peaks.length < 24) return null;
  const scores = [];
  for (let lag = Math.ceil(0.28 / hop); lag <= Math.floor(0.85 / hop); lag++) {
    let xy=0,xx=0,yy=0;
    for(let i=lag;i<values.length;i++) { const x=values[i],y=values[i-lag];xy+=x*y;xx+=x*x;yy+=y*y; }
    scores.push({lag,score:xy/Math.sqrt(xx*yy || 1)});
  }
  const max = Math.max(...scores.map(x=>x.score));
  if (max < 0.30) return null;
  const candidates = scores.filter((x,i)=>x.score>=max*0.88 && x.score>=(scores[i-1]?.score??0) && x.score>=(scores[i+1]?.score??0));
  const base = candidates[0];
  if (!base) return null;
  const weight = peaks.reduce((sum,p)=>sum+p.flux*p.flux,0);
  let best=null;
  for (const divisor of [1,2]) {
    let fit=null;
    for(let period=(base.lag-1)*hop;period<=(base.lag+1)*hop;period+=Math.min(0.00005,hop/150)) {
      const step=period/divisor;
      let c=0,s=0;
      for(const p of peaks){const theta=2*Math.PI*p.t/step,w=p.flux*p.flux;c+=Math.cos(theta)*w;s+=Math.sin(theta)*w;}
      const coherence=Math.hypot(c,s)/weight;
      if(!fit||coherence>fit.confidence)fit={period,step,phase:((Math.atan2(s,c)*step/(2*Math.PI))%step+step)%step,confidence:coherence};
    }
    if(fit && (!best||fit.confidence>best.confidence+0.09))best=fit;
  }
  return best && best.confidence>=0.52 ? {...best,bpm:60/best.period,correlation:max} : null;
}

function alignedPeakTime(time, grid, subdivision) {
  if (!grid) return time;
  const step=grid.step/subdivision;
  const target=grid.phase+Math.round((time-grid.phase)/step)*step;
  // Keep the note near an audible transient; never invent a beat from silence.
  return Math.abs(time-target)<=Math.min(0.042,step*0.36) ? target : null;
}

function findPeaks(frames, difficulty, duration, grid=null, subdivision=1) {
  const peaks = [];
  let average = 0, deviation = 0;
  for (let i = 2; i < frames.length - 2; i++) {
    const frame = frames[i];
    average += 0.024 * (frame.flux - average);
    deviation += 0.024 * (Math.abs(frame.flux - average) - deviation);
    if (frame.t < 0.25 || frame.t > duration - 0.21 || frame.energy < 0.12) continue;
    if (frame.flux < Math.max(difficulty.floor, average * difficulty.sensitivity + deviation * 0.3)) continue;
    if (frame.flux < Math.max(frames[i - 2].flux, frames[i - 1].flux, frames[i + 2].flux)
        || frame.flux <= frames[i + 1].flux) continue;

    const aligned=alignedPeakTime(frame.t,grid,subdivision);
    if(aligned===null || aligned<0.25 || aligned>duration-0.21)continue;
    const peak = { ...frame, t:aligned, frame: i };
    const previous = peaks.at(-1);
    if (!previous || peak.t - previous.t >= difficulty.gap - 0.000001) peaks.push(peak);
    else if (frame.flux > previous.flux * 1.28) peaks[peaks.length - 1] = peak;
  }
  return peaks;
}

function assignLanes(peaks, count) {
  let previous = -1, sameLane = 0;
  return peaks.map((peak, i) => {
    let lane = Math.min(count - 1, peak.band + i % 2);
    if (lane === previous && sameLane >= 1) lane = (lane + 1) % count;
    sameLane = lane === previous ? sameLane + 1 : 0;
    previous = lane;
    return { type: 'tap', t: peak.t, lane };
  });
}

function sustainedEnd(frames, peak, limit) {
  if (limit - peak.t < 0.34) return null;
  const threshold = Math.max(0.7, peak.energy * 0.53);
  let end = peak.t;
  let quietFrames = 0;
  for (let i = peak.frame + 4; i < frames.length && frames[i].t <= limit; i++) {
    if (frames[i].energy >= threshold) {
      quietFrames = 0;
      end = frames[i].t;
    } else if (++quietFrames >= 5) break;
  }
  return end - peak.t >= 0.33 ? end : null;
}

export function concertCues(frames, duration) {
  return findPeaks(frames, DIFFICULTIES.normal, duration, detectBeatGrid(frames,duration)).map(({ t, flux, bassRise }) => ({
    t, attack: Math.min(1, flux / 3), bass: Math.min(1, bassRise / 1.6),
  }));
}

export function makeChart(buffer, level, frames = analyze(buffer)) {
  const difficulty = DIFFICULTIES[level];
  const grid = detectBeatGrid(frames, buffer.duration);
  const peaks = findPeaks(frames, difficulty, buffer.duration, grid, level === 'expert' ? 2 : 1);
  const taps = assignLanes(peaks, difficulty.lanes);
  if (level === 'easy') return taps;

  const chart = [];
  const advanced = level === 'hard' || level === 'expert';
  const used = { chord: 0, hold: 0, slide: 0, roll: 0 };
  let lastPattern = -2;
  let powerPhrases = 0;
  for (let i = 0; i < taps.length; i++) {
    const tap = taps[i], next = taps[i + 1], third = taps[i + 2], peak = peaks[i];
    if (tap.t - lastPattern < 1.6) {
      chart.push(tap);
      continue;
    }
    const gap = next ? next.t - tap.t : Infinity;
    const end = sustainedEnd(frames, peak, Math.min(tap.t + 0.85, buffer.duration - 0.20,
      ((advanced ? taps[i + 3] : next)?.t ?? Infinity) - difficulty.windows[2]));
    const eligible = {
      chord: peak.bands >= 2,
      hold: !!end,
      slide: advanced && gap >= (level === 'expert' ? 0.165 : 0.23) && gap <= 0.65,
      roll: advanced && gap <= 0.32 && third && third.t - next.t <= 0.32,
    };
    const kind = Object.keys(used).filter((type) => eligible[type]).sort((a, b) => used[a] - used[b])[0];
    if (!kind) {
      chart.push(tap);
      continue;
    }

    used[kind]++;
    lastPattern = tap.t;
    if (kind === 'roll') {
      chart.push(...taps.slice(i, i + 3).map((note) => ({ ...note, lane: tap.lane, type: 'roll' })));
      i += 2;
      lastPattern = third.t;
    } else if (kind === 'slide') {
      const to = tap.lane + (Math.sign(next.lane - tap.lane) || (tap.lane === difficulty.lanes - 1 ? -1 : 1));
      chart.push({ ...tap, type: 'slide', to, end: next.t });
      i++;
      lastPattern = next.t;
    } else if (kind === 'hold') {
      chart.push({ ...tap, type: 'hold', end });
      while (taps[i + 1]?.t < end + difficulty.windows[2]) i++;
      lastPattern = end;
    } else {
      chart.push({ ...tap, type: 'chord', other: (tap.lane + (peak.band === 0 ? 2 : 1)) % difficulty.lanes });
    }
  }

  let earliestPower = 7;
  for (let i = 0; i <= chart.length - 4; i++) {
    const phrase = chart.slice(i, i + 4);
    if (phrase[0].t < earliestPower || phrase[3].t - phrase[0].t > 3
        || !phrase.every((note) => note.type === 'tap' || note.type === 'roll')) continue;
    powerPhrases++;
    for (const note of phrase) note.power = powerPhrases;
    earliestPower = phrase[3].t + 10;
    i += 3;
  }
  return chart;
}

export class RhythmRun {
  constructor(chart, level) {
    this.notes = chart.map((note) => ({ ...note, state: 'pending' }));
    this.windows = DIFFICULTIES[level].windows;
    this.chordWindow = DIFFICULTIES[level].chord;
    this.cursor = 0;
    this.active = new Set();
    this.hits = this.misses = this.combo = this.bestCombo = this.score = this.quality = this.boost = 0;
    this.powerProgress = new Map();
    this.revision = 0;
    this.feedback = '';
  }

  get judged() { return this.hits + this.misses; }
  get accuracy() { return this.judged ? Math.round(this.quality * 100 / this.judged) : 0; }
  get window() { return this.windows[2]; }

  grade(distance) {
    return distance <= this.windows[0] ? 100 : distance <= this.windows[1] ? 75 : 50;
  }

  settle(note, points) {
    if (note.state === 'hit' || note.state === 'miss') return;
    this.active.delete(note);
    this.judgment = { lane: note.to ?? note.lane, other: note.other, points,
      offset: points ? Math.round(note.delta * 1000) : null };
    this.revision++;
    if (!points) {
      note.state = 'miss';
      this.misses++;
      this.combo = 0;
      this.feedback = 'Miss';
      return;
    }

    note.state = 'hit';
    this.hits++;
    this.combo++;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    this.quality += points / 100;
    this.score += points * Math.min(4, 1 + Math.floor((this.combo - 1) / 10)) * (this.boost ? 2 : 1);
    if (this.boost) this.boost--;
    this.feedback = points === 100 ? 'Perfect' : points === 75 ? 'Great' : 'Good';
    if (note.power) {
      const completed = (this.powerProgress.get(note.power) ?? 0) + 1;
      this.powerProgress.set(note.power, completed);
      if (completed === 4) {
        this.boost = 6;
        this.feedback += ' · Power ×2';
      }
    }
  }

  advance(t) {
    while (this.cursor < this.notes.length && this.notes[this.cursor].t + this.window < t) {
      const note = this.notes[this.cursor++];
      if (note.state === 'pending' || note.type === 'chord' && note.state === 'active') this.settle(note, 0);
    }
    for (const note of this.active) {
      if (note.type === 'chord') {
        if (note.firstPress + this.chordWindow < t) this.settle(note, 0);
      } else if (note.owner === null) {
        if (note.rejoinUntil < t) this.settle(note, 0);
      } else if (note.type === 'hold' && note.end <= t) this.settle(note, note.points);
      else if (note.type === 'slide' && note.end + this.window < t) this.settle(note, 0);
    }
  }

  press(lane, input, t) {
    this.advance(t);
    for (const note of this.active) {
      if (note.owner === null && note.lane === lane && note.type !== 'chord') {
        note.owner = input;
        this.advance(t);
        return;
      }
      if (note.type === 'slide' && input.startsWith('key:') && note.owner?.startsWith('key:') && note.owner !== input
          && this.land(note, lane, t)) return;
    }

    let closest, distance = Infinity;
    for (let i = this.cursor; i < this.notes.length; i++) {
      const note = this.notes[i];
      if (note.t > t + this.window) break;
      if (note.state !== 'pending' && !(note.type === 'chord' && note.state === 'active')) continue;
      if (lane !== note.lane && lane !== note.other) continue;
      if (note.pressed?.has(lane)) continue;
      const delta = Math.abs(note.t - t);
      if (delta <= this.window && delta < distance) {
        closest = note;
        distance = delta;
      }
    }
    if (!closest) return;
    const points = this.grade(distance);
    if (closest.delta === undefined || distance >= Math.abs(closest.delta)) closest.delta = t - closest.t;
    if (closest.type === 'chord') {
      closest.pressed ??= new Set();
      closest.pressed.add(lane);
      closest.points = Math.min(closest.points ?? 100, points);
      if (closest.pressed.size === 2) this.settle(closest, closest.points);
      else {
        closest.firstPress = t;
        closest.state = 'active';
        this.active.add(closest);
      }
    } else if (closest.type === 'hold' || closest.type === 'slide') {
      closest.owner = input;
      closest.points = points;
      closest.state = 'active';
      this.active.add(closest);
    } else this.settle(closest, points);
  }

  land(note, lane, t) {
    const distance = Math.abs(note.end - t);
    if (note.to !== lane || distance > this.window) return false;
    if (distance >= Math.abs(note.delta)) note.delta = t - note.end;
    this.settle(note, Math.min(note.points, this.grade(distance)));
    return true;
  }

  move(input, lane, t) {
    this.advance(t);
    for (const note of this.active) {
      if (note.owner !== input || lane === note.lane) continue;
      if (note.type === 'hold') this.settle(note, 0);
      else this.land(note, lane, t);
    }
  }

  release(input, t, canceled = false) {
    this.advance(t);
    for (const note of this.active) {
      if (note.owner !== input) continue;
      this.settle(note, !canceled && note.type === 'hold' && note.end - t <= this.windows[1] ? note.points : 0);
    }
  }

  pause(t) {
    this.advance(t);
    for (const note of this.active) {
      if (note.type === 'chord') {
        note.pressed.clear();
        note.points = note.delta = undefined;
        note.state = 'pending';
        this.active.delete(note);
      } else {
        note.owner = null;
        note.rejoinUntil = t + 0.22;
      }
    }
  }

  finish() {
    for (const note of this.active) this.settle(note, 0);
    for (let i = this.cursor; i < this.notes.length; i++) this.settle(this.notes[i], 0);
    this.cursor = this.notes.length;
  }
}
