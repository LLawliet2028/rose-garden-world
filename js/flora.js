// Roses (3 LOD tiers), foliage, trees, ground cover, petals and butterflies.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { QUALITY, WORLD, SEED, REDUCED_MOTION, TIER } from './config.js';
import { BEDS, bedMask, nearestPath, pondField, groundHeight, boundary, addCollider, scatter, rngFor, pathLen, pathAt, pathTangent, pondRadiusAt, tunnelRange } from './world.js';
import { tex, getKTX, makePetalMaterial, makeLeafMaterial, makeFoliageMaterial, addWind, shared } from './materials.js';
import { LODSet, sharedInstances } from './lod.js';
import { mulberry32, fbm, lerp, smooth, clamp, vnoise } from './noise.js';

const STAGES = ['bud', 'semi', 'open', 'full'], STAGE_R = { bud: .03, semi: .047, open: .06, full: .07 };
const PALETTE = [0xb0102a, 0x8a0f24, 0xd8402f, 0xe35d7a, 0xf1a9b8, 0xf2dfc4, 0xeb9770, 0xf6f1e8, 0xc4325a];
const TREE_MODELS = ['oak1', 'oak2', 'birch1', 'birch2', 'yew1', 'maple1'];
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _d = new THREE.Vector3(), _c = new THREE.Color();

function depthMat(map) { return new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: .5 }); }

export class Flora {
  constructor(scene, terrain, structures) { this.scene = scene; this.terrain = terrain; this.st = structures; this.detail = false; this.heroes = []; this.updateTimer = 0; this.stats = {}; }

  async loadModels(onProgress) {
    const loader = new GLTFLoader().setKTX2Loader(getKTX()).setMeshoptDecoder(MeshoptDecoder);
    const core = await loader.loadAsync('assets/models/garden_core.glb', e => e.total && onProgress && onProgress(e.loaded / e.total));
    this.core = {}; core.scene.traverse(o => { if (o.isMesh || o.name) this.core[o.name] = o; });
    return core;
  }
  loadDetail() {
    const loader = new GLTFLoader().setKTX2Loader(getKTX()).setMeshoptDecoder(MeshoptDecoder);
    return loader.loadAsync('assets/models/garden_detail.glb').then(g => { this.det = {}; g.scene.traverse(o => { if (o.name) this.det[o.name] = o; }); this.activateDetail(); });
  }
  geo(name, which = 'core') { const o = (which === 'core' ? this.core : this.det)[name]; return o && o.geometry; }

  async build() {
    const C = this.core, scene = this.scene, terrain = this.terrain;
    const pm = C.rose_mid_open_0.material, lm = C.bush_0_mid_leaves.material;
    this.petalMat = makePetalMaterial({ base: pm.map, normal: pm.normalMap, orm: pm.aoMap });
    this.leafMat = makeLeafMaterial({ base: lm.map, normal: lm.normalMap }, { windH: 'clamp(position.y * 0.8, 0.0, 1.0)', amp: .03 });
    this.stemMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .82, envMapIntensity: .5 }); addWind(this.stemMat, { h: 'clamp(position.y * 0.7, 0.0, 1.0)', amp: .018, flutter: 0, key: 'stem' });
    this.leafDepth = depthMat(lm.map);
    this.farLeafMat = this.leafMat;
    const rng = rngFor(1);

    // ---------------- plant beds: irregular drifts, varied height, colour fields
    const area = BEDS.map(b => Math.PI * b.rx * b.rz), tot = area.reduce((a, b) => a + b, 0);
    const bushes = [], blooms = [];
    const spacing = 0.78;
    BEDS.forEach((b, bi) => {
      const n = Math.round(QUALITY.bushCount * area[bi] / tot * 1.15);
      const pts = scatter(n, rng, { x0: b.x - b.rx, x1: b.x + b.rx, z0: b.z - b.rz, z1: b.z + b.rz }, spacing * (.9 + rng() * .25), (x, z) => bedMask(x, z) > .42 && nearestPath(x, z).d > 1.55 && pondField(x, z) > 1.6 && boundary(x, z) < .84);
      for (const [x, z] of pts) bushes.push({ x, z, bed: bi, edge: 1 - bedMask(x, z) });
    });
    // hero bushes close to the path (also used for the inspect interaction)
    const heroSpec = [
      { f: .17, side: -1, color: 0xc92e54, title: 'The first bloom', copy: 'A little reminder that lovely things do not need to hurry.' },
      { f: .47, side: 1, color: 0xe36b83, title: 'The quiet rose', copy: 'Some beauty is found when we slow down enough to notice it.' },
      { f: .83, side: -1, color: 0xf2a5ad, title: 'The evening rose', copy: 'May there always be a little softness waiting at the end of the day.' },
    ];
    const heroBush = [];
    for (const h of heroSpec) { const s = h.f * pathLen, p = pathAt(s), t = pathTangent(s); const x = p.x + t.z * h.side * 2.15, z = p.z - t.x * h.side * 2.15; bushes.push({ x, z, bed: -1, hero: h, edge: 0 }); heroBush.push({ x, z, h }); }

    // roadside drifts: dense, overlapping rose hedges on both sides of the path (skipping the tunnel and the pond)
    {
      const rr = mulberry32(SEED + 4242), [tA, tB] = tunnelRange(), dens = QUALITY.grassDensity >= 1 ? 1 : QUALITY.grassDensity >= .5 ? .7 : .45;
      const grid = new Map(), key = (x, z) => Math.floor(x / .6) + ',' + Math.floor(z / .6);
      for (const b of bushes) grid.set(key(b.x, b.z), 1);
      const free = (x, z, d) => { for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (grid.has(Math.floor(x / .6) + i + ',' + (Math.floor(z / .6) + j))) { if (d < .6) return false; } return true; };
      for (let s = 1; s < pathLen - 1; s += .62 / dens) {
        if (s > tA - 1 && s < tB + 1) continue;
        const p = pathAt(s), t = pathTangent(s);
        for (const side of [-1, 1]) {
          const rows = 2 + Math.floor(rr() * 3 * dens);
          for (let k = 0; k < rows; k++) {
            const off = 1.45 + k * .78 + rr() * .5 + (rr() < .15 ? rr() * 2.2 : 0), j = (rr() - .5) * .6;
            const x = p.x + t.z * side * off + t.x * j, z = p.z - t.x * side * off + t.z * j;
            if (nearestPath(x, z).d < 1.38 || pondField(x, z) < 1.6 || boundary(x, z) > .86) continue;
            if (grid.has(key(x, z))) continue; grid.set(key(x, z), 1);
            bushes.push({ x, z, bed: -2, edge: Math.max(0, (off - 2.2) * .12) });
          }
        }
      }
    }

    const colorField = (x, z) => fbm(x * .1 + 3, z * .1 - 7, 3, 11), tintFor = (x, z, r) => { const f = colorField(x, z) * PALETTE.length * .999, i = Math.floor(f); const a = _c.set(PALETTE[(i + (r() < .1 ? 1 : 0)) % PALETTE.length]).clone(); return a; };
    const items = [], bloomItems = [];
    for (const [bi, b] of bushes.entries()) {
      const r = mulberry32(SEED + bi * 31), kind = Math.floor(r() * 3), y = groundHeight(b.x, b.z);
      const sc = lerp(.78, 1.3, clamp(1 - b.edge * 1.4 + (r() - .5) * .5, 0, 1)) * (b.hero ? 1.05 : 1), yaw = r() * 6.28;
      _m.compose(_p.set(b.x, y - .03, b.z), _q.setFromEuler(_e.set((r() - .5) * .08, yaw, (r() - .5) * .08)), _s.set(sc * (.9 + r() * .2), sc, sc * (.9 + r() * .2)));
      const bm = _m.clone(), tone = lerp(.8, 1.15, r());
      items.push({ m: new Float32Array(bm.elements), x: b.x, y: y + .7 * sc, z: b.z, r: 1.1 * sc, group: kind, c: [tone * .97, tone, tone * .85], kind, sc });
      collideBush(b.x, b.z, .42 * sc); terrain.paintAO(b.x, b.z, .95 * sc, .5);
      // blooms from the baked bloom sites
      const sites = this.core[`bush_${kind}_mid_leaves`].userData.blooms;
      const base = tintFor(b.x, b.z, r), stageBias = r();
      for (const s of sites) {
        if (r() < .12) continue;
        const stage = pickStage(r, stageBias), variant = r() < .5 ? 0 : 1, st = STAGE_R[stage];
        _p.set(s[0], s[1], s[2]).applyMatrix4(bm); _d.set(s[3], s[4], s[5]).transformDirection(bm); _q.setFromUnitVectors(_up, _d); _q2.setFromAxisAngle(_up, r() * 6.28); _q.multiply(_q2);
        const bs = s[6] * sc * (.88 + r() * .3) * (b.hero ? 1.12 : 1);
        _m.compose(_p, _q, _s.setScalar(bs)); const c = base.clone().multiplyScalar(.88 + r() * .24).offsetHSL((r() - .5) * .015, (r() - .5) * .08, 0);
        if (stage === 'full') c.multiplyScalar(.93);
        bloomItems.push(mkBloom(_m, _p, bs, stage, variant, c));
      }
    }
    // climbing blooms from the tunnel
    const tr = mulberry32(SEED + 777);
    for (const s of this.st.bloomSites) {
      _d.copy(s.d); _q.setFromUnitVectors(_up, _d); _q2.setFromAxisAngle(_up, tr() * 6.28); _q.multiply(_q2); _m.compose(s.p, _q, _s.setScalar(s.s));
      const c = _c.set(s.color).clone().multiplyScalar(.9 + tr() * .2);
      bloomItems.push(mkBloom(_m, s.p, s.s, s.stage, tr() < .5 ? 0 : 1, c));
    }
    function mkBloom(m, p, s, stage, variant, c) { return { m: new Float32Array(m.elements), x: p.x, y: p.y, z: p.z, r: .12 * s + .02, group: STAGES.indexOf(stage) * 2 + variant, c: [c.r, c.g, c.b], lo: STAGE_R[stage] / .06 * 1.0, stage }; }
    function pickStage(r, bias) { const u = r(); const b = bias; const w = [.18 + .25 * (1 - b), .26, .3 + .15 * b, .18 + .1 * b]; let s = 0, t = w.reduce((a, c) => a + c, 0), x = u * t; for (let i = 0; i < 4; i++) { s += w[i]; if (x <= s) return STAGES[i]; } return 'open'; }
    function collideBush(x, z, r) { addCollider(x, z, r, 'bush'); }
    this.bushItems = items; this.bloomItems = bloomItems; this.heroBush = heroBush;

    // ---------------- instanced meshes + LOD sets
    const cap = n => Math.max(1, n);
    const bushGroups = [0, 1, 2].map(k => {
      const n = cap(items.filter(i => i.kind === k).length), mk = (lod, mats) => {
        const g = [this.geo(`bush_${k}_${lod}_leaves`, lod === 'hi' ? 'det' : 'core'), this.geo(`bush_${k}_${lod}_stems`, lod === 'hi' ? 'det' : 'core')].filter(Boolean);
        return g.length ? { geoms: g } : null;
      };
      const tiers = ['hi', 'mid', 'lo'].map(lod => {
        if (lod === 'hi') return null;   // filled when the detail GLB arrives
        const geoms = [this.geo(`bush_${k}_${lod}_leaves`), this.geo(`bush_${k}_${lod}_stems`)].filter(Boolean);
        const mats = geoms.length === 2 ? [this.leafMat, this.stemMat] : [this.leafMat];
        const ms = sharedInstances(geoms, mats, n); ms.forEach(m => { scene.add(m); }); return ms;
      });
      return { tiers, n, k };
    });
    // group indices must match item.group (kind); items store per-kind items only
    this.bushLOD = new LODSet(items, bushGroups, [QUALITY.bushHi, QUALITY.bushMid], 120);
    this.bushGroups = bushGroups;
    const bloomGroups = [];
    for (let s = 0; s < 4; s++) for (let v = 0; v < 2; v++) {
      const n = cap(bloomItems.filter(i => i.group === s * 2 + v).length), st = STAGES[s];
      const mid = sharedInstances([this.geo(`rose_mid_${st}_${v}`)], [this.petalMat], n); const lo = sharedInstances([this.geo(`rose_lo_${v}`)], [this.petalMat], n);
      [...mid, ...lo].forEach(m => scene.add(m));
      bloomGroups.push({ tiers: [null, mid, lo], n, s, v });
    }
    this.bloomLOD = new LODSet(bloomItems, bloomGroups, [QUALITY.heroDist, QUALITY.midDist], 70);
    this.bloomGroups = bloomGroups;

    await this.buildTrees(rng);
    await this.buildGroundCover();
    this.buildHeroes();
    this.buildPetalsAndButterflies(rng);
    terrain.commitSplat();
    this.stats.bushes = items.length; this.stats.blooms = bloomItems.length;
  }

  activateDetail() {
    // hero-detail tiers (bush hi + rose heads hi + tree hi) appear once the detail GLB has streamed in
    const scene = this.scene; if (this.detail) return; this.detail = true;
    this.bushGroups.forEach(g => {
      const geoms = [this.geo(`bush_${g.k}_hi_leaves`, 'det'), this.geo(`bush_${g.k}_hi_stems`, 'det')];
      const ms = sharedInstances(geoms, [this.leafMat, this.stemMat], g.n); ms[0].castShadow = TIER === 'desktop'; ms[0].customDepthMaterial = this.leafDepth; ms[1].castShadow = false; ms.forEach(m => scene.add(m)); g.tiers[0] = ms;
    });
    this.bloomGroups.forEach(g => { const ms = sharedInstances([this.geo(`rose_hi_${STAGES[g.s]}_${g.v}`, 'det')], [this.petalMat], g.n); ms.forEach(m => scene.add(m)); g.tiers[0] = ms; });
    this.treeGroups && this.treeGroups.forEach(g => {
      const T = g.name; const tk = this.geo(`tree_${T}_hi_trunk`, 'det'), fo = this.geo(`tree_${T}_hi_foliage`, 'det');
      const ms = sharedInstances([tk, fo], [g.barkMat, g.folMat], g.n); ms[0].castShadow = ms[1].castShadow = true; ms[1].customDepthMaterial = depthMat(g.folMat.map); ms.forEach(m => scene.add(m)); g.tiers[0] = ms;
    });
    // upgrade the hero roses to full-detail heads
    this.heroes.forEach(h => { if (h.mesh) { h.mesh.geometry = this.geo('rose_hi_open_0', 'det'); } });
  }

  async buildTrees(rng) {
    const scene = this.scene, terrain = this.terrain, mats = {};
    const barkO = this.core['tree_oak1_lo_trunk'].material, barkB = this.core['tree_birch1_lo_trunk'].material, folB = this.core['tree_oak1_lo_foliage'].material, folN = this.core['tree_yew1_lo_foliage'].material;
    const mk = name => {
      const birch = name.startsWith('birch'), yew = name.startsWith('yew'), src = this.core[`tree_${name}_lo_trunk`].material;
      const bark = new THREE.MeshStandardMaterial({ map: src.map, normalMap: src.normalMap, roughness: .95, vertexColors: true, envMapIntensity: .5 }); addWind(bark, { h: 'clamp(position.y * 0.08, 0.0, 1.0)', amp: .04, flutter: 0, key: 'bark' });
      const fm = yew ? folN.map : folB.map; const fol = makeFoliageMaterial(fm, { amp: yew ? .03 : .09 });
      fol.roughness = 1; fol.envMapIntensity = .55;
      return { bark, fol };
    };
    const placements = [], R = rng;
    const add = (name, x, z, sc, rot) => placements.push({ name, x, z, sc, rot: rot ?? R() * 6.28 });
    const nearPath = (x, z, d) => nearestPath(x, z).d < d;
    // boundary belt
    const belt = TIER === 'desktop' ? 120 : 80;
    for (let i = 0; i < belt; i++) {
      const a = i / belt * Math.PI * 2 + R() * .06, d = lerp(.82, 1.02, R() * R() + .1 * R()), c = Math.cos(a), s = Math.sin(a);
      const x = WORLD.cx + WORLD.a * Math.sign(c) * Math.pow(Math.abs(c), .5) * d, z = WORLD.cz + WORLD.b * Math.sign(s) * Math.pow(Math.abs(s), .5) * d;
      const northOpen = z < -35 && Math.abs(x - WORLD.clearing.x) < 22 && d < .95; if (northOpen && R() < .8) continue;
      if (nearPath(x, z, 2.8) || (Math.abs(x) < 4 && z > 28) || pondField(x, z) < 1.7) continue;
      const pick = R(); const name = pick < .3 ? 'oak1' : pick < .45 ? 'oak2' : pick < .62 ? 'birch1' : pick < .75 ? 'birch2' : pick < .88 ? 'maple1' : 'yew1';
      add(name, x, z, lerp(.85, 1.3, R()) * (z < -35 ? .8 : 1));
    }
    // specimen trees
    for (const [n, x, z, sc] of [['oak1', -17, 12, 1.25], ['maple1', 16.5, 2, 1.1], ['birch1', 16, -6, .95], ['birch2', 17.8, -4.5, .85], ['birch1', 15, -8, .8], ['oak2', -19, -12, 1.3], ['birch2', -17, -40, .95], ['yew1', 3.6, 31, .85], ['yew1', -3.6, 31, .85], ['maple1', -20, 26, 1.0], ['oak1', 21, 24, 1.15], ['birch1', -15.5, -26, .9], ['maple1', 18, -20, 1.0]]) if (!nearPath(x, z, 2.5)) add(n, x, z, sc);
    // clearing ring (kept low and open to the north-north-west where the portrait hangs)
    for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2 + R() * .2, r = 14 + R() * 6; const x = WORLD.clearing.x + Math.cos(a) * r, z = WORLD.clearing.z + Math.sin(a) * r; const bearing = Math.atan2(Math.cos(a), -Math.sin(a)); if (Math.abs(Math.atan2(Math.sin(a), Math.cos(a)) + Math.PI / 2) < 1.0 && r < 17) continue; if (nearPath(x, z, 3) || boundary(x, z) > .97 || Math.hypot(x - WORLD.pond.x, z - WORLD.pond.z) < 9) continue; add(['birch1', 'birch2', 'oak2', 'maple1', 'yew1'][Math.floor(R() * 5)], x, z, lerp(.7, 1.0, R())); }
    // far horizon ring on the outer plateau (cheap, low LOD only)
    this.farTrees = [];
    for (let i = 0; i < (TIER === 'desktop' ? 140 : 80); i++) { const a = R() * Math.PI * 2, d = lerp(1.18, 1.9, R()), c = Math.cos(a), s = Math.sin(a); const x = WORLD.cx + WORLD.a * Math.sign(c) * Math.pow(Math.abs(c), .5) * d, z = WORLD.cz + WORLD.b * Math.sign(s) * Math.pow(Math.abs(s), .5) * d; add(['oak1', 'birch2', 'maple1', 'yew1', 'oak2'][Math.floor(R() * 5)], x, z, lerp(1.3, 2.4, R())); this.farTrees.push(placements.length - 1); }
    // group by model
    const groups = TREE_MODELS.map((name, gi) => { const m = mk(name); return { name, n: 0, items: [], barkMat: m.bark, folMat: m.fol, tiers: [null, null], gi }; });
    const items = [];
    for (const p of placements) {
      const gi = TREE_MODELS.indexOf(p.name), y = groundHeight(p.x, p.z) - .05, sc = p.sc, r = .2 * sc * (p.name.startsWith('birch') ? .55 : 1);
      _m.compose(_p.set(p.x, y, p.z), _q.setFromEuler(_e.set(0, p.rot, 0)), _s.setScalar(sc));
      const hh = 8 * sc; const tone = lerp(.85, 1.1, R());
      items.push({ m: new Float32Array(_m.elements), x: p.x, y: y + hh * .55, z: p.z, r: hh * .75, group: gi, c: [tone, tone, tone * (.95 + R() * .1)] });
      groups[gi].n++;
      if (boundary(p.x, p.z) < 1.0) { addCollider(p.x, p.z, r + .1, 'tree'); terrain.paintAO(p.x, p.z, 2.8 * sc, .5); terrain.paintMoss(p.x, p.z, 1.6 * sc, .5); }
    }
    for (const g of groups) {
      g.n = Math.max(1, g.n);
      const geoms = [this.geo(`tree_${g.name}_lo_trunk`), this.geo(`tree_${g.name}_lo_foliage`)];
      const ms = sharedInstances(geoms, [g.barkMat, g.folMat], g.n); ms.forEach(m => scene.add(m)); g.tiers[1] = ms;
    }
    this.treeGroups = groups; this.treeLOD = new LODSet(items, groups, [QUALITY.treeHi], 260);
    this.stats.trees = items.length;
    // outer plateau beneath the hills so the world edge never shows
    const outer = new THREE.Mesh(new THREE.PlaneGeometry(2600, 2600).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x1f3016, roughness: 1 })); outer.position.set(0, 4.15, -9); scene.add(outer);
  }

  async buildGroundCover() {
    const at = await tex('undergrowth', { srgb: true, repeat: false });
    const mat = new THREE.MeshStandardMaterial({ map: at, alphaTest: .5, alphaToCoverage: QUALITY.msaa, side: THREE.DoubleSide, roughness: .85, vertexColors: true, envMapIntensity: .6 });
    addWind(mat, { h: '(1.0 - fract(uv.y * 2.0 + 0.0001) ) * 0.0 + clamp(position.y * 1.5, 0.0, 1.0)', amp: .07, flutter: .004, key: 'cover' });
    const rng = rngFor(5), CELL = 12, ex = { x0: -50, z0: -70, x1: 50, z1: 54 };
    const cells = new Map(); const dens = QUALITY.grassDensity;
    const card = (cell, x, y, z, w, h, color, yaw) => {
      const key = Math.floor((x - ex.x0) / CELL) * 100 + Math.floor((z - ex.z0) / CELL); let b = cells.get(key); if (!b) cells.set(key, b = { pos: [], uv: [], col: [], idx: [], nor: [] });
      const col = cell % 4, row = Math.floor(cell / 4), u0 = col / 4 + .002, u1 = (col + 1) / 4 - .002, v0 = row / 2 + .002, v1 = (row + 1) / 2 - .002, planes = cell === 1 || cell === 0 ? 2 : 3, SEG = 2;
      for (let p = 0; p < planes; p++) {
        const a = yaw + p / planes * Math.PI, c = Math.cos(a), s = Math.sin(a), base = b.pos.length / 3;
        for (let j = 0; j <= SEG; j++) for (let i = 0; i <= 1; i++) { const t = j / SEG, lx = (i - .5) * w; b.pos.push(x + lx * c + s * .18 * t * t * h, y + t * h, z + lx * s - c * .18 * t * t * h); b.uv.push(u0 + (u1 - u0) * i, v1 - (v1 - v0) * t); b.col.push(color[0], color[1], color[2]); b.nor.push(0, 1, 0); }
        for (let j = 0; j < SEG; j++) { const q = base + j * 2; b.idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
      }
    };
    const pollen = [];
    // lawn: grass + meadow tufts
    const lawnN = Math.round(9000 * dens);
    for (let i = 0, tries = 0; i < lawnN && tries < lawnN * 3; tries++) {
      const x = lerp(ex.x0 + 6, ex.x1 - 6, rng()), z = lerp(ex.z0 + 10, ex.z1 - 10, rng());
      if (boundary(x, z) > 1.12) continue; const np = nearestPath(x, z); if (np.d < .55) continue; if (pondField(x, z) < 1.04) continue;
      const bm = bedMask(x, z), y = groundHeight(x, z); const wet = 1 - smooth(1.1, 3.5, pondField(x, z));
      const long = smooth(1.2, 6, np.d) * (.55 + .45 * fbm(x * .12, z * .12, 2, 3)), meadow = fbm(x * .09 + 4, z * .09, 3, 8) > .56;
      const h = lerp(.2, .55, long) * (bm > .4 ? .8 : 1) * (.8 + rng() * .5), w = h * lerp(1.1, 1.6, rng()), tone = lerp(.82, 1.1, rng()) * (1 - smooth(0, 1.6, Math.hypot(0, 0)) * 0);
      card(meadow && rng() < .55 ? 1 : 0, x, y - .01, z, w, h, [tone, tone, tone * .9], rng() * 3.14); i++;
    }
    // bed understory: lavender, tall grasses, foxgloves, ferns near water & shade
    const bedN = Math.round(1500 * dens);
    for (let i = 0, tries = 0; i < bedN && tries < bedN * 8; tries++) {
      const b = BEDS[Math.floor(rng() * BEDS.length)], x = b.x + (rng() * 2 - 1) * b.rx, z = b.z + (rng() * 2 - 1) * b.rz, m = bedMask(x, z);
      if (m < .2 || nearestPath(x, z).d < .9 || pondField(x, z) < 1.2) continue;
      const edge = 1 - m, y = groundHeight(x, z); const r = rng();
      const cell = edge > .45 ? (r < .6 ? 2 : r < .8 ? 0 : 3) : (r < .22 ? 5 : r < .34 ? 6 : r < .5 ? 3 : 0);
      const hh = cell === 2 ? lerp(.38, .6, rng()) : cell === 6 ? lerp(.7, 1.0, rng()) : cell === 5 ? lerp(.7, 1.0, rng()) : cell === 3 ? lerp(.35, .55, rng()) : lerp(.25, .4, rng());
      card(cell, x, y - .01, z, hh * (cell === 6 ? .55 : 1.15), hh, [.95, .95, .95], rng() * 3.14); i++;
    }
    // ferns in shade by the pond & trees
    for (let i = 0, tries = 0; i < 150 * dens && tries < 4000; tries++) {
      const a = rng() * 6.28, R = pondRadiusAt(a) * (1.15 + rng() * 1.1), x = WORLD.pond.x + Math.cos(a) * R, z = WORLD.pond.z + Math.sin(a) * R / 1.15;
      if (nearestPath(x, z).d < 1.2) continue; const h = lerp(.4, .7, rng()); card(3, x, groundHeight(x, z) - .02, z, h * 1.4, h, [.9, .95, .8], rng() * 3); i++;
    }
    // finalize cell meshes
    this.coverCells = [];
    for (const [k, b] of cells) {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3)); g.setIndex(b.idx); g.computeBoundingSphere();
      const m = new THREE.Mesh(g, mat); m.receiveShadow = false; m.matrixAutoUpdate = false; m.frustumCulled = true; this.scene.add(m); this.coverCells.push(m);
    }
    this.stats.coverCells = this.coverCells.length;
  }

  buildHeroes() {
    // three inspectable full-detail roses, one per hero bush
    for (const hb of this.heroBush) {
      const y = groundHeight(hb.x, hb.z), g = new THREE.Mesh(this.geo('rose_mid_open_0'), this.petalMat.clone());
      g.material.color = new THREE.Color(hb.h.color); g.material.vertexColors = true;
      g.material.onBeforeCompile = this.petalMat.onBeforeCompile; g.material.customProgramCacheKey = this.petalMat.customProgramCacheKey;
      const side = new THREE.Vector3(hb.x, 0, hb.z); const p = nearestPath(hb.x, hb.z); const toward = new THREE.Vector3(p.x - hb.x, 0, p.z - hb.z).normalize();
      g.position.set(hb.x + toward.x * .32, y + 1.02, hb.z + toward.z * .32); g.quaternion.setFromUnitVectors(_up, new THREE.Vector3(toward.x * .75, .65, toward.z * .75).normalize()); g.scale.setScalar(1.55);
      g.castShadow = false; this.scene.add(g);
      this.heroes.push({ mesh: g, position: g.position.clone(), title: hb.h.title, copy: hb.h.copy, color: hb.h.color, toward });
    }
  }

  buildPetalsAndButterflies(rng) {
    // ambient drifting petals (a handful, gentle) — CPU-animated, 1 draw call
    const N = REDUCED_MOTION ? 0 : (TIER === 'desktop' ? 26 : 14);
    const pg = new THREE.PlaneGeometry(.055, .075, 2, 2); { const p = pg.attributes.position; for (let i = 0; i < p.count; i++) p.setZ(i, (Math.pow(p.getX(i) / .03, 2)) * .008); pg.computeVertexNormals(); }
    this.petalMesh = new THREE.InstancedMesh(pg, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .6, side: THREE.DoubleSide, transparent: true, opacity: .95 }), Math.max(1, N + 24)); this.petalMesh.count = N; this.petalMesh.frustumCulled = false; this.petalMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array((N + 24) * 3), 3);
    this.petals = []; const cols = [0xe97a93, 0xf4b9c4, 0xc42f53, 0xf6dfd0];
    for (let i = 0; i < N + 24; i++) { this.petals.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), rot: new THREE.Vector3(rng() * 6, rng() * 6, rng() * 6), spin: new THREE.Vector3(rng() - .5, rng() - .5, rng() - .5).multiplyScalar(3), life: -rng() * 10, ambient: i < N, size: .8 + rng() * .5 }); this.petalMesh.setColorAt(i, _c.set(cols[i % 4])); }
    this.scene.add(this.petalMesh);
    // butterflies: two-wing meshes, wandering above the beds by day
    const c = document.createElement('canvas'); c.width = 64; c.height = 64; const g = c.getContext('2d'); g.fillStyle = '#f5c46b'; g.beginPath(); g.moveTo(32, 32); g.bezierCurveTo(60, 0, 64, 40, 34, 40); g.bezierCurveTo(44, 56, 38, 62, 32, 44); g.closePath(); g.fill(); g.strokeStyle = '#4a3320'; g.lineWidth = 2.4; g.stroke();
    const wt = new THREE.CanvasTexture(c); wt.colorSpace = THREE.SRGBColorSpace;
    this.butterflies = []; const nb = REDUCED_MOTION ? 0 : (TIER === 'desktop' ? 6 : 3);
    for (let i = 0; i < nb; i++) {
      const grp = new THREE.Group(), mat = new THREE.MeshBasicMaterial({ map: wt, transparent: true, alphaTest: .2, side: THREE.DoubleSide, color: [0xffffff, 0xf6a6c0, 0xbcd7ff][i % 3], fog: true });
      const wing = new THREE.PlaneGeometry(.075, .075); wing.translate(.0375, 0, 0);
      const L = new THREE.Mesh(wing, mat), Rr = new THREE.Mesh(wing, mat); Rr.scale.x = -1; L.rotation.x = Rr.rotation.x = -Math.PI / 2; grp.add(L, Rr); this.scene.add(grp);
      const bed = BEDS[Math.floor(rng() * BEDS.length)]; this.butterflies.push({ grp, L, Rr, c: new THREE.Vector3(bed.x, 0, bed.z), r: 3 + rng() * 3, a: rng() * 6, sp: .25 + rng() * .3, ph: rng() * 9, hy: .7 + rng() * .8 });
    }
  }
  releasePetals(from, n = 16) {
    let k = 0; for (const p of this.petals) { if (p.ambient || p.life > 0) continue; p.p.copy(from).add(_d.set((Math.random() - .5) * .12, (Math.random() - .5) * .1, (Math.random() - .5) * .12)); p.v.set((Math.random() - .5) * .5, .4 + Math.random() * .5, (Math.random() - .5) * .5); p.life = 5 + Math.random() * 3; if (++k >= n) break; }
    this.petalMesh.count = this.petals.length;
  }

  update(dt, camera, time, state) {
    this.updateTimer += dt;
    if (this.updateTimer > .1 || this._force) {
      this.updateTimer = 0; this._force = false;
      // adaptive hero cap: shrink the hero radius if too many blooms are in the high tier
      const hi = this.bloomLOD.stats.drawn[0], cap = QUALITY.heroCap, bl = this.bloomLOD;
      bl.th[0] = clamp(bl.th[0] * (hi > cap ? .93 : 1.04), QUALITY.heroDist * .45, QUALITY.heroDist);
      this.bushLOD.update(camera); this.bloomLOD.update(camera); this.treeLOD.update(camera);
      const cd = QUALITY.grassDist, cx = camera.position.x, cz = camera.position.z;
      for (const m of this.coverCells) { const s = m.geometry.boundingSphere; m.visible = Math.hypot(s.center.x - cx, s.center.z - cz) < cd + s.radius; }
    }
    // petals
    const pm = this.petalMesh, wind = shared.uWind.value;
    for (let i = 0; i < this.petals.length; i++) {
      const p = this.petals[i];
      if (p.ambient) {
        if (p.life <= 0) { const a = Math.random() * 6.28, d = 5 + Math.random() * 14; p.p.set(camera.position.x + Math.cos(a) * d, camera.position.y + 1.5 + Math.random() * 2.5, camera.position.z + Math.sin(a) * d); p.v.set(.15 + Math.random() * .1, -.18, .05); p.life = 14 + Math.random() * 10; }
        p.life -= dt; p.v.x += (Math.sin(time * .5 + i) * .1 + .16) * dt * wind; p.v.z += Math.cos(time * .4 + i * 2) * .06 * dt; p.v.y = -.2 + Math.sin(time * 1.3 + i) * .08;
      } else if (p.life > 0) { p.life -= dt; p.v.y -= 1.2 * dt; p.v.y = Math.max(p.v.y, -.35); p.v.x += .08 * dt * wind; }
      else { _m.makeScale(0, 0, 0); pm.setMatrixAt(i, _m); continue; }
      p.p.addScaledVector(p.v, dt); const gy = groundHeight(p.p.x, p.p.z) + .02; if (p.p.y < gy) { p.p.y = gy; p.v.set(0, 0, 0); p.life = Math.min(p.life, 2.0); p.spin.multiplyScalar(0); }
      p.rot.addScaledVector(p.spin, dt); const vis = p.ambient ? state.sunUp * .9 + .1 * (1 - state.night) : 1;
      _m.compose(p.p, _q.setFromEuler(_e.set(p.rot.x, p.rot.y, p.rot.z)), _s.setScalar(p.size * (p.life < 1.5 ? Math.max(.001, p.life / 1.5) : 1) * vis)); pm.setMatrixAt(i, _m);
    }
    pm.instanceMatrix.needsUpdate = true; pm.count = this.petals.length;
    // butterflies
    const day = clamp(state.sunUp * 1.2 + (1 - state.dusk) * .0, 0, 1);
    for (const b of this.butterflies) {
      b.grp.visible = day > .25; if (!b.grp.visible) continue;
      b.a += dt * b.sp; const x = b.c.x + Math.cos(b.a) * b.r + Math.sin(b.a * 2.3 + b.ph) * 1.2, z = b.c.z + Math.sin(b.a * 1.3) * b.r * .8, y = groundHeight(x, z) + b.hy + Math.sin(b.a * 3 + b.ph) * .25;
      b.grp.position.lerp(_p.set(x, y, z), .2); const f = Math.sin(time * 18 + b.ph) * .8 + .2; b.L.rotation.y = f; b.Rr.rotation.y = -f; b.grp.rotation.y = -b.a - Math.PI / 2;
    }
  }
  forceLOD() { this._force = true; }
}
