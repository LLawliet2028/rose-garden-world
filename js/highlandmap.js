// The Highland world beyond the garden, as pure functions of (x, z). No rendering in here, so the terrain mesh, the
// walking collision, the tree planting and the water-depth bake all agree about where the ground is.
//
// Layout (+x east, -z north): the garden sits at the south. A stair and trail leave its north side, climb ~40 m to a
// saddle, then descend ~250 m to the south shore of a long loch. Mountains flank the glen; the loch runs north.
import * as THREE from 'three';
import { WORLD } from './config.js';
import { vnoise, fbm, smooth, lerp, clamp } from './noise.js';

export const LOCH_Y = 0;

// ---- loch: a chain of overlapping circles along a winding centreline (cheap, smooth, easy to query)
const xc = z => 30 + 190 * Math.sin((z + 440) / 760) + 55 * Math.sin(z / 290 + .8);
export const CIRCLES = (() => {
  const c = [{ x: xc(-440), z: -440, r: 118 }];
  for (let z = -490; z > -3000; z -= 45) {
    const r0 = Math.max(175, 225 + 80 * Math.sin(z / 430 + 1.3) + 30 * Math.sin(z / 170));
    const r = r0 * lerp(.62, 1, smooth(-490, -950, z)) * lerp(.35, 1, smooth(-2950, -2500, z));
    c.push({ x: xc(z), z, r });
  }
  return c;
})();
export const LOCH_RECT = { x0: -1100, x1: 1100, z0: -3200, z1: -250 };   // area the water surface covers
export function lochField(x, z) {          // <1 inside the loch, 1 at the shoreline
  let acc = 0, best = 99;      // soft minimum: no creases where circles meet
  const n = CIRCLES.length, k = clamp(Math.round((-z - 490) / 45) + 1, 0, n - 1), lo = Math.max(0, k - 16), hi = Math.min(n - 1, k + 16);
  for (let i = lo; i <= hi; i++) { const c = CIRCLES[i], d = Math.hypot(x - c.x, z - c.z) / c.r; if (d < best) best = d; if (d < best + 1.2) acc += Math.exp(-9 * d); }
  return acc > 0 ? Math.min(best + .0, Math.max(best - .12, -Math.log(acc) / 9)) + .06 * 0 : best;
}
const ISLANDS = [{ x: xc(-1180) + 70, z: -1180, r: 85, h: 52 }, { x: xc(-1260) - 120, z: -1300, r: 38, h: 40 }, { x: xc(-1850) - 40, z: -1850, r: 60, h: 46 }];

// ---- the trail: from the garden's north clearing, up the stair, over the saddle, down to the shore
const c0 = CIRCLES[0];
export const TRAIL_POINTS = [[8, -47], [6, -60], [-1, -74], [-9, -93], [-6, -113], [4, -134], [10, -152], [24, -176], [2, -202], [-28, -225], [-36, -255], [-20, -287], [c0.x + 10, c0.z + c0.r * 1.05]];
const PROFILE = [[-47, null], [-62, 6], [-80, 15], [-100, 25], [-120, 33], [-150, 40], [-175, 38.5], [-200, 32], [-230, 22], [-260, 13], [-290, 6], [c0.z + c0.r * 1.05, 1.3]];
export const trailCurve = new THREE.CatmullRomCurve3(TRAIL_POINTS.map(p => new THREE.Vector3(p[0], 0, p[1])), false, 'centripetal', .5);
export const trailLen = trailCurve.getLength();
const TP = trailCurve.getSpacedPoints(360), TS = trailLen / 360;
export const trailAt = s => trailCurve.getPointAt(clamp(s / trailLen, 0, 1));
export const trailTangent = s => trailCurve.getTangentAt(clamp(s / trailLen, 0, 1));
function trailY(z) {
  for (let i = 1; i < PROFILE.length; i++) if (z >= PROFILE[i][0]) { const a = PROFILE[i - 1], b = PROFILE[i]; const t = smooth(a[0], b[0], z); return a[1] === null ? b[1] * t : lerp(a[1], b[1], t); }
  return PROFILE[PROFILE.length - 1][1];
}
const _t = { d: 999, s: 0, x: 0, z: 0 };
export function trailNearest(x, z) {       // nearest trail point: {d, s, x, z}
  if (z > -38) { _t.d = 999; return _t; }
  let bd = 1e9, bi = 0;
  for (let i = 0; i < TP.length; i += 1) { const p = TP[i], d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; bi = i; } }
  _t.d = Math.sqrt(bd); _t.s = bi * TS; _t.x = TP[bi].x; _t.z = TP[bi].z; return _t;
}
export const trailDist = (x, z) => trailNearest(x, z).d;
// 0..1 weight of the trail corridor at (x,z) and the height it asks for
export function trailInfluence(x, z) {
  const n = trailNearest(x, z); if (n.d > 30) return { w: 0, y: 0, d: n.d, s: n.s };
  const w = (1 - smooth(4.2, 28, n.d)) * smooth(3, 20, n.s);
  return { w, y: trailY(n.z) + (vnoise(x * .6, z * .6, 3) - .5) * .12, d: n.d, s: n.s };
}

// ---- mountains
function ridged(x, z, oct, seed) {
  let s = 0, a = .5, f = 1, n = 0;
  for (let i = 0; i < oct; i++) { const v = 1 - Math.abs(vnoise(x * f, z * f, seed + i * 13) * 2 - 1); s += a * v * v; n += a; a *= .5; f *= 2.1; }
  return s / n;
}
const bdist = (x, z) => Math.pow(Math.pow(Math.abs((x - WORLD.cx) / WORLD.a), 4) + Math.pow(Math.abs((z - WORLD.cz) / WORLD.b), 4), .25);

// absolute ground height of the Highland world (the garden blends into it near its rim; see world.groundHeight)
export const CASTLE = { x: 35, z: -3299, y: 58, base: -22, S: 6.2, ax: 187, az: 229, R: 250 };   // S = metres per model unit; ax/az = the flat rock's half-axes
export function highlandHeight(x, z) {
  const Dg = Math.max(0, bdist(x, z) - 1.15), north = smooth(-60, -260, z), ramp = smooth(0, 2.4, Dg) * north;
  const L = lochField(x, z);
  const m = ridged(x * .00105 + 3, z * .00105 - 5, 5, 31), m2 = fbm(x * .0036, z * .0036, 4, 21), m3 = fbm(x * .02 + 8, z * .02, 4, 5);
  const alpine = smooth(1.2, 5.5, L);                               // the further from the water, the higher it climbs
  const relief = 30 + 110 * m2 + 560 * Math.pow(m, 1.45) * (.28 + .72 * alpine) + 16 * (m3 - .5);
  const slopeUp = smooth(1.0, 3.2, L);                              // steep glen walls rise from the shore
  let land = 1.1 + (Math.max(L, 1) - 1) * 5 + relief * Math.pow(slopeUp, 1.35) * ramp;
  land = lerp(4.2 + (m3 - .5) * 3, land, ramp > 0 ? 1 : 0);
  // loch bed: shallow shelf, then a steep drop to the deep
  const bed = LOCH_Y - (3 + 52 * Math.pow(Math.max(0, 1 - L * L), .8)) + (vnoise(x * .02, z * .02, 9) - .5) * 4;
  let h = lerp(bed, land, smooth(.9, 1.03, L));
  for (const I of ISLANDS) { const d = Math.hypot(x - I.x, z - I.z) / I.r; if (d < 1.6) { const g = Math.exp(-d * d * 1.7), shore = I.h * g + (vnoise(x * .05, z * .05, 3) - .5) * 5 * g; h = Math.max(h, bed + shore * 1.12 - (L < 1 ? 0 : 0)); } }
  { // the castle's rock: a flat-topped promontory at the loch's far end, steep toward the water
    const dx = x - CASTLE.x, dz = z - CASTLE.z, front = smooth(-60, 60, dz);
    // a rounded rectangle matching the model's footprint; it stops short of the south wall so that wall stands out of the water
    const ux = Math.abs(dx / CASTLE.ax), uz = Math.abs(dz / CASTLE.az), de = Math.pow(Math.pow(ux, 6) + Math.pow(uz, 6), 1 / 6) / lerp(1.07, .9, front);
    if (de < 2.2) {
      const blend = lerp(.8, .09, front), w = 1 - smooth(1, 1 + blend, de);
      if (w > 0) h = lerp(h, CASTLE.y + (vnoise(x * .05, z * .05, 17) - .5) * 1.2 * (1 - w) + (vnoise(x * .3, z * .3, 3) - .5) * .25, w);
    }
  }
  return h;
}
