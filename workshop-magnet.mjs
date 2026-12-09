// Timeline objects retain their exact captured timing unless a magnet is enabled.
export function magneticTime(time, { duration, step = 0, phase = 0, anchors = [], radius = .045 } = {}) {
  if (!Number.isFinite(time) || !Number.isFinite(duration) || duration <= 0) throw new Error('Invalid timeline time');
  const raw = Math.max(0, Math.min(duration, time));
  const limit = Math.max(0, Math.min(.12, radius));
  let best = raw, distance = limit + 1e-9;
  const offer = t => {
    if (Number.isFinite(t) && t >= 0 && t <= duration && Math.abs(t-raw) < distance) {
      best = t; distance = Math.abs(t-raw);
    }
  };
  if (Number.isFinite(step) && step > 0) offer(phase + Math.round((raw-phase)/step)*step);
  for (const anchor of anchors) offer(anchor);
  return best;
}

export function adjustObject(note, changes, { duration, lanes = 4, magnet = {} }) {
  if (!note || !['tap','hold','chord'].includes(note.type)) throw new Error('Invalid object');
  const n = { ...note };
  const clampLane = lane => Math.max(0,Math.min(lanes-1,Math.round(lane)));
  if (changes.lane !== undefined) {
    if (!Number.isFinite(changes.lane)) throw new Error('Invalid lane');
    let lane=clampLane(changes.lane);
    if(n.type==='chord') {
      const offset=n.other-n.lane;
      lane=Math.max(Math.max(0,-offset),Math.min(Math.min(lanes-1,lanes-1-offset),lane));
      n.other=lane+offset;
    }
    n.lane=lane;
  }
  if (changes.t !== undefined) {
    const length=n.type==='hold'?n.end-n.t:0;
    n.t=Math.max(0,Math.min(duration-Math.max(.001,length),magneticTime(changes.t,{...magnet,duration})));
    if(n.type==='hold')n.end=n.t+length;
  }
  if(changes.end!==undefined && n.type==='hold'){
    n.end=Math.max(n.t+.025,Math.min(duration,magneticTime(changes.end,{...magnet,duration})));
    if(n.end>duration)throw new Error('Hold extends past song');
  }
  return n;
}

// Palette objects use the same timing and bounds as captured notes.
export function createObject(type, t, lane, options) {
  const { duration, lanes=4, magnet={}, length=.5, other=lane+1 }=options;
  if(!Number.isFinite(duration)||duration<=0||!Number.isInteger(lanes)||lanes<2||lanes>4||!Number.isFinite(lane))throw new Error('Invalid timeline bounds');
  if(!['tap','hold','chord'].includes(type))throw new Error('Unknown object');
  const primary=Math.max(0,Math.min(lanes-1,Math.round(lane)));
  const note={type,lane:primary,t:0};
  if(type==='hold'){
    if(!Number.isFinite(length)||length<=0)throw new Error('Invalid hold length');
    note.end=Math.min(duration,length);
  }
  if(type==='chord'){
    if(!Number.isFinite(other))throw new Error('Invalid chord lane');
    note.other=Math.max(0,Math.min(lanes-1,Math.round(other)));
    if(note.other===primary)note.other=primary===0?1:primary-1;
  }
  return adjustObject(note,{t},{duration,lanes,magnet});
}
