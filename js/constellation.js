// The portrait constellation: real geometry in the same scene/renderer/loop. The traced portrait coordinates are projected
// gnomonically onto the celestial sphere around a fixed sky direction, so from the clearing the proportions are exact
// (a rectilinear camera *is* a gnomonic projection). Stars never follow the screen; the dome simply travels with the viewer
// (no parallax, like real stars), and trees/terrain occlude it through the ordinary depth test.
import * as THREE from 'three';
import { SKY_ANCHOR, REDUCED_MOTION } from './config.js';
import { mulberry32 } from './noise.js';

const R = 900;
const FORM = /* glsl */`
uniform float uForm, uPx, uTime, uVis;
vec3 formDir(vec3 target, vec3 start, float delay){
  float p = clamp((uForm - delay * 0.62) / 0.38, 0.0, 1.0);
  float e = 1.0 - pow(1.0 - p, 3.0);
  vec3 d = normalize(mix(normalize(start), target, e));
  vec3 side = normalize(cross(start, target) + 1e-5);
  return normalize(d + side * sin(3.14159 * e) * 0.07);
}
float formE(float delay){ float p = clamp((uForm - delay * 0.62) / 0.38, 0.0, 1.0); return 1.0 - pow(1.0 - p, 3.0); }`;

const STAR_VS = /* glsl */`
attribute vec3 aStart; attribute float aB; attribute float aCls; attribute float aDelay; attribute float aPh;
${FORM}
uniform vec3 uPal[4]; varying vec3 vC; varying float vA;
void main(){
  vec3 target = normalize(position); float e = formE(aDelay);
  vec3 d = formDir(target, aStart, aDelay);
  vec4 mv = modelViewMatrix * vec4(d * ${R.toFixed(1)}, 1.0);
  gl_Position = projectionMatrix * mv; gl_Position.z = gl_Position.w * 0.99995;
  float tw = 1.0 - 0.38 * (0.5 + 0.5 * sin(uTime * (1.1 + aPh * 2.4) + aPh * 31.0)) * step(0.35, aPh);
  vC = uPal[int(aCls + 0.5)]; vA = (0.34 + 0.66 * aB) * (0.25 + 0.75 * e) * e * tw * uVis;
  gl_PointSize = max(1.0, uPx * (0.78 + aB * 0.9) * (0.5 + 0.5 * e));
}`;
const STAR_FS = /* glsl */`
precision highp float; varying vec3 vC; varying float vA;
void main(){ vec2 q = gl_PointCoord - 0.5; float d = length(q) * 2.0; float a = smoothstep(1.0, 0.1, d); a = a * a * (1.2 - 0.2 * d);
  gl_FragColor = vec4(vC * a * vA * 1.35, 1.0);
  #include <colorspace_fragment>
}`;
const ANCH_VS = /* glsl */`
attribute vec3 aStart; attribute float aB; attribute float aDelay; attribute float aPh;
${FORM}
varying float vA; varying float vS;
void main(){
  vec3 target = normalize(position); float e = formE(aDelay); vec3 d = formDir(target, aStart, aDelay);
  vec4 mv = modelViewMatrix * vec4(d * ${R.toFixed(1)}, 1.0); gl_Position = projectionMatrix * mv; gl_Position.z = gl_Position.w * 0.99994;
  float tw = 1.0 - 0.3 * (0.5 + 0.5 * sin(uTime * (0.9 + aPh * 1.6) + aPh * 50.0));
  vS = aB; vA = e * e * tw * uVis * (0.55 + 0.45 * aB);
  gl_PointSize = uPx * (aB > 0.9 ? 9.0 : 4.5) * (0.6 + 0.4 * e);
}`;
const ANCH_FS = /* glsl */`
precision highp float; varying float vA; varying float vS;
void main(){ vec2 q = (gl_PointCoord - 0.5) * 2.0; float r = length(q);
  float core = exp(-r * r * 38.0), halo = exp(-r * 4.6) * 0.34;
  float spike = (exp(-abs(q.x) * 46.0) * exp(-abs(q.y) * 3.6) + exp(-abs(q.y) * 46.0) * exp(-abs(q.x) * 3.6)) * 0.55 * step(0.9, vS);
  float a = (core * 1.25 + halo + spike) * (1.0 - smoothstep(0.85, 1.0, r));
  gl_FragColor = vec4(vec3(0.86, 0.92, 1.0) * a * vA, 1.0);
  #include <colorspace_fragment>
}`;
const LINE_VS = /* glsl */`
attribute vec3 aStart; attribute float aDelay; attribute float aAlong; attribute float aRank;
${FORM}
uniform float uLine; varying float vA;
void main(){
  vec3 target = normalize(position); vec3 d = formDir(target, aStart, aDelay);
  vec4 mv = modelViewMatrix * vec4(d * ${R.toFixed(1)}, 1.0); gl_Position = projectionMatrix * mv; gl_Position.z = gl_Position.w * 0.99993;
  float local = clamp((uLine - aRank * 0.7) / 0.3, 0.0, 1.0);
  vA = step(aAlong, local) * smoothstep(0.0, 0.2, local) * uVis * 0.55;
}`;
const LINE_FS = /* glsl */`
precision highp float; varying float vA;
void main(){ if (vA <= 0.001) discard; gl_FragColor = vec4(vec3(0.55, 0.72, 1.0) * vA, 1.0);
  #include <colorspace_fragment>
}`;

export class Constellation {
  constructor(scene) {
    this.scene = scene; this.group = new THREE.Group(); this.group.frustumCulled = false; this.loaded = false; this.form = 0; this.line = 0; this.vis = 0;
    this.u = { uForm: { value: 0 }, uLine: { value: 0 }, uVis: { value: 0 }, uPx: { value: 1.3 }, uTime: { value: 0 }, uPal: { value: [new THREE.Color(.8, .9, 1), new THREE.Color(.97, .98, 1), new THREE.Color(1, .92, .78), new THREE.Color(1, .82, .88)] } };
    this.center = new THREE.Vector3(); this.up = new THREE.Vector3(); this.right = new THREE.Vector3();
    this.shoot = null; this.shootT = 1e9;   /* shooting stars now live in meteors.js */  this.group.visible = false; scene.add(this.group);
  }
  // direction helpers (compass azimuth clockwise from north = -z)
  static dir(az, el, out = new THREE.Vector3()) { const a = az * Math.PI / 180, e = el * Math.PI / 180; return out.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)); }
  async load() {
    if (this.loaded) return;
    const [meta, buf] = await Promise.all([fetch('assets/portrait-sky.json').then(r => r.json()), fetch('assets/portrait-sky.bin').then(r => r.arrayBuffer())]);
    const { n, na, ne, aspect } = meta, dv = new DataView(buf), A = SKY_ANCHOR;
    // frame at the anchor direction
    const D = Constellation.dir(A.azimuth, A.elevation), U = new THREE.Vector3(0, 1, 0).addScaledVector(D, -D.y).normalize(), Rt = new THREE.Vector3().crossVectors(D, U).normalize();
    this.center.copy(D); this.up.copy(U); this.right.copy(Rt);
    const H = 2 * Math.tan(A.angularHeight * Math.PI / 360), W = H * aspect;
    const proj = (tx, ty, out) => out.copy(D).addScaledVector(Rt, (tx - .5) * W).addScaledVector(U, (.5 - ty) * H).normalize();
    const rng = mulberry32(31415), tmp = new THREE.Vector3();
    const scatter = out => { // start positions: a loose cloud over the visible hemisphere
      const a = rng() * 6.283, el = (.08 + rng() * .85) * 1.45; return out.set(Math.sin(a) * Math.cos(el), Math.sin(el), -Math.cos(a) * Math.cos(el)); };
    // --- stars
    const sPos = new Float32Array(n * 3), sStart = new Float32Array(n * 3), sB = new Float32Array(n), sC = new Float32Array(n), sD = new Float32Array(n), sP = new Float32Array(n), tx = new Float32Array(n), ty = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const o = i * 5, x = dv.getUint16(o, true) / 65535, y = dv.getUint16(o + 2, true) / 65535, bc = dv.getUint8(o + 4);
      proj(x, y, tmp); sPos[i * 3] = tmp.x; sPos[i * 3 + 1] = tmp.y; sPos[i * 3 + 2] = tmp.z; scatter(tmp); sStart.set([tmp.x, tmp.y, tmp.z], i * 3);
      sB[i] = (bc >> 2) / 63; sC[i] = bc & 3; sP[i] = rng();
      // formation sweeps outward from the face, with noise so it blooms rather than wipes
      const dx = x - .5, dy = y - .36; sD[i] = Math.min(1, Math.hypot(dx * 1.1, dy) * 1.25 + rng() * .22);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(sPos, 3)); g.setAttribute('aStart', new THREE.BufferAttribute(sStart, 3)); g.setAttribute('aB', new THREE.BufferAttribute(sB, 1)); g.setAttribute('aCls', new THREE.BufferAttribute(sC, 1)); g.setAttribute('aDelay', new THREE.BufferAttribute(sD, 1)); g.setAttribute('aPh', new THREE.BufferAttribute(sP, 1));
    const mat = new THREE.ShaderMaterial({ uniforms: this.u, vertexShader: STAR_VS, fragmentShader: STAR_FS, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    this.stars = new THREE.Points(g, mat); this.stars.frustumCulled = false; this.stars.renderOrder = -80; this.group.add(this.stars);
    // --- anchor stars
    const aOff = n * 5, aPos = new Float32Array(na * 3), aStart = new Float32Array(na * 3), aB = new Float32Array(na), aD = new Float32Array(na), aP = new Float32Array(na);
    for (let i = 0; i < na; i++) {
      const x = dv.getUint16(aOff + i * 4, true) / 65535, y = dv.getUint16(aOff + i * 4 + 2, true) / 65535;
      proj(x, y, tmp); aPos.set([tmp.x, tmp.y, tmp.z], i * 3); scatter(tmp); aStart.set([tmp.x, tmp.y, tmp.z], i * 3);
      aB[i] = i < 150 ? 1 : .55 + .3 * rng(); aP[i] = rng(); aD[i] = Math.min(1, Math.hypot((x - .5) * 1.1, y - .36) * 1.25 + rng() * .18);
    }
    const ag = new THREE.BufferGeometry(); ag.setAttribute('position', new THREE.BufferAttribute(aPos, 3)); ag.setAttribute('aStart', new THREE.BufferAttribute(aStart, 3)); ag.setAttribute('aB', new THREE.BufferAttribute(aB, 1)); ag.setAttribute('aDelay', new THREE.BufferAttribute(aD, 1)); ag.setAttribute('aPh', new THREE.BufferAttribute(aP, 1));
    this.anchors = new THREE.Points(ag, new THREE.ShaderMaterial({ uniforms: this.u, vertexShader: ANCH_VS, fragmentShader: ANCH_FS, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    this.anchors.frustumCulled = false; this.anchors.renderOrder = -79; this.group.add(this.anchors);
    // --- connecting paths (fine 3D line segments between anchor stars)
    const eOff = aOff + na * 4, lp = new Float32Array(ne * 6), ls = new Float32Array(ne * 6), ld = new Float32Array(ne * 2), la = new Float32Array(ne * 2), lr = new Float32Array(ne * 2);
    for (let i = 0; i < ne; i++) {
      const a = dv.getUint16(eOff + i * 4, true), b = dv.getUint16(eOff + i * 4 + 2, true);
      for (const [k, id] of [[0, a], [1, b]]) { lp.set(aPos.subarray(id * 3, id * 3 + 3), i * 6 + k * 3); ls.set(aStart.subarray(id * 3, id * 3 + 3), i * 6 + k * 3); ld[i * 2 + k] = aD[id]; la[i * 2 + k] = k; lr[i * 2 + k] = (aD[a] + aD[b]) * .5; }
    }
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.BufferAttribute(lp, 3)); lg.setAttribute('aStart', new THREE.BufferAttribute(ls, 3)); lg.setAttribute('aDelay', new THREE.BufferAttribute(ld, 1)); lg.setAttribute('aAlong', new THREE.BufferAttribute(la, 1)); lg.setAttribute('aRank', new THREE.BufferAttribute(lr, 1));
    this.lines = new THREE.LineSegments(lg, new THREE.ShaderMaterial({ uniforms: this.u, vertexShader: LINE_VS, fragmentShader: LINE_FS, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    this.lines.frustumCulled = false; this.lines.renderOrder = -78; this.group.add(this.lines);
    // --- shooting star
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3)); sg.setAttribute('color', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 1, 1]), 3));
    this.shootLine = new THREE.Line(sg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })); this.shootLine.frustumCulled = false; this.shootLine.visible = false; this.shootLine.renderOrder = -77; this.group.add(this.shootLine);
    this.stats = { stars: n, anchors: na, edges: ne }; this.loaded = true;
  }
  // camera orientation that frames the portrait (yaw/pitch in the controls' convention)
  gaze() { const d = this.center; return { yaw: Math.atan2(-d.x, -d.z), pitch: Math.asin(d.y) }; }
  setProgress(form, line, vis) { this.form = form; this.line = line; this.vis = vis; }
  update(dt, time, camera, pxPerRad, skyStars) {
    if (!this.loaded) return;
    const vis = this.vis * skyStars; this.group.visible = vis > .003 && this.form > .001;
    this.group.position.copy(camera.position);
    const u = this.u; u.uForm.value = this.form; u.uLine.value = this.line; u.uVis.value = vis; u.uTime.value = time; u.uPx.value = Math.max(1, .00135 * pxPerRad);
    // occasional distant shooting star once the portrait has formed
    if (!REDUCED_MOTION && this.form > .95 && vis > .6) {
      this.shootT -= dt;
      if (this.shootT < 0 && !this.shoot) {
        const a = Math.random() * 6.283, el = 30 + Math.random() * 45; const p0 = Constellation.dir((a * 180 / Math.PI) % 360, el), tan = new THREE.Vector3().crossVectors(p0, new THREE.Vector3(0, 1, 0)).normalize(); if (p0.distanceTo(this.center) < .55) { this.shootT = 1; } else this.shoot = { p: p0, v: tan.multiplyScalar((Math.random() < .5 ? 1 : -1) * (.55 + Math.random() * .3)).add(new THREE.Vector3(0, -.4, 0)).normalize().multiplyScalar(.9 + Math.random() * .5), t: 0, dur: .8 + Math.random() * .5 };
      }
    }
    if (this.shoot) {
      const s = this.shoot; s.t += dt; const k = s.t / s.dur; if (k >= 1) { this.shoot = null; this.shootLine.visible = false; this.shootT = 22 + Math.random() * 40; return; }
      const head = s.p.clone().addScaledVector(s.v, k * .45).normalize(), tail = s.p.clone().addScaledVector(s.v, Math.max(0, k * .45 - .09)).normalize();
      const a = this.shootLine.geometry.attributes.position.array; a.set([tail.x * 880, tail.y * 880, tail.z * 880, head.x * 880, head.y * 880, head.z * 880]); this.shootLine.geometry.attributes.position.needsUpdate = true;
      this.shootLine.material.opacity = Math.sin(Math.PI * k) * .9; this.shootLine.visible = true;
    }
  }
  dispose() { this.group.traverse(o => { o.geometry && o.geometry.dispose(); o.material && o.material.dispose(); }); this.scene.remove(this.group); }
}
