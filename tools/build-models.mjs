// Bakes procedural roses, bushes and trees into Meshopt-compressed GLBs with KTX2 textures.
//   garden_core.glb   : materials + KTX2 textures + mid/low LODs  (needed to enter the garden)
//   garden_detail.glb : geometry only, hero (hi) LODs             (streamed in after the garden is visible)
import { Document, NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRTextureBasisu } from '@gltf-transform/extensions';
import { MeshoptEncoder } from 'meshoptimizer';
import fs from 'fs';
import { genRose, genRoseLow, STAGES } from './lib/rose.mjs';
import { genBushSkeleton, genBush, genTree, TREE_KINDS } from './lib/plants.mjs';
import { MeshBuilder, v3 } from './lib/mesh.mjs';

await MeshoptEncoder.ready;
const stats = [];

function makeDoc(withMaterials) {
  const doc = new Document(); const buf = doc.createBuffer(); const scene = doc.createScene('garden');
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  let mats = {};
  if (withMaterials) {
    doc.createExtension(KHRTextureBasisu).setRequired(true);
    const tex = (name, file) => doc.createTexture(name).setMimeType('image/ktx2').setImage(new Uint8Array(fs.readFileSync(`assets/tex/${file}.ktx2`)));
    const mk = (name, o) => {
      const m = doc.createMaterial(name).setDoubleSided(true).setRoughnessFactor(.6).setMetallicFactor(0);
      if (o.base) m.setBaseColorTexture(tex(name + '_base', o.base)); if (o.normal) m.setNormalTexture(tex(name + '_nor', o.normal)); if (o.orm) m.setOcclusionTexture(tex(name + '_orm', o.orm)); if (o.alpha) m.setAlphaMode('MASK').setAlphaCutoff(.5);
      return m;
    };
    mats = {
      petal: mk('petal', { base: 'petal_albedo', normal: 'petal_normal', orm: 'petal_orm' }),
      leaf: mk('leaf', { base: 'leaf_albedo', normal: 'leaf_normal', alpha: true }),
      barkOak: mk('bark_oak', { base: 'bark_oak_albedo', normal: 'bark_oak_normal' }),
      barkBirch: mk('bark_birch', { base: 'bark_birch_albedo', normal: 'bark_birch_normal' }),
      foliageBroad: mk('foliage_broad', { base: 'foliage_broad', alpha: true }),
      foliageNeedle: mk('foliage_needle', { base: 'foliage_needle', alpha: true }),
      stem: doc.createMaterial('stem').setDoubleSided(true).setRoughnessFactor(.7).setBaseColorFactor([1, 1, 1, 1]),
    };
  }
  return { doc, buf, scene, mats };
}
function addMesh(ctx, name, M, material, extras) {
  const a = M.arrays(), doc = ctx.doc, buf = ctx.buf;
  const acc = (t, arr, type) => doc.createAccessor().setType(type).setArray(arr).setBuffer(buf);
  const idx = a.position.length / 3 < 65536 ? new Uint16Array(a.indices) : a.indices;
  const prim = doc.createPrimitive()
    .setAttribute('POSITION', acc('p', a.position, 'VEC3')).setAttribute('NORMAL', acc('n', a.normal, 'VEC3'))
    .setAttribute('TEXCOORD_0', acc('u', a.uv, 'VEC2')).setAttribute('COLOR_0', acc('c', a.color4, 'VEC4'))
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(idx).setBuffer(buf));
  if (material) prim.setMaterial(material);
  const mesh = doc.createMesh(name).addPrimitive(prim);
  const node = doc.createNode(name).setMesh(mesh); if (extras) node.setExtras(extras);
  ctx.scene.addChild(node);
  stats.push({ name, tris: M.triangles, verts: M.vcount });
}
function canopyNormals(F) {
  F.computeNormals(); const n = F.nor, p = F.pos; const c = [0, 0, 0]; const N = p.length / 3;
  for (let i = 0; i < p.length; i += 3) { c[0] += p[i]; c[1] += p[i + 1]; c[2] += p[i + 2]; } c[0] /= N; c[1] /= N; c[2] /= N;
  for (let i = 0; i < p.length; i += 3) {
    const r = v3.norm([p[i] - c[0], (p[i + 1] - c[1]) * .8, p[i + 2] - c[2]]);
    const fl = [n[i], n[i + 1], n[i + 2]]; const s = Math.sign(v3.dot(fl, r)) || 1;
    const m = v3.norm([r[0] * .75 + fl[0] * s * .25, r[1] * .75 + fl[1] * s * .25 + .1, r[2] * .75 + fl[2] * s * .25]);
    n[i] = m[0]; n[i + 1] = m[1]; n[i + 2] = m[2];
  }
}
const round = a => a.map(v => +v.toFixed(4));

const core = makeDoc(true), detail = makeDoc(false);
const ctxFor = lod => lod === 'hi' ? detail : core;
const stageNames = Object.keys(STAGES);

// ---- roses
for (const lod of ['hi', 'mid']) for (const st of stageNames) for (let v = 0; v < 2; v++) addMesh(ctxFor(lod), `rose_${lod}_${st}_${v}`, genRose(st, lod, 101 + v * 17 + stageNames.indexOf(st) * 5), lod === 'hi' ? null : core.mats.petal);
for (let v = 0; v < 2; v++) addMesh(core, `rose_lo_${v}`, genRoseLow(7 + v * 3), core.mats.petal);

// ---- bushes (stems + leaf sprays; stems use vertex colours, leaves the leaf texture)
const skels = [1, 2, 3].map(s => genBushSkeleton(s * 11));
skels.forEach((sk, k) => {
  for (const lod of ['hi', 'mid', 'lo']) {
    const M = genBush(sk, lod, k * 9 + 2);
    // split canes (vertex-colour only) from leaves by colour: simple approach — keep one mesh using leaf material,
    // stems are tinted brown via COLOR_0 but sample the leaf texture's transparent area... so split properly:
    const stems = new MeshBuilder(), leaves = new MeshBuilder();
    // genBush appends stems first then leaves; leaf quads have grey vertex colours (r==g==b), stems are brown (r>b)
    const tris = M.idx; const col = M.col;
    const mapV = new Map(); const sel = (b, i) => { if (!mapV.has(b)) mapV.set(b, new Map()); const m = mapV.get(b); if (!m.has(i)) { m.set(i, b.vcount); b.pos.push(M.pos[i * 3], M.pos[i * 3 + 1], M.pos[i * 3 + 2]); b.uv.push(M.uv[i * 2], M.uv[i * 2 + 1]); b.col.push(col[i * 3], col[i * 3 + 1], col[i * 3 + 2]); } return m.get(i); };
    for (let t = 0; t < tris.length; t += 3) {
      const a = tris[t], isLeaf = Math.abs(col[a * 3] - col[a * 3 + 2]) < .001 && col[a * 3] === col[a * 3 + 1];
      const b = isLeaf ? leaves : stems; b.idx.push(sel(b, tris[t]), sel(b, tris[t + 1]), sel(b, tris[t + 2]));
    }
    const ex = lod === 'lo' ? undefined : undefined;
    const extras = { H: +sk.H.toFixed(3), blooms: sk.blooms.map(b => round([...b.p, ...b.d, b.s])) };
    const ctx = ctxFor(lod);
    addMesh(ctx, `bush_${k}_${lod}_leaves`, leaves, lod === 'hi' ? null : core.mats.leaf, extras);
    if (stems.vcount) addMesh(ctx, `bush_${k}_${lod}_stems`, stems, lod === 'hi' ? null : core.mats.stem);
  }
});

// ---- trees
const treeSpecs = [['oak', 1], ['oak', 2], ['birch', 1], ['birch', 2], ['yew', 1], ['maple', 1]];
for (const [kind, seed] of treeSpecs) for (const lod of ['hi', 'lo']) {
  const T = genTree(kind, lod, seed); canopyNormals(T.foliage);
  const ctx = lod === 'hi' ? detail : core;
  const bark = kind === 'birch' ? core.mats.barkBirch : core.mats.barkOak, fol = kind === 'yew' ? core.mats.foliageNeedle : core.mats.foliageBroad;
  addMesh(ctx, `tree_${kind}${seed}_${lod}_trunk`, T.trunk, lod === 'hi' ? null : bark);
  addMesh(ctx, `tree_${kind}${seed}_${lod}_foliage`, T.foliage, lod === 'hi' ? null : fol);
}

fs.mkdirSync('assets/models', { recursive: true });
const io = new NodeIO().registerExtensions([EXTMeshoptCompression, KHRTextureBasisu]).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
for (const [name, ctx] of [['garden_core', core], ['garden_detail', detail]]) {
  await io.write(`assets/models/${name}.glb`, ctx.doc);
  console.log(name, (fs.statSync(`assets/models/${name}.glb`).size / 1024).toFixed(0), 'KB');
}
fs.writeFileSync('tools/out-models.json', JSON.stringify(stats, null, 1));
const sum = f => stats.filter(f).reduce((a, s) => a + s.tris, 0);
console.log('rose hi open tris', stats.find(s => s.name === 'rose_hi_open_0').tris, '| mid open', stats.find(s => s.name === 'rose_mid_open_0').tris, '| lo', stats.find(s => s.name === 'rose_lo_0').tris);
console.log('bush hi/mid/lo tris', ['hi', 'mid', 'lo'].map(l => sum(s => s.name.startsWith('bush_0_' + l))));
console.log('tree hi/lo tris (oak1)', ['hi', 'lo'].map(l => sum(s => s.name.startsWith('tree_oak1_' + l))));
