// track.js — the three circuits of Neon Drift GP.
// Each track is a closed loop of control points, smoothed into a dense
// centerline with a Catmull-Rom spline. Everything else (physics, AI,
// rendering, lap timing) works off the sampled centerline, so a new track
// is just a new set of control points plus a theme.

export const TRACKS = [
  {
    id: 'sunset-oval',
    name: 'Sunset Oval',
    tagline: 'Flat-out speedway — two long straights, one brave braking zone.',
    difficulty: 'Easy',
    width: 110,
    theme: {
      grass: '#1d4a2a', grassAlt: '#1a4226', sand: '#8a6f3c',
      road: '#2e2f38', edge: '#f2f2f2', center: '#ffd23f',
      wall: '#c94f43', accent: '#ff7a1a', sky: '#2b1a4a',
    },
    controls: [
      [420, 320], [1100, 230], [1850, 300], [2150, 620],
      [2050, 1080], [1250, 1180], [450, 1090], [210, 680],
    ],
  },
  {
    id: 'neon-harbor',
    name: 'Neon Harbor',
    tagline: 'Dockside street circuit — a hairpin, an S-bend, walls everywhere.',
    difficulty: 'Medium',
    width: 96,
    theme: {
      grass: '#14283f', grassAlt: '#122539', sand: '#5a6b7a',
      road: '#33343f', edge: '#37e0ff', center: '#ff5fa2',
      wall: '#2f9db5', accent: '#37e0ff', sky: '#0e1a33',
    },
    controls: [
      [320, 420], [900, 260], [1500, 320], [1950, 280],
      [2180, 520], [1980, 820], [1580, 760], [1480, 1120],
      [980, 1160], [700, 920], [340, 1020], [210, 700],
    ],
  },
  {
    id: 'ember-ridge',
    name: 'Ember Ridge',
    tagline: 'Mountain switchbacks — brake early, drift late, trust the ridge.',
    difficulty: 'Hard',
    width: 92,
    theme: {
      grass: '#3d2b18', grassAlt: '#362615', sand: '#7a5a30',
      road: '#2b2b30', edge: '#ffb347', center: '#e8e8e8',
      wall: '#a03d2a', accent: '#ff5a2a', sky: '#33160e',
    },
    controls: [
      [420, 320], [1000, 210], [1620, 360], [2040, 300],
      [2120, 620], [1700, 720], [1820, 1020], [1300, 960],
      [1220, 1220], [700, 1160], [620, 820], [260, 760],
    ],
  },
];

/** Sample a closed Catmull-Rom spline through `controls`, `perSeg` points per span. */
export function sampleCenterline(controls, perSeg = 14) {
  const pts = [];
  const n = controls.length;
  for (let i = 0; i < n; i++) {
    const p0 = controls[(i - 1 + n) % n];
    const p1 = controls[i];
    const p2 = controls[(i + 1) % n];
    const p3 = controls[(i + 2) % n];
    for (let j = 0; j < perSeg; j++) {
      const t = j / perSeg;
      const t2 = t * t;
      const t3 = t2 * t;
      pts.push([
        0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
      ]);
    }
  }
  return pts;
}

/** Build a ready-to-race track object: sampled points, cumulative lengths, bounds. */
export function buildTrack(def) {
  const points = sampleCenterline(def.controls, 14);
  const n = points.length;
  const cum = [0];
  let length = 0;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    length += Math.hypot(b[0] - a[0], b[1] - a[1]);
    cum.push(length);
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of points) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  return {
    def, points, cum, length, count: n,
    bounds: { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY },
    startIndex: 0,
  };
}

/** Index of the centerline point nearest to (x, y); search starts at `hint` and walks outwards. */
export function nearestPointIndex(track, x, y, hint = 0) {
  const pts = track.points;
  const n = pts.length;
  let best = hint;
  let bestD = Infinity;
  // Coarse sweep every 4th point, then refine around the winner.
  for (let i = 0; i < n; i += 4) {
    const dx = pts[i][0] - x;
    const dy = pts[i][1] - y;
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = i; }
  }
  for (let k = -4; k <= 4; k++) {
    const i = (best + k + n) % n;
    const dx = pts[i][0] - x;
    const dy = pts[i][1] - y;
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = i; }
  }
  return { index: best, dist: Math.sqrt(bestD) };
}

/** Heading (radians) of the centerline at sample `i`, looking `ahead` samples forward. */
export function headingAt(track, i, ahead = 4) {
  const pts = track.points;
  const n = pts.length;
  const a = pts[((i % n) + n) % n];
  const b = pts[((i + ahead) % n + n) % n];
  return Math.atan2(b[1] - a[1], b[0] - a[0]);
}

/** How sharply the road bends `ahead` samples past `i` (0 = straight, ~1 = hairpin). */
export function curvatureAhead(track, i, ahead = 10) {
  const h0 = headingAt(track, i, 2);
  const h1 = headingAt(track, i + ahead, 2);
  let d = h1 - h0;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d);
}

/** Signed advance in sample steps from `from` to `to` along the loop (handles wrap). */
export function indexAdvance(from, to, n) {
  let d = to - from;
  if (d > n / 2) d -= n;
  if (d < -n / 2) d += n;
  return d;
}
