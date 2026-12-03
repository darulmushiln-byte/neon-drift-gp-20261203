// input.js — keyboard + mouse, with the lost-keyup fix.
// Pressing a direction clears its opposite from the active set, and any
// modifier press or window blur empties the set entirely — a keyup lost to
// a focus change can never leave the car driving itself into a wall.

export function createInput() {
  const keys = new Set();
  const pressed = new Set(); // edge-triggered presses, consumed by the game
  let mouse = { x: 0, y: 0, clicked: false, clickX: 0, clickY: 0 };
  let steerCur = 0; // smoothed steering, ramped by driveInput()

  const OPPOSITE = {
    ArrowUp: 'ArrowDown', ArrowDown: 'ArrowUp',
    ArrowLeft: 'ArrowRight', ArrowRight: 'ArrowLeft',
    KeyW: 'KeyS', KeyS: 'KeyW', KeyA: 'KeyD', KeyD: 'KeyA',
  };

  function onKeyDown(e) {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
      e.preventDefault();
    }
    if (e.repeat) return;
    const opp = OPPOSITE[e.code];
    if (opp) keys.delete(opp);
    keys.add(e.code);
    pressed.add(e.code);
  }
  function onKeyUp(e) {
    keys.delete(e.code);
  }
  function onBlur() {
    keys.clear();
  }
  function onMouseMove(e) {
    mouse.x = e.clientX;
    mouse.y = e.clientY;
  }
  function onMouseDown(e) {
    mouse.x = e.clientX;
    mouse.y = e.clientY;
    mouse.clicked = true;
    mouse.clickX = e.clientX;
    mouse.clickY = e.clientY;
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mousedown', onMouseDown);

  function down(...codes) {
    return codes.some((c) => keys.has(c));
  }
  function wasPressed(...codes) {
    const hit = codes.some((c) => pressed.has(c));
    for (const c of codes) pressed.delete(c);
    return hit;
  }
  function consumeClick() {
    const c = mouse.clicked;
    mouse.clicked = false;
    return c ? { x: mouse.clickX, y: mouse.clickY } : null;
  }

  /** Driving input for one frame: throttle -1..1, steer -1..1, drift, boost. */
  function driveInput() {
    const throttle = (down('ArrowUp', 'KeyW') ? 1 : 0) + (down('ArrowDown', 'KeyS') ? -1 : 0);
    // Steering ramps to full lock over a few frames instead of snapping
    // there the instant a key goes down: a tap nudges the car, a held key
    // winds the lock on, and a direction flip passes through centre instead
    // of jerking the nose across. Raw on/off steering was what made the
    // opening laps feel twitchy before the player learned the car.
    const steerTarget = (down('ArrowLeft', 'KeyA') ? -1 : 0) + (down('ArrowRight', 'KeyD') ? 1 : 0);
    const STEP = 0.18; // per call (one call per frame in the game loop)
    if (steerCur < steerTarget) steerCur = Math.min(steerTarget, steerCur + STEP);
    else if (steerCur > steerTarget) steerCur = Math.max(steerTarget, steerCur - STEP);
    return {
      throttle,
      steer: steerCur,
      drift: down('Space'),
      boost: wasPressed('ShiftLeft', 'ShiftRight', 'KeyN'),
    };
  }

  return { keys, down, wasPressed, consumeClick, driveInput, get mouse() { return mouse; } };
}
