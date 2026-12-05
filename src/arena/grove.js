// The look of the Whispering Grove maps (maps.js, theme 'grove'): painted once into an offscreen
// canvas, plus the wooden arrow sign that shows where the party gathers. Drawing only.

import { VERSION } from '../version.js';

// The painted background (assets/backgrounds/grove.png). Until it has loaded (or if it is missing) the
// map is painted in code; `onBackground(fn)` tells the renderer to repaint once it is there.
export const groveBg = { img: null, settled: false, listeners: [] };
export function onBackground(fn) { groveBg.listeners.push(fn); }
if (typeof Image !== 'undefined') {
  const img = new Image();
  const done = (ok) => { groveBg.img = ok ? img : null; groveBg.settled = true; if (ok) for (const fn of groveBg.listeners) fn(); };
  img.onload = () => done(true);
  img.onerror = () => done(false);
  img.src = `./assets/backgrounds/grove.png?v=${VERSION}`;
}

const rng = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

/** y of a polyline at x (nearest segment), for planting things on the ground. */
function lineAt(line, x) {
  for (let i = 1; i < line.length; i++) {
    const [x0, y0] = line[i - 1];
    const [x1, y1] = line[i];
    if (x >= x0 && x <= x1) return y0 + ((y1 - y0) * (x - x0)) / Math.max(1, x1 - x0);
  }
  return line[line.length - 1][1];
}

export function paintGrove(map, scale = 2) {
  const W = map.width;
  const H = map.height;
  const c = document.createElement('canvas');
  c.width = W * scale;
  c.height = H * scale;
  const g = c.getContext('2d');
  g.scale(scale, scale);
  const rand = rng(W + map.id.length * 77);
  const boss = map.id === 'grove_boss';

  const bg = groveBg.img;
  if (bg) { // the painted forest, scaled to cover the map; the ground and the logs go on top
    const k = Math.max(W / bg.width, H / bg.height);
    g.imageSmoothingEnabled = false; // keep the pixels crisp
    g.drawImage(bg, (W - bg.width * k) / 2, H - bg.height * k, bg.width * k, bg.height * k);
    g.fillStyle = boss ? 'rgba(8,30,16,0.45)' : 'rgba(0,0,0,0.12)'; // a little darker, so the fighters stand out; the boss's glade more so
    g.fillRect(0, 0, W, H);
  }
  // sky through the leaves
  if (!bg) {
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, boss ? '#16301f' : '#2b5a3a');
  sky.addColorStop(0.6, boss ? '#2a5a35' : '#5c9a52');
  sky.addColorStop(1, '#a8c47a');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);

  // light shafts
  for (let i = 0; i < Math.round(W / 220); i++) {
    const x = rand() * W;
    const sh = g.createLinearGradient(x, 0, x + 120, H);
    sh.addColorStop(0, 'rgba(255,248,190,0.18)');
    sh.addColorStop(1, 'rgba(255,248,190,0)');
    g.fillStyle = sh;
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x + 50, 0);
    g.lineTo(x + 190, H);
    g.lineTo(x + 70, H);
    g.fill();
  }

  // far and near trunks
  for (const [n, shade, wMin, wMax] of [[Math.round(W / 160), '#1f3d2a', 28, 50], [Math.round(W / 260), '#2c4f33', 46, 90]]) {
    for (let i = 0; i < n; i++) {
      const x = rand() * W;
      const w = wMin + rand() * (wMax - wMin);
      g.fillStyle = shade;
      g.fillRect(x, 0, w, H);
      g.fillStyle = 'rgba(0,0,0,0.18)';
      g.fillRect(x + w * 0.7, 0, w * 0.3, H);
    }
  }
  // canopy at the top
  g.fillStyle = boss ? '#0f2417' : '#1d4a2a';
  for (let x = -20; x < W + 40; x += 46) {
    g.beginPath();
    g.arc(x, 18 + Math.sin(x * 0.05) * 14, 52 + rand() * 26, 0, Math.PI * 2);
    g.fill();
  }
  // hanging moss
  g.strokeStyle = 'rgba(140,190,90,0.55)';
  g.lineWidth = 3;
  for (let i = 0; i < Math.round(W / 70); i++) {
    const x = rand() * W;
    g.beginPath();
    g.moveTo(x, 40);
    g.quadraticCurveTo(x + 8, 90 + rand() * 60, x - 4, 130 + rand() * 90);
    g.stroke();
  }

  } // (no painted background: the code-drawn forest above)

  // ground: earth with a grassy edge
  for (const line of map.ground) {
    g.beginPath();
    g.moveTo(line[0][0], H);
    for (const [x, y] of line) g.lineTo(x, y);
    g.lineTo(line[line.length - 1][0], H);
    g.closePath();
    const earth = g.createLinearGradient(0, 560, 0, H);
    // over the painted forest the earth is a translucent veil, so the painted roots show through
    earth.addColorStop(0, bg ? 'rgba(52,36,20,0.78)' : '#5a4128');
    earth.addColorStop(1, bg ? 'rgba(20,28,16,0.25)' : '#2e2114');
    g.fillStyle = earth;
    g.fill();
    g.beginPath();
    g.moveTo(line[0][0], line[0][1]);
    for (const [x, y] of line) g.lineTo(x, y);
    g.lineWidth = bg ? 7 : 10;
    g.strokeStyle = bg ? '#4a8a3c' : '#6fae47';
    g.lineJoin = 'round';
    g.stroke();
    g.lineWidth = bg ? 2 : 3;
    g.strokeStyle = bg ? '#8fc45a' : '#a6d86a';
    g.stroke();
    // tufts and flowers
    for (let x = line[0][0]; x < line[line.length - 1][0]; x += 14 + rand() * 20) {
      const y = lineAt(line, x);
      g.fillStyle = rand() < 0.15 ? ['#f2d45c', '#f28cb8', '#ffffff'][Math.floor(rand() * 3)] : '#79b84e';
      g.fillRect(x, y - 6 - rand() * 6, 2, 8);
    }
  }

  // platforms: mossy logs
  for (const line of map.platforms) {
    const [x0, y0] = line[0];
    const [x1, y1] = line[line.length - 1];
    g.lineCap = 'round';
    g.strokeStyle = '#3d2b18';
    g.lineWidth = 26;
    g.beginPath();
    g.moveTo(x0, y0 + 12);
    g.lineTo(x1, y1 + 12);
    g.stroke();
    g.strokeStyle = '#7a5530';
    g.lineWidth = 20;
    g.beginPath();
    g.moveTo(x0, y0 + 10);
    g.lineTo(x1, y1 + 10);
    g.stroke();
    g.strokeStyle = '#6fae47';
    g.lineWidth = 7;
    g.beginPath();
    g.moveTo(x0 + 4, y0 + 1);
    g.lineTo(x1 - 4, y1 + 1);
    g.stroke();
    g.fillStyle = '#c9a36a'; // the cut end
    g.beginPath();
    g.ellipse(x0, y0 + 10, 7, 10, 0, 0, Math.PI * 2);
    g.fill();
  }
  return c;
}

/**
 * The arrow sign at the waypoint: a post with a wooden arrow pointing right (the way on).
 * `lit`: the stage is clear, so it glows; `gather`: 0..1 fills a ring while the party is gathered; `n`/`total`: who is there.
 */
export function drawSign(g, wp, groundY, { lit, gather = 0, here = 0, total = 1 }, time) {
  const t = time / 1000;
  g.save();
  g.translate(wp.x, groundY);
  if (lit) { // the zone where everybody has to stand
    const pulse = 0.5 + 0.5 * Math.sin(t * 3);
    g.fillStyle = `rgba(255,224,120,${0.1 + 0.08 * pulse})`;
    g.fillRect(-wp.w / 2, -170, wp.w, 170);
    g.strokeStyle = `rgba(255,224,120,${0.45 + 0.3 * pulse})`;
    g.lineWidth = 2;
    g.setLineDash([8, 8]);
    g.strokeRect(-wp.w / 2, -170, wp.w, 170);
    g.setLineDash([]);
  }
  g.fillStyle = '#4a3320';
  g.fillRect(-5, -118, 10, 118); // post
  g.fillStyle = '#6b4a2b';
  g.fillRect(-3, -118, 4, 118);
  const sway = lit ? Math.sin(t * 4) * 3 : 0;
  g.translate(sway, 0);
  g.beginPath(); // the arrow
  g.moveTo(-46, -138);
  g.lineTo(26, -138);
  g.lineTo(26, -152);
  g.lineTo(58, -124);
  g.lineTo(26, -96);
  g.lineTo(26, -110);
  g.lineTo(-46, -110);
  g.closePath();
  g.fillStyle = lit ? '#d9a755' : '#8a6a44';
  g.fill();
  g.lineWidth = 3;
  g.strokeStyle = '#3a2814';
  g.stroke();
  g.strokeStyle = 'rgba(58,40,20,0.5)'; // wood grain
  g.lineWidth = 1.5;
  for (const y of [-130, -124, -118]) {
    g.beginPath();
    g.moveTo(-38, y);
    g.lineTo(20, y);
    g.stroke();
  }
  if (lit) {
    g.shadowColor = 'rgba(255,220,110,0.9)';
    g.shadowBlur = 18;
    g.strokeStyle = 'rgba(255,240,170,0.9)';
    g.lineWidth = 2;
    g.stroke();
  }
  g.restore();
  if (lit && gather > 0) { // the 3 second countdown
    g.save();
    g.translate(wp.x, groundY - 190);
    g.lineWidth = 7;
    g.strokeStyle = 'rgba(0,0,0,0.45)';
    g.beginPath();
    g.arc(0, 0, 20, 0, Math.PI * 2);
    g.stroke();
    g.strokeStyle = '#ffe07a';
    g.beginPath();
    g.arc(0, 0, 20, -Math.PI / 2, -Math.PI / 2 + gather * Math.PI * 2);
    g.stroke();
    g.restore();
  }
  if (lit) {
    g.save();
    g.font = '700 15px system-ui, sans-serif';
    g.textAlign = 'center';
    g.lineWidth = 4;
    g.strokeStyle = 'rgba(0,0,0,0.7)';
    g.fillStyle = '#ffe07a';
    const label = here >= total ? 'Hold on…' : `Gather here ${here}/${total}`;
    g.strokeText(label, wp.x, groundY - 214);
    g.fillText(label, wp.x, groundY - 214);
    g.restore();
  }
}
