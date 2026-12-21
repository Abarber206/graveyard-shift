# Graveyard Shift: notes for working on the code

A co-op salvage horror game (Lethal Company-like) that runs in the browser. Player-facing docs are in `README.md`.
Keep that file current when gameplay changes.

## Layout and running it

- `index.html` loads three.js r160 (import map, jsdelivr) and PeerJS (jsdelivr), then loads `js/*.js` in the order
  given by `const files = [...]` in its loader. There is no bundler and there are no npm dependencies.
- Every `js/*.js` file is a plain `'use strict'` script that defines globals (`G`, `R`, `TEX`, `MATS`, `Ship`,
  `Facility`, `Exterior`, `Avatar`, `Monster`, `HUD`, `Player`, `SFX`, `CrewCam`, `Rover`, `Net`...). There are no ES modules.
- To serve the dev copy, use the preview config `game` (Windows, `serve.ps1`) or `game-node` (`node tools/serve.mjs 8139`).
  Either way the game is at `http://localhost:8139/`.
- To build, run `node tools/build.mjs` (or `build.ps1` / `Build.bat` on Windows). It regenerates `share/GraveyardShift.html`
  (the whole game in one file), `share/web/index.html` and `share/GraveyardShift-web.zip`. Rebuild after every change;
  `share/` is what players download. No JS file may contain the text `</script` because the build inlines them.

## How it fits together

- **Networking is host-authoritative.**
  - `G.emit(ev)` applies an event locally (`G.events[ev.e]`) and broadcasts it to clients.
  - Clients ask through `G.request({ a: ... })`, which runs `G.hostRequest` on the host.
  - New shared state needs an event, plus a field in `fullState` / `applyFullState` for players who join mid-game.
  - Bump `PROTO` in `game.js` when the protocol changes.
- **Generation is seeded and deterministic.**
  - `Facility` (`facility.js`) and `Exterior` (`exterior.js`) are built from the round seed on every peer.
  - Any change to how they consume their RNG changes the layout. That's fine, because all peers run the same build.
  - Sites are staged over several frames (`G.stageSite` / `stepSite`) behind the landing shutters, and their shaders
    compile in the background (`R.precompile`).
- **Worlds, moons and bonus sites** (`game.js`).
  - `SITE_LOOK`, `SITES` and `BODIES` describe the worlds and what circles them.
  - A bonus site has `bonus` (its world), `biome` (`'moon'` / `'rock'`, the airless `BIOMES` in `exterior.js`) and `lowG`.
  - `G.signal(run)` picks the day's beacon; a hop (`'hop'` event / seq) moves between a world and its moon.
  - `site.sky` lists the bodies drawn in the sky over a site (`Exterior.buildSkyBodies`); `Ship.setBodies` hangs them
    round the world in orbit.
- **Coordinates.**
  - The ship's simulation stays at the origin. In flight, what's aboard is drawn through `G.shipM`/`G.shipQ` (the "carry").
  - The deck is at y = 0; landed, the ship stands on its legs over the pad at `SHIP.ground` (the whole site is built
    that far down). The outer hull is one loft (`hullSec` in `ship.js`) around the cabin; its openings are cut in its shader.
  - The facility sits below the surface (`FAC_Y0 = -120`, with each lower level a further `DROP` down). Zones are `'out'` and `'in'`.
- **Rendering** (`render.js`).
  - The space backdrop is a separate background pass.
  - Lights are "sources" fed to a fixed pool of point lights; never add `THREE` lights at runtime, because that recompiles shaders.
  - The crew cams (`crewcam.js`) relight the scene for each crewmate's feed (`G.feedLight`: the facility's dark, the
    lamps near them via `R.lightsAt`, their flashlight), between `R.rig()` and `R.rig(true)`, which put your own view back.
  - Fog, the scanner wave and the cabin fog-clearing are injected into three's shader chunks.
  - Your hands and what they hold are drawn in their own scene (`vmScene`), lit each frame by `lightVM` from the world's
    own lights as they stand round the eye: the sky (kept out of the ship's cabin), the sun (`fx.sunlit`: out of it in
    the ship's shadow, `G.shipShades`) and the nearest of the lamp pool. Never give it fixed lights of its own.
  - Volumetric air (`Settings.volumetric`, off by default on touch devices): `R.vol` marches each pixel's ray through
    a density field (height fog, ground mist from the land's height map, cloud banks among the far hills, sun shadow
    map for light shafts) at half resolution, using the frame's depth texture, and post composites it. The outdoors sets
    its uniforms (`Exterior.update`) and `G.environment` turns it on outdoors only, zeroing the flat scene fog; when it's
    off, the flat fog, the ranges' own haze and the cloud cards (`buildClouds`) do the job instead.
  - Past the walkable land (players are kept within 160 m), `Exterior.buildRanges` rings the site with far hills drawn
    with their own haze: hidden below a fog-bank top worked out per direction from the land (`uTop`), coming out of it
    softly above. Keep it consistent with the scene fog when changing `lighting()`'s `fogDen` / `fog`.
- **Assets are all procedural.**
  - Canvas textures live in `textures.js` (`TEX.get(name)`; `TEX.normal()` derives relief). Every texture follows the
    resolution setting's tier (`QS`: 1, 1, 2, 2, 3 pixels per drawing unit; `TEX.tier()`): builders draw with `CQ`, and
    anything drawn elsewhere (signs, labels, papers, item faces, grass sheets) goes through `TEX.drawn(w, h, draw)`,
    so `TEX.retier` redraws it when the setting changes. A redrawn picture is a new size, and the card's copy of a
    texture can't change size, so retier gives each a fresh `THREE.Source` (and moves every material holding it, clones
    included, onto it via `MATS.each` and the scene); never just swap `t.image` on a texture that's already been drawn. Only live screens (terminal, monitor, crew cams, readouts) and
    the per-pixel planet, cloud and ring maps keep their own sizes.
  - Shared materials are `MATS.get(name)` / `MATS.rep` / `MATS.aged`.
  - Flat-coloured materials wear a wear layer instead of a stretched texture: `MATS.wear(mat, { kind, k, bare, s, edge })`
    (sheets from `TEX.wear`: paint / metal / vinyl / rubber), looked up triplanar in the object's own space so it neither
    stretches nor slides in flight; `edge` rubs the paint off along box edges (from the faces' UVs). Copies made by
    `MATS.rep` / `MATS.aged` keep it.
  - The terrain is one vertex-coloured mesh; the plant's broken yard paving is blended into its shader from a per-vertex
    `aPave` (also `grid.pave`, for `paved()` footsteps and thinner grass), cut up per pixel (`TEX paving`, `BIOMES[k].pave`).
  - Item models are in `items.js` (`ItemMeshes`), creatures in `monsters.js` (`MonModels`), the crew robot in `avatar.js`.
  - The ship is built in `ship.js` (`pb`/`pc`/`ps`/`pt` push geometry into material buckets, which are merged).
  - Sounds (`audio.js`) come from physical models, never bare oscillators (the user asked for nothing that sounds synth):
    `struck` (modal resonances set going by a `blow`; mode sets `BAR`, `BELL`, `GLASS`, `DRUM`, `plate()`), `fric`
    (stick-slip), `voice` / `growl` / `talk` (glottal pulses through formants), `buzz` (an armature slapping a diaphragm:
    horns, klaxons, motors, fans, ballasts), `piezo`, `bubble`, and `bowing` (a bowed string, for all the music). They're
    rendered into takes: `take(key, n, make, sr)` works out a fresh one the first n times, then picks among them; `smp`
    plays one. `prepare()` queues the heavy ones (the orbit chord, the chase stems, the stingers, the ambience beds via
    `bed()`) and a first take of every recipe as background jobs, a second of audio at a time. `LEVEL` sets each recipe's
    loudness; `SFX.render(name, o)` renders one offline for checking levels. Noise through filters (`nz`) is fine for air,
    hiss and rustle.
- **Particles** (`fx.js`): one pool of short-lived bits in two layers (glowing: sparks, embers; solid: dust, spray,
  grit), each drawn in one call as camera-facing cards stretched along their flight, with fog. `FX.emit(o)` throws them;
  `FX.step` / `FX.foot` (a foot coming down: dust, snow, ash, marsh mud, spray, facility grit), `FX.splash`, `FX.sparks`,
  `FX.embers`, `FX.grit`, `FX.puff` are the usual throws; `FX.onSound` adds what a networked sound throws off (blows on
  flesh or metal, a smashed door), so every peer sees the same. Solid bits take their light from `FX.lit` (time of day,
  lamps, the flashlight), since nothing lights them.
- **Touch** (`touch.js`) drives the same `Input` the keyboard and mouse do (`Input.analog` for the stick). On a touch
  screen, `Input.lock()` / `unlock()` just mean playing / not playing. The hosted copy installs as an app
  (`manifest.webmanifest`, `sw.js`, `icons/`).
- **Crew bots** (`bots.js`, chat `/add bot`): ordinary players with `p.bot`, no peer, steered on the host by `Bots.update`
  (after `hostTick`). They act only through `G.hostRequest` (pick, drop, door, box, hatch, idoor, struggle) and their
  position goes out in snapshots like anyone's. Outside they follow the ship's walkway (`SHIPWAY`) and the trail
  (`G.ext.path`), going round the hull where it stands over the trail; inside they path with `fac.findPath`.
- **Networking** (`net.js`): PeerJS for matchmaking. ICE uses STUN, plus whatever relay (TURN) is configured in
  `RELAYS` (static servers) or `RELAY_URL` (a link that hands out short-lived credentials as JSON). The free public relays
  it used (Open Relay's and PeerJS's) are gone, and no free relay works without an account, so it's empty until the
  user sets one up. `Net.test()` checks the server, a direct route and the relay from the device (TEST CONNECTION). A host that drops off the server (phones in the background) is re-listed under the same
  code by `keepListed`. Menus, the pause screen and the report fit the window via `fitToScreen` (two columns, then zoom).
- **Seeing vs passing.** `fac.los(ax, az, bx, bz, sight)`: with `sight`, a shut door's window (`door.pane`) lets the
  line through. Use it for anything about seeing or light (creature senses, `canSee`, the scanner, lamp culling via
  `fac.lampReach`); leave it off for anything about moving or sound (paths, throws, drops, occlusion).
- **Gas giants** (`SITE_LOOK[k].giant`: the name of its face, `giant` / `giantJove` / `giantIce`, from `giantFace`, worked
  out a band of rows at a time) have no surface: `hostLand` refuses them and the lever says so. Their moons are bonus
  sites with `open` (no beacon, open every day, a direct jump from anywhere, a free hop between them: `routeProblem` /
  `isHop`), and `ground` tints their dust. No cloud shells (`setPlanet`'s `giant`, `uPdGas` in the planet shader, which
  adds fine streaks, `b.giant` in the sky and in `setBodies`); the ship orbits them low (`setOrbit`), their moons go round
  close and keep nearly round orbits (`orbitsToday`). Every giant has rings (`rings.map`: the profile, `rings`,
  `ringsDust` or `ringsThin`; `rings.col`: their own colour), so its sky and orbit views take the real-scale ring path.
- **Adding a world** takes an entry in `SITE_LOOK` (its colour from orbit; `rings` if it has them), `SITES`, `BODIES`
  (its moon and rock, each with a bonus site), `SITE_LOOT`; a biome in `BIOMES` (`exterior.js`: the land, sky, motes and
  `plant`, the kind of buildings, drawn in `buildComplex` / `buildPlantExtras`); and in `facility.js` a room mix in
  `THEME_W` and an interior `FINISH` (surfaces swapped per world, lamp colour). `SITES[k].murk` tints the dark inside.
- **Rings** (`Rings` in `exterior.js`) are ray-traced: one GLSL chunk shared by the sky over a moon (a dome round the eye)
  and the orbit view (a dome writing true depth), with the planet, moons and the ground as analytic spheres for hiding
  and shadowing, and `ringThrough` for the rings' shadow on surfaces. `ringsToday` gives the radii and lanes for a day.
- **The jump's wormhole** (`Ship.hole`, `HOLE` in `ship.js`; timed by `JUMP` in `updateSeq`'s `'jump'`) is ray-traced on a
  dome round the eye: each line of sight is bent round the mouth (`uMode` 0, outside) or wound down the throat (`uMode` 1,
  inside) and looked up in a cube snapshot of the sky (`skyShot`: 0 the sky we're leaving, at the lever; 1 the one we're
  bound for, taken as the ship goes in, which is when that world is set up, hidden by `inWarp`). What's through the mouth
  is the shader's own sky (`farSky`: stars and galaxy from `holeFar`, the real sun's direction) with the destination
  itself over it (`tObj`), fading into snapshot 1 as the far end comes up. `tObj` comes from `farShot`, on the lever's
  second frame: it sets the destination up in place of this world (`G.orbitSetup`, as `applyRunVisuals` would, but
  without its weather), takes it alone (world, moons, rings; no stars, sun or cloud) from where the far mouth is, and
  puts everything back. The ship then drops out there (`arriveK`: how many times its orbit's distance), so the world
  through the mouth, at the exit and on arrival are one view. Anything new that `setOrbit` / `setBodies` / `setPlanet`
  change has to be kept and restored there too. The snapshots are freed when it's over (`holeFree`).
- **Orbits are per day** (`orbitsToday`): the orbit view (`bodiesAround`) and each landing's sky (`G.skyToday`) read the
  same numbers, so they always agree. The orbit view draws moons nearer the world than they are, so their shadows are
  reckoned out along the line of sight at their real distance (`uLift` in `setBodies`), and they hide the rings without
  shadowing them (a negative radius in `uRingOcc`).
- **Coming down from orbit** (`updateSeq`'s `'land'`, timed by `ENTRY`; `Ship.orbit` with `S.glide`). The ship lines
  itself up to fly along its way down (`glideFrame`: the world below the nose, the horizon held a little above it). Its
  height follows `G.glideAlt` (on a log scale), and the world turns under it about `g.A`. `planGlide` picks that heading,
  and how far round to go, so it comes down into the morning, with the sun about `ENTRY.sunUp` up and not behind
  anything (`sunHidden`). Over a moon or rock (`Ship.byWorld`) the sun stays real: no extra way round, and the heading
  keeps it about as high as it was at the lever without ever bringing it out over the ground's edge or from behind the
  world. Ending in the world's shadow sets `g.ecl`; the host sends it with `sitePrep` / `land` (`G.round.ecl`, in
  `fullState`), and `Exterior.worldTurn` then stands the world over the sun at 8:00 so it comes out about 9:00 (without
  it, the world is kept off the sun while the ship comes down).
  How far round it has gone is tabled once (`g.phiT`) from `glideW` (the ordinary way round, quickening as it sinks)
  and `glideWx` (any extra, only below about a third of the world's radius), so the world never visibly spins while
  it's whole in the glass. The parked orbit's own drift (`glideHold`) dies away through the swing.
- **The powered descent** (`flightPose`'s `'land'`, timed by `FLY`): the path is quintics (`quintic` in `util.js`), down a
  glideslope from `landRun` back and `landH` up into a hover at `hoverH`, then let down by `FLY.settle`. Attitude, the
  belly jets' throttle (`lift`), the nose retros (`retro`, fired from `updateFlight`) and what you feel (`fx`/`fy`/`fz`)
  all come from the thrust the path takes, so change the path and the rest follows. What you feel moves your head:
  `G.leanT` (set each frame by the flight and the way down from orbit) springs `G.lean` (`stepLean`), added to the
  view in `carryCamera`.
- **Feeling the size of a world.** The parked orbit is slow (half an hour or so round; the world turns the other way, `orb.spin`,
  so its ground visibly moves), and dust flecks flick past the glass now and then (in `G.environment`, in space). Round a giant's moon the ship parks well out (`setOrbit`'s `byGiant`), so the
  moon is a small ball against the giant. Other cues: another company ship parked lower (`speck`, a point sprite
  crossing the world's face), lightning in the storms (`stepLightning` → the cloud shell's `uFlash`, six at once, dim by day), the sea's glint
  (`pdSea` lowers roughness), craters at every scale on airless bodies (`pdCraters`, octaves faded by `fwidth`) and fine
  streaks along a giant's bands (in `planetMat` and, seen from its moons, in `shade`'s `giant`).
- **Leech nests** (`leechNest` / `buildNest` in `facility.js`): some days, on any site (`fac.nestK`, from
  `SITES[k].mon.leech`, 0.6 where they don't belong; likelier the deeper the plant), from the facility's own numbers off the seed. `fac.nest` holds the corner, the hit points up it
  (`spine`), the ceiling perches the brood keep to (`spots`), the crown burrows they pour out of (`holes`), hp, and
  `over` (it has taken the room: more hills in `cols`, the walls and ceiling skinned by `skin`). Each hill is one
  lathed, displaced mesh on its own breathing pivot; the burrows' glow is an unlit vertex-coloured material. The host
  seeds the watch (`hostNestBreed`), keeps the rest in `G.round.nestPool` and floods them out (`hostNestFlood`) when
  someone comes in or hits it (`m.home`: not counted against the site's cap); a shovel blow is a `'nest'` event, and
  `fullState` carries its hp.
- **Roaches** (`roach` in `MON_DEFS`, `ai_roach`): a swarm of two or three, out of one vent; with leeches, a default in every
  site's mix (`hostSpawnInterior`), `swarm` so each counts a third against the site's cap. A beam on one (`canSee`) scatters
  the ones near it.
- **Survey Pad** (`mappad`, `screen: true`): its screen mesh is named `screen`; in your own hands (`setVM` / `updateVM`)
  it wears `CrewCam.padMat()`, drawn by `CrewCam.pad` with the main screen's map code (W/H/BAR swapped for the pad's).
  The **Salvage Locator** upgrade (`run.upgrades.locator`) adds metal scrap (`metalScrap`: `ITEM_MAT` metal / tin) to the
  RADAR sweep and pins it on pads.
- **Resting heights:** `fac.top(x, z, ry, w, d, y, k)` / `ship.top(x0, x1, z0, z1, y, k)` register the flat top of a prop
  (desk, table, bench, crate, drum, shelf, gurney); `k` is `'open'` for a shelf with room under it and `'on'` for clutter
  standing on a top (a mug, a monitor, the stock), which things are set down clear of. `restOn` (`util.js`) picks the level: the highest within reach, or
  an open shelf's lower neighbour when the eye's line passes under it. `dropHeld` sets things down square, clear of
  clutter (`clearOn`, at the item's own size from `G.footprint`), and aboard `ship.reach` keeps them out of walls and
  console bodies.
- **The robot avatar** is modelled in rig units and drawn at `AV_SCALE` so its visor matches the 1.62 m eye height.

## Style

- Match the surrounding code: compact, with prose comments that describe what the player sees and why. Prefer editing
  existing systems to adding new ones.
- Gameplay text and HUD stay diegetic and sparse; the user dislikes immersion-breaking pop-ups.

## Testing in the preview browser

The browser won't grant pointer lock to automated clicks, so drive the game from JavaScript:

- **Start a run:** click `SINGLE PLAYER`, then `NEW RUN`. Keep the game unpaused with
  `setInterval(() => HUD.paused && Menu.pause(false), 200)` (and set `Input.locked = true` so the HUD isn't blocking).
- **Rover:** `G.hostTerminal(0, 'buy rover')`; drive by holding keys in `Input.keys` while stepping frames.
- **Moons:** to force a beacon, `G.signal = () => 'wick'`, then `G.hostTerminal(0, 'route wick')` to plot the course and
  `G.hostEngage()` to pull the jump lever (a 3.6 s hop). Routing to another world works the same way.
- **Move the player:** `Player.spawn(x, y, z, yaw)` (yaw: facing is `(-sin yaw, -cos yaw)`), then set `G.me().pitch`.
  Inside the facility, set `G.me().zone = 'in'` first.
- **Flights:** `G.hostLand()` lands at `G.run.route` (about 47 s to the shutters, about 76 s until you're on site); `G.hostDepart('lever')` takes off.
- **Phone:** `resize_window` 740×360 emulates a touch device. If the pane is hidden, no frames run, so step by hand:
  `G.update(1/60); Touch.update(); Input.endFrame();`.
- **Errors:** add `window.addEventListener('error', ...)` and check the console. To measure hitches, wrap `G.update` / `R.render`.
