// Pond: analytic-sky reflections (no scene re-render), scrolling normals, ripple rings, lily pads and reeds.
import * as THREE from 'three';
import { SKY_GLSL } from './sky.js';
import { WORLD, QUALITY } from './config.js';
import { pondRadiusAt, WATER_Y, groundHeight, rngFor, addCollider } from './world.js';
import { tex, addWind, shared } from './materials.js';
import { cardGeo } from './cards.js';
import { lerp } from './noise.js';

const VS = /* glsl */`
varying vec3 vW; varying vec2 vP;
#include <fog_pars_vertex>
void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; vP = position.xz; vec4 mvPosition = viewMatrix * w; gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const FS = /* glsl */`
precision highp float;
varying vec3 vW; varying vec2 vP;
uniform sampler2D tNormal; uniform float uTime; uniform vec4 uRip[6]; uniform vec3 uDeep, uShallow; uniform float uAmb, uLightI; uniform vec3 uLightDir, uLightCol; uniform vec2 uCenter;
${SKY_GLSL}
#include <fog_pars_fragment>
float ripH(vec2 p){ float h = 0.0; for (int i = 0; i < 6; i++){ vec4 r = uRip[i]; float age = uTime - r.z; if (age > 0.0 && age < 9.0) { float d = length(p - r.xy), front = age * 0.55; float e = d - front; h += r.w * exp(-age * 0.55) * exp(-e * e * 7.0) * sin(e * 20.0) / (1.0 + d * 0.9); } } return h; }
void main(){
  vec3 V = normalize(cameraPosition - vW);
  vec2 uv1 = vW.xz * 0.21 + vec2(uTime * 0.012, uTime * 0.007), uv2 = vW.xz * 0.53 - vec2(uTime * 0.016, -uTime * 0.01);
  vec3 n1 = texture2D(tNormal, uv1).xyz * 2.0 - 1.0, n2 = texture2D(tNormal, uv2).xyz * 2.0 - 1.0;
  vec3 N = normalize(vec3((n1.x + n2.x) * 0.35, 1.0, (n1.y + n2.y) * 0.35));
  float e = 0.03; vec2 q = vW.xz; float h0 = ripH(q), hx = ripH(q + vec2(e, 0.0)), hz = ripH(q + vec2(0.0, e));
  N = normalize(N + vec3(-(hx - h0) / e, 0.0, -(hz - h0) / e) * 0.5);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float F = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
  vec3 R = reflect(-V, N); R.y = abs(R.y);
  vec3 refl = skyColor(R);
  float rad = length((vW.xz - uCenter)) ;
  float depth = smoothstep(0.0, 1.0, 1.0 - rad / 7.0);
  vec3 body = mix(uShallow, uDeep, depth) * uAmb;
  vec3 col = mix(body, refl, clamp(F * 1.15 + 0.06, 0.0, 1.0));
  col += uLightCol * pow(max(dot(R, uLightDir), 0.0), 700.0) * 3.0 * uLightI;
  float alpha = mix(0.88, 1.0, F);
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

export async function buildPond(scene, sky, terrain) {
  const P = WORLD.pond, seg = QUALITY.pondSeg, rings = 16, pos = [], idx = [];
  pos.push(P.x, WATER_Y, P.z);
  for (let r = 1; r <= rings; r++) for (let i = 0; i < seg; i++) { const a = i / seg * Math.PI * 2, R = pondRadiusAt(a) * 1.06 * r / rings; pos.push(P.x + Math.cos(a) * R, WATER_Y, P.z + Math.sin(a) * R / 1.15); }
  for (let i = 0; i < seg; i++) idx.push(0, 1 + (i + 1) % seg, 1 + i);
  for (let r = 1; r < rings; r++) for (let i = 0; i < seg; i++) { const a = 1 + (r - 1) * seg + i, b = 1 + (r - 1) * seg + (i + 1) % seg, c = a + seg, d = b + seg; idx.push(a, b, c, b, d, c); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  const nrm = await tex('water_normal');
  const rip = Array.from({ length: 6 }, () => new THREE.Vector4(0, 0, -99, 0));
  const u = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { tNormal: { value: nrm }, uTime: shared.uTime, uRip: { value: rip }, uDeep: { value: new THREE.Color(.012, .03, .03) }, uShallow: { value: new THREE.Color(.05, .09, .06) }, uAmb: { value: 1 }, uLightI: { value: 1 }, uLightDir: { value: new THREE.Vector3(0, 1, 0) }, uLightCol: { value: new THREE.Color() }, uCenter: { value: new THREE.Vector2(P.x, P.z) } }]);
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
  let nextRip = 0, ripT = 3;
  const out = {
    mesh, drop(x, z, amp = 1) { rip[nextRip].set(x, z, shared.uTime.value, .0065 * amp); nextRip = (nextRip + 1) % rip.length; },
    update(dt, time, state) {
      u.uAmb.value = .4 + .9 * state.sunUp + .2 * (1 - state.night) + .12; u.uLightDir.value.copy(sky.lightDir); u.uLightCol.value.copy(sky.sun.color); u.uLightI.value = Math.min(1, sky.sun.intensity / 3);
      ripT -= dt; if (ripT < 0) { ripT = 5 + Math.random() * 9; const a = Math.random() * 6.28, R = pondRadiusAt(a) * Math.random() * .8; out.drop(P.x + Math.cos(a) * R, P.z + Math.sin(a) * R / 1.15, .6 + Math.random() * .5); }
    },
  };
  return out;
}
