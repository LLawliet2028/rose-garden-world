// Low-sun light shafts: 18 soft beams that run along the sun's real direction through the trees. One draw call, no textures.
// Each beam is an axis-aligned billboard (it rotates about the light direction to face the viewer), fades near the camera and
// toward its far end, and is strongest when you look toward the sun. Amount follows golden hour and is zero at night.
import * as THREE from 'three';
import { pathAt, pathLen, groundHeight } from './world.js';
import { mulberry32 } from './noise.js';

export class SunRays {
  constructor(scene, count = 18) {
    const r = mulberry32(2024), g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12), 3));
    g.setAttribute('aCorner', new THREE.BufferAttribute(new Float32Array([-1, 0, 1, 0, -1, 1, 1, 1]), 2)); g.setIndex([0, 1, 2, 1, 3, 2]);
    const ip = new Float32Array(count * 3), is = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const s = (i + r()) / count * pathLen, p = pathAt(s), side = (r() - .5) * 16, off = (r() - .5) * 14;
      const x = p.x + side, z = p.z + off, y = groundHeight(x, z) + 5.5 + r() * 4;
      ip.set([x, y, z], i * 3); is.set([1.1 + r() * 1.7, 16 + r() * 10, r()], i * 3);
    }
    g.setAttribute('iPos', new THREE.InstancedBufferAttribute(ip, 3)); g.setAttribute('iSz', new THREE.InstancedBufferAttribute(is, 3)); g.instanceCount = count;
    this.u = { uLight: { value: new THREE.Vector3(0, -1, 0) }, uAmt: { value: 0 }, uCol: { value: new THREE.Color(1, .72, .45) }, uTime: { value: 0 } };
    const m = new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
      vertexShader: `attribute vec2 aCorner; attribute vec3 iPos; attribute vec3 iSz; uniform vec3 uLight; varying vec2 vC; varying float vD, vS;
        void main(){ vec3 p0 = iPos + uLight * iSz.y * aCorner.y; vec3 toCam = cameraPosition - p0; vec3 side = normalize(cross(uLight, toCam));
          vec3 wp = p0 + side * aCorner.x * iSz.x * (0.55 + 0.9 * aCorner.y); vC = aCorner; vD = length(toCam); vS = iSz.z; gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0); }`,
      fragmentShader: `uniform float uAmt, uTime; uniform vec3 uCol; varying vec2 vC; varying float vD, vS;
        void main(){ float across = pow(1.0 - smoothstep(0.0, 1.0, abs(vC.x)), 1.6);
          float along = smoothstep(0.0, 0.18, vC.y) * (1.0 - smoothstep(0.5, 1.0, vC.y));
          float flick = 0.7 + 0.3 * sin(vC.y * 8.0 + vS * 40.0 + uTime * 0.15) * sin(vC.y * 3.0 - vS * 17.0 + uTime * 0.07);
          float dist = smoothstep(3.5, 12.0, vD) * (1.0 - smoothstep(45.0, 80.0, vD));
          float a = across * along * flick * dist * uAmt; gl_FragColor = vec4(uCol * a, a); }`
    });
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 5; scene.add(this.mesh);
    this.fw = new THREE.Vector3();
  }
  update(time, camera, sunDirToward, sunColor, golden) {
    this.u.uLight.value.copy(sunDirToward).negate(); this.u.uTime.value = time; this.u.uCol.value.copy(sunColor).lerp(new THREE.Color(1, .7, .42), .5);
    camera.getWorldDirection(this.fw); const facing = Math.max(0, this.fw.dot(sunDirToward));
    this.u.uAmt.value = golden * (.28 + .72 * Math.pow(facing, 1.2)) * .1;
    this.mesh.visible = this.u.uAmt.value > .002;
  }
}
