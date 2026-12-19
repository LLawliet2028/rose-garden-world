import * as THREE from 'three';
// Crossed-quad cards sampled from the 4x2 undergrowth atlas. Pivot at the base. KTX2 UVs: v=0 is the top row of the image.
export function cardGeo(cell, w, h, planes = 3, bend = 0) {
  const col = cell % 4, row = Math.floor(cell / 4), u0 = col / 4 + .002, u1 = (col + 1) / 4 - .002, v0 = row / 2 + .002, v1 = (row + 1) / 2 - .002;
  const pos = [], uv = [], nor = [], idx = [], SEG = 3;
  for (let p = 0; p < planes; p++) {
    const a = p / planes * Math.PI, c = Math.cos(a), s = Math.sin(a), base = pos.length / 3;
    for (let j = 0; j <= SEG; j++) for (let i = 0; i <= 1; i++) {
      const t = j / SEG, x = (i - .5) * w, y = t * h, b = bend * t * t * h;
      pos.push(x * c + s * b, y, x * s - c * b); uv.push(u0 + (u1 - u0) * i, v1 - (v1 - v0) * t); nor.push(0, 1, 0);
    }
    for (let j = 0; j < SEG; j++) { const q = base + j * 2; idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setIndex(idx);
  return g;
}
export const SPRAY = (() => { // single bent leaf spray for climbing roses (uv matches leaf_albedo: u along length, v across, v=0 top)
  const pos = [], uv = [], idx = [], nu = 2, nv = 3;
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const u = i / nu, v = j / nv, x = u, z = (v - .5) * .72, y = -.35 * u * u + .2 * Math.abs(v - .5) * .72;
    pos.push(x, y, z); uv.push(u, v);
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1; idx.push(a, b, c, b, d, c); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  return g;
})();
