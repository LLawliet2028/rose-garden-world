// Fireflies around the pond at dusk: one Points draw call, motion and blink entirely on the GPU.
import * as THREE from 'three';
import { WORLD, QUALITY } from './config.js';
import { groundHeight, pondField } from './world.js';
import { mulberry32 as rngf } from './noise.js';

export class Fireflies {
  constructor(scene) {
    const N = QUALITY.grassDensity >= 1 ? 140 : QUALITY.grassDensity >= .5 ? 90 : 50, r = rngf(808), P = WORLD.pond;
    const pos = new Float32Array(N * 3), ph = new Float32Array(N * 4);
    for (let i = 0; i < N; i++) {
      let x, z; do { const a = r() * 6.28, R = 3 + r() * 9; x = P.x + Math.cos(a) * R; z = P.z + Math.sin(a) * R / 1.15; } while (pondField(x, z) < .8 && r() < .8);
      pos.set([x, groundHeight(x, z) + .4 + r() * 2.2, z], i * 3); ph.set([r() * 6.28, .15 + r() * .35, r() * 6.28, .5 + r()], i * 4);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aPh', new THREE.BufferAttribute(ph, 4));
    this.u = { uTime: { value: 0 }, uVis: { value: 0 }, uPx: { value: 1 } };
    const m = new THREE.ShaderMaterial({ uniforms: this.u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      vertexShader: `attribute vec4 aPh; uniform float uTime, uPx; varying float vB;
        void main(){ vec3 p = position; float t = uTime * aPh.y;
          p += vec3(sin(t + aPh.x) * 0.9 + sin(t * 2.3 + aPh.z) * 0.3, sin(t * 1.3 + aPh.z) * 0.35, cos(t * 0.9 + aPh.x * 1.7) * 0.9 + cos(t * 2.1) * 0.3);
          float blink = smoothstep(0.55, 0.95, sin(uTime * aPh.w * 1.1 + aPh.x * 3.0) * 0.5 + 0.5); vB = 0.15 + 0.85 * blink;
          vec4 mv = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = (0.9 + 2.6 * vB) * uPx / max(0.6, -mv.z * 0.08); }`,
      fragmentShader: `uniform float uVis; varying float vB; void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float g = exp(-d * d * 4.5); gl_FragColor = vec4(vec3(0.75, 1.0, 0.45) * g * vB * uVis, g * vB * uVis); }` });
    this.pts = new THREE.Points(g, m); this.pts.frustumCulled = false; this.pts.renderOrder = 6; scene.add(this.pts);
  }
  update(time, vis, pxPerRad) { this.u.uTime.value = time; this.u.uVis.value = vis; this.u.uPx.value = Math.max(1.5, pxPerRad * .004); this.pts.visible = vis > .01; }
}
