// STL sculpt -> web-ready skinned GLB (Meshopt). Usage: node tools/build-creature.mjs [in.stl] [out.glb]
//  * welds the STL, converts Z-up -> Y-up (head toward -Z, right = +X), keeps model units
//  * bakes a per-vertex cavity value (feather gaps / folds) on the full-res mesh, then simplifies with it preserved
//  * procedural skinning: root + 3 wing bones per side (upper arm, forearm, hand)
import { Document, NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import fs from 'fs';

const IN = process.argv[2] || 'tools/tmp/h.stl';
const OUT = process.argv[3] || 'assets/models/hippogriff.glb';
const TARGET_TRIS = +(process.env.TRIS || 110000);
await MeshoptEncoder.ready; await MeshoptSimplifier.ready;

// ---- 1. read + weld ----
const buf = fs.readFileSync(IN);
const nTri = buf.readUInt32LE(80);
const map = new Map(); const pos = []; const idx = new Uint32Array(nTri * 3);
for (let t = 0; t < nTri; t++) {
  const o = 84 + t * 50 + 12;
  for (let k = 0; k < 3; k++) {
    const x = buf.readFloatLE(o + k * 12), y = buf.readFloatLE(o + k * 12 + 4), z = buf.readFloatLE(o + k * 12 + 8);
    const key = Math.round(x * 1e4) + ',' + Math.round(y * 1e4) + ',' + Math.round(z * 1e4);
    let i = map.get(key);
    if (i === undefined) { i = pos.length / 3; map.set(key, i); pos.push(-x, z, y); }   // (x,y,z) -> (-x, z, y): det +1
    idx[t * 3 + k] = i;
  }
}
map.clear();
let P = Float32Array.from(pos); let nV = P.length / 3;
// drop degenerate triangles
{ const keep = []; for (let t = 0; t < nTri; t++) { const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2]; if (a !== b && b !== c && a !== c) keep.push(a, b, c); } var I0 = Uint32Array.from(keep); }
console.log('welded verts', nV, 'tris', I0.length / 3);

// ---- 2. normals + cavity on full-res ----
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
  // smoothed copy (3 Laplacian passes) -> cavity = how far the local average sits outside the surface along the normal
  let S = Float32Array.from(P);
  for (let it = 0; it < 3; it++) {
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
const cav = cavity(P, I0, nV);
{ const s = Float32Array.from(cav).sort(); const q = f => s[Math.floor(f * (s.length - 1))].toFixed(3); console.log('cavity pct 1/10/50/90/99:', q(.01), q(.1), q(.5), q(.9), q(.99)); }
// normalise: 0 = deep crease, .5 = flat, 1 = ridge
const K = +(process.env.CAVK || 12);
const cavN = new Float32Array(nV); for (let v = 0; v < nV; v++) cavN[v] = Math.min(1, Math.max(0, .5 - cav[v] * K * .5));

// ---- 3. simplify (positions + cavity as an attribute) ----
const scale = MeshoptSimplifier.getScale(P, 3);
const [I1, err] = MeshoptSimplifier.simplifyWithAttributes(I0, P, 3, cavN, 1, [.06], null, TARGET_TRIS * 3, 0.02, []);
const [remap, nU] = MeshoptSimplifier.compactMesh(I1);
const P2 = new Float32Array(nU * 3), C2 = new Float32Array(nU);
for (let v = 0; v < nV; v++) { const r = remap[v]; if (r !== 0xffffffff && r < nU) { P2.set(P.subarray(v * 3, v * 3 + 3), r * 3); C2[r] = cavN[v]; } }
console.log('simplified tris', I1.length / 3, 'verts', nU, 'rel.err', err.toFixed(5), 'scale', scale.toFixed(1));
const N2 = normals(P2, I1);

// ---- 4. skinning ----
// 29 bones. 0 root | 1,2 tail | 3 neck | 4 head | then per side (R = +x first, base 5; L base 17), 12 each:
//   +0 upper arm  +1 forearm  +2 hand  +3..+7 primary feathers (5 fans)  +8 fore-leg upper  +9 fore-leg lower  +10 hind thigh  +11 hind shin
const SH = [8, 27, -10], EL = [24, 36, -12], WR = [36.5, 43, -13];
const FL_SH = [4, 21, -14.5], FL_EL = [4.6, 12, -11.5], HL_HIP = [4.2, 20, 18.5], HL_KN = [4.3, 13, 16.5];
const TAIL0 = [0, 20, 22], TAIL1 = [0, 25, 30], NECK = [0, 23, -9], HEAD = [0, 24.5, -15.5];
const PRIM_C = [-12, 2, 16, 30, 44].map(d => d * Math.PI / 180), PRIM_W = 14 * Math.PI / 180;
const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const J = new Uint8Array(nU * 4), W = new Float32Array(nU * 4);
const SIDE = [5, 17], SW = 12;
for (let v = 0; v < nU; v++) {
  const x = P2[v * 3], y = P2[v * 3 + 1], z = P2[v * 3 + 2], ax = Math.abs(x), sd = x >= 0 ? 0 : 1, B = SIDE[sd];
  const cand = new Map(); const add = (b, w) => { if (w > 1e-4) cand.set(b, (cand.get(b) || 0) + w); };
  // region gates (each 0..1), rest goes to the root
  const gWing = sm(6.5, 11.5, ax) * sm(16, 25, y);
  const legX = sm(1.6, 3, ax) * (1 - sm(7.8, 9.6, ax));
  const gHind = legX * sm(19.5, 15.5, y) * sm(5, 9, z);
  const lowF = sm(12, 8, y), legXf = (1 - lowF) * sm(2, 3.4, ax) * (1 - sm(7.8, 9.6, ax)) + lowF * sm(.2, 1.2, ax) * (1 - sm(7.8, 9.6, ax));   // toes reach in toward the midline
  const gFore = legXf * sm(19.5, 15.5, y) * sm(-8, -10.5, z);
  const gTail = (1 - sm(2.5, 5, ax)) * sm(20.5, 25, z) * sm(13, 17, y) * (1 - gHind);
  const gHead = (1 - sm(2.4, 3.8, ax)) * sm(17.5, 19.5, y) * sm(-8, -11, z);
  let tot = gWing + gHind + gFore + gTail + gHead, sc = tot > 1 ? 1 / tot : 1;
  if (gWing > 0) {
    const g = gWing * sc, span = Math.min(1, Math.max(0, (ax - SH[0]) / (54 - SH[0])));
    const wHand = sm(.5, .72, span), wFore = sm(.16, .4, span) * (1 - wHand), wUp = Math.max(0, 1 - wHand - wFore);
    const pr = sm(.62, .86, span);                                     // outer fan of primary feathers
    add(B + 0, g * wUp); add(B + 1, g * wFore); add(B + 2, g * wHand * (1 - pr));
    const phi = Math.atan2(z - WR[2], Math.max(ax - WR[0], .5)); let ps = 0; const pw = [];
    for (let i = 0; i < 5; i++) { const d = Math.abs(phi - PRIM_C[i]) / PRIM_W; const w = Math.max(0, 1 - d); pw.push(w); ps += w; }
    if (ps < 1e-3) { add(B + 2, g * wHand * pr); } else for (let i = 0; i < 5; i++) add(B + 3 + i, g * wHand * pr * pw[i] / ps);
  }
  if (gHind > 0) { const g = gHind * sc, lo = sm(15, 10.5, y); add(B + 10, g * (1 - lo)); add(B + 11, g * lo); }
  if (gFore > 0) { const g = gFore * sc, lo = sm(13, 9, y); add(B + 8, g * (1 - lo)); add(B + 9, g * lo); }
  if (gTail > 0) { const g = gTail * sc, t1 = sm(26.5, 32, z); add(1, g * (1 - t1)); add(2, g * t1); }
  if (gHead > 0) { const g = gHead * sc, hd = sm(-13, -18, z); add(3, g * (1 - hd)); add(4, g * hd); }
  let used = 0; for (const w of cand.values()) used += w; add(0, Math.max(0, 1 - used));
  const top = [...cand.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4); let s = 0; for (const [, w] of top) s += w;
  top.forEach(([bn, w], k) => { J[v * 4 + k] = bn; W[v * 4 + k] = w / s; });
}

// ---- 5. glTF ----
const doc = new Document(); const b = doc.createBuffer();
doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
const acc = (name, type, arr) => doc.createAccessor(name).setType(type).setArray(arr).setBuffer(b);
const prim = doc.createPrimitive()
  .setAttribute('POSITION', acc('pos', 'VEC3', P2)).setAttribute('NORMAL', acc('nor', 'VEC3', N2))
  .setAttribute('JOINTS_0', acc('j', 'VEC4', J)).setAttribute('WEIGHTS_0', acc('w', 'VEC4', W))
  .setAttribute('_CAVITY', acc('cav', 'SCALAR', C2)).setIndices(acc('idx', 'SCALAR', I1))
  .setMaterial(doc.createMaterial('hippogriff').setRoughnessFactor(.8).setMetallicFactor(0).setBaseColorFactor([.45, .32, .2, 1]));
const mesh = doc.createMesh('hippogriff').addPrimitive(prim);
const root = doc.createNode('root');
const bones = [root], world = [[0, 0, 0]];
const bone = (name, wp, parent) => { const n = doc.createNode(name).setTranslation(wp.map((c, i) => c - world[bones.indexOf(parent)][i])); parent.addChild(n); bones.push(n); world.push(wp); return n; };
const t0 = bone('tail0', TAIL0, root), t1 = bone('tail1', TAIL1, t0);
const neck = bone('neck', NECK, root); bone('head', HEAD, neck);
for (const s of [1, -1]) {
  const m = p => [p[0] * s, p[1], p[2]], nm = s > 0 ? 'R' : 'L';
  const u = bone('upper' + nm, m(SH), root), f = bone('fore' + nm, m(EL), u), h = bone('hand' + nm, m(WR), f);
  for (let i = 0; i < 5; i++) bone('prim' + nm + i, m(WR), h);
  const fu = bone('flUp' + nm, m(FL_SH), root); bone('flLo' + nm, m(FL_EL), fu);
  const hu = bone('hlUp' + nm, m(HL_HIP), root); bone('hlLo' + nm, m(HL_KN), hu);
}
console.log('bones', bones.length);
const ibm = new Float32Array(bones.length * 16);
world.forEach((wp, i) => { ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -wp[0], -wp[1], -wp[2], 1], i * 16); });
const skin = doc.createSkin('rig').setInverseBindMatrices(acc('ibm', 'MAT4', ibm)).setSkeleton(root);
bones.forEach(n => skin.addJoint(n));
const meshNode = doc.createNode('hippogriff').setMesh(mesh).setSkin(skin);
doc.createScene('s').addChild(root).addChild(meshNode);

await new NodeIO().registerExtensions([EXTMeshoptCompression]).registerDependencies({ 'meshopt.encoder': MeshoptEncoder }).write(OUT, doc);
console.log('wrote', OUT, (fs.statSync(OUT).size / 1048576).toFixed(2), 'MB');
