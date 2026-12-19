// Rose bush skeletons (canes, thorns, leaf sprays + bloom sites) and tree generators.
import { MeshBuilder, v3, tube } from './mesh.mjs';
import { mulberry32, lerp, smooth, clamp } from '../../js/noise.js';

const D = Math.PI / 180;

// A pinnate leaf spray drawn in the leaf texture: stem at u=0 running along +X, width across Z.
function leafSpray(M, o, yaw, pitch, len, wid, bend, tone, grid, rng) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  M.grid(grid[0], grid[1], (u, v) => {
    const x = u * len, z = (v - .5) * wid;
    const y = -bend * u * u * len + .22 * Math.abs(v - .5) * wid * (1 - u * .4) + .01 * Math.sin(u * 9 + z * 20);
    // pitch about Z, then yaw about Y
    const px = x * cp - y * sp, py = x * sp + y * cp;
    const X = o[0] + px * cy - z * sy, Z = o[2] + px * sy + z * cy;
    const ao = lerp(.55, 1, u) * tone;
    return { p: [X, o[1] + py, Z], uv: [u, v], c: [ao, ao, ao] };
  });
}

export function genBushSkeleton(seed) {
  const rng = mulberry32(seed * 7919 + 17);
  const H = lerp(.9, 1.45, rng()), spread = lerp(.35, .6, rng());
  const canes = [], blooms = [];
  const K = 8 + Math.floor(rng() * 3);
  for (let k = 0; k < K; k++) {
    const a = k / K * Math.PI * 2 + (rng() - .5) * .7;
    const lean = k === 0 ? .05 : lerp(.25, 1, rng());
    const h = H * (k === 0 ? 1 : lerp(.55, .98, rng()));
    const ex = Math.cos(a) * spread * lean, ez = Math.sin(a) * spread * lean;
    const pts = []; const N = 9;
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      pts.push([ex * Math.pow(t, 1.5) + (rng() - .5) * .012, h * (1 - Math.pow(1 - t, 1.8)), ez * Math.pow(t, 1.5) + (rng() - .5) * .012]);
    }
    canes.push({ pts, r0: lerp(.011, .015, rng()), a });
    const tip = pts[N], tan = v3.norm(v3.sub(pts[N], pts[N - 1]));
    blooms.push({ p: tip, d: v3.norm(v3.add(v3.mul(tan, 1), [Math.cos(a) * .35, .3, Math.sin(a) * .35])), s: lerp(.8, 1.15, rng()) });
    // side shoots carry more blooms
    const shoots = k === 0 ? 1 : (rng() < .7 ? 1 : 2);
    for (let q = 0; q < shoots; q++) {
      const at = Math.round(lerp(.55, .82, rng()) * N), b = pts[at], da = a + (rng() - .5) * 1.6;
      const len = lerp(.16, .3, rng()), sp = [];
      for (let i = 0; i <= 4; i++) { const t = i / 4; sp.push([b[0] + Math.cos(da) * len * t, b[1] + len * (.5 * t + .5 * Math.sin(t * 1.4)), b[2] + Math.sin(da) * len * t]); }
      canes.push({ pts: sp, r0: .0055, a: da, shoot: true });
      const t2 = v3.norm(v3.sub(sp[4], sp[3]));
      blooms.push({ p: sp[4], d: v3.norm(v3.add(t2, [Math.cos(da) * .25, .55, Math.sin(da) * .25])), s: lerp(.65, 1.0, rng()) });
    }
  }
  return { rng, H, spread, canes, blooms };
}

// lod: 'hi' | 'mid' | 'lo'
export function genBush(skel, lod, seed) {
  const rng = mulberry32(seed * 31 + 7), M = new MeshBuilder(), S = new MeshBuilder();
  const seg = lod === 'hi' ? 6 : lod === 'mid' ? 4 : 3;
  const col = [.34, .3, .2];
  if (lod !== 'lo') {
    for (const c of skel.canes) {
      const n = c.pts.length; const radii = c.pts.map((_, i) => c.r0 * (1 - .8 * i / (n - 1)));
      tube(M, lod === 'mid' && n > 6 ? c.pts.filter((_, i) => i % 2 === 0 || i === n - 1) : c.pts, lod === 'mid' && n > 6 ? radii.filter((_, i) => i % 2 === 0 || i === n - 1) : radii, seg, col, 1);
      if (lod === 'hi' && !c.shoot) { // thorns
        for (let i = 2; i < n - 1; i += 1) if (rng() < .85) {
          const p = c.pts[i], a = rng() * Math.PI * 2, th = .012 + rng() * .01;
          M.grid(3, 1, (u, v) => { const ang = u * Math.PI * 2; const rr = (1 - v) * .0035; return { p: [p[0] + Math.cos(a) * (c.r0 * .8) * 1 + Math.cos(ang) * rr + Math.cos(a) * th * v * 1.2, p[1] + Math.sin(ang) * rr - th * v * .35, p[2] + Math.sin(a) * (c.r0 * .8) + Math.sin(a) * th * v * 1.2 + Math.cos(ang) * rr * .3], uv: [u, v], c: [.5, .22, .16] }; });
        }
      }
    }
  }
  // leaf sprays along canes
  const cfg = { hi: { per: 1.7, len: [.12, .19], grid: [2, 3] }, mid: { per: 1.0, len: [.14, .22], grid: [1, 2] }, lo: { per: 0, len: [.3, .42], grid: [1, 1] } }[lod];
  if (lod === 'lo') {
    for (let i = 0; i < 16; i++) {
      const a = rng() * Math.PI * 2, r = rng() * skel.spread * .8, y = lerp(.15, skel.H * .95, rng());
      const len = lerp(.3, .46, rng()); leafSpray(M, [Math.cos(a) * r * .5, y, Math.sin(a) * r * .5], a + (rng() - .5), (rng() - .3) * .7, len, len * .7, .25, 1.0, cfg.grid, rng);
    }
  } else {
    for (const c of skel.canes) {
      const n = c.pts.length;
      for (let i = 1; i < n; i++) {
        const cnt = Math.round(cfg.per * (c.shoot ? .8 : 1) * (.6 + rng() * .8));
        for (let q = 0; q < cnt; q++) {
          const p = c.pts[i], len = lerp(cfg.len[0], cfg.len[1], rng()), tone = lerp(.82, 1.1, rng());
          leafSpray(M, p, c.a + (rng() - .5) * 2.4 + (q ? Math.PI : 0), lerp(.05, .75, rng()) * (rng() < .25 ? -.6 : 1), len, len * .72, lerp(.1, .5, rng()), tone, cfg.grid, rng);
        }
      }
    }
  }
  return M;
}

// ---------------------------------------------------------------------- trees
const KINDS = {
  oak:   { H: 7.2, trunk: 2.1, r: .34, forks: 6, depth: 3, cardSize: [1.7, 2.6], cardsPerTip: 7, spread: 1.0, bark: 'oak', tint: [.92, 1, .8], tipScale: 1.0 },
  birch: { H: 6.6, trunk: 3.4, r: .12, forks: 5, depth: 3, cardSize: [.9, 1.5], cardsPerTip: 7, spread: .75, bark: 'birch', tint: [1.05, 1.08, .8], droop: .5, tipScale: .9 },
  yew:   { H: 5.0, trunk: 1.0, r: .22, forks: 9, depth: 2, cardSize: [1.1, 1.7], cardsPerTip: 8, spread: .55, bark: 'oak', tint: [.7, .85, .75], upright: true, tipScale: 1 },
  maple: { H: 6.2, trunk: 1.8, r: .26, forks: 7, depth: 3, cardSize: [1.5, 2.3], cardsPerTip: 7, spread: .95, bark: 'oak', tint: [1.0, .9, .65], tipScale: 1 },
};
export const TREE_KINDS = Object.keys(KINDS);

export function genTree(kind, lod, seed) {
  const K = KINDS[kind], rng = mulberry32(seed * 977 + kind.length * 53 + 3);
  const B = new MeshBuilder(), F = new MeshBuilder();
  const hi = lod === 'hi', seg = hi ? 7 : 4;
  const tips = [];
  function branch(o, dir, len, rad, depth) {
    const pts = [], radii = []; const N = hi ? 6 : 4; let p = o.slice(), d = dir.slice();
    for (let i = 0; i <= N; i++) {
      pts.push(p.slice()); radii.push(rad * (1 - .62 * i / N) * (depth === 0 ? (1 + .35 * Math.pow(1 - i / N, 3)) : 1));
      const wob = [(rng() - .5) * .28, (rng() - .5) * .12 + (K.droop ? -K.droop * .05 : .03), (rng() - .5) * .28];
      d = v3.norm(v3.add(d, wob)); p = v3.add(p, v3.mul(d, len / N));
    }
    tube(B, pts, radii, depth === 0 ? seg + 2 : seg, [1, 1, 1], len / .9);
    if (depth >= K.depth) { tips.push({ p: pts[N], d, depth }); return; }
    const forks = depth === 0 ? K.forks : 2 + (rng() < .6 ? 1 : 0) + (hi ? 1 : 0);
    for (let f = 0; f < forks; f++) {
      const at = depth === 0 ? lerp(.62, 1.0, f / forks) : lerp(.35, .9, rng());
      const idx = Math.min(N, Math.round(at * N)), a = rng() * Math.PI * 2 + f * 2.4;
      const up = K.upright ? lerp(.8, 1.4, rng()) : lerp(.15, .85, rng()) * (depth === 0 ? 1 : .6) - (K.droop ? K.droop * .35 : 0);
      const nd = v3.norm([Math.cos(a) * (1.1 * K.spread), up, Math.sin(a) * (1.1 * K.spread)]);
      branch(pts[idx], v3.norm(v3.add(nd, v3.mul(d, .3))), len * lerp(.55, .8, rng()) * (depth === 0 ? 1.1 : 1), radii[idx] * .62, depth + 1);
    }
    if (depth === 0 && !K.upright) tips.push({ p: pts[N], d, depth });
  }
  branch([0, 0, 0], [(rng() - .5) * .06, 1, (rng() - .5) * .06], K.trunk + K.H * .32, K.r, 0);
  // canopy cards at tips and along terminal branches
  const centre = tips.reduce((a, t) => v3.add(a, t.p), [0, 0, 0]).map(v => v / Math.max(1, tips.length));
  const nPer = hi ? K.cardsPerTip : Math.max(2, Math.round(K.cardsPerTip * .38));
  const sizeBoost = hi ? 1 : 1.35;
  for (const t of tips) for (let c = 0; c < nPer; c++) {
    const rr = K.spread * .55 * (.4 + rng()), a = rng() * Math.PI * 2, el = (rng() - .35) * 1.2;
    const cx = t.p[0] + Math.cos(a) * Math.cos(el) * rr, cy = t.p[1] + Math.sin(el) * rr * .8 + .15, cz = t.p[2] + Math.sin(a) * Math.cos(el) * rr;
    const size = lerp(K.cardSize[0], K.cardSize[1], rng()) * sizeBoost * K.tipScale;
    const yaw = rng() * Math.PI * 2, tilt = (rng() - .5) * 1.5 + (K.droop ? .3 : 0), roll = rng() * Math.PI * 2;
    // orient quad: normal roughly random with bias toward sky so leaves catch light
    const nrm = v3.norm([Math.cos(yaw) * Math.cos(tilt) * .8, Math.abs(Math.sin(tilt)) * .9 + .5, Math.sin(yaw) * Math.cos(tilt) * .8]);
    const ax = v3.norm(v3.cross(nrm, [Math.cos(roll), .01, Math.sin(roll)])), ay = v3.cross(nrm, ax);
    const dist = Math.hypot(cx - centre[0], (cy - centre[1]) * .8, cz - centre[2]);
    const shade = lerp(1.0, .5, smooth(.2, 1, 1 - clamp(dist / (K.H * .5), 0, 1))) * lerp(.85, 1.1, rng());
    const tone = [shade * K.tint[0], shade * K.tint[1], shade * K.tint[2]];
    F.grid(1, 1, (u, v) => ({ p: [cx + (ax[0] * (u - .5) + ay[0] * (v - .5)) * size, cy + (ax[1] * (u - .5) + ay[1] * (v - .5)) * size, cz + (ax[2] * (u - .5) + ay[2] * (v - .5)) * size], uv: [u, v], c: tone }), rng() < .5);
  }
  return { trunk: B, foliage: F, kind, tips: tips.length };
}
