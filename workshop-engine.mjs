import { DIFFICULTIES } from './rhythm-engine.mjs?v=12';

const requireThat = (condition, message) => { if (!condition) throw new Error(message); };
const finite = Number.isFinite;
const keyFor = ({ song, level }) => 'pixeldj.workshop.v1:' + JSON.stringify([song, level]);

export async function songIdentity(track) {
  if (track.library) return track.url;
  if (!track.contentId) {
    requireThat(globalThis.crypto?.subtle, 'Open PixelDJ over HTTPS or localhost to identify imported audio.');
    const hash = await crypto.subtle.digest('SHA-256', await track.file.arrayBuffer());
    track.contentId = 'sha256:' + Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
  }
  return track.contentId;
}

// Gestures arrive together when the last finger lifts. Only overlapping short
// presses on two different lanes form a chord. Longer gestures keep their tails.
export function gestureNotes(presses, grid = 0) {
  const snap = t => grid ? Math.round(t / grid) * grid : t;
  const sorted = [...presses].sort((a, b) => a.t - b.t);
  const notes = [];
  for (let i = 0; i < sorted.length;) {
    const first = sorted[i++];
    const group = [first];
    while (i < sorted.length && sorted[i].t - first.t <= .035 && sorted[i].t <= first.end) group.push(sorted[i++]);
    if (group.length === 2 && first.lane !== group[1].lane && group.every(p => p.end - p.t < .2)) {
      notes.push({ type: 'chord', lane: first.lane, other: group[1].lane, t: snap(first.t) });
    } else {
      for (const p of group) {
        const t = snap(p.t);
        notes.push(p.end - p.t >= .2 ? { type: 'hold', lane: p.lane, t, end: grid ? t + (p.end - p.t) : p.end }
          : { type: 'tap', lane: p.lane, t });
      }
    }
  }
  return notes;
}

export function validateNotes(notes, { duration, level }) {
  requireThat(Object.hasOwn(DIFFICULTIES, level) && finite(duration) && duration > 0, 'Invalid song or difficulty.');
  requireThat(Array.isArray(notes), 'Expected a list of notes.');
  const laneOK = lane => Number.isInteger(lane) && lane >= 0 && lane < DIFFICULTIES[level].lanes;
  let previous = -1, tail = -1;
  for (const [index, note] of notes.entries()) {
    const fail = msg => requireThat(false, 'Note ' + (index + 1) + ' · ' + msg);
    if (!note || !['tap', 'hold', 'chord'].includes(note.type)) fail('Unknown note type.');
    const keys = ['type', 'lane', 't', ...(note.type === 'hold' ? ['end'] : note.type === 'chord' ? ['other'] : [])];
    if (Object.keys(note).some(k => !keys.includes(k))) fail('Unsupported note fields.');
    if (!laneOK(note.lane) || !finite(note.t) || note.t < 0 || note.t >= duration) fail('Lane or time outside song.');
    if (note.t <= previous || note.t < tail) fail('Notes overlap or are out of order. Move or delete a note.');
    if (note.type === 'hold' && (!finite(note.end) || note.end <= note.t || note.end > duration)) fail('Invalid hold end.');
    if (note.type === 'chord' && (!laneOK(note.other) || note.other === note.lane)) fail('Chord needs two different lanes.');
    previous = note.t;
    tail = note.end ?? previous;
  }
  return notes;
}

export function parseChart(json, target) {
  const chart = JSON.parse(json);
  requireThat(chart?.version === 1 && chart.format === 'PixelDJ Workshop', 'Unknown chart format or version.');
  requireThat(chart.song === target.song && chart.level === target.level, 'Choose the matching song and difficulty first.');
  requireThat(finite(chart.duration) && Math.abs(chart.duration - target.duration) <= .025, 'Song duration differs.');
  validateNotes(chart.notes, target);
  return chart;
}

export function readChart(storage, target) {
  const json = storage.getItem(keyFor(target));
  if (json === null) return null;
  const chart = parseChart(json, target);
  requireThat(typeof chart.revision === 'string' && chart.revision.length > 0, 'Missing chart revision.');
  return chart;
}

export class ChartEditor {
  constructor(target, saved = null) {
    this.target = target;
    this.saved = saved;
    this.notes = saved?.notes ?? [];
    this.clean = this.notes;
    this.undoStack = [];
    this.redoStack = [];
  }
  get dirty() { return this.notes !== this.clean; }
  edit(notes) {
    if (!this.recordingRange) {
      this.undoStack.push(this.notes);
      if (this.undoStack.length > 100) this.undoStack.shift();
    }
    this.redoStack.length = 0;
    this.notes = notes.slice().sort((a, b) => a.t - b.t);
  }
  undo() {
    if (!this.undoStack.length) return;
    this.redoStack.push(this.notes);
    this.notes = this.undoStack.pop();
  }
  redo() {
    if (!this.redoStack.length) return;
    this.undoStack.push(this.notes);
    this.notes = this.redoStack.pop();
  }
  move(note, t, lane = note.lane) {
    requireThat(this.notes.includes(note), 'Select a note first.');
    const next = { ...note, t, lane };
    const count = DIFFICULTIES[this.target.level].lanes;
    if (note.type === 'chord') next.other = note.other + lane - note.lane;
    requireThat(Number.isInteger(lane) && lane >= 0 && lane < count &&
      (next.other === undefined || next.other >= 0 && next.other < count), 'Both lanes must fit on the timeline.');
    if (note.type === 'hold') next.end = t + (note.end - note.t);
    requireThat(finite(t) && t >= 0 && t < this.target.duration && !(next.end > this.target.duration), 'Move stays within the song.');
    this.edit(this.notes.map(n => n === note ? next : n));
    return next;
  }
  remove(note) {
    requireThat(this.notes.includes(note), 'Select a note first.');
    this.edit(this.notes.filter(n => n !== note));
  }
  replaceRange(start, end) {
    requireThat(finite(start) && finite(end) && start >= 0 && start < end && end <= this.target.duration, 'Choose a range within the song.');
    requireThat(!this.notes.some(n => n.type === 'hold' && [start, end].some(t => n.t < t && n.end > t)), 'Range cuts through a hold. Adjust its boundaries.');
    this.edit(this.notes.filter(n => n.t < start || n.t >= end));
  }
  beginRange(start, end) {
    this.replaceRange(start, end);
    this.recordingRange = true;
  }
  endRange() {
    this.recordingRange = false;
  }
  document() {
    validateNotes(this.notes, this.target);
    return { format: 'PixelDJ Workshop', version: 1, ...this.target, notes: this.notes };
  }
  save(storage) {
    const doc = this.document();
    const current = readChart(storage, this.target);
    requireThat(current?.revision === this.saved?.revision, 'Saved chart changed in another tab. Export this draft before reopening.');
    if (current && JSON.stringify(current.notes) === JSON.stringify(doc.notes)) {
      this.clean = this.notes;
      return current;
    }
    const revision = Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('');
    const chart = { ...doc, revision };
    storage.setItem(keyFor(this.target), JSON.stringify(chart));
    this.saved = chart;
    this.clean = this.notes;
    return chart;
  }
}
