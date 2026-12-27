# Simulator design

A 3D sailing trainer on the Bodensee at `/sim/`. Training, not a game: no score, no clock, no racing. It must be realistic. Static files, native ES modules, no build step, no network except live weather (Open-Meteo), nothing stored (no cookies, localStorage, accounts).

Reference for look and feel: Poyraz (third-person view of the boat, wind dial bottom left with speed, trim gauge bottom right, goal list top right). All code and assets here are our own.

## Files and owners

| File | What |
|---|---|
| `site/sim/index.html`, `main.js`, `menu.js`, `hud.js`, `windview.js`, `bake.js`, `weather.js`, `lang.js`, `sim.css` | page, loop and input, menu, instruments, visible wind, live weather, language |
| `site/sim/physics.js`, `data/boats.json` | boat motion and wind, boat values |
| `site/sim/world.js`, `data/terrain*`, `data/harbour.json` | lake, mountains, sky, water, harbour |
| `site/sim/helmsman.js` | a sailor who can sail every lesson; used by the lesson tests and by the demonstration |
| `site/sim/demo.js` | demonstration: the coach sails the lesson, with a card to read before each step |
| `site/sim/coach.js`, `data/manoeuvres.json`, `data/lessons.json` | coach engine, manoeuvres once as data, lessons |
| `site/sim/dinghy.js` | training dinghy model with crew |
| `site/models/yacht.js` | keel yacht (made by the parts trainer) |
| `tests/*.test.mjs` | `node --test tests/*.test.mjs` |

`three` and `three/addons/` come from an import map to `/vendor/three/`. Only world.js, dinghy.js, main.js may import three. physics.js and coach.js run in Node without DOM.

## Conventions

- Metres, seconds, m/s internally; knots (kn) only for display. World: x east, y up, z south. North is -z. Origin: middle of the harbour entrance.
- Headings: compass degrees 0..360, clockwise. Boat models point to -z, starboard +x, so `group.rotation.y = -heading` (radians). Boat origin: waterline midships.
- Wind direction = where it comes FROM, compass degrees.
- Signed angles relative to the boat (awa, twa, boom, jib, rudder): positive = starboard. awa/twa -180..180, positive when the wind comes from starboard. Heel positive = to starboard (starboard side goes down).
- Boom positive = boom out to starboard. All angles in state are DEGREES; the model `rig.set` takes radians.

## physics.js

```js
export function createWind({dir, speed, gust, shiftiness=.., seed})   // speed, gust m/s
  // .at(x,z,t) -> {dir, speed}   smooth moving gust cells and small shifts; .set({...}) changes it live, eased
export function createBoat(boatSettings, {x,z,heading,speed=0}) // -> boat
boat.controls = {
  rudder:0,        // -1..1, positive = boat turns to starboard when going ahead (tiller goes to port)
  main:0.5,        // mainsheet 0 = fully in, 1 = fully out
  jib:0.5,         // jib sheet 0 = in, 1 = out
  jibSide:'auto',  // 'auto' | 'port' | 'starboard' : side the jib is sheeted to (to hold it aback)
  mainHoist:1, jibHoist:1,   // targets 0..1, sails move there over some seconds
  reef:0,          // 0,1,2
  board:1,         // centreboard 0..1 down (dinghy only)
  throttle:0,      // -1..1, works only when engine on
  engine:false,
  hike:'auto',     // 'auto' or -1..1
  autoTrim:false } // physics sets main/jib to good trim itself (writes back to controls.main/jib)
boat.step(dt, env)  // any dt up to 0.1, substeps inside
  // env = {t, wind, current:{x,z}, depthAt(x,z), walls:[harbour walls], lines:[{id, boat:[x,z in boat frame], shore:[x,z], length}], fenders:bool}
boat.state = { x,z,heading, speed (surge m/s), sway, yawRate, sog, cog, heel, pitch,
  boom, jib (sheet angle), side (lee side the sail bellies to, +1 stbd / -1 port),
  mainHoist, jibHoist, reef, rudderAngle, board, crew (-1..1 crew weight position, + = starboard),
  tws, twd, twa, aws, awa, leeway,
  course: 'im-wind'|'am-wind'|'halbwind'|'raumschots'|'vorm-wind', tack:'port'|'starboard' (side the wind comes from),
  mainTrim, jibTrim: 'flapping'|'ease'|'good'|'sheet-in'|'stalled'|'backed'|'down'  // advice: what to do; 'ease' = too tight
  mainIdeal, jibIdeal: 0..1 best sheet position now,
  flapMain, flapJib: 0..1, rpm, engine, aground, capsized,
  impact: speed of last wall contact this step or 0, touching: wall id or null, held: bool (made fast by lines) }
boat.takeEvents() // -> array of {type, ...}: 'tack','gybe' ({controlled, force}), 'in-irons','impact' ({speed, wall}),'aground','capsize'
```

## world.js

```js
export async function createWorld({renderer, scene, camera, quality:'low'|'high', base:'/sim/'})
world.update(t, dt, {windDir, windSpeed, focus:Vector3})   // waves follow wind; focus = boat
world.setSky({hour:0..24, cloud:0..1, warning:0|40|90})    // sun, haze, clouds, storm warning lights flashing per minute
world.waveAt(x,z,t) -> {y, nx, nz}  // same waves as drawn
world.depthAt(x,z) -> metres of water, negative on land
world.harbour        // parsed harbour.json
world.addBuoy(x,z,opts), world.setMob(x,z)|clearMob()     // person in the water with life jacket
world.overview       // canvas image + bounds for the 2D mini map: {canvas, x0,z0,x1,z1}
world.dispose()
```

## Boat models (dinghy.js, models/yacht.js)

`createDinghy()` / `createYacht()` return `{group, parts, rig, dims}`. `rig.set({boom, jib, side, main, jibOut, rudder, luff, time})`: radians, positive to starboard; `main`, `jibOut` 0 down to 1 full (reef about 0.8); `rudder` positive turns the blade to starboard, tiller the other way; `luff` 0..1 flaps the sails. `rig.harbour(bool)` shows fenders and mooring lines. The dinghy also has `rig.crew({side:-1..1, hike:0..1, count})` and `rig.board(0..1)`.

## coach.js, manoeuvres.json, lessons.json

```js
export function createCoach({lesson, manoeuvres, questions})
coach.update(dt, snapshot)  // snapshot = {t, state, controls, events, world:{...}, flags:{fenders, lines:{bow,stern}, lifejackets,...}}
coach.command(id)           // user gave a spoken command (button or key)
coach.answer(index)         // answer to the open exam question
coach.action(id)            // user did a checklist action
coach.view -> { title, steps:[{id,text:{de,en,tr},status:'todo'|'active'|'done', progress}], hint:{de,en,tr}|null, 
                commands:[{id,de,en,tr}] choices offered now, actions:[...], question|null, log:[{who,de,en,tr}], finished, mistakes:[{de,en,tr}] }
coach.effects() // things the sim must do now, drained: {type:'set', controls:{...}}, {type:'wind',...}, {type:'mob'}, {type:'say', who, de}, {type:'sound', ...}
```

The 2D page (`site/basics.js`) plays Wende and Halse from the same file, so new kinds of steps there need a look at `site/basics-film.js` too. A manoeuvre is described once in manoeuvres.json (German commands, who says them, when, what the boat must do, typical mistakes) and lessons refer to it by id. Every text has `de`, `en`, `tr`. `/sim` shows only `de`, `/en/sim` only `en`, `/tr/sim` shows `en` with `tr` below. Everything not confirmed by the instructor carries `"confirmed": false`; nothing is confirmed yet. Bodensee-only rules carry `"scope": "bodensee"`.

## Ports (second round)

The person picks a start port: `uebung` (invented training harbour, `data/harbour.json`) or one of three real ones, `data/ports/langenargen.json`, `lindau.json`, `konstanz.json`. Same format as harbour.json, real north up, own origin in the middle of that port's entrance. Every port has: `id, name{de,en,tr}, real, lat, lon` (of the origin), `entrance {a:[x,z], b:[x,z], out}` (a, b the two pier heads, `out` = compass heading for leaving), `basin {polygon, depth}`, `walls`, `lights`, `berths.home` (alongside, with heading and side), `fairway` (points from the home berth to open water, collision free for a 9 m yacht), `buoys` A, B, C and `openWater [x,z]` (equivalent of [0,260] in the training harbour: at least 400 m of free deep water around it), `attribution`.
`createWorld({port: portJson, ...})`; `world.harbour` is that port. Rules must not assume the entrance faces south: use `a`, `b`, `out`.

## traffic.js (pure logic, runs in Node)

```js
export function createTraffic({port, level:0..3, seed, depthAt, wind})
traffic.update(dt, own, env)   // own = {x,z,heading,speed,length,beam, propulsion:'sail'|'engine', tack, twd, course}
traffic.vessels  // [{id, type:'dinghy'|'yacht'|'motorboat'|'ferry'|'fishing'|'rowing'|'sup', x,z,heading,speed,heel,boom,side,tack,propulsion,length,beam, blinker, name}]
traffic.situations // nearest first: [{vessel, rule, duty:'give-way'|'stand-on', dist, cpa, tcpa, text:{de,en,tr}, scope}]
traffic.encounter({rule, type, ...}) // stage a certain meeting for a lesson, returns vessel id
traffic.takeEvents() // 'near-miss','collision','gave-way','forced-other' {vessel, rule, text}
```
Levels: 0 none, 1 quiet, 2 normal, 3 busy summer weekend. Other boats also keep the rules.

## traffic-models.js

`createVessel(type, {seed, quality}) -> {group, set({boom, side, heel, time, speed, windSpeed}), dims}`; low triangle counts, geometry shared between vessels of a type.

## Notes

- Order each frame (main.js): coach.effects(), boat.step, traffic.update, coach.update, draw.
- The clock stops while a question or a right-of-way choice is open (`view.pause`).
- `run.track` keeps the sailed track in memory, one point a second; the chart draws it and a replay can use it later.
- `window.sim` lets tests step the world without drawing.

## Demonstration and heel

- Every lesson opens with an intro in the middle of the screen: goal, commands, "Coach zeigt es mir" or "Selbst segeln". `api.show(true|false)` starts the demonstration or hands over, `api.next()` closes a card, `api.sail()` starts the user's own turn. Keys: G (show me / I sail myself), Enter or Space (go on).
- While a card or the intro is open the simulation stands still. Long stretches run three times as fast.
- `coach.view.step` carries `how` and `command` (with `meaning`); hud.js shows them large in the middle.
- `helmsman.js` runs in Node and in the page. When a lesson gets a new step that needs steering, give it a job there, otherwise the lesson tests get stuck.
- The coach should show a lesson without mistakes. In the cold start, picking up the person sometimes takes a second attempt.
- Heel: the automatic crew (`crew.heel` in boats.json) lets the dinghy lean about 6 to 8 degrees close-hauled; the yacht is not balanced by the crew. The gauge at the bottom left shows the angle. The values are not confirmed by the instructor.

## sound.js

Wind, sails and motor, made with Web Audio (no recordings): the rush and whistle follow `aws`, flapping follows `flapMain`/`flapJib`, a sail that fills again and a gybe give one thump, the motor follows `rpm` (dinghy: outboard, yacht: inboard diesel). Ship signals (`{type:'sound'}` from the coach) use the same output. Button "Ton"/"Sound" or key N turns everything off; nothing is stored. Sound fades out while the simulation is paused, during questions and on a hidden page. The pitches and volumes are invented, not measured.
