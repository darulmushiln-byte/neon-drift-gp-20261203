[![make.fun · best-racing-game-20261202-2000](https://make.fun/badge/best-racing-game-20261202-2000.svg)](https://make.fun/bounty/best-racing-game-20261202-2000?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)
[![rank](https://make.fun/badge/best-racing-game-20261202-2000/darulmushiln-byte/neon-drift-gp-20261203/rank.svg)](https://make.fun/bounty/best-racing-game-20261202-2000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)
[![reward](https://make.fun/badge/best-racing-game-20261202-2000/darulmushiln-byte/neon-drift-gp-20261203/reward.svg)](https://make.fun/bounty/best-racing-game-20261202-2000?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)

# Neon Drift GP — Slipstream Surge Racing

A complete top-down arcade racing game, built for the make.fun
"Make the best racing game" bounty. Three original circuits, three cars that
play differently, four-car races against rival AI, and one named twist:
**Slipstream Surge** — sit in a rival's wake to charge your boost, then spend
it on the straights. Drifting through corners charges it too.

## How to play

Open `game/index.html` in desktop Chrome (serve `game/` from any static
server, e.g. `node serve.ts` → http://localhost:8080). No network, no build
step, no external files.

| Input | Action |
| --- | --- |
| ↑ / W, ↓ / S | Accelerate / brake & reverse |
| ← → / A D | Steer |
| Space | Drift (handbrake) — charges boost, leaves skid marks |
| Shift / N | Spend boost (needs 50+ charge) |
| M | Mute |
| P / Esc | Pause |

Pick a track (Sunset Oval, Neon Harbor, Ember Ridge), pick a car
(Velta Comet, Kronos S, Pico R), pick Race or Time Trial, and hit
**START RACE**. Three laps, checkered finish line, live lap counter,
speed readout, race clock, best lap, minimap, and a results table.

## The twist: Slipstream Surge

Two ways to earn boost, both visible on screen:

1. **Drafting** — tuck in behind a rival (within ~120 px, in their wake) and
   the meter fills fast; a "SLIPSTREAM SURGE!" callout fires when it pays out.
2. **Drifting** — hold Space through a corner; the slide charges the meter
   and banks drift points.

Spend it with Shift for a 2.2 s burst at +35% top speed. Corners reward
braking early: the AI slows for the bend ahead, and a late braker runs wide
into the grass and loses speed.

## Cars (they play differently)

- **Velta Comet** — balanced all-rounder, forgiving everywhere.
- **Kronos S** — highest top speed, loose tail; brake early, drift often.
- **Pico R** — grip king; slowest on the straight, glued through corners.

## Tracks (each a shape you remember)

- **Sunset Oval** — flat-out speedway, two long straights, one brave braking zone.
- **Neon Harbor** — dockside street circuit with a hairpin and an S-bend.
- **Ember Ridge** — mountain switchbacks; brake early, drift late.

## Rivals

MIRA, JUNO and OTTO each hold their own racing line, make occasional
mistakes, and rubber-band gently so the field stays close for a whole race —
never a procession, never a runaway.

## Sound

All audio is synthesized live with the Web Audio API — engine voice that
follows speed, a 126 BPM bass-and-pluck music loop, countdown beeps,
drift ticks, boost whooshes, bumps and a finish fanfare. No audio files.

## Files

```
main.ts                  entry program: copies game/ + screenshots/ to /output,
                         writes /output/dossier.json via vendor/makefun-game.ts
serve.ts                 local static server (node serve.ts → :8080)
game/index.html          the page (canvas + stylesheet + module script)
game/src/main.js         bootstrap, screens, game loop, camera, menus
game/src/track.js        the three circuits (Catmull-Rom centerlines)
game/src/car.js          the three cars + arcade driving model
game/src/ai.js           rival drivers (lines, mistakes, rubber-banding)
game/src/race.js         countdown, laps, positions, timing, results
game/src/render.js       canvas drawing: track, cars, HUD, minimap, screens
game/src/audio.js        Web Audio: engine voice, music sequencer, SFX
game/src/input.js        keyboard + mouse (lost-keyup safe)
game/src/shots.js        deterministic staged scenes for screenshots
game/src/style.css       page chrome
vendor/makefun-game.ts   kit library, unchanged (writes the dossier)
screenshots/            4 real renders of the game's own code
```

## Screenshots

Taken headless in Chromium from the game's own `?shot=` staging mode
(same seed, same frame every time):

- `1-race.jpg` — mid-race, lap 2, pack bunched (cover)
- `2-drift.jpg` — drifting the hairpin, skid marks live
- `3-title.jpg` — title screen over the full Neon Harbor circuit
- `4-finish.jpg` — results table after crossing the line

## Test locally

```sh
node serve.ts            # play at http://localhost:8080
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts   # build the hand-in
```

## License

MIT — see `LICENSE`.
