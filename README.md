# Rose Garden — immersive world

A walkable, photoreal-leaning botanical world in one Three.js scene (r170, ES modules, no bundler).
Golden hour, blue hour and a **midnight constellation** that is part of the same 3D sky.

## Run
It must be served over http (not file://):

    npx serve .          # or: python3 -m http.server 8080
    open http://localhost:8080/index.html

URL flags: `?quality=desktop|mobile|low`, `?debug` (stats overlay, `window.__garden`), `?start=midnight`, `?motion` (ignore reduced-motion).

## Controls
Desktop: WASD / arrows to walk, drag to look (click to capture mouse), E to look closer, Esc to close/exit, wheel to zoom/orbit distance.
Mobile: left joystick walks, right side of the screen looks. Menu: Golden hour · Blue hour · Midnight, Orbit/Walk, Tour, Sound.
Bench by the pond: walk up to it and press E (or tap "Sit and watch the sunset"). The sun slowly sets over the water; move, press E or Esc to stand up.

## Structure
- `js/main.js` boot, single renderer + single `setAnimationLoop`, context-loss handling, fallback (no WebGL2).
- `js/world.js` analytic terrain height, path, beds, pond, collision. `terrain.js`, `structures.js`, `water.js`, `flora.js` build the scene.
- `js/sky.js` one time-of-day model (sun/moon/sky/fog/IBL/shadow). `js/constellation.js` world-space star portrait (gnomonic projection at az 8°, el 61°, fixed in the world; stars, 3D lines, anchor halos, twinkle, shooting star). `js/director.js` tour, inspect, midnight choreography.
- `js/camera.js` walk/orbit/scripted rig. `js/audio.js` synthesised soundscape (gesture-gated). `js/ui.js`, `js/perf.js`.
- `assets/models/*.glb` (Meshopt), `assets/tex/*.ktx2` (Basis), `assets/portrait-sky.bin` (traced star data).

## Rebuilding assets
    npm i && node tools/build-textures.mjs && node tools/build-models.mjs
Roses, bushes and trees are generated procedurally (`tools/lib/*.mjs`) and baked to GLB; textures are procedural, encoded to KTX2.

## Measured (software GL, low tier, 800x450; not representative of real GPUs)
Original site: ~113 draw calls, ~8.7 M triangles/frame, everything drawn regardless of view.
This build: ~105–116 calls, ~0.5–0.6 M triangles in the garden; 27 calls / ~100 k triangles looking at the night sky.
