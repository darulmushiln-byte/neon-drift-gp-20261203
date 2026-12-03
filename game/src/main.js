// main.js — Neon Drift GP: bootstrap, screens, game loop, camera, menus.
// Screens: title -> race -> results, with pause. The loop runs on game time
// (fixed steps), so frame-stepping and staged screenshots stay honest.

import { TRACKS, buildTrack } from './track.js';
import { CARS, RIVAL_DEFS } from './car.js';
import { newRace, addRivals, stepRace } from './race.js';
import { drawTrack, drawCar, drawHud, drawMinimap, drawTitle, drawResults, drawPause, makeDecor, Fx, VIEW_W, VIEW_H } from './render.js';
import { createInput } from './input.js';
import { AudioManager } from './audio.js';
import { stageShot } from './shots.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot'); // title | race | drift | finish
const SEED = parseInt(params.get('seed') || '7', 10);

const input = createInput();
const audio = new AudioManager();
const fx = new Fx();

const sel = { trackIdx: 1, carIdx: 0, mode: 'race' }; // Neon Harbor by default: the memorable one
let screen = 'title'; // title | race | results | paused
let race = null;
let decor = [];
let cam = { x: 1200, y: 700, zoom: 0.5 };
let regions = [];
let bestTimes = loadBest();
let shotFrozen = false;
let resultsAt = 0;
let draftTime = 0;
let lastSkid = null;

function loadBest() {
  try {
    return JSON.parse(localStorage.getItem('neon-drift-gp-best') || '{}');
  } catch {
    return {};
  }
}
function saveBest() {
  try {
    localStorage.setItem('neon-drift-gp-best', JSON.stringify(bestTimes));
  } catch { /* storage unavailable: best times just don't persist */ }
}

function currentTrackDef() {
  return TRACKS[sel.trackIdx];
}
function overviewCamera(track) {
  const b = track.bounds;
  const zoom = Math.min(VIEW_W / (b.w + 160), VIEW_H / (b.h + 160));
  return { x: b.minX + b.w / 2, y: b.minY + b.h / 2, zoom };
}

function startRace() {
  race = newRace(currentTrackDef(), CARS[sel.carIdx], sel.mode, SEED);
  if (sel.mode === 'race') addRivals(race, RIVAL_DEFS);
  decor = makeDecor(race.track);
  screen = 'race';
  draftTime = 0;
  lastSkid = null;
  audio.init();
  audio.startMusic();
  announce('Race started');
}

function announce(text) {
  if (statusEl) statusEl.textContent = text;
}

function backToTitle() {
  race = null;
  screen = 'title';
  audio.stopMusic();
}

// --- shot mode: stage a frozen frame for the screenshot run ---
function setupShot() {
  if (!SHOT) return false;
  const kind = SHOT === 'finish' ? 'finish' : SHOT;
  if (kind === 'title') {
    const track = buildTrack(currentTrackDef());
    decor = makeDecor(track);
    cam = overviewCamera(track);
    screen = 'title';
    shotFrozen = true;
    window.__ready = true;
    return true;
  }
  race = newRace(currentTrackDef(), CARS[sel.carIdx], 'race', SEED);
  addRivals(race, RIVAL_DEFS);
  decor = makeDecor(race.track);
  screen = stageShot(race, kind, SEED);
  if (race.stagedSkids) {
    for (const s of race.stagedSkids) fx.skids.push({ ...s, life: 1 });
  }
  if (screen === 'race') {
    cam = { x: race.player.x, y: race.player.y, zoom: 0.72 };
  }
  shotFrozen = true;
  window.__ready = true;
  return true;
}

// --- per-frame update ---
let lastT = 0;
let acc = 0;
const STEP = 1 / 60;

function frame(t) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (t - lastT) / 1000 || 0.016);
  lastT = t;
  if (!shotFrozen) update(dt);
  render();
}

function update(dt) {
  // Title screen: slow orbit of the overview camera.
  if (screen === 'title') {
    if (!race) {
      const track = buildTrack(currentTrackDef());
      decor = decor.length ? decor : makeDecor(track);
      cam = overviewCamera(track);
    }
    const click = input.consumeClick();
    if (click) handleMenuClick(click, regions);
    if (input.wasPressed('Enter')) startRace();
    return;
  }

  if (screen === 'paused') {
    const click = input.consumeClick();
    if (click) handleMenuClick(click, regions);
    if (input.wasPressed('KeyP', 'Escape')) screen = 'race';
    return;
  }

  if (screen === 'results') {
    const click = input.consumeClick();
    if (click) handleMenuClick(click, regions);
    if (input.wasPressed('Enter')) startRace();
    return;
  }

  // Racing.
  if (input.wasPressed('KeyP', 'Escape')) {
    screen = 'paused';
    return;
  }
  if (input.wasPressed('KeyM')) {
    audio.setMuted(!audio.muted);
  }
  const drive = input.driveInput();
  if (drive.boost && race.player.boost >= 50) audio.boost();

  acc += dt;
  let guard = 0;
  while (acc >= STEP && guard++ < 5) {
    acc -= STEP;
    stepRace(race, drive, STEP, {
      beep: () => audio.beep(),
      go: () => audio.go(),
      lap: () => audio.lap(),
      finish: () => {
        audio.finish();
        audio.stopMusic();
        resultsAt = race.time;
        const t = race.track.def.id;
        const best = race.player.bestLap;
        if (best && (!bestTimes[t] || best < bestTimes[t])) {
          bestTimes[t] = best;
          saveBest();
        }
      },
      bump: () => audio.bump(),
      drift: () => audio.driftTick(),
      offroad: () => audio.offroad(),
    });
    // Skid marks from the rear wheels while drifting.
    const p = race.player;
    if (p.drifting && Math.abs(p.speed) > 120) {
      const bx = p.x - Math.cos(p.angle) * 14;
      const by = p.y - Math.sin(p.angle) * 14;
      const lx = bx + Math.cos(p.angle + Math.PI / 2) * 9;
      const ly = by + Math.sin(p.angle + Math.PI / 2) * 9;
      const rx = bx - Math.cos(p.angle + Math.PI / 2) * 9;
      const ry = by - Math.sin(p.angle + Math.PI / 2) * 9;
      if (lastSkid) {
        fx.addSkid(lastSkid.lx, lastSkid.ly, lx, ly);
        fx.addSkid(lastSkid.rx, lastSkid.ry, rx, ry);
      }
      lastSkid = { lx, ly, rx, ry };
      if (Math.random() < 0.4) fx.burst(bx, by, 1, '#cfc4a8', 40, 0.5, 3);
    } else {
      lastSkid = null;
    }
    // Off-track dust.
    if (p.offTrack && Math.abs(p.speed) > 100 && Math.random() < 0.5) {
      fx.burst(p.x, p.y, 2, '#a89a72', 60, 0.7, 4);
    }
    // Slipstream Surge: sit in a rival's wake and the boost meter fills fast.
    updateDraft(STEP);
  }
  fx.update(dt);

  // Camera: follow the player, ease in, zoom out slightly with speed.
  const targetZoom = 0.66 + Math.min(0.12, Math.abs(race.player.speed) / 520 * 0.12);
  cam.x += (race.player.x - cam.x) * Math.min(1, dt * 4.5);
  cam.y += (race.player.y - cam.y) * Math.min(1, dt * 4.5);
  cam.zoom += (targetZoom - cam.zoom) * Math.min(1, dt * 2);

  // Engine voice follows speed.
  audio.setEngine(Math.min(1, Math.abs(race.player.speed) / 600), race.player.drifting, race.player.boosting);

  // Results screen shortly after the finish.
  if (race.phase === 'finished' && screen === 'race') {
    screen = 'results';
  }
}

function updateDraft(dt) {
  const p = race.player;
  let drafting = false;
  for (const r of race.rivalCars) {
    const dx = p.x - r.x;
    const dy = p.y - r.y;
    const d = Math.hypot(dx, dy);
    if (d > 30 && d < 120) {
      const dot = (dx * Math.cos(r.angle) + dy * Math.sin(r.angle)) / d;
      if (dot < -0.72) { drafting = true; break; }
    }
  }
  if (drafting && Math.abs(p.speed) > 200) {
    draftTime += dt;
    p.boost = Math.min(100, p.boost + 34 * dt);
    if (draftTime > 1.1) {
      draftTime = 0;
      audio.slipstream();
      if (race) {
        race.messages.push({ text: 'SLIPSTREAM SURGE! +BOOST', kind: 'drift', at: race.time, ttl: 2.2 });
      }
    }
  } else {
    draftTime = Math.max(0, draftTime - dt * 2);
  }
}

// --- menus ---
function handleMenuClick(click, regs) {
  const rect = canvas.getBoundingClientRect();
  const x = (click.x - rect.left) * (VIEW_W / rect.width);
  const y = (click.y - rect.top) * (VIEW_H / rect.height);
  for (const r of regs) {
    if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
      audio.init();
      audio.click();
      const [kind, val] = r.id.split(':');
      if (kind === 'track') { sel.trackIdx = parseInt(val, 10); decor = []; }
      else if (kind === 'car') sel.carIdx = parseInt(val, 10);
      else if (kind === 'mode') sel.mode = val;
      else if (kind === 'start') startRace();
      else if (kind === 'again') startRace();
      else if (kind === 'change') backToTitle();
      else if (kind === 'title') backToTitle();
      else if (kind === 'resume') screen = 'race';
      else if (kind === 'restart') startRace();
      else if (kind === 'quit') backToTitle();
      return;
    }
  }
}

// --- render ---
function render() {
  ctx.clearRect(0, 0, VIEW_W, VIEW_H);
  if (screen === 'title') {
    const track = race ? race.track : buildTrack(currentTrackDef());
    drawTrack(ctx, track, decor, cam);
    regions = drawTitle(ctx, TRACKS, CARS, sel, bestTimes);
    return;
  }
  if (!race) return;
  drawTrack(ctx, race.track, decor, cam);
  fx.draw(ctx, cam);
  const cars = [race.player, ...race.rivalCars];
  // Draw rivals first, player last so the player sits on top.
  for (const c of race.rivalCars) drawCar(ctx, c, cam, false, false);
  drawCar(ctx, race.player, cam, true, true);
  if (screen === 'race') {
    drawHud(ctx, race);
    drawMinimap(ctx, race);
  } else if (screen === 'results') {
    drawResultsScreen();
  } else if (screen === 'paused') {
    drawHud(ctx, race);
    regions = drawPause(ctx);
  }
}

function drawResultsScreen() {
  // No HUD behind the results: the table is the screen now.
  regions = drawResults(ctx, race);
}

// Resize the canvas element to the window while keeping the 1280x720 logical frame.
function fitCanvas() {
  canvas.width = VIEW_W;
  canvas.height = VIEW_H;
  const scale = Math.min(window.innerWidth / VIEW_W, window.innerHeight / VIEW_H);
  canvas.style.width = `${Math.floor(VIEW_W * scale)}px`;
  canvas.style.height = `${Math.floor(VIEW_H * scale)}px`;
}
window.addEventListener('resize', fitCanvas);
fitCanvas();

// Expose a little state for automated checks (not part of the game).
window.__game = {
  get screen() { return screen; },
  get race() { return race; },
  get sel() { return sel; },
  startRace,
};

if (!setupShot()) {
  const track = buildTrack(currentTrackDef());
  decor = makeDecor(track);
  cam = overviewCamera(track);
}
requestAnimationFrame(frame);
