import {fiveTrackChart} from './timeline-grid.mjs?v=17';
export const LANES = [
  { name: 'Green', key: 'D', color: '#53f294' },
  { name: 'Red', key: 'F', color: '#ff5a65' },
  { name: 'Yellow', key: 'J', color: '#ffe063' },
  { name: 'Blue', key: 'K', color: '#59b6ff' },
  { name: 'Purple', key: 'L', color: '#c68aff' },
];

export const DIFFICULTIES = {
  easy:   { lanes: 3, windows: [0.075, 0.125, 0.185], chord: 0.09, gap: 0.45, sensitivity: 1.65, floor: 0.065, lead: 1.8 },
  normal: { lanes: 4, windows: [0.055, 0.095, 0.145], chord: 0.075, gap: 0.26, sensitivity: 1.32, floor: 0.045, lead: 1.55 },
  hard:   { lanes: 4, windows: [0.040, 0.070, 0.110], chord: 0.06, gap: 0.165, sensitivity: 1.20, floor: 0.035, lead: 1.3 },
  expert: { lanes: 4, windows: [0.030, 0.055, 0.090], chord: 0.05, gap: 0.080, sensitivity: 1.02, floor: 0.024, lead: 1.15 },
  five:   { lanes: 5, windows: [0.030, 0.055, 0.090], chord: 0.05, gap: 0.080, sensitivity: 1.02, floor: 0.024, lead: 1.15 },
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

// Offset is wall-clock input latency, not a displacement of the song or its chart.
export function correctedSongTime(playback, timestamp, offsetMs = 0) {
  const offset = clamp(Number(offsetMs)||0, -250, 250);
  return playback.time(timestamp - offset);
}

export class RhythmPlayback {
  constructor(context, buffer, volume) {
    this.context = context;
    this.buffer = buffer;
    this.gain = context.createGain();
    this.gain.gain.value = volume;
    this.gain.connect(context.destination);
    this.position = 0;
    this.rate = 1;
  }

  time(timestamp) {
    if (!this.source) return this.position;
    return this.position + (audibleContextTime(this.context, timestamp) - this.startsAt) * this.rate;
  }

  countdown(timestamp) {
    return this.position - this.time(timestamp);
  }

  start(delay = 3, rate = 1) {
    this.stop();
    const source = this.context.createBufferSource();
    source.buffer = this.buffer;
    this.rate = rate;
    if (rate !== 1) source.playbackRate.value = rate;
    source.connect(this.gain);
    this.startsAt = Math.max(this.context.currentTime, audibleContextTime(this.context) + delay);
    source.start(this.startsAt, this.position);
    this.source = source;
  }

  pause() {
    if (!this.source) return;
    const liveTime = this.time();
    const pauseTime = this.context.state === 'running' ? liveTime
      : Math.min(liveTime, this.position + (this.context.currentTime - this.startsAt) * this.rate);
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

// A short Hann spectrum complements the beat clock's existing band envelopes.
// Use the louder channel per window so opposite-phase stereo retains its attacks.
function spectralAnalyzer(rate, channels) {
  const size = 512, half = size / 2;
  const rings = channels.map(() => new Float32Array(size));
  const powers = new Float64Array(channels.length);
  const real = new Float64Array(size), imag = new Float64Array(size);
  const previous = new Float64Array(half);
  const deltas = new Float64Array(half);
  const cosine = [], sine = [], window = [], reversed = [];
  for (let i = 0; i < size; i++) {
    const angle = 2 * Math.PI * i / size;
    cosine[i] = Math.cos(angle);
    sine[i] = -Math.sin(angle);
    window[i] = 0.5 - 0.5 * cosine[i];
    reversed[i] = (reversed[i >> 1] >> 1) | ((i & 1) * half);
  }
  let cursor = 0;
  return {
    sample(channel, value) {
      const ring = rings[channel];
      powers[channel] += value * value - ring[cursor] ** 2;
      ring[cursor] = value;
      if (channel === rings.length - 1) cursor = (cursor + 1) % size;
    },
    measure() {
      const ring = rings[powers[1] > powers[0] ? 1 : 0];
      for (let i = 0; i < size; i++) {
        real[reversed[i]] = ring[(cursor + i) % size] * window[i];
      }
      imag.fill(0);
      for (let width = 2; width <= size; width *= 2) {
        for (let start = 0; start < size; start += width) {
          for (let j = 0; j < width / 2; j++) {
            const a = start + j, b = a + width / 2, k = j * size / width;
            const x = real[b] * cosine[k] - imag[b] * sine[k];
            const y = real[b] * sine[k] + imag[b] * cosine[k];
            real[b] = real[a] - x;
            imag[b] = imag[a] - y;
            real[a] += x;
            imag[a] += y;
          }
        }
      }
      let bassPeak = 0, lowerMidPeak = 0;
      const attackPower = [0, 0, 0];
      let rise = 0;
      let total = 0, midPower = 0, strongest = 1, midPeak = 0;
      for (let k = 1; k < half; k++) {
        const hz = k * rate / size;
        const power = (real[k] ** 2 + imag[k] ** 2) / size ** 2;
        const magnitude = Math.sqrt(power);
        if (hz >= 40 && hz < 160) bassPeak = Math.max(bassPeak, magnitude);
        if (hz >= 180 && hz < 380) lowerMidPeak = Math.max(lowerMidPeak, magnitude);
        deltas[k] = Math.max(0, magnitude - previous[k]);
        if (hz >= 180 && hz < 2400) {
          midPower += power;
          if (magnitude > previous[midPeak]) midPeak = k;
        }
        const band = hz < 180 ? 0 : hz < 2400 ? 1 : 2;
        rise += deltas[k];
        attackPower[band] += deltas[k] ** 2;
        previous[k] = magnitude;
        total += power;
        if (hz < 4000 && magnitude > previous[strongest]) strongest = k;
      }
      if (midPeak && previous[midPeak] ** 2 > total * 0.035) strongest = midPeak;
      const left = previous[strongest - 1], center = previous[strongest], right = previous[strongest + 1] || 0;
      const offset = clamp((right - left) / (2 * (2 * center - left - right) || 1), -0.5, 0.5);
      return { rise, attackPower, distinctBass: bassPeak > lowerMidPeak * 1.6, bin: strongest,
        partials: Float32Array.from(previous.subarray(0, Math.min(half, Math.ceil(4000 * size / rate) + 2))),
        pitch: (strongest + offset) * rate / size,
        tone: Math.min(1, (left ** 2 + center ** 2 + right ** 2) /
          ((strongest === midPeak ? midPower : total) || 1)), magnitude: center,
        tonalRise: deltas[strongest] + deltas[strongest - 1] + (deltas[strongest + 1] || 0) };
    },
  };
}

export function analyze(buffer) {
  const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) => buffer.getChannelData(i));
  const stride = Math.max(1, Math.floor(buffer.sampleRate / 16000));
  const rate = buffer.sampleRate / stride;
  const hop = Math.round(rate * 0.01);
  const bassMix = 1 - Math.exp(-2 * Math.PI * 150 / rate);
  const midMix = 1 - Math.exp(-2 * Math.PI * 1800 / rate);
  const spectrum = spectralAnalyzer(rate, channels);
  const filters = channels.map(() => ({ bass: 0, lowPass: 0 }));
  const frames = [];
  let bassEnergy = 0, midEnergy = 0, highEnergy = 0, count = 0;
  let previous = [0, 0, 0];
  for (let i = 0; i < buffer.length; i += stride) {
    for (let channel = 0; channel < channels.length; channel++) {
      const value = channels[channel][i];
      spectrum.sample(channel, value);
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
      ...spectrum.measure(),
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
    f.flux > 0.12 && f.flux >= frames[i - 1].flux && f.flux > frames[i + 1].flux);
  if (peaks.length < 24) return null;
  const scores = [];
  for (let lag = Math.ceil(0.28 / hop); lag <= Math.floor(0.85 / hop); lag++) {
    let xy=0,xx=0,yy=0;
    for(let i=lag;i<values.length;i++) { const x=values[i],y=values[i-lag];xy+=x*y;xx+=x*x;yy+=y*y; }
    scores.push({lag,score:xy/Math.sqrt(xx*yy || 1)});
  }
  const max = Math.max(...scores.map(x=>x.score));
  if (max < 0.30) return null;
  const candidates = scores.filter((x,i)=>x.score>=max*0.88 && x.score>=(scores[i - 1]?.score??0) && x.score>=(scores[i + 1]?.score??0));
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

const onsetCache = new WeakMap();
const pitchDistance = (a, b) => Math.abs(Math.log2(a / b));

function tonalLane(pitch) {
  if (pitch < 160) return 0;
  if (pitch < 400) return 1;
  return pitch < 900 ? 2 : 3;
}

// All difficulties and stage cues read the same observed attacks. The labels are
// mixture-level proxies: low thump, mid attack, bright tick, or pitched onset.
export function musicalEvents(frames) {
  if (onsetCache.has(frames)) return onsetCache.get(frames);
  const events = [];
  const strengths = frames.map(f => Math.sqrt(f.rise * Math.max(0.02, f.flux)));
  let background = 0;
  for (let i = 2; i < frames.length - 4; i++) {
    const f = frames[i], strength = strengths[i];
    background += 0.025 * (strength - background);
    if (strength < Math.max(0.012, background * 1.12) || f.energy < 0.12 ||
        strength < strengths[i - 2] || strength < strengths[i - 1] ||
        strength <= strengths[i + 1] || strength <= strengths[i + 2]) continue;
    const [low, mid, high] = f.attackPower.map((power, band) =>
      Math.sqrt(power + frames[i + 1].attackPower[band]));
    const body = frames[i + 2];
    const pitched = body.tone > 0.48 && body.magnitude > 0.003 &&
      pitchDistance(body.pitch, frames[i + 3].pitch) < 0.15;
    const bass = low > mid * 0.8 && low > high;
    const bright = high > mid * 1.15 && high > low;
    const melodic = pitched && !bright && !bass && body.pitch >= 150 &&
      Math.max(f.tonalRise, frames[i + 1].tonalRise) > body.magnitude * 0.25;
    const lane = melodic ? tonalLane(body.pitch) : bass ? 0 : bright ? 3 : 1;
    events.push({ t: f.t, frame: i, strength, contrast: strength / Math.max(0.012, background),
      pitch: body.pitch, pitched, melodic, lane, flux: f.flux, bassRise: f.bassRise,
      layered: body.distinctBass && low > 0.009 && high > 0.008 && Math.min(low, high) > mid * 0.55 &&
        Math.min(low, high) > Math.max(low, high) * 0.27,
      other: lane === 0 || (lane !== 3 && high > low) ? 3 : 0 });
  }
  onsetCache.set(frames, events);
  return events;
}

function selectAttacks(frames, duration, level) {
  const events = musicalEvents(frames);
  const grid = detectBeatGrid(frames, duration);
  const difficulty = DIFFICULTIES[level];
  const step = grid && grid.step / (level === 'expert' ? 2 : 1);
  const slots = step && Math.round(4 * grid.period / step);
  const accents = new Float64Array(slots || 0);
  const sectionLength = grid ? 8 * grid.period : 3;
  const energy = new Float64Array(Math.ceil(duration / sectionLength) + 1);
  const candidates = [];
  const motif = new Map();
  for (const e of events) {
    if (e.t < 0.25 || e.t > duration - 0.21) continue;
    const section = Math.floor(e.t / sectionLength);
    energy[section] += e.strength;
    const beat = step ? Math.round((e.t - grid.phase) / step) : 0;
    const target = grid && grid.phase + beat * step;
    const aligned = grid && Math.abs(target - e.t) <= Math.min(0.036, step * 0.34);
    const slot = slots ? ((beat % slots) + slots) % slots : 0;
    let recurrence = 0;
    if (aligned) {
      accents[slot] += e.strength;
      // Reward an audible voice returning to its place in the previous phrase.
      const key = slot * 4 + e.lane;
      const prior = motif.get(key);
      if (prior && beat - prior.beat === slots) recurrence = Math.min(prior.strength, e.strength) /
        Math.max(prior.strength, e.strength);
      if (!prior || prior.beat !== beat || prior.strength < e.strength) {
        motif.set(key, { beat, strength: e.strength });
      }
    }
    candidates.push({ ...e, t: aligned ? target : e.t, aligned, section, slot, recurrence });
  }
  const typicalAttack = median(candidates.map(e => e.strength)) || 0;
  const typical = median(Array.from(energy).filter(x => x > 0)) || 1;
  const maxAccent = Math.max(0.001, ...accents);
  const eligible = [];
  for (const e of candidates) {
    const activity = clamp(energy[e.section] / typical, 0.45, 1.5);
    if (e.t < 0.25 || e.t > duration - 0.21 ||
        e.strength < difficulty.floor * 0.75 / Math.sqrt(activity) ||
        e.contrast < difficulty.sensitivity / Math.sqrt(activity)) continue;
    // Strong off-grid accents survive on their recorded timing.
    if (grid && !e.aligned && (e.contrast < 3.5 || e.strength < 0.16)) continue;
    // In a sparse section reserve the weaker subdivisions for the denser levels.
    if (activity < 1 && e.strength < typicalAttack * (1 - activity) * difficulty.sensitivity &&
        e.contrast < 4) continue;
    const accent = e.aligned ? 1 + accents[e.slot] / maxAccent + 0.35 * e.recurrence : 0.9;
    eligible.push({ ...e, weight: Math.sqrt(e.strength) * accent * Math.min(2, Math.sqrt(e.contrast)) });
  }
  // Weighted interval scheduling: compare whole playable sequences, including
  // competing flams/ghost notes on either side of the prominent attack.
  eligible.sort((a, b) => a.t - b.t);
  const scores = [0], back = [], take = [];
  let compatible = 0;
  for (const [i, e] of eligible.entries()) {
    while (compatible < i && e.t - eligible[compatible].t >= difficulty.gap - 1e-6) compatible++;
    const score = scores[compatible] + e.weight;
    take[i] = score > scores[i];
    back[i] = compatible;
    scores.push(Math.max(score, scores[i]));
  }
  const selected = [];
  for (let n = eligible.length; n > 0;) {
    const i = n - 1;
    if (take[i]) selected.push(eligible[i]);
    n = take[i] ? back[i] : i;
  }
  return selected.reverse();
}

function sustainedEnd(frames, event, limit) {
  if (!(event.melodic || (event.pitched && event.pitch < 160)) || limit - event.t < 0.33) return null;
  const start = frames[event.frame + 2];
  let end = start.t;
  for (let i = event.frame + 3; i < frames.length && frames[i].t <= limit; i++) {
    const f = frames[i];
    const bin = start.bin;
    const magnitude = f.partials[bin];
    // Follow the starting partial even when a drum overtakes it in the mix.
    const sides = Math.max(f.partials[Math.max(0, bin - 2)], f.partials[bin + 2] || 0);
    if (magnitude > Math.max(0.003, start.magnitude * 0.38, sides * 1.35)) end = f.t;
    else if (f.t - end > 0.035) break;
  }
  return end - event.t >= 0.33 ? end : null;
}

function directionalPhrase(frames, first, next) {
  if (!first.melodic || !next.melodic || Math.abs(next.lane - first.lane) !== 1 ||
      pitchDistance(next.pitch, first.pitch) < 0.15) return false;
  let voiced = 0, lastTone = frames[first.frame + 2].t;
  for (let i = first.frame + 2; i < next.frame; i++) {
    const f = frames[i];
    if (f.magnitude > 0.004 && f.tone > 0.4 && pitchDistance(f.pitch, first.pitch) < 0.4) {
      voiced++;
      lastTone = f.t;
    } else if (f.t - lastTone > 0.060) return false;
  }
  return voiced >= (next.frame - first.frame) * 0.55;
}

export function concertCues(frames, duration) {
  return selectAttacks(frames, duration, 'normal').map(({ t, flux, bassRise }) => ({
    t, attack: Math.min(1, flux / 3), bass: Math.min(1, bassRise / 1.6),
  }));
}

export function makeChart(buffer, level, frames = analyze(buffer)) {
  if(level==='five')return fiveTrackChart(makeChart(buffer,'expert',frames),frames);
  const difficulty = DIFFICULTIES[level];
  const events = selectAttacks(frames, buffer.duration, level);
  const chart = [];
  const advanced = level === 'hard' || level === 'expert';
  for (let i = 0; i < events.length; i++) {
    const e = events[i], next = events[i + 1], third = events[i + 2];
    const tap = { type: 'tap', t: e.t, lane: Math.min(difficulty.lanes - 1, e.lane) };
    const gap = next ? next.t - e.t : Infinity;
    // Let the lead carry through quieter subdivisions, but yield to a fresh accent.
    let interrupt = i + 1;
    if (e.melodic) {
      while (interrupt < events.length && events[interrupt].t < e.t + 1.6 &&
          events[interrupt].strength < e.strength * 0.8) interrupt++;
    }
    const end = level !== 'easy' && sustainedEnd(frames, e, Math.min(e.t + 1.6,
      buffer.duration - 0.20, (events[interrupt]?.t ?? Infinity) - 0.055));
    if (end) {
      chart.push({ ...tap, type: 'hold', end });
      while (events[i + 1]?.t < end + 0.055) i++;
    } else if (advanced && third && gap <= 0.32 && Math.abs(third.t - next.t - gap) < gap * 0.17 &&
        Math.min(e.strength, next.strength, third.strength) > 0.65 * Math.max(e.strength, next.strength, third.strength) &&
        [e, next, third].every(hit => !hit.melodic && !hit.layered && hit.lane === e.lane)) {
      for (const hit of [e, next, third]) chart.push({ ...tap, t: hit.t, type: 'roll' });
      i += 2;
    } else if (advanced && gap >= 0.165 && gap <= 0.55 && directionalPhrase(frames, e, next)) {
      chart.push({ ...tap, type: 'slide', to: next.lane, end: next.t });
      i++;
    } else if (level !== 'easy' && e.layered) {
      chart.push({ ...tap, type: 'chord', other: e.other });
    } else {
      chart.push(tap);
    }
  }
  if (level === 'easy') return chart;
  let powerPhrases = 0;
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

// A featured melody chart uses one shared pitch contour at all difficulties.
// Optional separated lead frames improve the evidence, without changing audio playback.
export function melodyMaster(buffer, frames = analyze(buffer), leadFrames = frames) {
  const grid = detectBeatGrid(frames, buffer.duration);
  const lead = musicalEvents(leadFrames).filter(e => e.melodic).map(e => ({ ...e, source: 'lead' }));
  // Recover sustained, pitched phrases that can be masked by loud percussion.
  // Require a stable partial for at least 60ms before accepting a pitch change.
  let start = -1, pitch = 0;
  const segments = [];
  function close(end) {
    if (start < 0 || end - start < 6) return;
    const first = leadFrames[start], last = leadFrames[end - 1];
    const onset = Math.max(0, first.t - 0.012);
    const existing = lead.find(e => Math.abs(e.t - onset) < 0.075 && pitchDistance(e.pitch, pitch) < 0.18);
    if (existing) {
      existing.release = Math.max(existing.release || 0, last.t);
    } else if (first.tone >= 0.48 && first.magnitude >= 0.005) {
      const nearby = leadFrames.slice(Math.max(0,start-3),start+3);
      // Do not turn a steady tone into arbitrary taps; accept real attacks or a
      // voiced change, including a legato pitch transition.
      const previous = segments.at(-1);
      const transition = previous && first.t - previous.end < 0.12 && pitchDistance(pitch,previous.pitch) > 0.095;
      const attack = Math.max(...nearby.map(f => f.tonalRise || 0));
      if (transition || attack > first.magnitude * 0.15) {
        lead.push({ t:onset, pitch, release:last.t, strength:Math.max(0.05,first.magnitude*6),
          contrast:2, source:'lead', melodic:true, layered:false, frame:start });
      }
    }
    segments.push({ pitch, end:last.t });
  }
  for (let i=0;i<=leadFrames.length;i++) {
    const f=leadFrames[i];
    const voiced=f && f.pitch>=150 && f.pitch<=3200 && f.tone>=0.46 && f.magnitude>=0.004;
    if (voiced && (start<0 || pitchDistance(f.pitch,pitch)<0.10)) {
      if(start<0){start=i;pitch=f.pitch;}
      continue;
    }
    close(i);
    start=voiced?i:-1;pitch=voiced?f.pitch:0;
  }
  // A repeated pitch keeps its identity. Quantile boundaries are learned once
  // for the song, not rotated randomly with note index or difficulty.
  const pitches=[...new Set(lead.map(e=>Math.round(69+12*Math.log2(e.pitch/440))))].sort((a,b)=>a-b);
  const pitchLane=p=> {
    const midi=Math.round(69+12*Math.log2(p/440)), i=pitches.indexOf(midi);
    return pitches.length<=1?1:Math.min(3,Math.floor(4*i/pitches.length));
  };
  const out=[];
  for(const e of lead.sort((a,b)=>a.t-b.t)){
    if(e.t<0.25 || e.t>buffer.duration-.20)continue;
    let t=e.t;
    if(grid){
      const step=grid.step/2, target=grid.phase+Math.round((t-grid.phase)/step)*step;
      if(Math.abs(target-t)<0.022)t=target;
    }
    const n={...e,t,lane:pitchLane(e.pitch)};
    const prev=out.at(-1);
    if(prev && n.t-prev.t<.065){
      if(n.strength>prev.strength)out[out.length-1]=n;
    }else out.push(n);
  }
  return out;
}

export function makeMelodyChart(buffer, level, frames = analyze(buffer), leadFrames = frames) {
  if(level==='five')return fiveTrackChart(makeMelodyChart(buffer,'expert',frames,leadFrames),frames);
  const d=DIFFICULTIES[level], lead=melodyMaster(buffer,frames,leadFrames);
  if(!lead.length)return makeChart(buffer,level,frames);
  const master=selectAttacks(frames,buffer.duration,'expert');
  // Only fill gaps with distinct supporting beats. A lead riff should remain
  // recognizable even during a busy drum groove.
  const exclusion=level==='expert'?.12:level==='hard'?.17:.24;
  let cursor=0;
  const support=[];
  for(const e of master){
    while(cursor+1<lead.length && Math.abs(lead[cursor+1].t-e.t)<Math.abs(lead[cursor].t-e.t))cursor++;
    if(Math.abs(lead[cursor].t-e.t)<exclusion)continue;
    if(e.melodic || e.contrast<1.65)continue;
    support.push({...e,source:'rhythm'});
  }
  // All difficulty levels reduce the same lead events. Lower difficulty
  // preserves salient melody accents with wider spacing instead of new notes.
  const gap={easy:.44,normal:.235,hard:.14,expert:.085}[level];
  const events=[...lead,...support].sort((a,b)=>a.t-b.t);
  const scores=[0],back=[],take=[];let j=0;
  for(let i=0;i<events.length;i++){
    const e=events[i];
    while(j<i&&e.t-events[j].t>=gap-1e-6)j++;
    const w=(e.source==='lead'?5.5:0.65)*Math.sqrt(Math.max(.025,e.strength))*
      (e.source==='lead'?1.5:Math.min(1.7,Math.sqrt(e.contrast||1)));
    const score=scores[j]+w;
    take[i]=score>scores[i];back[i]=j;scores.push(Math.max(score,scores[i]));
  }
  const chosen=[];
  for(let n=events.length;n>0;){const i=n-1;if(take[i])chosen.push(events[i]);n=take[i]?back[i]:i;}
  chosen.reverse();
  const notes=[];
  for(let i=0;i<chosen.length;i++){
    const e=chosen[i], next=chosen[i+1];
    const lane=d.lanes===3?Math.min(2,Math.floor(e.lane*3/4)):e.lane;
    const note={type:'tap',t:e.t,lane,source:e.source};
    if(e.source==='lead'){
      note.pitch=e.pitch;
      const nextLead=chosen.slice(i+1).find(n=>n.source==='lead');
      const release=Math.max(e.release||e.t,sustainedEnd(leadFrames,e,Math.min(e.t+1.8,buffer.duration-.2))||e.t);
      const end=Math.min(release,e.t+1.8,buffer.duration-.2,(nextLead?.t??Infinity)-.065);
      if(level!=='easy' && end-e.t>=.30){
        note.type='hold';note.end=end;
        // Do not cut a genuine held melody short just to fit a backing drum.
        while(chosen[i+1]?.source==='rhythm' && chosen[i+1].t<end+.06)i++;
      } else if((level==='hard'||level==='expert') && next?.source==='lead' &&
          next.t-e.t>=.165 && next.t-e.t<=.55 && directionalPhrase(leadFrames,e,next)){
        note.type='slide';note.to=next.lane;note.end=next.t;i++;
      }
    } else if(level!=='easy' && e.layered) {
      const other=Math.min(d.lanes-1,e.other);
      if(other!==lane){note.type='chord';note.other=other;}
    }
    notes.push(note);
  }
  if(level==='hard'||level==='expert'){
    for(let i=0;i<notes.length-2;i++){
      const a=notes[i],b=notes[i+1],c=notes[i+2],dt=b.t-a.t;
      if([a,b,c].every(n=>n.source==='rhythm'&&n.type==='tap'&&n.lane===a.lane)&&dt<.28&&Math.abs(c.t-b.t-dt)<.035){
        a.type=b.type=c.type='roll';i+=2;
      }
    }
  }
  let phrase=0,earliest=7;
  if(level!=='easy')for(let i=0;i<=notes.length-4;i++){
    const group=notes.slice(i,i+4);
    if(group[0].t>=earliest&&group[3].t-group[0].t<=3&&group.every(n=>n.type==='tap'||n.type==='roll')){
      for(const n of group)n.power=phrase+1;
      phrase++;earliest=group[3].t+10;i+=3;
    }
  }
  return notes;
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
