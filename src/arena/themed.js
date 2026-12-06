// One painter for the seven themed campaign missions (themes.js): quarry, caves, mines, forge, peaks, catacombs, hoard.
// Palette, far layer and props come from THEMES[map.theme].look. If assets/backgrounds/<theme>.png exists
// (e.g. quarry.png) it replaces the sky and far layer, like the other maps.

import { THEMES } from './themes.js';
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

function farLayer(g, L, W, H, rand, boss) {
  const rows = [[L.far, 0], ['rgba(0,0,0,0.25)', 1]];
  for (const [col, row] of rows) {
    g.fillStyle = col;
    const n = Math.round(W / (row ? 190 : 130));
    for (let i = 0; i < n; i++) {
      const x = (i + rand() * 0.7) * (W / n);
      const w = (row ? 90 : 60) + rand() * 90;
      const h = (row ? 150 : 230) + rand() * 200 * (boss ? 1.3 : 1);
      g.beginPath();
      switch (L.farKind) {
        case 'mesas': g.rect(x, H - h * 0.9, w * 1.6, h * 0.9 + 10); break;
        case 'stalactites': g.moveTo(x, 0); g.lineTo(x + w, 0); g.lineTo(x + w / 2, h * 0.9); break;
        case 'columns': g.rect(x, 0, w * 0.5, H); break;
        case 'spires': g.moveTo(x, H); g.lineTo(x + w * 0.3, H - h * 1.1); g.lineTo(x + w * 0.6, H); break;
        case 'peaks': g.moveTo(x - w, H); g.lineTo(x + w * 0.5, H - h * 1.3); g.lineTo(x + w * 2, H); break;
        case 'arches': g.rect(x, H - h, w * 0.4, h + 5); g.rect(x + w * 1.1, H - h, w * 0.4, h + 5); g.arc(x + w * 0.75, H - h, w * 0.55, Math.PI, 0); break;
        default: g.rect(x, H - h, w, h);
      }
      g.fill();
    }
  }
}

function prop(g, L, x, y, rand, burnt) {
  g.fillStyle = L.prop;
  switch (L.props) {
    case 'crates': {
      const s = 26 + rand() * 18;
      g.fillRect(x, y - s, s, s);
      g.strokeStyle = 'rgba(0,0,0,0.45)'; g.lineWidth = 2;
      g.strokeRect(x + 1, y - s + 1, s - 2, s - 2);
      g.beginPath(); g.moveTo(x, y - s); g.lineTo(x + s, y); g.stroke();
      break;
    }
    case 'pillars': {
      const h = 50 + rand() * 80;
      g.fillRect(x, y - h, 26, h);
      g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(x + 2, y - h, 6, h);
      g.fillStyle = L.prop; g.fillRect(x - 5, y - h - 8, 36, 10);
      break;
    }
    case 'gold': {
      g.beginPath(); g.ellipse(x, y, 40 + rand() * 30, 18 + rand() * 18, 0, Math.PI, 0); g.fill();
      g.fillStyle = '#fff0a0';
      for (let i = 0; i < 6; i++) g.fillRect(x - 30 + rand() * 60, y - 4 - rand() * 22, 3, 3);
      break;
    }
    default: { // rocks
      const w = 30 + rand() * 40;
      const h = 20 + rand() * 40;
      g.beginPath(); g.moveTo(x - w, y); g.lineTo(x - w * 0.5, y - h); g.lineTo(x + w * 0.2, y - h * 1.2); g.lineTo(x + w, y); g.closePath(); g.fill();
      g.fillStyle = 'rgba(255,255,255,0.1)';
      g.beginPath(); g.moveTo(x - w * 0.5, y - h); g.lineTo(x + w * 0.2, y - h * 1.2); g.lineTo(x, y - h * 0.5); g.closePath(); g.fill();
    }
  }
}

export function paintThemed(map, scale = 2) {
  const W = map.width;
  const H = map.height;
  const L = THEMES[map.theme].look;
  const boss = map.id.endsWith('_boss');
  const c = document.createElement('canvas');
  c.width = W * scale;
  c.height = H * scale;
  const g = c.getContext('2d');
  g.scale(scale, scale);
  const rand = rng(W + map.id.length * 211 + map.id.charCodeAt(0));

  const bg = backdrop(map.theme);
  if (bg) drawCover(g, bg, W, H);
  else {
    const sky = g.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, L.sky[0]); sky.addColorStop(0.55, L.sky[1]); sky.addColorStop(1, L.sky[2]);
    g.fillStyle = sky; g.fillRect(0, 0, W, H);
    if (L.glow) {
      const gx = boss ? W / 2 : W * (0.25 + rand() * 0.5);
      const glow = g.createRadialGradient(gx, 430, 20, gx, 430, boss ? 330 : 240);
      glow.addColorStop(0, L.glow); glow.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = glow; g.fillRect(0, 0, W, H);
    }
    farLayer(g, L, W, H, rand, boss);
    const mist = g.createLinearGradient(0, 450, 0, 700);
    mist.addColorStop(0, 'rgba(255,255,255,0)'); mist.addColorStop(1, L.mist);
    g.fillStyle = mist; g.fillRect(0, 450, W, 260);
    for (let i = 0; i < Math.round(W / 170); i++) prop(g, L, rand() * W, 672, rand);
  }
  if (boss) { g.fillStyle = 'rgba(10,0,10,0.25)'; g.fillRect(0, 0, W, H); }

  for (const line of map.ground) {
    g.beginPath();
    g.moveTo(line[0][0], H);
    for (const [x, y] of line) g.lineTo(x, y);
    g.lineTo(line[line.length - 1][0], H);
    g.closePath();
    const earth = g.createLinearGradient(0, 560, 0, H);
    earth.addColorStop(0, L.ground[0]); earth.addColorStop(1, L.ground[1]);
    g.fillStyle = earth; g.fill();
    g.beginPath();
    g.moveTo(line[0][0], line[0][1]);
    for (const [x, y] of line) g.lineTo(x, y);
    g.lineJoin = 'round';
    g.lineWidth = 9; g.strokeStyle = L.edge[0]; g.stroke();
    g.lineWidth = 3; g.strokeStyle = L.edge[1]; g.stroke();
    for (let x = line[0][0]; x < line[line.length - 1][0]; x += 14 + rand() * 24) {
      g.fillStyle = rand() < 0.25 ? L.edge[0] : 'rgba(0,0,0,0.25)';
      g.fillRect(x, lineAt(line, x) + 6 + rand() * 30, 3 + rand() * 6, 2);
    }
  }

  // platforms: slabs (flat or sloped) with a lit top edge, and a support under the low end of a slope
  for (const line of map.platforms) {
    const [x0, y0] = line[0];
    const [x1, y1] = line[line.length - 1];
    if (Math.abs(y1 - y0) > 4) {
      const lowX = y1 > y0 ? x1 : x0;
      const lowY = Math.max(y0, y1);
      g.fillStyle = L.plat[0];
      g.fillRect(lowX - 9, lowY + 12, 18, H - lowY);
      g.fillStyle = 'rgba(255,255,255,0.08)';
      g.fillRect(lowX - 9, lowY + 12, 5, H - lowY);
    }
    g.lineCap = 'round';
    for (const [w, dy, col] of [[26, 12, L.plat[0]], [20, 10, L.plat[1]], [6, 3, L.plat[2]]]) {
      g.strokeStyle = col; g.lineWidth = w;
      g.beginPath(); g.moveTo(x0, y0 + dy); g.lineTo(x1, y1 + dy); g.stroke();
    }
    g.strokeStyle = 'rgba(0,0,0,0.3)'; g.lineWidth = 1.5;
    const len = Math.hypot(x1 - x0, y1 - y0);
    for (let t = 14; t < len - 8; t += 26 + rand() * 20) {
      const px = x0 + ((x1 - x0) * t) / len;
      const py = y0 + ((y1 - y0) * t) / len + 12;
      g.beginPath(); g.moveTo(px - 3, py - 6); g.lineTo(px + 3, py + 6); g.stroke();
    }
  }
  return c;
}
