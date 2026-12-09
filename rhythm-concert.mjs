// Sample the most recent onset on the audible song timeline, including after a seek.
export function latestCueIndex(cues, time) {
  let lo = 0, hi = cues.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cues[mid].t <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

export function lightEnvelope(cues, time, reduced) {
  const cue = !reduced && cues[latestCueIndex(cues, time)];
  if (!cue) return { attack: 0, bass: 0 };
  const age = time - cue.t;
  return { attack: cue.attack * Math.exp(-age / 0.16), bass: cue.bass * Math.exp(-age / 0.38) };
}

export function hapticCue(points, power, elapsed, enabled) {
  if (!enabled || elapsed < 110 || !points) return null;
  if (power) return [10, 18, 9];
  return points === 100 ? 12 : points === 75 ? 8 : 5;
}

export function concertLayer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const base = document.createElement('canvas');
  let last = -Infinity, wasReduced = false;
  function resize(width, height) {
    if (!width || !height) return;
    const scale = Math.min(0.5, 480 / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
    if (base.width === w && base.height === h && last !== -Infinity) return;
    base.width = canvas.width = w;
    base.height = canvas.height = h;
    const g = base.getContext('2d');
    const sky = g.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#201037');
    sky.addColorStop(0.46, '#322047');
    sky.addColorStop(1, '#0c1022');
    g.fillStyle = sky;
    g.fillRect(0, 0, w, h);
    // A curved wall of discrete emitters runs behind the toolbar and the highway.
    for (let x = 0; x < w; x += 4) {
      const curve = Math.cos(x / w * Math.PI * 2) * h * 0.065;
      for (let y = -4; y < h * 0.72; y += 5) {
        const band = Math.sin(y / h * 19 + curve / h * 22);
        g.fillStyle = band > 0.65 ? '#654574' : band < -0.6 ? '#235062' : '#392949';
        g.fillRect(x, y + Math.round(curve) % 5, 2, 2);
      }
    }
    for (const side of [0.06, 0.94]) {
      const x = Math.floor(w * side);
      g.fillStyle = '#161023';
      g.fillRect(x - 4, 0, 8, h * 0.74);
      g.strokeStyle = '#604565';
      g.beginPath();
      for (let y = 0; y < h * 0.74; y += 10) {
        g.moveTo(x - 3, y); g.lineTo(x + 3, y + 5); g.lineTo(x - 3, y + 10);
      }
      g.stroke();
    }
    // Headphones, head and shoulders behind the illuminated mixer.
    const cx = Math.floor(w / 2), deck = Math.floor(h * 0.72);
    g.fillStyle = '#bc7ca9'; g.fillRect(cx - 4, deck - 15, 8, 7);
    g.fillStyle = '#52a8ba'; g.fillRect(cx - 6, deck - 16, 12, 2);
    g.fillRect(cx - 6, deck - 15, 2, 5); g.fillRect(cx + 4, deck - 15, 2, 5);
    g.fillStyle = '#221730'; g.fillRect(cx - 9, deck - 8, 18, 10);
    g.fillStyle = '#1c162f'; g.fillRect(w * 0.29, deck, w * 0.42, 12);
    g.fillStyle = '#9164a3'; g.fillRect(w * 0.29, deck, w * 0.42, 1);
    for (let i = 0; i < w; i += 5) {
      const y = h * 0.79 + 6 * Math.sin(i * 13);
      g.fillStyle = '#40314e'; g.fillRect(i, y, 4, 4);
      g.fillStyle = '#1b172b'; g.fillRect(i - 1, y + 4, 6, h - y);
    }
    last = -Infinity;
  }
  function draw(now, time, cues, reduced, section='Groove', combo=0) {
    if (last !== -Infinity && reduced === wasReduced && (reduced || now - last < 32)) return;
    last = now;
    wasReduced = reduced;
    const { width: w, height: h } = canvas;
    ctx.drawImage(base, 0, 0);
    const { attack, bass } = lightEnvelope(cues, time, reduced);
    // Light individual LED columns most strongly at the bass-heavy center of the wall.
    const center = w * (0.5 + (reduced ? 0 : 0.16 * Math.sin(time * 0.42)));
    ctx.fillStyle = '#83c4ce';
    for (let x = 2; x < w; x += 6) {
      const distance = (x - center) / (w * 0.28);
      const focus = Math.exp(-distance * distance);
      const rows = Math.round(2 + focus * (3 + bass * 6));
      ctx.globalAlpha = 0.20 + attack * focus * 0.26;
      for (let row = 0; row < rows; row++) {
        ctx.fillRect(x, Math.floor(h * 0.57) - row * 4, 3, 2);
      }
    }
    ctx.globalAlpha = 1;
    if(!reduced){
      const hue=section==='Peak'?'#e8a068':section==='Break'?'#6b85ee':'#b481de';
      ctx.strokeStyle=hue;ctx.lineWidth=1;ctx.globalAlpha=.15+attack*.25;
      // Perspective diamond visuals on the LED wall, driven by song position.
      for(let i=0;i<5;i++){
        const z=((time*.6+i/5)%1),r=w*(.04+.43*z),cy=h*.27;
        ctx.beginPath();ctx.moveTo(w/2,cy-r*.5);ctx.lineTo(w/2+r,cy);ctx.lineTo(w/2,cy+r*.5);ctx.lineTo(w/2-r,cy);ctx.closePath();ctx.stroke();
      }
      // Sustained player combos energize local spark fountains, not a full-screen flash.
      ctx.globalAlpha=Math.min(.55,combo/80)*attack;ctx.fillStyle=hue;
      for(const side of [.19,.81])for(let i=0;i<12;i++){
        const f=(time*1.7+i*.083)%1;ctx.fillRect(w*side+Math.sin(i*3)*f*w*.06,h*.73-f*h*.22,2,2);
      }
      ctx.globalAlpha=1;
    }
    for (const side of [0.12, 0.88]) {
      const x = w * side, y = h * 0.08;
      const target = w * (1 - side + (reduced ? 0 : 0.06 * Math.sin(time * 0.65)));
      const tint = side < 0.5 ? '177,99,219' : '56,193,211';
      const wash = ctx.createRadialGradient(x, y, 0, x, y, w * 0.5);
      wash.addColorStop(0, 'rgba(' + tint + ',' + (0.26 + bass * 0.22) + ')');
      wash.addColorStop(1, 'rgba(' + tint + ',0)');
      ctx.fillStyle = wash; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = 'rgba(' + tint + ',' + (0.10 + attack * 0.12) + ')';
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(target - w * 0.11, h * 0.77);
      ctx.lineTo(target + w * 0.11, h * 0.77); ctx.fill();
      ctx.fillStyle = '#c3afce'; ctx.fillRect(x - 2, y, 5, 2);
    }
  }
  return { resize, draw };
}
