// One sky/lighting model drives everything: dome shader, ambient stars, sun/moon light, fog, IBL, lanterns, exposure.
// Time of day `tod`: 0 = golden hour, 1 = blue hour, 2 = midnight (continuous in between).
import * as THREE from 'three';
import { QUALITY, REDUCED_MOTION } from './config.js';
import { mulberry32, lerp, smooth, clamp } from './noise.js';

const C = h => new THREE.Color(h);
const KEYS = [
  { // golden hour
    sunEl: 10, sunAz: 252, sunCol: C(0xffa65e), sunI: 3.4, moonEl: -8, moonAz: 118, moonI: 0, moonVis: 0,
    zenith: C(0x5a7cbc), horizon: C(0xf4a98a), ground: C(0x8a7468), glow: C(0xff8248).multiplyScalar(.62),
    fog: C(0xe0a890), fogD: .0105, hemiSky: C(0xa9c4ee), hemiGnd: C(0x6d5a3c), hemiI: .42, env: 1.0, exposure: .88, stars: 0, lantern: 0, cloud: .55, cloudLit: C(0xffb77a),
  },
  { // blue hour
    sunEl: -4.5, sunAz: 262, sunCol: C(0xff8050), sunI: .0, moonEl: 20, moonAz: 118, moonI: .34, moonVis: .5,
    zenith: C(0x1b3068), horizon: C(0x7c78a8), ground: C(0x2d3150), glow: C(0xff7048).multiplyScalar(.5),
    fog: C(0x5c628e), fogD: .0145, hemiSky: C(0x5a74b8), hemiGnd: C(0x232a3e), hemiI: .5, env: .55, exposure: 1.0, stars: .32, lantern: .75, cloud: .3, cloudLit: C(0xc07a90),
  },
  { // midnight
    sunEl: -28, sunAz: 270, sunCol: C(0x000000), sunI: 0, moonEl: 36, moonAz: 118, moonI: .78, moonVis: 1,
    zenith: C(0x040a22), horizon: C(0x0d1a3c), ground: C(0x070b18), glow: C(0x000000),
    fog: C(0x0a1330), fogD: .0135, hemiSky: C(0x2a3f7a), hemiGnd: C(0x0a0f1c), hemiI: .34, env: .3, exposure: 1.25, stars: 1, lantern: 1, cloud: .05, cloudLit: C(0x445a90),
  },
];
// Sunset: the sun touches the horizon, rose and violet bands, a rosy glow and pink fog. Blended in the middle of golden -> blue hour.
const SUNSET = { sunEl: 2.2, sunAz: 256, sunCol: C(0xff6a38), sunI: 2.0, moonEl: 8, moonAz: 118, moonI: .08, moonVis: .1,
  zenith: C(0x4a4d96), horizon: C(0xff8f7e), ground: C(0x5a4658), glow: C(0xff4f58).multiplyScalar(.95),
  fog: C(0xd98a96), fogD: .0125, hemiSky: C(0x9a8ac8), hemiGnd: C(0x5a3c3c), hemiI: .44, env: .82, exposure: .95, stars: .04, lantern: .32, cloud: .6, cloudLit: C(0xff7f98) };
const _c = new THREE.Color();
function mixKeys(t, f) {
  t = clamp(t, 0, 2); let i = Math.min(1, Math.floor(t)), u = t - i, a = KEYS[i], b = KEYS[i + 1];
  if (i === 0) { if (u < .5) { b = SUNSET; u *= 2; } else { a = SUNSET; u = (u - .5) * 2; } }
  const o = {};
  for (const k of Object.keys(a)) {
    if (a[k].isColor) o[k] = a[k].clone().lerp(b[k], u);
    else o[k] = lerp(a[k], b[k], u);
  }
  return o;
}

export const SKY_GLSL = /* glsl */`
uniform vec3 uSunDir, uMoonDir, uZenith, uHorizon, uGround, uSunColor, uGlow, uMoonColor;
uniform float uSunVis, uMoonVis;
vec3 skyColor(vec3 d){
  float up = clamp(d.y, 0.0, 1.0);
  vec3 col = mix(uHorizon, uZenith, pow(up, 0.5));
  col = mix(col, uGround, smoothstep(0.0, -0.22, d.y));
  float sd = max(dot(d, uSunDir), 0.0);
  col += uSunColor * (pow(sd, 5.0) * 0.2 + pow(sd, 48.0) * 0.55 + smoothstep(0.99962, 0.99985, sd) * 9.0) * uSunVis;
  float az = max(dot(normalize(vec3(d.x, 0.0, d.z) + 1e-5), normalize(vec3(uSunDir.x, 0.0, uSunDir.z) + 1e-5)), 0.0);
  col += uGlow * pow(az, 2.5) * exp(-abs(d.y) * 4.0);
  float md = dot(d, uMoonDir);
  col += uMoonColor * (smoothstep(0.99955, 0.99972, md) * 2.4 + pow(max(md, 0.0), 220.0) * 0.12 + pow(max(md, 0.0), 14.0) * 0.02) * uMoonVis;
  return col;
}`;

const DOME_VS = /* glsl */`varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * p; gl_Position.z = gl_Position.w * 0.9999999; }`;
const DOME_FS = /* glsl */`
precision highp float; varying vec3 vDir; uniform float uTime, uStars, uCloud; uniform vec3 uCloudLit;
${SKY_GLSL}
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++){ s += a * vn(p); p = p * 2.03 + 11.7; a *= 0.5; } return s; }
void main(){
  vec3 d = normalize(vDir);
  vec3 col = skyColor(d);
  // thin high clouds lit from below by the low sun
  if (uCloud > 0.01 && d.y > 0.02) {
    vec2 p = d.xz / (d.y + 0.25) * 1.6 + vec2(uTime * 0.004, 0.0);
    float n = fbm(p * 1.3 + fbm(p * 0.6) * 1.2);
    float c = smoothstep(0.52, 0.8, n) * uCloud * smoothstep(0.02, 0.25, d.y);
    float lit = pow(max(dot(d, uSunDir), 0.0), 2.0) * uSunVis + 0.25;
    col = mix(col, mix(uHorizon * 0.9, uCloudLit, lit), c * 0.75);
  }
  // faint milky way band + airglow near midnight
  if (uStars > 0.01 && d.y > -0.05) {
    vec3 n = normalize(vec3(0.35, 0.78, 0.52));
    float band = exp(-pow(dot(d, n) * 5.2, 2.0));
    float cloudy = fbm(d.xz * 9.0 / (abs(d.y) + 0.6) + d.y * 5.0);
    col += vec3(0.16, 0.2, 0.34) * band * (0.35 + 0.65 * cloudy) * 0.16 * uStars;
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const STAR_VS = /* glsl */`
attribute float aMag; attribute float aPhase; attribute vec3 aCol; uniform float uTime, uPx, uVis, uTwinkle; varying float vA; varying vec3 vC;
void main(){
  vec4 p = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; gl_Position.z = gl_Position.w * 0.99999;
  float tw = 1.0 - uTwinkle * (0.5 + 0.5 * sin(uTime * (1.2 + aPhase * 2.2) + aPhase * 40.0)) * (0.25 + 0.5 * aPhase);
  vA = aMag * tw * uVis; vC = aCol;
  gl_PointSize = max(1.0, uPx * (0.9 + aMag * 2.4));
}`;
const STAR_FS = /* glsl */`
precision highp float; varying float vA; varying vec3 vC;
void main(){
  vec2 q = gl_PointCoord - 0.5; float d = length(q) * 2.0; float a = smoothstep(1.0, 0.0, d); a *= a;
  gl_FragColor = vec4(vC * a * vA, 1.0);
  #include <colorspace_fragment>
}`;

export class Sky {
  constructor(renderer, scene) {
    this.renderer = renderer; this.scene = scene; this.tod = 0; this.target = 0; this.speed = 0;
    this.u = {
      uSunDir: { value: new THREE.Vector3() }, uMoonDir: { value: new THREE.Vector3() }, uZenith: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() },
      uGround: { value: new THREE.Color() }, uSunColor: { value: new THREE.Color() }, uGlow: { value: new THREE.Color() }, uMoonColor: { value: new THREE.Color(0xbfd2ff) },
      uSunVis: { value: 1 }, uMoonVis: { value: 0 }, uTime: { value: 0 }, uStars: { value: 0 }, uCloud: { value: .5 }, uCloudLit: { value: new THREE.Color() },
    };
    const mat = new THREE.ShaderMaterial({ uniforms: this.u, vertexShader: DOME_VS, fragmentShader: DOME_FS, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1000, 48, 24), mat); this.dome.renderOrder = -100; this.dome.frustumCulled = false; scene.add(this.dome);
    // lights
    this.sun = new THREE.DirectionalLight(0xffffff, 3); this.sun.castShadow = true;
    const sc = this.sun.shadow.camera; sc.left = sc.bottom = -24; sc.right = sc.top = 24; sc.near = 1; sc.far = 140;
    this.sun.shadow.mapSize.set(QUALITY.shadow, QUALITY.shadow); this.sun.shadow.bias = -.0004; this.sun.shadow.normalBias = .04; this.sun.shadow.radius = 3;
    scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, .4); scene.add(this.hemi);
    scene.fog = new THREE.FogExp2(0xaaaaaa, .01);
    this.buildStars();
    // IBL: render the dome alone into a PMREM
    this.pmrem = new THREE.PMREMGenerator(renderer); this.envScene = new THREE.Scene();
    const envMat = mat.clone(); envMat.uniforms = this.u; envMat.depthTest = false; this.envScene.add(new THREE.Mesh(this.dome.geometry, envMat));
    this.envRT = null; this.envTod = -9; this.envAge = 99;
    this.state = {};
    this.apply(0, 0);
  }
  buildStars() {
    const n = QUALITY.ambientStars, rng = mulberry32(99), pos = new Float32Array(n * 3), mag = new Float32Array(n), ph = new Float32Array(n), col = new Float32Array(n * 3);
    const band = new THREE.Vector3(.35, .78, .52).normalize();
    for (let i = 0; i < n; i++) {
      let v;
      do { v = new THREE.Vector3(rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1); } while (v.lengthSq() > 1 || v.lengthSq() < .01);
      v.normalize(); if (v.y < -.08) v.y = -v.y * .6 - .05;
      // thicken the stars toward the galactic band
      if (rng() < .5) { const t = v.dot(band); v.addScaledVector(band, -t * (.6 + .3 * rng())).normalize(); }
      pos[i * 3] = v.x * 960; pos[i * 3 + 1] = v.y * 960; pos[i * 3 + 2] = v.z * 960;
      const m = Math.pow(rng(), 3.2); mag[i] = .12 + m * .9; ph[i] = rng();
      const k = rng(), c = k < .6 ? [.8, .88, 1] : k < .85 ? [1, .95, .85] : [1, .8, .62];
      col.set(c, i * 3);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aMag', new THREE.BufferAttribute(mag, 1)); g.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1)); g.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
    this.starU = { uTime: this.u.uTime, uPx: { value: 1.4 }, uVis: { value: 0 }, uTwinkle: { value: REDUCED_MOTION ? 0 : .55 } };
    const m = new THREE.ShaderMaterial({ uniforms: this.starU, vertexShader: STAR_VS, fragmentShader: STAR_FS, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    this.stars = new THREE.Points(g, m); this.stars.frustumCulled = false; this.stars.renderOrder = -90; this.scene.add(this.stars);
  }
  useTime(u) { this.u.uTime = u; this.starU.uTime = u; }
  setPixelScale(px) { this.starU.uPx.value = px; }
  setTarget(t, seconds = 8) { this.target = t; this.speed = Math.abs(t - this.tod) / Math.max(.01, REDUCED_MOTION ? Math.min(seconds, 1.5) : seconds); }
  dirFrom(el, az, out) { const e = el * Math.PI / 180, a = az * Math.PI / 180; return out.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)); }
  apply(tod) {
    const k = mixKeys(tod), u = this.u;
    this.dirFrom(k.sunEl, k.sunAz, u.uSunDir.value); this.dirFrom(k.moonEl, k.moonAz, u.uMoonDir.value);
    u.uZenith.value.copy(k.zenith); u.uHorizon.value.copy(k.horizon); u.uGround.value.copy(k.ground); u.uSunColor.value.copy(k.sunCol); u.uGlow.value.copy(k.glow);
    u.uSunVis.value = smooth(-5, 2, k.sunEl); u.uMoonVis.value = k.moonVis; u.uCloud.value = k.cloud; u.uCloudLit.value.copy(k.cloudLit); u.uStars.value = k.stars;
    this.starU.uVis.value = k.stars * .9;
    // main directional light: sun while it is above the horizon, moon after
    const sunUp = smooth(-3.5, 3.5, k.sunEl);
    this.sun.color.copy(k.sunCol).lerp(new THREE.Color(0xa9c0ff), 1 - sunUp);
    const sunI = k.sunI * sunUp, moonI = k.moonI * (1 - sunUp) * smooth(-2, 10, k.moonEl);
    this.sun.intensity = sunI + moonI + .02;
    const dir = u.uSunDir.value.clone().lerp(u.uMoonDir.value, 1 - sunUp).normalize();
    this.lightDir = dir; this.sunUp = sunUp;
    this.hemi.color.copy(k.hemiSky); this.hemi.groundColor.copy(k.hemiGnd); this.hemi.intensity = k.hemiI;
    this.scene.fog.color.copy(k.fog); this.scene.fog.density = k.fogD;
    this.scene.environmentIntensity = k.env; this.renderer.toneMappingExposure = k.exposure;
    this.state = { lantern: k.lantern, stars: k.stars, sunUp, night: smooth(1, 2, tod), dusk: smooth(0, 1, tod), sunI, fogColor: k.fog };
  }
  updateEnv(force) {
    if (!force && (Math.abs(this.tod - this.envTod) < .035 || this.envAge < .4)) return;
    const rt = this.pmrem.fromScene(this.envScene, 0, 1, 2000); if (this.envRT) this.envRT.dispose(); this.envRT = rt; this.scene.environment = rt.texture; this.envTod = this.tod; this.envAge = 0;
  }
  // focus: point the shadow camera follows (usually just in front of the camera)
  update(dt, camera, focus, time) {
    this.u.uTime.value = time; this.envAge += dt;
    if (this.tod !== this.target) { const d = this.target - this.tod; this.tod += Math.sign(d) * Math.min(Math.abs(d), this.speed * dt); }
    this.apply(this.tod);
    this.dome.position.copy(camera.position); this.stars.position.copy(camera.position);
    // shadow frustum follows the viewer on a texel grid to avoid shimmering
    const L = this.lightDir, ext = 24, tex = ext * 2 / QUALITY.shadow, f = focus;
    this.sun.target.position.set(Math.round(f.x / tex) * tex, f.y, Math.round(f.z / tex) * tex); this.sun.target.updateMatrixWorld();
    this.sun.position.copy(this.sun.target.position).addScaledVector(L, 70);
    this.sun.castShadow = this.sun.intensity > .06 && L.y > .02;
    this.updateEnv(false);
  }
}
