// Soundscape. All material is original and rendered offline by tools/build-audio.py (see README):
//  - two generative piano/pad pieces (golden hour, night) streamed through <audio> and crossfaded by the sky
//  - seamless loops (wind, leaves, pond water, crickets, night air) with an equal-power crossfade between repeats
//  - a one-shot sprite sheet (several bird species, doves, owl, frogs, wind chimes, meteor shimmers, the 11:11 bells)
// Positional (HRTF) audio is used only where position carries meaning: birds in the trees, the pond, frogs, chimes by the bench.
import { WORLD } from './config.js';
import { clamp, lerp, smooth } from './noise.js';

const BASE = 'assets/audio/';
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = a => a[Math.floor(Math.random() * a.length)];

class Looper {
  constructor(ctx, buf, dest, xf = 3) { this.ctx = ctx; this.buf = buf; this.dest = dest; this.xf = Math.min(xf, buf.duration * .3); this.next = 0; this.live = false; }
  start() { this.live = true; this.next = this.ctx.currentTime + .05; this.schedule(); }
  schedule() {
    const c = this.ctx, d = this.buf.duration, xf = this.xf, T = this.next, s = c.createBufferSource(), g = c.createGain(); s.buffer = this.buf;
    const n = 24, up = new Float32Array(n), dn = new Float32Array(n); for (let i = 0; i < n; i++) { const u = i / (n - 1); up[i] = Math.sin(u * Math.PI / 2); dn[i] = Math.cos(u * Math.PI / 2); }
    const g2 = c.createGain(); g.gain.value = 0; g.gain.setValueCurveAtTime(up, T, xf); g2.gain.value = 1; g2.gain.setValueCurveAtTime(dn, T + d - xf, xf);   // one curve per gain node: no overlapping automation
    s.connect(g).connect(g2).connect(this.dest); s.start(T, 0, d); s.onended = () => { try { g2.disconnect(); } catch (e) { } };
    this.next = T + d - xf;
  }
  update() { if (this.live && this.ctx.currentTime > this.next - 1.5) this.schedule(); }
}

export class Soundscape {
  constructor() {
    this.ctx = null; this.mode = 'off'; this.sky = false; this.onDrop = null; this.trees = []; this.ready = false; this.loading = null;
    this.t = { bird: 2, dove: 8, drop: 2, frog: 5, owl: 30, chime: 20, leaf: 1 }; this.buffers = {}; this.sprite = null; this.idx = null; this.loops = []; this.showerLevel = 0;
    this.benchPos = { x: WORLD.bench.x, y: 1.2, z: WORLD.bench.z };
  }
  setTrees(list) { this.trees = list; }
  async enable(mode) {
    this.mode = mode;
    if (mode === 'off') { if (this.master) this.master.gain.setTargetAtTime(0, this.ctx.currentTime, .35); if (this.music) this.music.forEach(m => { try { m.el.pause(); } catch (e) { } }); return true; }
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) { this.mode = 'off'; return false; }
      this.ctx = new AC({ latencyHint: 'playback' }); this.build();
    }
    try { await this.ctx.resume(); } catch (e) { this.mode = 'off'; return false; }
    this.master.gain.setTargetAtTime(.9, this.ctx.currentTime, 1.4);
    if (!this.loading) this.loading = this.load().then(() => { this.ready = true; this.startLoops(); }).catch(e => { console.warn('audio load', e); });
    if (this.music) this.music.forEach(m => { if (mode === 'music' && m.want) m.el.play().catch(() => { }); else if (mode !== 'music') m.el.pause(); });
    return true;
  }
  build() {
    const c = this.ctx; this.master = c.createGain(); this.master.gain.value = 0;
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -18; comp.knee.value = 18; comp.ratio.value = 3; comp.attack.value = .02; comp.release.value = .4;
    this.master.connect(comp).connect(c.destination);
    // buses
    this.bus = {}; for (const k of ['lap', 'wind', 'windN', 'leaves', 'crickets', 'air', 'water', 'birds', 'night', 'music']) { const g = c.createGain(); g.gain.value = 0; g.connect(this.master); this.bus[k] = g; }
    // pond: positional
    this.pondPan = this.panner(WORLD.pond.x, .3, WORLD.pond.z, 4, 1.3, this.bus.water);
    // the shore beside the bench: where the little waves lap
    const P = WORLD.pond, B = WORLD.bench, ang = Math.atan2((B.z - P.z) * 1.15, B.x - P.x); this.lapPan = this.panner(P.x + Math.cos(ang) * 4.6, .15, P.z + Math.sin(ang) * 4.6 / 1.15, 1.8, 1.2, this.bus.lap);
    // music streams (low memory, loop with baked fade head/tail)
    this.music = ['day', 'night'].map(k => {
      const el = new Audio(BASE + `music_${k}.mp3`); el.loop = true; el.preload = 'none'; el.crossOrigin = 'anonymous'; const src = c.createMediaElementSource(el), g = c.createGain(); g.gain.value = 0; src.connect(g).connect(this.bus.music);
      return { k, el, g, want: false };
    });
  }
  async fetchBuf(name) { const r = await fetch(BASE + name); const ab = await r.arrayBuffer(); return await new Promise((res, rej) => this.ctx.decodeAudioData(ab, res, rej)); }
  async load() {
    const [lap, wind, windN, leaves, water, crickets, nightair, sprite, idx] = await Promise.all([this.fetchBuf('lap.mp3'), this.fetchBuf('wind_day.mp3'), this.fetchBuf('wind_night.mp3'), this.fetchBuf('leaves.mp3'), this.fetchBuf('water.mp3'), this.fetchBuf('crickets.mp3'), this.fetchBuf('nightair.mp3'), this.fetchBuf('oneshots.mp3'), fetch(BASE + 'oneshots.json').then(r => r.json())]);
    this.buffers = { lap, wind, windN, leaves, water, crickets, nightair }; this.sprite = sprite; this.idx = idx; this.names = Object.keys(idx);
    this.group = p => this.names.filter(n => n.startsWith(p));
  }
  startLoops() {
    const c = this.ctx, B = this.buffers, b = this.bus;
    this.loops = [new Looper(c, B.lap, this.lapPan, 4), new Looper(c, B.wind, b.wind, 5), new Looper(c, B.windN, b.windN, 5), new Looper(c, B.leaves, b.leaves, 3), new Looper(c, B.water, this.pondPan, 3), new Looper(c, B.crickets, b.crickets, 3), new Looper(c, B.nightair, b.air, 5)];
    this.loops.forEach(l => l.start());
    if (this.mode === 'music') this.music.forEach(m => { if (m.want) m.el.play().catch(() => { }); });
  }
  setPos(p, x, y, z) { if (p.positionX) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; } else p.setPosition(x, y, z); }
  panner(x, y, z, ref = 6, roll = 1.2, dest = this.master) { const p = this.ctx.createPanner(); p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = ref; p.rolloffFactor = roll; p.maxDistance = 200; this.setPos(p, x, y, z); p.connect(dest); return p; }
  // play a named one-shot from the sprite sheet at a position (or unpositioned when pos is null)
  shot(name, pos, gain = 1, rate = 1, dest = null) {
    if (!this.ready || !this.idx[name]) return; dest = dest || this.bus.birds; const c = this.ctx, [off, dur] = this.idx[name], s = c.createBufferSource(), g = c.createGain(); s.buffer = this.sprite; s.playbackRate.value = rate; g.gain.value = gain;
    let out = dest, pan = null; if (pos) { pan = this.panner(pos.x, pos.y, pos.z, pos.ref || 6, pos.roll || 1.2, dest); out = pan; }
    s.connect(g).connect(out); s.start(c.currentTime + .02, off, dur); s.onended = () => { try { g.disconnect(); if (pan) pan.disconnect(); } catch (e) { } };
  }
  treeSpot() { const t = this.trees.length ? pick(this.trees) : { x: (Math.random() - .5) * 60, z: -10 }; return { x: t.x + rnd(-1, 1), y: rnd(5, 10), z: t.z + rnd(-1, 1), ref: 7 }; }
  bird(day) {
    const kinds = ['warbler', 'warbler', 'robin', 'finch', 'trill', 'pair', 'pair']; const k = pick(kinds), names = this.group(k); this.shot(pick(names), this.treeSpot(), rnd(.4, .7) * (.4 + .6 * day), rnd(.94, 1.06));
    if (Math.random() < .2) setTimeout(() => this.shot(pick(this.group(pick(['pair', 'finch', 'warbler']))), this.treeSpot(), rnd(.2, .45) * day, rnd(.95, 1.15)), rnd(500, 1800));   // a reply from another tree
  }
  dove(dusk) { this.shot(pick(this.group('dove')), this.treeSpot(), rnd(.4, .6) * dusk, rnd(.95, 1.04)); }
  frog() { const a = rnd(0, 6.28), r = rnd(1.5, 4); this.shot(pick(this.group('frog')), { x: WORLD.pond.x + Math.cos(a) * r, y: .1, z: WORLD.pond.z + Math.sin(a) * r, ref: 3 }, rnd(.3, .55), rnd(.9, 1.15)); }
  owl() { const a = rnd(0, 6.28); this.shot(pick(this.group('owl')), { x: Math.cos(a) * 42, y: 9, z: Math.sin(a) * 42 - 10, ref: 12 }, rnd(.3, .5), rnd(.9, 1)); }
  chime() { const B = this.benchPos; this.shot(pick(this.group('chime')), { x: B.x + rnd(-2, 2), y: 2.6, z: B.z + rnd(-2, 2), ref: 4 }, rnd(.16, .26), rnd(.95, 1.06), this.bus.night); }
  drop() {   // a single droplet; the Director's water ripple is triggered in step
    const a = rnd(0, 6.28), r = rnd(0, 3.2), x = WORLD.pond.x + Math.cos(a) * r, z = WORLD.pond.z + Math.sin(a) * r;
    if (this.ready) { const c = this.ctx, t = c.currentTime + .01, o = c.createOscillator(), g = c.createGain(), p = this.panner(x, 0, z, 3, 1.4, this.bus.water), f = rnd(700, 1600); o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 2.2, t + .08); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.08, t + .004); g.gain.exponentialRampToValueAtTime(.0001, t + .16); o.connect(g).connect(p); o.start(t); o.stop(t + .2); setTimeout(() => p.disconnect(), 600); }
    this.onDrop && this.onDrop(x, z);
  }
  // events from the sky ---------------------------------------------------------------
  meteor(dir, strength = 1) {   // dir: unit vector from the listener toward the meteor head
    if (!this.ready || this.mode === 'off') return; const L = this.camPos || { x: 0, y: 1.6, z: 0 };
    this.shot('shimmer' + Math.floor(Math.random() * 4), { x: L.x + dir.x * 25, y: L.y + dir.y * 25, z: L.z + dir.z * 25, ref: 18, roll: .4 }, clamp(.35 + .4 * strength, 0, 1) * (.6 + .4 * this.showerLevel), rnd(.92, 1.12), this.bus.night);
  }
  bells1111() { if (!this.ready || this.mode === 'off') return; this.shot('bells1111', null, .85, 1, this.bus.night); }
  setShower(v) { this.showerLevel = v; }
  setSky(v) { this.sky = v; }
  setSeated(v) { this.seated = v; }
  setFlight(v) { this.flight = v; }
  /** talons through water: a short, soft noise swish; k 0..1 */
  splash(k) {
    if (!this.ready || this.mode === 'off' || !this.ctx) return; const c = this.ctx, now = c.currentTime; if (now - (this._sp || 0) < .16) return; this._sp = now;
    if (!this._nb) { const n = c.createBuffer(1, c.sampleRate * .6, c.sampleRate), d = n.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; this._nb = n; }
    const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(); s.buffer = this._nb; f.type = 'bandpass'; f.frequency.value = 1300 + Math.random() * 900; f.Q.value = .7;
    g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(.16 * k, now + .04); g.gain.exponentialRampToValueAtTime(.0008, now + .5); s.connect(f).connect(g).connect(this.master); s.start(now); s.stop(now + .6);
  }

  update(dt, camera, st, time, wind) {
    if (!this.ctx || this.mode === 'off' || this.ctx.state !== 'running') return;
    const c = this.ctx, L = c.listener, now = c.currentTime, f = camera.getWorldDirection(this._f || (this._f = camera.position.clone()));
    this.camPos = camera.position;
    if (L.positionX) { L.positionX.value = camera.position.x; L.positionY.value = camera.position.y; L.positionZ.value = camera.position.z; L.forwardX.value = f.x; L.forwardY.value = f.y; L.forwardZ.value = f.z; L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0; }
    else { L.setPosition(camera.position.x, camera.position.y, camera.position.z); L.setOrientation(f.x, f.y, f.z, 0, 1, 0); }
    const night = clamp(st.night, 0, 1), dusk = clamp(st.dusk ?? 0, 0, 1), day = clamp(1 - night * 1.25, 0, 1) * (this.sky ? .45 : 1), nightG = smooth(.25, .9, night), gust = clamp(.55 + .45 * Math.sin(time * .31) + .25 * Math.sin(time * .83), 0, 1.2) * wind;
    const B = this.bus, tc = .8;
    const dayW = Math.cos(Math.min(1, night * 1.1) * Math.PI / 2), nightW = Math.sin(Math.min(1, night * 1.1) * Math.PI / 2);   // equal-power day <-> night
    const sit = this.seated ? 1 : 0;   // sitting by the water: the little waves come forward, everything else softens
    const fl = this.flight || 0;   // riding the creature: wind rushes past, the garden sounds fall away
    B.lap.gain.setTargetAtTime((.5 + .75 * sit) * (1 - .8 * fl), now, 2.5);
    B.wind.gain.setTargetAtTime((.5 + .3 * gust) * dayW * (1 - .35 * sit) * (1 + 1.5 * fl), now, 1.2);
    B.windN.gain.setTargetAtTime((.42 + .22 * gust) * nightW * (1 + 1.5 * fl), now, 1.2);
    B.leaves.gain.setTargetAtTime(.3 * gust * dayW + .12 * gust * nightW, now, 2);
    B.water.gain.setTargetAtTime(.62 * (1 - .15 * night), now, 2);
    B.crickets.gain.setTargetAtTime(.32 * smooth(.1, .65, night) * (this.sky ? .6 : 1), now, 3);
    B.air.gain.setTargetAtTime(.5 * nightG, now, 3);
    B.birds.gain.setTargetAtTime(.55 * (1 - .4 * sit) * (1 - .85 * fl), now, tc); B.night.gain.setTargetAtTime(.6, now, tc);
    // music: crossfade golden-hour <-> night piece with the sky
    const mOn = this.mode === 'music';
    B.music.gain.setTargetAtTime(mOn ? .22 * (this.sky ? 1.1 : 1) : 0, now, 3);
    for (const m of this.music) {
      const w = m.k === 'day' ? Math.cos(Math.min(1, night * 1.15) * Math.PI / 2) : Math.sin(Math.min(1, night * 1.15) * Math.PI / 2);
      m.g.gain.setTargetAtTime(w, now, 1.2); m.want = w > .02;
      if (!mOn) { if (!m.el.paused) m.el.pause(); } else if (m.want && m.el.paused) m.el.play().catch(() => { }); else if (!m.want && !m.el.paused && w < .01) m.el.pause();
    }
    for (const l of this.loops) l.update();
    // one-shots
    const T = this.t, D = dt;
    if (this.ready) {
      T.bird -= D; if (T.bird < 0) { T.bird = rnd(5, 14) / (.35 + .65 * day); if (day > .12) this.bird(day); }
      T.dove -= D; if (T.dove < 0) { T.dove = rnd(25, 60); if (day > .1 && st.sunUp > .02) this.dove(day); }
      T.drop -= D; if (T.drop < 0) { T.drop = rnd(5, 14); this.drop(); }
      T.frog -= D; if (T.frog < 0) { T.frog = rnd(8, 20); if (night > .3) this.frog(); }
      T.owl -= D; if (T.owl < 0) { T.owl = rnd(60, 140); if (night > .8) this.owl(); }
      T.chime -= D; if (T.chime < 0) { T.chime = rnd(30, 70); if (night > .1 && st.sunUp < .9) this.chime(); }
    }
  }
  suspend() { this.ctx && this.ctx.suspend(); this.music && this.music.forEach(m => m.el.pause()); }
  resume() { this.ctx && this.mode !== 'off' && this.ctx.resume(); }
}
