// Generic per-instance distance LOD + frustum culling over shared InstancedMeshes.
import * as THREE from 'three';
const frustum = new THREE.Frustum(), pv = new THREE.Matrix4(), sph = new THREE.Sphere();

export class LODSet {
  // items: [{m:Float32Array(16), x,y,z,r, group, c:[r,g,b], [lo]:scale for last tier}]
  // groups: array of { tiers: [ [InstancedMesh,...] | null, ... ] } ; thresholds: ascending distances; tier i used while d < thresholds[i]
  constructor(items, groups, thresholds, cullDist) {
    this.items = items; this.groups = groups; this.th = thresholds.slice(); this.baseTh = thresholds.slice(); this.cull = cullDist; this.counts = groups.map(g => g.tiers.map(() => 0));
    this.cap = null; this.stats = { drawn: [0, 0, 0], total: items.length };
  }
  update(camera) {
    pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); frustum.setFromProjectionMatrix(pv);
    const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z, T = this.th, G = this.groups;
    for (const c of this.counts) c.fill(0);
    const drawn = this.stats.drawn; drawn.fill(0);
    for (const it of this.items) {
      const dx = it.x - cx, dy = it.y - cy, dz = it.z - cz, d2 = dx * dx + dy * dy + dz * dz, lim = this.cull + it.r;
      if (d2 > lim * lim) continue;
      sph.center.set(it.x, it.y, it.z); sph.radius = it.r; if (!frustum.intersectsSphere(sph)) continue;
      const d = Math.sqrt(d2); let tier = 0; while (tier < T.length && d >= T[tier]) tier++;
      const grp = G[it.group]; if (tier >= grp.tiers.length) continue;
      // fall back to the next available tier when a detailed tier is not loaded yet
      while (tier < grp.tiers.length && !grp.tiers[tier]) tier++; if (tier >= grp.tiers.length) continue;
      const meshes = grp.tiers[tier], k = this.counts[it.group][tier]++;
      if (k >= meshes[0].instanceMatrix.count) { this.counts[it.group][tier]--; continue; }
      const f = it.lo && tier === grp.tiers.length - 1 ? it.lo : 1, a = meshes[0].instanceMatrix.array, o = k * 16, m = it.m;
      if (f === 1) a.set(m, o); else { for (let i = 0; i < 12; i++) a[o + i] = m[i] * f; for (let i = 12; i < 16; i++) a[o + i] = m[i]; }
      if (meshes[0].instanceColor) { const ca = meshes[0].instanceColor.array; ca[k * 3] = it.c[0]; ca[k * 3 + 1] = it.c[1]; ca[k * 3 + 2] = it.c[2]; }
      drawn[Math.min(2, tier)]++;
    }
    for (let g = 0; g < G.length; g++) for (let t = 0; t < G[g].tiers.length; t++) {
      const ms = G[g].tiers[t]; if (!ms) continue; const n = this.counts[g][t];
      for (const m of ms) { m.count = n; m.visible = n > 0; }
      const m0 = ms[0]; m0.instanceMatrix.needsUpdate = n > 0; if (m0.instanceColor) m0.instanceColor.needsUpdate = n > 0;
    }
  }
}
// Build an InstancedMesh pair that shares the same instance buffers (e.g. leaves + stems of the same bush).
export function sharedInstances(geoms, mats, capacity, withColor = true) {
  const first = new THREE.InstancedMesh(geoms[0], mats[0], capacity); first.frustumCulled = false; first.count = 0;
  if (withColor) { first.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3); first.instanceColor.setUsage(THREE.DynamicDrawUsage); }
  first.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const out = [first];
  for (let i = 1; i < geoms.length; i++) { const m = new THREE.InstancedMesh(geoms[i], mats[i], capacity); m.instanceMatrix = first.instanceMatrix; m.instanceColor = first.instanceColor; m.frustumCulled = false; m.count = 0; out.push(m); }
  return out;
}
