// Castle STL (one assembled, print-cropped block of castle + rock) -> web GLB with three LODs (Meshopt).
//   node tools/build-castle.mjs [in.stl] [out.glb]
//  * welds, converts Z-up -> Y-up and turns the cliff side to +Z (the loch), origin = footprint centre, base y = 0
//  * flattens the embossed lettering on the print's cut face and roughens that face into broken rock
//  * bakes a per-vertex cavity value (window reveals, mortar gaps, crevices) so the shader can light windows / darken cracks
import { Document, NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import fs from 'fs';

const IN = process.argv[2] || 'tools/tmp/castle.stl';
const OUT = process.argv[3] || 'assets/models/castle.glb';
const HI = +(process.env.HI || 300000), MID = +(process.env.MID || 90000), LO = +(process.env.LO || 30000);
await MeshoptEncoder.ready; await MeshoptSimplifier.ready;

// ---- 1. read + weld (numeric key, ~1 mm tolerance in model units) ----
const buf = fs.readFileSync(IN);
const nTri = buf.readUInt32LE(80);
const map = new Map(); const pos = []; const idx0 = new Uint32Array(nTri * 3);
const q = v => Math.round((v + 64) * 1000);
let xmin = 1e9;
for (let t = 0; t < nTri; t++) {
  const o = 84 + t * 50 + 12;
  for (let k = 0; k < 3; k++) {
    const x = buf.readFloatLE(o + k * 12), y = buf.readFloatLE(o + k * 12 + 4), z = buf.readFloatLE(o + k * 12 + 8);
    const key = q(x) + 131072 * (q(y) + 131072 * q(z));
    let i = map.get(key);
    if (i === undefined) { i = pos.length / 3; map.set(key, i); pos.push(x, y, z); if (x < xmin) xmin = x; }
    idx0[t * 3 + k] = i;
  }
}
map.clear();
let nV0 = pos.length / 3;
console.log('welded verts', nV0, 'tris', nTri, 'cut face at x =', xmin.toFixed(3));

// ---- 2. cut face: flatten the lettering, then break the plane up like a rock face ----
const hash = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
const vn = (a, b) => { const ia = Math.floor(a), ib = Math.floor(b), fa = a - ia, fb = b - ib, u = fa * fa * (3 - 2 * fa), v = fb * fb * (3 - 2 * fb);
  return hash(ia, ib) * (1 - u) * (1 - v) + hash(ia + 1, ib) * u * (1 - v) + hash(ia, ib + 1) * (1 - u) * v + hash(ia + 1, ib + 1) * u * v; };
const fbm = (a, b) => vn(a, b) * .5 + vn(a * 2.1, b * 2.1) * .3 + vn(a * 4.3, b * 4.3) * .2;
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
let flat = 0;
for (let v = 0; v < nV0; v++) {
  let x = pos[v * 3]; const y = pos[v * 3 + 1], z = pos[v * 3 + 2];
  let d = x - xmin;
  if (d < .2) { x = xmin; d = 0; flat++; }
  const w = 1 - sstep(.1, 1.8, d);
  if (w > 0) x += w * (fbm(y * .5, z * .5) * 1.6 + vn(y * 3, z * 3) * .25);
  pos[v * 3] = x;
}
console.log('flattened', flat, 'cut-face verts');

// ---- 3. to web frame: (x,y,z) -> (-x, z, y)  (det +1); cliff side ends up at +Z ----
let P = new Float32Array(nV0 * 3);
let minx = 1e9, maxx = -1e9, miny = 1e9, minz = 1e9, maxz = -1e9;
for (let v = 0; v < nV0; v++) { const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2]; P[v * 3] = -x; P[v * 3 + 1] = z; P[v * 3 + 2] = y;
  minx = Math.min(minx, -x); maxx = Math.max(maxx, -x); miny = Math.min(miny, z); minz = Math.min(minz, y); maxz = Math.max(maxz, y); }
pos.length = 0;
const cx = (minx + maxx) / 2, cz = (minz + maxz) / 2;
for (let v = 0; v < nV0; v++) { P[v * 3] -= cx; P[v * 3 + 1] -= miny; P[v * 3 + 2] -= cz; }
// drop degenerate triangles
let I0; { const keep = []; for (let t = 0; t < nTri; t++) { const a = idx0[t * 3], b = idx0[t * 3 + 1], c = idx0[t * 3 + 2]; if (a !== b && b !== c && a !== c) keep.push(a, b, c); } I0 = Uint32Array.from(keep); }
console.log('web frame bbox x', (minx - cx).toFixed(1), (maxx - cx).toFixed(1), 'z', (minz - cz).toFixed(1), (maxz - cz).toFixed(1), 'height', (P.reduce((m, _, i) => i % 3 === 1 ? Math.max(m, P[i]) : m, 0)).toFixed(1), 'tris', I0.length / 3);

// ---- 4. normals + cavity on the full-res mesh ----
function normals(P, I) {
  const n = new Float32Array(P.length);
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const q of [a, b, c]) { n[q] += nx; n[q + 1] += ny; n[q + 2] += nz; }
  }
  for (let i = 0; i < n.length; i += 3) { const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1; n[i] /= l; n[i + 1] /= l; n[i + 2] /= l; }
  return n;
}
function cavity(P, I, nV) {
  const N = normals(P, I);
  const deg = new Uint32Array(nV + 1);
  for (let t = 0; t < I.length; t += 3) for (let k = 0; k < 3; k++) deg[I[t + k] + 1] += 2;
  for (let i = 0; i < nV; i++) deg[i + 1] += deg[i];
  const adj = new Uint32Array(deg[nV]), fill = deg.slice(0, nV);
  for (let t = 0; t < I.length; t += 3) for (let k = 0; k < 3; k++) { const a = I[t + k], b = I[t + (k + 1) % 3]; adj[fill[a]++] = b; adj[fill[b]++] = a; }
  let S = Float32Array.from(P);
  for (let it = 0; it < 4; it++) {
    const S2 = new Float32Array(S.length);
    for (let v = 0; v < nV; v++) {
      const s = deg[v], e = deg[v + 1]; let x = 0, y = 0, z = 0;
      for (let j = s; j < e; j++) { const u = adj[j] * 3; x += S[u]; y += S[u + 1]; z += S[u + 2]; }
      const c = e - s || 1; S2[v * 3] = x / c; S2[v * 3 + 1] = y / c; S2[v * 3 + 2] = z / c;
    }
    S = S2;
  }
  const cav = new Float32Array(nV);
  for (let v = 0; v < nV; v++) cav[v] = (S[v * 3] - P[v * 3]) * N[v * 3] + (S[v * 3 + 1] - P[v * 3 + 1]) * N[v * 3 + 1] + (S[v * 3 + 2] - P[v * 3 + 2]) * N[v * 3 + 2];
  return cav;
}
const cav = cavity(P, I0, nV0);
const sorted = Float32Array.from(cav).sort(); const pc = f => sorted[Math.floor(f * (sorted.length - 1))];
const qa = Math.max(Math.abs(pc(.03)), Math.abs(pc(.97)));
console.log('cavity pct 1/10/50/90/99:', [.01, .1, .5, .9, .99].map(f => pc(f).toFixed(4)).join(' '), ' scale', qa.toFixed(4));
let cavN = new Float32Array(nV0); for (let v = 0; v < nV0; v++) cavN[v] = Math.min(1, Math.max(0, .5 - cav[v] / qa * .5));   // 0 = deep recess, .5 flat, 1 = ridge

// ---- 4b. skirt: the print is an open shell, so hang a rock wall below its rim to bury it in the ground / water ----
const SKIRT = +(process.env.SKIRT || 14);
{
  const nV = nV0, edges = new Map();
  for (let t = 0; t < I0.length; t += 3) for (let k = 0; k < 3; k++) {
    const a = I0[t + k], b = I0[t + (k + 1) % 3], lo = Math.min(a, b), hi = Math.max(a, b), key = lo * nV + hi, e = edges.get(key);
    if (e) e.n++; else edges.set(key, { n: 1, a, b });
  }
  const bnd = []; for (const e of edges.values()) if (e.n === 1) bnd.push(e);
  const down = new Map(); const addP = [], addC = []; let nv = nV;
  const drop = v => { let d = down.get(v); if (d === undefined) { d = nv++; down.set(v, d);
    const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2]; const j = (vn(x * 1.3, z * 1.3) - .5);
    addP.push(x * 0.985, -SKIRT + y * .15 + j * 1.5, z * 0.985); addC.push(.5); } return d; };
  const add = [];
  for (const e of bnd) { const ad = drop(e.a), bd = drop(e.b); add.push(e.b, e.a, ad, e.b, ad, bd); }
  const P3 = new Float32Array(nv * 3); P3.set(P); P3.set(addP, nV * 3);
  const C3 = new Float32Array(nv); C3.set(cavN); C3.set(addC, nV);
  const I3 = new Uint32Array(I0.length + add.length); I3.set(I0); I3.set(add, I0.length);
  console.log('boundary edges', bnd.length, 'skirt tris', add.length / 3);
  P = P3; I0 = I3; cavN = C3; nV0 = nv;
}

// ---- 5. simplify to two LODs ----
function lod(target, errLimit) {
  const [I1, err] = MeshoptSimplifier.simplifyWithAttributes(I0, P, 3, cavN, 1, [.08], null, target * 3, errLimit, []);
  const [remap, nU] = MeshoptSimplifier.compactMesh(I1);
  const P2 = new Float32Array(nU * 3), C2 = new Float32Array(nU);
  for (let v = 0; v < nV0; v++) { const r = remap[v]; if (r !== 0xffffffff && r < nU) { P2.set(P.subarray(v * 3, v * 3 + 3), r * 3); C2[r] = cavN[v]; } }
  console.log('LOD target', target, '->', I1.length / 3, 'tris', nU, 'verts, rel.err', err.toFixed(5));
  return { P: P2, C: C2, I: I1, N: normals(P2, I1) };
}
const hi = lod(HI, 0.03), mid = lod(MID, 0.06), lo = lod(LO, 0.12);

// ---- 6. glTF ----
const doc = new Document(); const b = doc.createBuffer();
doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
const acc = (name, type, arr) => doc.createAccessor(name).setType(type).setArray(arr).setBuffer(b);
const mat = doc.createMaterial('castle').setRoughnessFactor(.9).setMetallicFactor(0).setBaseColorFactor([.5, .48, .45, 1]);
const scene = doc.createScene('castle');
for (const [name, L] of [['castle_hi', hi], ['castle_mid', mid], ['castle_lo', lo]]) {
  const prim = doc.createPrimitive().setAttribute('POSITION', acc(name + 'p', 'VEC3', L.P)).setAttribute('NORMAL', acc(name + 'n', 'VEC3', L.N))
    .setAttribute('_CAVITY', acc(name + 'c', 'SCALAR', L.C)).setIndices(acc(name + 'i', 'SCALAR', L.I)).setMaterial(mat);
  const mesh = doc.createMesh(name).addPrimitive(prim); scene.addChild(doc.createNode(name).setMesh(mesh));
}
const io = new NodeIO().registerExtensions([EXTMeshoptCompression]).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
fs.mkdirSync('assets/models', { recursive: true });
await io.write(OUT, doc);
console.log('wrote', OUT, (fs.statSync(OUT).size / 1048576).toFixed(2), 'MB');
