// The look of the Hollow Timberlands maps (maps.js, theme 'timber'): a wood that has been logged out and
// left to rot. Painted once into an offscreen canvas (the wooden sign is shared with the grove: grove.js).
// If assets/backgrounds/timberlands.png exists it is used behind the ground and the logs, like the others.

import { backdrop, drawCover } from './backdrops.js';

const rng = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

function lineAt(line, x) {
  for (let i = 1; i < line.length; i++) {
    const [x0, y0] = line[i - 1];
    const [x1, y1] = line[i];
    if (x >= x0 && x <= x1) return y0 + ((y1 - y0) * (x - x0)) / Math.max(1, x1 - x0);
  }
  return line[line.length - 1][1];
}

/** A tree stump: a trunk with its cut top (an ellipse with rings), roots flaring at the foot. */
function stump(g, x, y, w, h, col) {
  g.fillStyle = col;
  g.beginPath();
  g.moveTo(x - w * 0.8, y);
  g.quadraticCurveTo(x - w * 0.5, y - h * 0.3, x - w * 0.5, y - h);
  g.lineTo(x + w * 0.5, y - h);
  g.quadraticCurveTo(x + w * 0.5, y - h * 0.3, x + w * 0.8, y);
  g.closePath();
  g.fill();
  g.fillStyle = '#c9a36a';
  g.beginPath();
  g.ellipse(x, y - h, w * 0.5, w * 0.16, 0, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = 'rgba(90,60,30,0.7)';
  g.lineWidth = 1;
  for (const r of [0.65, 0.35]) {
    g.beginPath();
    g.ellipse(x, y - h, w * 0.5 * r, w * 0.16 * r, 0, 0, Math.PI * 2);
    g.stroke();
  }
}

export function paintTimber(map, scale = 2) {
  const W = map.width;
  const H = map.height;
  const c = document.createElement('canvas');
  c.width = W * scale;
  c.height = H * scale;
  const g = c.getContext('2d');
  g.scale(scale, scale);
  const rand = rng(W + map.id.length * 131);
  const boss = map.id === 'timber_boss';
  const burnt = map.id === 'timber_3';

  const bg = backdrop('timberlands');
  if (bg) {
    drawCover(g, bg, W, H);
  } else {
    // dusk sky through a thin canopy
    const sky = g.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, boss ? '#2a1a2e' : burnt ? '#3a2326' : '#5a4a58');
    sky.addColorStop(0.55, boss ? '#6a3a3a' : burnt ? '#8a4a30' : '#c48a5a');
    sky.addColorStop(1, '#e0b070');
    g.fillStyle = sky;
    g.fillRect(0, 0, W, H);
    // far trunks, cut off high up, in two hazy layers
    for (const [n, col, top, w] of [[Math.round(W / 140), 'rgba(70,52,58,0.55)', 80, 36], [Math.round(W / 210), 'rgba(42,30,34,0.75)', 20, 56]]) {
      for (let i = 0; i < n; i++) {
        const x = (i + rand() * 0.8) * (W / n);
        g.fillStyle = col;
        g.fillRect(x, top + rand() * 140, w * (0.7 + rand() * 0.6), H);
      }
    }
    // mist along the ground
    const mist = g.createLinearGradient(0, 470, 0, 690);
    mist.addColorStop(0, 'rgba(255,225,190,0)');
    mist.addColorStop(1, 'rgba(255,225,190,0.35)');
    g.fillStyle = mist;
    g.fillRect(0, 470, W, 220);
    // stumps and a lone sawmill roof far behind the action
    if (map.id === 'timber_2') {
      g.fillStyle = 'rgba(40,28,26,0.85)';
      g.beginPath();
      g.moveTo(980, 640); g.lineTo(980, 470); g.lineTo(1100, 410); g.lineTo(1220, 470); g.lineTo(1220, 640);
      g.closePath(); g.fill();
      g.fillRect(1240, 360, 18, 280); // chimney
      g.strokeStyle = 'rgba(40,28,26,0.9)'; g.lineWidth = 6;
      g.beginPath(); g.arc(1060, 560, 52, 0, Math.PI * 2); g.stroke(); // the saw blade
    }
    for (let i = 0; i < Math.round(W / 160); i++) stump(g, rand() * W, 668, 40 + rand() * 40, 30 + rand() * 40, burnt ? '#2e211c' : '#4a3626');
    if (boss) { // the hollow: a huge split stump behind the fight
      g.fillStyle = '#2a1c18';
      g.beginPath();
      g.moveTo(380, 690); g.quadraticCurveTo(420, 300, 470, 120); g.lineTo(520, 160); g.lineTo(560, 100); g.lineTo(640, 180); g.lineTo(720, 110); g.lineTo(780, 170); g.lineTo(830, 130);
      g.quadraticCurveTo(870, 340, 900, 690); g.closePath(); g.fill();
      const glow = g.createRadialGradient(640, 430, 20, 640, 430, 190);
      glow.addColorStop(0, 'rgba(255,170,70,0.55)');
      glow.addColorStop(1, 'rgba(255,170,70,0)');
      g.fillStyle = glow;
      g.fillRect(440, 250, 400, 360);
    }
  }
  g.fillStyle = boss ? 'rgba(20,6,10,0.3)' : 'rgba(0,0,0,0.1)';
  g.fillRect(0, 0, W, H);

  // ground: packed earth with sawdust on top and bark chips
  for (const line of map.ground) {
    g.beginPath();
    g.moveTo(line[0][0], H);
    for (const [x, y] of line) g.lineTo(x, y);
    g.lineTo(line[line.length - 1][0], H);
    g.closePath();
    const earth = g.createLinearGradient(0, 560, 0, H);
    earth.addColorStop(0, burnt ? '#3a2a24' : '#6a4a2e');
    earth.addColorStop(1, '#241810');
    g.fillStyle = earth;
    g.fill();
    g.beginPath();
    g.moveTo(line[0][0], line[0][1]);
    for (const [x, y] of line) g.lineTo(x, y);
    g.lineJoin = 'round';
    g.lineWidth = 9;
    g.strokeStyle = burnt ? '#5a4a40' : '#c7a46a'; // sawdust (ash in the clearing)
    g.stroke();
    g.lineWidth = 3;
    g.strokeStyle = burnt ? '#8a7466' : '#e6c98e';
    g.stroke();
    for (let x = line[0][0]; x < line[line.length - 1][0]; x += 12 + rand() * 22) {
      const y = lineAt(line, x);
      g.fillStyle = rand() < 0.2 ? '#7a4a2a' : burnt ? '#2a201c' : '#8c6a40'; // bark chips
      g.fillRect(x, y - 3 - rand() * 3, 4 + rand() * 4, 3);
    }
  }

  // platforms: felled trunks (flat or leaning), with rings on the cut ends and a ragged bark edge
  for (const line of map.platforms) {
    const [x0, y0] = line[0];
    const [x1, y1] = line[line.length - 1];
    const slope = Math.abs(y1 - y0) > 4;
    g.lineCap = 'round';
    for (const [w, dy, col] of [[28, 13, burnt ? '#1c1411' : '#3a2616'], [22, 11, burnt ? '#3a2a22' : '#7a5530'], [8, 4, burnt ? '#5a4638' : '#a07a48']]) {
      g.strokeStyle = col;
      g.lineWidth = w;
      g.beginPath();
      g.moveTo(x0, y0 + dy);
      g.lineTo(x1, y1 + dy);
      g.stroke();
    }
    // bark ridges along the trunk
    g.strokeStyle = 'rgba(30,18,10,0.45)';
    g.lineWidth = 1.5;
    const len = Math.hypot(x1 - x0, y1 - y0);
    const nx = -(y1 - y0) / len;
    const ny = (x1 - x0) / len;
    for (let t = 8; t < len - 8; t += 16 + rand() * 14) {
      const px = x0 + ((x1 - x0) * t) / len;
      const py = y0 + ((y1 - y0) * t) / len + 11;
      g.beginPath();
      g.moveTo(px - nx * 6, py - ny * 6);
      g.lineTo(px + nx * 6, py + ny * 6);
      g.stroke();
    }
    g.fillStyle = '#c9a36a'; // the cut end, with rings
    g.beginPath();
    g.ellipse(x0, y0 + 11, 7, 12, Math.atan2(y1 - y0, x1 - x0) * 0.4, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(90,60,30,0.7)';
    g.lineWidth = 1;
    g.beginPath();
    g.ellipse(x0, y0 + 11, 3.5, 6.5, 0, 0, Math.PI * 2);
    g.stroke();
    if (slope) { // a leaning trunk is propped on a stump at its low end
      const lowX = y1 > y0 ? x1 : x0;
      const lowY = Math.max(y0, y1);
      stump(g, lowX, Math.min(H - 10, lowY + 120), 40, 100, '#4a3626');
    }
  }
  return c;
}
