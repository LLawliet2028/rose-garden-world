// Shared uniforms and material factories. All wind runs on the GPU from two shared uniforms.
import * as THREE from 'three';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { QUALITY, REDUCED_MOTION } from './config.js';

export const shared = {
  uTime: { value: 0 }, uWind: { value: REDUCED_MOTION ? .25 : 1 }, uTrans: { value: 1 }, uNight: { value: 0 },
};

let ktx = null, loaderRenderer = null;
export function initTextureLoader(renderer) {
  loaderRenderer = renderer;
  ktx = new KTX2Loader().setTranscoderPath('vendor/three/examples/jsm/libs/basis/').detectSupport(renderer);
  return ktx;
}
export const getKTX = () => ktx;
export function disposeTextureLoader() { if (ktx) { ktx.dispose(); ktx = null; } }
const cache = new Map();
export async function tex(name, { srgb = false, repeat = true, aniso = QUALITY.texAniso } = {}) {
  const k = name + srgb; if (cache.has(k)) return cache.get(k);
  const p = ktx.loadAsync(`assets/tex/${name}.ktx2`).then(t => {
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = aniso;
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping; t.needsUpdate = true; return t;
  });
  cache.set(k, p); return p;
}

// ---------------------------------------------------------------- wind
// h: GLSL expression for 0..1 bend weight. amp: metres of sway at weight 1. flutter: small high-frequency leaf motion.
export function addWind(mat, { h = 'clamp(position.y * 0.6, 0.0, 1.0)', amp = .05, flutter = .01, key = '' } = {}) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev && prev(sh, r);
    sh.uniforms.uTime = shared.uTime; sh.uniforms.uWind = shared.uWind;
    sh.vertexShader = 'uniform float uTime; uniform float uWind;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      {
        vec3 wp0 = modelMatrix[3].xyz;
        #ifdef USE_INSTANCING
          wp0 = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
        #endif
        float ph = wp0.x * 0.31 + wp0.z * 0.23;
        float gust = uWind * (0.55 + 0.45 * sin(uTime * 0.31 + ph * 0.17) + 0.25 * sin(uTime * 0.83 + ph * 0.41));
        float hw = ${h}; hw *= hw;
        transformed.x += (sin(uTime * 1.35 + ph) + 0.5 * sin(uTime * 2.3 + ph * 1.7)) * ${amp.toFixed(4)} * gust * hw;
        transformed.z += (cos(uTime * 1.1 + ph * 1.3)) * ${amp.toFixed(4)} * 0.7 * gust * hw;
        transformed += normal * sin(uTime * 6.2 + ph * 3.0 + position.x * 9.0 + position.y * 7.0) * ${flutter.toFixed(4)} * gust * hw;
      }`);
  };
  mat.customProgramCacheKey = () => 'wind' + key + amp + flutter + h;
  return mat;
}

// ---------------------------------------------------------------- translucency (cheap thin-surface backlighting)
function addTranslucency(sh, { power = 3, distort = .35, scale = 1, thickExpr = '0.45' } = {}) {
  sh.uniforms.uTrans = shared.uTrans;
  sh.fragmentShader = 'uniform float uTrans;\n' + sh.fragmentShader.replace('#include <opaque_fragment>', `
    #if NUM_DIR_LIGHTS > 0
    {
      vec3 Lw = directionalLights[0].direction;
      vec3 Vv = normalize(vViewPosition);
      float thick = ${thickExpr};
      vec3 Lt = Lw + normal * ${distort.toFixed(3)};
      float back = pow(clamp(dot(Vv, -Lt), 0.0, 1.0), ${power.toFixed(2)});
      vec3 tc = diffuseColor.rgb * mix(vec3(1.0), diffuseColor.rgb * 1.8, 0.5);
      reflectedLight.directDiffuse += tc * directionalLights[0].color * back * (1.0 - thick * 0.6) * ${scale.toFixed(2)} * uTrans * 0.9;
      #ifdef PETAL_GLOW
      {
        // deeper, more saturated colour where thin petals let the sun through, plus soft wrap light and a warm backlit rim
        vec3 sss = pow(diffuseColor.rgb, vec3(1.65)) * 2.4;
        float nl = dot(normal, -Lw);
        float wrap = max(0.0, (nl + 0.5) / 1.5) - max(0.0, nl);
        float rim = pow(1.0 - clamp(abs(dot(normal, Vv)), 0.0, 1.0), 2.6) * clamp(dot(Vv, -Lw) * 0.8 + 0.35, 0.0, 1.0);
        reflectedLight.directDiffuse += sss * directionalLights[0].color * (back * 0.9 * (1.0 - thick * 0.5) + wrap * 0.55) * uTrans;
        reflectedLight.directDiffuse += mix(diffuseColor.rgb, vec3(1.0, 0.78, 0.55), 0.45) * directionalLights[0].color * rim * 0.55 * uTrans;
      }
      #endif
    }
    #endif
    #include <opaque_fragment>`);
}

// ---------------------------------------------------------------- materials
export function makePetalMaterial(t) {
  const m = new THREE.MeshPhysicalMaterial({
    map: t.base, normalMap: t.normal, normalScale: new THREE.Vector2(.9, .9), roughnessMap: t.orm, aoMap: t.orm, roughness: 1, metalness: 0,
    vertexColors: true, side: THREE.DoubleSide, sheen: .55, sheenRoughness: .55, sheenColor: new THREE.Color(0xffd0d8), envMapIntensity: .9,
  });
  m.onBeforeCompile = sh => {
    // keep sepals/hip green: instance colour only tints the petals
    sh.vertexShader = sh.vertexShader.replace('#include <color_vertex>', `#include <color_vertex>
      #ifdef USE_COLOR
        if (color.g > color.r * 1.25) vColor.rgb = color.rgb;
      #endif`);
    sh.fragmentShader = '#define PETAL_GLOW\n' + sh.fragmentShader;
    addTranslucency(sh, { power: 2.6, distort: .4, scale: 1.25, thickExpr: 'texture2D(roughnessMap, vRoughnessMapUv).b' });
  };
  m.customProgramCacheKey = () => 'petal';
  return m;
}
export function makeLeafMaterial(t, { vertexColors = true, alphaToCoverage = QUALITY.msaa, windH = 'clamp(position.y * 0.7, 0.0, 1.0)', amp = .035, tintGreen = 1 } = {}) {
  const m = new THREE.MeshStandardMaterial({ map: t.base, normalMap: t.normal, alphaTest: .5, alphaToCoverage, side: THREE.DoubleSide, roughness: .55, metalness: 0, vertexColors, envMapIntensity: .8 });
  m.normalScale = new THREE.Vector2(.8, .8);
  addWind(m, { h: windH, amp, flutter: .006, key: 'leaf' }); const w = m.onBeforeCompile; m.onBeforeCompile = (sh, r) => { w(sh, r); addTranslucency(sh, { power: 2.2, distort: .3, scale: .85, thickExpr: '0.35' }); };
  m.customProgramCacheKey = () => 'leaf' + windH + amp;
  return m;
}
export function makeFoliageMaterial(base, { amp = .06, h = 'clamp(position.y * 0.15, 0.0, 1.0)' } = {}) {
  const m = new THREE.MeshStandardMaterial({ map: base, alphaTest: .5, alphaToCoverage: QUALITY.msaa, side: THREE.DoubleSide, roughness: .85, metalness: 0, vertexColors: true, envMapIntensity: .7 });
  addWind(m, { h, amp, flutter: .03, key: 'fol' }); const w = m.onBeforeCompile; m.onBeforeCompile = (sh, r) => { w(sh, r); addTranslucency(sh, { power: 1.8, distort: .25, scale: .7, thickExpr: '0.3' }); };
  m.customProgramCacheKey = () => 'foliage' + amp + h;
  return m;
}
