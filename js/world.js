// World layout + analytic terrain. Everything (terrain mesh, planting, collision, walking) samples these functions
// so the garden stays spatially coherent.
import * as THREE from 'three';
import { WORLD, PATH_POINTS, TUNNEL, QUALITY, SEED } from './config.js';
import { mulberry32, fbm, vnoise, smooth, lerp, clamp } from './noise.js';
import { highlandHeight, trailInfluence, trailDist, trailNearest, CIRCLES, CASTLE } from './highlandmap.js';

export const curve = new THREE.CatmullRomCurve3(PATH_POINTS.map(p => new THREE.Vector3(p[0], 0, p[1])), false, 'centripetal', .5);
const SAMPLES = 520;
export const pathPts = curve.getSpacedPoints(SAMPLES);
export const pathLen = curve.getLength();
const cell = 4, grid = new Map();
const key = (i, j) => i * 4096 + j;
for (let i = 0; i < pathPts.length - 1; i++) {
  const a = pathPts[i], b = pathPts[i + 1];
  const minI = Math.floor((Math.min(a.x, b.x) - 8) / cell), maxI = Math.floor((Math.max(a.x, b.x) + 8) / cell);
  const minJ = Math.floor((Math.min(a.z, b.z) - 8) / cell), maxJ = Math.floor((Math.max(a.z, b.z) + 8) / cell);
  for (let ci = minI; ci <= maxI; ci++) for (let cj = minJ; cj <= maxJ; cj++) { const k = key(ci + 100, cj + 100); (grid.get(k) || grid.set(k, []).get(k)).push(i); }
}
// nearest point on the path: returns {d, s (arc length), x, z}
const _r = { d: 99, s: 0, x: 0, z: 0 };
export function nearestPath(x, z) {
  const list = grid.get(key(Math.floor(x / cell) + 100, Math.floor(z / cell) + 100));
  _r.d = 99;
  if (!list) return _r;
  for (const i of list) {
    const a = pathPts[i], b = pathPts[i + 1], dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz || 1;
    const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / l2, 0, 1), px = a.x + dx * t, pz = a.z + dz * t, d = Math.hypot(x - px, z - pz);
    if (d < _r.d) { _r.d = d; _r.s = (i + t) / SAMPLES * pathLen; _r.x = px; _r.z = pz; }
  }
  return _r;
}
export const pathAt = s => curve.getPointAt(clamp(s / pathLen, 0, 1));
export const pathTangent = s => curve.getTangentAt(clamp(s / pathLen, 0, 1));

// --- boundary (superellipse). d<1 inside.
export const boundary = (x, z) => Math.pow(Math.pow(Math.abs((x - WORLD.cx) / WORLD.a), 4) + Math.pow(Math.abs((z - WORLD.cz) / WORLD.b), 4), .25);

// --- pond outline: noisy radius so the shore is organic
const P = WORLD.pond;
export const pondRadiusAt = ang => P.r * (1 + .2 * Math.sin(ang * 2 + 1.1) + .12 * Math.sin(ang * 3 + 4.2) + .06 * Math.sin(ang * 5 + .3));
export function pondField(x, z) { const dx = x - P.x, dz = (z - P.z) * 1.15, r = Math.hypot(dx, dz); return r / pondRadiusAt(Math.atan2(dz, dx)); } // <1 inside water

// --- beds: organic blobs of planting
export const BEDS = [
  { x: -9.5, z: 22.5, rx: 6, rz: 5, rot: .3 }, { x: 7.8, z: 20.5, rx: 6.5, rz: 4.4, rot: -.2 },
  { x: -10.5, z: 7, rx: 5.4, rz: 6.5, rot: .1 }, { x: 8.3, z: 8.2, rx: 5.6, rz: 4.5, rot: .4 },
  { x: -2.5, z: -14.5, rx: 2.4, rz: 9, rot: .05 }, { x: 11.2, z: -14, rx: 3, rz: 9.5, rot: -.08 },
  { x: -5.6, z: -3.5, rx: 3.2, rz: 3, rot: 0 }, { x: 6.8, z: -33.6, rx: 4.5, rz: 3.6, rot: .5 },
  { x: 13.5, z: -27, rx: 3.8, rz: 3.2, rot: -.4 }, { x: -3, z: 28.5, rx: 3.4, rz: 2.6, rot: 0 }, { x: 4.5, z: 28.5, rx: 3, rz: 2.4, rot: 0 },
];
export function bedMask(x, z) {          // 0..1, noisy edge
  let m = 0;
  for (const b of BEDS) {
    const c = Math.cos(b.rot), s = Math.sin(b.rot), dx = x - b.x, dz = z - b.z;
    const u = (dx * c + dz * s) / b.rx, v = (-dx * s + dz * c) / b.rz;
    const r = Math.hypot(u, v) * (1 + .22 * (vnoise(x * .35, z * .35, 4) - .5));
    m = Math.max(m, 1 - smooth(.78, 1.0, r));
  }
  return m;
}

// --- terrain height
const hubBase = (() => { const a = fbm(WORLD.clearing.x * .028, WORLD.clearing.z * .028, 3, 1) - .5; return a * 1.4; })();
export function baseHeight(x, z) {
  const n = (fbm(x * .028 + 7, z * .028 - 3, 4, 1) - .5) * 2.4 + (fbm(x * .11, z * .11, 3, 2) - .5) * .35;
  // gentle swell toward the north + hills that hide the boundary
  const bd = boundary(x, z), far = smooth(1.12, 1.32, bd), hills = lerp(smooth(.76, 1.04, bd) * (5.5 + 4 * fbm(x * .05, z * .05, 3, 5)), 4.2, far);
  return n * (1 - far) + hills + smooth(-5, -50, z) * 1.6 * (1 - far);
}
export function groundHeight(x, z) {
  const hw = smooth(1.0, 1.28, boundary(x, z));          // beyond the garden's rim the Highland takes over
  let h = hw >= 1 ? highlandHeight(x, z) : gardenHeight(x, z);
  if (hw > 0 && hw < 1) h = lerp(h, highlandHeight(x, z), hw);
  if (z < -38) { const t = trailInfluence(x, z); if (t.w > 0) h = lerp(h, t.y, t.w); }   // the climb: a cut, graded trail
  return h;
}
function gardenHeight(x, z) {
  let h = baseHeight(x, z);
  const np = nearestPath(x, z);
  const pw = np.d < 90 ? 1 - smooth(2.2, 8, np.d) : 0;
  const ph = (() => { const q = nearestPathHeightRaw(np.x, np.z); return q; })();
  h = lerp(h, h * .35 + ph * .65, pw * .85);                      // quieter ground beside the path
  // clearing: flat lawn with soft rim
  const C = WORLD.clearing, cr = Math.hypot(x - C.x, z - C.z), cw = 1 - smooth(C.r * .7, C.r + 5, cr);
  h = lerp(h, CLEARING_Y, cw);
  // pond: level shore + basin
  const pf = pondField(x, z), shoreW = 1 - smooth(1.0, 1.9, pf);
  h = lerp(h, POND_Y + .16, shoreW);
  { // basin: the bank falls away below the waterline over ~1 m, then a gently dished, slightly rippled bed
    const inside = 1 - smooth(.72, 1.0, pf), bedY = POND_Y - (.46 + .5 * (1 - smooth(0, .85, pf))) + (vnoise(x * 1.9, z * 1.9) - .5) * .05;
    if (pf < 1.02) h = lerp(h, bedY, inside);
  }
  // entrance plateau
  h = lerp(h, ENTRY_Y, 1 - smooth(34, 40, z + 0));
  return h;
}
function nearestPathHeightRaw(x, z) { return baseHeight(x, z) * .5; }
export const CLEARING_Y = hubBase * .6 + .1;
export const POND_Y = baseHeight(WORLD.pond.x, WORLD.pond.z) * .4 - .15;
export const ENTRY_Y = 0;
export const WATER_Y = POND_Y;

// --- colliders (circles) in a spatial hash
const COL = [], colGrid = new Map(), cc = 3;
export function addCollider(x, z, r, tag) {
  COL.push({ x, z, r, tag });
  const i0 = Math.floor((x - r) / cc), i1 = Math.floor((x + r) / cc), j0 = Math.floor((z - r) / cc), j1 = Math.floor((z + r) / cc);
  for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const k = key(i + 100, j + 100); (colGrid.get(k) || colGrid.set(k, []).get(k)).push(COL.length - 1); }
}
export function resolveCollisions(pos, radius = .32) {
  // circles
  for (let pass = 0; pass < 2; pass++) {
    const i0 = Math.floor((pos.x - 1.5) / cc), i1 = Math.floor((pos.x + 1.5) / cc), j0 = Math.floor((pos.z - 1.5) / cc), j1 = Math.floor((pos.z + 1.5) / cc);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const l = colGrid.get(key(i + 100, j + 100)); if (!l) continue;
      for (const id of l) { const c = COL[id], dx = pos.x - c.x, dz = pos.z - c.z, d = Math.hypot(dx, dz), m = c.r + radius; if (d < m) { const k = d > 1e-4 ? (m - d) / d : 0; if (d > 1e-4) { pos.x += dx * k; pos.z += dz * k; } else pos.x += m; } }
    }
  }
  // pond water (walk on the shore only)
  const pf = pondField(pos.x, pos.z); if (pf < 1.0) { const dx = pos.x - WORLD.pond.x, dz = pos.z - WORLD.pond.z, l = Math.hypot(dx, dz) || 1, k = 1.02 / Math.max(pf, .05); pos.x = WORLD.pond.x + dx * k * 1; pos.z = WORLD.pond.z + dz * k * 1; if (pondField(pos.x, pos.z) < 1) { pos.x = WORLD.pond.x + dx / l * (WORLD.pond.r * 1.5); pos.z = WORLD.pond.z + dz / l * (WORLD.pond.r * 1.5); } }
  // outer boundary: slide along the superellipse
  const bd = boundary(pos.x, pos.z), lim = .9;
  if (bd > lim && ROAM.on && pos.z < -40) {      // after a flight: walk anywhere on dry land
    pos.x = Math.min(1450, Math.max(-1450, pos.x)); pos.z = Math.min(-45, Math.max(-3600, pos.z));
    { const ex = (pos.x - CASTLE.x) / CASTLE.ax, ez = (pos.z - CASTLE.z) / CASTLE.az, e = Math.hypot(ex, ez); if (e < 1.12 && e > 1e-4) { pos.x = CASTLE.x + ex / e * 1.12 * CASTLE.ax; pos.z = CASTLE.z + ez / e * 1.12 * CASTLE.az; } }      // the castle's rock is not for walking through
    const k = Math.min(CIRCLES.length - 1, Math.max(0, Math.round((-pos.z - 490) / 45) + 1));
    for (let i = Math.max(0, k - 3); i <= Math.min(CIRCLES.length - 1, k + 3); i++) { const c = CIRCLES[i], dx = pos.x - c.x, dz = pos.z - c.z, d = Math.hypot(dx, dz), lim2 = c.r * 1.05; if (d < lim2 && d > 1e-3) { pos.x = c.x + dx / d * lim2; pos.z = c.z + dz / d * lim2; } }
  } else if (bd > lim) {
    const n = pos.z < -40 ? trailNearest(pos.x, pos.z) : null;
    if (n && n.d < 16) {            // the climb leaves the garden: roam a corridor around the trail, but keep out of the loch
      if (n.d > 15) { const k = 15 / n.d; pos.x = n.x + (pos.x - n.x) * k; pos.z = n.z + (pos.z - n.z) * k; }
      const c = CIRCLES[0], dx = pos.x - c.x, dz = pos.z - c.z, d = Math.hypot(dx, dz), lim2 = c.r * 1.045;
      if (d < lim2) { pos.x = c.x + dx / d * lim2; pos.z = c.z + dz / d * lim2; }
    } else { const k = lim / bd; pos.x = WORLD.cx + (pos.x - WORLD.cx) * k; pos.z = WORLD.cz + (pos.z - WORLD.cz) * k; }
  }
  // entrance wall (south): impassable except through the gate gap
  const wz = WORLD.gateZ + 1.1; if (pos.z > wz - radius && Math.abs(pos.x) > 1.55) pos.z = Math.min(pos.z, wz - radius);
  pos.z = Math.min(pos.z, wz + 4);
  return pos;
}
export const ROAM = { on: false };   // set once the player has landed away from the trail
export const colliderCount = () => COL.length;

// --- scattering helper: jittered Poisson-ish sampling with rejection
export function scatter(count, rng, region, minDist, accept, tries = 40) {
  const pts = [], cs = Math.max(.4, minDist), g = new Map();
  const gk = (x, z) => Math.floor(x / cs) * 9973 + Math.floor(z / cs);
  let attempts = 0;
  while (pts.length < count && attempts++ < count * tries) {
    const x = lerp(region.x0, region.x1, rng()), z = lerp(region.z0, region.z1, rng());
    if (!accept(x, z) || (z < -40 && trailDist(x, z) < 7)) continue;
    const ci = Math.floor(x / cs), cj = Math.floor(z / cs); let ok = true;
    for (let i = -1; i <= 1 && ok; i++) for (let j = -1; j <= 1 && ok; j++) { const l = g.get((ci + i) * 9973 + cj + j); if (l) for (const p of l) if ((p[0] - x) ** 2 + (p[1] - z) ** 2 < minDist * minDist) { ok = false; break; } }
    if (!ok) continue;
    pts.push([x, z]); const k = gk(x, z); (g.get(k) || g.set(k, []).get(k)).push([x, z]);
  }
  return pts;
}
export const rngFor = n => mulberry32(SEED + n * 7919);
export const tunnelRange = () => { // path arc length where the first tunnel arch sits
  let s0 = 0; for (let s = 0; s < pathLen; s += .5) { if (pathAt(s).z < -4.2) { s0 = s; break; } }
  return [s0 + 0, s0 + TUNNEL.to - TUNNEL.from + 4];
};
