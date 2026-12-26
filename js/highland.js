// The Highland world: the climb out of the garden, a glen of mountains, a long loch.
// One non-uniform terrain grid (dense around the climb, coarse far away), one big water quad, instanced trees,
// and aerial haze that is tinted by the same sky model the garden uses.
import * as THREE from 'three';
import { QUALITY, TIER } from './config.js';
import { shared, tex } from './materials.js';
import { SKY_GLSL } from './sky.js';
import { groundHeight } from './world.js';
import { EXTENT } from './terrain.js';
import { CASTLE, LOCH_Y, LOCH_RECT, lochField, trailAt, trailTangent, trailLen, trailDist, trailInfluence, CIRCLES, highlandHeight } from './highlandmap.js';
import { CastleModel } from './castlemodel.js';
import { mulberry32, vnoise, fbm, smooth, lerp, clamp } from './noise.js';

const HAZE = .00034;
export const AMB = { value: new THREE.Color(.05, .05, .05) };   // sky-tinted fill so shaded slopes never go black
export const HIGHLAND = { centre: [0, -200], half: 7000 };

// ------------------------------------------------------------ shared haze shader pieces
const HAZE_FS = /* glsl */`
varying vec3 vHW; uniform float uHazeD;
${SKY_GLSL}
vec3 hazeApply(vec3 col, vec3 wp){
  vec3 hv = wp - cameraPosition; float hd = length(hv); vec3 hdir = hv / max(hd, 1e-3);
  float sd = max(dot(hdir, uSunDir), 0.0);
  float az = max(dot(normalize(vec3(hdir.x, 0.0, hdir.z) + 1e-5), normalize(vec3(uSunDir.x, 0.0, uSunDir.z) + 1e-5)), 0.0);
  vec3 hc = uHorizon * 0.95 + uSunColor * pow(sd, 6.0) * 0.16 * uSunVis + uGlow * pow(az, 2.5) * 0.55;
  float thick = exp(-max(0.5 * (cameraPosition.y + wp.y), 0.0) * 0.0032);       // denser in the valley, clearer on the heights
  float f = 1.0 - exp(-hd * uHazeD * (0.4 + 1.0 * thick));
  return mix(col, hc, clamp(f, 0.0, 0.97));
}`;
export function addHaze(sh, sky) {
  Object.assign(sh.uniforms, sky.u, { uHazeD: { value: HAZE }, uAmbLift: AMB });
  sh.vertexShader = 'varying vec3 vHW;\n' + sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
    vec4 hw4 = vec4(transformed, 1.0);
    #ifdef USE_INSTANCING
      hw4 = instanceMatrix * hw4;
    #endif
    vHW = (modelMatrix * hw4).xyz;`);
  sh.fragmentShader = 'uniform vec3 uAmbLift;\n' + HAZE_FS + '\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += diffuseColor.rgb * uAmbLift;').replace('#include <tonemapping_fragment>', 'gl_FragColor.rgb = hazeApply(gl_FragColor.rgb, vHW);\n#include <tonemapping_fragment>');
}

// ------------------------------------------------------------ terrain grid
function buildGrid(N) {
  const [cx, cz] = HIGHLAND.centre, H = HIGHLAND.half, a = .06;
  const axis = i => { const u = i / N * 2 - 1; return H * (a * u + (1 - a) * u * Math.abs(u) * Math.abs(u)); };
  const xs = new Float32Array(N + 1), zs = new Float32Array(N + 1);
  for (let i = 0; i <= N; i++) { xs[i] = cx + axis(i); zs[i] = cz + axis(i); }
  const pos = new Float32Array((N + 1) * (N + 1) * 3), idx = new Uint32Array(N * N * 6);
  // the garden's own mesh covers this rectangle (with a 3 m margin kept so the two always meet); sink ours under it
  const r = { x0: EXTENT.x0 + 3, x1: EXTENT.x0 + EXTENT.sx - 3, z0: EXTENT.z0 + 3, z1: EXTENT.z0 + EXTENT.sz - 3 };
  let o = 0;
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
    const x = xs[i], z = zs[j]; let y = groundHeight(x, z);
    if (x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1) y -= 4;
    pos[o++] = x; pos[o++] = y; pos[o++] = z;
  }
  let q = 0;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const a0 = j * (N + 1) + i, b = a0 + 1, c = a0 + N + 1, d = c + 1; idx[q++] = a0; idx[q++] = c; idx[q++] = b; idx[q++] = b; idx[q++] = c; idx[q++] = d; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals();
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, 0, cz), H * 1.5);
  g.userData.coarse = { xs, zs, pos, N };
  return g;
}
// height of the coarse mesh itself (same triangulation as buildGrid) at any point
function coarseAt(c, x, z) {
  const { xs, zs, pos, N } = c, find = (a, v) => { let lo = 0, hi = N; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (a[m] <= v) lo = m; else hi = m; } return lo; };
  const i = find(xs, x), j = find(zs, z), fx = clamp((x - xs[i]) / (xs[i + 1] - xs[i]), 0, 1), fz = clamp((z - zs[j]) / (zs[j + 1] - zs[j]), 0, 1);
  const H = (ii, jj) => pos[(jj * (N + 1) + ii) * 3 + 1], a0 = H(i, j), b = H(i + 1, j), cc = H(i, j + 1), d = H(i + 1, j + 1);
  return fx + fz <= 1 ? a0 + fx * (b - a0) + fz * (cc - a0) : d + (1 - fx) * (cc - d) + (1 - fz) * (b - d);
}
// a fine patch of the same terrain under the castle, where the coarse grid (~20 m cells that far out) can't hold cliffs
function buildPatch(coarse, cx, cz, half, M) {
  const pos = new Float32Array((M + 1) * (M + 1) * 3), idx = new Uint32Array(M * M * 6), step = 2 * half / M; let o = 0;
  for (let j = 0; j <= M; j++) for (let i = 0; i <= M; i++) {
    const x = cx - half + i * step, z = cz - half + j * step, edge = Math.min(i, M - i, j, M - j) * step, s = smooth(0, 60, edge);
    const ch = coarseAt(coarse, x, z), th = groundHeight(x, z);
    pos[o++] = x; pos[o++] = lerp(ch, Math.max(th, ch), s); pos[o++] = z;       // never below the coarse mesh, and equal to it at the rim
  }
  let q = 0;
  for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) { const a0 = j * (M + 1) + i, b = a0 + 1, c = a0 + M + 1, d = c + 1; idx[q++] = a0; idx[q++] = c; idx[q++] = b; idx[q++] = b; idx[q++] = c; idx[q++] = d; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeVertexNormals();
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, CASTLE.y, cz), half * 1.5); return g;
}

const TRAIL_RECT = { x0: -110, z0: -430, sx: 220, sz: 410 };
function bakeTrailMask() {
  const W = 512, Hh = 960, d = new Uint8Array(W * Hh);
  for (let j = 0; j < Hh; j++) for (let i = 0; i < W; i++) {
    const x = TRAIL_RECT.x0 + (i + .5) / W * TRAIL_RECT.sx, z = TRAIL_RECT.z0 + (j + .5) / Hh * TRAIL_RECT.sz;
    const dd = trailDist(x, z); if (dd > 9) continue;
    const e = (fbm(x * 1.3, z * 1.3, 2, 6) - .5) * 1.1;
    d[j * W + i] = Math.round(255 * (1 - smooth(1.5 + e * .6, 2.6 + e, dd)));
  }
  const t = new THREE.DataTexture(d, W, Hh, THREE.RedFormat, THREE.UnsignedByteType);
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true; return t;
}

async function terrainMaterial(sky) {
  const [grass, gravel, stone, soil, dn] = await Promise.all([tex('ground_grass', { srgb: true }), tex('ground_gravel', { srgb: true }), tex('stone_albedo', { srgb: true }), tex('ground_soil', { srgb: true }), tex('ground_detail_normal')]);
  const mask = bakeTrailMask();
  const m = new THREE.MeshStandardMaterial({ roughness: .97, metalness: 0, envMapIntensity: .75, fog: false });
  const u = { tGrass: { value: grass }, tGravel: { value: gravel }, tStone: { value: stone }, tSoil: { value: soil }, tDN: { value: dn }, tTrail: { value: mask }, uTrailRect: { value: new THREE.Vector4(TRAIL_RECT.x0, TRAIL_RECT.z0, TRAIL_RECT.sx, TRAIL_RECT.sz) } };
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u); addHaze(sh, sky);
    sh.vertexShader = 'varying vec3 vWN;\n' + sh.vertexShader.replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n vWN = objectNormal;');
    sh.fragmentShader = 'varying vec3 vWN; uniform sampler2D tGrass, tGravel, tStone, tSoil, tDN, tTrail; uniform vec4 uTrailRect;\n' + sh.fragmentShader
      .replace('#include <map_fragment>', `
        vec2 w = vHW.xz; float alt = vHW.y; float cd = length(vHW - cameraPosition);
        vec3 nw = normalize(vWN); float sl = 1.0 - clamp(nw.y, 0.0, 1.0);
        float nA = texture2D(tGrass, w * 0.0019).g, nB = texture2D(tGrass, w * 0.0063 + 0.31).g, nC = texture2D(tGrass, w * 0.027 + 0.7).g, nD = texture2D(tGrass, w * 0.11).g;
        float near = 1.0 - smoothstep(60.0, 420.0, cd);
        vec3 gr1 = texture2D(tGrass, w * 0.31).rgb, gr2 = texture2D(tGrass, w * 0.071 + 0.4).rgb;
        vec3 grassDet = mix(gr1, gr2, 0.5) * 1.15;
        // palette (linear): moist grass, dark moss, heather, bracken, peat, pebbles
        vec3 cGrass = vec3(0.115, 0.165, 0.048), cMoss = vec3(0.062, 0.100, 0.036), cHeath = vec3(0.170, 0.092, 0.118), cBrack = vec3(0.235, 0.125, 0.048), cPeat = vec3(0.072, 0.050, 0.036), cBeach = vec3(0.235, 0.215, 0.185);
        float moorW = smoothstep(14.0, 150.0, alt + (nA - 0.5) * 120.0);                    // grass lowlands -> moorland above
        float patch1 = smoothstep(0.46, 0.60, nB + (nC - 0.5) * 0.25);
        float patch2 = smoothstep(0.50, 0.64, nA + (nD - 0.5) * 0.2);
        vec3 moor = mix(cMoss, cHeath, patch1); moor = mix(moor, cBrack, patch2 * (1.0 - patch1) * 0.9); moor = mix(moor, cPeat, smoothstep(0.62, 0.78, nC) * 0.6);
        vec3 col = mix(mix(cGrass, cMoss, smoothstep(0.42, 0.7, nB) * 0.6), moor, moorW);
        vec3 gd = grassDet / max(dot(grassDet, vec3(0.3333)), 0.05);
        col *= mix(vec3(1.0), gd, 0.6 * near + 0.2);
        col *= 0.8 + 0.5 * nC;
        // rock: steep faces and the high tops, triplanar so cliffs are not smeared
        vec3 aw = pow(abs(nw), vec3(4.0)); aw /= (aw.x + aw.y + aw.z);
        vec3 rk = texture2D(tStone, w * 0.07).rgb * aw.y + texture2D(tStone, vHW.zy * 0.07).rgb * aw.x + texture2D(tStone, vHW.xy * 0.07).rgb * aw.z;
        rk = mix(vec3(dot(rk, vec3(0.33))), rk, 0.5) * vec3(0.95, 0.92, 0.9) * 1.1;
        float rockW = smoothstep(0.20, 0.40, sl + (nB - 0.5) * 0.28) + smoothstep(280.0, 520.0, alt + (nA - 0.5) * 220.0) * 0.8;
        float scree = smoothstep(0.34, 0.52, sl) * smoothstep(0.65, 0.4, nC);
        col = mix(col, rk * mix(0.9, 1.35, scree), clamp(rockW, 0.0, 1.0));
        // shore: wet dark edge, then pebbles
        float shore = smoothstep(2.6, 0.5, alt) * (1.0 - smoothstep(0.18, 0.4, sl));
        col = mix(col, cBeach * (0.8 + 0.6 * nD), shore * 0.9);
        col = mix(col, cPeat * 0.7, smoothstep(0.9, -0.3, alt) * 0.9);
        // the trail
        vec2 tuv = (w - uTrailRect.xy) / uTrailRect.zw; float tm = 0.0;
        if (tuv.x > 0.0 && tuv.x < 1.0 && tuv.y > 0.0 && tuv.y < 1.0) tm = texture2D(tTrail, tuv).r;
        vec3 pathC = texture2D(tGravel, w * 0.5).rgb * vec3(1.25, 1.18, 1.05) * 0.9;
        col = mix(col, pathC, tm);
        col *= 1.0 - 0.18 * smoothstep(0.0, 0.5, sl) * (1.0 - tm);
        diffuseColor.rgb = col;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { float amt = 0.9 * (1.0 - smoothstep(30.0, 260.0, cd));
          if (amt > 0.01) { vec3 d1 = texture2D(tDN, vHW.xz * 0.42).xyz * 2.0 - 1.0; vec3 d2 = texture2D(tDN, vHW.xz * 0.09 + 0.2).xyz * 2.0 - 1.0;
            vec3 dw = vec3(d1.x + d2.x * 0.7, 0.0, d1.y + d2.y * 0.7) * amt * (0.55 + 0.9 * clamp(sl * 2.0, 0.0, 1.0));
            normal = normalize(normal + (viewMatrix * vec4(dw, 0.0)).xyz); } }`);
  };
  m.customProgramCacheKey = () => 'highland-ground';
  return m;
}

// ------------------------------------------------------------ the loch
const WATER_VS = /* glsl */`varying vec3 vHW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vHW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const WATER_FS = /* glsl */`
precision highp float;
uniform sampler2D tNormal, tDepth; uniform float uTime, uDepthScale, uAmb, uLightI; uniform vec3 uLightDir, uLightCol, uDeep, uShallow; uniform vec4 uRect;
${HAZE_FS}
void main(){
  vec3 V = normalize(cameraPosition - vHW); float cd = length(cameraPosition - vHW);
  vec2 duv = (vHW.xz - uRect.xy) / uRect.zw; vec4 dd = texture2D(tDepth, duv); float dep = dd.r * uDepthScale;
  float edge = smoothstep(0.0, 0.35, dep);
  vec2 p = vHW.xz;
  vec3 n1 = texture2D(tNormal, p * 0.09 + vec2(uTime * 0.006, uTime * 0.004)).xyz * 2.0 - 1.0;
  vec3 n2 = texture2D(tNormal, p * 0.31 - vec2(uTime * 0.01, -uTime * 0.007)).xyz * 2.0 - 1.0;
  vec3 n3 = texture2D(tNormal, p * 1.3 + vec2(uTime * 0.02, -uTime * 0.012)).xyz * 2.0 - 1.0;
  float calm = 0.55 + 0.45 * smoothstep(900.0, 80.0, cd);                              // far water reads as a calm sheet, not noise
  vec3 N = normalize(vec3((n1.x * 0.7 + n2.x * 0.5) * 0.22 * calm, 1.0, (n1.y * 0.7 + n2.y * 0.5) * 0.22 * calm));
  vec3 Ng = normalize(N + vec3(n3.x, 0.0, n3.y) * 0.16 * (1.0 - smoothstep(60.0, 500.0, cd)));
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float F = 0.045 + 0.955 * pow(1.0 - ndv, 4.0);
  vec3 R = reflect(-V, N); R.y = abs(R.y);
  vec3 refl = skyColor(R);
  // the far shores and mountains darken the water toward the horizon
  vec3 hills = uHorizon * 0.18 + vec3(0.012, 0.016, 0.014);
  refl = mix(refl, hills + refl * 0.2, (1.0 - smoothstep(0.004, 0.06, R.y)) * 0.5);
  float absorb = 1.0 - exp(-dep * 0.55);
  vec3 body = mix(uShallow, uDeep, 1.0 - exp(-dep * 0.22)) * (uAmb * 1.9 + dot(uHorizon, vec3(0.33)) * 0.9);
  body += uLightCol * uLightI * smoothstep(-0.02, 0.2, uLightDir.y) * 0.03 * (1.0 - absorb);
  float lane = 0.8 + 0.4 * texture2D(tNormal, p * vec2(0.004, 0.012) + 0.3).z;
  vec3 col = mix(body, refl * 0.74 * lane, clamp(F * 1.1 + 0.03, 0.0, 1.0));
  vec3 Rg = reflect(-V, Ng); Rg.y = abs(Rg.y);
  float sd = max(dot(Rg, uLightDir), 0.0);
  col += uLightCol * (pow(sd, 1400.0) * 4.5 + pow(sd, 90.0) * 0.8 + pow(sd, 18.0) * 0.12) * uLightI;
  float shoreFoam = (1.0 - smoothstep(0.0, 0.5, dep)) * smoothstep(0.0, 0.05, dep) * (0.5 + 0.5 * sin(dot(p, vec2(0.9, 1.3)) * 3.0 + uTime * 0.9 + n2.x * 6.0)) * 0.18;
  col += vec3(shoreFoam) * (0.3 + uAmb * 0.4);
  float alpha = clamp(F * 0.9 + absorb * 0.96 + 0.05, 0.0, 1.0) * edge;
  gl_FragColor = vec4(hazeApply(col, vHW), alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

async function buildLoch(scene, sky) {
  const R = LOCH_RECT, sx = R.x1 - R.x0, sz = R.z1 - R.z0, W = TIER === 'desktop' ? 448 : 320, Hh = Math.round(W * sz / sx), DS = 70;
  const d = new Uint8Array(W * Hh);
  for (let j = 0; j < Hh; j++) for (let i = 0; i < W; i++) {
    const x = R.x0 + (i + .5) / W * sx, z = R.z0 + (j + .5) / Hh * sz;
    if (lochField(x, z) > 1.12) continue;
    d[j * W + i] = Math.round(clamp((LOCH_Y - highlandHeight(x, z)) / DS, 0, 1) * 255);
  }
  const dt = new THREE.DataTexture(d, W, Hh, THREE.RedFormat, THREE.UnsignedByteType); dt.magFilter = dt.minFilter = THREE.LinearFilter; dt.wrapS = dt.wrapT = THREE.ClampToEdgeWrapping; dt.needsUpdate = true;
  const nrm = await tex('water_normal');
  const u = { tNormal: { value: nrm }, tDepth: { value: dt }, uRect: { value: new THREE.Vector4(R.x0, R.z0, sx, sz) }, uDepthScale: { value: DS }, uTime: shared.uTime, uAmb: { value: 1 }, uLightI: { value: 1 }, uLightDir: { value: new THREE.Vector3() }, uLightCol: { value: new THREE.Color() }, uDeep: { value: new THREE.Color(0x0f3a44) }, uShallow: { value: new THREE.Color(0x4a5a30) } };
  Object.assign(u, sky.u, { uHazeD: { value: HAZE } });
  const g = new THREE.PlaneGeometry(sx, sz, 22, 30); g.rotateX(-Math.PI / 2); g.translate((R.x0 + R.x1) / 2, LOCH_Y, (R.z0 + R.z1) / 2);
  const mat = new THREE.ShaderMaterial({ uniforms: u, vertexShader: WATER_VS, fragmentShader: WATER_FS, transparent: true, depthWrite: false });
  const mesh = new THREE.Mesh(g, mat); mesh.renderOrder = 1; mesh.frustumCulled = false; scene.add(mesh);
  return { mesh, u };
}

// ------------------------------------------------------------ trees (two low-poly species, instanced, vertex-coloured)
function merge(parts) {
  for (const p of parts) if (!p.index) p.setIndex(Array.from({ length: p.getAttribute('position').count }, (_, i) => i));
  let n = 0, ni = 0; for (const p of parts) { n += p.getAttribute('position').count; ni += p.index.count; }
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), idx = new Uint16Array(ni); let o = 0, io = 0, vo = 0;
  for (const p of parts) { const a = p.getAttribute('position'), c = p.getAttribute('color'); pos.set(a.array, o * 3); col.set(c.array, o * 3); for (let i = 0; i < p.index.count; i++) idx[io++] = p.index.array[i] + vo; o += a.count; vo += a.count; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeVertexNormals(); return g;
}
function tinted(g, rgb, jitter, seed) {
  const rng = mulberry32(seed), p = g.getAttribute('position'), c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { const k = 1 + (rng() - .5) * jitter * 2 + (p.getY(i) > 0 ? 0 : 0); c[i * 3] = rgb[0] * k; c[i * 3 + 1] = rgb[1] * k; c[i * 3 + 2] = rgb[2] * k; }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g;
}
function pineTrunk() { return merge([tinted(new THREE.CylinderGeometry(.016, .03, .78, 6, 1).translate(0, .39, 0), [.2, .12, .075], .22, 1)]); }
function birchTrunk() { return merge([tinted(new THREE.CylinderGeometry(.011, .022, .7, 6, 1).translate(0, .35, 0), [.62, .6, .55], .1, 3)]); }
// a crown made of crossed leaf cards; normals point out from the crown centre so the lighting reads as one soft volume
function crown(discs, centre, rgb, seed) {
  const rng = mulberry32(seed), pos = [], nor = [], uv = [], col = [], idx = [], m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), c = new THREE.Vector3(centre[0], centre[1], centre[2]);
  const quad = [[-.5, -.5, 0, 0, 0], [.5, -.5, 0, 1, 0], [.5, .5, 0, 1, 1], [-.5, .5, 0, 0, 1]];
  discs.forEach(([x, y, z, size, rx, ry, rz]) => {
    m.compose(new THREE.Vector3(x, y, z), q.setFromEuler(e.set(rx, ry, rz)), new THREE.Vector3(size, size, size)); const k = 1 + (rng() - .5) * .5, base = pos.length / 3;
    for (const [qx, qy, qz, u, w] of quad) { v.set(qx, qy, qz).applyMatrix4(m); pos.push(v.x, v.y, v.z); const n = v.clone().sub(c); n.y += .25; n.normalize(); nor.push(n.x, n.y, n.z); uv.push(u, w); col.push(rgb[0] * k, rgb[1] * k, rgb[2] * k); }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); return g;
}
function pineCrown() {
  const d = [], r = mulberry32(11); [[.6, .46], [.68, .5], [.76, .44], [.84, .36], [.91, .27], [.97, .17], [.72, .36], [.8, .3]].forEach(([y, s]) => d.push([(r() - .5) * .12, y, (r() - .5) * .12, s * 1.15, -Math.PI / 2 + (r() - .5) * .5, r() * 6.28, (r() - .5) * .4]));
  [[.76, .3], [.88, .24]].forEach(([y, s]) => d.push([0, y, 0, s * 1.2, (r() - .5) * .4, r() * 3.14, 0]));
  return crown(d, [0, .78, 0], [.55, .85, .6], 5);
}
function birchCrown() {
  const d = [], r = mulberry32(13); for (let i = 0; i < 10; i++) { const a = r() * 6.28, rad = r() * .17, y = .5 + r() * .42; d.push([Math.cos(a) * rad, y, Math.sin(a) * rad, .3 + r() * .22, (r() - .5) * 1.5, r() * 6.28, (r() - .5) * 1.2]); }
  return crown(d, [0, .68, 0], [.95, 1.05, .8], 6);
}

const TREES = new Map();
/** is there a planted tree within r metres? (used to pick landing clearings) */
export function treeNear(x, z, r) {
  const cx = Math.floor(x / 12), cz = Math.floor(z / 12), n = Math.ceil(r / 12);
  for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) { const a = TREES.get((cx + i) * 100003 + cz + j); if (a) for (let k = 0; k < a.length; k += 2) if ((a[k] - x) ** 2 + (a[k + 1] - z) ** 2 < r * r) return true; }
  return false;
}
function plantTrees(scene, sky, foliage) {
  const cap = TIER === 'desktop' ? 9500 : TIER === 'mobile' ? 4200 : 2200;
  const rng = mulberry32(9172), pine = [], birch = [];
  const tiers = [{ x: 330, z0: -42, z1: -720, cell: 6.5 }, { x: 800, z0: -42, z1: -1500, cell: 15 }, { x: 1500, z0: -42, z1: -2800, cell: 34 }];
  const done = new Set();
  for (const T of tiers) {
    for (let z = T.z0; z > T.z1; z -= T.cell) for (let x = -T.x; x < T.x; x += T.cell) {
      if (pine.length + birch.length >= cap) break;
      const px = x + (rng() - .5) * T.cell * .95, pz = z + (rng() - .5) * T.cell * .95;
      const key = Math.floor(px / 6) * 100003 + Math.floor(pz / 6); if (done.has(key) && T !== tiers[0]) continue; done.add(key);
      if (pz > -52 && Math.abs(px) < 60) continue;                                       // keep the garden's own planting out of it
      const L = lochField(px, pz); if (L < 1.07) continue;
      if (trailDist(px, pz) < 5.5) continue;
      if (Math.hypot(px - CASTLE.x, pz - CASTLE.z) < CASTLE.R + 50) continue;                     // the castle's rock stays clear
      const h = groundHeight(px, pz), hN = groundHeight(px + 3, pz), hS = groundHeight(px, pz + 3), slope = Math.hypot(hN - h, hS - h) / 3;
      if (slope > .62 || h > 300 || h < 1.4) continue;
      const forest = fbm(px * .0042 + 4, pz * .0042 - 2, 4, 11), edge = smooth(.38, .62, forest) * (1 - smooth(150, 300, h) * .9) * (1 - smooth(.3, .62, slope));
      const shoreBand = (1 - smooth(1.08, 1.35, L)) * .55;
      if (rng() > Math.max(edge * .85, shoreBand * .6) * (T === tiers[0] ? 1 : T === tiers[1] ? 1 : 1)) continue;
      const isBirch = fbm(px * .01 + 33, pz * .01, 3, 7) > .56 || (h < 8 && rng() < .5);
      (isBirch ? birch : pine).push([px, h - .15, pz, (isBirch ? 6 + rng() * 5.5 : 8 + rng() * 9) * (.8 + .5 * forest), rng() * 6.283, rng()]);
    }
  }
  TREES.clear(); for (const t of pine.concat(birch)) { const k = Math.floor(t[0] / 12) * 100003 + Math.floor(t[2] / 12); (TREES.get(k) || TREES.set(k, []).get(k)).push(t[0], t[2]); }
  const mk = (trunkG, crownG, foliageTex, list, tintFn) => {
    const mats = [new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .95, fog: false, envMapIntensity: .6 }), new THREE.MeshStandardMaterial({ vertexColors: true, map: foliageTex, alphaTest: .4, side: THREE.DoubleSide, roughness: .9, fog: false, envMapIntensity: .9 })];
    mats.forEach((mt, k) => { mt.onBeforeCompile = sh => addHaze(sh, sky); mt.customProgramCacheKey = () => 'highland-tree' + k; });
    const out = [];
    [trunkG, crownG].forEach((geo, k) => {
      const im = new THREE.InstancedMesh(geo, mats[k], Math.max(1, list.length)); im.count = list.length;
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), c = new THREE.Color();
      list.forEach((t, i) => { m.compose(new THREE.Vector3(t[0], t[1], t[2]), q.setFromEuler(e.set((t[5] - .5) * .06, t[4], (t[5] - .5) * .05)), s.set(t[3] * (.85 + t[5] * .3), t[3], t[3] * (.85 + t[5] * .3))); im.setMatrixAt(i, m); if (k) im.setColorAt(i, tintFn(c, t[5])); });
      im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.frustumCulled = false; scene.add(im); out.push(im);
    });
    return out;
  };
  const pm = mk(pineTrunk(), pineCrown(), foliage.needle, pine, (c, k) => c.setRGB(.55 + .35 * k, .75 + .2 * k, .5 + .25 * k));
  const bm = mk(birchTrunk(), birchCrown(), foliage.broad, birch, (c, k) => c.setRGB(.7 + .6 * k, .8 + .3 * k, .45 + .6 * k));
  return { pine: pm, birch: bm, count: pine.length + birch.length };
}

// ------------------------------------------------------------ the climb: gate, stone steps, rope rails
async function buildClimb(scene) {
  const [sa, sn] = await Promise.all([tex('stone_albedo', { srgb: true }), tex('stone_normal')]);
  const stone = new THREE.MeshStandardMaterial({ normalMap: sn, normalScale: new THREE.Vector2(.6, .6), roughness: .96, color: 0x8b8b86 });
  const wood = new THREE.MeshStandardMaterial({ color: 0x3a2a1c, roughness: .9 }), rope = new THREE.MeshStandardMaterial({ color: 0x8a7650, roughness: 1 });
  const group = new THREE.Group(); scene.add(group);
  const rng = mulberry32(555), tmp = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  // steps: stone slabs laid along the steep part of the trail
  const SMAX = 112, step = .82, steps = []; for (let s = 5; s < SMAX; s += step) steps.push(s);
  const slab = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), stone, steps.length), m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3();
  steps.forEach((s, i) => {
    const p = trailAt(s), t = trailTangent(s), yaw = Math.atan2(-t.x, -t.z), y = groundHeight(p.x, p.z), y2 = groundHeight(p.x + t.x * .4, p.z + t.z * .4), pitch = Math.atan2(y2 - y, .4);
    const w = 2.3 + rng() * .5, j = (rng() - .5) * .18;
    m.compose(tmp.set(p.x + t.z * j, y + .015, p.z - t.x * j), q.setFromEuler(e.set(-pitch * .85 * 0 + 0, yaw + (rng() - .5) * .05, 0, 'YXZ')).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), pitch * .9)), sc.set(w, .2 + rng() * .05, .78));
    slab.setMatrixAt(i, m);
  });
  slab.instanceMatrix.needsUpdate = true; slab.frustumCulled = false; slab.receiveShadow = true; group.add(slab);
  // rope rails on both sides, posts every ~3 m
  for (const side of [-1, 1]) {
    const pts = [], posts = []; for (let s = 6; s < SMAX - 4; s += 3.1) { const p = trailAt(s), t = trailTangent(s), x = p.x - t.z * side * 1.95, z = p.z + t.x * side * 1.95, y = groundHeight(x, z); posts.push([x, y, z]); }
    const pm = new THREE.InstancedMesh(new THREE.CylinderGeometry(.035, .05, 1.15, 6), wood, posts.length);
    posts.forEach((p, i) => { m.compose(tmp.set(p[0], p[1] + .5, p[2]), q.identity(), sc.set(1, 1, 1)); pm.setMatrixAt(i, m); });
    pm.frustumCulled = false; group.add(pm);
    for (let i = 0; i < posts.length - 1; i++) { const a = posts[i], b = posts[i + 1]; for (let k = 0; k <= 6; k++) { const t = k / 6; pts.push(new THREE.Vector3(lerp(a[0], b[0], t), lerp(a[1], b[1], t) + 1.0 - .09 * Math.sin(Math.PI * t), lerp(a[2], b[2], t))); } }
    const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), pts.length * 2, .016, 5), rope); tube.frustumCulled = false; group.add(tube);
  }
  // the gate: two pillars and a stone arch where the garden ends and the climb begins
  const p0 = trailAt(2.5), t0 = trailTangent(2.5), yaw0 = Math.atan2(-t0.x, -t0.z), gy = groundHeight(p0.x, p0.z) - .2;
  const gate = new THREE.Group(); gate.position.set(p0.x, gy, p0.z); gate.rotation.y = yaw0; group.add(gate);
  for (const sx of [-1, 1]) { const pil = new THREE.Mesh(new THREE.BoxGeometry(.85, 3.4, .85), stone); pil.position.set(sx * 2.6, 1.7, 0); gate.add(pil); const cap = new THREE.Mesh(new THREE.BoxGeometry(1.1, .22, 1.1), stone); cap.position.set(sx * 2.6, 3.5, 0); gate.add(cap); }
  const arch = new THREE.Mesh(new THREE.TorusGeometry(2.6, .3, 8, 24, Math.PI), stone); arch.position.set(0, 3.4, 0); gate.add(arch);
  return group;
}

// ------------------------------------------------------------ public
export class Highland {
  constructor(scene, sky) { this.scene = scene; this.sky = sky; }
  async build(progress = () => {}) {
    const N = TIER === 'desktop' ? 360 : TIER === 'mobile' ? 260 : 190;
    const mat = await terrainMaterial(this.sky); progress(.2);
    const geo = buildGrid(N); progress(.55);
    this.mesh = new THREE.Mesh(geo, mat); this.mesh.frustumCulled = false; this.mesh.matrixAutoUpdate = false; this.scene.add(this.mesh);
    this.loch = await buildLoch(this.scene, this.sky); progress(.75);
    const foliage = { needle: await tex('foliage_needle', { srgb: true }), broad: await tex('foliage_broad', { srgb: true }) };
    this.trees = plantTrees(this.scene, this.sky, foliage); progress(.9);
    this.climb = await buildClimb(this.scene);
    { // the castle and the fine terrain it stands on
      const pm = mat.clone(); pm.onBeforeCompile = mat.onBeforeCompile; pm.customProgramCacheKey = mat.customProgramCacheKey; pm.polygonOffset = true; pm.polygonOffsetFactor = -2; pm.polygonOffsetUnits = -2;
      this.patch = new THREE.Mesh(buildPatch(geo.userData.coarse, CASTLE.x, CASTLE.z + 10, 340, TIER === 'desktop' ? 220 : 140), pm); this.patch.frustumCulled = false; this.scene.add(this.patch);
      this.castle = new CastleModel(this.scene, this.sky, TIER); await this.castle.build();
    }
    progress(1);
  }
  update(dt, time, st) {
    const u = this.loch.u, sky = this.sky;
    u.uAmb.value = .45 + .9 * st.sunUp + .2 * (1 - st.night) + .1; u.uLightDir.value.copy(sky.lightDir); u.uLightCol.value.copy(sky.sun.color); u.uLightI.value = Math.min(1, sky.sun.intensity / 3);
    u.uShallow.value.setRGB(.05, .075, .04).multiplyScalar(.6 + .8 * st.sunUp);
    if (this.castle) this.castle.update(dt, time, st);
    const hz = sky.u.uHorizon.value, zn = sky.u.uZenith.value; AMB.value.setRGB(hz.r * .26 + zn.r * .1, hz.g * .26 + zn.g * .1, hz.b * .26 + zn.b * .1);
  }
}
