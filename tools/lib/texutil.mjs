import { createCanvas } from '@napi-rs/canvas';
import sharp from 'sharp';
import { encodeToKTX2 } from 'ktx2-encoder';
import fs from 'fs';
export { createCanvas };
export const imageDecoder = async (buffer) => {
  const { data, info } = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data), width: info.width, height: info.height };
};
export function canvasPNG(c) { return c.toBuffer('image/png'); }
// Convert a height field (Float32Array, 0..1) to a tangent-space normal map canvas. `tile` wraps the sampling.
export function normalFromHeight(hf, W, H, strength = 2, tile = true) {
  const c = createCanvas(W, H), g = c.getContext('2d'), img = g.createImageData(W, H);
  const at = (x, y) => { if (tile) { x = (x + W) % W; y = (y + H) % H; } else { x = Math.max(0, Math.min(W - 1, x)); y = Math.max(0, Math.min(H - 1, y)); } return hf[y * W + x]; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const dx = (at(x + 1, y) - at(x - 1, y)) * strength, dy = (at(x, y + 1) - at(x, y - 1)) * strength;
    const l = Math.hypot(dx, dy, 1), o = (y * W + x) * 4;
    img.data[o] = (-dx / l * .5 + .5) * 255; img.data[o + 1] = (dy / l * .5 + .5) * 255; img.data[o + 2] = (1 / l * .5 + .5) * 255; img.data[o + 3] = 255;
  }
  g.putImageData(img, 0, 0); return c;
}
export function heightFromCanvas(c, channel = 0) {
  const W = c.width, H = c.height, d = c.getContext('2d').getImageData(0, 0, W, H).data, hf = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) hf[i] = d[i * 4 + channel] / 255; return hf;
}
export async function writeKTX2(name, canvas, opts = {}) {
  const png = canvasPNG(canvas);
  fs.mkdirSync('assets/tex', { recursive: true });
  fs.writeFileSync(`assets/tex/${name}.png`, png);      // kept only as a source/debug copy in tools/out
  const ktx = await encodeToKTX2(new Uint8Array(png), {
    isUASTC: !!opts.uastc, generateMipmap: true, isSetKTX2SRGBTransferFunc: !!opts.srgb,
    qualityLevel: opts.quality ?? 170, enableDebug: false, imageDecoder, needSupercompression: !!opts.uastc,
    isNormalMap: !!opts.normal, ...(opts.uastc ? { rdoUASTC: true, rdoUASTCQualityScalar: 1.2 } : {})
  });
  fs.writeFileSync(`assets/tex/${name}.ktx2`, ktx);
  return { name, bytes: ktx.length, size: [canvas.width, canvas.height] };
}
