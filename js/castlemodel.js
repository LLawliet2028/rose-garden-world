// The castle at the loch's far end: assets/models/castle.glb (built by tools/build-castle.mjs from the supplied print-kit scan).
// One closed mesh (castle + the rock it stands on) in two LODs. There are no UVs, so colour is procedural: triplanar stone
// from model-space position, rock / grass / slate / paving chosen from height + normal, and the baked cavity value
// darkens crevices and lights the deep window reveals after sunset.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { tex } from './materials.js';
import { addHaze } from './highland.js';
import { CASTLE } from './highlandmap.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

const PARS = /* glsl */`
uniform sampler2D uCmStone; uniform float uCmGlow; uniform float uCmTime;
varying vec3 vMP; varying vec3 vMN; varying float vCav;
float h31(vec3 p){ return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
float vn3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z); }
`;
const COLOR_FS = /* glsl */`
float cmWin = 0., cmAbove = 0.;
{
  vec3 n = normalize(vMN), p = vMP;
  float nz = vn3(p * .35) * .6 + vn3(p * 1.3) * .4;
  float above = smoothstep(13.6, 14.8, p.y + (nz - .5) * 1.6);                 // built stone above the rock line
  cmAbove = above;
  float flatF = smoothstep(.72, .9, n.y);
  float roof = smoothstep(.26, .42, n.y) * (1. - smoothstep(.86, .96, n.y)) * smoothstep(16.5, 19., p.y) * above;
  float sc = mix(.45, 1.15, above);
  vec3 w = pow(abs(n), vec3(5.)); w /= (w.x + w.y + w.z);
  vec3 s = texture2D(uCmStone, p.zy * sc).rgb * w.x + texture2D(uCmStone, p.xz * sc).rgb * w.y + texture2D(uCmStone, p.xy * sc).rgb * w.z;
  float lum = dot(s, vec3(.333));
  float strata = vn3(vec3(p.x * .12, p.y * 2.2, p.z * .12)) * .6 + vn3(vec3(p.x * .5, p.y * 6., p.z * .5)) * .4;      // horizontal bedding on the cliffs
  vec3 rockC = mix(vec3(.30, .26, .21), vec3(.15, .14, .13), nz) * (.45 + lum * 1.3) * (.7 + .6 * strata);
  vec3 moss = mix(vec3(.10, .15, .045), vec3(.17, .2, .07), vn3(p * .8)) * (.75 + .6 * nz);
  rockC = mix(rockC, moss, smoothstep(.55, .85, n.y) * (1. - above) * smoothstep(.0, .35, nz + .38));      // turf on every gentle slope
  rockC = mix(rockC, vec3(.55, .53, .5) * (.5 + lum), smoothstep(.55, .35, n.y) * .18);        // pale scree streaks on the steeps
  vec3 wallC = mix(vec3(.56, .53, .48), vec3(.43, .41, .38), nz) * (.55 + lum * 1.3);
  vec3 slate = vec3(.095, .11, .14) * (.65 + lum * 1.2);
  vec3 col = mix(rockC, wallC, above);
  col = mix(col, slate, roof);
  col = mix(col, vec3(.42, .39, .35) * (.55 + lum), flatF * above * (1. - roof) * .75);        // courtyards and terraces
  float cv = clamp(vCav, 0., 1.);
  col *= mix(.34, 1.1, smoothstep(.18, .55, cv));                                              // crevices, mortar, reveals
  col *= .92 + .16 * h31(floor(p * 3.));
  diffuseColor.rgb = col;
  cmWin = (1. - smoothstep(.05, .2, cv)) * above * (1. - flatF) * (1. - roof) * step(abs(n.y), .55);
  cmWin *= .55 + .45 * step(.45, h31(floor(p * vec3(2.6, 2.2, 2.6))));                         // not every opening is lit
}
`;
const BUMP_FS = /* glsl */`
{ // fine relief the mesh doesn't carry: gradient of 3-D noise, tilted into view space (the castle is never rotated)
  vec3 q = vMP * mix(2.6, 5.5, cmAbove), e = vec3(.35, 0., 0.);
  vec3 g = vec3(vn3(q + e.xyy) - vn3(q - e.xyy), vn3(q + e.yxy) - vn3(q - e.yxy), vn3(q + e.yyx) - vn3(q - e.yyx));
  vec3 g2 = vec3(vn3(q * 3.1 + e.xyy) - vn3(q * 3.1 - e.xyy), vn3(q * 3.1 + e.yxy) - vn3(q * 3.1 - e.yxy), vn3(q * 3.1 + e.yyx) - vn3(q * 3.1 - e.yyx));
  vec3 gw = (g + g2 * .6) * mix(.85, .3, cmAbove); gw -= normalize(vMN) * dot(gw, normalize(vMN));
  normal = normalize(normal - mat3(viewMatrix) * gw);
}
`;
const EMIT_FS = /* glsl */`
{ float fl = .82 + .18 * sin(uCmTime * 1.9 + h31(floor(vMP * 2.3)) * 6.2832);
  totalEmissiveRadiance += cmWin * vec3(1., .58, .22) * uCmGlow * fl * 1.15; }
`;

let GRID = null;     // per 3 m cell: the highest structure (raw) and a climb envelope around it, for flight clearance
const cell = (a, x, z) => {
  if (!GRID) return -Infinity;
  const i = Math.round((x - GRID.x0) / GRID.cs), j = Math.round((z - GRID.z0) / GRID.cs);
  if (i < 0 || j < 0 || i >= GRID.nx || j >= GRID.nz) return -Infinity;
  const v = a[j * GRID.nx + i]; return v < -1e8 ? -Infinity : v;
};
/** the lowest height a flyer should hold over a point: every tower top minus the slope it can climb at, so it rises well before the walls (-Infinity if clear) */
export function castleTop(x, z) { return GRID ? cell(GRID.env, x, z) : -Infinity; }
/** world y of the highest structure exactly over a point (-Infinity if none) */
export function castleSurface(x, z) { return GRID ? cell(GRID.h, x, z) : -Infinity; }

export class CastleModel {
  constructor(scene, sky, tier = 'desktop') { this.scene = scene; this.sky = sky; this.tier = tier; this.U = { uCmStone: { value: null }, uCmGlow: { value: .12 }, uCmTime: { value: 0 } }; }
  async build() {
    const [gltf, stone] = await Promise.all([
      new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync('assets/models/castle.glb'),
      tex('stone_albedo', { srgb: true }),
    ]);
    this.U.uCmStone.value = stone;
    const mat = new THREE.MeshStandardMaterial({ roughness: .94, metalness: 0, envMapIntensity: .45, fog: false });
    mat.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, this.U);
      sh.vertexShader = 'attribute float _cavity;\n' + PARS.replace(/uniform[^;]*;/g, '') + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvMP = position; vMN = normal; vCav = _cavity;');
      sh.fragmentShader = PARS + sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n' + COLOR_FS).replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + BUMP_FS).replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + EMIT_FS);
      addHaze(sh, this.sky);
    };
    mat.customProgramCacheKey = () => 'castle-model-v2';
    const L = {}; gltf.scene.traverse(o => { if (o.isMesh) { o.material = mat; o.castShadow = o.receiveShadow = false; L[o.name] = o; } });
    const hi = L.castle_hi, mid = L.castle_mid, lo = L.castle_lo;
    const S = CASTLE.S;
    const lod = new THREE.LOD(); lod.position.set(CASTLE.x, CASTLE.base, CASTLE.z); lod.scale.setScalar(S);
    for (const m of [hi, mid, lo]) m.removeFromParent();
    if (this.tier === 'desktop') { lod.addLevel(hi, 0); lod.addLevel(mid, 900); lod.addLevel(lo, 2000); }       // 300k / 90k / 30k triangles
    else { lod.addLevel(mid, 0); lod.addLevel(lo, 650); }
    lod.updateMatrixWorld(true);
    this.root = lod; this.scene.add(lod);
    // flight clearance grid from the high LOD's vertices
    const pa = hi.geometry.attributes.position, cs = 3, hx = CASTLE.ax + 30 + 420, hz = CASTLE.az + 30 + 420;
    const nx = Math.ceil(hx * 2 / cs) + 1, nz = Math.ceil(hz * 2 / cs) + 1, x0 = CASTLE.x - hx, z0 = CASTLE.z - hz;
    const h = new Float32Array(nx * nz).fill(-Infinity);
    for (let k = 0; k < pa.count; k++) {
      const wx = CASTLE.x + pa.getX(k) * S, wz = CASTLE.z + pa.getZ(k) * S, wy = CASTLE.base + pa.getY(k) * S;
      const i = Math.round((wx - x0) / cs), j = Math.round((wz - z0) / cs); if (i < 0 || j < 0 || i >= nx || j >= nz) continue;
      if (wy > h[j * nx + i]) h[j * nx + i] = wy;
    }
    const h2 = h.slice();                       // one cell of margin, so a wing tip never clips a spire
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { let m = h[j * nx + i];
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const a = i + di, b = j + dj; if (a >= 0 && b >= 0 && a < nx && b < nz) m = Math.max(m, h[b * nx + a]); }
      h2[j * nx + i] = m; }
    // climb envelope: a distance-transform that lowers each cell's top by K metres per metre of distance
    const env = h2.slice(), K = .3, kc = K * cs, kd = K * cs * 1.4142, NEG = -1e9;
    for (let k = 0; k < env.length; k++) if (!(env[k] > NEG)) env[k] = NEG;
    const at = (i, j) => (i < 0 || j < 0 || i >= nx || j >= nz) ? NEG : env[j * nx + i];
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) env[j * nx + i] = Math.max(env[j * nx + i], at(i - 1, j) - kc, at(i, j - 1) - kc, at(i - 1, j - 1) - kd, at(i + 1, j - 1) - kd);
    for (let j = nz - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) env[j * nx + i] = Math.max(env[j * nx + i], at(i + 1, j) - kc, at(i, j + 1) - kc, at(i + 1, j + 1) - kd, at(i - 1, j + 1) - kd);
    for (let k = 0; k < env.length; k++) if (env[k] < 12) env[k] = NEG;                      // below ~12 m it is just the ground
    GRID = { x0, z0, cs, nx, nz, h: h2, env };
  }
  update(dt, time, st) {
    if (!this.root) return; this.U.uCmTime.value = time;
    this.U.uCmGlow.value = clamp(.1 + (1 - st.sunUp) * 1.0, .1, 1);       // dark panes by day, hall fires after sunset
  }
}
