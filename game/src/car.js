// car.js — the three playable cars and the arcade driving model.
// Physics is deliberately simple and readable: a heading, a speed along it,
// and a sideways slide that drift builds and grip bleeds away. Off-track
// running costs speed; walls are the grass itself — no invisible hard stops.

import { nearestPointIndex, indexAdvance } from './track.js';

export const CARS = [
  {
    id: 'velta',
    name: 'Velta Comet',
    tagline: 'Balanced all-rounder. Forgiving, quick everywhere.',
    color: '#19c8ff', dark: '#0a6d94', accent: '#ffffff',
    topSpeed: 560, accel: 400, brake: 760, grip: 1.0, turn: 2.7, drift: 1.0,
    shape: 'wedge', // sleek wedge silhouette
  },
  {
    id: 'kronos',
    name: 'Kronos S',
    tagline: 'Top speed monster. Loose tail — brake early, drift often.',
    color: '#ff4d6d', dark: '#8f1d33', accent: '#ffd23f',
    topSpeed: 620, accel: 360, brake: 700, grip: 0.86, turn: 2.45, drift: 1.25,
    shape: 'gt', // wide GT coupe silhouette
  },
  {
    id: 'pico',
    name: 'Pico R',
    tagline: 'Grip king. Slow on the straight, glued through corners.',
    color: '#ffd23f', dark: '#8f6a00', accent: '#19c8ff',
    topSpeed: 515, accel: 460, brake: 820, grip: 1.18, turn: 3.0, drift: 0.8,
    shape: 'hatch', // compact hatch silhouette
  },
];

export const RIVAL_DEFS = [
  { name: 'MIRA', color: '#ff7a1a', dark: '#8f3d00', shape: 'gt', skill: 0.97, aggression: 0.9 },
  { name: 'JUNO', color: '#b06bff', dark: '#5a2a94', shape: 'wedge', skill: 0.93, aggression: 0.6 },
  { name: 'OTTO', color: '#3ddc84', dark: '#14663a', shape: 'hatch', skill: 0.89, aggression: 0.75 },
];

/** Fresh car state, placed on the grid behind the start line. */
export function makeCarState(carDef, track, slot) {
  const idx = (track.startIndex - 6 - slot * 5 + track.count) % track.count;
  const [x, y] = track.points[idx];
  const heading = headingOf(track, idx);
  const side = slot % 2 === 0 ? -1 : 1;
  const px = -Math.sin(heading) * side * 26;
  const py = Math.cos(heading) * side * 26;
  return {
    def: carDef,
    x: x + px, y: y + py,
    angle: heading,
    speed: 0, slideX: 0, slideY: 0,
    nearest: idx, totalIndex: 0, lap: 1, lapStartTime: 0,
    offTrack: false, drifting: false, boosting: false, boostTimer: 0,
    boost: 35, // start with a little charge so the first straight teaches boost
    driftScore: 0, finished: false, finishTime: 0, lastLapTime: 0, bestLap: 0,
    spin: 0, // brief loss of control after a hard hit
  };
}

function headingOf(track, i) {
  const pts = track.points;
  const n = pts.length;
  const a = pts[i];
  const b = pts[(i + 4) % n];
  return Math.atan2(b[1] - a[1], b[0] - a[0]);
}

/**
 * One physics step for a car.
 * `drive` = { throttle: -1..1, steer: -1..1, drift: bool, boost: bool }
 * Returns events the caller turns into feedback: { scraped, drifted, driftPoints }.
 */
export function stepCar(car, drive, track, dt, now) {
  const def = car.def;
  const ev = { scraped: false, drifted: false, driftPoints: 0 };
  const wasOff = car.offTrack;

  // --- boost ---
  if (drive.boost && car.boost >= 50 && !car.boosting && car.speed > 60) {
    car.boosting = true;
    car.boostTimer = 2.2;
    car.boost -= 50;
  }
  if (car.boosting) {
    car.boostTimer -= dt;
    if (car.boostTimer <= 0) car.boosting = false;
  }

  const top = def.topSpeed * (car.boosting ? 1.35 : 1) * (car.offTrack ? 0.42 : 1);
  const accel = def.accel * (car.boosting ? 1.6 : 1) * (car.offTrack ? 0.45 : 1);

  // --- longitudinal ---
  if (drive.throttle > 0) {
    car.speed += accel * drive.throttle * dt * (1 - Math.max(0, car.speed) / (top * 1.15));
  } else if (drive.throttle < 0) {
    if (car.speed > 30) car.speed += def.brake * drive.throttle * dt; // braking
    else car.speed += accel * 0.45 * drive.throttle * dt; // reversing
  } else {
    car.speed -= car.speed * 0.35 * dt; // coast drag
    if (Math.abs(car.speed) < 4) car.speed = 0;
  }
  if (car.speed > top) car.speed = Math.max(top, car.speed - 500 * dt);
  if (car.speed < -190) car.speed = -190;

  // --- steering (needs speed; drifting turns harder and slides) ---
  const spd = Math.abs(car.speed);
  const grip = def.grip * (car.offTrack ? 0.55 : 1);
  const steerAuthority = Math.min(1, spd / 140);
  let turnRate = def.turn * drive.steer * steerAuthority * (spd > 0 ? Math.sign(car.speed) : 1);
  car.drifting = false;
  if (drive.drift && spd > 160 && drive.throttle > 0) {
    car.drifting = true;
    turnRate *= 1.55;
    // Build slide sideways, away from the turn, and charge the boost meter.
    const sx = Math.cos(car.angle + Math.PI / 2) * -drive.steer;
    const sy = Math.sin(car.angle + Math.PI / 2) * -drive.steer;
    car.slideX += sx * 260 * def.drift * dt;
    car.slideY += sy * 260 * def.drift * dt;
    car.boost = Math.min(100, car.boost + 26 * dt);
    car.speed -= 26 * dt; // drift scrubs a little speed — the trade-off
    ev.drifted = true;
    ev.driftPoints = Math.round(spd * dt * 0.22);
    car.driftScore += ev.driftPoints;
  }
  if (car.spin > 0) {
    car.spin -= dt;
    turnRate += 3.2; // spin out
  }
  car.angle += turnRate * dt * (car.drifting ? 0.9 : 1);

  // --- integrate: heading velocity + decaying slide ---
  const vx = Math.cos(car.angle) * car.speed + car.slideX;
  const vy = Math.sin(car.angle) * car.speed + car.slideY;
  car.x += vx * dt;
  car.y += vy * dt;
  const slideDecay = car.drifting ? 0.6 : 2.6 * grip;
  car.slideX -= car.slideX * slideDecay * dt;
  car.slideY -= car.slideY * slideDecay * dt;

  // --- track position: nearest centerline point, off-track flag ---
  const near = nearestPointIndex(track, car.x, car.y, car.nearest);
  const adv = indexAdvance(car.nearest, near.index, track.count);
  // Only trust small advances per frame (teleports / wrong-side reads are ignored).
  // And only bank progress while near the asphalt: cutting across the infield
  // must not count as racing the lap.
  if (Math.abs(adv) <= 12) {
    if (near.dist <= track.def.width / 2 + 25) car.totalIndex += adv;
    car.nearest = near.index;
  }
  car.offTrack = near.dist > track.def.width / 2 + 6;
  if (car.offTrack && !wasOff) ev.scraped = true;

  return ev;
}

/** Push two overlapping cars apart and trade a little speed (arcade bumper physics). */
export function collideCars(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.hypot(dx, dy);
  const min = 34;
  if (d >= min || d === 0) return false;
  const nx = dx / d;
  const ny = dy / d;
  const push = (min - d) / 2;
  a.x -= nx * push; a.y -= ny * push;
  b.x += nx * push; b.y += ny * push;
  const rel = (a.speed - b.speed) * 0.25;
  a.speed -= rel; b.speed += rel;
  if (Math.abs(rel) > 60) {
    a.spin = Math.max(a.spin, 0.25);
    b.spin = Math.max(b.spin, 0.25);
  }
  return true;
}
