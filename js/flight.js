// The winged creature, and the ride. It stands at the loch shore like a horse (wings folded, watching you, walking to meet you),
// you climb onto its back, take off, fly (rider's view or chase view), skim the water with a wake of spray, land wherever it is
// suitable, or send it flying home on its own.
import * as THREE from 'three';
import { loadHippogriff } from './hippogriff.js';
import { groundHeight, ROAM } from './world.js';
import { trailAt, trailTangent, trailLen, trailDist, CIRCLES, lochField, CASTLE } from './highlandmap.js';
import { Wake } from './wake.js';
import { treeNear } from './highland.js';
import { castleTop } from './castlemodel.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const angD = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const STAND_Y = .1;                       // standing pose: hooves sit this far below the model origin
const SEAT = new THREE.Vector3(0, 2.95, .55);   // rider's eye, in the creature's own frame (metres): above the withers, just behind the neck
const V = new THREE.Vector3();
const onLand = (x, z, margin = 1.12) => lochField(x, z) > margin && groundHeight(x, z) > .35;

export class Flight {
  constructor({ scene, rig, ui, sky, audio, director }) {
    Object.assign(this, { scene, rig, ui, sky, audio, director });
    this.state = 'idle';           // idle | mounting | takeoff | flying | landing | settle
    this.loaded = false; this.auto = false; this.camMode = 'rider';
    const e = trailAt(trailLen), tg = trailTangent(trailLen), c0 = CIRCLES[0];
    const px = e.x - tg.x * 4 - tg.z * 5, pz = e.z - tg.z * 4 + tg.x * 5;
    this.home = { x: px, z: pz, yaw: Math.atan2(-(c0.x - px), -(c0.z - pz)) };
    this.perch = new THREE.Vector3(px, groundHeight(px, pz), pz);         // (kept for older callers)
    this.perchYaw = this.home.yaw;
    this.cr = { x: px, z: pz, yaw: this.home.yaw };                          // where the creature stands right now
    this.fp = { pos: new THREE.Vector3(), yaw: 0, pitch: 0, roll: 0, speed: 0 };
    this.cam = new THREE.Vector3(); this._camYaw = 0; this._camPitch = 0; this._fov = 66;
    this.btn = this._button('rideBtn', 'Climb on', 'look-closer'); this.btn.addEventListener('click', () => this.mount());
    this.land = this._button('landBtn', 'Land', 'look-closer land'); this.land.addEventListener('click', () => this.dismount());
    this.homeBtn = this._button('homeBtn', 'Fly home', 'look-closer land home'); this.homeBtn.addEventListener('click', () => this.goHome());
    this.hint = this._button('flyHint', '', 'fly-hint'); this.hint.disabled = true;
    addEventListener('keydown', (ev) => {
      if (!this.rideActive) return;
      if (ev.code === 'KeyH') this.goHome(); else if (ev.code === 'KeyC') this.camMode = this.camMode === 'rider' ? 'chase' : 'rider';
    });
  }
  get rideActive() { return this.state === 'flying' || this.state === 'takeoff'; }
  _button(id, text, cls) { const b = document.createElement('button'); b.id = id; b.type = 'button'; b.className = cls; b.textContent = text; b.hidden = true; document.body.appendChild(b); return b; }
  async load() {
    try {
      this.creature = await loadHippogriff(); this.wake = new Wake(this.scene, this.sky);
      this.scene.add(this.creature.group); this.loaded = true; this._placeGround(0, 0);
    } catch (err) { console.warn('creature failed to load', err); }
  }
  get active() { return this.state !== 'idle'; }
  nearPerch() { const p = this.rig.pos; return Math.hypot(p.x - this.cr.x, p.z - this.cr.z) < 7; }

  // ---------------------------------------------------------------- standing on the ground
  _placeGround(dt, time, walk = 0, look = null) {
    const c = this.creature, g = c.group, S = this.cr;
    const f = V.set(-Math.sin(S.yaw), 0, -Math.cos(S.yaw)), hF = groundHeight(S.x + f.x * 1.7, S.z + f.z * 1.7), hB = groundHeight(S.x - f.x * 1.7, S.z - f.z * 1.7), h = (hF + hB) / 2;
    g.position.set(S.x, h + STAND_Y, S.z); g.rotation.set(clamp(Math.atan2(hF - hB, 3.4), -.4, .4), S.yaw, 0, 'YXZ');
    c.groundTarget = 1; c.foldTarget = 1; c.tuckTarget = 0;
    c.animate(dt || 1 / 60, time, { walk, look });
  }
  _idle(dt, time) {
    const S = this.cr, rp = this.rig.pos, dx = rp.x - S.x, dz = rp.z - S.z, d = Math.hypot(dx, dz);
    let walk = 0, look = { yaw: 0, pitch: 0 };
    if (d < 26 && !this.rig.scr) {
      const rel = angD(S.yaw, Math.atan2(-dx, -dz)); look = { yaw: rel, pitch: -.04 };
      if (Math.abs(rel) > .4) { S.yaw += clamp(rel, -1, 1) * 1.05 * dt; walk = .5; }           // turns on the spot, stepping, to face you
      else if (d > 6.2) {                                                                          // and walks over to meet you
        const nx = S.x - Math.sin(S.yaw) * 1.5 * dt, nz = S.z - Math.cos(S.yaw) * 1.5 * dt;
        if (onLand(nx, nz, 1.16)) { S.x = nx; S.z = nz; walk = 1; S.yaw += clamp(rel, -1, 1) * .6 * dt; }
      }
    }
    this._placeGround(dt, time, walk, look);
    const show = this.nearPerch() && this.director.state === 'garden' && !this.rig.scr;
    if (this.btn.hidden === show) this.btn.hidden = !show;
  }

  // ---------------------------------------------------------------- mount and take off
  mount() {
    if (!this.loaded || this.state !== 'idle' || this.director.state !== 'garden') return;
    this.state = 'mounting'; this.director.state = 'fly'; this.btn.hidden = true; this.ui.setInteract(null); this.ui.setSeat(false);
    this.ui.el.menu.style.visibility = 'hidden';
    const g = this.creature.group; g.updateMatrixWorld(true);
    const seat = g.localToWorld(SEAT.clone()), S = this.cr;
    this.rig.flyTo({ pos: seat, yaw: S.yaw, pitch: -.1, fov: 66 }, REDUCED ? .01 : 2.4, { cancellable: false, onDone: () => this._takeoff() });
    this.ui.caption(['Hold on', 'W and S tilt up and down, A and D turn. Hold Shift to soar.'], 7000);
  }
  _takeoff() {
    const S = this.cr, fp = this.fp; Object.assign(fp, { yaw: S.yaw, pitch: .3, roll: 0, speed: 2 }); fp.pos.set(S.x, this.creature.group.position.y - STAND_Y, S.z);
    this.state = 'takeoff'; this.t = 0; this.beatT = 0; this.auto = false;
    this.takeoffYaw = Math.hypot((S.x - CASTLE.x) / CASTLE.ax, (S.z - CASTLE.z) / CASTLE.az) < 1.9 ? Math.PI : null;      // from beside the castle, swing out over the loch
    const c = this.creature; c.groundTarget = 0; c.foldTarget = 0; c.tuckTarget = 0;
    this.land.hidden = false; this.homeBtn.hidden = false; this.audio && this.audio.setFlight(1);
    this._camYaw = fp.yaw; this._camPitch = -.1; this._fov = 66;
    this.rig.play((u, r, o) => { o.pos.copy(this.cam); o.yaw = this._camYaw; o.pitch = this._camPitch; o.fov = this._fov; }, 1e9, { cancellable: false, freeLook: false });
    this.cam.copy(this.rig.pose().pos);
    this.hint.textContent = 'W / S  climb and dive      A / D  turn      Shift  soar      C  camera      E  land      H  fly home'; this.hint.hidden = false; this.hint.classList.remove('fade'); setTimeout(() => this.hint.classList.add('fade'), 11000);
  }

  // ---------------------------------------------------------------- landing: anywhere suitable, or home
  _findSpot() {
    const fp = this.fp, ok = (x, z) => {
      if (z > -70 || z < -3200 || Math.abs(x) > 1400 || !onLand(x, z, 1.2)) return false;
      const h = groundHeight(x, z); if (h > 330) return false;
      for (const [a, b] of [[4, 0], [-4, 0], [0, 4], [0, -4]]) if (Math.abs(groundHeight(x + a, z + b) - h) > 1.15) return false;     // gentle slope only
      return trailDist(x, z) > 4 && !treeNear(x, z, 11) && Math.hypot((x - CASTLE.x) / CASTLE.ax, (z - CASTLE.z) / CASTLE.az) > 1.35;
    };
    let best = null, bs = 1e9;
    for (let r = 45; r <= 520; r += 25) for (let a = -Math.PI; a < Math.PI; a += Math.PI / 14) {
      const yaw = fp.yaw + a, x = fp.pos.x - Math.sin(yaw) * r, z = fp.pos.z - Math.cos(yaw) * r;
      if (!ok(x, z)) continue; const s = r + Math.abs(a) * 70; if (s < bs) { bs = s; best = { x, z, yaw }; }
    }
    return best;
  }
  dismount() {                                  // land here, on the nearest suitable ground
    if (this.state !== 'flying' && this.state !== 'takeoff') return;
    const s = this._findSpot() || this.home;
    this._startLanding({ x: s.x, z: s.z, yaw: Math.atan2(-(s.x - this.fp.pos.x), -(s.z - this.fp.pos.z)) });
  }
  goHome() {                                    // autopilot back to where it started, then land there
    if (this.state !== 'flying') return; this.auto = true; this.ui.caption(['Flying home', 'Steer to take control again.'], 4000);
  }
  _startLanding(spot) {
    const fp = this.fp, d = Math.hypot(spot.x - fp.pos.x, spot.z - fp.pos.z);
    this.state = 'landing'; this.auto = false; this.land.hidden = true; this.homeBtn.hidden = true; this.hint.hidden = true;
    this.L = { from: fp.pos.clone(), yaw0: fp.yaw, spot, y1: groundHeight(spot.x, spot.z) + STAND_Y, t: 0, dur: REDUCED ? .6 : clamp(d / 11, 6.5, 15), pitch0: fp.pitch, d };
    this.ui.caption(['Landing', ''], 4000);
  }
  _finishSettle() {
    const S = this.cr, rig = this.rig; rig.cancelScript();
    const f = new THREE.Vector3(-Math.sin(S.yaw), 0, -Math.cos(S.yaw)), left = new THREE.Vector3(-Math.cos(S.yaw), 0, Math.sin(S.yaw));
    let px = S.x + left.x * 2.3 + f.x * .8, pz = S.z + left.z * 2.3 + f.z * .8; if (!onLand(px, pz, 1.1)) { px = S.x - left.x * 2.3 + f.x * .8; pz = S.z - left.z * 2.3 + f.z * .8; }
    rig.teleport(px, pz, Math.atan2(-(S.x - px), -(S.z - pz)), -.05);
    if (trailDist(S.x, S.z) > 14) ROAM.on = true;
    this.state = 'idle'; this.director.state = 'garden'; this.ui.el.menu.style.visibility = ''; this.audio && this.audio.setFlight(0); this.ui.caption(null);
  }

  // ---------------------------------------------------------------- per frame
  update(dt, time) {
    if (!this.loaded) return; this._dt = dt;
    const c = this.creature, g = c.group, fp = this.fp, rig = this.rig;
    if (this.state === 'idle') { this._idle(dt, time); this._wake(dt, false); return; }
    if (this.state === 'mounting') { this._placeGround(dt, time, 0, { yaw: 0, pitch: 0 }); return; }
    const K = rig.keys, j = rig.joy; let boost = 0;
    if (this.state === 'takeoff') {
      this.t += dt; const u = clamp(this.t / 3.4, 0, 1);
      fp.pitch = lerp(.42, .12, sstep(.3, 1, u)); fp.speed = lerp(2, 19, sstep(0, 1, u)); fp.roll *= 1 - dt * 2;
      if (this.takeoffYaw !== null) fp.yaw += clamp(angD(fp.yaw, this.takeoffYaw), -1, 1) * 1.3 * dt;
      this._advance(dt, true); this._pose(1.15, .92 - .25 * u, 0, true);
      if (u >= 1) { this.state = 'flying'; }
    } else if (this.state === 'flying') {
      let turn = ((K.has('KeyA') || K.has('ArrowLeft') ? 1 : 0) - (K.has('KeyD') || K.has('ArrowRight') ? 1 : 0)) - j.x;
      let lift = ((K.has('KeyW') || K.has('ArrowUp') ? 1 : 0) - (K.has('KeyS') || K.has('ArrowDown') ? 1 : 0)) - j.y;
      boost = K.has('ShiftLeft') || K.has('ShiftRight') ? 1 : 0;
      if (this.auto) {
        if (Math.abs(turn) > .2 || Math.abs(lift) > .2) { this.auto = false; this.ui.caption(null); }
        else {
          const H = this.home, dx = H.x - fp.pos.x, dz = H.z - fp.pos.z, dist = Math.hypot(dx, dz);
          turn = clamp(angD(fp.yaw, Math.atan2(-dx, -dz)) * 1.6, -1, 1);
          const wantY = groundHeight(H.x, H.z) + 6 + 60 * sstep(120, 600, dist) + 0;
          lift = clamp((wantY - fp.pos.y) * .03, -.5, .5); boost = dist > 350 ? 1 : 0;
          if (dist < 55 && Math.abs(angD(fp.yaw, Math.atan2(-dx, -dz))) < .6) { this._startLanding({ x: H.x, z: H.z, yaw: H.yaw }); return; }
        }
      }
      this._yawRate = clamp(turn, -1, 1) * .75; fp.yaw += this._yawRate * dt;
      fp.pitch = clamp(lerp(fp.pitch, lift * .55, 1 - Math.exp(-dt * 1.6)), -.7, .6);
      fp.roll = lerp(fp.roll, this._yawRate * .75, 1 - Math.exp(-dt * 2.2));
      const target = (boost ? 46 : 24) * (this.auto ? .85 : 1) * (1 - fp.pitch * .35); fp.speed = lerp(fp.speed, target, 1 - Math.exp(-dt * .8));
      this._advance(dt, false);
      const rate = .85 + .5 * boost + Math.max(0, fp.pitch) * .8 - Math.max(0, -fp.pitch) * .5, a = (.5 + .25 * boost + Math.max(0, fp.pitch) * .5) * clamp(1 + fp.pitch * 1.2, .15, 1.4);
      this._pose(rate, a, boost, false);
    } else if (this.state === 'landing') {
      const L = this.L; L.t += dt; const u = clamp(L.t / L.dur, 0, 1), h = 1 - (1 - u) * (1 - u), sp = L.spot;
      fp.pos.x = lerp(L.from.x, sp.x, h); fp.pos.z = lerp(L.from.z, sp.z, h);
      fp.pos.y = L.y1 + (L.from.y - L.y1) * Math.pow(1 - u, 1.35);
      const toward = Math.atan2(-(sp.x - L.from.x), -(sp.z - L.from.z)), fin = this.cr.yaw = (L.spot.yaw !== undefined ? L.spot.yaw : toward);
      fp.yaw = L.yaw0 + angD(L.yaw0, toward) * sstep(0, .35, u); fp.yaw += angD(fp.yaw, fin) * sstep(.55, .95, u);
      fp.speed = (L.d / L.dur) * 2 * (1 - u); fp.roll *= 1 - dt * 2.5;
      fp.pitch = lerp(fp.pitch, -.28 * (1 - sstep(.1, .6, u)) + .55 * sstep(.62, .93, u) * (1 - sstep(.96, 1, u)), 1 - Math.exp(-dt * 3));
      const flare = sstep(.6, .95, u); this._pose(1.0 + .5 * flare, .75 + .45 * flare, 0, false, u > .35 ? 0 : 1);
      this._yawRate = 0;
      if (u >= 1) {
        this.cr.x = sp.x; this.cr.z = sp.z; this.state = 'settle'; this.t = 0; c.groundTarget = 1; c.foldTarget = 1; c.tuckTarget = 0;
        this._settleFrom = g.position.clone();
      }
    } else if (this.state === 'settle') {
      this.t += dt; const S = this.cr;
      this._placeGround(dt, time, 0, { yaw: 0, pitch: 0 });
      this._cameraFromSeat(dt, true);
      if (this.t > 2.4) this._finishSettle();
      this._wake(dt, false); return;
    }
    this._camera(dt, boost);
    this._wake(dt, this.state !== 'settle');
    this.audio && this.audio.setFlight(clamp(fp.speed / 46, .45, 1));
  }
  _advance(dt, takeoff) {
    const fp = this.fp, cp = Math.cos(fp.pitch);
    fp.pos.x += -Math.sin(fp.yaw) * cp * fp.speed * dt; fp.pos.z += -Math.cos(fp.yaw) * cp * fp.speed * dt; fp.pos.y += Math.sin(fp.pitch) * fp.speed * dt;
    // the loch's airspace: soft walls, and clearance over the ground (but low enough over open water to skim it)
    const R = 1500, wall = Math.max(0, Math.abs(fp.pos.x) - R + 250) / 250;
    if (wall > 0) fp.yaw += clamp(angD(fp.yaw, Math.atan2(fp.pos.x, 300)), -1, 1) * Math.min(1, wall) * dt * 1.6;
    fp.pos.x = clamp(fp.pos.x, -R, R); fp.pos.z = clamp(fp.pos.z, -3560, this.home.z + 40);
    const gh = groundHeight(fp.pos.x, fp.pos.z), water = lochField(fp.pos.x, fp.pos.z) < 1.02 || gh < .2;
    this.overWater = water; this.surf = water ? 0 : gh;
    if (!takeoff) {
      const ct = castleTop(fp.pos.x, fp.pos.z), minY = Math.max(water ? .32 : gh + 3.4, ct + 9);
      if (fp.pos.y < minY) { fp.pos.y = lerp(fp.pos.y, minY, 1 - Math.exp(-dt * 6)); if (fp.pitch < .08) fp.pitch += dt * .5; }
      const ahead = (d) => Math.max(groundHeight(fp.pos.x - Math.sin(fp.yaw) * d, fp.pos.z - Math.cos(fp.yaw) * d), 0);
      const ca = (d) => castleTop(fp.pos.x - Math.sin(fp.yaw) * d, fp.pos.z - Math.cos(fp.yaw) * d), need = Math.max(ahead(60), ahead(130) - 8, ca(50) - 4, ca(110) - 6, ca(180) - 14) + 9;
      if (need > fp.pos.y && (!water || ca(110) > -1e8)) fp.pitch = Math.max(fp.pitch, lerp(fp.pitch, .36, 1 - Math.exp(-dt * 1.5)));
      fp.pos.y = Math.min(fp.pos.y, Math.max(gh, 0) + 300);
    }
  }
  _pose(rate, amp, boost, takeoff, tuckOverride) {
    const fp = this.fp, g = this.creature.group, c = this.creature;
    g.position.copy(fp.pos); g.rotation.set(fp.pitch * .8, fp.yaw, fp.roll, 'YXZ');
    this.beatT = (this.beatT || 0) + (this._dt || 1 / 60) * rate;
    // legs hang when close to the surface (so the talons can skim the water), tuck up when high
    const hAbove = fp.pos.y - (this.surf || 0);
    c.tuckTarget = tuckOverride !== undefined ? tuckOverride : (takeoff ? clamp((this.t - 1.2) / 1.5, 0, 1) : clamp((hAbove - 1.6) / 5, 0, 1));
    c.groundTarget = 0; c.foldTarget = 0;
    c.animate(this._dt || 1 / 60, this.beatT, { phase: this.beatT, amp, lift: .04 - Math.max(0, -fp.pitch) * .15, ctx: { pitch: fp.pitch * .8, roll: fp.roll, turn: this._yawRate || 0, climb: fp.pitch } });
  }
  // ---------------------------------------------------------------- camera: from the saddle (default), or chasing
  _cameraFromSeat(dt, settle) {
    const g = this.creature.group; g.updateMatrixWorld(true); const seat = g.localToWorld(SEAT.clone());
    this.cam.copy(seat);
    const yaw = this.cr.yaw; this._camYaw = this.fp.yaw; this._camPitch = lerp(this._camPitch, -.06, 1 - Math.exp(-dt * 2)); this._fov = lerp(this._fov, 64, 1 - Math.exp(-dt * 2));
  }
  _camera(dt, boost) {
    const fp = this.fp, g = this.creature.group;
    if (this.camMode === 'rider') {
      g.updateMatrixWorld(true); this.cam.copy(g.localToWorld(SEAT.clone()));
      this._camYaw = fp.yaw; this._camPitch = fp.pitch * .85 - .16 + Math.sin(this.beatT * Math.PI * 2) * .004;
      this._fov = lerp(this._fov, 76 + (fp.speed - 20) * .3 + boost * 3, 1 - Math.exp(-dt * 2));
    } else {
      const b = V.set(Math.sin(fp.yaw), 0, Math.cos(fp.yaw)), dist = 6 + (fp.speed - 24) * .035, up = 2.2 - fp.pitch * 2.2;
      const want = fp.pos.clone().addScaledVector(b, dist * Math.cos(fp.pitch * .5)).add(new THREE.Vector3(0, up, 0));
      this.cam.lerp(want, 1 - Math.exp(-dt * 4.2));
      const d = fp.pos.clone().add(new THREE.Vector3(0, 1.2, 0)).sub(this.cam);
      this._camYaw = Math.atan2(-d.x, -d.z); this._camPitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
      this._fov = lerp(this._fov, 62 + (fp.speed - 20) * .3 + boost * 4, 1 - Math.exp(-dt * 2));
    }
  }
  // ---------------------------------------------------------------- spray and ripples when the talons are near the water
  _wake(dt, active) {
    if (!this.wake) return; const fp = this.fp, g = this.creature.group;
    const over = active && this.overWater, feet = [];
    if (over) { g.updateMatrixWorld(true); for (const [x, z] of [[.3, -1.0], [-.3, -1.0], [.28, 1.15], [-.28, 1.15]]) feet.push(g.localToWorld(new THREE.Vector3(x, .08, z))); }
    const fwd = V.set(-Math.sin(fp.yaw), 0, -Math.cos(fp.yaw));
    const k = this.wake.update(dt, over && fp.pos.y < 2.6, feet.length ? feet : [new THREE.Vector3()], fp.pos.y, fp.speed, { x: fwd.x, z: fwd.z }, 0);
    if (k > .25 && this.audio) this.audio.splash(k);
  }
}
