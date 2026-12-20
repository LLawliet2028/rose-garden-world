// Hard landscape: flagstone path, rocks, rose tunnel (iron arches), bench, lanterns, entrance gate and walls.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { WORLD, QUALITY, SEED } from './config.js';
import { groundHeight, pathLen, pathAt, pathTangent, nearestPath, pondField, pondRadiusAt, addCollider, rngFor, tunnelRange, WATER_Y, CLEARING_Y } from './world.js';
import { tex, shared } from './materials.js';
import { cardGeo } from './cards.js';
import { mulberry32, lerp, fbm, smooth, clamp } from './noise.js';

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
function stoneGeo(seed, n = 14) {
  const rng = mulberry32(seed), rad = [], pos = [], uv = [], idx = [];
  for (let i = 0; i < n; i++) rad.push(1 + (rng() - .5) * .34 + .1 * Math.sin(i / n * Math.PI * 4 + seed));
  const ring = (k, rs, y) => { for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2, r = rad[i] * rs; const x = Math.cos(a) * r, z = Math.sin(a) * r * .82; pos.push(x, y + (k === 0 ? (rng() - .5) * .012 : 0), z); uv.push(x * 1.1 + .5, z * 1.1 + .5); } };
  pos.push(0, .055, 0); uv.push(.5, .5);
  ring(0, .78, .05); ring(1, 1, .028); ring(2, 1.01, -.06);
  const R0 = 1, R1 = 1 + n, R2 = 1 + 2 * n;
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; idx.push(0, R0 + j, R0 + i); idx.push(R0 + i, R0 + j, R1 + i, R0 + j, R1 + j, R1 + i); idx.push(R1 + i, R1 + j, R2 + i, R1 + j, R2 + j, R2 + i); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
function rockGeo(seed, detail = 2) {
  const g = new THREE.IcosahedronGeometry(1, detail), p = g.attributes.position, rng = mulberry32(seed), cols = new Float32Array(p.count * 3);
  const fx = rng() * 9, fz = rng() * 9;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), n = fbm(x * 1.3 + fx, y * 1.3 + z * .7 + fz, 3, seed) * .9 + fbm(x * 4 + fz, z * 4 + fx, 2, 4) * .25;
    const r = .78 + n * .42; p.setXYZ(i, x * r * 1.1, y * r * .68 - (y < 0 ? .1 : 0), z * r);
  }
  g.computeVertexNormals(); const nrm = g.attributes.normal;
  for (let i = 0; i < p.count; i++) { const up = clamp(nrm.getY(i), 0, 1), m = Math.pow(up, 2) * .8; cols[i * 3] = .72 - m * .38; cols[i * 3 + 1] = .72 + m * .02; cols[i * 3 + 2] = .7 - m * .42; }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  // triplanar-ish UVs
  const uv = new Float32Array(p.count * 2); for (let i = 0; i < p.count; i++) { uv[i * 2] = p.getX(i) * .9 + p.getZ(i) * .3; uv[i * 2 + 1] = p.getY(i) * .9 + p.getZ(i) * .6; } g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}
function boxUV(w, h, d, scale = 1) { // box with world-scaled uvs per face
  const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv, n = g.attributes.normal;
  for (let i = 0; i < uv.count; i++) { const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)); const [a, b] = ax > .5 ? [d, h] : ay > .5 ? [w, d] : [w, h]; uv.setXY(i, uv.getX(i) * a * scale, uv.getY(i) * b * scale); }
  return g;
}
const place = (g, x, y, z, ry = 0, sx = 1, sy = 1, sz = 1) => { g = g.clone(); _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(0, ry, 0)), _s.set(sx, sy, sz)); g.applyMatrix4(_m); return g; };

export async function buildStructures(scene, terrain) {
  const [stoneA, stoneN, woodA, woodN, ivyTex] = await Promise.all([tex('stone_albedo', { srgb: true }), tex('stone_normal'), tex('wood_albedo', { srgb: true }), tex('wood_normal'), tex('undergrowth', { srgb: true, repeat: false })]);
  const out = { lanterns: [], bloomSites: [], sprayInstances: null, update: null };
  const stoneMat = new THREE.MeshStandardMaterial({ map: stoneA, normalMap: stoneN, roughness: .92, metalness: 0, vertexColors: false, envMapIntensity: .6 });
  const rockMat = new THREE.MeshStandardMaterial({ map: stoneA, normalMap: stoneN, roughness: .95, vertexColors: true, envMapIntensity: .6 });
  const ironMat = new THREE.MeshStandardMaterial({ color: 0x1b2420, roughness: .48, metalness: .65, envMapIntensity: 1 });

  // ------------------------------------------------ flagstone path
  {
    const rng = rngFor(11), variants = [0, 1, 2, 3].map(i => stoneGeo(31 + i * 7)), lists = [[], [], [], []];
    for (let s = .6; s < pathLen - .6; s += .5) {
      const p = pathAt(s), t = pathTangent(s), nx = t.z, nz = -t.x;
      for (const lane of [-.76, 0, .76]) {
        if (rng() < (lane === 0 ? .06 : .22)) continue;
        const off = lane + (rng() - .5) * .26, along = (rng() - .5) * .3, sz = (lane === 0 ? .5 : .4) + rng() * .2;
        const x = p.x + nx * off + t.x * along, z = p.z + nz * off + t.z * along, y = groundHeight(x, z);
        const ry = Math.atan2(t.x, t.z) + (rng() - .5) * .9;
        _m.compose(_p.set(x, y - .004, z), _q.setFromEuler(_e.set((rng() - .5) * .04, ry, (rng() - .5) * .04)), _s.set(sz, 1, sz * (.85 + rng() * .3)));
        lists[Math.floor(rng() * 4)].push(_m.clone());
        terrain.paintAO(x, z, sz * .75, .12);
      }
    }
    lists.forEach((l, i) => { if (!l.length) return; const im = new THREE.InstancedMesh(variants[i], stoneMat, l.length); l.forEach((m, k) => im.setMatrixAt(k, m)); im.receiveShadow = true; im.castShadow = false; im.computeBoundingSphere(); scene.add(im); });
    // clearing: a ring of larger stones + a few stepping stones beside the pond
    const C = WORLD.clearing, big = [];
    for (let k = 0; k < 14; k++) { const a = k / 14 * Math.PI * 2 + rng() * .2, r = 2.5 + rng() * .5; const x = C.x + Math.cos(a) * r, z = C.z + Math.sin(a) * r; _m.compose(_p.set(x, groundHeight(x, z) - .004, z), _q.setFromEuler(_e.set(0, rng() * 6, 0)), _s.set(.7 + rng() * .35, 1.2, .6 + rng() * .3)); big.push(_m.clone()); }
    const im = new THREE.InstancedMesh(variants[0], stoneMat, big.length); big.forEach((m, k) => im.setMatrixAt(k, m)); im.receiveShadow = true; im.computeBoundingSphere(); scene.add(im);
  }
  // ------------------------------------------------ pond rocks & boulders
  {
    const rng = rngFor(12), geos = [0, 1, 2].map(i => rockGeo(5 + i * 13, QUALITY.pondSeg > 60 ? 2 : 1)), lists = [[], [], []];
    const P = WORLD.pond;
    const add = (x, z, sc, sink) => { const y = groundHeight(x, z) - sink * sc; _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set((rng() - .5) * .3, rng() * 6.28, (rng() - .5) * .3)), _s.set(sc * (.8 + rng() * .5), sc * (.7 + rng() * .5), sc * (.8 + rng() * .5))); lists[Math.floor(rng() * 3)].push(_m.clone()); };
    for (let k = 0; k < 46; k++) { const a = rng() * Math.PI * 2, R = pondRadiusAt(a), f = 1.0 + rng() * .22; const x = P.x + Math.cos(a) * R * f, z = P.z + Math.sin(a) * R * f / 1.15; if (rng() < .22) continue; add(x, z, .16 + rng() * rng() * .5, .25); terrain.paintAO(x, z, .5, .25); terrain.paintMoss(x, z, 1.1, .5); }
    for (const [a, sc] of [[.8, .85], [3.6, .75], [5.4, .95]]) { const R = pondRadiusAt(a) * 1.18; const x = P.x + Math.cos(a) * R, z = P.z + Math.sin(a) * R / 1.15; add(x, z, sc, .3); addCollider(x, z, sc * .95, 'rock'); terrain.paintAO(x, z, sc * 1.6, .35); }
    for (let k = 0; k < 26; k++) { const x = lerp(-34, 34, rng()), z = lerp(-52, 30, rng()); if (nearestPath(x, z).d < 2.2 || pondField(x, z) < 1.4 || Math.hypot(x - WORLD.clearing.x, z - WORLD.clearing.z) < 6) continue; const sc = .2 + rng() * .35; add(x, z, sc, .25); if (sc > .4) addCollider(x, z, sc, 'rock'); terrain.paintMoss(x, z, sc * 2.2, .6); terrain.paintAO(x, z, sc * 1.4, .3); }
    lists.forEach((l, i) => { if (!l.length) return; const im = new THREE.InstancedMesh(geos[i], rockMat, l.length); l.forEach((m, k) => im.setMatrixAt(k, m)); im.castShadow = true; im.receiveShadow = true; im.computeBoundingSphere(); scene.add(im); });
  }
  // ------------------------------------------------ rose tunnel
  {
    const [s0] = tunnelRange(), N = 7, gap = 2.35, rails = { l: [], r: [], t: [], sl: [], sr: [] };
    const geos = [], halfW = 1.38, legH = 1.25, topH = 1.4;
    const archPts = (c, tg, n = 28) => { const rx = tg.z, rz = -tg.x, pts = []; // right vector
      for (let i = 0; i <= n; i++) {
        const th = i / n * Math.PI, side = Math.cos(th), up = Math.sin(th);
        const y = up * topH + legH; pts.push(new THREE.Vector3(c.x + rx * side * halfW, groundHeight(c.x + rx * halfW * (side < 0 ? -1 : 1), c.z + rz * halfW * (side < 0 ? -1 : 1)) * 0 + y, c.z + rz * side * halfW));
      }
      return pts; };
    const frames = [];
    for (let k = 0; k < N; k++) {
      const s = s0 + 1.6 + k * gap, c = pathAt(s), tg = pathTangent(s); const gy = groundHeight(c.x, c.z);
      const legs = (sg) => { const rx = tg.z * sg * halfW, rz = -tg.x * sg * halfW; return new THREE.Vector3(c.x + rx, groundHeight(c.x + rx, c.z + rz) - .12, c.z + rz); };
      const L = legs(-1), R = legs(1), pts = archPts(c, tg).map(p => { p.y += gy * 1; return p; });
      pts.unshift(R.clone().setY(R.y)); pts.push(L.clone().setY(L.y));   // arch runs +right -> -right, so legs must start on +right
      const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', .3);
      geos.push(new THREE.TubeGeometry(curve, 64, .024, 7, false));
      frames.push({ c, tg, gy, L, R, curve, s });
      for (const q of [L, R]) { addCollider(q.x, q.z, .16, 'arch'); }
    }
    // longitudinal rails between arches (shoulders, crown, mid-height)
    const lerpV = (a, b, t) => a.clone().lerp(b, t);
    for (let k = 0; k < N - 1; k++) {
      const A = frames[k], B = frames[k + 1];
      const sh = (f, sg, tt) => { const th = tt, side = Math.cos(th) * sg, up = Math.sin(th); const rx = f.tg.z, rz = -f.tg.x; return new THREE.Vector3(f.c.x + rx * Math.cos(th) * halfW * sg * (sg === 1 ? 1 : 1), f.gy + up * topH + legH, f.c.z + rz * Math.cos(th) * halfW * sg); };
      const pt = (f, th) => { const rx = f.tg.z, rz = -f.tg.x; return new THREE.Vector3(f.c.x + rx * Math.cos(th) * halfW, f.gy + Math.sin(th) * topH + legH, f.c.z + rz * Math.cos(th) * halfW); };
      for (const th of [Math.PI / 2, Math.PI * .27, Math.PI * .73]) geos.push(new THREE.TubeGeometry(new THREE.LineCurve3(pt(A, th), pt(B, th)), 4, .012, 5, false));
      for (const sg of [-1, 1]) {
        const lo = (f) => { const rx = f.tg.z * sg * halfW, rz = -f.tg.x * sg * halfW; return new THREE.Vector3(f.c.x + rx, groundHeight(f.c.x + rx, f.c.z + rz) + .55, f.c.z + rz); };
        geos.push(new THREE.TubeGeometry(new THREE.LineCurve3(lo(A), lo(B)), 4, .011, 5, false));
        // side collision (the rose walls are dense)
        for (let u = 0; u <= 1; u += .34) { const p = lo(A).lerp(lo(B), u); addCollider(p.x, p.z, .3, 'rosewall'); }
      }
    }
    const merged = mergeGeometries(geos.map(g => { g.deleteAttribute('uv'); return g.index ? g.toNonIndexed() : g; })); const iron = new THREE.Mesh(merged, ironMat); iron.castShadow = true; iron.receiveShadow = false; scene.add(iron);
    out.tunnel = frames;
    // climbing-rose foliage + bloom sites
    const rng = rngFor(13), cnt = N * 230, sprayG = (await import('./cards.js')).SPRAY;
    const leafTex = await Promise.all([tex('leaf_albedo', { srgb: true, repeat: false }), tex('leaf_normal', { repeat: false })]);
    const { makeLeafMaterial } = await import('./materials.js');
    const mat = makeLeafMaterial({ base: leafTex[0], normal: leafTex[1] }, { vertexColors: false, windH: 'clamp(position.x * 1.0, 0.0, 1.0)', amp: .05 });
    const sp = new THREE.InstancedMesh(sprayG, mat, cnt); const col = new THREE.Color(); let n = 0;
    const onArch = (f, th, off) => { const rx = f.tg.z, rz = -f.tg.x, c = Math.cos(th), s = Math.sin(th); const base = new THREE.Vector3(f.c.x + rx * c * (halfW + off), f.gy + s * (topH + off) + legH, f.c.z + rz * c * (halfW + off)); const out = new THREE.Vector3(rx * c, s * .9, rz * c).normalize(); return { base, out }; };
    for (let k = 0; k < N; k++) {
      const f = frames[k];
      for (let i = 0; i < 230; i++) {
        const th = Math.pow(rng(), .85) * Math.PI, along = (rng() - .5) * gap * 1.05, off = rng() * .16 - .04;
        const { base, out: o } = onArch(f, th, off); base.addScaledVector(new THREE.Vector3(f.tg.x, 0, f.tg.z), along);
        // lower legs are less foliated near the ground
        base.y = Math.max(base.y, groundHeight(base.x, base.z) + .25);
        const dir = o.clone().add(new THREE.Vector3((rng() - .5) * 1.2, (rng() - .3) * .8, (rng() - .5) * 1.2)).normalize();
        const yaw = Math.atan2(dir.x, dir.z) - Math.PI / 2, pitch = Math.asin(dir.y) * -1;
        const sc = .26 + rng() * .24;
        _m.compose(base, _q.setFromEuler(_e.set((rng() - .5) * .6, yaw, pitch * .6 + (rng() - .5) * .4, 'YZX')), _s.set(sc, sc, sc)); sp.setMatrixAt(n, _m);
        col.setHSL(.27 + rng() * .04, .42, .16 + rng() * .1); sp.setColorAt(n, col); n++;
      }
      // bloom sites on the arch and along the sides
      const hues = [0xc3203c, 0xe8627c, 0xf4b8c0, 0xd94266][k % 4];
      for (let b = 0; b < 15; b++) {
        const th = .15 * Math.PI + rng() * .72 * Math.PI, along = (rng() - .5) * gap * .9, { base, out: o } = onArch(f, th, .09);
        base.addScaledVector(new THREE.Vector3(f.tg.x, 0, f.tg.z), along); const d = o.clone().add(new THREE.Vector3(0, .25, 0)).normalize();
        out.bloomSites.push({ p: base, d, s: .85 + rng() * .45, stage: ['semi', 'open', 'full', 'bud', 'open'][Math.floor(rng() * 5)], color: hues });
      }
    }
    sp.count = n; sp.instanceMatrix.needsUpdate = true; sp.instanceColor.needsUpdate = true; sp.castShadow = false; sp.computeBoundingSphere(); scene.add(sp); out.sprayInstances = sp;
    for (const f of frames) terrain.paintAO(f.c.x, f.c.z, 2.4, .18);
  }
  // ------------------------------------------------ bench
  {
    const B = WORLD.bench, wood = [], iron = [];
    const slat = (w, h, d, x, y, z, rx = 0) => { const g = boxUV(w, h, d, 1.2); if (rx) g.rotateX(rx); g.translate(x, y, z); wood.push(g); };
    for (let i = 0; i < 6; i++) slat(1.7, .035, .075, 0, .46, -.22 + i * .088);
    for (let i = 0; i < 4; i++) slat(1.7, .1, .03, 0, .66 + i * .12, -.27 - i * .028, -.2);
    for (const sx of [-.78, .78]) {
      const c = new THREE.CatmullRomCurve3([new THREE.Vector3(sx, 0, .2), new THREE.Vector3(sx, .3, .2), new THREE.Vector3(sx, .44, .1), new THREE.Vector3(sx, .46, -.22)]);
      iron.push(new THREE.TubeGeometry(c, 12, .016, 6)); 
      iron.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(sx, 0, -.3), new THREE.Vector3(sx, .3, -.28), new THREE.Vector3(sx, .5, -.26), new THREE.Vector3(sx, .95, -.36)]), 12, .016, 6));
      iron.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(sx, .46, .18), new THREE.Vector3(sx, .66, .2), new THREE.Vector3(sx, .72, .06), new THREE.Vector3(sx, .72, -.2)]), 12, .014, 6));
      const ring = new THREE.TorusGeometry(.09, .008, 5, 14); ring.translate(sx, .24, .0); ring.rotateY(Math.PI / 2); ring.translate(0, 0, 0); iron.push(ring.clone().translate(0, 0, -.05));
    }
    const wm = new THREE.MeshStandardMaterial({ map: woodA, normalMap: woodN, roughness: .78, color: 0xd8cfc4, envMapIntensity: .6 });
    const bw = new THREE.Mesh(mergeGeometries(wood.map(g => g.index ? g : g)), wm), bi = new THREE.Mesh(mergeGeometries(iron.map(g => { g.deleteAttribute('uv'); return g; })), ironMat);
    const grp = new THREE.Group(); grp.add(bw, bi); grp.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    const y = groundHeight(B.x, B.z); grp.position.set(B.x, y, B.z); grp.rotation.y = B.yaw; scene.add(grp);
    for (const dx of [-.6, 0, .6]) { const wx = B.x + Math.cos(B.yaw) * dx, wz = B.z - Math.sin(B.yaw) * dx; addCollider(wx, wz, .3, 'bench'); }
    terrain.paintAO(B.x, B.z, 1.3, .3);
    out.benchPos = new THREE.Vector3(B.x, y, B.z);
    // flagstone pad in front of the bench
    const padG = stoneGeo(77), rng = rngFor(14);
    for (let k = 0; k < 4; k++) { const fx = B.x + Math.sin(B.yaw) * (.9 + rng() * .3) + (rng() - .5) * 1.0, fz = B.z + Math.cos(B.yaw) * (.9 + rng() * .3) + (rng() - .5) * 1.0; const m = new THREE.Mesh(padG, stoneMat); m.position.set(fx, groundHeight(fx, fz), fz); m.scale.set(.6, 1, .5); m.rotation.y = rng() * 6; m.receiveShadow = true; scene.add(m); }
  }
  // ------------------------------------------------ lanterns
  {
    const glow = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 2, 64, 64, 64); gr.addColorStop(0, 'rgba(255,200,130,.9)'); gr.addColorStop(.25, 'rgba(255,170,90,.35)'); gr.addColorStop(1, 'rgba(255,150,60,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
    const glass = new THREE.MeshStandardMaterial({ color: 0x332211, emissive: 0xffa550, emissiveIntensity: 0, roughness: .2, transparent: true, opacity: .92 });
    const post = [], head = [];
    const cyl = new THREE.CylinderGeometry(.03, .045, 2.0, 8); cyl.translate(0, 1.0, 0); post.push(cyl);
    const base = new THREE.CylinderGeometry(.09, .11, .22, 8); base.translate(0, .11, 0); post.push(base);
    const arm = new THREE.TorusGeometry(.12, .008, 5, 10, Math.PI); arm.translate(0, 2.03, 0); post.push(arm);
    const cap = new THREE.ConeGeometry(.17, .14, 4); cap.rotateY(Math.PI / 4); cap.translate(0, 2.4, 0); head.push(cap);
    for (const [x, z] of [[-.1, -.1], [.1, -.1], [-.1, .1], [.1, .1]]) { const c = new THREE.CylinderGeometry(.008, .008, .3, 4); c.translate(x, 2.22, z); head.push(c); }
    const bottom = new THREE.BoxGeometry(.24, .03, .24); bottom.translate(0, 2.06, 0); head.push(bottom);
    const lanternPosts = new THREE.Mesh(mergeGeometries(post.map(g => { g.deleteAttribute('uv'); return g.index ? g.toNonIndexed() : g; })), ironMat);
    const lanternHead = new THREE.Mesh(mergeGeometries(head.map(g => { g.deleteAttribute('uv'); return g.index ? g.toNonIndexed() : g; })), ironMat);
    const glassGeo = new THREE.CylinderGeometry(.1, .09, .3, 8); glassGeo.translate(0, 2.22, 0);
    const fr = [.07, .2, .34, .5, .64, .8, .93];
    for (let k = 0; k < fr.length; k++) {
      const s = fr[k] * pathLen, p = pathAt(s), t = pathTangent(s), side = k % 2 ? 1 : -1;
      const x = p.x + t.z * 1.55 * side, z = p.z - t.x * 1.55 * side; const y = groundHeight(x, z);
      const g = new THREE.Group(); g.position.set(x, y, z); const a = lanternPosts.clone(), b = lanternHead.clone(), c = new THREE.Mesh(glassGeo, glass);
      g.add(a, b, c); a.castShadow = true; scene.add(g);
      const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0, fog: false })); spr.scale.setScalar(1.7); spr.position.set(x, y + 2.22, z); scene.add(spr);
      addCollider(x, z, .14, 'lantern'); terrain.paintAO(x, z, .6, .2);
      out.lanterns.push({ pos: new THREE.Vector3(x, y + 2.2, z), spr });
    }
    out.glass = glass;
    out.lights = [0, 1, 2].map(() => { const l = new THREE.PointLight(0xffa860, 0, 11, 2); l.castShadow = false; scene.add(l); return l; });
  }
  // ------------------------------------------------ entrance gate + walls with ivy
  {
    const z = WORLD.gateZ, parts = [];
    const pier = (x) => { parts.push(place(boxUV(.75, 2.2, .75, 1), x, 1.1, z), place(boxUV(.95, .14, .95, 1), x, 2.27, z), place(boxUV(.7, .1, .7, 1), x, 2.39, z)); const s = new THREE.SphereGeometry(.17, 12, 8); s.translate(x, 2.58, z); parts.push(s); };
    pier(-1.9); pier(1.9);
    const wallH = 1.75, wl = (x0, x1) => { const len = Math.abs(x1 - x0); parts.push(place(boxUV(len, wallH, .46, 1), (x0 + x1) / 2, wallH / 2, z + .1)); parts.push(place(boxUV(len, .12, .6, 1), (x0 + x1) / 2, wallH + .06, z + .1)); };
    wl(2.3, 38); wl(-38, -2.3);
    const stoneGate = new THREE.Mesh(mergeGeometries(parts.map(g => g.index ? g : g)), stoneMat); stoneGate.castShadow = true; stoneGate.receiveShadow = true; scene.add(stoneGate);
    // wrought arch between the piers
    const arc = []; for (let i = 0; i <= 24; i++) { const a = i / 24 * Math.PI; arc.push(new THREE.Vector3(Math.cos(a) * 1.9, 2.3 + Math.sin(a) * .85, z)); }
    const gateIron = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(arc), 40, .02, 6), ironMat); gateIron.castShadow = true; scene.add(gateIron);
    for (const x of [-1.9, 1.9]) addCollider(x, z, .5, 'pier');
    // ivy cards on the inner face of the wall
    const ivy = new THREE.InstancedMesh(cardGeo(7, .7, .7, 1), new THREE.MeshStandardMaterial({ map: ivyTex, alphaTest: .5, alphaToCoverage: QUALITY.msaa, side: THREE.DoubleSide, roughness: .6, envMapIntensity: .6 }), 360);
    const rng = rngFor(15); let n = 0; const col = new THREE.Color();
    for (let i = 0; i < 360; i++) {
      const x = (rng() < .5 ? -1 : 1) * (2.6 + rng() * 22) * (rng() < .15 ? .4 : 1), y = .1 + Math.pow(rng(), 1.6) * wallH;
      _m.compose(_p.set(x, y, z - .15 - rng() * .03), _q.setFromEuler(_e.set((rng() - .5) * .3, Math.PI + (rng() - .5) * .8, (rng() - .5) * 1.2)), _s.setScalar(.7 + rng() * .8)); ivy.setMatrixAt(n, _m); col.setHSL(.27 + rng() * .05, .35, .35 + rng() * .2); ivy.setColorAt(n++, col);
    }
    ivy.instanceMatrix.needsUpdate = true; ivy.computeBoundingSphere(); scene.add(ivy);
    terrain.paintAO(0, z - .5, 1, 0);
  }
  // ------------------------------------------------ lantern update
  const tmp = new THREE.Vector3();
  let acc = 1;
  out.update = (dt, camera, lanternLevel, time) => {
    const flick = 1 + .035 * Math.sin(time * 9.1) * Math.sin(time * 2.3) + .02 * Math.sin(time * 17.7);
    out.glass.emissiveIntensity = lanternLevel * 2.6 * flick;
    for (const l of out.lanterns) l.spr.material.opacity = lanternLevel * .85;
    acc += dt; if (acc > .2) {
      acc = 0; const sorted = out.lanterns.map(l => [l, l.pos.distanceToSquared(camera.position)]).sort((a, b) => a[1] - b[1]);
      out.lights.forEach((L, i) => { L.position.copy(sorted[i][0].pos).y -= .15; });
    }
    for (const L of out.lights) L.intensity = lanternLevel * 7.5 * flick;
  };
  return out;
}
