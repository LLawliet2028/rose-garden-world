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

## Sound
All audio is original and rendered offline by `tools/build-audio.py` (needs numpy, scipy, ffmpeg): two very soft pads (golden hour, night) that crossfade with the sky, seamless loops (wind, leaves, pond, crickets, night air) and a sprite sheet of one-shots (bird species, doves, owl, frogs, wind chimes, meteor shimmers, the 11:11 bells). Birds, pond, frogs and chimes are positional. Sound button cycles: off, on (breeze, leaves, pond, birds, crickets, frogs, owl, chimes; golden hour and night have different beds), and on with an optional very soft pad (no melody).

## The 11:11 PM IST meteor shower (real time)
Every day at 23:11 IST (17:41 UTC) the sky opens for 11 minutes. It is a pure function of the UTC clock (`js/meteors.js`), so every visitor sees the same meteors at the same moment, with no server. A quiet line at the top left shows the countdown; click it for the explanation, the time in the visitor's own time zone, and a 90-second preview. If the page is open when it begins, the sky turns to night, the bells sound, and a short message appears. Test flags (with `?debug`): `?shower=now` jumps the clock to 4 s into the next event.

## The pond and the sunset seat
The pond is a real basin (bank falls ~1 m below the waterline, silty bed, pebbly shallows, wet margin). The water shader reads a baked depth map, so it is clear in the shallows, darker where deep, dissolves into the bank, mirrors the tree line, shows caustics and a glitter road toward the sun. Lotus flowers, submerged reeds, koi, floating paper lanterns and drifting petals live in `js/water.js`; fireflies in `js/fireflies.js`. Sitting on the bench plays the sunset through a rose-and-violet sky (`SUNSET` key in `js/sky.js`) with soft lapping waves (`assets/audio/lap.mp3`).

## Pond mirror (planar reflection) and its cost controls
`js/reflection.js` renders sky, terrain, trees, rocks, bench, lanterns and reeds into a small half-float target through a mirrored camera (roses, ground cover and particles are left out). It only runs while the pond is on screen and within 60 m, every 1-3 frames by tier, and `main.js` steps it down (then off) if the frame rate stays under ~38 fps. Measured on the pond view: the mirror pass is about 46 draw calls / 180k triangles at a 378x213 target, on top of the ~92 calls / 210k triangles main pass; it costs nothing when you look away from the pond.

## The Highland (phase 1)
Beyond the garden's north clearing a stone gate and ~110 m of steps (with rope rails) climb a trail to a saddle, then descend to the south shore of a long loch ringed by mountains.
- `js/highlandmap.js` – pure functions for the ground (mountains, loch, trail). Everything (mesh, walking, trees, water depth) reads these.
- `js/highland.js` – terrain mesh (one non-uniform grid, dense around the climb), loch shader, instanced pines and birches (leaf-card crowns), steps/gate/rails, aerial haze tinted by the sky model.
- Walking: outside the garden you can roam a ~15 m corridor around the trail, ending at the shore.
- The old far-ground plane in `flora.js` was removed; the Highland terrain replaces it.
- Not built yet: Highland sound.

## The creature and the ride
- `assets/models/hippogriff.glb` is built from the supplied sculpt (`tools/build-creature.mjs`, input `tools/tmp/h.stl`): welded, Y-up, simplified to ~110k triangles, skinned with a 7-bone wing rig, Meshopt-compressed (1.6 MB). It has no textures; `js/hippogriff.js` colours it procedurally and flaps the wings.
- `js/flight.js`: it waits on the loch shore past the end of the trail. Walk up and press E (or "Climb on"). W/S tilt, A/D turn, Shift soars, E or "Land" brings you back. Rebuild with `node tools/build-creature.mjs`.
- The sculpt is user-supplied: confirm you hold the rights to it before publishing the site.
- Rig (29 bones, `tools/build-creature.mjs`): root, 2 tail, neck, head, and per side upper arm / forearm / hand, 5 primary-feather fans, fore-leg upper+lower, hind thigh+shin. `js/hippogriff.js` drives a bird-style beat: faster downstroke, wrist flex and hand sweep on the upstroke, feather splay, wing twist, body bob, level head, steering tail, legs tucked in flight.
- The ride (revised): the creature stands on the shore with wings folded, watches you, turns and walks over to meet you (four-beat walk, tail swish, now and then paws the ground). E / "Climb on" puts you in the saddle (rider's view; C switches to a chase view). Takeoff, then W/S/A/D/Shift. Low over the water the talons drop and throw spray and ripples (`js/wake.js`). E / "Land" picks the nearest clear, gently sloping ground (no trees, no water) and sets down there; you can then walk anywhere on dry land. H / "Fly home" is an autopilot back to the original shore (steer to take over).

## The castle
- `assets/models/castle.glb` (about 6 MB) is built by `tools/build-castle.mjs` from `resin-cropped-by-ElectricSynapse.stl`, the one assembled castle-and-rock block in the supplied print kit (repo `hogwarts-stl-src`, inside `resin.zip`; kit by Joshua Neil Arthur per its assembly guide). The 2.0 M triangle scan is welded, turned Y-up with the cliff toward the loch, the embossed lettering on its cut face is flattened and roughened into broken rock, and three LODs are written (300k / 90k / 30k triangles, Meshopt). Rebuild: unzip the STL to `tools/tmp/castle.stl`, then `node --max-old-space-size=6000 tools/build-castle.mjs`.
- `js/castlemodel.js` loads it into a `THREE.LOD` (desktop: 300k near, 90k beyond 900 m, 30k beyond 2 km; mobile: 90k then 30k). The mesh has no UVs, so colour is procedural: triplanar stone, bedded rock and turf below the "rock line", slate roofs and paving above it, noise-bump relief, crevice darkening from a baked per-vertex cavity value, and the deepest recesses (windows) glow warm as the light goes.
- `js/highlandmap.js` (`CASTLE`) flattens a rounded-rectangle plateau under the footprint and lets the south wall stand out of the loch. The model sits at `CASTLE.base` with scale `CASTLE.S` (6.2 m per model unit, so about 240 m tall).
- Flight clearance comes from a 3 m height grid of the model plus a climb envelope (`castleTop`), so the creature rises before the walls. Walking is kept out of the footprint.
- Licence: the print kit is a fan model of a Warner Bros design, and print licences usually forbid redistribution. Check the terms on the page you downloaded it from before publishing the site; if in doubt, swap `castle.glb` for a model you may publish.
