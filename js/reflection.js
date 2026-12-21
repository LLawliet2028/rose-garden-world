// Planar mirror of the garden for the pond. Built to be cheap and to get out of the way:
//  - only the big silhouettes are mirrored (sky, terrain, trees, rocks, bench, lanterns, reeds); roses, ground cover and particles are not
//  - quarter-ish resolution, half-float so the sunset stays bright, no MSAA, no shadow re-render, geometry below the water clipped away
//  - skipped entirely when the pond is not on screen, when the viewer is far from it, or when the frame rate is struggling
//  - updates every 1-3 frames depending on quality, and the Perf monitor can step it down (or off) at runtime
import * as THREE from 'three';
import { WORLD, QUALITY, TIER } from './config.js';
import { WATER_Y } from './world.js';

const LAYER = 3;
const N = new THREE.Vector3(0, 1, 0);

export class PlanarReflection {
  constructor(renderer, scene, flora, structures) {
    this.r = renderer; this.scene = scene; this.flora = flora; this.structures = structures;
    this.level = TIER === 'low' ? -1 : TIER === 'mobile' ? 1 : 0;   // 0 high, 1 medium, 2 low, -1 off
    this.scale = [.42, .3, .22][Math.max(0, this.level)]; this.every = [1, 2, 3][Math.max(0, this.level)];
    this.rt = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, samples: 0, depthBuffer: true, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
    this.rt.texture.colorSpace = THREE.LinearSRGBColorSpace;
    this.cam = new THREE.PerspectiveCamera(); this.cam.layers.set(LAYER);
    this.texMat = new THREE.Matrix4(); this.amount = { value: 0 }; this.frustum = new THREE.Frustum(); this.pv = new THREE.Matrix4();
    this.plane = new THREE.Plane(N.clone(), -WATER_Y + .01); this.pondC = new THREE.Sphere(new THREE.Vector3(WORLD.pond.x, WATER_Y, WORLD.pond.z), 8.5);
    this.frame = 0; this.sinceRefresh = 99; this.active = false; this.vis = 0; this.size = new THREE.Vector2(); this.skipLayers = new Set();
    this.ready = false; this._v = new THREE.Vector3(); this._t = new THREE.Vector3(); this._r = new THREE.Matrix4(); this._la = new THREE.Vector3(); this._tg = new THREE.Vector3();
  }
  get texture() { return this.rt.texture; }
  setLevel(l) { this.level = l; if (l >= 0) { this.scale = [.42, .3, .22][l]; this.every = [1, 2, 3][l]; this.resize(true); } }
  resize(force) {
    const buf = this.r.getDrawingBufferSize(this._s || (this._s = new THREE.Vector2())), w = Math.max(64, Math.round(buf.x * this.scale)), h = Math.max(64, Math.round(buf.y * this.scale));
    if (force || w !== this.size.x || h !== this.size.y) { this.size.set(w, h); this.rt.setSize(w, h); }
  }
  // decide which objects take part (cheap traverse, a few times a minute: the detail meshes arrive late)
  refresh() {
    const skip = this.skipLayers; skip.clear(); const F = this.flora, S = this.structures;
    const addTiers = gs => gs && gs.forEach(g => g.tiers && g.tiers.forEach(t => t && t.forEach(m => skip.add(m))));
    addTiers(F.bushGroups); addTiers(F.bloomGroups); (F.coverCells || []).forEach(m => skip.add(m)); F.petalMesh && skip.add(F.petalMesh); (S.sprayInstances ? [].concat(S.sprayInstances) : []).forEach(m => skip.add(m)); (this.exclude || []).forEach(m => skip.add(m));
    this.scene.traverse(o => {
      if (o === this.cam) return;
      if (o.isLight) { o.layers.enable(LAYER); return; }
      if (!(o.isMesh || o.isPoints || o.isLine)) return;
      const m = o.material, add = m && (m.blending === THREE.AdditiveBlending), trans = m && m.transparent && !m.alphaTest;
      if (skip.has(o) || add || trans || o.isSprite) o.layers.disable(LAYER); else o.layers.enable(LAYER);
    });
    this.sky && this.sky.stars && this.sky.stars.layers.enable(LAYER);
  }
  /** returns the texture matrix for the water shader and keeps `amount` (0..1) smooth so the pond fades between mirror and analytic sky */
  update(dt, camera, sky) {
    this.sky = sky; const want = this.level >= 0 && camera.position.y > WATER_Y + .15;
    this.sinceRefresh += dt; if (this.sinceRefresh > 4) { this.sinceRefresh = 0; this.refresh(); this.ready = true; }
    this.pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); this.frustum.setFromProjectionMatrix(this.pv);
    const dx = camera.position.x - WORLD.pond.x, dz = camera.position.z - WORLD.pond.z, near = dx * dx + dz * dz < 60 * 60;
    this.active = want && near && this.ready && this.frustum.intersectsSphere(this.pondC);
    this.vis += ((this.active ? 1 : 0) - this.vis) * Math.min(1, dt * 4); this.amount.value = this.vis;
    if (!this.active) return;
    this.frame++; if (this.frame % this.every) return;
    this.resize(false); this.render(camera);
  }
  render(camera) {
    const r = this.r, cam = this.cam, view = this._v, rot = this._r, look = this._la, tg = this._tg, rp = this._t.set(0, WATER_Y, 0);
    const cp = this._cp || (this._cp = new THREE.Vector3()); cp.setFromMatrixPosition(camera.matrixWorld);
    view.subVectors(rp, cp); view.reflect(N).negate().add(rp);
    rot.extractRotation(camera.matrixWorld); look.set(0, 0, -1).applyMatrix4(rot).add(cp); tg.subVectors(rp, look).reflect(N).negate().add(rp);
    cam.position.copy(view); cam.up.set(0, 1, 0).applyMatrix4(rot).reflect(N); cam.lookAt(tg);
    cam.far = Math.min(camera.far, 600); cam.near = camera.near; cam.aspect = camera.aspect; cam.fov = camera.fov; cam.updateProjectionMatrix(); cam.updateMatrixWorld(); cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    this.texMat.set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    const prevT = r.getRenderTarget(), prevClip = r.clippingPlanes, prevAuto = r.shadowMap.autoUpdate, prevXR = r.xr.enabled, prevTone = r.toneMapping;
    r.xr.enabled = false; r.shadowMap.autoUpdate = false; r.clippingPlanes = [this.plane];
    r.setRenderTarget(this.rt); r.setClearColor(0x000000, 0); r.clear(true, true, false);
    r.render(this.scene, cam);
    r.setRenderTarget(prevT); r.clippingPlanes = prevClip; r.shadowMap.autoUpdate = prevAuto; r.xr.enabled = prevXR;
  }
  dispose() { this.rt.dispose(); }
}
