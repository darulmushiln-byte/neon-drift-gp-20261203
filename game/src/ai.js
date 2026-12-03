// ai.js — the rival drivers.
// Each rival chases a point up the road with its own skill, line and temper.
// Rubber-banding keeps the field close for a whole race: a rival far behind
// finds a little extra pace, one far ahead lifts slightly — the pack never
// strings out into a procession.

import { headingAt, curvatureAhead } from './track.js';

/** Deterministic RNG so staged screenshots and replays agree. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeRival(def, track, slot, seed) {
  const rng = mulberry32(seed * 7919 + slot * 131);
  return {
    def, rng,
    // Each rival holds its own racing line: a lateral offset that wanders.
    lineOffset: (rng() - 0.5) * track.def.width * 0.55,
    lineTimer: 2 + rng() * 4,
    // Mistakes: an occasional wide line through a corner.
    mistakeTimer: 6 + rng() * 10,
    mistake: 0,
    // Rubber-band state, recomputed every second by the race.
    paceAdjust: 1,
  };
}

/**
 * Decide a rival's drive input for this frame.
 * `racePos` is the rival's distance behind/ahead of the player in samples
 * (negative = behind the player) — the rubber-band input.
 */
export function aiDrive(rival, car, track, dt, racePos) {
  const def = rival.def;
  const speed = Math.abs(car.speed);

  // Wander the racing line slowly; a mistake throws the line wide for a while.
  rival.lineTimer -= dt;
  if (rival.lineTimer <= 0) {
    rival.lineTimer = 2.5 + rival.rng() * 4;
    rival.lineOffset = (rival.rng() - 0.5) * track.def.width * 0.55;
  }
  rival.mistakeTimer -= dt;
  if (rival.mistakeTimer <= 0) {
    rival.mistakeTimer = 9 + rival.rng() * 12;
    rival.mistake = 1.2 + rival.rng() * 1.2; // seconds of wide running
  }
  let lateral = rival.lineOffset;
  if (rival.mistake > 0) {
    rival.mistake -= dt;
    lateral += (rival.rng() - 0.5) * track.def.width * 0.9;
  }
  // Never aim outside the asphalt: a line past the edge is a cut, not a line.
  const roadHalf = track.def.width / 2;
  lateral = Math.max(-(roadHalf - 24), Math.min(roadHalf - 24, lateral));

  // Corner radius ahead: brake for the radius, not for how much the road
  // turns over the window — a long gentle bend is flat out, a hairpin is not.
  // R = window length / heading change. Measured over SHORT windows at
  // several offsets, keeping the smallest radius: one long window smears a
  // hairpin's bend over its whole length and reads it far gentler than its
  // apex, so rivals used to arrive at Ember Ridge's switchbacks needing
  // more turn rate than the car has. Measured first: the lookahead and
  // the target speed both follow it.
  const spacing = track.length / track.count;
  let radius = Infinity;
  for (const off of [0, 4, 8, 12]) {
    const b = curvatureAhead(track, car.nearest + off, 7);
    radius = Math.min(radius, (spacing * 7) / Math.max(b, 0.08));
  }

  // Target point: ahead on the centerline, shifted to the rival's line.
  // Lookahead is a DISTANCE that shrinks in tight corners (a far lookahead
  // aims across the infield and teaches corner-cutting).
  const lookDist = Math.max(150, Math.min(420, radius * 1.0));
  const look = Math.max(5, Math.min(16, Math.round(lookDist / spacing)));
  const idx = (car.nearest + look) % track.count;
  const [cx, cy] = track.points[idx];
  const h = headingAt(track, car.nearest, 4);
  // Off the road? Aim back at the centreline, close in — recovery first.
  if (car.offTrack) lateral = 0;
  const tx = cx + -Math.sin(h) * lateral;
  const ty = cy + Math.cos(h) * lateral;

  const want = Math.atan2(ty - car.y, tx - car.x);
  let steer = want - car.angle;
  while (steer > Math.PI) steer -= Math.PI * 2;
  while (steer < -Math.PI) steer += Math.PI * 2;
  // Pull back toward the centreline when the car has drifted wide: pure
  // pursuit alone tracks a circle far wider than the road's own radius.
  const [nx, ny] = track.points[car.nearest];
  const latErr = (car.x - nx) * -Math.sin(h) + (car.y - ny) * Math.cos(h);
  steer = Math.max(-1, Math.min(1, steer * 3.0 - latErr * 0.018));

  let targetSpeed = def.skill * car.def.topSpeed * 0.94;
  // Leave steering margin in tight corners: the speed that needs 85% of the
  // car's turn rate is the speed that runs wide on any small error.
  targetSpeed = Math.min(targetSpeed, Math.max(190, 2.15 * radius * 0.9));
  // Wide or off the road entirely: recovery first — cap the target speed
  // until the car is back near its line.
  if (car.offTrack || Math.abs(latErr) > roadHalf - 18) {
    targetSpeed = Math.min(targetSpeed, 240);
  }
  // Rubber-band: behind the player, find pace; ahead, lift a touch.
  if (racePos < -40) targetSpeed *= 1.07;
  else if (racePos > 60) targetSpeed *= 0.96;
  // Aggressive rivals brake later (faster into corners, riskier line).
  targetSpeed *= 1 + def.aggression * 0.03;

  // Brake like it matters: full brake as soon as the car is clearly over
  // its target. A gentle -0.7 past a wide +60 deadband let corners arrive
  // faster than the car could shed speed.
  const throttle = speed < targetSpeed ? 1 : (speed > targetSpeed + 25 ? -1 : 0);
  // Rivals drift through sharp bends — it reads on screen and keeps them honest.
  // But never while wide or off the road: out there the slide only builds
  // sideways velocity that flings the car further from the asphalt.
  const drift = radius < 260 && speed > 200 && !car.offTrack && Math.abs(latErr) < 14 && rival.rng() < 0.5;
  // A rival with a full boost meter spends it on the straights — and only
  // when the road is still straight well past the burn, never from the grass.
  const boost = !car.offTrack && radius > 800 && car.boost >= 80 &&
    (spacing * 7) / Math.max(curvatureAhead(track, car.nearest + 18, 7), 0.08) > 800;

  return { throttle, steer, drift, boost };
}
