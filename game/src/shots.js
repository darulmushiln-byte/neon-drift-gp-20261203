// shots.js — deterministic staged scenes for the entry's screenshots.
// A screenshot is a render of the game's own code: each shot builds a real
// race, drives it forward a fixed number of fixed-size steps with scripted
// inputs, then freezes. Same seed, same frame — every time.

import { TOTAL_LAPS, stepRace } from './race.js';
import { makeRival, aiDrive } from './ai.js';
import { curvatureAhead } from './track.js';

const DT = 1 / 60;

function placeCarAt(car, track, sampleIndex, totalIndex, speed = 0) {
  const [x, y] = track.points[sampleIndex];
  const ahead = track.points[(sampleIndex + 4) % track.count];
  car.x = x;
  car.y = y;
  car.angle = Math.atan2(ahead[1] - y, ahead[0] - x);
  car.nearest = sampleIndex;
  car.totalIndex = totalIndex;
  car.lap = Math.floor(totalIndex / track.count) + 1;
  car.speed = speed;
  car.slideX = 0;
  car.slideY = 0;
}

function runSteps(race, driveFn, seconds, hooks = {}, onStep = null) {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    stepRace(race, driveFn(race, i * DT), DT, hooks);
    if (onStep) onStep(race, i);
    if (race.phase === 'finished') break;
  }
}

/** A scripted driver that races the player's car like a decent human. */
function shotDriver(race, seed) {
  const bot = makeRival({ name: 'SHOT', skill: 0.96, aggression: 0.7 }, race.track, 0, seed);
  return (r) => aiDrive(bot, r.player, r.track, DT, 0);
}

/** Index of the sharpest bend on the track (largest heading change). */
function sharpestBend(track) {
  let sharp = 0, sharpVal = 0;
  for (let i = 0; i < track.count; i += 2) {
    const v = curvatureAhead(track, i, 12);
    if (v > sharpVal) { sharpVal = v; sharp = i; }
  }
  return sharp;
}

/**
 * Drive the player's car with the shot bot, holding the drift on inside
 * the bend window around `sharp`. The bot's braking and steering keep the
 * car on the road while the slide builds — a scripted full-lock hold
 * instead spins the car through a whole circle and scribbles its skid
 * trail into a knot. Runs until the car has spent `driftSeconds` drifting
 * inside the window (with an exit fallback and a hard step cap), calling
 * `onStep(race)` after every step.
 */
function driveBendDrift(race, sharp, seed, driftSeconds, onStep = null) {
  const { track } = race;
  const count = track.count;
  const bot = makeRival({ name: 'SHOT', skill: 0.96, aggression: 0.7 }, track, 0, seed);
  const need = Math.round(driftSeconds / DT);
  let driftSteps = 0;
  for (let i = 0; i < 60 * 5; i++) {
    const p = race.player;
    const toSharp = (sharp - p.nearest + count) % count;
    const pastSharp = (p.nearest - sharp + count) % count;
    const inWindow = toSharp <= 8 || pastSharp <= 10;
    const drive = aiDrive(bot, p, track, DT, 0);
    if (inWindow && p.speed > 200) drive.drift = true;
    stepRace(race, drive, DT, {});
    if (onStep) onStep(race);
    if (p.drifting && inWindow) driftSteps++;
    if (driftSteps >= need) break;
    if (pastSharp > 12 && pastSharp < count / 2 && driftSteps >= 15) break;
    if (race.phase === 'finished') break;
  }
}

/** Stage `race` into the named shot. Returns the screen to render. */
export function stageShot(race, kind, seed = 7) {
  const { track } = race;
  const count = track.count;

  if (kind === 'race') {
    // Lap 2, pack bunched, mid-straight: the cover frame — track, cars,
    // lap counter, speed readout all in one look.
    const base = Math.floor(count * 1.05);
    placeCarAt(race.player, track, base % count, base, 480);
    race.rivalCars.forEach((c, i) => {
      const off = [-26, 18, -52][i] || 0;
      placeCarAt(c, track, (base + off + count) % count, base + off, 470 + i * 8);
    });
    race.phase = 'racing';
    race.phaseStart = 0;
    race.time = 62.4; // believable mid-race clock
    for (const c of [race.player, ...race.rivalCars]) c.lapStartTime = 58.1;
    runSteps(race, shotDriver(race, seed), 2.2);
    return 'race';
  }

  if (kind === 'drift') {
    // Find the sharpest bend and drift the car through it sideways.
    const sharp = sharpestBend(track);
    const entry = (sharp - 26 + count) % count;
    const total = Math.floor(count * 0.6) + entry;
    placeCarAt(race.player, track, entry, total, 420);
    race.player.lap = 2;
    race.rivalCars.forEach((c, i) => {
      const off = [-40, 30][i] ?? -70;
      placeCarAt(c, track, (entry + off + count) % count, total + off, 400);
    });
    race.phase = 'racing';
    race.time = 48.9;
    for (const c of [race.player, ...race.rivalCars]) c.lapStartTime = 44.0;
    // Drift the bend with the shot bot (see driveBendDrift): the frozen
    // frame catches the car mid-slide on the road, its skid marks laid in
    // one clean arc along the corner. Record the skid marks the live loop
    // would have left, so the frame shows the drift instead of only
    // implying it.
    race.stagedSkids = [];
    let last = null;
    const recordSkid = (r) => {
      const p = r.player;
      if (!p.drifting) { last = null; return; }
      const bx = p.x - Math.cos(p.angle) * 14;
      const by = p.y - Math.sin(p.angle) * 14;
      const px = Math.cos(p.angle + Math.PI / 2);
      const py = Math.sin(p.angle + Math.PI / 2);
      const L = { x: bx + px * 9, y: by + py * 9 };
      const R = { x: bx - px * 9, y: by - py * 9 };
      // Break the chain on a teleport jump: a segment tens of units long
      // is not a skid, it is a stray line across the scene.
      if (last && Math.hypot(L.x - last.L.x, L.y - last.L.y) <= 55) {
        race.stagedSkids.push({ x1: last.L.x, y1: last.L.y, x2: L.x, y2: L.y });
        race.stagedSkids.push({ x1: last.R.x, y1: last.R.y, x2: R.x, y2: R.y });
      }
      last = { L, R };
    };
    driveBendDrift(race, sharp, seed, 0.65, recordSkid);
    return 'race';
  }

  if (kind === 'finish') {
    // Earn the drift score the results table is about to print: drift the
    // sharpest bend on lap 2 first, banking real points with the driving
    // model. placeCarAt below keeps the score, so the finish screen shows
    // points the car actually scored — not a fresh car's zero.
    const sharp = sharpestBend(track);
    const driftEntry = (sharp - 26 + count) % count;
    placeCarAt(race.player, track, driftEntry, count + driftEntry, 420);
    race.phase = 'racing';
    driveBendDrift(race, sharp, seed, 0.65);
    // Final straight, last metres: cross the line and hold the results table.
    const base = TOTAL_LAPS * count - 26;
    placeCarAt(race.player, track, base % count, base, 540);
    race.player.lap = TOTAL_LAPS;
    race.rivalCars.forEach((c, i) => {
      const off = [-16, -42, -68][i] || 0;
      placeCarAt(c, track, (base + off + count) % count, base + off, 530);
      c.lap = TOTAL_LAPS;
    });
    race.phase = 'racing';
    race.time = 182.3;
    for (const c of [race.player, ...race.rivalCars]) c.lapStartTime = 121.5;
    runSteps(race, shotDriver(race, seed), 12);
    return 'results';
  }

  return 'title';
}
