import { createCanvas } from '@napi-rs/canvas';
import sharp from 'sharp';
import { encodeToKTX2 } from 'ktx2-encoder';
const c=createCanvas(256,256), g=c.getContext('2d'); const gr=g.createLinearGradient(0,0,256,256); gr.addColorStop(0,'#f00'); gr.addColorStop(1,'#00f'); g.fillStyle=gr; g.fillRect(0,0,256,256);
const png=c.toBuffer('image/png');
const imageDecoder = async (buffer) => { const { data, info } = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); return { data: new Uint8Array(data), width: info.width, height: info.height }; };
try { const t=Date.now(); const out=await encodeToKTX2(new Uint8Array(png),{isUASTC:false,generateMipmap:true,isSetKTX2SRGBTransferFunc:true,qualityLevel:128,imageDecoder}); console.log('ok',out.length,Date.now()-t,'ms'); } catch(e){console.log('fail',e.message||e);}
