// Quiet synthesised soundscape (original, no recordings): breeze, leaves, distant birds, pond, crickets/owl at night,
// and an optional soft piano. Positional (HRTF) only where it carries spatial meaning: birds in the trees, water at the pond.
import { WORLD } from './config.js';
import { clamp, lerp } from './noise.js';

export class Soundscape {
  constructor() { this.ctx = null; this.mode = 'off'; this.t = { bird: 3, drop: 2, cricket: 1, owl: 40, note: 2, leaf: 1 }; this.sky = false; this.onDrop = null; this.trees = []; }
  setTrees(list) { this.trees = list; }
  async enable(mode) {
    this.mode = mode;
    if (mode === 'off') { if (this.master) this.master.gain.setTargetAtTime(0, this.ctx.currentTime, .4); return; }
    if (!this.ctx) { const AC = window.AudioContext || window.webkitAudioContext; if (!AC) { this.mode = 'off'; return false; } this.ctx = new AC({ latencyHint: 'playback' }); this.build(); }
    try { await this.ctx.resume(); } catch (e) { this.mode = 'off'; return false; }
    this.master.gain.setTargetAtTime(.9, this.ctx.currentTime, 1.2); this.music.gain.setTargetAtTime(mode === 'music' ? .5 : 0, this.ctx.currentTime, 1.5); return true;
  }
  build() {
    const c = this.ctx; this.master = c.createGain(); this.master.gain.value = 0; const comp = c.createDynamicsCompressor(); comp.threshold.value = -20; comp.ratio.value = 3; this.master.connect(comp).connect(c.destination);
    // noise source
    const len = c.sampleRate * 4, b = c.createBuffer(1, len, c.sampleRate), d = b.getChannelData(0); let l = 0, l2 = 0; for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; l = .985 * l + .15 * w; l2 = .9 * l2 + .1 * l; d[i] = (l * 3 + l2 * .5) * .6; }
    const noise = () => { const s = c.createBufferSource(); s.buffer = b; s.loop = true; s.start(0, Math.random() * 3); return s; };
    // breeze
    const bz = noise(), bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 380; bp.Q.value = .5; this.breeze = c.createGain(); this.breeze.gain.value = 0; bz.connect(bp).connect(this.breeze).connect(this.master); this.breezeF = bp;
    // leaves
    const lv = noise(), hp = c.createBiquadFilter(); hp.type = 'bandpass'; hp.frequency.value = 5200; hp.Q.value = .7; this.leaves = c.createGain(); this.leaves.gain.value = 0; lv.connect(hp).connect(this.leaves).connect(this.master);
    // pond (positional)
    this.pondPan = c.createPanner(); this.pondPan.panningModel = 'HRTF'; this.pondPan.distanceModel = 'inverse'; this.pondPan.refDistance = 3; this.pondPan.rolloffFactor = 1.4; this.setPos(this.pondPan, WORLD.pond.x, 0, WORLD.pond.z);
    const pw = noise(), pb = c.createBiquadFilter(); pb.type = 'bandpass'; pb.frequency.value = 1100; pb.Q.value = 1.2; this.pondG = c.createGain(); this.pondG.gain.value = .05; pw.connect(pb).connect(this.pondG).connect(this.pondPan).connect(this.master);
    const lfo = c.createOscillator(); lfo.frequency.value = .27; const lg = c.createGain(); lg.gain.value = 380; lfo.connect(lg).connect(pb.frequency); lfo.start();
    // reverb for the piano
    const ir = c.createBuffer(2, c.sampleRate * 2.6, c.sampleRate); for (let ch = 0; ch < 2; ch++) { const x = ir.getChannelData(ch); for (let i = 0; i < x.length; i++) x[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / x.length, 3.2); }
    this.verb = c.createConvolver(); this.verb.buffer = ir; this.music = c.createGain(); this.music.gain.value = 0; this.verb.connect(this.music); this.music.connect(this.master); this.dry = c.createGain(); this.dry.gain.value = .5; this.dry.connect(this.music);
  }
  setPos(p, x, y, z) { if (p.positionX) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; } else p.setPosition(x, y, z); }
  panner(x, y, z) { const p = this.ctx.createPanner(); p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = 6; p.rolloffFactor = 1.2; this.setPos(p, x, y, z); p.connect(this.master); return p; }
  tone(freq, t, dur, vol, type = 'sine', dest, glide = 0) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(freq, t); if (glide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq * glide), t + dur);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + Math.min(.012, dur * .3)); g.gain.exponentialRampToValueAtTime(.0001, t + dur); o.connect(g).connect(dest); o.start(t); o.stop(t + dur + .05);
  }
  bird(day) {
    const c = this.ctx, t0 = c.currentTime + .05, tr = this.trees.length ? this.trees[Math.floor(Math.random() * this.trees.length)] : { x: (Math.random() - .5) * 60, z: -10 };
    const pan = this.panner(tr.x, 6 + Math.random() * 3, tr.z), kind = Math.random(), base = 2300 + Math.random() * 2200, vol = .05 * day;
    if (kind < .35) for (let i = 0; i < 7; i++) this.tone(base * (1 + .08 * Math.sin(i)), t0 + i * .055, .04, vol, 'sine', pan, 1.15);
    else if (kind < .7) { this.tone(base, t0, .22, vol, 'sine', pan, 1.25); this.tone(base * 1.25, t0 + .3, .3, vol, 'sine', pan, .85); if (Math.random() < .6) this.tone(base * 1.25, t0 + .75, .3, vol * .8, 'sine', pan, .85); }
    else for (let i = 0; i < 5; i++) this.tone(base * (1.3 - i * .09), t0 + i * .11, .09, vol, 'sine', pan, 1.2);
    setTimeout(() => pan.disconnect(), 2500);
  }
  cricket(vol) {
    const c = this.ctx, t0 = c.currentTime + .02, p = this.panner((Math.random() - .5) * 30, .2, (Math.random() - .5) * 30 - 10), f = 4100 + Math.random() * 500;
    for (let i = 0; i < 3 + Math.floor(Math.random() * 3); i++) this.tone(f, t0 + i * .06, .03, vol * .05, 'sine', p); setTimeout(() => p.disconnect(), 1500);
  }
  owl() { const c = this.ctx, t0 = c.currentTime + .05, a = Math.random() * 6.28, p = this.panner(Math.cos(a) * 40, 9, Math.sin(a) * 40 - 10); for (const [d, f] of [[0, 330], [.55, 300], [1.1, 300]]) this.tone(f, t0 + d, .42, .06, 'sine', p, .93); setTimeout(() => p.disconnect(), 4000); }
  drop() { const c = this.ctx, t0 = c.currentTime + .01, a = Math.random() * 6.28, r = Math.random() * 3, x = WORLD.pond.x + Math.cos(a) * r, z = WORLD.pond.z + Math.sin(a) * r, p = this.panner(x, 0, z); this.tone(600 + Math.random() * 400, t0, .1, .09, 'sine', p, 2.3); setTimeout(() => p.disconnect(), 800); this.onDrop && this.onDrop(x, z); }
  note() {
    const c = this.ctx, scale = [0, 2, 4, 7, 9, 12, 14, 16], root = 196 * (Math.random() < .3 ? .75 : 1), t0 = c.currentTime + .05, f = root * Math.pow(2, scale[Math.floor(Math.random() * scale.length)] / 12);
    for (const [m, v, dur] of [[1, .05, 3.2], [2, .016, 1.8], [3, .008, 1.2], [4.01, .004, .8]]) this.tone(f * m, t0, dur, v, 'sine', this.verb); this.tone(f, t0, 1.6, .02, 'triangle', this.dry);
    if (Math.random() < .35) { const f2 = f * 1.5; this.tone(f2, t0 + .25, 2.5, .03, 'sine', this.verb); }
  }
  setSky(v) { this.sky = v; }
  update(dt, camera, st, time, wind) {
    if (!this.ctx || this.mode === 'off' || this.ctx.state !== 'running') return;
    const c = this.ctx, L = c.listener, f = camera.getWorldDirection(new camera.position.constructor());
    if (L.positionX) { L.positionX.value = camera.position.x; L.positionY.value = camera.position.y; L.positionZ.value = camera.position.z; L.forwardX.value = f.x; L.forwardY.value = f.y; L.forwardZ.value = f.z; L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0; } else { L.setPosition(camera.position.x, camera.position.y, camera.position.z); L.setOrientation(f.x, f.y, f.z, 0, 1, 0); }
    const gust = clamp(.55 + .45 * Math.sin(time * .31) + .25 * Math.sin(time * .83), 0, 1.2) * wind, now = c.currentTime;
    this.breeze.gain.setTargetAtTime(.05 + .09 * gust, now, .5); this.breezeF.frequency.setTargetAtTime(300 + 380 * gust, now, .6);
    this.leaves.gain.setTargetAtTime(.004 + .03 * gust * gust * (1 - .6 * st.night), now, .4);
    const day = clamp(1 - st.night * 1.15, 0, 1) * (this.sky ? .4 : 1), night = clamp(st.night * 1.2 - .1, 0, 1);
    this.t.bird -= dt; if (this.t.bird < 0) { this.t.bird = 3 + Math.random() * 9; if (day > .08) this.bird(day); }
    this.t.drop -= dt; if (this.t.drop < 0) { this.t.drop = 4 + Math.random() * 10; this.drop(); }
    this.t.cricket -= dt; if (this.t.cricket < 0) { this.t.cricket = .5 + Math.random() * 1.1; if (night > .05) this.cricket(night); }
    this.t.owl -= dt; if (this.t.owl < 0) { this.t.owl = 40 + Math.random() * 60; if (night > .7) this.owl(); }
    if (this.mode === 'music') { this.t.note -= dt; if (this.t.note < 0) { this.t.note = 1.8 + Math.random() * 3.2; this.note(); } }
  }
  suspend() { this.ctx && this.ctx.suspend(); } resume() { this.ctx && this.mode !== 'off' && this.ctx.resume(); }
}
