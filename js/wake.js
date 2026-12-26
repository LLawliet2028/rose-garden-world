// Skimming the loch: talons cut the surface, throwing a sheet of spray and leaving ripples that spread behind (as in the third film).
// Cheap by design: one Points draw (pooled droplets, additive, soft sprites) + one InstancedMesh of expanding rings.
import * as THREE from 'three';

const N = 420, RINGS = 28;
const rnd = (a, b) => a + Math.random() * (b - a);

export class Wake {
  constructor(scene, sky, level = 0) {
    this.sky = sky; this.t = 0; this.acc = 0; this.ringAcc = 0; this.ri = 0; this.n = level >= 2 ? 160 : N;
    const g = new THREE.BufferGeometry();
    this.P = new Float32Array(N * 3); this.V = new Float32Array(N * 3); this.life = new Float32Array(N); this.ttl = new Float32Array(N).fill(1); this.size = new Float32Array(N); this.seed = new Float32Array(N);
    this.alive = new Float32Array(N);
    g.setAttribute('position', new THREE.BufferAttribute(this.P, 3)); g.setAttribute('aLife', new THREE.BufferAttribute(this.alive, 1)); g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1)); g.setAttribute('aSeed', new THREE.BufferAttribute(this.seed, 1));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      uniforms: { uTime: { value: 0 }, uScale: { value: 600 }, uSun: { value: new THREE.Color(1, .9, .75) } },
      vertexShader: `attribute float aLife; attribute float aSize; attribute float aSeed; uniform float uScale; varying float vL; varying float vS;
        void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.); vL = aLife; vS = aSeed; gl_PointSize = aLife > 0. ? aSize * uScale / max(.5, -mv.z) * (.6 + .6 * (1. - aLife)) : 0.; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform float uTime; uniform vec3 uSun; varying float vL; varying float vS;
        void main(){ vec2 q = gl_PointCoord - .5; float r = length(q) * 2.; if (r > 1. || vL <= 0.) discard;
          float a = smoothstep(1., .15, r) * vL * vL; float fl = .55 + .45 * sin(uTime * 22. + vS * 60.);   // sun-glint flicker
          vec3 c = mix(vec3(.75, .88, 1.), uSun, .5) * (.9 + 1.3 * fl); gl_FragColor = vec4(c * a * .55, a); }`,
    });
    this.points = new THREE.Points(g, this.mat); this.points.frustumCulled = false; this.points.renderOrder = 6; scene.add(this.points);
    // ripples
    const ring = new THREE.RingGeometry(.6, 1, 40); ring.rotateX(-Math.PI / 2);
    this.ringMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      vertexShader: `attribute vec2 aAge; varying vec2 vA; varying vec2 vUv; void main(){ vA = aAge; vUv = position.xz; vec4 p = instanceMatrix * vec4(position, 1.); gl_Position = projectionMatrix * viewMatrix * modelMatrix * p; }`,
      fragmentShader: `varying vec2 vA; varying vec2 vUv; void main(){ float r = length(vUv); float a = (1. - vA.x) * (1. - vA.x) * .24 * smoothstep(.62, .86, r) * (1. - smoothstep(.9, 1., r)); if (a < .004) discard; gl_FragColor = vec4(.9, .96, 1., a); }`,
    });
    this.age = new Float32Array(RINGS * 2).fill(2); ring.setAttribute('aAge', new THREE.InstancedBufferAttribute(this.age, 2));
    this.rings = new THREE.InstancedMesh(ring, this.ringMat, RINGS); this.rings.frustumCulled = false; this.rings.renderOrder = 5; scene.add(this.rings);
    this.ringInfo = Array.from({ length: RINGS }, () => ({ t: 9, x: 0, z: 0, s: 1 })); this.m = new THREE.Matrix4(); this.m.makeScale(0, 0, 0); for (let i = 0; i < RINGS; i++) this.rings.setMatrixAt(i, this.m);
    this.next = 0;
  }
  /** feet: array of world positions of the two feet; height: feet height above the water; vel: forward velocity vector (m/s). Returns spray intensity 0..1 (for sound). */
  update(dt, active, feet, height, speed, fwd, waterY = 0) {
    this.t += dt; this.mat.uniforms.uTime.value = this.t;
    const u = this.sky.u; if (u.uSunColor) this.mat.uniforms.uSun.value.copy(u.uSunColor.value || u.uSunColor);
    const H = this.mat.uniforms.uScale; H.value = (innerHeight * Math.min(devicePixelRatio, 2)) * .5 / Math.tan(.5 * 1.05);
    const k = active ? Math.max(0, 1 - height / 2.4) : 0;               // strongest when the talons are in the water
    // droplets
    if (k > 0) {
      this.acc += dt * 420 * k * Math.min(1, speed / 14);
      while (this.acc >= 1) {
        this.acc--; const i = this.next = (this.next + 1) % this.n, f = feet[(Math.random() * feet.length) | 0], b = i * 3;
        this.P[b] = f.x + rnd(-.25, .25); this.P[b + 1] = waterY + .05; this.P[b + 2] = f.z + rnd(-.25, .25);
        const up = rnd(1.5, 4.8) * (.5 + k), side = rnd(-1, 1) * 2.2;
        this.V[b] = -fwd.x * speed * rnd(.1, .45) + -fwd.z * side; this.V[b + 1] = up; this.V[b + 2] = -fwd.z * speed * rnd(.1, .45) + fwd.x * side;
        this.ttl[i] = rnd(.7, 1.7); this.life[i] = this.ttl[i]; this.size[i] = rnd(.12, .42); this.seed[i] = Math.random();
      }
      // expanding rings behind each foot
      this.ringAcc += dt;
      if (this.ringAcc > .2) { this.ringAcc = 0; for (const f of feet.slice(0, 2)) { const r = this.ringInfo[this.ri = (this.ri + 1) % RINGS]; r.t = 0; r.x = f.x; r.z = f.z; r.s = rnd(.8, 1.3) * (.6 + k); } }
    }
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) { this.alive[i] = 0; continue; }
      const b = i * 3; this.life[i] -= dt; this.V[b + 1] -= 9.8 * dt; this.V[b] *= 1 - .6 * dt; this.V[b + 2] *= 1 - .6 * dt;
      this.P[b] += this.V[b] * dt; this.P[b + 1] += this.V[b + 1] * dt; this.P[b + 2] += this.V[b + 2] * dt;
      if (this.P[b + 1] < waterY) this.life[i] = 0; this.alive[i] = Math.max(0, this.life[i] / this.ttl[i]);
    }
    for (let i = 0; i < RINGS; i++) {
      const r = this.ringInfo[i]; r.t += dt; const a = r.t / 2.6;
      if (a >= 1) { if (this.age[i * 2] < 1) { this.age[i * 2] = 1; this.m.makeScale(0, 0, 0); this.rings.setMatrixAt(i, this.m); } continue; }
      const sc = (.5 + a * 6.5) * r.s; this.m.makeScale(sc, 1, sc); this.m.setPosition(r.x, waterY + .035, r.z); this.rings.setMatrixAt(i, this.m); this.age[i * 2] = a;
    }
    this.rings.instanceMatrix.needsUpdate = true; this.rings.geometry.attributes.aAge.needsUpdate = true;
    const g = this.points.geometry; g.attributes.position.needsUpdate = true; g.attributes.aLife.needsUpdate = true; g.attributes.aSize.needsUpdate = true; g.attributes.aSeed.needsUpdate = true;
    return k;
  }
}
