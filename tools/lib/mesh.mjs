// Minimal indexed-mesh builder used by the offline asset generators.
export class MeshBuilder {
  constructor() { this.pos = []; this.uv = []; this.col = []; this.idx = []; this.nor = null; }
  get vcount() { return this.pos.length / 3; }
  // fn(u,v) -> {p:[x,y,z], uv:[u,v], c:[r,g,b]}; u,v in 0..1. Winding gives normals toward (du x dv).
  grid(nu, nv, fn, flip = false) {
    const base = this.vcount;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const s = fn(i / nu, j / nv, i, j);
      this.pos.push(s.p[0], s.p[1], s.p[2]); this.uv.push(s.uv[0], s.uv[1]);
      const c = s.c || [1, 1, 1]; this.col.push(c[0], c[1], c[2]);
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = base + j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
      if (!flip) this.idx.push(a, b, c, b, d, c); else this.idx.push(a, c, b, b, c, d);
    }
    return this;
  }
  append(o, m) { // m: optional (x,y,z)->[x,y,z] transform for positions
    const base = this.vcount;
    for (let i = 0; i < o.pos.length; i += 3) {
      const p = m ? m(o.pos[i], o.pos[i + 1], o.pos[i + 2]) : [o.pos[i], o.pos[i + 1], o.pos[i + 2]];
      this.pos.push(p[0], p[1], p[2]);
    }
    for (const v of o.uv) this.uv.push(v); for (const v of o.col) this.col.push(v);
    for (const i of o.idx) this.idx.push(base + i);
    return this;
  }
  computeNormals() {
    const n = new Float32Array(this.pos.length), p = this.pos, I = this.idx;
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (const k of [a, b, c]) { n[k] += nx; n[k + 1] += ny; n[k + 2] += nz; }
    }
    for (let i = 0; i < n.length; i += 3) {
      const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1; n[i] /= l; n[i + 1] /= l; n[i + 2] /= l;
    }
    this.nor = n; return this;
  }
  // Weld coincident seam vertices (same position+uv) before normals so smooth shading crosses grid joins.
  arrays() {
    if (!this.nor) this.computeNormals();
    return {
      position: new Float32Array(this.pos), normal: this.nor, uv: new Float32Array(this.uv),
      color: new Float32Array(this.col), color4: (() => { const o = new Float32Array(this.col.length / 3 * 4); for (let i = 0; i < this.col.length / 3; i++) { o[i*4] = this.col[i*3]; o[i*4+1] = this.col[i*3+1]; o[i*4+2] = this.col[i*3+2]; o[i*4+3] = 1; } return o; })(), indices: new Uint32Array(this.idx)
    };
  }
  get triangles() { return this.idx.length / 3; }
}
export const v3 = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  mul: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  len: a => Math.hypot(a[0], a[1], a[2]),
  norm: a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
};
// tube along a polyline of [x,y,z] points with per-point radius; closed ring of `seg` verts
export function tube(M, pts, radii, seg, color = [1, 1, 1], uvScale = 1) {
  const n = pts.length; let prevN = null; const rings = [];
  for (let i = 0; i < n; i++) {
    const t = v3.norm(v3.sub(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]));
    let ref = Math.abs(t[1]) < .9 ? [0, 1, 0] : [1, 0, 0];
    let a = v3.norm(v3.cross(t, ref)); if (prevN) { // parallel transport
      const d = v3.dot(prevN, t); a = v3.norm(v3.sub(prevN, v3.mul(t, d)));
    }
    const b = v3.cross(t, a); prevN = a; rings.push([a, b]);
  }
  let acc = 0;
  M.grid(seg, n - 1, (u, v, i, j) => {
    const [a, b] = rings[j], ang = u * Math.PI * 2, r = radii[j];
    const c = pts[j]; if (i === 0 && j > 0) acc += v3.len(v3.sub(pts[j], pts[j - 1]));
    return { p: [c[0] + (a[0] * Math.cos(ang) + b[0] * Math.sin(ang)) * r, c[1] + (a[1] * Math.cos(ang) + b[1] * Math.sin(ang)) * r, c[2] + (a[2] * Math.cos(ang) + b[2] * Math.sin(ang)) * r], uv: [u * 2, j / (n - 1) * uvScale], c: color };
  });
}
