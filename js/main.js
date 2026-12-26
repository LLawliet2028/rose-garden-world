import * as THREE from 'three';
import { QUALITY, TIER, DEBUG, REDUCED_MOTION, WORLD } from './config.js';
import { clamp } from './noise.js';
import { shared, initTextureLoader, disposeTextureLoader } from './materials.js';
import { Sky } from './sky.js';
import { Terrain } from './terrain.js';
import { buildStructures } from './structures.js';
import { buildPond } from './water.js';
import { Flora } from './flora.js';
import { Constellation } from './constellation.js';
import { CameraRig } from './camera.js';
import { Director } from './director.js';
import { Soundscape } from './audio.js';
import { UI } from './ui.js';
import { Perf } from './perf.js';
import { groundHeight } from './world.js';
import { Meteors, showerInfo, showerClock } from './meteors.js';
import { SunRays } from './rays.js';
import { Fireflies } from './fireflies.js';
import { PlanarReflection } from './reflection.js';
import { Highland } from './highland.js';
import { Flight } from './flight.js';

const $ = id => document.getElementById(id);
const canvas = $('scene'); const DTCAP = DEBUG ? +(new URLSearchParams(location.search).get('dtcap') || .1) : .1;
const setLoad = (f, label) => { $('loadBar').style.width = Math.round(f * 100) + '%'; if (label) $('enterLabel').textContent = label; };
if (matchMedia('(pointer:coarse)').matches) document.body.classList.add('touch-ui');

function webglOK() { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2')); } catch (e) { return false; } }

async function boot() {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: QUALITY.msaa, powerPreference: 'high-performance', stencil: false });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, QUALITY.maxDPR)); renderer.setSize(innerWidth, innerHeight, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.info.autoReset = true;
  initTextureLoader(renderer);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, .1, 9000);
  scene.add(camera);
  const sky = new Sky(renderer, scene); sky.useTime(shared.uTime);
  const ui = new UI();
  const rig = new CameraRig(camera, canvas); rig.bindInput($('joy'), $('stick'), $('look'));
  const audio = new Soundscape();

  setLoad(.05, 'Laying the ground');
  const terrain = new Terrain();
  const structures = await buildStructures(scene, terrain); setLoad(.25);
  const water = await buildPond(scene, sky, terrain); setLoad(.35);
  await terrain.build(scene);
  const flora = new Flora(scene, terrain, structures);
  await flora.loadModels(f => setLoad(.35 + f * .35, 'Gathering petals')); setLoad(.72, 'Planting roses');
  await flora.build(); terrain.commitSplat(); setLoad(.9, 'Waking the sky');
  const highland = new Highland(scene, sky); await highland.build(f => setLoad(.9 + f * .05, 'Raising the hills'));
  const constellation = new Constellation(scene); await constellation.load();
  audio.onDrop = (x, z) => water.drop(x, z, .8);
  const meteors = new Meteors(scene), rays = new SunRays(scene), flies = new Fireflies(scene); meteors.onMeteor = (d, s) => audio.meteor(d, s);
  const urlP = new URLSearchParams(location.search); if (urlP.get('shower') === 'now') { const i = showerInfo(); showerClock.setOffset(i.start + 4000 - Date.now()); }
  if (flora.treePositions) audio.setTrees(flora.treePositions);

  const refl = new PlanarReflection(renderer, scene, flora, structures); refl.exclude = water.noReflect; water.uniforms.tRefl.value = refl.texture;
  const baseReflLevel = refl.level; let slowT = 0, fastT = 0, reflCheck = 2;
  const director = new Director({ rig, sky, constellation, flora, structures, ui, water });
  const flight = new Flight({ scene, rig, ui, sky, audio, director }); director.flight = flight; flight.load();   // the creature streams in on its own
  const perf = new Perf(renderer, $('stats'), DEBUG);
  rig.teleport(0, WORLD.gateZ - 3, 0); camera.position.set(0, groundHeight(0, WORLD.gateZ - 3) + WORLD.eyeHeight, WORLD.gateZ - 3);
  sky.apply(0); sky.updateEnv(true); flora.forceLOD();

  // ---- UI wiring
  ui.on('interact', () => director.interact());
  ui.on('closeFlower', () => director.closeInspect());
  ui.on('petals', () => director.releasePetals());
  ui.on('leaveSky', () => director.state === 'sit' ? director.stand() : director.leaveMidnight(0));
  ui.on('tour', () => director.state === 'tour' ? director.endTour(true) : director.startTour());
  ui.on('time', n => director.setTime(n));
  ui.on('mode', () => { const m = rig.mode === 'walk' ? 'orbit' : 'walk'; rig.setMode(m); ui.setMode(m); });
  ui.on('sound', async () => {
    const order = ['off', 'garden', 'music']; const next = order[(order.indexOf(audio.mode) + 1) % 3];
    const ok = await audio.enable(next); ui.setSound(ok === false ? 'off' : next); if (ok === false) ui.toast('Sound is unavailable in this browser.');
  });
  rig.on('escape', () => { if (director.state === 'sky') director.leaveMidnight(0); else if (director.state === 'sit') director.stand(); });
  rig.on('stand', () => director.stand());

  // ---- the nightly 11:11 PM IST shower: wall-clock driven, identical for everyone
  let wasActive = false, evTimer = 0, prevTod = 0, previewing = false;
  const liveNight = () => { if (['sky', 'toSky'].includes(director.state)) return; sky.setTarget(2, 14); ui.setTime('midnight'); director.currentTime = 'midnight'; };
  ui.initEvent({
    preview: () => { if (previewing) return; previewing = true; prevTod = sky.target; meteors.startPreview(90); liveNight(); ui.toast('A short preview of the 11:11 sky. Look up.', 6000); audio.bells1111(); setTimeout(() => { previewing = false; if (!showerInfo().active) { const n = prevTod < 1.5 ? (prevTod < .5 ? 'golden' : 'blue') : null; if (n) director.setTime(n); ui.toast('That was a preview. The real one falls every night at 11:11 PM IST.', 7000); } }, 96000); }
  });
  const watchShower = (dt) => {
    evTimer -= dt; if (evTimer > 0) return; evTimer = .5; const info = showerInfo(); ui.updateEvent(info, previewing);
    if (info.active && !wasActive) { wasActive = true; if (document.body.classList.contains('in')) { ui.toast("It is 11:11. The sky is opening — look up.", 8000); audio.bells1111(); liveNight(); } }
    if (!info.active && wasActive) { wasActive = false; ui.toast('The shower has passed. It falls again tomorrow at 11:11 PM IST.', 7000); }
  };

  // ---- resize / dpr
  const resize = () => { renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); };
  addEventListener('resize', resize); addEventListener('orientationchange', () => setTimeout(resize, 200)); perf.onResize = resize; resize();

  // ---- context loss
  let lost = false;
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); lost = true; renderer.setAnimationLoop(null); ui.toast('The garden is catching its breath…', 60000); });
  canvas.addEventListener('webglcontextrestored', () => { lost = false; sky.updateEnv(true); flora.forceLOD(); ui.toast('Back again.', 2500); renderer.setAnimationLoop(frame); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) audio.suspend(); else audio.resume(); });

  // ---- single loop
  const resV = new THREE.Vector2(); const clock = new THREE.Clock(); let time = 0; const focus = new THREE.Vector3(), fwd = new THREE.Vector3(); const pxCache = { v: 0 };
  function frame() {
    if (lost) return;
    const dt = Math.min(clock.getDelta(), DTCAP); time += dt; shared.uTime.value = time;
    flight.update(dt, time);
    rig.update(dt, camera, time);
    camera.getWorldDirection(fwd); focus.copy(camera.position).addScaledVector(fwd, 9); focus.y = groundHeight(focus.x, focus.z);
    sky.update(dt, camera, focus, time);
    const st = sky.state;
    const sunY = sky.u.uSunDir.value.y, golden = clamp(1 - sunY / .42, 0, 1) * st.sunUp;
    shared.uTrans.value = Math.max(.15, st.sunUp) * (1 + .75 * golden); shared.uNight.value = st.night;
    const pxPerRad = renderer.domElement.height / 2 / Math.tan(camera.fov * Math.PI / 360);
    sky.setPixelScale(pxPerRad * .0012);
    structures.update(dt, camera, st.lantern, time);
    water.update(dt, time, st); highland.update(dt, time, st);
    flora.update(dt, camera, time, st);
    director.update(dt);
    constellation.update(dt, time, camera, pxPerRad, st.stars);
    meteors.update(dt, camera, pxPerRad, clamp(st.stars * 1.1, 0, 1), resV.set(renderer.domElement.width, renderer.domElement.height));
    rays.update(time, camera, sky.u.uSunDir.value, sky.sun.color, golden * (1 - st.night));
    flies.update(time, clamp((1 - st.sunUp) * 1.2 - .25, 0, 1) * (1 - .6 * clamp(st.stars - .6, 0, 1)), pxPerRad);
    audio.setShower(meteors.level); audio.setSeated(director.state === 'sit' && rig.seated); watchShower(dt);
    audio.update(dt, camera, st, time, shared.uWind.value);
    camera.updateMatrixWorld(); camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    refl.update(dt, camera, sky); water.uniforms.uTexMat.value.copy(refl.texMat); water.uniforms.uReflAmt.value = refl.amount.value;
    renderer.render(scene, camera);
    perf.frame(dt);
    // keep the mirror from ever costing the experience: step it down when the frame rate sags, back up when there is headroom
    reflCheck -= dt; if (reflCheck < 0 && refl.active) { reflCheck = 1.5; const fps = 1 / perf.avg();
      if (fps < 38 && perf.n >= 60) { slowT++; fastT = 0; if (slowT >= 2) { slowT = 0; refl.setLevel(refl.level >= 2 ? -1 : refl.level + 1); perf.n = 0; } }
      else if (fps > 57 && refl.level > baseReflLevel && perf.n >= 60) { fastT++; slowT = 0; if (fastT >= 10) { fastT = 0; refl.setLevel(refl.level < 0 ? 2 : refl.level - 1); perf.n = 0; } }
      else { slowT = 0; fastT = 0; } }
  }
  renderer.setAnimationLoop(frame);

  // ---- detail tier streams in after entry is possible
  flora.loadDetail().catch(e => console.warn('detail', e)).finally(() => { disposeTextureLoader(); });

  setLoad(1, 'Enter the garden');
  const enter = $('enter'); enter.disabled = false;
  const go = async () => {
    enter.disabled = true; $('intro').classList.add('gone'); document.body.classList.add('in');
    $('menu').hidden = false; rig.enabled = true; ui.hintOnce();
    setTimeout(() => $('intro').remove(), 2200);
    if (showerInfo().active) { ui.toast('The sky is open. Look up.', 7000); liveNight(); wasActive = true; }
    const first = new URLSearchParams(location.search).get('start');
    if (first === 'midnight') director.setTime('midnight');
  };
  enter.addEventListener('click', go);
  if (DEBUG) window.__garden = { flight, highland, refl, meteors, rays, audio, showerInfo, showerClock, renderer, scene, camera, sky, rig, director, flora, constellation, water, terrain, structures, perf, ui, go, THREE };
}

// ---------------------------------------------------------------- fallback (no WebGL): 2D sky with the portrait
async function fallback(reason) {
  console.warn('WebGL unavailable:', reason);
  $('intro').remove(); $('menu').remove(); $('mark').remove(); canvas.remove(); $('fallback').hidden = false;
  const c = $('fbSky'), g = c.getContext('2d'); let W, H;
  const size = () => { W = c.width = innerWidth; H = c.height = innerHeight; }; size(); addEventListener('resize', size);
  const [meta, buf] = await Promise.all([fetch('assets/portrait-sky.json').then(r => r.json()), fetch('assets/portrait-sky.bin').then(r => r.arrayBuffer())]);
  const dv = new DataView(buf), n = meta.n; let show = false, t0 = 0;
  const bg = []; for (let i = 0; i < 220; i++) bg.push([Math.random(), Math.random() * .7, Math.random() * 1.2 + .3, Math.random() * 6.28]);
  const draw = now => {
    g.clearRect(0, 0, W, H); const k = show ? Math.min(1, (now - t0) / 6000) : 0;
    for (const s of bg) { g.fillStyle = `rgba(255,255,255,${.35 + .3 * Math.sin(now / 900 + s[3])})`; g.fillRect(s[0] * W, s[1] * H, s[2], s[2]); }
    if (k > 0) {
      const h = Math.min(H * .62, W / meta.aspect * .8), w = h * meta.aspect, ox = (W - w) / 2, oy = H * .1;
      g.fillStyle = `rgba(235,242,255,${.8 * k})`;
      const step = n > 30000 ? 2 : 1;
      for (let i = 0; i < n; i += step) { const o = i * 5, x = dv.getUint16(o, true) / 65535, y = dv.getUint16(o + 2, true) / 65535, b = (dv.getUint8(o + 4) >> 2) / 63; if (b * k < .08) continue; g.globalAlpha = Math.min(1, b * 1.4) * k; g.fillRect(ox + x * w, oy + y * h, 1.2, 1.2); }
      g.globalAlpha = 1;
    }
    requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
  $('fbBtn').addEventListener('click', () => { show = true; t0 = performance.now(); const l = $('fbLine'); l.textContent = 'Somewhere above this garden, the stars have kept a little of your smile.'; setTimeout(() => l.classList.add('on'), 3000); });
}

if (!webglOK()) fallback('no webgl2');
else boot().catch(e => { console.error(e); $('enterLabel').textContent = 'Something went wrong. Please reload.'; });
