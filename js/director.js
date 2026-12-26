// Scripted experiences, all inside the one continuous scene: guided tour, flower inspection, midnight choreography.
import * as THREE from 'three';
import { WORLD, PORTRAIT_VIEW, REDUCED_MOTION } from './config.js';
import { pathAt, pathTangent, pathLen, nearestPath, groundHeight, tunnelRange } from './world.js';
import { angDelta, easeSine, ease } from './camera.js';
import { clamp, lerp, smooth } from './noise.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const lookAngles = (from, to) => { const d = new THREE.Vector3().subVectors(to, from); return { yaw: Math.atan2(-d.x, -d.z), pitch: Math.atan2(d.y, Math.hypot(d.x, d.z)) }; };

export class Director {
  constructor({ rig, sky, constellation, flora, structures, ui, water }) {
    Object.assign(this, { rig, sky, constellation, flora, structures, ui, water });
    this.state = 'garden';       // garden | tour | inspect | toSky | sky | fromSky
    this.returnPose = null; this.returnTod = 0; this.tl = null; this.formT = 0; this.formDir = 0;
    rig.on('interrupt', () => { if (this.state === 'tour') this.endTour(true); });
    rig.on('escape', () => { if (this.state === 'fly') this.flight && this.flight.dismount(); else if (this.state === 'inspect') this.closeInspect(); else if (this.state === 'tour') this.endTour(true); });
    rig.on('interact', () => this.interact());
  }
  // --- constellation progress runs on its own clock so it can overlap camera moves
  setForm(dir) { this.formDir = dir; }
  update(dt) {
    const dur = REDUCED_MOTION ? .6 : 11;
    if (this.formDir > 0) this.formT = Math.min(1, this.formT + dt / dur); else if (this.formDir < 0) this.formT = Math.max(0, this.formT - dt / (REDUCED_MOTION ? .4 : 4.5));
    const f = this.formT, form = clamp(f / .62, 0, 1), line = clamp((f - .55) / .45, 0, 1);
    this.constellation.setProgress(form, line, smooth(0, .08, f));
    // hero rose proximity hint
    const near = this.nearestHero();
    this.ui.setInteract(near && this.state === 'garden' ? near : null); this.ui.setSeat(!near && this.nearBench());
  }
  nearestHero() { const p = this.rig.pos; let best = null, bd = 2.9; for (const h of this.flora.heroes) { const d = Math.hypot(h.position.x - p.x, h.position.z - p.z); if (d < bd) { bd = d; best = h; } } return best; }
  interact() {
    if (this.state === 'inspect') return this.closeInspect();
    if (this.state === 'fly') return this.flight && this.flight.state === 'flying' && this.flight.dismount();
    if (this.state === 'garden' && this.flight && this.flight.nearPerch()) return this.flight.mount();
    if (this.state === 'sit') return this.stand();
    if (this.state !== 'garden') return;
    if (this.nearBench()) return this.sit();
    const h = this.nearestHero(); if (h) this.inspect(h);
  }

  // ------------------------------------------------------------------ the bench by the pond: sit and watch the sun go down
  benchSpot() {
    const B = WORLD.bench, y = this.structures.benchPos.y, s = Math.sin(B.yaw), c = Math.cos(B.yaw);
    return { pos: new THREE.Vector3(B.x + s * .02, y + 1.12, B.z + c * .02), yaw: Math.PI + B.yaw, front: new THREE.Vector3(B.x + s * 1.3, 0, B.z + c * 1.3) };
  }
  nearBench() { if (this.state !== 'garden') return false; const f = this.benchSpot().front, p = this.rig.pos; return Math.hypot(f.x - p.x, f.z - p.z) < 2.6; }
  sit() {
    if (this.state !== 'garden') return; const rig = this.rig, spot = this.benchSpot(); this.state = 'sit'; this.returnPose = rig.pose(); this.ui.setInteract(null); this.ui.setSeat(false);
    this.sitTod0 = this.sky.target;
    rig.flyTo({ pos: spot.pos, yaw: spot.yaw, pitch: .03, fov: 58 }, REDUCED_MOTION ? .01 : 3.2, { onDone: () => { rig.seated = true; this.ui.setSeated(true); } });
    // the light slowly goes: golden hour -> the last of the sun on the water
    if (this.sky.target < .85) this.sky.setTarget(.85, REDUCED_MOTION ? 5 : 80);
    this.ui.caption(['The bench by the water', 'Stay as long as you like. The light will do the rest.'], 11000);
  }
  unseat() { if (this.state === 'sit') { this.rig.seated = false; this.state = 'garden'; this.ui.setSeated(false); } }
  stand() {
    if (this.state !== 'sit') return; const rig = this.rig; rig.seated = false; this.state = 'garden'; this.ui.setSeated(false); this.ui.caption(null);
    const sp = this.benchSpot(), rp = this.returnPose, to = { pos: new THREE.Vector3(sp.front.x, rp.pos.y, sp.front.z), yaw: rig.yaw, pitch: 0, fov: rp.fov };
    rig.flyTo(to, 1.6);
  }

  // ------------------------------------------------------------------ inspect a hero rose
  inspect(h) {
    this.state = 'inspect'; this.returnPose = this.rig.pose(); const rig = this.rig;
    const camPos = h.position.clone().addScaledVector(h.toward, .62); camPos.y = h.position.y + .06;
    const a = lookAngles(camPos, h.position);
    rig.flyTo({ pos: camPos, yaw: a.yaw, pitch: a.pitch, fov: 36 }, 1.9, { freeLook: false, onDone: () => { this.ui.showFlower(h); } });
    this.ui.setInteract(null);
  }
  closeInspect() {
    if (this.state !== 'inspect') return; this.ui.hideFlower(); const rp = this.returnPose; this.state = 'garden';
    this.rig.flyTo({ pos: rp.pos, yaw: rp.yaw, pitch: rp.pitch, fov: rp.fov }, 1.5, {});
  }
  releasePetals() { const h = this.flora.heroes.find(x => x.title === this.ui.flowerTitle); if (h) this.flora.releasePetals(h.position, 18); }

  // ------------------------------------------------------------------ guided tour
  buildTour() {
    const L = pathLen, [ts] = tunnelRange(), hero = this.flora.heroes;
    const onPath = (s, note) => ({ s, look: null, ...note }), P = s => pathAt(s);
    const stops = [
      { s: 3, look: P(14).setY(1.5), dwell: 4.5, cap: ['The gate', 'Come in. Take your time.'] },
      { s: hero[0] ? nearestPath(hero[0].position.x, hero[0].position.z).s : L * .17, look: hero[0] && hero[0].position.clone(), dwell: 6, cap: hero[0] && [hero[0].title, hero[0].copy] },
      { s: L * .3, look: V(0, 1.2, 0).copy(P(L * .3 + 4)).setY(1.1).add(V(5, 0, 0)), dwell: 4.5, cap: ['The beds', 'Nothing here is planted in a straight line.'] },
      { s: ts - .5, look: P(ts + 9).setY(1.7), dwell: 5, cap: ['The tunnel', 'Climbing roses have been left to wander over the arches.'] },
      { s: ts + 9.5, look: P(ts + 14).setY(2.7), dwell: 4.5, cap: null },
      { s: hero[1] ? nearestPath(hero[1].position.x, hero[1].position.z).s : L * .47, look: hero[1] && hero[1].position.clone(), dwell: 6, cap: hero[1] && [hero[1].title, hero[1].copy] },
      { s: L * .66, look: V(WORLD.pond.x, .3, WORLD.pond.z), dwell: 6, cap: ['The pond', 'Still water keeps whatever light the day has left.'] },
      { pos: V(WORLD.bench.x + Math.sin(WORLD.bench.yaw) * 1.5, 0, WORLD.bench.z + Math.cos(WORLD.bench.yaw) * 1.5), look: V(WORLD.pond.x, .4, WORLD.pond.z), dwell: 6.5, cap: ['A place to sit', 'Rest here for as long as you like.'] },
      { s: L * .83, look: hero[2] && hero[2].position.clone(), dwell: 6, cap: hero[2] && [hero[2].title, hero[2].copy] },
      { s: L - 1.5, look: V(PORTRAIT_VIEW.x, 6, PORTRAIT_VIEW.z - 7), dwell: 7, cap: ['The clearing', 'When you are ready, look up.'] },
    ];
    // route polyline
    const route = [], marks = []; let cur = null;
    const pushPath = (s0, s1) => { const n = Math.max(2, Math.ceil(Math.abs(s1 - s0) / .5)); for (let i = 0; i <= n; i++) { const p = pathAt(lerp(s0, s1, i / n)); route.push(V(p.x, 0, p.z)); } };
    for (const st of stops) {
      if (!st.look) st.look = pathAt(st.s + 6).setY(1.5);
      if (st.s !== undefined) { const p = pathAt(st.s); const pos = V(p.x, 0, p.z); if (cur === null) route.push(pos); else if (cur.s !== undefined) pushPath(cur.s, st.s); else { /* from off-path */ const q = V(p.x, 0, p.z); const prev = route[route.length - 1]; for (let i = 1; i <= 8; i++) route.push(prev.clone().lerp(q, i / 8)); } st.pos = pos; }
      else { // off-path stop: walk straight from the path
        const prev = route[route.length - 1]; for (let i = 1; i <= 10; i++) route.push(prev.clone().lerp(st.pos, i / 10));
      }
      marks.push(route.length - 1); cur = st;
    }
    const cum = [0]; for (let i = 1; i < route.length; i++) cum.push(cum[i - 1] + route[i].distanceTo(route[i - 1]));
    const speed = 1.9; const seg = []; let t = 0, dprev = 0;
    stops.forEach((st, i) => { const d = cum[marks[i]], tm = Math.max(.01, (d - dprev) / speed); if (i > 0 || d > 0) seg.push({ type: 'move', d0: dprev, d1: d, t0: t, t1: t + tm }); t += tm; seg.push({ type: 'dwell', d, t0: t, t1: t + st.dwell, stop: st, i }); t += st.dwell; dprev = d; });
    return { route, cum, seg, stops, total: t };
  }
  startTour() {
    this.unseat();
    if (this.state !== 'garden') return; this.state = 'tour'; const tour = this.buildTour(); this.tour = tour; const rig = this.rig; let shown = -1;
    const samp = (d) => { const c = tour.cum; let lo = 0, hi = c.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] > d) hi = m; else lo = m; } const f = (d - c[lo]) / Math.max(1e-6, c[hi] - c[lo]); return tour.route[lo].clone().lerp(tour.route[hi], clamp(f, 0, 1)); };
    const start = rig.pose();
    const fn = (u, r, o) => {
      const t = u * tour.total; let s = tour.seg.find(g => t >= g.t0 && t <= g.t1) || tour.seg[tour.seg.length - 1];
      let d; if (s.type === 'move') d = lerp(s.d0, s.d1, easeSine(clamp((t - s.t0) / (s.t1 - s.t0), 0, 1))); else d = s.d;
      const p = samp(d), ahead = samp(Math.min(tour.cum[tour.cum.length - 1], d + 2.6)); const blend = clamp(t / 3, 0, 1);
      o.pos.set(p.x, groundHeight(p.x, p.z) + WORLD.eyeHeight, p.z); if (blend < 1) o.pos.lerp(V(start.pos.x, start.pos.y, start.pos.z), 1 - easeSine(blend));
      // heading: forward along the route, drawn toward the next stop's subject as we arrive and held while dwelling
      let nextI = tour.stops.findIndex((st, i) => tour.seg.find(g => g.type === 'dwell' && g.i === i).t1 > t);
      let w = 0, st = tour.stops[Math.max(0, nextI)]; if (nextI >= 0) { const dw = tour.seg.find(g => g.type === 'dwell' && g.i === nextI), dd = Math.max(0, dw.d - d); w = s.type === 'dwell' ? 1 : smooth(7, 1, dd); if (s.type === 'dwell' && t > dw.t1 - 1.2) w = clamp((dw.t1 - t) / 1.2, 0, 1); }
      const fwd = lookAngles(o.pos, V(ahead.x, o.pos.y - .15, ahead.z)); const tgt = lookAngles(o.pos, st.look); const yaw = fwd.yaw + angDelta(fwd.yaw, tgt.yaw) * easeSine(w);
      if (blend < 1) { o.yaw = start.yaw + angDelta(start.yaw, yaw) * easeSine(blend); o.pitch = lerp(start.pitch, lerp(fwd.pitch, tgt.pitch, w), easeSine(blend)); } else { o.yaw = yaw; o.pitch = lerp(-.04, tgt.pitch, w * .9); }
      o.fov = 60;
      if (s.type === 'dwell' && s.i !== shown) { shown = s.i; this.ui.caption(s.stop.cap); } else if (s.type === 'move' && shown !== -2 && t > s.t0 + 1.2 && shown >= 0) { shown = -2; this.ui.caption(null); }
      if (s.type === 'move') shown = shown === -2 ? -2 : shown; if (s.type === 'move' && shown === -2 && false) shown = -1;
      if (s.type === 'move' && shown === -2) { /* wait for next dwell */ } if (s.type === 'move') { shown = shown >= 0 ? shown : shown; }
    };
    // allow captions to reappear on the next dwell
    const orig = fn; let lastType = '';
    this.ui.setTourActive(true);
    rig.play((u, r, o) => { const t = u * tour.total, s = tour.seg.find(g => t >= g.t0 && t <= g.t1); if (s && s.type !== lastType) { lastType = s.type; if (s.type === 'move') { shown = -1; this.ui.caption(null); } } orig(u, r, o); }, tour.total, { cancellable: true, onDone: () => { this.endTour(false); } });
  }
  endTour(interrupted) { if (this.state !== 'tour') return; this.state = 'garden'; this.ui.caption(null); this.ui.setTourActive(false); if (!interrupted) this.ui.toast('The tour has ended. Wander wherever you like.'); }

  // ------------------------------------------------------------------ time of day
  setTime(name) {
    const target = name === 'golden' ? 0 : name === 'blue' ? 1 : 2;
    if (target === 2) return this.enterMidnight();
    if (this.state === 'sky' || this.state === 'toSky') return this.leaveMidnight(target);
    if (this.state === 'inspect') this.closeInspect();
    this.sky.setTarget(target, 7); this.ui.setTime(name); this.currentTime = name;
  }

  // ------------------------------------------------------------------ midnight
  enterMidnight() {
    this.unseat();
    if (this.state === 'sky' || this.state === 'toSky') return;
    if (this.state === 'tour') this.endTour(true); if (this.state === 'inspect') { this.ui.hideFlower(); }
    const rig = this.rig; if (rig.mode !== 'walk') { /* leave orbit first */ rig.mode = 'walk'; }
    this.state = 'toSky'; this.returnPose = rig.pose(); this.returnTod = this.sky.target >= 1.5 ? 1 : this.sky.target; this.ui.setTime('midnight'); this.ui.caption(null);
    this.constellation.load().then(() => { }).catch(e => console.warn('constellation', e));
    const start = rig.pose(), startNP = nearestPath(start.pos.x, start.pos.z), s0 = startNP.s, L = pathLen - 0.01;
    const dist = (L - s0) + startNP.d, dur = REDUCED_MOTION ? 5 : clamp(dist / 3.3, 9, 21) + 4;
    const gz = this.constellation.gaze(); const gazeFov = this.skyFov(); const moveEnd = .76;
    this.sky.setTarget(2, dur * .72);
    let formStarted = false;
    rig.play((u, r, o) => {
      const um = clamp(u / moveEnd, 0, 1), e = easeSine(um), s = lerp(s0, L, e);
      const p = pathAt(s), lat = 1 - smooth(0, .3, um), lx = start.pos.x - startNP.x, lz = start.pos.z - startNP.z;
      // glide off the walker's spot onto the path, then along it; the garden stays in view the whole way
      const x = p.x + lx * lat, z = p.z + lz * lat, ahead = pathAt(Math.min(L, s + 3.2));
      const look = u < moveEnd ? lookAngles(V(x, 0, z), V(ahead.x, 0, ahead.z)) : null;
      const k = smooth(.5, 1, u), raise = easeSine(clamp((u - .52) / .46, 0, 1));
      const fyaw = look ? look.yaw : o.yaw; const baseYaw = start.yaw + angDelta(start.yaw, lookAngles(V(x, 0, z), V(ahead.x, 0, ahead.z)).yaw) * smooth(0, .22, um);
      o.yaw = baseYaw + angDelta(baseYaw, gz.yaw) * raise; o.pitch = lerp(-.03, gz.pitch, raise); o.fov = lerp(60, gazeFov, raise);
      o.pos.set(x, groundHeight(x, z) + WORLD.eyeHeight + .28 * raise, z);
      if (!formStarted && u > .66) { formStarted = true; this.setForm(1); }
      if (u > .93 && !this._capShown) { this._capShown = true; this.ui.caption(['', 'Somewhere above this garden, the stars have kept a little of your smile.'], 12000, true); }
    }, dur, { freeLook: false, cancellable: false, onDone: () => { this.state = 'sky'; this.rig.lookScale = .8; this.rig.pitchMax = 1.55; this.ui.setSky(true); } });
  }
  skyFov() { // vertical fov that keeps the whole portrait comfortably in frame, on landscape and portrait screens
    const A = 37, aspectP = .935, vis = this.rig.cam.aspect; const needV = A * 1.38, needH = 2 * Math.atan(Math.tan(A * Math.PI / 360) * aspectP * 1.34) * 180 / Math.PI;
    const fromH = 2 * Math.atan(Math.tan(needH * Math.PI / 360) / vis) * 180 / Math.PI; return clamp(Math.max(needV, fromH), 52, 88);
  }
  leaveMidnight(toTod = 0) {
    if (this.state !== 'sky' && this.state !== 'toSky') return; const rig = this.rig, rp = this.returnPose;
    if (this.state === 'toSky') rig.cancelScript(); this.state = 'fromSky'; this.ui.setSky(false); this.ui.caption(null); this._capShown = false; this.setForm(-1);
    this.sky.setTarget(toTod, 9); this.ui.setTime(toTod === 0 ? 'golden' : 'blue'); this.currentTime = toTod === 0 ? 'golden' : 'blue';
    const a = rig.pose(), na = nearestPath(a.pos.x, a.pos.z), nb = nearestPath(rp.pos.x, rp.pos.z), L = pathLen;
    const dist = Math.abs(na.s - nb.s) + nb.d, dur = REDUCED_MOTION ? 4 : clamp(dist / 3.6, 7, 18);
    rig.play((u, r, o) => {
      const e = easeSine(u), s = lerp(na.s, nb.s, easeSine(clamp(u / .88, 0, 1))), p = pathAt(s), lat = smooth(.8, 1, u);
      const x = lerp(p.x, rp.pos.x, lat) + (a.pos.x - na.x) * (1 - smooth(0, .25, u)), z = lerp(p.z, rp.pos.z, lat) + (a.pos.z - na.z) * (1 - smooth(0, .25, u));
      const back = pathAt(clamp(s + (nb.s < na.s ? -3 : 3), 0, L)), face = lookAngles(V(x, 0, z), V(back.x, 0, back.z));
      const down = easeSine(clamp(u / .35, 0, 1)), arrive = smooth(.7, 1, u);
      let yaw = a.yaw + angDelta(a.yaw, face.yaw) * down; yaw = yaw + angDelta(yaw, rp.yaw) * arrive;
      o.yaw = yaw; o.pitch = lerp(lerp(a.pitch, -.03, down), rp.pitch, arrive); o.fov = lerp(a.fov, rp.fov || 62, down);
      o.pos.set(x, groundHeight(x, z) + WORLD.eyeHeight, z);
    }, dur, { onDone: () => { this.state = 'garden'; rig.lookScale = 1; rig.pitchMax = 1.35; rig.tfov = rp.fov || 62; } });
  }
}
