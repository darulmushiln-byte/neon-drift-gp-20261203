// race.js — the race itself: countdown, laps, positions, timing, results.
// A lap counts only when the car has genuinely covered the loop: progress is
// accumulated sample-by-sample along the centerline, so cutting the start
// line backwards or sideways never banks a lap.

import { buildTrack } from './track.js';
import { makeCarState, stepCar, collideCars } from './car.js';
import { makeRival, aiDrive } from './ai.js';

export const TOTAL_LAPS = 3;
export const COUNTDOWN_MS = 3000;

export function newRace(trackDef, carDef, mode, seed = 20261203) {
  const track = buildTrack(trackDef);
  const player = makeCarState(carDef, track, 0);
  const rivals = [];
  const rivalCars = [];
  return {
    track, mode, seed,
    player, rivals, rivalCars,
    phase: 'countdown', // countdown -> racing -> finished
    phaseStart: 0,
    time: 0, // race clock in seconds (game time, not wall time)
    positions: [player],
    messages: [],
    countdownStep: -1,
    driftToast: 0,
    playerRank: 1,
    results: null,
  };
}

/** Attach rivals after construction (keeps newRace free of the defs import cycle). */
export function addRivals(race, rivalDefs) {
  const { track } = race;
  rivalDefs.forEach((def, i) => {
    const carDef = {
      id: 'rival-' + def.name.toLowerCase(),
      name: def.name, color: def.color, dark: def.dark, shape: def.shape,
      topSpeed: 545, accel: 380, brake: 720, grip: 1.0, turn: 2.6, drift: 1.0,
    };
    const state = makeCarState(carDef, track, i + 1);
    state.def.skill = def.skill;
    race.rivalCars.push(state);
    race.rivals.push(makeRival(def, track, i + 1, race.seed));
    race.positions.push(state);
  });
}

export function raceStartTime(race) {
  return race.time;
}

/** Push a floating message onto the HUD (and the announcer line). */
export function announce(race, text, kind = 'info') {
  race.messages.push({ text, kind, at: race.time, ttl: 2.6 });
  if (race.messages.length > 4) race.messages.shift();
}

/** Rank every car by laps completed, then distance along the loop. */
export function rankCars(race) {
  const all = [race.player, ...race.rivalCars];
  all.sort((a, b) => {
    const la = a.finished ? 999 : a.lap;
    const lb = b.finished ? 999 : b.lap;
    if (lb !== la) return lb - la;
    return b.totalIndex - a.totalIndex;
  });
  return all;
}

function lapOf(car, track) {
  return Math.floor(car.totalIndex / track.count) + 1;
}

/**
 * Advance the race one fixed step. `playerDrive` is the player's input;
 * `hooks` receives sound/visual events: { beep, go, lap, finish, bump, drift, boost, offroad }.
 * Returns nothing; the race object is the state.
 */
export function stepRace(race, playerDrive, dt, hooks = {}) {
  const { track } = race;
  if (race.phase === 'countdown') {
    race.time += dt;
    const step = Math.floor(race.time / 1);
    if (step !== race.countdownStep) {
      race.countdownStep = step;
      if (step < 3 && hooks.beep) hooks.beep();
      if (step >= 3) {
        race.phase = 'racing';
        race.phaseStart = race.time;
        for (const c of [race.player, ...race.rivalCars]) c.lapStartTime = race.time;
        if (hooks.go) hooks.go();
        announce(race, 'GO!', 'go');
      }
    }
    return;
  }
  if (race.phase === 'finished') {
    race.time += dt;
    return;
  }

  race.time += dt;
  const cars = [race.player, ...race.rivalCars];

  // Player.
  const pev = stepCar(race.player, playerDrive, track, dt, race.time);
  handleCarEvents(race, race.player, pev, hooks, true);

  // Rivals: distance to the player in samples drives the rubber-band.
  race.rivals.forEach((rival, i) => {
    const car = race.rivalCars[i];
    const gap = race.player.totalIndex - car.totalIndex;
    const drive = aiDrive(rival, car, track, dt, gap);
    const ev = stepCar(car, drive, track, dt, race.time);
    handleCarEvents(race, car, ev, hooks, false);
  });

  // Bumpers.
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      if (collideCars(cars[i], cars[j]) && hooks.bump) hooks.bump();
    }
  }

  // Laps, timing, positions.
  for (const car of cars) {
    const lap = lapOf(car, track);
    if (lap > car.lap && !car.finished) {
      car.lastLapTime = race.time - car.lapStartTime;
      car.lapStartTime = race.time;
      if (!car.bestLap || car.lastLapTime < car.bestLap) car.bestLap = car.lastLapTime;
      car.lap = lap;
      if (car === race.player) {
        if (hooks.lap) hooks.lap();
        if (lap === TOTAL_LAPS) announce(race, 'FINAL LAP!', 'warn');
        else announce(race, `LAP ${lap}/${TOTAL_LAPS}`, 'info');
      }
      if (lap > TOTAL_LAPS) {
        car.finished = true;
        car.finishTime = race.time;
      }
    }
  }

  const ranked = rankCars(race);
  race.playerRank = ranked.indexOf(race.player) + 1;

  // Player finished -> results. Rivals keep racing until they finish or +20s.
  if (race.player.finished && !race.results) {
    finishRace(race, hooks);
  } else if (race.player.finished) {
    const allDone = race.rivalCars.every((c) => c.finished || race.time - race.player.finishTime > 25);
    if (allDone && race.results) race.phase = 'finished';
  }

  // Message expiry.
  race.messages = race.messages.filter((m) => race.time - m.at < m.ttl);
}

function handleCarEvents(race, car, ev, hooks, isPlayer) {
  if (ev.scraped && isPlayer && hooks.offroad) hooks.offroad();
  if (ev.drifted && isPlayer) {
    race.driftToast += ev.driftPoints;
    if (race.driftToast > 150) {
      announce(race, `DRIFT +${Math.round(race.driftToast)}`, 'drift');
      race.driftToast = 0;
      if (hooks.drift) hooks.drift();
    }
  }
}

function finishRace(race, hooks) {
  const ranked = rankCars(race);
  // Rivals that never crossed get a projected time so the table is complete.
  for (const c of race.rivalCars) {
    if (!c.finished) {
      const remaining = Math.max(0, TOTAL_LAPS * race.track.count - c.totalIndex);
      c.finishTime = race.time + remaining / (c.def.topSpeed * 0.8) + 3;
      c.finished = true;
      // Projected best lap from their pace, so the table never shows blanks.
      if (!c.bestLap) {
        const lapsLeft = Math.max(1, TOTAL_LAPS - c.lap + 1);
        c.bestLap = Math.max(0, (c.finishTime - c.lapStartTime) / lapsLeft);
      }
    }
  }
  const finalRank = rankCars(race);
  race.results = {
    rank: finalRank.indexOf(race.player) + 1,
    total: finalRank.length,
    time: race.player.finishTime,
    bestLap: race.player.bestLap,
    driftScore: race.player.driftScore,
    rows: finalRank.map((c, i) => ({
      pos: i + 1,
      name: c === race.player ? 'YOU' : c.def.name,
      color: c.def.color,
      time: c.finishTime,
      bestLap: c.bestLap || 0,
      isPlayer: c === race.player,
    })),
  };
  race.phase = 'finished';
  if (hooks.finish) hooks.finish();
  announce(race, race.results.rank === 1 ? '🏆 YOU WIN!' : `P${race.results.rank} — FINISH`, 'go');
}

export function formatTime(t) {
  if (!t || !isFinite(t)) return '--:--.---';
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  const ms = Math.floor((t % 1) * 1000);
  return `${m}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export function ordinal(n) {
  return n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`;
}
