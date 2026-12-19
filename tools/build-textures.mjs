// Generates every texture the garden needs (procedurally, deterministic) and compresses them to KTX2/Basis.
import { createCanvas, normalFromHeight, heightFromCanvas, writeKTX2 } from './lib/texutil.mjs';
import { mulberry32, tfbm, tnoise, vnoise, smooth, lerp, clamp } from '../js/noise.js';
import fs from 'fs';
const TAU = Math.PI * 2;
const report = [];
const only = process.argv[2];
const job = async (name, fn) => { if (only && only !== name) return; const t = Date.now(); const r = await fn(); report.push(...[].concat(r)); console.log('✓', name, Date.now() - t, 'ms'); };

const px = (W, H, fn) => { const c = createCanvas(W, H), g = c.getContext('2d'), img = g.createImageData(W, H), d = img.data; const hf = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = (y * W + x) * 4; const r = fn(x, y, x / W, y / H); d[o] = r[0]; d[o + 1] = r[1]; d[o + 2] = r[2]; d[o + 3] = r[3] ?? 255; hf[y * W + x] = r[4] ?? 0; } g.putImageData(img, 0, 0); return { c, hf }; };
const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

// -------------------------------------------------------------------------------- petals
await job('petal', async () => {
  const W = 512, H = 512, rng = mulberry32(11);
  // v runs base (top row) -> tip (bottom row) to match the glTF UV convention of the generator
  const alb = px(W, H, (x, y, u, v) => {
    const du = u - .5;
    // radial veins fanning from the claw, slightly wavy
    const ang = Math.atan2(du, v + .02), vein = Math.pow(Math.abs(Math.sin(ang * 21 + Math.sin(v * 9 + u * 3) * .9 + vnoise(u * 8, v * 8, 3) * 1.2)), 14);
    const velvet = tnoise(x / 3.2, y / 3.2, W / 3.2, 7) * .5 + tnoise(x / 1.4, y / 1.4, W / 1.4, 9) * .5;
    const base = smooth(0, .16, v), edge = smooth(.78, 1, v);
    let c = mix3([.99, .93, .78], [.97, .93, .92], base);          // pale claw (base) fading to petal tone
    const lum = (.9 + .1 * velvet) * (1 - .08 * vein) * (1 - .05 * edge) + .035 * smooth(.9, 1, v);
    return [c[0] * lum * 255, c[1] * lum * 255, c[2] * lum * 255, 255, velvet * .5 + (1 - vein) * .5];
  });
  const nor = normalFromHeight(alb.hf, W, H, 2.4, false);
  const orm = px(W, H, (x, y, u, v) => {
    const du = u - .5, ang = Math.atan2(du, v + .02), vein = Math.pow(Math.abs(Math.sin(ang * 21 + Math.sin(v * 9 + u * 3) * .9 + vnoise(u * 8, v * 8, 3) * 1.2)), 14);
    const thick = clamp(.35 + .6 * smooth(0, .3, v) - .25 * smooth(.8, 1, v) - .15 * Math.abs(du) * 2 + .15 * vein, 0, 1);
    const rough = clamp(.46 + .22 * tnoise(x / 4, y / 4, W / 4, 2) - .1 * vein, .2, .95);
    return [(1 - .25 * vein) * 255, rough * 255, thick * 255];
  });
  return [await writeKTX2('petal_albedo', alb.c, { srgb: true, quality: 190 }), await writeKTX2('petal_normal', nor, { uastc: true, normal: true }), await writeKTX2('petal_orm', orm.c, { uastc: true })];
});

// -------------------------------------------------------------------------------- leaf spray (rose, pinnate, serrated)
function drawLeaflet(g, x0, y0, len, wid, ang, rng, hue) {
  g.save(); g.translate(x0, y0); g.rotate(ang);
  const N = 44, teeth = 13;
  g.beginPath(); const top = [], bot = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N, w = wid * Math.pow(Math.sin(Math.PI * Math.pow(t, .78)), .78) * .5;
    const saw = 1 + .13 * (((t * teeth) % 1) < .5 ? ((t * teeth) % 1) * 2 : 2 - ((t * teeth) % 1) * 2) * smooth(.04, .2, t) * (1 - smooth(.94, 1, t));
    top.push([t * len, -w * saw]); bot.push([t * len, w * saw * (1 + .04 * Math.sin(t * 7))]);
  }
  g.moveTo(top[0][0], 0); for (const p of top) g.lineTo(p[0], p[1]); for (let i = N; i >= 0; i--) g.lineTo(bot[i][0], bot[i][1]); g.closePath();
  const gr = g.createLinearGradient(0, -wid / 2, 0, wid / 2); gr.addColorStop(0, `hsl(${hue},48%,${24 + rng() * 4}%)`); gr.addColorStop(.5, `hsl(${hue + 3},50%,${31 + rng() * 5}%)`); gr.addColorStop(1, `hsl(${hue - 2},46%,${22 + rng() * 4}%)`);
  g.fillStyle = gr; g.fill();
  g.save(); g.clip();
  // red-tinged margin (new growth), then veins
  g.lineWidth = 3.2; g.strokeStyle = 'rgba(110,38,34,.35)'; g.stroke();
  g.lineCap = 'round'; g.strokeStyle = 'rgba(205,225,150,.55)'; g.lineWidth = 2.6; g.beginPath(); g.moveTo(0, 0); g.lineTo(len * .96, 0); g.stroke();
  g.strokeStyle = 'rgba(190,215,140,.3)'; g.lineWidth = 1.1;
  for (let i = 1; i < 11; i++) { const t = i / 11; for (const s of [-1, 1]) { g.beginPath(); g.moveTo(t * len, 0); g.quadraticCurveTo(t * len + len * .06, s * wid * .18, (t + .13) * len, s * wid * (.42 - .08 * t) * Math.sin(Math.PI * Math.min(1, t + .13)) ); g.stroke(); } }
  // soft specular sheen
  const sh = g.createLinearGradient(0, -wid * .5, 0, wid * .5); sh.addColorStop(0, 'rgba(255,255,255,0)'); sh.addColorStop(.35, 'rgba(255,255,230,.10)'); sh.addColorStop(.6, 'rgba(255,255,255,0)'); g.fillStyle = sh; g.fillRect(0, -wid, len, wid * 2);
  g.restore(); g.restore();
}
await job('leaf', async () => {
  const W = 1024, H = 768, c = createCanvas(W, H), g = c.getContext('2d'), rng = mulberry32(42);
  g.clearRect(0, 0, W, H);
  // petiole / rachis along +X
  g.strokeStyle = '#4b5a2a'; g.lineWidth = 7; g.lineCap = 'round'; g.beginPath(); g.moveTo(8, H / 2); g.quadraticCurveTo(W * .35, H / 2 + 4, W * .64, H / 2); g.stroke();
  const mid = H / 2;
  // two lateral pairs + terminal leaflet
  const L = [[.22, 1, .62, 1.0], [.22, -1, .62, 1.0], [.46, 1, .56, .98], [.46, -1, .56, .98]];
  for (const [t, s, sc, sz] of L) { const x = W * t, y = mid + s * 3; drawLeaflet(g, x, y, 300 * sz, 170 * sz, s * (-.62 + t * .1), rng, 96 + rng() * 6); }
  drawLeaflet(g, W * .64 - 6, mid, 390, 230, 0, rng, 98);
  // stipules near base
  g.fillStyle = '#4f6a2e'; g.beginPath(); g.moveTo(14, mid); g.quadraticCurveTo(70, mid - 54, 150, mid - 40); g.quadraticCurveTo(90, mid - 8, 14, mid); g.fill();
  const hf = new Float32Array(W * H); const d = g.getImageData(0, 0, W, H).data; for (let i = 0; i < W * H; i++) hf[i] = (d[i * 4 + 1] * .6 + d[i * 4] * .2) / 255 * (d[i * 4 + 3] / 255);
  const n = normalFromHeight(hf, W, H, 1.6, false);
  // alpha for normal map kept opaque; albedo carries cutout
  return [await writeKTX2('leaf_albedo', c, { uastc: true, srgb: true }), await writeKTX2('leaf_normal', n, { uastc: true, normal: true })];
});

// -------------------------------------------------------------------------------- foliage clusters (trees, hedges)
function lobedLeaf(g, x, y, s, ang, col, lobes) {
  g.save(); g.translate(x, y); g.rotate(ang); g.fillStyle = col; g.beginPath();
  const N = 28; for (let i = 0; i <= N; i++) { const t = i / N * TAU, r = s * (.55 + .45 * Math.abs(Math.sin(t * .5))) * (1 + (lobes ? .22 * Math.sin(t * lobes) : 0)); const px = Math.cos(t) * r * 1.0, py = Math.sin(t) * r * .62; i ? g.lineTo(px, py) : g.moveTo(px, py); }
  g.closePath(); g.fill();
  g.strokeStyle = 'rgba(210,230,150,.35)'; g.lineWidth = Math.max(.6, s * .05); g.beginPath(); g.moveTo(-s * .7, 0); g.lineTo(s * .8, 0); g.stroke(); g.restore();
}
await job('foliage', async () => {
  const mk = async (name, W, spec) => {
    const c = createCanvas(W, W), g = c.getContext('2d'), rng = mulberry32(spec.seed);
    // twigs
    g.strokeStyle = '#3a2f22'; g.lineWidth = W / 140; g.lineCap = 'round';
    for (let k = 0; k < 7; k++) { const a = rng() * TAU, r = W * (.18 + rng() * .22); g.beginPath(); g.moveTo(W / 2, W / 2); g.quadraticCurveTo(W / 2 + Math.cos(a) * r * .5, W / 2 + Math.sin(a) * r * .5 + 6, W / 2 + Math.cos(a) * r, W / 2 + Math.sin(a) * r); g.stroke(); }
    const n = spec.n;
    for (let i = 0; i < n; i++) {
      const a = rng() * TAU, rr = Math.pow(rng(), .65) * W * .43, x = W / 2 + Math.cos(a) * rr, y = W / 2 + Math.sin(a) * rr * .92;
      const hue = spec.hue + (rng() - .5) * 18, l = spec.l + (rng() - .5) * 12 + (y < W / 2 ? 4 : -3);
      if (spec.needle) { g.strokeStyle = `hsl(${hue},38%,${l}%)`; g.lineWidth = W / 190; const L = W * (.04 + rng() * .035), aa = a + (rng() - .5) * 1.6; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(aa) * L, y + Math.sin(aa) * L); g.stroke(); }
      else lobedLeaf(g, x, y, W * (spec.size + rng() * .012), rng() * TAU, `hsl(${hue},${spec.sat}%,${l}%)`, spec.lobes);
    }
    // soft alpha falloff at the cluster boundary
    g.globalCompositeOperation = 'destination-in'; const m = g.createRadialGradient(W / 2, W / 2, W * .22, W / 2, W / 2, W * .5); m.addColorStop(0, 'rgba(0,0,0,1)'); m.addColorStop(.8, 'rgba(0,0,0,.9)'); m.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = m; g.fillRect(0, 0, W, W);
    return writeKTX2(name, c, { uastc: true, srgb: true, quality: 160 });
  };
  return [await mk('foliage_broad', 1024, { seed: 5, n: 620, hue: 96, sat: 42, l: 27, size: .03, lobes: 5 }), await mk('foliage_needle', 512, { seed: 8, n: 1400, hue: 128, l: 19, needle: true })];
});

// -------------------------------------------------------------------------------- bark
await job('bark', async () => {
  const W = 512;
  const mk = async (name, fn) => {
    const a = px(W, W, fn); const n = normalFromHeight(a.hf, W, W, 3.2, true);
    return [await writeKTX2(name + '_albedo', a.c, { srgb: true, quality: 180 }), await writeKTX2(name + '_normal', n, { uastc: true, normal: true })];
  };
  const oak = await mk('bark_oak', (x, y) => {
    const u = x / W * 6, v = y / W * 1.2; const ridge = tfbm(u + tfbm(u * .5, v * 3, 3, 2, 1) * 1.4, v * 5, 6, 4, 3), crack = Math.pow(1 - Math.abs(ridge - .5) * 2, 3);
    const t = clamp(ridge * 1.1, 0, 1); const c = mix3([.12, .095, .075], [.4, .335, .28], t); const lich = tfbm(u * 2, v * 3, 12, 3, 9) > .7 ? .06 : 0;
    return [(c[0] + lich * .5) * 255, (c[1] + lich * .65) * 255, (c[2] + lich * .25) * 255, 255, t];
  });
  const birch = await mk('bark_birch', (x, y) => {
    const u = x / W * 4, v = y / W * 2; const f = tfbm(u, v * 3, 4, 3, 2); const mark = Math.pow(smooth(.56, .74, tfbm(u * 2, v * 9, 8, 3, 5)), 1.5) * (Math.abs(Math.sin(v * 3 + f * 5)) > .4 ? 1 : .35);
    const c = mix3([.83, .81, .76], [.08, .07, .065], mark); const tone = .93 + .1 * tfbm(u * 6, v * 20, 24, 3, 8);
    return [c[0] * tone * 255, c[1] * tone * 255, c[2] * tone * 255, 255, .5 + mark * -.35 + .08 * f];
  });
  return [...oak, ...birch];
});

// -------------------------------------------------------------------------------- ground
await job('ground', async () => {
  const W = 512, out = [];
  const stroke = (g, rng, n, f) => { for (let i = 0; i < n; i++) { const x = rng() * W, y = rng() * W; for (const ox of [-W, 0, W]) for (const oy of [-W, 0, W]) { if (x + ox < -30 || x + ox > W + 30 || y + oy < -30 || y + oy > W + 30) continue; f(g, x + ox, y + oy); } } };
  const grass = (() => {
    const rng = mulberry32(3), c = createCanvas(W, W), g = c.getContext('2d');
    const base = px(W, W, (x, y) => { const n = tfbm(x / 64, y / 64, 8, 4, 1), m = tfbm(x / 12, y / 12, 42, 3, 4); const c = mix3([.1, .21, .07], [.28, .42, .13], n * .7 + m * .3); return [c[0] * 255, c[1] * 255, c[2] * 255]; });
    g.drawImage(base.c, 0, 0); g.lineCap = 'round';
    stroke(g, rng, 9000, (g, x, y) => { const h = 6 + rng() * 14, a = -Math.PI / 2 + (rng() - .5) * .9; const l = 20 + rng() * 22, hue = 82 + rng() * 26; g.strokeStyle = `hsla(${hue},52%,${l}%,.55)`; g.lineWidth = .8 + rng() * 1.1; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + Math.cos(a) * h * .5, y + Math.sin(a) * h * .6, x + Math.cos(a) * h + (rng() - .5) * 5, y + Math.sin(a) * h); g.stroke(); });
    return c;
  })();
  const soil = px(W, W, (x, y) => { const n = tfbm(x / 40, y / 40, 12, 4, 6), g1 = tfbm(x / 5, y / 5, 100, 3, 8), clod = Math.pow(tfbm(x / 14, y / 14, 36, 3, 4), 2); const c = mix3([.09, .06, .045], [.31, .22, .15], n * .6 + g1 * .3 + clod * .3); return [c[0] * 255, c[1] * 255, c[2] * 255, 255, n * .6 + g1 * .4]; });
  const gravel = (() => {
    const rng = mulberry32(5), c = createCanvas(W, W), g = c.getContext('2d'); g.fillStyle = '#6c5f50'; g.fillRect(0, 0, W, W);
    const hf = new Float32Array(W * W);
    stroke(g, rng, 3200, (g, x, y) => { const r = 2 + rng() * 5.5, tone = 105 + rng() * 85; g.fillStyle = `rgb(${tone},${tone * .93},${tone * .82})`; g.beginPath(); g.ellipse(x, y, r, r * (.65 + rng() * .3), rng() * 3, 0, TAU); g.fill(); g.strokeStyle = 'rgba(30,24,18,.5)'; g.lineWidth = .8; g.stroke(); });
    return c;
  })();
  const moss = px(W, W, (x, y) => { const n = tfbm(x / 20, y / 20, 25, 4, 12), f = tfbm(x / 3, y / 3, 170, 2, 13); const c = mix3([.1, .19, .07], [.34, .5, .16], n * .65 + f * .35); return [c[0] * 255, c[1] * 255, c[2] * 255]; });
  // shared fine detail normal for all ground layers (height blends soil/gravel/grass detail)
  const detail = px(W, W, (x, y) => { const h = tfbm(x / 8, y / 8, 64, 4, 21) * .7 + tfbm(x / 2.5, y / 2.5, 200, 2, 22) * .3; return [h * 255, h * 255, h * 255, 255, h]; });
  out.push(await writeKTX2('ground_grass', grass, { srgb: true, quality: 190 }));
  out.push(await writeKTX2('ground_soil', soil.c, { srgb: true, quality: 190 }));
  out.push(await writeKTX2('ground_gravel', gravel, { srgb: true, quality: 190 }));
  out.push(await writeKTX2('ground_moss', moss.c, { srgb: true, quality: 190 }));
  out.push(await writeKTX2('ground_detail_normal', normalFromHeight(detail.hf, W, W, 2.0, true), { uastc: true, normal: true }));
  // limestone flagstone / rock surface
  const stone = px(W, W, (x, y) => { const n = tfbm(x / 50, y / 50, 10, 4, 31), s = tfbm(x / 6, y / 6, 85, 3, 32), pit = tnoise(x / 3, y / 3, 170, 33) > .83 ? .4 : 0, st = tfbm(x / 120, y / 18, 4, 3, 34); const c = mix3([.42, .38, .33], [.66, .6, .52], n * .5 + s * .35 + st * .25); const k = 1 - pit * .45; return [c[0] * k * 255, c[1] * k * 255, c[2] * k * 255, 255, n * .5 + s * .4 - pit]; });
  out.push(await writeKTX2('stone_albedo', stone.c, { srgb: true, quality: 190 }));
  out.push(await writeKTX2('stone_normal', normalFromHeight(stone.hf, W, W, 3.0, true), { uastc: true, normal: true }));
  // painted/weathered timber for the bench
  const wood = px(W, W, (x, y) => { const u = x / W, v = y / W; const grain = tfbm(u * 3, v * 40, 3, 3, 41), ring = Math.sin((tfbm(u * 2, v * 6, 2, 3, 42) * 9 + v * 3) * 2.2) * .5 + .5; const c = mix3([.22, .13, .075], [.46, .31, .19], grain * .55 + ring * .45); const crack = tnoise(u * 8, v * 90, 8, 47) > .93 ? .5 : 1; return [c[0] * crack * 255, c[1] * crack * 255, c[2] * crack * 255, 255, grain * .6 + ring * .3]; });
  out.push(await writeKTX2('wood_albedo', wood.c, { srgb: true, quality: 190 }), await writeKTX2('wood_normal', normalFromHeight(wood.hf, W, W, 2.4, true), { uastc: true, normal: true }));
  // water ripples (tileable)
  const wh = px(W, W, (x, y) => { const h = tfbm(x / 64, y / 64, 8, 5, 51) * .65 + tfbm(x / 18, y / 18, 28, 3, 52) * .35; return [h * 255, h * 255, h * 255, 255, h]; });
  out.push(await writeKTX2('water_normal', normalFromHeight(wh.hf, W, W, 5.5, true), { uastc: true, normal: true }));
  return out;
});

// -------------------------------------------------------------------------------- undergrowth atlas (2048x1024: 4x2 cells of 512)
await job('undergrowth', async () => {
  const CW = 512, c = createCanvas(CW * 4, CW * 2), g = c.getContext('2d'), rng = mulberry32(77);
  g.lineCap = 'round';
  const blade = (x0, y0, h, lean, w, hue, l0) => { const x1 = x0 + lean, gr = g.createLinearGradient(0, y0, 0, y0 - h); gr.addColorStop(0, `hsl(${hue},40%,${l0 - 8}%)`); gr.addColorStop(1, `hsl(${hue + 8},50%,${l0 + 12}%)`); g.fillStyle = gr; g.beginPath(); g.moveTo(x0 - w, y0); g.quadraticCurveTo(x0 + lean * .1 - w * .6, y0 - h * .55, x1, y0 - h); g.quadraticCurveTo(x0 + lean * .1 + w * .6, y0 - h * .55, x0 + w, y0); g.closePath(); g.fill(); };
  const cell = (i, f) => { g.save(); g.translate((i % 4) * CW, Math.floor(i / 4) * CW); g.beginPath(); g.rect(0, 0, CW, CW); g.clip(); f(); g.restore(); };
  cell(0, () => { for (let i = 0; i < 70; i++) { const x = CW / 2 + (rng() - .5) * CW * .8; blade(x, CW - 4, CW * (.45 + rng() * .5) * (1 - Math.abs(x - CW / 2) / CW * .6), (rng() - .5) * 120, 3 + rng() * 3, 86 + rng() * 22, 28 + rng() * 10); } });
  cell(1, () => { for (let i = 0; i < 55; i++) { const x = CW / 2 + (rng() - .5) * CW * .75; blade(x, CW - 4, CW * (.3 + rng() * .45), (rng() - .5) * 100, 3 + rng() * 2.5, 84 + rng() * 25, 30 + rng() * 9); }
    for (let i = 0; i < 9; i++) { const x = CW * (.15 + rng() * .7), y = CW * (.28 + rng() * .5), r = 9 + rng() * 6; g.strokeStyle = '#4d6a2c'; g.lineWidth = 2; g.beginPath(); g.moveTo(x, CW - 4); g.lineTo(x, y); g.stroke(); g.fillStyle = '#f6f2e6'; for (let p = 0; p < 12; p++) { g.beginPath(); g.ellipse(x + Math.cos(p / 12 * TAU) * r, y + Math.sin(p / 12 * TAU) * r, r * .6, r * .2, p / 12 * TAU, 0, TAU); g.fill(); } g.fillStyle = '#e2b32a'; g.beginPath(); g.arc(x, y, r * .38, 0, TAU); g.fill(); } });
  cell(2, () => { for (let k = 0; k < 15; k++) { const x0 = CW / 2 + (rng() - .5) * CW * .6, top = CW * (.1 + rng() * .25), lean = (x0 - CW / 2) * .5 + (rng() - .5) * 30; g.strokeStyle = `hsl(${100 + rng() * 15},28%,${34 + rng() * 8}%)`; g.lineWidth = 2.5; g.beginPath(); g.moveTo(x0, CW - 4); g.quadraticCurveTo(x0 + lean * .3, CW * .6, x0 + lean, top + CW * .22); g.stroke();
    for (let f = 0; f < 34; f++) { const t = f / 34, x = x0 + lean * (.85 + .15 * t), y = top + CW * .22 * (1 - t) ; g.fillStyle = `hsl(${262 + rng() * 22},${38 + rng() * 25}%,${38 + rng() * 22}%)`; g.beginPath(); g.ellipse(x + (rng() - .5) * 9, y + (rng() - .5) * 6, 4.2, 6.2, rng() * 3, 0, TAU); g.fill(); } }
    for (let i = 0; i < 50; i++) blade(CW / 2 + (rng() - .5) * CW * .7, CW - 4, CW * (.18 + rng() * .3), (rng() - .5) * 60, 2.5, 108, 36); });
  cell(3, () => { for (let k = 0; k < 11; k++) { const a = -Math.PI / 2 + (k - 5) * .27 + (rng() - .5) * .1, L = CW * (.55 + rng() * .35); const ox = CW / 2, oy = CW - 4; g.strokeStyle = '#3d5a24'; g.lineWidth = 3; g.beginPath(); g.moveTo(ox, oy); const ex = ox + Math.cos(a) * L, ey = oy + Math.sin(a) * L * .95 + L * .25 * Math.abs(Math.cos(a)); g.quadraticCurveTo(ox + Math.cos(a) * L * .55, oy + Math.sin(a) * L * .75 - 16, ex, ey); g.stroke();
    for (let q = 0; q < 24; q++) { const t = .12 + q / 24 * .85, bx = ox + (ex - ox) * t, by = oy + (ey - oy) * t - Math.sin(t * Math.PI) * 18, ll = (1 - t * .75) * CW * .09, pa = a + Math.PI / 2; for (const s of [-1, 1]) { g.fillStyle = `hsl(${100 + rng() * 14},44%,${24 + t * 12}%)`; g.beginPath(); g.ellipse(bx + Math.cos(pa) * s * ll * .5, by + Math.sin(pa) * s * ll * .5, ll * .55, ll * .16, pa * (s > 0 ? 1 : 1) + (s > 0 ? .3 : -.3), 0, TAU); g.fill(); } } } });
  cell(4, () => { for (let i = 0; i < 28; i++) { const x = CW / 2 + (rng() - .5) * CW * .7; blade(x, CW - 4, CW * (.55 + rng() * .42), (rng() - .5) * 50, 4 + rng() * 2.5, 70 + rng() * 22, 30 + rng() * 8); } for (let i = 0; i < 6; i++) { const x = CW / 2 + (rng() - .5) * CW * .5, h = CW * (.6 + rng() * .3); g.strokeStyle = '#5a4128'; g.lineWidth = 8; g.beginPath(); g.moveTo(x, CW - 4); g.lineTo(x + (rng() - .5) * 20, CW - h); g.stroke(); g.fillStyle = '#4a3220'; g.beginPath(); g.ellipse(x + (rng() - .5) * 20, CW - h - 12, 8, 26, 0, 0, TAU); g.fill(); } });
  cell(5, () => { for (let i = 0; i < 40; i++) { const x = CW / 2 + (rng() - .5) * CW * .6; blade(x, CW - 4, CW * (.4 + rng() * .35), (rng() - .5) * 150, 2.6, 62 + rng() * 14, 52 + rng() * 10); } for (let k = 0; k < 7; k++) { const x0 = CW / 2 + (rng() - .5) * CW * .4, tx = x0 + (rng() - .5) * 100, ty = CW * (.12 + rng() * .2); g.strokeStyle = '#b9a876'; g.lineWidth = 2; g.beginPath(); g.moveTo(x0, CW - 4); g.quadraticCurveTo(x0, CW * .4, tx, ty); g.stroke(); const pl = g.createRadialGradient(tx, ty, 2, tx, ty, 54); pl.addColorStop(0, 'rgba(238,224,190,.9)'); pl.addColorStop(1, 'rgba(238,224,190,0)'); g.fillStyle = pl; g.beginPath(); g.ellipse(tx, ty, 18, 56, (tx - x0) * .006, 0, TAU); g.fill(); } });
  cell(6, () => { for (let k = 0; k < 4; k++) { const x0 = CW * (.25 + k * .17) + (rng() - .5) * 20, top = CW * (.06 + rng() * .1); g.strokeStyle = '#51702f'; g.lineWidth = 6; g.beginPath(); g.moveTo(x0, CW - 4); g.lineTo(x0 + (rng() - .5) * 14, top); g.stroke();
    for (let f = 0; f < 17; f++) { const t = f / 17, y = top + (CW - top - 70) * t, sz = 21 - 10 * t; for (const s of [-1, 1]) { g.fillStyle = `hsl(${316 + rng() * 14},${40 + rng() * 22}%,${64 - t * 14}%)`; g.beginPath(); g.ellipse(x0 + s * (sz * .6) , y, sz * .55, sz * .85, s * .4, 0, TAU); g.fill(); g.fillStyle = 'rgba(100,30,70,.5)'; g.beginPath(); g.arc(x0 + s * sz * .6, y + sz * .15, sz * .13, 0, TAU); g.fill(); } }
    for (let l = 0; l < 4; l++) { g.fillStyle = '#486a2a'; g.beginPath(); g.ellipse(x0 + (l % 2 ? 24 : -24), CW - 28 - l * 8, 28, 9, (l % 2 ? .5 : -.5), 0, TAU); g.fill(); } } });
  cell(7, () => { for (let i = 0; i < 38; i++) { const x = CW * (.12 + rng() * .76), y = CW * (.1 + rng() * .8), s = 26 + rng() * 22, a = rng() * TAU; g.save(); g.translate(x, y); g.rotate(a); g.fillStyle = `hsl(${104 + rng() * 14},${40 + rng() * 12}%,${14 + rng() * 12}%)`; g.beginPath(); g.moveTo(0, -s); g.quadraticCurveTo(s * .9, -s * .2, s * .6, s * .5); g.lineTo(0, s * .9); g.lineTo(-s * .6, s * .5); g.quadraticCurveTo(-s * .9, -s * .2, 0, -s); g.fill(); g.strokeStyle = 'rgba(200,220,140,.35)'; g.lineWidth = 1; g.beginPath(); g.moveTo(0, -s * .9); g.lineTo(0, s * .8); g.stroke(); g.restore(); } });
  return [await writeKTX2('undergrowth', c, { uastc: true, srgb: true, quality: 150 })];
});

// -------------------------------------------------------------------------------- lily pads
await job('lily', async () => {
  const W = 256, c = createCanvas(W, W), g = c.getContext('2d'); const cx = W / 2;
  g.fillStyle = '#2f5a2a'; g.beginPath(); g.moveTo(cx, cx); g.arc(cx, cx, W * .46, .35, TAU - .05); g.closePath(); g.fill();
  const gr = g.createRadialGradient(cx - 18, cx - 18, 6, cx, cx, W * .46); gr.addColorStop(0, 'rgba(120,170,80,.55)'); gr.addColorStop(1, 'rgba(10,40,20,.25)'); g.fillStyle = gr; g.fill();
  g.strokeStyle = 'rgba(190,220,140,.4)'; g.lineWidth = 1.2; for (let i = 0; i < 18; i++) { const a = .35 + i / 18 * (TAU - .4); g.beginPath(); g.moveTo(cx, cx); g.lineTo(cx + Math.cos(a) * W * .44, cx + Math.sin(a) * W * .44); g.stroke(); }
  return [await writeKTX2('lily', c, { uastc: true, srgb: true })];
});

fs.writeFileSync('tools/out-textures.json', JSON.stringify(report, null, 1));
console.log(report.map(r => `${r.name.padEnd(22)} ${r.size.join('x').padEnd(10)} ${(r.bytes / 1024).toFixed(0)} KB`).join('\n'));
