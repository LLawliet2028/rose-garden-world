// Pond: analytic-sky reflections (no scene re-render), scrolling normals, ripple rings, lily pads and reeds.
import * as THREE from 'three';
import { SKY_GLSL } from './sky.js';
import { WORLD, QUALITY } from './config.js';
import { pondRadiusAt, pondField, WATER_Y, groundHeight, rngFor, addCollider } from './world.js';
import { tex, addWind, shared } from './materials.js';
import { cardGeo } from './cards.js';
import { lerp, smooth, clamp } from './noise.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const VS = /* glsl */`
varying vec3 vW; varying vec2 vP; varying vec4 vRefl; uniform mat4 uTexMat;
#include <fog_pars_vertex>
void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; vP = position.xz; vRefl = uTexMat * w; vec4 mvPosition = viewMatrix * w; gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const FS = /* glsl */`
precision highp float;
varying vec3 vW; varying vec2 vP; varying vec4 vRefl; uniform sampler2D tRefl; uniform float uReflAmt;
uniform sampler2D tNormal, tDepth; uniform float uTime; uniform vec4 uRip[6]; uniform vec3 uDeep, uShallow; uniform float uAmb, uLightI, uDepthScale; uniform vec3 uLightDir, uLightCol; uniform vec2 uCenter; uniform vec3 uRect;
${SKY_GLSL}
#include <fog_pars_fragment>
float ripH(vec2 p){ float h = 0.0; for (int i = 0; i < 6; i++){ vec4 r = uRip[i]; float age = uTime - r.z; if (age > 0.0 && age < 9.0) { float d = length(p - r.xy), front = age * 0.55; float e = d - front; h += r.w * exp(-age * 0.55) * exp(-e * e * 7.0) * sin(d * 22.0 - age * 11.0); } } return h; }
// tileable caustic web (light focused by the moving surface, falling on the bed)
float caustic(vec2 p, float t){ vec2 i = p; float c = 1.0; float inten = 0.006; for (int n = 0; n < 4; n++){ float tt = t * (1.0 - (3.5 / float(n + 1))); i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x)); c += 1.0 / length(vec2(p.x / (sin(i.x + tt) / inten), p.y / (cos(i.y + tt) / inten))); } c /= 4.0; c = clamp(1.17 - pow(max(c, 0.0), 1.4), 0.0, 1.0); return pow(c, 8.0); }
void main(){
  vec3 V = normalize(cameraPosition - vW);
  vec2 duv = (vW.xz - uRect.xy) / uRect.z + 0.5;
  float dep = texture2D(tDepth, duv).r * uDepthScale;            // metres of water above the bed here (0 on the bank)
  float edge = smoothstep(0.0, 0.05, dep);                        // the water dissolves into the bank, no hard sheet edge
  vec2 uv1 = vW.xz * 0.21 + vec2(uTime * 0.012, uTime * 0.007), uv2 = vW.xz * 0.53 - vec2(uTime * 0.016, -uTime * 0.01), uv3 = vW.xz * 1.9 + vec2(uTime * 0.03, -uTime * 0.02);
  vec3 n1 = texture2D(tNormal, uv1).xyz * 2.0 - 1.0, n2 = texture2D(tNormal, uv2).xyz * 2.0 - 1.0, n3 = texture2D(tNormal, uv3).xyz * 2.0 - 1.0;
  vec3 N = normalize(vec3((n1.x + n2.x) * 0.3, 1.0, (n1.y + n2.y) * 0.3));
  float e = 0.03; vec2 q = vW.xz; float h0 = ripH(q), hx = ripH(q + vec2(e, 0.0)), hz = ripH(q + vec2(0.0, e));
  N = normalize(N + vec3(-(hx - h0) / e, 0.0, -(hz - h0) / e) * 0.5);
  vec3 Ng = normalize(N + vec3(n3.x, 0.0, n3.y) * 0.22);           // sparkle normal
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float F = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
  vec3 R = reflect(-V, N); R.y = abs(R.y);
  vec3 refl = skyColor(R);
  // banks and trees mirrored near the horizon: dark green, lit warmly by the low sun
  vec3 bank = vec3(0.05, 0.07, 0.04) * (0.5 + uAmb) + uLightCol * uLightI * 0.05;
  vec3 analytic = mix(refl, bank + refl * 0.14, (1.0 - smoothstep(0.02, 0.2, R.y)) * 0.8 * smoothstep(0.0, 0.5, ndv + 0.35));
  // true mirror of the sky, trees, banks and bench, rippled by the surface normal; falls back to the analytic sky when off-screen or disabled
  vec2 ruv = vRefl.xy / vRefl.w; float dist = 0.012 + 0.03 * (1.0 - ndv);
  vec2 off = N.xz * dist + (n3.xy) * 0.006;
  vec3 mir = texture2D(tRefl, ruv + off).rgb * 0.4 + texture2D(tRefl, ruv + off * 1.9 + vec2(0.0015, 0.0)).rgb * 0.3 + texture2D(tRefl, ruv + off * 0.6 - vec2(0.0015, 0.0)).rgb * 0.3;
  float inside = smoothstep(0.0, 0.06, ruv.x) * smoothstep(1.0, 0.94, ruv.x) * smoothstep(0.0, 0.06, ruv.y) * smoothstep(1.0, 0.94, ruv.y) * step(0.0, vRefl.w);
  refl = mix(analytic, mir, uReflAmt * inside);
  float absorb = 1.0 - exp(-dep * 2.6);
  vec3 body = mix(uShallow, uDeep, 1.0 - exp(-dep * 1.5)) * uAmb;
  float lit = uLightI * smoothstep(-0.02, 0.2, uLightDir.y);
  body += uLightCol * lit * 0.05 * (1.0 - absorb);                // warm light scattered in the shallows
  float c = caustic(vW.xz * 0.9, uTime * 0.5) * lit * (1.0 - absorb) * 0.75;
  refl *= 0.78;
  vec3 col = mix(body, refl, clamp(F * 1.1 + 0.04, 0.0, 1.0));
  col += uLightCol * c * 0.45;
  vec3 Rg = reflect(-V, Ng); Rg.y = abs(Rg.y);
  float sd = max(dot(Rg, uLightDir), 0.0);
  col += uLightCol * (pow(sd, 900.0) * 3.5 + pow(sd, 60.0) * 0.9 + pow(sd, 14.0) * 0.16) * uLightI;   // glitter road toward the sun
  float alpha = clamp(F * 0.9 + absorb * 0.93 + 0.04, 0.0, 1.0) * edge;
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _p = new THREE.Vector3();
export async function buildPond(scene, sky, terrain) {
  const P = WORLD.pond, seg = QUALITY.pondSeg, rings = 16, pos = [], idx = [];
  pos.push(P.x, WATER_Y, P.z);
  for (let r = 1; r <= rings; r++) for (let i = 0; i < seg; i++) { const a = i / seg * Math.PI * 2, R = pondRadiusAt(a) * 1.06 * r / rings; pos.push(P.x + Math.cos(a) * R, WATER_Y, P.z + Math.sin(a) * R / 1.15); }
  for (let i = 0; i < seg; i++) idx.push(0, 1 + (i + 1) % seg, 1 + i);
  for (let r = 1; r < rings; r++) for (let i = 0; i < seg; i++) { const a = 1 + (r - 1) * seg + i, b = 1 + (r - 1) * seg + (i + 1) % seg, c = a + seg, d = b + seg; idx.push(a, b, c, b, d, c); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  // bed depth map (metres of water over the bed), baked from the analytic terrain so the shader knows where the bank is
  const RECT = 24, DR = 192, dd = new Uint8Array(DR * DR), DS = 1.5;
  for (let j = 0; j < DR; j++) for (let i = 0; i < DR; i++) { const x = P.x + ((i + .5) / DR - .5) * RECT, z = P.z + ((j + .5) / DR - .5) * RECT; dd[j * DR + i] = pondField(x, z) > .985 ? 0 : Math.round(clamp((WATER_Y - groundHeight(x, z)) / DS, 0, 1) * 255); }
  const dtex = new THREE.DataTexture(dd, DR, DR, THREE.RedFormat, THREE.UnsignedByteType); dtex.magFilter = dtex.minFilter = THREE.LinearFilter; dtex.wrapS = dtex.wrapT = THREE.ClampToEdgeWrapping; dtex.needsUpdate = true;
  const nrm = await tex('water_normal');
  const rip = Array.from({ length: 6 }, () => new THREE.Vector4(0, 0, -99, 0));
  const u = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { tNormal: { value: nrm }, tRefl: { value: null }, uTexMat: { value: new THREE.Matrix4() }, uReflAmt: { value: 0 }, tDepth: { value: dtex }, uRect: { value: new THREE.Vector3(P.x, P.z, RECT) }, uDepthScale: { value: DS }, uTime: shared.uTime, uRip: { value: rip }, uDeep: { value: new THREE.Color(.004, .02, .024) }, uShallow: { value: new THREE.Color(.03, .08, .06) }, uAmb: { value: 1 }, uLightI: { value: 1 }, uLightDir: { value: new THREE.Vector3(0, 1, 0) }, uLightCol: { value: new THREE.Color() }, uCenter: { value: new THREE.Vector2(P.x, P.z) } }]);
  Object.assign(u, sky.u);   // share sky uniforms (same objects => always consistent with the dome)
  const mat = new THREE.ShaderMaterial({ uniforms: u, vertexShader: VS, fragmentShader: FS, transparent: true, fog: true, depthWrite: false });
  const mesh = new THREE.Mesh(g, mat); mesh.renderOrder = 2; scene.add(mesh);
  // lily pads
  const rng = rngFor(21), lily = await tex('lily', { srgb: true, repeat: false });
  const pads = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: lily, alphaTest: .4, side: THREE.DoubleSide, roughness: .45 }), 30);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), p = new THREE.Vector3();
  let n = 0; for (let i = 0; i < 30; i++) {
    const a = (rng() < .6 ? 2.2 + rng() * 2.2 : rng() * 6.28), R = pondRadiusAt(a) * (.35 + rng() * .5), x = P.x + Math.cos(a) * R, z = P.z + Math.sin(a) * R / 1.15;
    m.compose(p.set(x, WATER_Y + .012, z), q.setFromEuler(e.set(0, rng() * 6.28, 0)), s.setScalar(.22 + rng() * .24)); pads.setMatrixAt(n++, m);
  }
  pads.receiveShadow = true; pads.computeBoundingSphere(); scene.add(pads);
  // reeds around the shore (undergrowth atlas, cell 4)
  const at = await tex('undergrowth', { srgb: true, repeat: false });
  const reedMat = new THREE.MeshStandardMaterial({ map: at, alphaTest: .45, alphaToCoverage: QUALITY.msaa, side: THREE.DoubleSide, roughness: .8, vertexColors: false });
  addWind(reedMat, { h: 'clamp(position.y * 0.6, 0.0, 1.0)', amp: .07, flutter: .004, key: 'reed' });
  const reeds = new THREE.InstancedMesh(cardGeo(4, 1.1, 1.6, 3, .12), reedMat, 90); n = 0;
  for (let i = 0; i < 90; i++) {
    const a = (rng() < .7 ? 3.9 + (rng() - .5) * 2.4 : rng() * 6.28), R = pondRadiusAt(a) * (.93 + rng() * .15), x = P.x + Math.cos(a) * R, z = P.z + Math.sin(a) * R / 1.15;
    if (Math.hypot(x - WORLD.bench.x, z - WORLD.bench.z) < 7.5) { reeds.setMatrixAt(n++, m.makeScale(0, 0, 0)); continue; }   // keep the view from the bench open
    m.compose(p.set(x, groundHeight(x, z) - .02, z), q.setFromEuler(e.set(0, rng() * 6.28, 0)), s.setScalar(.6 + rng() * .7)); reeds.setMatrixAt(n++, m);
  }
  reeds.computeBoundingSphere(); scene.add(reeds);

  // ---------------------------------------------------------------- lotus flowers on a few of the pads
  const padPos = []; { const mm = new THREE.Matrix4(), pp = new THREE.Vector3(); for (let i = 0; i < pads.count; i++) { pads.getMatrixAt(i, mm); pp.setFromMatrixPosition(mm); padPos.push(pp.clone()); } }
  const petal = (len, wid, curl) => { const g = new THREE.PlaneGeometry(1, 1, 3, 6), pa = g.attributes.position, col = new Float32Array(pa.count * 3), c0 = new THREE.Color(1, .96, .9), c1 = new THREE.Color(.96, .45, .62), cc = new THREE.Color();
    for (let i = 0; i < pa.count; i++) { const u = pa.getX(i), v = pa.getY(i) + .5, w = Math.sin(Math.PI * Math.pow(.08 + .92 * v, .75)) * wid; pa.setXYZ(i, u * w * (1 - .25 * v * v), v * len, curl * v * v * len); cc.copy(c0).lerp(c1, Math.pow(v, 1.5)); col.set([cc.r, cc.g, cc.b], i * 3); }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals(); return g; };
  const parts = [], mat4 = new THREE.Matrix4(), eul = new THREE.Euler();
  for (const [count, tilt, len, wid, curl, rot0] of [[9, 1.05, .34, .17, -.28, 0], [7, .72, .3, .16, -.2, .3], [5, .38, .24, .14, -.1, .1]]) for (let k = 0; k < count; k++) {
    const g = petal(len, wid, curl); mat4.makeRotationFromEuler(eul.set(-(Math.PI / 2 - tilt), 0, 0)); g.applyMatrix4(mat4); g.applyMatrix4(mat4.makeRotationY(rot0 + k / count * Math.PI * 2)); parts.push(g); }
  const centre = new THREE.ConeGeometry(.07, .12, 10, 1, true).translate(0, .06, 0), cca = new Float32Array(centre.attributes.position.count * 3); for (let i = 0; i < cca.length; i += 3) cca.set([1, .8, .25], i); centre.setAttribute('color', new THREE.BufferAttribute(cca, 3)); parts.push(centre.toNonIndexed ? centre : centre);
  const flowerGeo = mergeGeometries(parts.map(g => g.index ? g.toNonIndexed() : g), false);
  const flowerMat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: .55, emissive: new THREE.Color(.5, .12, .22), emissiveIntensity: 0 });
  const nFl = Math.min(8, padPos.length), flowers = new THREE.InstancedMesh(flowerGeo, flowerMat, nFl), fr = rngFor(33);
  for (let i = 0; i < nFl; i++) { const pp = padPos[(i * 3 + 1) % padPos.length]; mat4.compose(new THREE.Vector3(pp.x, WATER_Y + .03, pp.z), new THREE.Quaternion().setFromEuler(eul.set(0, fr() * 6.28, 0)), new THREE.Vector3().setScalar(.8 + fr() * .5)); flowers.setMatrixAt(i, mat4); }
  flowers.castShadow = false; flowers.computeBoundingSphere(); scene.add(flowers);

  // ---------------------------------------------------------------- submerged reeds and pondweed (seen through the water, so the bed has life)
  const weedMat = new THREE.MeshStandardMaterial({ map: at, alphaTest: .45, side: THREE.DoubleSide, roughness: .8, color: new THREE.Color(.75, .95, .7) });
  const weeds = new THREE.InstancedMesh(cardGeo(4, .9, 1.0, 2, .1), weedMat, 70); n = 0;
  for (let i = 0; i < 70; i++) { const a = rng() * 6.28, R = pondRadiusAt(a) * (.35 + rng() * .5), x = P.x + Math.cos(a) * R, z = P.z + Math.sin(a) * R / 1.15, g = groundHeight(x, z);
    if (WATER_Y - g < .25) { weeds.setMatrixAt(n++, m.makeScale(0, 0, 0)); continue; }
    m.compose(p.set(x, g - .02, z), q.setFromEuler(e.set(0, rng() * 6.28, 0)), s.set(.5 + rng() * .5, Math.min(1.1, (WATER_Y - g) * 1.15) * (.8 + rng() * .5), .5 + rng() * .5)); weeds.setMatrixAt(n++, m); }
  weeds.computeBoundingSphere(); scene.add(weeds);

  // ---------------------------------------------------------------- koi drifting under the surface
  const koiGeo = new THREE.CapsuleGeometry(.07, .3, 4, 10).rotateZ(Math.PI / 2).scale(1, .55, .9);
  const koiMat = new THREE.MeshStandardMaterial({ roughness: .4, metalness: 0 }), NK = 6, koi = new THREE.InstancedMesh(koiGeo, koiMat, NK);
  const koiCols = [0xe8601c, 0xf4efe4, 0xe0902a, 0xd8d2c4, 0xe8601c, 0xc84a1c]; koiCols.forEach((c, i) => koi.setColorAt(i, new THREE.Color(c)));
  const koiSt = Array.from({ length: NK }, (_, i) => ({ r: .25 + .35 * ((i * .37) % 1), sp: .07 + .04 * ((i * .61) % 1), ph: i * 1.7, ax: 1 + .25 * ((i * .43) % 1), dy: .18 + .12 * ((i * .29) % 1) }));
  koi.frustumCulled = false; scene.add(koi);

  // ---------------------------------------------------------------- floating paper lanterns and drifting petals (the romantic part)
  const lanternMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, .62, .28) });
  const lGeo = new THREE.SphereGeometry(.075, 14, 10).scale(1, 1.15, 1), baseGeo = new THREE.CylinderGeometry(.09, .09, .016, 14).translate(0, -.085, 0);
  const lant = [], lGroup = new THREE.Group(); scene.add(lGroup);
  const glowTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,190,110,.9)'); gr.addColorStop(.35, 'rgba(255,150,70,.28)'); gr.addColorStop(1, 'rgba(255,120,50,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
  const B = WORLD.bench, toBench = Math.atan2((B.z - P.z) * 1.15, B.x - P.x);
  for (let i = 0; i < 7; i++) { const a = toBench + (i - 3) * .17 + Math.sin(i * 2.3) * .07, f = .38 + (i % 3) * .14, R = pondRadiusAt(a) * f, x0 = P.x + Math.cos(a) * R, z0 = P.z + Math.sin(a) * R / 1.15;
    const g = new THREE.Group(), body = new THREE.Mesh(lGeo, lanternMat), base = new THREE.Mesh(baseGeo, new THREE.MeshStandardMaterial({ color: 0x3a2a1c, roughness: .8 })), glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: .6 })); glow.scale.setScalar(.55); g.add(base, body, glow); g.position.set(x0, WATER_Y + .09, z0); lGroup.add(g); lant.push({ g, x0, z0, ph: i * 1.9, glow }); }
  const NP = 70, petalMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(.95, .5, .6), roughness: .6, side: THREE.DoubleSide }), petals = new THREE.InstancedMesh(new THREE.CircleGeometry(.045, 7).scale(1, 1.5, 1).rotateX(-Math.PI / 2), petalMat, NP), pst = [];
  for (let i = 0; i < NP; i++) { const a = rng() * 6.28, R = pondRadiusAt(a) * (.15 + rng() * .65); pst.push({ x: P.x + Math.cos(a) * R, z: P.z + Math.sin(a) * R / 1.15, r: rng() * 6.28, v: .01 + rng() * .02, w: rng() * 6.28 }); }
  petals.frustumCulled = false; scene.add(petals);
  let nextRip = 0, ripT = 3;
  const out = {
    mesh, uniforms: u, noReflect: [mesh, pads, flowers, weeds, koi, petals], drop(x, z, amp = 1) { rip[nextRip].set(x, z, shared.uTime.value, .0065 * amp); nextRip = (nextRip + 1) % rip.length; },
    update(dt, time, state) {
      u.uAmb.value = .4 + .9 * state.sunUp + .2 * (1 - state.night) + .12; u.uLightDir.value.copy(sky.lightDir); u.uLightCol.value.copy(sky.sun.color); u.uLightI.value = Math.min(1, sky.sun.intensity / 3);
      const t = time, mmx = _m4, qq = _q, ee = _e, ss = _v, pp = _p;
      // koi: slow lissajous loops, always heading along their path
      for (let i = 0; i < NK; i++) { const k = koiSt[i], a = t * k.sp + k.ph, rx = pondRadiusAt(a) * k.r * .9, x = P.x + Math.cos(a) * rx * k.ax, z = P.z + Math.sin(a * 1.0) * rx / 1.15, hd = Math.atan2(-Math.cos(a) * 1.0, -Math.sin(a) * k.ax);
        const g = groundHeight(x, z), y = Math.max(g + .08, WATER_Y - k.dy); mmx.compose(pp.set(x, y, z), qq.setFromEuler(ee.set(0, hd + Math.sin(t * 2.2 + i) * .08, Math.sin(t * 3 + i) * .06)), ss.setScalar(.9 + .3 * (i % 3) * .3)); koi.setMatrixAt(i, mmx); }
      koi.instanceMatrix.needsUpdate = true; koiMat.opacity = 1;
      // lanterns bob and drift a few centimetres; they glow more as the light goes
      const lan = state.lantern; lanternMat.color.setRGB(1, .5 - .08 * lan, .2).multiplyScalar(.5 + .5 * lan);
      for (const L of lant) { L.g.position.set(L.x0 + Math.sin(t * .13 + L.ph) * .22, WATER_Y + .085 + Math.sin(t * .9 + L.ph) * .006, L.z0 + Math.cos(t * .11 + L.ph * 1.3) * .2); L.g.rotation.z = Math.sin(t * .8 + L.ph) * .03; L.glow.material.opacity = (.18 + .6 * lan) * (.92 + .08 * Math.sin(t * 3.1 + L.ph)); L.glow.position.y = .06; }
      // petals: a slow drift on the surface, never leaving the pond
      for (let i = 0; i < NP; i++) { const k = pst[i]; k.x += Math.cos(k.w + t * .05) * k.v * dt; k.z += Math.sin(k.w * 1.3 + t * .04) * k.v * dt; const fx = pondField(k.x, k.z); if (fx > .85) { k.x += (P.x - k.x) * .02 * dt * 10; k.z += (P.z - k.z) * .02 * dt * 10; } k.r += .02 * dt; mmx.compose(pp.set(k.x, WATER_Y + .004 + Math.sin(t * .7 + k.w) * .002, k.z), qq.setFromEuler(ee.set(0, k.r, 0)), ss.setScalar(1)); petals.setMatrixAt(i, mmx); }
      petals.instanceMatrix.needsUpdate = true; flowerMat.emissiveIntensity = .35 * lan;
      ripT -= dt; if (ripT < 0) { ripT = 5 + Math.random() * 9; const a = Math.random() * 6.28, R = pondRadiusAt(a) * Math.random() * .8; out.drop(P.x + Math.cos(a) * R, P.z + Math.sin(a) * R / 1.15, .6 + Math.random() * .5); }
    },
  };
  return out;
}
