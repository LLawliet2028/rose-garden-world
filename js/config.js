// Quality tiers, tunables and the garden's layout constants.
const q = new URLSearchParams(location.search);
const coarse = matchMedia('(pointer:coarse)').matches;
const mem = navigator.deviceMemory || 4, cores = navigator.hardwareConcurrency || 4;
let tier = q.get('quality') || (coarse || mem <= 3 || cores <= 4 ? 'mobile' : 'desktop');
if (!['mobile', 'desktop', 'low'].includes(tier)) tier = 'desktop';

export const QUALITY = {
  desktop: { maxDPR: 2, minDPR: .7, shadow: 2048, heroDist: 6.5, midDist: 24, heroCap: 150, bushHi: 7, bushMid: 26, grassDensity: 1, grassDist: 42, treeHi: 30, ambientStars: 5200, pondSeg: 96, texAniso: 8, bushCount: 470, msaa: true },
  mobile:  { maxDPR: 1.6, minDPR: .6, shadow: 1024, heroDist: 4.2, midDist: 14, heroCap: 60, bushHi: 4.5, bushMid: 16, grassDensity: .55, grassDist: 26, treeHi: 18, ambientStars: 3200, pondSeg: 64, texAniso: 2, bushCount: 330, msaa: true },
  low:     { maxDPR: 1, minDPR: .5, shadow: 1024, heroDist: 3, midDist: 10, heroCap: 30, bushHi: 3, bushMid: 11, grassDensity: .3, grassDist: 18, treeHi: 10, ambientStars: 1800, pondSeg: 48, texAniso: 1, bushCount: 220, msaa: false },
}[tier];
export const TIER = tier;
export const DEBUG = q.has('debug') || q.has('stats');
export const REDUCED_MOTION = matchMedia('(prefers-reduced-motion: reduce)').matches && !q.has('motion');
export const SEED = 20240214;

// World frame: +x east, -z north, y up. Entrance at the south (+z), sky clearing in the north (-z).
export const WORLD = {
  cx: 0, cz: -9, a: 38, b: 50,            // superellipse boundary (half-extents)
  eyeHeight: 1.62,
  pond: { x: -11.5, z: -30.5, r: 5.6, depth: .42 },
  clearing: { x: 8, z: -44, r: 9.5 },
  bench: { x: -5.6, z: -33.2, yaw: -1.05 },
  gateZ: 33.5,
};
// Path control points (x, z): entrance -> bends -> rose tunnel -> pond -> clearing
export const PATH_POINTS = [
  [0, 31.5], [-1.4, 25], [-5.2, 18.5], [-5, 10.5], [-.8, 3.8], [2.8, -3], [4.4, -9], [4.7, -15.5], [4.6, -22],
  [1.6, -27.5], [-4.6, -30], [-4.8, -36.2], [-.8, -41], [4.5, -43.6], [8, -44],
];
export const TUNNEL = { from: 7.5, to: 23.5 };        // path-length range in metres measured from the tunnel start
export const SKY_ANCHOR = { azimuth: 8, elevation: 61, angularHeight: 37 };  // where the portrait hangs (deg)
export const PORTRAIT_VIEW = { x: 8, z: -44 };       // intended viewing spot
