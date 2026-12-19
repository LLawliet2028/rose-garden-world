// Procedural rose generator. Each petal is its own parametric sheet: cupped/wrapped across its width,
// curved along its length (centerline integrated from a tilt profile), with a rolled lip, wavy irregular
// margin, a tip notch and low-frequency folds. Output is later baked to GLB (hero / mid / low LODs).
import { MeshBuilder, v3, tube } from './mesh.mjs';
import { mulberry32, vnoise, smooth, lerp, clamp } from '../../js/noise.js';

const D = Math.PI / 180;
export const STAGES = {
  //          open  petals(hi/mid)  height-of-bloom
  bud:  { open: .08, hi: 20, mid: 9,  radius: .030 },
  semi: { open: .45, hi: 26, mid: 12, radius: .047 },
  open: { open: .78, hi: 32, mid: 15, radius: .060 },
  full: { open: 1.0, hi: 36, mid: 17, radius: .070 },
};

function petal(M, P, rng, grid) {
  const { az, r0, h0, L, Wp, a0, a1, q, curl, wrap, ruffle, seed, aoBase, aoTip, tint, flipU } = P;
  const nu = grid[0], nv = grid[1];
  // integrate centerline (radial distance, height) from the tilt profile
  const cl = [[r0, h0]]; let r = r0, h = h0;
  const steps = 24, seg = L / steps;
  for (let k = 0; k < steps; k++) {
    const s = (k + .5) / steps;
    const ang = a0 + (a1 - a0) * Math.pow(s, q) + curl * Math.pow(smooth(.62, 1, s), 1.6);
    r += seg * Math.sin(ang); h += seg * Math.cos(ang); cl.push([r, h]);
  }
  const sample = s => { const f = clamp(s, 0, 1) * steps, i = Math.min(steps - 1, Math.floor(f)), t = f - i; return [lerp(cl[i][0], cl[i + 1][0], t), lerp(cl[i][1], cl[i + 1][1], t)]; };
  const ca = Math.cos(az), sa = Math.sin(az);
  M.grid(nu, nv, (u, v) => {
    const t = u * 2 - 1, s = v;
    const base = smooth(0, .38, s), tipRound = Math.sqrt(Math.max(0, 1 - Math.pow(Math.max(0, (s - .6) / .4), 2.3)));
    const hw = Wp * (.2 + .8 * base) * tipRound;
    // irregular margin: shorten the tip unevenly, small central notch
    const edge = vnoise(t * 2.6 + seed, seed * .3, 5) - .5, notch = Math.exp(-Math.pow(t / .2, 2)) * .045;
    const sEff = s * (1 + (-Math.abs(edge) * .11 - notch) * smooth(.72, 1, s));
    const [rc, hc] = sample(sEff);
    const rho = Math.max(rc, .006) / Math.max(wrap, .03);
    const phi = (t * hw) / rho;
    let lat = rho * Math.sin(phi), rad = rc - rho * (1 - Math.cos(phi));
    // wavy margin + gentle folds
    const margin = smooth(.55, 1, s), ruf = ruffle * Math.sin(t * 5.2 + seed * 2.1 + s * 3) * Math.pow(margin, 1.6);
    const fold = .0035 * (vnoise(s * 4 + seed, t * 2.2 + seed, 9) - .5) * 2 + .004 * (vnoise(t * 7 + seed, s * 3, 11) - .5) * Math.pow(margin, 2);
    const dir = Math.sign(a1 + curl * .6) || 1;
    rad += (ruf + fold) * dir; const hh = hc + (ruf * .4);
    const X = ca * rad - sa * lat, Z = sa * rad + ca * lat;
    const ao = lerp(aoBase, aoTip, Math.pow(s, .8)) * (1 - .05 * Math.abs(t));
    const var1 = .94 + rng() * .0001 + .08 * (vnoise(s * 3 + seed, t + seed, 3) - .5);
    const edgeTone = 1 + .06 * smooth(.85, 1, s);
    return {
      p: [X, hh, Z], uv: [flipU ? 1 - u : u, v],
      c: [ao * var1 * tint[0] * edgeTone, ao * var1 * tint[1], ao * var1 * tint[2]]
    };
  });
}

function sepals(M, rng, R, grid) {
  for (let k = 0; k < 5; k++) {
    const az = k / 5 * Math.PI * 2 + rng() * .3, ca = Math.cos(az), sa = Math.sin(az);
    const len = R * (.6 + rng() * .2), w = R * .17, droop = 55 * D + rng() * 25 * D;
    M.grid(grid[0], grid[1], (u, v) => {
      const t = u * 2 - 1, s = v, hw = w * Math.sin(Math.PI * Math.pow(s, .6)) * (1 - .25 * s);
      // feathery edge on two of five sepals
      const feather = (k % 2 === 0 ? .35 : 0) * Math.sin(s * 22 + k) * Math.abs(t) * hw * smooth(.2, 1, s);
      const ang = droop * (.4 + s * .9); const rr = .012 + len * s * Math.sin(ang * .8 + .35), hy = -.012 + len * s * (.15 - .75 * Math.sin(ang * .5) * s);
      const lat = t * (hw + feather);
      return { p: [ca * rr - sa * lat, hy + Math.abs(t) * hw * .3, sa * rr + ca * lat], uv: [u, v], c: [.55 + .1 * s, .85, .55] };
    });
  }
}

// kind: 'bud' | 'semi' | 'open' | 'full'; lod: 'hi' | 'mid'
export function genRose(kind, lod, seed) {
  const st = STAGES[kind], rng = mulberry32(seed * 9973 + kind.length * 131);
  const count = Math.round(st[lod] * (.93 + rng() * .14));
  const grid = lod === 'hi' ? [8, 9] : [3, 4];
  const R = st.radius, open = st.open;
  const M = new MeshBuilder();
  const golden = 137.508 * D;
  // receptacle (hip) + stem stub
  const hip = []; for (let i = 0; i <= 6; i++) { const a = i / 6 * Math.PI; hip.push([Math.sin(a) * R * .27 * (1 + .25 * Math.sin(a * 2)), -R * .26 - Math.cos(a) * R * .3, 0]); }
  const ringN = lod === 'hi' ? 10 : 5;
  M.grid(ringN, 6, (u, v) => { const a = u * Math.PI * 2, p = hip[Math.round(v * 6)]; return { p: [Math.cos(a) * p[0], p[1], Math.sin(a) * p[0]], uv: [u, v], c: [.35, .55, .25] }; });
  sepals(M, rng, R, lod === 'hi' ? [4, 6] : [2, 3]);
  // petals
  for (let i = 0; i < count; i++) {
    const o = count === 1 ? 1 : i / (count - 1);                // 0 inner .. 1 outer
    const az = i * golden + (rng() - .5) * .18;
    const inner = Math.pow(1 - o, 1.4);
    const L = R * (.4 + .62 * Math.pow(o, .75)) * (.94 + rng() * .12);
    const Wp = R * (.24 + .5 * Math.pow(o, .6)) * (.92 + rng() * .16);
    const r0 = R * (.035 + .26 * Math.pow(o, 1.1)), h0 = -R * (.02 + .16 * o) + R * .05 * (1 - o);
    const a0 = (3 + 34 * Math.pow(o, 1.2)) * D * (.3 + .7 * open) + (rng() - .5) * 4 * D;
    const a1 = a0 + open * (4 + 36 * o) * D + (1 - open) * 2 * D;
    const curl = open * (o > .5 ? (10 + 55 * (o - .5)) * D : -14 * D) * (.8 + rng() * .4) * (kind === 'full' && o > .8 ? 1.15 : 1);
    const wrap = lerp(1.0, .38, Math.pow(o, .8)) * (1 - .32 * open * Math.pow(o, .8)) + (rng() - .5) * .05;
    const ruffle = R * (.012 + .075 * o * open) * (.7 + rng() * .6);
    petal(M, {
      az, r0, h0, L, Wp, a0, a1, q: lerp(1.5, .85, o), curl, wrap, ruffle, seed: rng() * 40 + i,
      aoBase: lerp(.22, .62, o) * (1 - .12 * (1 - open)), aoTip: lerp(.62, 1.0, Math.pow(o, .6)),
      tint: [1, lerp(.92, 1, o), lerp(.94, 1, o)], flipU: rng() < .5
    }, rng, grid);
  }
  return M;
}

// A tiny faceted bloom for distant instancing: a lumpy bowl with baked tonal gradient (~28 tris).
export function genRoseLow(seed) {
  const rng = mulberry32(seed + 5), M = new MeshBuilder(), R = .06;
  M.grid(6, 3, (u, v) => {
    const a = u * Math.PI * 2, rr = R * Math.sin(v * Math.PI * .5) * (1 + .12 * Math.sin(a * 3 + seed)), y = R * .55 * (1 - Math.cos(v * Math.PI * .5)) * (1 + .25 * (rng() - .5));
    const sh = .45 + .55 * v;
    return { p: [Math.cos(a) * rr, y - R * .15, Math.sin(a) * rr], uv: [u, v], c: [sh, sh * .96, sh * .96] };
  });
  return M;
}
