// The winged creature, loaded from the supplied sculpt (assets/models/hippogriff.glb, built by tools/build-creature.mjs).
// The mesh has no UVs or textures, so colour is procedural, from model-space position, normal and the baked cavity value.
// Convention: forward = -Z, up = +Y, right = +X. Model units are kept; `group` is scaled to ~7 m wingspan.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

export const CREATURE_SCALE = 0.065;
const BIND_DIHEDRAL = 0.51;       // the sculpt is posed with wings raised in a V (~29 degrees)

const PARS = /* glsl */`
varying vec3 vMP; varying vec3 vMN; varying float vCav;
`;
const VERT_ATTR = 'attribute float _cavity;\n';

const COLOR_FS = /* glsl */`
{
  float ax = abs(vMP.x), y = vMP.y, z = vMP.z;
  vec3 n = normalize(vMN);
  float h1 = fract(sin(dot(floor(vMP.xyz * 1.7), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
  float st = sin(vMP.z * 2.1 + vMP.x * .35) * .5 + .5;                         // soft feather striping
  vec3 russet = vec3(.36, .16, .07), chest = vec3(.50, .26, .11), bay = vec3(.20, .095, .05);
  vec3 darkc = vec3(.045, .035, .03), gold = vec3(.70, .50, .15), cream = vec3(.72, .62, .46);
  vec3 slate = vec3(.17, .15, .15), coverts = vec3(.38, .19, .08);

  // body: russet front, darker bay behind
  vec3 col = mix(chest, bay, smoothstep(-6., 16., z));
  col = mix(col, russet, smoothstep(10., 24., y) * .4);
  // eagle head and neck: lighter, creamier crown, golden beak with a dark tip
  float head = smoothstep(-14., -19., z) * smoothstep(16., 24., y);
  col = mix(col, mix(vec3(.55, .36, .17), cream, smoothstep(.2, 1., n.y * .5 + .5) * .6), head * .8);
  float beak = smoothstep(-23.5, -25.5, z) * smoothstep(17., 23., y);
  col = mix(col, gold, beak);
  col = mix(col, vec3(.05, .04, .03), beak * smoothstep(-27.5, -29., z));
  // eagle forelegs: scaled gold, dark talons
  float fore = smoothstep(-11., -15., z) * (1. - smoothstep(14., 21., y)) * (1. - head);
  col = mix(col, mix(gold * .85, vec3(.55, .42, .14), st), fore * .85);
  col = mix(col, darkc, fore * (1. - smoothstep(3., 7., y)));
  // hind legs and tail: dark bay, black hooves and tail
  float hind = smoothstep(8., 14., z) * (1. - smoothstep(10., 18., y));
  col = mix(col, bay * .8, hind * .6);
  col = mix(col, darkc, hind * (1. - smoothstep(1.5, 4., y)));
  col = mix(col, vec3(.07, .05, .04), smoothstep(26., 34., z));
  // wings: slate on top with russet coverts at the root, darker primaries at the tips, cream underside
  float wing = smoothstep(7., 12., ax) * smoothstep(18., 26., y);
  vec3 wc = mix(coverts, slate, smoothstep(11., 24., ax));
  wc = mix(wc, vec3(.07, .06, .06), smoothstep(34., 52., ax) * .85);
  wc = mix(wc, wc * 1.45, st * .35);
  wc = mix(wc, vec3(.55, .42, .22), smoothstep(8., 14., z - (y - 38.) * .1) * .45 * smoothstep(14., 30., ax));   // pale trailing fringe
  float under = smoothstep(.15, -.55, n.y);
  wc = mix(wc, mix(cream, vec3(.50, .40, .27), st * .5), under * .75 * smoothstep(12., 22., ax));
  col = mix(col, wc, wing);
  // fine per-patch variation and feather-gap darkening
  col *= .9 + .2 * h1;
  float cv = clamp(vCav, 0., 1.);
  col *= mix(.38, 1.12, smoothstep(.22, .56, cv));
  diffuseColor.rgb = col;
}
`;

export function makeMaterial() {
  const m = new THREE.MeshStandardMaterial({ roughness: .78, metalness: 0, envMapIntensity: .7 });
  m.userData.uniforms = {};
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = VERT_ATTR + PARS + sh.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\nvMP = position; vMN = normal; vCav = _cavity;');
    sh.fragmentShader = PARS + sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n' + COLOR_FS);
  };
  m.customProgramCacheKey = () => 'hippogriff-v1';
  return m;
}

const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const TAU = Math.PI * 2;

export class Hippogriff {
  constructor(gltf) {
    this.group = new THREE.Group();
    this.body = gltf.scene;
    this.body.scale.setScalar(CREATURE_SCALE);
    this.group.add(this.body);
    this.mat = makeMaterial();
    this.bones = {};
    this.body.traverse((o) => {
      if (o.isBone) this.bones[o.name] = o;
      if (o.isSkinnedMesh) { o.material = this.mat; o.frustumCulled = false; o.castShadow = true; this.mesh = o; }
    });
    this.rest = {}; for (const k in this.bones) this.rest[k] = this.bones[k].quaternion.clone();
    this.names = Object.keys(this.bones);
    this.tuck = 0; this.tuckTarget = 0; this.ground = 1; this.groundTarget = 1; this.fold = 1; this.foldTarget = 1;
    this.walkPhase = 0; this.walk = 0; this.look = { yaw: 0, pitch: 0 }; this._ly = 0; this._lp = 0; this.pawT = -8 - Math.random() * 6; this.T = { ...TUCK };
    this.A = new Map(); this.G = new Map(); this.bodyA = [0, 0]; this.bodyG = [0, 0];
    this.animate(1 / 60, 0, { phase: 0, amp: 0 });
  }
  /** One call per frame. o: { phase, amp, lift, ctx } for the flying pose; walk 0..1 (ground speed); look {yaw,pitch} toward whatever it is watching. */
  animate(dt, t, o = {}) {
    const k = (r) => 1 - Math.exp(-dt * r);
    this.tuck += (this.tuckTarget - this.tuck) * k(2.2);
    this.ground += (this.groundTarget - this.ground) * k(5);
    this.fold += (this.foldTarget - this.fold) * k(1.8);
    this.walk += ((o.walk || 0) - this.walk) * k(3);
    this.walkPhase += dt * this.walk * 1.05;
    if (o.look) { this._ly += (clamp(o.look.yaw, -.9, .9) - this._ly) * k(2.5); this._lp += (clamp(o.look.pitch, -.4, .4) - this._lp) * k(2.5); }
    this.pawT += dt;
    if (this.ground < .999) { this.out = this.A; this._flight(o.phase || 0, o.amp ?? .5, o.lift || 0, o.ctx || {}); }
    if (this.ground > .001) { this.out = this.G; this._ground(t, dt); }
    const wing = /^(upper|fore|hand|prim)/;
    for (const n of this.names) {
      const a = this.A.get(n) || ZERO, g = this.G.get(n) || ZERO, w = wing.test(n) ? this.fold : this.ground, r = (i) => a[i] + (g[i] - a[i]) * w;
      const b = this.bones[n]; _e.set(r(0), r(1), r(2), 'XYZ'); b.quaternion.copy(this.rest[n]).multiply(_q.setFromEuler(_e)); b.scale.set(r(3), 1, 1);
    }
    const bw = this.ground; this.body.position.y = this.bodyA[0] + (this.bodyG[0] - this.bodyA[0]) * bw; this.body.rotation.set(this.bodyA[1] + (this.bodyG[1] - this.bodyA[1]) * bw, 0, 0);
  }
  _rot(name, x = 0, y = 0, z = 0, sx = 1) { this.out.set(name, [x, y, z, sx]); }
  /** legacy helpers kept for the preview page */
  step(dt) { }
  cruise(phase, _r, amp = .5, lift = 0, ctx = {}) { this.groundTarget = 0; this.ground = 0; this.fold = 0; this.animate(1 / 60, 0, { phase, amp, lift, ctx }); }

  // ------------------------------------------------------------ flight
  _flight(phase, amp, lift, ctx) {
    const ph = ((phase % 1) + 1) % 1, pitch = ctx.pitch || 0, roll = ctx.roll || 0, turn = ctx.turn || 0;
    const DOWN = .42;                                           // fraction of the beat spent on the downstroke
    const psi = (p) => { p = ((p % 1) + 1) % 1; return p < DOWN ? .5 * p / DOWN : .5 + .5 * (p - DOWN) / (1 - DOWN); };
    const theta = (p) => Math.cos(TAU * psi(p));                  // +1 wing up, -1 wing down
    const active = sstep(.06, .4, amp);
    const A = amp * 1.15;
    const dn = ph < DOWN ? Math.sin(Math.PI * ph / DOWN) : 0;
    const upS = ph >= DOWN ? Math.sin(Math.PI * (ph - DOWN) / (1 - DOWN)) : 0;
    const fold = Math.pow(upS, 1.4) * active;                     // wrist flexes and the hand pulls in while the wing rises
    const twist = (ph < DOWN ? -.34 * dn : .24 * upS) * active;
    const base = -BIND_DIHEDRAL + lift;
    for (const [side, s] of [['R', 1], ['L', -1]]) {
      const au = (base * .5 + A * .5 * theta(ph)) * s;
      const af = (base * .32 + A * .34 * theta(ph - .05) - fold * .32) * s;
      const ah = (base * .18 + A * .22 * theta(ph - .11) - fold * .8) * s;
      this._rot('upper' + side, twist * .35, 0, au);
      this._rot('fore' + side, twist * .6, -s * fold * .12, af, 1 - .1 * fold);
      this._rot('hand' + side, twist, -s * fold * .62, ah, 1 - .3 * fold);
      for (let i = 0; i < 5; i++) {
        const spread = (i - 1) * (.045 + .075 * dn + .02 * (1 - active)) * (1 - .6 * fold);
        this._rot('prim' + side + i, (i - 2) * .06 * dn - .1 * fold * i * .4, -s * spread, 0);
      }
    }
    const bob = -cos(TAU * psi(ph)) * .05 * amp * active, nod = Math.sin(TAU * psi(ph)) * .022 * active;
    this.bodyA[0] = bob; this.bodyA[1] = nod;
    const bodyPitch = pitch + nod;
    this._rot('neck', -bodyPitch * .65, 0, -roll * .5); this._rot('head', -bodyPitch * .3 + .06, -turn * .12, -roll * .35);
    const tp = -pitch * .7 + .08 * Math.sin(TAU * psi(ph) + 1) * active - (ctx.climb || 0) * .15;
    this._rot('tail0', tp * .6, turn * .35, roll * .2); this._rot('tail1', tp * .5, turn * .3, 0);
    const t = this.tuck, T = this.T, sway = Math.sin(ph * TAU) * .03 * (1 - t);
    for (const [side, s] of [['R', 1], ['L', -1]]) {
      this._rot('hlUp' + side, T.hu * t + sway, 0, s * T.huz * t);
      this._rot('hlLo' + side, T.hl * t - sway, 0, 0);
      this._rot('flUp' + side, T.fu * t - sway, 0, s * T.fuz * t);
      this._rot('flLo' + side, T.fl * t, 0, 0);
    }
  }

  // ------------------------------------------------------------ on the ground: wings folded, horse-like idle, walking gait, head following what it watches
  _ground(t, dt) {
    const F = FOLD, w = this.walk, g = this.walkPhase;
    for (const [side, s] of [['R', 1], ['L', -1]]) {
      this._rot('upper' + side, F.ux, -s * F.uy, s * F.uz);
      this._rot('fore' + side, 0, -s * F.fy, s * F.fz, F.fs);
      this._rot('hand' + side, 0, -s * F.hy, s * F.hz, F.hs);
      for (let i = 0; i < 5; i++) this._rot('prim' + side + i, 0, s * .02 * i, 0);
    }
    // legs: standing, or the four-beat walk (hind, fore, hind, fore). thigh swings, shin lifts the foot through the swing
    const leg = (up, lo, ph, A, B, restUp, restLo) => {
      const c = Math.sin(TAU * ph), lift = Math.max(0, -Math.cos(TAU * ph + .5));
      this._rot(up, c * A * w + restUp); this._rot(lo, restLo - lift * B * w);
    };
    this._ground_legs(leg);
    // breathing, weight shift, a small bob as it walks
    const br = Math.sin(t * 1.5) * .006, sway = Math.sin(t * .37) * .01 * (1 - w);
    this.bodyG[0] = br + Math.abs(Math.sin(TAU * g * 2)) * .012 * w; this.bodyG[1] = Math.sin(TAU * g * 2) * .008 * w;
    // neck and head: settle, then follow the player; dip when walking
    const ly = this._ly, lp = this._lp, nodW = Math.sin(TAU * g * 2 + 1) * .05 * w;
    this._rot('neck', .04 + nodW + lp * .45 + Math.sin(t * .8) * .01, ly * .5 + sway, 0);
    this._rot('head', .08 + lp * .55 - nodW * .6, ly * .5, Math.sin(t * .31) * .02);
    // tail swish
    this._rot('tail0', .1 + Math.sin(t * .9) * .04, Math.sin(t * 1.3) * .32 + Math.sin(t * 3.1 + 1) * .06, 0);
    this._rot('tail1', .06, Math.sin(t * 1.3 - .7) * .38, 0);
  }
  _ground_legs(leg) {
    const g = this.walkPhase, w = this.walk, pawing = this.pawT > 0 && this.pawT < 3.2;
    // R hind, R fore, L hind, L fore - quarter-cycle apart
    const fu = FOLD.up, fl = FOLD.lo;
    leg('hlUpR', 'hlLoR', g, .38, .55, 0, 0); leg('flUpR', 'flLoR', g + .25, .42, .7, fu, fl);
    leg('hlUpL', 'hlLoL', g + .5, .38, .55, 0, 0); leg('flUpL', 'flLoL', g + .75, .42, .7, fu, fl);
    if (pawing && w < .1) {                                   // now and then it scrapes the ground with a fore foot
      const u = this.pawT / 3.2, b = Math.sin(Math.PI * Math.min(1, u * 1.15)), sc = Math.max(0, Math.sin(u * TAU * 3 - 1.2));
      this._rot('flUpR', fu + .55 * b - .2 * sc * b); this._rot('flLoR', fl - .2 * b - .55 * sc * b);
    } else if (this.pawT > 3.2) this.pawT = -(10 + Math.random() * 18);
  }
}
const cos = Math.cos, ZERO = [0, 0, 0, 1];
const _e = new THREE.Euler(), _q = new THREE.Quaternion();
export const TUCK = { hu: -1.2, hl: 2.0, huz: -.08, fu: -1.25, fl: 2.25, fuz: -.06 };
// wings folded against the flanks (tuned by eye in tools/creature-preview.html?v=...&g=1)
export const FOLD = { ux: -1.2, uy: 0, uz: -1.9, fy: 0, fz: 2.5, fs: .6, hy: 0, hz: 1.6, hs: .5, lo: -.69, up: -.08 };

let cached = null;
export async function loadHippogriff(url = 'assets/models/hippogriff.glb') {
  if (!cached) cached = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url);
  const gltf = await cached;
  // each caller gets its own skeleton
  const { clone } = await import('three/addons/utils/SkeletonUtils.js');
  return new Hippogriff({ scene: clone(gltf.scene) });
}
