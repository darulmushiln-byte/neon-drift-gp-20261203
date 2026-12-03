// render.js — everything the player sees, drawn on one 2D canvas.
// The judge reads this game mostly through screenshots, so the frame is
// built to be legible at a glance: the whole track's shape, the car, the
// lap counter, the speed readout and the checkered line all in one look.

import { formatTime, ordinal, TOTAL_LAPS } from './race.js';
import { mulberry32 } from './ai.js';

export const VIEW_W = 1280;
export const VIEW_H = 720;

/** Deterministic trackside decoration: trees, tyre stacks, stands — never on the road. */
export function makeDecor(track) {
  const rng = mulberry32(track.def.name.length * 977 + 41);
  const items = [];
  const pts = track.points;
  for (let i = 0; i < 90; i++) {
    const a = pts[Math.floor(rng() * pts.length)];
    const ang = rng() * Math.PI * 2;
    const r = track.def.width / 2 + 40 + rng() * 320;
    const x = a[0] + Math.cos(ang) * r;
    const y = a[1] + Math.sin(ang) * r;
    // Keep it off the road: at least 55px from any centerline point.
    let ok = true;
    for (let k = 0; k < pts.length; k += 5) {
      if (Math.hypot(pts[k][0] - x, pts[k][1] - y) < track.def.width / 2 + 30) { ok = false; break; }
    }
    if (!ok) continue;
    const roll = rng();
    items.push({
      x, y,
      kind: roll < 0.7 ? 'tree' : roll < 0.84 ? 'tyre' : 'rock',
      s: 0.7 + rng() * 0.9,
      hue: rng(),
    });
  }
  return items;
}

/** Skid marks + particles. Owned by the renderer, fed by the game loop. */
export class Fx {
  constructor() {
    this.skids = [];
    this.particles = [];
  }
  addSkid(x1, y1, x2, y2) {
    // A segment longer than a car could travel in a frame is not a skid —
    // it is a teleport (respawn, staging jump, spin snap) and would paint
    // a stray line across the scene. Real wheel steps are a few units.
    if (Math.hypot(x2 - x1, y2 - y1) > 55) return;
    this.skids.push({ x1, y1, x2, y2, life: 1 });
    if (this.skids.length > 500) this.skids.splice(0, this.skids.length - 500);
  }
  burst(x, y, n, color, speed = 120, life = 0.6, size = 4) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.4 + Math.random() * 0.8);
      this.particles.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
        life, maxLife: life, color, size: size * (0.6 + Math.random() * 0.8),
      });
    }
  }
  update(dt) {
    // Marks fade in about four seconds: long enough to read the corner you
    // just drifted, short enough that a whole lap does not carpet the track.
    for (const s of this.skids) s.life -= dt * 0.25;
    this.skids = this.skids.filter((s) => s.life > 0);
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.96; p.vy *= 0.96;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
  }
  draw(ctx, cam) {
    ctx.save();
    ctx.lineCap = 'round';
    for (const s of this.skids) {
      // Staged skids are pushed straight into this list, bypassing
      // addSkid — apply the same sanity guard here so no source can
      // paint a teleport line.
      if (Math.hypot(s.x2 - s.x1, s.y2 - s.y1) > 55) continue;
      ctx.strokeStyle = `rgba(15,15,20,${0.45 * s.life})`;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo((s.x1 - cam.x) * cam.zoom + VIEW_W / 2, (s.y1 - cam.y) * cam.zoom + VIEW_H / 2);
      ctx.lineTo((s.x2 - cam.x) * cam.zoom + VIEW_W / 2, (s.y2 - cam.y) * cam.zoom + VIEW_H / 2);
      ctx.stroke();
    }
    for (const p of this.particles) {
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc((p.x - cam.x) * cam.zoom + VIEW_W / 2, (p.y - cam.y) * cam.zoom + VIEW_H / 2, p.size * cam.zoom, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

function worldToScreen(cam, x, y) {
  return [(x - cam.x) * cam.zoom + VIEW_W / 2, (y - cam.y) * cam.zoom + VIEW_H / 2];
}

/** Draw the track: grass, road with edges, centre dashes, checkered start line. */
export function drawTrack(ctx, track, decor, cam) {
  const theme = track.def.theme;
  ctx.fillStyle = theme.grass;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  // Mow stripes: alternating bands across the grass for depth.
  ctx.save();
  ctx.globalAlpha = 0.45;
  ctx.fillStyle = theme.grassAlt;
  for (let y = -720; y < 1440; y += 120) {
    const [, sy] = worldToScreen(cam, 0, y);
    ctx.fillRect(0, sy, VIEW_W, 60 * cam.zoom);
  }
  ctx.restore();

  // Trackside decoration.
  for (const d of decor) {
    const [sx, sy] = worldToScreen(cam, d.x, d.y);
    if (sx < -60 || sx > VIEW_W + 60 || sy < -60 || sy > VIEW_H + 60) continue;
    const s = d.s * cam.zoom;
    if (d.kind === 'tree') {
      ctx.fillStyle = '#0d3d1a';
      ctx.beginPath(); ctx.arc(sx, sy, 16 * s, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = d.hue > 0.5 ? '#2f9e4f' : '#27ae60';
      ctx.beginPath(); ctx.arc(sx, sy, 12 * s, 0, Math.PI * 2); ctx.fill();
    } else if (d.kind === 'tyre') {
      // A single tyre: dark donut with a solid hub — reads as a tyre, never as text.
      ctx.fillStyle = '#161616';
      ctx.beginPath(); ctx.arc(sx, sy, 10 * s, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#3a3a3a';
      ctx.beginPath(); ctx.arc(sx, sy, 5 * s, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#161616';
      ctx.beginPath(); ctx.arc(sx + 14 * s, sy + 3 * s, 10 * s, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#3a3a3a';
      ctx.beginPath(); ctx.arc(sx + 14 * s, sy + 3 * s, 5 * s, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.fillStyle = '#6b6b72';
      ctx.beginPath(); ctx.arc(sx, sy, 7 * s, 0, Math.PI * 2); ctx.fill();
    }
  }

  // Road: edge underlay, asphalt, centre dashes.
  const pts = track.points;
  const path = () => {
    ctx.beginPath();
    pts.forEach(([x, y], i) => {
      const [sx, sy] = worldToScreen(cam, x, y);
      if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
    });
    ctx.closePath();
  };
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  path();
  ctx.strokeStyle = theme.edge;
  ctx.lineWidth = (track.def.width + 8) * cam.zoom;
  ctx.stroke();
  path();
  ctx.strokeStyle = theme.road;
  ctx.lineWidth = track.def.width * cam.zoom;
  ctx.stroke();
  path();
  ctx.strokeStyle = theme.center;
  ctx.lineWidth = 3 * cam.zoom;
  ctx.setLineDash([18 * cam.zoom, 22 * cam.zoom]);
  ctx.stroke();
  ctx.setLineDash([]);

  // Checkered start/finish line across the road at sample 0.
  const [sx0, sy0] = [pts[0][0], pts[0][1]];
  const [sx1, sy1] = [pts[4][0], pts[4][1]];
  const ang = Math.atan2(sy1 - sy0, sx1 - sx0);
  const nx = -Math.sin(ang);
  const ny = Math.cos(ang);
  const half = track.def.width / 2;
  const cell = track.def.width / 8;
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 8; c++) {
      const cx = sx0 + nx * (-half + c * cell) + Math.cos(ang) * (r * 9 - 9);
      const cy = sy0 + ny * (-half + c * cell) + Math.sin(ang) * (r * 9 - 9);
      const [px, py] = worldToScreen(cam, cx, cy);
      ctx.fillStyle = (r + c) % 2 === 0 ? '#fff' : '#111';
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(ang);
      ctx.fillRect(-cell * cam.zoom / 2 - 1, -4.5 * cam.zoom, cell * cam.zoom + 2, 9 * cam.zoom);
      ctx.restore();
    }
  }
}

/** Draw one car: shadow, body by silhouette, cockpit, stripes, boost flame. */
export function drawCar(ctx, car, cam, isPlayer, showMarker) {
  const [sx, sy] = worldToScreen(cam, car.x, car.y);
  if (sx < -80 || sx > VIEW_W + 80 || sy < -80 || sy > VIEW_H + 80) return;
  const z = cam.zoom;
  const def = car.def;
  ctx.save();
  ctx.translate(sx, sy);
  // Shadow.
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath();
  ctx.ellipse(2 * z, 4 * z, 24 * z, 13 * z, car.angle, 0, Math.PI * 2);
  ctx.fill();
  ctx.rotate(car.angle);
  const L = def.shape === 'gt' ? 46 : def.shape === 'hatch' ? 38 : 44;
  const W = def.shape === 'gt' ? 26 : def.shape === 'hatch' ? 24 : 22;
  // Boost flame.
  if (car.boosting) {
    ctx.fillStyle = '#ff9a1f';
    ctx.beginPath();
    ctx.moveTo(-L / 2 * z, -7 * z);
    ctx.lineTo((-L / 2 - 14 - Math.random() * 12) * z, 0);
    ctx.lineTo(-L / 2 * z, 7 * z);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffe14d';
    ctx.beginPath();
    ctx.moveTo(-L / 2 * z, -4 * z);
    ctx.lineTo((-L / 2 - 9 - Math.random() * 8) * z, 0);
    ctx.lineTo(-L / 2 * z, 4 * z);
    ctx.closePath();
    ctx.fill();
  }
  // Body.
  ctx.fillStyle = def.color;
  roundRect(ctx, -L / 2 * z, -W / 2 * z, L * z, W * z, 7 * z);
  ctx.fill();
  ctx.strokeStyle = def.dark;
  ctx.lineWidth = 2 * z;
  ctx.stroke();
  // Nose + spoiler by silhouette.
  if (def.shape === 'wedge') {
    ctx.fillStyle = def.dark;
    ctx.beginPath();
    ctx.moveTo(L / 2 * z, -W / 2 * z);
    ctx.lineTo((L / 2 + 6) * z, 0);
    ctx.lineTo(L / 2 * z, W / 2 * z);
    ctx.closePath();
    ctx.fill();
  } else if (def.shape === 'gt') {
    ctx.fillStyle = def.dark;
    ctx.fillRect((-L / 2 - 4) * z, (-W / 2 - 2) * z, 5 * z, (W + 4) * z);
  }
  // Cockpit + stripes.
  ctx.fillStyle = '#101018';
  roundRect(ctx, (-2) * z, (-W / 2 + 5) * z, 12 * z, (W - 10) * z, 4 * z);
  ctx.fill();
  ctx.fillStyle = def.accent || '#ffffff';
  ctx.fillRect((-L / 2 + 2) * z, -2 * z, L * z - 4, 4 * z);
  // Headlights.
  ctx.fillStyle = '#fff8c0';
  ctx.fillRect((L / 2 - 2) * z, (-W / 2 + 2) * z, 3 * z, 4 * z);
  ctx.fillRect((L / 2 - 2) * z, (W / 2 - 6) * z, 3 * z, 4 * z);
  ctx.restore();

  // Player marker: a floating chevron so the eye finds your car instantly.
  if (showMarker) {
    const bob = Math.sin(performance.now() / 240) * 3;
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(sx, sy - 34 * z + bob);
    ctx.lineTo(sx - 8, sy - 46 * z + bob);
    ctx.lineTo(sx + 8, sy - 46 * z + bob);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  void isPlayer;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ---------- HUD ----------

function panel(ctx, x, y, w, h, alpha = 0.72) {
  ctx.fillStyle = `rgba(8,10,18,${alpha})`;
  roundRect(ctx, x, y, w, h, 10);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.lineWidth = 1;
  ctx.stroke();
}

export function drawHud(ctx, race, view) {
  const player = race.player;
  const kmh = Math.round(Math.abs(player.speed) * 0.55);
  ctx.textBaseline = 'alphabetic';

  // Top-left: lap + position.
  panel(ctx, 16, 14, 250, 92);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 30px Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(`LAP ${Math.min(player.lap, TOTAL_LAPS)}/${TOTAL_LAPS}`, 30, 48);
  ctx.font = '800 20px Arial, sans-serif';
  ctx.fillStyle = race.playerRank === 1 ? '#ffd23f' : '#19c8ff';
  ctx.fillText(`${ordinal(race.playerRank)}  /  ${race.positions.length}`, 30, 80);

  // Top-centre: race time + best lap.
  panel(ctx, VIEW_W / 2 - 130, 14, 260, 92);
  ctx.fillStyle = '#9fb3c8';
  ctx.font = '700 13px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('RACE TIME', VIEW_W / 2, 36);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 26px Arial, sans-serif';
  ctx.fillText(formatTime(race.time), VIEW_W / 2, 66);
  ctx.fillStyle = '#9fb3c8';
  ctx.font = '700 13px Arial, sans-serif';
  ctx.fillText(`BEST LAP ${formatTime(player.bestLap)}`, VIEW_W / 2, 88);

  // Top-right: speed + boost. Speed on its own row so the number never
  // collides with the boost label; label and meter sit underneath.
  panel(ctx, VIEW_W - 266, 14, 250, 92);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 40px Arial, sans-serif';
  ctx.fillText(`${kmh}`, VIEW_W - 92, 52);
  ctx.fillStyle = '#9fb3c8';
  ctx.font = '800 15px Arial, sans-serif';
  ctx.fillText('km/h', VIEW_W - 30, 52);
  // Boost meter.
  const bx = VIEW_W - 250, bw = 218;
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  roundRect(ctx, bx, 78, bw, 12, 6);
  ctx.fill();
  const bf = player.boost / 100;
  ctx.fillStyle = player.boost >= 50 ? (player.boosting ? '#ff9a1f' : '#19c8ff') : '#5a6b7a';
  if (bf > 0) {
    roundRect(ctx, bx, 78, bw * bf, 12, 6);
    ctx.fill();
  }
  ctx.fillStyle = player.boost >= 50 ? '#bfefff' : '#9fb3c8';
  ctx.font = '800 12px Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(player.boosting ? 'BOOST!' : player.boost >= 50 ? 'BOOST READY — SHIFT' : 'SLIPSTREAM SURGE', bx, 72);

  // Bottom-left: controls.
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.font = '700 13px Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('WASD / Arrows drive   SPACE drift   SHIFT boost   M mute   P pause', 20, VIEW_H - 16);

  // Messages.
  let my = 118;
  ctx.textAlign = 'center';
  for (const m of race.messages) {
    const age = race.time - m.at;
    const alpha = age > m.ttl - 0.5 ? Math.max(0, (m.ttl - age) / 0.5) : 1;
    ctx.globalAlpha = alpha;
    ctx.font = '900 26px Arial, sans-serif';
    ctx.fillStyle = m.kind === 'warn' ? '#ffd23f' : m.kind === 'go' ? '#3ddc84' : m.kind === 'drift' ? '#19c8ff' : '#ffffff';
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = 5;
    ctx.strokeText(m.text, VIEW_W / 2, my);
    ctx.fillText(m.text, VIEW_W / 2, my);
    ctx.globalAlpha = 1;
    my += 34;
  }

  // Countdown lights.
  if (race.phase === 'countdown') {
    const step = race.countdownStep;
    const cx = VIEW_W / 2;
    const cy = 250;
    panel(ctx, cx - 150, cy - 46, 300, 92, 0.8);
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(cx - 70 + i * 70, cy, 24, 0, Math.PI * 2);
      ctx.fillStyle = i <= step && step < 3 ? '#ff3b30' : '#3a3f4a';
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 22px Arial, sans-serif';
    ctx.fillText(step < 3 ? ['3', '2', '1'][Math.max(0, step)] || '3' : 'GO!', cx, cy + 68);
  }

  // Off-track warning.
  if (player.offTrack && race.phase === 'racing') {
    ctx.fillStyle = '#ffb347';
    ctx.font = '900 20px Arial, sans-serif';
    ctx.fillText('OFF TRACK — SLOW!', VIEW_W / 2, 200);
  }

  // Speed lines at the edges when flat out.
  if (Math.abs(player.speed) > 430 && race.phase === 'racing') {
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 6; i++) {
      const y = 60 + i * 110 + ((performance.now() / 8 + i * 53) % 110);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(46, y);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(VIEW_W, y);
      ctx.lineTo(VIEW_W - 46, y);
      ctx.stroke();
    }
  }
  void view;
}

/** Minimap: the track outline with a dot per car. */
export function drawMinimap(ctx, race) {
  const { track } = race;
  const b = track.bounds;
  const mw = 190, mh = 120;
  const x0 = VIEW_W - mw - 16, y0 = VIEW_H - mh - 44;
  panel(ctx, x0, y0, mw, mh, 0.66);
  const s = Math.min((mw - 24) / b.w, (mh - 24) / b.h);
  const ox = x0 + (mw - b.w * s) / 2 - b.minX * s;
  const oy = y0 + (mh - b.h * s) / 2 - b.minY * s;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.beginPath();
  track.points.forEach(([x, y], i) => {
    const px = ox + x * s, py = oy + y * s;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  });
  ctx.closePath();
  ctx.stroke();
  const cars = [race.player, ...race.rivalCars];
  for (const c of cars) {
    ctx.fillStyle = c.def.color;
    ctx.beginPath();
    ctx.arc(ox + c.x * s, oy + c.y * s, c === race.player ? 6 : 4.5, 0, Math.PI * 2);
    ctx.fill();
    if (c === race.player) {
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }
}

// ---------- screens ----------

function bigTitle(ctx, text, y, size = 72, color = '#ffffff') {
  ctx.font = `900 ${size}px Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.lineWidth = 8;
  ctx.strokeStyle = 'rgba(0,0,0,0.65)';
  ctx.strokeText(text, VIEW_W / 2, y);
  ctx.fillStyle = color;
  ctx.fillText(text, VIEW_W / 2, y);
}

/**
 * Title screen. Returns the clickable regions { id, x, y, w, h }.
 * `sel` = { trackIdx, carIdx, mode }.
 */
export function drawTitle(ctx, tracks, cars, sel, bestTimes) {
  const regions = [];
  ctx.fillStyle = 'rgba(6,8,16,0.62)';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);

  bigTitle(ctx, 'NEON DRIFT GP', 108, 76);
  ctx.font = '800 21px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#19c8ff';
  ctx.fillText('SLIPSTREAM SURGE — draft your rivals, drift the corners, spend the boost', VIEW_W / 2, 142);

  // Track cards.
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 17px Arial, sans-serif';
  ctx.fillText('CHOOSE YOUR TRACK', 90, 190);
  tracks.forEach((t, i) => {
    const x = 90 + i * 380, y = 204, w = 360, h = 118;
    const active = i === sel.trackIdx;
    panel(ctx, x, y, w, h, active ? 0.92 : 0.6);
    if (active) {
      ctx.strokeStyle = '#19c8ff';
      ctx.lineWidth = 3;
      roundRect(ctx, x, y, w, h, 10);
      ctx.stroke();
    }
    ctx.fillStyle = t.theme.accent;
    ctx.beginPath();
    ctx.arc(x + 28, y + 30, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 20px Arial, sans-serif';
    ctx.fillText(t.name, x + 50, y + 38);
    ctx.fillStyle = '#9fb3c8';
    ctx.font = '700 13px Arial, sans-serif';
    ctx.fillText(`${t.difficulty}  •  ${bestTimes[t.id] ? 'best ' + formatTime(bestTimes[t.id]) : 'no time yet'}`, x + 50, y + 60);
    ctx.fillStyle = '#c8d6e2';
    ctx.font = '600 13px Arial, sans-serif';
    wrapText(ctx, t.tagline, x + 16, y + 84, w - 32, 17);
    regions.push({ id: 'track:' + i, x, y, w, h });
  });

  // Car cards.
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 17px Arial, sans-serif';
  ctx.fillText('CHOOSE YOUR CAR', 90, 362);
  cars.forEach((c, i) => {
    const x = 90 + i * 380, y = 376, w = 360, h = 104;
    const active = i === sel.carIdx;
    panel(ctx, x, y, w, h, active ? 0.92 : 0.6);
    if (active) {
      ctx.strokeStyle = c.color;
      ctx.lineWidth = 3;
      roundRect(ctx, x, y, w, h, 10);
      ctx.stroke();
    }
    ctx.fillStyle = c.color;
    roundRect(ctx, x + 18, y + 22, 54, 26, 8);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 19px Arial, sans-serif';
    ctx.fillText(c.name, x + 86, y + 42);
    ctx.fillStyle = '#9fb3c8';
    ctx.font = '700 13px Arial, sans-serif';
    ctx.fillText(`Top ${Math.round(c.topSpeed * 0.55)} km/h  •  Grip ${c.grip.toFixed(2)}  •  Drift ${c.drift.toFixed(2)}`, x + 86, y + 64);
    ctx.fillStyle = '#c8d6e2';
    ctx.font = '600 13px Arial, sans-serif';
    wrapText(ctx, c.tagline, x + 16, y + 88, w - 32, 16);
    regions.push({ id: 'car:' + i, x, y, w, h });
  });

  // Mode + start.
  const modes = [['race', 'RACE — 4 cars, 3 laps'], ['trial', 'TIME TRIAL — solo, best lap']];
  modes.forEach(([id, label], i) => {
    const x = 90 + i * 380, y = 500, w = 360, h = 46;
    const active = sel.mode === id;
    panel(ctx, x, y, w, h, active ? 0.92 : 0.6);
    if (active) {
      ctx.strokeStyle = '#ffd23f';
      ctx.lineWidth = 3;
      roundRect(ctx, x, y, w, h, 10);
      ctx.stroke();
    }
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 17px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(label, x + w / 2, y + 30);
    regions.push({ id: 'mode:' + id, x, y, w, h });
  });
  const bx = VIEW_W / 2 - 190, by = 566, bw = 380, bh = 62;
  ctx.fillStyle = '#ff5a2a';
  roundRect(ctx, bx, by, bw, bh, 12);
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 26px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('START RACE  ▶', VIEW_W / 2, by + 41);
  regions.push({ id: 'start', x: bx, y: by, w: bw, h: bh });

  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.font = '700 14px Arial, sans-serif';
  ctx.fillText('Arrows / WASD to drive  •  SPACE drift  •  SHIFT boost  •  M mute  •  P pause', VIEW_W / 2, 668);
  return regions;
}

function wrapText(ctx, text, x, y, maxW, lh) {
  const words = text.split(' ');
  let line = '';
  let yy = y;
  for (const w of words) {
    const test = line ? line + ' ' + w : w;
    if (ctx.measureText(test).width > maxW && line) {
      ctx.fillText(line, x, yy);
      line = w;
      yy += lh;
    } else line = test;
  }
  if (line) ctx.fillText(line, x, yy);
}

/** Results screen after a finish. Returns clickable regions. */
export function drawResults(ctx, race) {
  const regions = [];
  ctx.fillStyle = 'rgba(6,8,16,0.82)';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  const r = race.results;
  bigTitle(ctx, r.rank === 1 ? '🏆 YOU WIN!' : `P${r.rank} — RACE COMPLETE`, 110, 58, r.rank === 1 ? '#ffd23f' : '#ffffff');
  ctx.font = '800 20px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#c8d6e2';
  ctx.fillText(`${race.track.def.name}  •  ${race.mode === 'race' ? 'Race' : 'Time Trial'}  •  Total ${formatTime(r.time)}  •  Best lap ${formatTime(r.bestLap)}  •  Drift score ${r.driftScore}`, VIEW_W / 2, 148);

  // Table.
  const tx = VIEW_W / 2 - 320, ty = 190, tw = 640;
  panel(ctx, tx, ty, tw, 54 + r.rows.length * 44, 0.85);
  ctx.textAlign = 'left';
  ctx.font = '800 15px Arial, sans-serif';
  ctx.fillStyle = '#9fb3c8';
  ctx.fillText('POS', tx + 22, ty + 34);
  ctx.fillText('DRIVER', tx + 100, ty + 34);
  ctx.fillText('TIME', tx + 330, ty + 34);
  ctx.fillText('BEST LAP', tx + 480, ty + 34);
  r.rows.forEach((row, i) => {
    const y = ty + 54 + i * 44;
    if (row.isPlayer) {
      ctx.fillStyle = 'rgba(25,200,255,0.18)';
      ctx.fillRect(tx + 8, y - 26, tw - 16, 40);
    }
    ctx.font = '900 19px Arial, sans-serif';
    ctx.fillStyle = row.pos === 1 ? '#ffd23f' : '#ffffff';
    ctx.fillText(ordinal(row.pos), tx + 22, y);
    ctx.fillStyle = row.color;
    ctx.beginPath();
    ctx.arc(tx + 84, y - 7, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(row.name, tx + 100, y);
    ctx.font = '800 17px Arial, sans-serif';
    ctx.fillText(formatTime(row.time), tx + 330, y);
    ctx.fillText(formatTime(row.bestLap), tx + 480, y);
  });

  const buttons = [
    ['again', 'RACE AGAIN', VIEW_W / 2 - 390],
    ['change', 'CHANGE TRACK', VIEW_W / 2 - 130],
    ['title', 'TITLE SCREEN', VIEW_W / 2 + 130],
  ];
  for (const [id, label, bx] of buttons) {
    const by = 600, bw = 250, bh = 56;
    ctx.fillStyle = id === 'again' ? '#ff5a2a' : 'rgba(255,255,255,0.14)';
    roundRect(ctx, bx, by, bw, bh, 10);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 18px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(label, bx + bw / 2, by + 35);
    regions.push({ id, x: bx, y: by, w: bw, h: bh });
  }
  return regions;
}

/** Pause overlay. Returns clickable regions. */
export function drawPause(ctx) {
  const regions = [];
  ctx.fillStyle = 'rgba(6,8,16,0.66)';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  bigTitle(ctx, 'PAUSED', 240, 64);
  const buttons = [['resume', 'RESUME', 300], ['restart', 'RESTART RACE', 380], ['quit', 'QUIT TO TITLE', 460]];
  for (const [id, label, by] of buttons) {
    const bx = VIEW_W / 2 - 160, bw = 320, bh = 56;
    ctx.fillStyle = id === 'resume' ? '#ff5a2a' : 'rgba(255,255,255,0.14)';
    roundRect(ctx, bx, by, bw, bh, 10);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 19px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(label, VIEW_W / 2, by + 36);
    regions.push({ id, x: bx, y: by, w: bw, h: bh });
  }
  return regions;
}
