// Frame-time monitor + adaptive resolution. Optional on-screen stats (?stats).
import { QUALITY } from './config.js';
export class Perf {
  constructor(renderer, el, show) {
    this.r = renderer; this.el = el; this.show = show; this.dpr = Math.min(devicePixelRatio || 1, QUALITY.maxDPR); this.max = this.dpr; this.ring = new Float32Array(90); this.i = 0; this.n = 0; this.cool = 4; this.tick = 0; this.hist = [];
    if (show) el.hidden = false;
  }
  frame(dt) {
    this.ring[this.i = (this.i + 1) % 90] = dt; this.n = Math.min(90, this.n + 1); this.cool -= dt; this.tick += dt;
    if (this.n >= 60 && this.cool < 0 && dt < .5) {
      const a = this.avg(); const fps = 1 / a;
      if (fps < 46 && this.dpr > QUALITY.minDPR) { this.setDPR(Math.max(QUALITY.minDPR, this.dpr * .88)); this.cool = 2.5; }
      else if (fps > 58 && this.dpr < this.max) { this.setDPR(Math.min(this.max, this.dpr * 1.06)); this.cool = 5; }
    }
    if (this.show && this.tick > .5) { this.tick = 0; const i = this.r.info, a = this.avg(); this.el.textContent = `${(1 / a).toFixed(0)} fps  ${(a * 1000).toFixed(1)} ms\ncalls ${i.render.calls}  tris ${(i.render.triangles / 1000).toFixed(0)}k\ngeom ${i.memory.geometries}  tex ${i.memory.textures}\ndpr ${this.dpr.toFixed(2)}`; }
  }
  avg() { let s = 0; for (let k = 0; k < this.n; k++) s += this.ring[k]; return s / Math.max(1, this.n); }
  setDPR(d) { this.dpr = d; this.r.setPixelRatio(d); this.onResize && this.onResize(); this.n = 0; }
}
