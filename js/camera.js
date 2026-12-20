// Camera rig: walking (terrain-following, colliding), optional orbit, and scripted flights used by the tour,
// the flower inspection and the midnight choreography. One camera, one scene, always continuous.
import * as THREE from 'three';
import { WORLD, REDUCED_MOTION } from './config.js';
import { groundHeight, resolveCollisions, nearestPath, pathAt, pathTangent, pathLen, boundary } from './world.js';
import { clamp, lerp, smooth } from './noise.js';

const TAU = Math.PI * 2;
export const angDelta = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };
export const ease = t => t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
export const easeSine = t => -(Math.cos(Math.PI * t) - 1) / 2;

export class CameraRig {
  constructor(camera, dom) {
    this.cam = camera; this.dom = dom;
    this.pos = new THREE.Vector3(0, 0, WORLD.gateZ - 3); this.eyeY = groundHeight(0, this.pos.z) + WORLD.eyeHeight;
    this.yaw = Math.PI; this.pitch = -.02; this.ty = this.yaw; this.tp = this.pitch; this.fov = 62; this.tfov = 62;
    this.mode = 'walk'; this.vel = new THREE.Vector2(); this.keys = new Set(); this.joy = new THREE.Vector2(); this.bob = 0; this.moving = 0;
    this.orbit = { c: new THREE.Vector3(), r: 8, az: 0, el: .3, tr: 8 }; this.scr = null; this.locked = false; this.lookScale = 1; this.pitchMax = 1.35; this.pitchMin = -1.2;
    this.speedMul = 1; this.enabled = false; this.dragging = false; this.listeners = {};
    this.faceBackwards();
  }
  faceBackwards() { this.yaw = this.ty = 0; }   // yaw 0 faces north (-z), into the garden
  on(ev, f) { this.listeners[ev] = f; }
  emit(ev, ...a) { this.listeners[ev] && this.listeners[ev](...a); }
  forward(out = new THREE.Vector3()) { const cp = Math.cos(this.pitch); return out.set(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp); }
  get busy() { return !!this.scr; }

  bindInput(joyEl, joyStick, lookEl) {
    const dom = this.dom;
    addEventListener('keydown', e => { if (e.target.closest && e.target.closest('input,textarea')) return; const k = e.code; if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'].includes(k)) { this.keys.add(k); if (this.scr && this.scr.cancellable && k !== 'ShiftLeft' && k !== 'ShiftRight') { this.cancelScript(); this.emit('interrupt'); } e.preventDefault(); } if (k === 'KeyE' || k === 'Enter') this.emit('interact'); if (k === 'Escape') this.emit('escape'); });
    addEventListener('keyup', e => this.keys.delete(e.code)); addEventListener('blur', () => this.keys.clear());
    // mouse drag / pointer lock
    let down = null;
    dom.addEventListener('pointerdown', e => { if (e.pointerType === 'touch' || !this.enabled) return; down = { x: e.clientX, y: e.clientY, moved: 0 }; dom.setPointerCapture(e.pointerId); this.dragging = true; });
    dom.addEventListener('pointermove', e => { if (e.pointerType === 'touch') return; if (this.locked) this.look(e.movementX, e.movementY, 1); else if (down) { const dx = e.clientX - down.x, dy = e.clientY - down.y; down.moved += Math.abs(dx) + Math.abs(dy); down.x = e.clientX; down.y = e.clientY; this.look(dx, dy, 1, true); } });
    dom.addEventListener('pointerup', e => { if (e.pointerType === 'touch') return; this.dragging = false; if (down && down.moved < 4 && this.mode === 'walk' && !this.scr && !this.locked && matchMedia('(pointer:fine)').matches) dom.requestPointerLock && dom.requestPointerLock(); down = null; });
    document.addEventListener('pointerlockchange', () => { this.locked = document.pointerLockElement === dom; this.emit('lock', this.locked); });
    dom.addEventListener('wheel', e => { e.preventDefault(); if (this.mode === 'orbit') this.orbit.tr = clamp(this.orbit.tr * (1 + Math.sign(e.deltaY) * .08), 2.4, 22); else this.tfov = clamp(this.tfov + Math.sign(e.deltaY) * 2.5, 42, 74); }, { passive: false });
    // touch: virtual joystick (left) + look zone (right)
    if (joyEl && lookEl) {
      const jr = () => joyEl.getBoundingClientRect(); let jid = null, jc = null;
      const setJoy = (x, y) => { const r = jr(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, R = r.width * .38; let dx = x - cx, dy = y - cy; const l = Math.hypot(dx, dy); if (l > R) { dx *= R / l; dy *= R / l; } this.joy.set(dx / R, dy / R); joyStick.style.transform = `translate(${dx}px,${dy}px)`; };
      joyEl.addEventListener('pointerdown', e => { if (!this.enabled) return; jid = e.pointerId; joyEl.setPointerCapture(jid); setJoy(e.clientX, e.clientY); if (this.scr && this.scr.cancellable) { this.cancelScript(); this.emit('interrupt'); } e.preventDefault(); });
      joyEl.addEventListener('pointermove', e => { if (e.pointerId === jid) setJoy(e.clientX, e.clientY); });
      const end = e => { if (e.pointerId === jid) { jid = null; this.joy.set(0, 0); joyStick.style.transform = ''; } }; joyEl.addEventListener('pointerup', end); joyEl.addEventListener('pointercancel', end);
      let lid = null, lx = 0, ly = 0;
      lookEl.addEventListener('pointerdown', e => { if (!this.enabled) return; lid = e.pointerId; lookEl.setPointerCapture(lid); lx = e.clientX; ly = e.clientY; e.preventDefault(); });
      lookEl.addEventListener('pointermove', e => { if (e.pointerId !== lid) return; this.look((e.clientX - lx) * 1.35, (e.clientY - ly) * 1.35, 1, true); lx = e.clientX; ly = e.clientY; });
      const lend = e => { if (e.pointerId === lid) lid = null; }; lookEl.addEventListener('pointerup', lend); lookEl.addEventListener('pointercancel', lend);
    }
  }
  look(dx, dy, mul = 1, drag = false) {
    if (!this.enabled || (this.scr && !this.scr.freeLook)) return;
    const s = .0023 * this.lookScale * mul * (this.fov / 62);
    if (this.mode === 'orbit') { this.orbit.az -= dx * s; this.orbit.el = clamp(this.orbit.el + dy * s, .05, 1.3); return; }
    this.ty -= dx * s * (drag ? -1 : 1) * (drag ? -1 : 1); this.tp = clamp(this.tp - dy * s, this.pitchMin, this.pitchMax);
  }
  eyeAt(x, z) { return groundHeight(x, z) + WORLD.eyeHeight; }

  // ---- scripted motion. fn(u, rig, out) must set out.pos, out.yaw, out.pitch, out.fov (optional); u in 0..1
  play(fn, dur, { onDone, cancellable = false, freeLook = false, onUpdate } = {}) {
    this.scr = { fn, t: 0, dur: REDUCED_MOTION ? Math.min(dur, dur * .45) : dur, onDone, cancellable, freeLook, onUpdate, out: { pos: new THREE.Vector3(), yaw: 0, pitch: 0, fov: this.fov } };
    this.vel.set(0, 0); this.joy.set(0, 0);
  }
  cancelScript() { if (!this.scr) return; this.adoptPose(this.scr.out); this.scr = null; }
  adoptPose(o) { this.pos.set(o.pos.x, 0, o.pos.z); this.eyeY = o.pos.y; this.yaw = this.ty = o.yaw; this.pitch = this.tp = o.pitch; if (o.fov) this.tfov = this.fov = o.fov; }
  // current pose snapshot
  pose() { return { pos: new THREE.Vector3(this.pos.x, this.eyeY, this.pos.z), yaw: this.yaw, pitch: this.pitch, fov: this.fov }; }
  flyTo(target, dur = 2, opts = {}) {
    const a = this.pose(); const dy = angDelta(a.yaw, target.yaw);
    this.play((u, r, o) => { const e = easeSine(u); o.pos.lerpVectors(a.pos, target.pos, e); o.yaw = a.yaw + dy * e; o.pitch = lerp(a.pitch, target.pitch, e); o.fov = lerp(a.fov, target.fov ?? a.fov, e); }, dur, opts);
  }
  setMode(m) {
    if (m === this.mode || this.scr) return; const a = this.pose();
    if (m === 'orbit') {
      const f = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)); const c = new THREE.Vector3(this.pos.x + f.x * 7, 0, this.pos.z + f.z * 7); c.y = groundHeight(c.x, c.z) + 1.1;
      const O = this.orbit; O.c.copy(c); O.r = O.tr = 7; O.az = this.yaw; O.el = .32; const target = this.orbitPose();
      this.play((u, r, o) => { const e = easeSine(u); o.pos.lerpVectors(a.pos, target.pos, e); o.yaw = a.yaw + angDelta(a.yaw, target.yaw) * e; o.pitch = lerp(a.pitch, target.pitch, e); o.fov = a.fov; }, 1.6, { onDone: () => { this.mode = 'orbit'; this.scr = null; } });
      this.mode = 'orbit_in';
    } else {
      const p = new THREE.Vector3(a.pos.x, 0, a.pos.z); resolveCollisions(p, .35); const t = { pos: new THREE.Vector3(p.x, this.eyeAt(p.x, p.z), p.z), yaw: a.yaw, pitch: clamp(a.pitch, -.4, .3) };
      this.play((u, r, o) => { const e = easeSine(u); o.pos.lerpVectors(a.pos, t.pos, e); o.yaw = a.yaw; o.pitch = lerp(a.pitch, t.pitch, e); o.fov = a.fov; }, 1.4, { onDone: () => { this.mode = 'walk'; this.adoptPose(this.scr.out); this.scr = null; } });
      this.mode = 'walk_in';
    }
  }
  orbitPose() {
    const O = this.orbit, ce = Math.cos(O.el), p = new THREE.Vector3(O.c.x - Math.sin(O.az) * ce * O.r * -1, 0, O.c.z + Math.cos(O.az) * ce * O.r);
    // camera sits behind the centre along az; resolve against collisions and terrain
    const dir = new THREE.Vector3(Math.sin(O.az), 0, Math.cos(O.az)); p.set(O.c.x + dir.x * ce * O.r, 0, O.c.z + dir.z * ce * O.r);
    const q = new THREE.Vector3(p.x, 0, p.z); resolveCollisions(q, .3); p.x = q.x; p.z = q.z; p.y = Math.max(O.c.y + Math.sin(O.el) * O.r, groundHeight(p.x, p.z) + .55);
    const look = new THREE.Vector3().subVectors(O.c, p); return { pos: p, yaw: Math.atan2(-look.x, -look.z), pitch: Math.atan2(look.y, Math.hypot(look.x, look.z)) };
  }

  update(dt, time) {
    const cam = this.cam;
    this.fov += (this.tfov - this.fov) * (1 - Math.exp(-6 * dt));
    if (this.scr) {
      const s = this.scr; s.t += dt; const u = clamp(s.t / s.dur, 0, 1); s.out.fov = this.fov; s.fn(u, this, s.out); s.onUpdate && s.onUpdate(u);
      cam.position.copy(s.out.pos); this.applyOrientation(s.out.yaw, s.out.pitch, s.freeLook ? this.ty - s.out.yaw : 0, s.freeLook ? this.tp : 0);
      if (s.out.fov) { this.fov = this.tfov = s.out.fov; }
      if (u >= 1) { const done = s.onDone, o = s.out; if (this.mode === 'walk' || this.mode === 'orbit') this.adoptPose(o); this.scr = null; this.adoptPose(o); done && done(); }
    } else if (this.mode === 'orbit') {
      const O = this.orbit; O.r += (O.tr - O.r) * (1 - Math.exp(-8 * dt)); if (!REDUCED_MOTION && !this.dragging) O.az += dt * .012; const p = this.orbitPose(); cam.position.copy(p.pos); this.yaw = p.yaw; this.pitch = p.pitch; this.ty = p.yaw; this.tp = p.pitch; this.applyOrientation(p.yaw, p.pitch);
    } else if (this.mode === 'walk') {
      this.walk(dt, time); cam.position.set(this.pos.x, this.eyeY + (this.seated ? 0 : this.bobOffset()), this.pos.z);
      const k = 1 - Math.exp(-16 * dt); this.yaw += angDelta(this.yaw, this.ty) * k; this.pitch += (this.tp - this.pitch) * k; this.applyOrientation(this.yaw, this.pitch);
    }
    cam.fov = this.fov; cam.updateProjectionMatrix();
  }
  bobOffset() { return REDUCED_MOTION ? 0 : Math.sin(this.bob) * .012 * this.moving; }
  applyOrientation(yaw, pitch, dyaw = 0, dpitch = 0) { this.cam.rotation.order = 'YXZ'; this.cam.rotation.set(clamp(pitch + dpitch * 0, -1.5, 1.55), yaw, 0); if (dyaw) this.cam.rotation.y += dyaw * 0; this.yaw = yaw; this.pitch = pitch; }
  walk(dt, time) {
    if (!this.enabled) return;
    let fx = 0, fz = 0; const K = this.keys;
    if (this.seated) {   // sitting: looking is free, any movement input stands up
      if (K.has('ArrowLeft')) this.ty += 1.7 * dt; if (K.has('ArrowRight')) this.ty -= 1.7 * dt;
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown'].some(k => K.has(k)) || Math.hypot(this.joy.x, this.joy.y) > .35) this.emit('stand');
      this.vel.set(0, 0); this.moving = 0; return;
    }
    if (K.has('KeyW') || K.has('ArrowUp')) fz += 1; if (K.has('KeyS') || K.has('ArrowDown')) fz -= 1; if (K.has('KeyA')) fx -= 1; if (K.has('KeyD')) fx += 1;
    if (K.has('ArrowLeft')) this.ty += 1.7 * dt; if (K.has('ArrowRight')) this.ty -= 1.7 * dt;
    fx += this.joy.x; fz -= this.joy.y; const l = Math.hypot(fx, fz); if (l > 1) { fx /= l; fz /= l; }
    const run = K.has('ShiftLeft') || K.has('ShiftRight') ? 1.7 : 1, speed = 2.5 * run * this.speedMul;
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    const wx = (-sy * fz + cy * fx) * speed, wz = (-cy * fz - sy * fx) * speed;
    const a = 1 - Math.exp(-7 * dt); this.vel.x += (wx - this.vel.x) * a; this.vel.y += (wz - this.vel.y) * a;
    const sp = Math.hypot(this.vel.x, this.vel.y); this.moving += ((sp > .2 ? 1 : 0) - this.moving) * (1 - Math.exp(-6 * dt)); this.bob += sp * dt * 2.6;
    // sub-step so fast movement can't tunnel through colliders
    const steps = Math.max(1, Math.ceil(sp * dt / .12));
    for (let i = 0; i < steps; i++) { this.pos.x += this.vel.x * dt / steps; this.pos.z += this.vel.y * dt / steps; resolveCollisions(this.pos, .34); }
    const ty = this.eyeAt(this.pos.x, this.pos.z); this.eyeY += (ty - this.eyeY) * (1 - Math.exp(-9 * dt));
  }
  // place the walker (used when entering the garden)
  teleport(x, z, yaw, pitch = -.02) { this.pos.set(x, 0, z); this.eyeY = this.eyeAt(x, z); this.yaw = this.ty = yaw; this.pitch = this.tp = pitch; }
}
