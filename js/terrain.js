import * as THREE from 'three';
import { WORLD, QUALITY, TIER } from './config.js';
import { groundHeight, nearestPath, bedMask, pondField, boundary } from './world.js';
import { fbm, smooth, clamp, vnoise } from './noise.js';
import { tex } from './materials.js';

export const EXTENT = { x0: -50, z0: -70, sx: 100, sz: 124 };
const SPLAT = 768;

export class Terrain {
  constructor() {
    const segX = TIER === 'desktop' ? 200 : 136, segZ = Math.round(segX * EXTENT.sz / EXTENT.sx);
    const g = new THREE.PlaneGeometry(EXTENT.sx, EXTENT.sz, segX, segZ); g.rotateX(-Math.PI / 2);
    g.translate(EXTENT.x0 + EXTENT.sx / 2, 0, EXTENT.z0 + EXTENT.sz / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, groundHeight(p.getX(i), p.getZ(i)));
    g.computeVertexNormals(); g.computeBoundingSphere();
    this.geometry = g;
    this.splat = new Uint8Array(SPLAT * SPLAT * 4);
    this.paintBase();
    this.splatTex = new THREE.DataTexture(this.splat, SPLAT, SPLAT, THREE.RGBAFormat); this.splatTex.magFilter = THREE.LinearFilter; this.splatTex.minFilter = THREE.LinearMipmapLinearFilter; this.splatTex.generateMipmaps = true; this.splatTex.colorSpace = THREE.NoColorSpace; this.splatTex.flipY = false; this.splatTex.needsUpdate = true;
    this.mesh = null;
  }
  // splat: R gravel/path, G bed soil, B moss, A occlusion (255 = open)
  paintBase() {
    const S = SPLAT, d = this.splat;
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const x = EXTENT.x0 + (i + .5) / S * EXTENT.sx, z = EXTENT.z0 + (j + .5) / S * EXTENT.sz, o = (j * S + i) * 4;
      const np = nearestPath(x, z);
      const edge = (fbm(x * 1.7, z * 1.7, 2, 3) - .5) * .5;
      let r = 1 - smooth(.78 + edge, 1.35 + edge, np.d);
      const cr = Math.hypot(x - WORLD.clearing.x, z - WORLD.clearing.z); r = Math.max(r, (1 - smooth(1.8, 2.6, cr)) * .9);
      const bed = bedMask(x, z) * (1 - r);
      const pf = pondField(x, z);
      let moss = (fbm(x * .3 + 9, z * .3, 3, 7) > .6 ? .8 : 0) * (smooth(2.6, 1.0, pf) * .9 + .15) * (1 - r) * (1 - bed);
      moss = Math.max(moss, smooth(1.35, 1.0, pf) * .85 * (1 - r));
      // path margin is slightly mossy where it meets lawn
      moss = Math.max(moss, (smooth(.95, 1.4, np.d) * (1 - smooth(1.4, 2.0, np.d))) * (fbm(x * .8, z * .8, 2, 5) > .55 ? .7 : 0));
      // pond: silty bed, pebbly shallows, a wet dark margin and moss up on the bank
      let gravel = r, soil = bed, mossV = clamp(moss, 0, 1), ao = 255;
      if (pf < 1.35) {
        const inBed = 1 - smooth(.86, 1.0, pf), shallows = smooth(.55, .78, pf) * (1 - smooth(.95, 1.05, pf)), nz = fbm(x * 3.1 + 4, z * 3.1, 3, 11);
        gravel = Math.max(r * (1 - inBed), shallows * (nz > .48 ? .9 : .25));
        soil = Math.max(soil * (1 - inBed), inBed * (1 - .5 * shallows)) ;
        mossV = mossV * (1 - inBed * .9) + (smooth(.9, .96, pf) * (1 - smooth(1.02, 1.3, pf)) * .55);
        ao = 255 * (1 - .35 * smooth(1.0, .88, pf) * (pf < 1.0 ? 1 : .6));   // darker where the bank meets the water
      }
      d[o] = gravel * 255; d[o + 1] = soil * 255; d[o + 2] = clamp(mossV, 0, 1) * 255; d[o + 3] = ao;
    }
  }
  paintAO(x, z, radius, strength = .5) {
    const S = SPLAT, cx = (x - EXTENT.x0) / EXTENT.sx * S, cz = (z - EXTENT.z0) / EXTENT.sz * S, rx = radius / EXTENT.sx * S, rz = radius / EXTENT.sz * S;
    for (let j = Math.floor(cz - rz); j <= Math.ceil(cz + rz); j++) for (let i = Math.floor(cx - rx); i <= Math.ceil(cx + rx); i++) {
      if (i < 0 || j < 0 || i >= S || j >= S) continue;
      const f = Math.hypot((i - cx) / rx, (j - cz) / rz); if (f >= 1) continue;
      const o = (j * S + i) * 4 + 3, k = 1 - strength * (1 - f) * (1 - f); this.splat[o] = Math.round(this.splat[o] * k);
    }
  }
  paintMoss(x, z, radius, amount = .8) {
    const S = SPLAT, cx = (x - EXTENT.x0) / EXTENT.sx * S, cz = (z - EXTENT.z0) / EXTENT.sz * S, rx = radius / EXTENT.sx * S, rz = radius / EXTENT.sz * S;
    for (let j = Math.floor(cz - rz); j <= Math.ceil(cz + rz); j++) for (let i = Math.floor(cx - rx); i <= Math.ceil(cx + rx); i++) {
      if (i < 0 || j < 0 || i >= S || j >= S) continue; const f = Math.hypot((i - cx) / rx, (j - cz) / rz); if (f >= 1) continue;
      const o = (j * S + i) * 4; if (this.splat[o] > 120) continue; this.splat[o + 2] = Math.min(255, this.splat[o + 2] + amount * 255 * (1 - f));
    }
  }
  async build(scene) {
    const [grass, soil, gravel, moss, dn] = await Promise.all([tex('ground_grass', { srgb: true }), tex('ground_soil', { srgb: true }), tex('ground_gravel', { srgb: true }), tex('ground_moss', { srgb: true }), tex('ground_detail_normal')]);
    dn.repeat.set(EXTENT.sx / 2.4, EXTENT.sz / 2.4);
    const m = new THREE.MeshStandardMaterial({ roughness: .96, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, normalMap: dn, normalScale: new THREE.Vector2(.85, .85), envMapIntensity: .7 });
    const u = { tGrass: { value: grass }, tSoil: { value: soil }, tGravel: { value: gravel }, tMoss: { value: moss }, tSplat: { value: this.splatTex }, uOrigin: { value: new THREE.Vector2(EXTENT.x0, EXTENT.z0) }, uSize: { value: new THREE.Vector2(EXTENT.sx, EXTENT.sz) } };
    m.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, u);
      sh.vertexShader = 'varying vec3 vWPos;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = 'varying vec3 vWPos; uniform sampler2D tGrass, tSoil, tGravel, tMoss, tSplat; uniform vec2 uOrigin, uSize;\n' + sh.fragmentShader.replace('#include <map_fragment>', `
        vec2 w = vWPos.xz;
        vec4 sp = texture2D(tSplat, (w - uOrigin) / uSize);
        float nz = texture2D(tGrass, w * 0.019).g;
        vec3 g1 = texture2D(tGrass, w * 0.43).rgb, g2 = texture2D(tGrass, w * 0.097 + 0.37).rgb;
        vec3 grass = mix(g1, g2, 0.45) * (0.72 + 0.65 * nz);
        vec3 soil = texture2D(tSoil, w * 0.33).rgb * (0.85 + 0.3 * texture2D(tSoil, w * 0.05).r);
        vec3 grav = texture2D(tGravel, w * 0.5).rgb * 1.2;
        vec3 mos = texture2D(tMoss, w * 0.38).rgb;
        float jit = (texture2D(tGrass, w * 1.9).r - 0.5) * 0.4;
        float wp = smoothstep(0.38, 0.62, sp.r + jit);
        float ws = smoothstep(0.3, 0.7, sp.g + jit) * (1.0 - wp);
        float wm = smoothstep(0.35, 0.7, sp.b + jit) * (1.0 - wp) * (1.0 - ws);
        vec3 col = grass; col = mix(col, mos, wm); col = mix(col, soil, ws); col = mix(col, grav, wp);
        diffuseColor.rgb *= col * mix(1.0, sp.a, 0.92);`);
    };
    m.customProgramCacheKey = () => 'ground';
    this.material = m;
    this.mesh = new THREE.Mesh(this.geometry, m); this.mesh.receiveShadow = true; this.mesh.matrixAutoUpdate = false; this.mesh.updateMatrix(); scene.add(this.mesh);
  }
  commitSplat() { this.splatTex.needsUpdate = true; }
}
