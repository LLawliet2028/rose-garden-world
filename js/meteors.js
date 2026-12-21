// A real-time meteor shower, shared by everyone who visits.
//
// SCHEDULE (all in UTC, so it is identical for every visitor):
//   every day at 23:11 IST (= 17:41 UTC, India has no daylight saving) the sky opens for 11 minutes.
// DETERMINISM:
//   The shower is a pure function of (dayId, t). Time is cut into 0.25 s slots; each slot hashes its id into a few random
//   numbers that decide whether/where/how bright a meteor is born. Two visitors who open the page at the same second
//   therefore see the same meteors in the same place. No server, no network.
// GEOMETRY:
//   Real showers radiate from one point (the radiant). A meteor appears a0 degrees away from it and runs along the great
//   circle leaving the radiant:  P(s) = R cos s + v sin s,  with v the unit tangent at R for a random bearing. The head
//   moves at omega deg/s and drags a tail of length L; both ends are sampled along the same arc.
// COST:
//   <= 36 live meteors x 10 ribbon segments; one draw call for the ribbons, one for the head glows, no textures.
import * as THREE from 'three';
import { smooth, clamp } from './noise.js';

export const SHOWER = { utcHour: 17, utcMinute: 41, durationSec: 660, openingAtSec: 11, label: '11:11 PM IST' };
const RADIANT = { az: 62, el: 36 };
const POOL = 36, SEG = 10, DOME = 860, SLOT = .25;

const clock = { offset: 0, frozen: null };
export const showerClock = { now: () => clock.frozen ?? Date.now() + clock.offset, freeze: ms => { clock.frozen = ms; }, setOffset: ms => { clock.offset = ms; }, get offset() { return clock.offset; } };

function hash(a, b, c) {
  let x = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 2246822519);
  x = Math.imul(x ^ (x >>> 13), 1274126177); x ^= x >>> 16; x = Math.imul(x, 2246822519); x ^= x >>> 15;
  return (x >>> 0) / 4294967296;
}
const dirAzEl = (az, el, out) => { const a = az * Math.PI / 180, e = el * Math.PI / 180; return out.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)); };

/** state of the nightly event at a given instant */
export function showerInfo(nowMs = showerClock.now()) {
  const d = new Date(nowMs), day0 = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), SHOWER.utcHour, SHOWER.utcMinute, 0);
  for (const off of [-1, 0, 1]) {
    const start = day0 + off * 864e5, end = start + SHOWER.durationSec * 1000;
    if (nowMs >= start && nowMs < end) return { active: true, start, end, dayId: Math.floor(start / 864e5), t: (nowMs - start) / 1000, secondsLeft: (end - nowMs) / 1000, secondsToStart: 0 };
    if (nowMs < start) return { active: false, start, end, dayId: Math.floor(start / 864e5), t: -(start - nowMs) / 1000, secondsLeft: 0, secondsToStart: (start - nowMs) / 1000 };
  }
  return { active: false, start: day0 + 864e5, secondsToStart: 864e5 / 1000 };
}

/** meteors per second over the life of the event: a slow rise, a long crest with surges, a gentle tail */
function rate(t, dur) {
  const u = clamp(t / dur, 0, 1);
  const env = smooth(0, .07, u) * (1 - .8 * smooth(.78, 1, u));
  const crest = .55 + .45 * Math.sin(Math.PI * u);
  const surge = 1 + .6 * Math.sin(t * .071 + 1.7) * Math.sin(t * .029);   // slow irregular waves
  return 2.6 * env * crest * Math.max(.4, surge) + .03;
}

/** sporadic meteors (the quiet baseline of any clear night): ~1 every 50 s, deterministic in time */
const SPORADIC_SLOT = 5;

export class Meteors {
  constructor(scene) {
    this.scene = scene; this.group = new THREE.Group(); this.group.frustumCulled = false; scene.add(this.group);
    this.R = dirAzEl(RADIANT.az, RADIANT.el, new THREE.Vector3());
    const up = Math.abs(this.R.y) > .95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    this.e1 = new THREE.Vector3().crossVectors(this.R, up).normalize(); this.e2 = new THREE.Vector3().crossVectors(this.R, this.e1);
    this.tmp = Array.from({ length: SEG + 1 }, () => new THREE.Vector3()); this.live = new Map(); this.sounded = new Set(); this.onMeteor = null; this.mode = 'real'; this.previewStart = 0; this.previewDur = 90; this.level = 0; this.count = 0;
    const V = POOL * (SEG + 1) * 2;
    const pos = new Float32Array(V * 3), next = new Float32Array(V * 3), side = new Float32Array(V), tt = new Float32Array(V), bright = new Float32Array(V), width = new Float32Array(V), tint = new Float32Array(V * 3);
    const idx = []; for (let m = 0; m < POOL; m++) for (let s = 0; s < SEG; s++) { const a = (m * (SEG + 1) + s) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const g = new THREE.BufferGeometry();
    this.attr = { pos: new THREE.BufferAttribute(pos, 3), next: new THREE.BufferAttribute(next, 3), side: new THREE.BufferAttribute(side, 1), t: new THREE.BufferAttribute(tt, 1), bright: new THREE.BufferAttribute(bright, 1), width: new THREE.BufferAttribute(width, 1), tint: new THREE.BufferAttribute(tint, 3) };
    g.setAttribute('position', this.attr.pos); g.setAttribute('aNext', this.attr.next); g.setAttribute('aSide', this.attr.side); g.setAttribute('aT', this.attr.t); g.setAttribute('aBright', this.attr.bright); g.setAttribute('aWidth', this.attr.width); g.setAttribute('aTint', this.attr.tint);
    g.setIndex(idx); g.setDrawRange(0, 0);
    this.uni = { uRes: { value: new THREE.Vector2(1, 1) }, uVis: { value: 0 } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uni, transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide,
      vertexShader: `attribute vec3 aNext; attribute float aSide, aT, aBright, aWidth; attribute vec3 aTint; uniform vec2 uRes; varying float vT, vB, vS, vH; varying vec3 vTint;
        void main(){
          vec4 c0 = projectionMatrix * modelViewMatrix * vec4(position, 1.0), c1 = projectionMatrix * modelViewMatrix * vec4(aNext, 1.0);
          vec2 p0 = c0.xy / c0.w, p1 = c1.xy / c1.w; vec2 d = (p1 - p0) * uRes; float l = length(d); d = l > 1e-4 ? d / l : vec2(1.0, 0.0);
          vec2 n = vec2(-d.y, d.x);
          vec2 ndc = p0 + (n * aSide * aWidth + d * aSide * 0.0) * 2.0 / uRes;
          gl_Position = vec4(ndc * c0.w, c0.z, c0.w); if (c0.w < 0.05 || c1.w < 0.05) gl_Position = vec4(3.0, 3.0, 3.0, 1.0);
          vT = aT; vB = aBright * smoothstep(0.015, 0.14, normalize(position).y); vS = aSide; vTint = aTint; vH = aWidth;
        }`,
      fragmentShader: `uniform float uVis; varying float vT, vB, vS, vH; varying vec3 vTint;
        void main(){
          float core = pow(vT, 2.2), edge = 1.0 - smoothstep(0.0, 1.0, abs(vS));
          float a = vB * uVis * (0.06 + 0.94 * core) * (0.35 + 0.65 * edge);
          vec3 col = mix(vTint, vec3(1.0), pow(vT, 3.0) * 0.9);
          gl_FragColor = vec4(col * a, a);
        }`
    });
    this.mesh = new THREE.Mesh(g, mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = -76; this.group.add(this.mesh);
    // head glows
    const hp = new Float32Array(POOL * 3), hs = new Float32Array(POOL), hb = new Float32Array(POOL), hg = new THREE.BufferGeometry();
    this.hAttr = { pos: new THREE.BufferAttribute(hp, 3), size: new THREE.BufferAttribute(hs, 1), b: new THREE.BufferAttribute(hb, 1) };
    hg.setAttribute('position', this.hAttr.pos); hg.setAttribute('aSize', this.hAttr.size); hg.setAttribute('aB', this.hAttr.b); hg.setDrawRange(0, 0);
    this.hmat = new THREE.ShaderMaterial({
      uniforms: { uVis: this.uni.uVis, uPx: { value: 1 } }, transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending, fog: false,
      vertexShader: `attribute float aSize, aB; uniform float uPx; varying float vB; void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * mv; gl_PointSize = aSize * uPx; vB = aB * smoothstep(0.015, 0.14, normalize(position).y); }`,
      fragmentShader: `uniform float uVis; varying float vB; void main(){ vec2 q = gl_PointCoord - .5; float r = length(q) * 2.0; float g = exp(-r * r * 5.0); gl_FragColor = vec4(vec3(1.0, .97, .9) * g * vB * uVis, g * vB * uVis); }`
    });
    this.heads = new THREE.Points(hg, this.hmat); this.heads.frustumCulled = false; this.heads.renderOrder = -75; this.group.add(this.heads);
    this.group.visible = false;
  }
  startPreview(seconds = 90) { this.mode = 'preview'; this.previewStart = performance.now() / 1000; this.previewDur = seconds; this.previewSeed = (Math.random() * 1e6) | 0; }
  stopPreview() { this.mode = 'real'; }
  /** deterministic source description for "now" */
  source() {
    if (this.mode === 'preview') { const t = performance.now() / 1000 - this.previewStart; if (t > this.previewDur + 3) { this.mode = 'real'; } else return { seed: this.previewSeed, t, dur: this.previewDur, opening: true, preview: true }; }
    const info = showerInfo(); this.info = info;
    if (info.active) return { seed: info.dayId, t: info.t, dur: SHOWER.durationSec, opening: true };
    // outside the event: the quiet baseline of sporadic meteors, keyed to wall-clock time
    return { seed: Math.floor(showerClock.now() / 864e5) + 99991, t: showerClock.now() / 1000, dur: 0, opening: false };
  }
  /** all meteors alive at src.t */
  collect(src, out) {
    const life = 2.6;
    if (src.dur > 0) {
      const k1 = Math.floor(src.t / SLOT), k0 = Math.floor((src.t - life) / SLOT);
      for (let k = Math.max(0, k0); k <= k1; k++) {
        const tk = k * SLOT, p = 1 - Math.exp(-rate(tk, src.dur) * SLOT / 2);
        for (let j = 0; j < 2; j++) if (hash(src.seed, k, j * 7 + 1) < p) this.spawn(src, k * 2 + j, tk + hash(src.seed, k, j * 7 + 2) * SLOT, 1, out);
      }
      // the opening: eleven bright meteors at 11:11:11, a little flurry from the radiant
      if (src.opening) for (let i = 0; i < 11; i++) { const ts = SHOWER.openingAtSec + i * .42; if (src.t >= ts && src.t - ts < life) this.spawn(src, 100000 + i, ts, 2, out); }
    } else {
      const k1 = Math.floor(src.t / SPORADIC_SLOT), k0 = Math.floor((src.t - life) / SPORADIC_SLOT);
      for (let k = k0; k <= k1; k++) if (hash(src.seed, k, 3) < .1) this.spawn(src, k, k * SPORADIC_SLOT + hash(src.seed, k, 4) * SPORADIC_SLOT, 0, out);
    }
  }
  spawn(src, id, t0, kind, out) {
    const age = src.t - t0; if (age < 0) return;
    const H = n => hash(src.seed, id, n + 10), big = kind === 2 || H(1) < .05, sporadic = kind === 0;
    const omega = big ? 16 + 14 * H(2) : 28 + 55 * H(2), ell = big ? 36 + 22 * H(3) : 9 + 40 * H(3), tail = big ? 26 + 16 * H(4) : 5 + 15 * H(4);
    const life = ell / omega + .32; if (age > life) return;
    let a0, bearing;
    if (sporadic) { a0 = 25 + 100 * H(5); bearing = H(6) * 6.283; } else { a0 = 8 + 70 * H(5); bearing = H(6) * 6.283; }
    const u = age / life, bright = (big ? 1.5 : .35 + .65 * Math.pow(H(7), 1.6)) * (sporadic ? .8 : 1) * Math.pow(Math.sin(Math.PI * Math.pow(u, .55)), 1.2) * (u > .85 ? (1 - u) / .15 : 1);
    const s = a0 + omega * age; if (bright <= .003) return;
    out.push({ id, s, a0, tail, bearing, omega, bright, big, hue: H(8), width: big ? 2.6 : 1.1 + 1.0 * H(9), age, strength: bright });
  }
  update(dt, camera, pxPerRad, vis, res) {
    this.group.position.copy(camera.position);
    this.uni.uVis.value = vis; this.uni.uRes.value.set(res.x, res.y); this.hmat.uniforms.uPx.value = Math.max(1, pxPerRad * .0026);
    const src = this.source(); const list = []; this.live.clear();
    this.level = src.dur > 0 ? rate(src.t, src.dur) / 2.6 : 0;
    if (vis > .02) this.collect(src, list);
    this.group.visible = vis > .02 && list.length > 0;
    const n = Math.min(POOL, list.length), A = this.attr, Hh = this.hAttr, rad = Math.PI / 180;
    list.sort((a, b) => b.bright - a.bright);
    const P = new THREE.Vector3(), N = new THREE.Vector3(), v = new THREE.Vector3(), R = this.R, e1 = this.e1, e2 = this.e2;
    for (let m = 0; m < n; m++) {
      const q = list[m]; v.copy(e1).multiplyScalar(Math.cos(q.bearing)).addScaledVector(e2, Math.sin(q.bearing));
      const sHead = q.s, sTail = Math.max(q.a0, sHead - q.tail), L = sHead - sTail;
      const hue = q.big ? [.75, 1, .82] : q.hue < .55 ? [.78, .88, 1] : q.hue < .85 ? [1, .93, .8] : [1, .8, .62];
      for (let i = 0; i <= SEG; i++) { const sr = (sTail + L * i / SEG) * rad; this.tmp[i].copy(R).multiplyScalar(Math.cos(sr)).addScaledVector(v, Math.sin(sr)).normalize().multiplyScalar(DOME); }
      for (let i = 0; i <= SEG; i++) {
        const cur = this.tmp[i]; if (i < SEG) N.copy(this.tmp[i + 1]); else N.copy(cur).multiplyScalar(2).sub(this.tmp[SEG - 1]);
        const base = ((m * (SEG + 1) + i) * 2);
        for (let sd = 0; sd < 2; sd++) {
          const o = base + sd; A.pos.setXYZ(o, cur.x, cur.y, cur.z); A.next.setXYZ(o, N.x, N.y, N.z); A.side.setX(o, sd ? 1 : -1);
          A.t.setX(o, i / SEG); A.bright.setX(o, q.bright * (L < .2 ? 0 : 1)); A.width.setX(o, q.width * (.35 + .65 * i / SEG)); A.tint.setXYZ(o, hue[0], hue[1], hue[2]);
        }
      }
      P.copy(this.tmp[SEG]);
      Hh.pos.setXYZ(m, P.x, P.y, P.z); Hh.size.setX(m, (q.big ? 16 : 7 + 4 * q.bright)); Hh.b.setX(m, q.bright * .9);
      // let the soundscape know a new bright meteor was born (once)
      if (this.onMeteor && q.age < .35 && !this.sounded.has(q.id) && q.bright > .3) { this.sounded.add(q.id); if (this.sounded.size > 400) this.sounded.clear(); const d = P.clone().normalize(); this.onMeteor(d, Math.min(1, q.bright)); }
    }
    for (const k of Object.keys(A)) A[k].needsUpdate = true; for (const k of Object.keys(Hh)) Hh[k].needsUpdate = true;
    this.mesh.geometry.setDrawRange(0, n * SEG * 6); this.heads.geometry.setDrawRange(0, n); this.count = n;
  }
  dispose() { this.group.traverse(o => { o.geometry && o.geometry.dispose(); o.material && o.material.dispose(); }); this.scene.remove(this.group); }
}
