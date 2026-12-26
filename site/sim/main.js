// The simulator page: loads the lake and the boat, runs the loop, connects controls, physics, traffic and coach.
import * as THREE from 'three';
import { createWorld } from './world.js';
import { createWind, createBoat } from './physics.js';
import { createTraffic } from './traffic.js';
import { createCoach, resolveStart, mooringLines, portsFor, KN } from './coach.js';
import { createDinghy } from './dinghy.js';
import { createYacht } from '../models/yacht.js';
import { createVessel, createCrew, disposeVesselCache } from './traffic-models.js';
import { bake } from './bake.js';
import { createWindView } from './windview.js';
import { liveWeather, warningFor } from './weather.js';
import { createSound } from './sound.js';
import { createDemo } from './demo.js';
import { createMenu } from './menu.js';
import { createHud } from './hud.js';
import { lang, tx, say } from './lang.js';

const $ = id => document.getElementById(id), RAD = Math.PI / 180, clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const json = async u => { const r = await fetch(u); if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); };
document.documentElement.lang = lang;
document.title = tx('Segelsimulator Bodensee', 'Lake Constance sailing simulator');

/** Free sailing is a lesson with one open-ended step, so the coach still helps. */
const FREE = {
  id: 'frei', group: 'free', boats: ['jolle', 'yacht'], autoTrim: false, traffic: 1, wind: { dir: 240, speed: 9, gust: 12 },
  title: { de: 'Freies Segeln', en: 'Free sailing', tr: 'Serbest seyir' }, goal: { de: 'Segle, wohin du willst. Der Coach hilft, wenn etwas nicht stimmt.', en: 'Sail wherever you like. The coach helps when something is wrong.', tr: 'İstediğin yere git. Bir sorun olursa koç yardım eder.' },
  start: { at: 'openWater', offset: { down: 0, right: -40 }, twa: 90, speed: 3, hoist: { main: 1, jib: 1 }, main: .45, jib: .45, flags: { lifejackets: true } },
  steps: [{ id: 'frei', kind: 'state', text: { de: 'Segle, wohin du willst.', en: 'Sail wherever you like.', tr: 'İstediğin yere git.' }, when: { var: 'absTwa', min: 999 } }],
};
const AT_BERTH = { at: 'berth:home', offset: null, twa: null, speed: 0, hoist: { main: 0, jib: 0 }, engine: { on: false, throttle: 0 }, flags: { lifejackets: true, fenders: true, lines: { bow: true, stern: true } } };

let D, renderer, run = null, menu, hud, loading = 0;
const sound = createSound();

async function boot() {
  const s = '/sim/data/';
  const [boats, manoeuvres, lessons, questions, uebung, ...real] = await Promise.all([s + 'boats.json', s + 'manoeuvres.json', s + 'lessons.json', '/data/questions.json', s + 'harbour.json', s + 'ports/langenargen.json', s + 'ports/lindau.json', s + 'ports/konstanz.json'].map(json));
  uebung.lat ??= 47.585; uebung.lon ??= 9.5665;
  D = { boats, manoeuvres, lessons, questions, ports: Object.fromEntries([uebung, ...real].map(p => [p.id, p])), free: FREE };
  const extra = lang === 'en' ? await Promise.all([json('/data/en.json'), json('/data/help.json')]).catch(() => [{}, {}]) : [{}, await json('/data/help.json').catch(() => ({}))];
  D.en = extra[0]; D.help = extra[1];
  menu = createMenu($('menu'), D, start); hud = createHud($('hud'), D, api);
  addEventListener('hashchange', () => { if (run) stop(); menu.route(); });
}

function busy(text) { $('load').hidden = !text; $('load').textContent = text || ''; }
const frame = () => new Promise(r => setTimeout(r, 30));

async function start(o) { // o: {lesson, stage, port, boat, wind (knots) | null, hour, cloud, warning, traffic, berth, quality, mode: 'show' (the coach sails) | 'sail' | undefined (ask)}
  sound.wake(); const mine = ++loading; stop(); busy(tx('Der Bodensee wird geladen …', 'Loading Lake Constance …')); await frame();
  let world, model;
  try {
    if (!renderer) { renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true, powerPreference: 'high-performance' }); renderer.info.autoReset = false; }
    const port = D.ports[o.port], lesson = o.lesson === FREE ? { ...FREE, traffic: o.traffic, start: o.berth ? { ...FREE.start, ...AT_BERTH } : FREE.start } : o.lesson;
    const settings = D.boats[o.boat], dims = { length: settings.length, beam: settings.beam };
    const begin = resolveStart(lesson, o.wind && { dir: o.wind.dir, speed: o.wind.speed / KN, gust: o.wind.gust / KN }, port, { stage: o.stage, boat: o.boat, dims });
    $('sim').hidden = false; $('menu').hidden = true;
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(50, 1, .25, 130000);
    world = await createWorld({ renderer, scene, camera, port, quality: o.quality });
    if (mine !== loading) { world.dispose(); return; }
    busy(tx('Das Boot wird aufgetakelt …', 'Rigging the boat …')); await frame();
    model = makeModel(o.boat, o.quality); scene.add(model.group);
    const wind = createWind({ dir: begin.wind.dir, speed: begin.wind.speed, gust: begin.wind.gust, shiftiness: 6, seed: 3 });
    const r = run = {
      o, lesson, port, settings, dims, begin, scene, camera, world, model, wind, t: 0, rate: 1, paused: false, view: null, flags: null, moor: null, mob: null,
      boat: null, coachOn: true, vessels: new Map(), wake: [], track: [], keys: new Set(), helm: 0, touch: null, cam: { mode: 'chase', az: .35, el: .2, dist: o.boat === 'yacht' ? 21 : 12.5, yaw: begin.heading, look: 0, tilt: 0 }, quality: o.quality, slow: 0, ropes: [], last: 0, hudAt: 0, demo: null, intro: lesson.id !== 'frei' && !o.mode, fast: 1,
    };
    place(begin);
    r.traffic = createTraffic({ port, level: begin.traffic, seed: 5, depthAt: world.depthAt, wind });
    r.coach = createCoach({ lesson, manoeuvres: D.manoeuvres, questions: D.questions, common: D.lessons, harbour: port, start: begin, stage: begin.stage, boat: o.boat, dims });
    r.windView = createWindView(scene); world.setWindField(wind.at);
    world.setSky({ ...(o.day && { day: o.day }), hour: o.hour, cloud: o.cloud ?? .3, warning: o.warning ?? warningFor(begin.wind.gust * KN) });
    r.marker = makeMarker(); scene.add(r.marker);
    r.ratio = Math.min(devicePixelRatio || 1, o.quality === 'low' ? 1.25 : o.quality === 'medium' ? 1.5 : 2);
    sound.boat(o.boat); resize(); hud.open(r); step(1 / 30); if (o.mode === 'show') api.show(true); draw(0); busy('');
    $('view').focus({ preventScroll: true }); r.last = performance.now(); r.raf = requestAnimationFrame(loop);
  } catch (e) {
    console.error(e); world?.dispose(); run = null; $('sim').hidden = true; $('menu').hidden = false; busy('');
    menu.error(tx('Der Simulator konnte nicht starten. Er braucht einen aktuellen Browser mit WebGL und eine Internetverbindung.', 'The simulator could not start. It needs a current browser with WebGL and an internet connection.'));
  }
}

function stop() {
  if (!run) return; const r = run; run = null; cancelAnimationFrame(r.raf); sound.rest(); hud.close(); $('sim').hidden = true; $('menu').hidden = false; busy('');
  r.windView.dispose(); for (const v of r.vessels.values()) v.model.dispose?.(); disposeVesselCache(); r.model.dispose(); r.scene.traverse(x => { if (x.userData.own) { x.geometry.dispose(); x.material.dispose(); } }); r.world.dispose(); renderer.renderLists.dispose();
}

/** Puts the boat somewhere, at the start or when a step is tried again. */
function place(p) {
  const r = run; r.boat = createBoat(r.settings, p); Object.assign(r.boat.controls, p.controls);
  r.flags = structuredClone(p.flags); r.moor = null; r.helm = 0; r.wake = []; r.cam.yaw = p.heading;
}

const reefed = n => n < 1 ? 1 - .18 * n : .82 - .17 * (n - 1); // how much of the mast the reefed sail uses
function makeModel(id, quality) {
  const hi = quality !== 'low';
  if (id === 'jolle') {
    const d = createDinghy({ quality: hi ? 'high' : 'low' });
    return { group: d.group, eye: d.rig.helmEye, hull: { length: d.dims.length * .88, beam: d.dims.beam * .7 }, mast: 7,
      set(s, t, r) {
        d.rig.set({ boom: s.boom * RAD, jib: s.jib * RAD, side: s.side, main: s.mainHoist * reefed(s.reef), jibOut: s.jibHoist, rudder: s.rudderAngle * RAD, luff: s.flapMain, luffJib: s.flapJib, stall: s.mainTrim === 'stalled' ? 1 : 0, stallJib: s.jibTrim === 'stalled' ? 1 : 0, time: t, heel: s.heel * RAD, windSpeed: s.tws });
        d.rig.crew({ side: clamp(s.crew * 1.6, -1, 1), hike: Math.max(0, Math.abs(s.crew) * 1.5 - .55), count: r.cam.mode === 'helm' ? 1 : 2 }); d.rig.setVane(s.awa * RAD); d.rig.board(s.board); d.rig.outboard({ down: !!s.engine });
        if (r.shown !== r.flags.fenders) d.rig.harbour(r.shown = r.flags.fenders, { showLines: false });
      }, first: on => d.rig.firstPerson(on), dispose: () => d.rig.dispose() };
  }
  const y = createYacht(), crew = createCrew([{ at: [.58, .88, 3.05], yaw: Math.PI / 2 - .5, hands: [[-.2, .2, -.36], [.2, .12, -.3]] }, { at: [-.58, .88, 2.2], yaw: -Math.PI / 2 }]); y.group.add(crew);
  for (const k of ['vorleine', 'achterleine', 'vorspring', 'achterspring']) for (const m of y.parts[k] || []) m.visible = false;
  const pose = o => () => y.rig.set({ boom: 0, jib: 0, side: 1, main: 1, jibOut: 1, rudder: 0, luff: 0, time: 0, wind: 0, ...o });
  bake(y.group, { frames: [y.rig.boom, y.rig.rudder], skip: [y.rig.harbour.group, crew], poses: [pose({}), pose({ boom: .7, jib: .5, rudder: .4, wind: 1, main: .5, jibOut: .4, time: 1 }), pose({ boom: -.9, jib: -.4, side: -1, rudder: -.3, wind: -2, main: 0, jibOut: 0, time: 3 }), pose({ boom: .3, jib: .2, luff: 1, time: 5 })] });
  y.group.traverse(o => { if (o.isMesh) { o.geometry.computeBoundingSphere(); if (o.geometry.boundingSphere.radius < .25) o.castShadow = false; } });
  let side = 1, drawn = -9; const eye = new THREE.Object3D(); y.group.add(eye);
  return { group: y.group, eye, hull: { length: y.dims.length * .87, beam: y.dims.beam * .86 }, mast: y.dims.mast,
    set(s, t, r) {
      if (Math.abs(t - drawn) > .03) { drawn = t; y.rig.set({ boom: s.boom * RAD, jib: s.jib * RAD, side: s.side, main: s.mainHoist * reefed(s.reef), jibOut: s.jibHoist, rudder: s.rudderAngle * RAD, luff: Math.max(s.flapMain, s.flapJib * .6), time: t, wind: s.awa * RAD }); } // re-tying all ropes is work: 30 times a second is enough
      const to = s.twa >= 0 ? 1 : -1; side += (to - side) * .08; crew.scale.x = Math.abs(side) < .05 ? .05 * to : side; eye.position.set(.6 * side, 1.65, 3.1);
      if (r.shown !== r.flags.fenders) y.rig.harbour(r.shown = r.flags.fenders, false);
    }, first: on => { crew.visible = !on; },
    dispose() { y.group.traverse(o => { o.geometry?.dispose(); for (const m of [].concat(o.material || [])) { m.map?.dispose(); m.dispose(); } }); } };
}

function makeMarker() {
  const g = new THREE.Group(), mat = new THREE.MeshBasicMaterial({ color: '#ff8a4c', transparent: true, opacity: .85, depthWrite: false, toneMapped: false });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(2.4, .13, 8, 48).rotateX(Math.PI / 2), mat), cone = new THREE.Mesh(new THREE.ConeGeometry(.75, 1.7, 20).rotateX(Math.PI), mat);
  cone.position.y = 6; for (const m of [ring, cone]) { m.userData.own = true; m.renderOrder = 13; g.add(m); } g.cone = cone; g.visible = false; return g;
}

// ------------------------------------------------------------------ what the person can do; used by keys, buttons and touch
const api = {
  get run() { return run; }, D,
  quit() { location.hash === menu.back ? (stop(), menu.route()) : location.hash = menu.back; },
  again() { start(run.o); }, start,
  pause(on = !run.paused) { run.paused = on; hud.refresh(); },
  camera() { const c = run.cam, m = ['chase', 'helm', 'top']; c.mode = m[(m.indexOf(c.mode) + 1) % 3]; c.look = c.tilt = 0; run.model.first(c.mode === 'helm'); },
  wind() { run.windView.group.visible = !run.windView.group.visible; },
  get sound() { return sound.on; }, mute() { sound.toggle(); },
  rate() { run.rate = run.rate === 1 ? 2 : run.rate === 2 ? 4 : 1; },
  coach() { run.coachOn = !run.coachOn; },
  engine() { const c = run.boat.controls; c.engine = !c.engine; c.throttle = 0; },
  throttle(v) { const c = run.boat.controls; if (c.engine) c.throttle = clamp(Math.round(v * 20) / 20, -1, 1); },
  sheet(k, v) { const c = run.boat.controls; c.autoTrim = false; c[k] = clamp(v, 0, 1); },
  auto() { const c = run.boat.controls; c.autoTrim = !c.autoTrim; },
  back() { const c = run.boat.controls, w = run.boat.state.twa >= 0 ? 'starboard' : 'port'; c.jibSide = c.jibSide === 'auto' ? w : 'auto'; },
  hoist(k) { const c = run.boat.controls; c[k] = c[k] > .5 ? 0 : 1; },
  reef() { const c = run.boat.controls; c.reef = (c.reef + 1) % 3; },
  board() { const c = run.boat.controls; c.board = c.board > .5 ? 0 : 1; },
  fenders() { run.flags.fenders = !run.flags.fenders; },
  lines() { // make fast or cast off by hand
    const f = run.flags.lines, on = f.bow || f.stern; if (on) { f.bow = f.stern = false; run.moor = null; return true; }
    const lines = mooringLines(run.boat.state, run.port, run.dims); if (lines.some(l => l.length > run.dims.length * .9 + 1.5) || run.boat.state.sog > .8) return false;
    run.moor = lines; f.bow = f.stern = true; return true;
  },
  right() { run.boat.right(); }, helm(v) { run.touch = v; },
  command(id) { run.coach.command(id); hud.refresh(); }, action(id) { run.coach.action(id); hud.refresh(); }, answer(i) { run.coach.answer(i); hud.refresh(); },
  /** The coach takes the helm and shows the lesson, or gives it back. */
  show(on = !run.demo) {
    const r = run, c = r.boat.controls; r.paused = false; r.fast = 1; if (r.lesson.id === 'frei') return;
    if (!on) { r.demo = null; r.helm = c.rudder = 0; if (c.engine) c.throttle = 0; hud.refresh(); return; }
    if (r.intro && r.o.wind) { start({ ...r.o, wind: null, mode: 'show' }); return; } // he shows it with the wind the lesson was made for
    r.intro = false; if (r.t > 1) { r.coach.retry(); effects(); step(1 / 60); } // from where this step began
    r.demo = createDemo({ lesson: r.lesson, port: r.port, depthAt: r.world.depthAt, start: r.begin, dims: r.dims, boatId: r.o.boat, coach: r.coach, right: id => D.questions.questions.find(q => q.id === id).a[0], now: () => ({ boat: r.boat, flags: r.flags, mob: r.mob, traffic: r.traffic, t: r.t }) }, { read: say, why: id => D.help[id]?.[lang === 'de' ? 2 : 0] || '' });
    r.demo.look(); hud.refresh();
  },
  next() { run.demo?.next(); }, sail() { run.intro = false; hud.refresh(); },
  retry() { run.coach.retry(); run.paused = false; }, skip() { run.coach.skip(); hud.refresh(); }, skipStage() { run.coach.skipStage(); hud.refresh(); },
};

function effects() {
  const r = run;
  for (const e of r.coach.effects()) switch (e.type) {
    case 'set': Object.assign(r.boat.controls, e.controls); break;
    case 'flags': Object.assign(r.flags, e.flags, { lines: { ...r.flags.lines, ...e.flags.lines } }); break;
    case 'place': place(e); r.demo?.man.placed(); break;
    case 'mob': if (e.clear) { r.mob = null; r.world.clearMob(); } else { r.mob = { x: e.x, z: e.z }; r.world.setMob(e.x, e.z); } break;
    case 'sky': r.world.setSky({ warning: e.warning }); break;
    case 'wind': r.wind.set({ dir: e.dir, speed: e.speed && e.speed / KN, gust: e.gust && e.gust / KN }); break;
    case 'encounter': r.traffic.encounter(e.args); break;
    case 'sound': sound.horn(e.blasts || ['long']); break;
  }
  const f = r.flags.lines; if (!f.bow && !f.stern) r.moor = null; else r.moor ??= mooringLines(r.boat.state, r.port, r.dims);
}

const held = () => run.paused || run.intro || run.demo?.card || run.view?.finished && run.lesson.id !== 'frei' && hud.modal || run.view?.pause || run.view?.step?.kind === 'question';

/** One step of the simulated world, without drawing. */
function step(dt) {
  const r = run, c = r.boat.controls, k = r.keys; effects();
  if (r.demo) { r.demo.man.steer(dt); r.helm = c.rudder; } else {
  const want = r.touch ?? ((k.has('right') ? 1 : 0) - (k.has('left') ? 1 : 0)); // the tiller moves with the key and comes back to the middle
  r.helm += clamp(want - r.helm, -dt * (want ? 1.6 : 3), dt * (want ? 1.6 : 3)); if (r.auto == null) c.rudder = r.helm;
  if (k.has('in')) api.sheet('main', c.main - dt * .45); if (k.has('out')) api.sheet('main', c.main + dt * .45);
  if (k.has('jin')) api.sheet('jib', c.jib - dt * .45); if (k.has('jout')) api.sheet('jib', c.jib + dt * .45);
  }
  r.t += dt; const lines = r.moor ? r.moor.filter(l => r.flags.lines[l.flag]) : [];
  r.lines = lines; r.boat.step(dt, { t: r.t, wind: r.wind, current: { x: 0, z: 0 }, depthAt: r.world.depthAt, walls: r.port.walls, lines, fenders: r.flags.fenders });
  const s = r.boat.state;
  r.traffic.update(dt, { x: s.x, z: s.z, heading: s.heading, speed: s.speed, length: r.dims.length, beam: r.dims.beam, propulsion: s.engine ? 'engine' : 'sail', tack: s.tack, twd: s.twd, course: s.course, held: s.held }, { t: r.t });
  const events = r.boat.takeEvents(); for (const e of events) { hud.event(e); sound.event(e); }
  r.coach.update(dt, { t: r.t, state: s, controls: c, events, flags: r.flags, world: { harbour: r.port, mob: r.mob }, traffic: { situations: r.traffic.situations, events: r.traffic.takeEvents(), vessels: r.traffic.vessels } });
  r.view = r.coach.view;
  const last = r.track.at(-1); if (!last || r.t - last.t >= 1) { r.track.push({ t: r.t, x: s.x, z: s.z }); if (r.track.length > 3600) r.track.shift(); }
  const w = r.wake.at(-1); if (s.speed > .4 && (!w || Math.hypot(w.x - s.x, w.z - s.z) > .9)) { const h = s.heading * RAD, b = r.dims.length * .42; r.wake.push({ x: s.x - Math.sin(h) * b, z: s.z + Math.cos(h) * b, born: r.t, w0: r.dims.beam * .5 * Math.min(1, s.speed / 2) }); if (r.wake.length > 90) r.wake.shift(); }
}

const tmp = new THREE.Vector3(), eye = new THREE.Vector3(), aim = new THREE.Vector3();
function draw(dt) {
  const r = run, s = r.boat.state, w = r.world, h = s.heading * RAD, fx = Math.sin(h), fz = -Math.cos(h), t = r.t;
  const L = r.dims.length * .36, a = w.waveAt(s.x + fx * L, s.z + fz * L, t).y, b = w.waveAt(s.x - fx * L, s.z - fz * L, t).y, p = w.waveAt(s.x - fz * .8, s.z + fx * .8, t).y, q = w.waveAt(s.x + fz * .8, s.z - fx * .8, t).y;
  const g = r.model.group; g.position.set(s.x, (a + b + p + q) / 4 * .85, s.z); g.rotation.set(Math.atan2(a - b, 2 * L) * .7 + (s.pitch || 0) * RAD, -h, -s.heel * RAD + Math.atan2(p - q, 1.6) * .3, 'YXZ');
  r.model.set(s, t, r); w.setHull({ x: s.x, z: s.z, heading: s.heading, ...r.model.hull });
  // other vessels
  const seen = new Set();
  for (const v of r.traffic.vessels) {
    seen.add(v.id); let m = r.vessels.get(v.id); if (!m) { m = { model: createVessel(v.type, { seed: r.vessels.size + 7, quality: r.quality, length: v.length, beam: v.beam }) }; r.vessels.set(v.id, m); r.scene.add(m.model.group); }
    const vg = m.model.group, far = Math.hypot(v.x - s.x, v.z - s.z); vg.visible = far < 2500; if (!vg.visible) continue;
    vg.position.set(v.x, far < 500 ? w.waveAt(v.x, v.z, t).y * (v.length > 20 ? .15 : .7) : 0, v.z); vg.rotation.y = -v.heading * RAD; m.model.set({ boom: (v.boom || 0) * RAD, side: v.side, heel: (v.heel || 0) * RAD, time: t, speed: v.speed, windSpeed: s.tws, night: w.sky.night > .4 });
  }
  for (const [id, m] of r.vessels) if (!seen.has(id)) { r.scene.remove(m.model.group); m.model.dispose?.(); r.vessels.delete(id); }
  ropes(r, g); w.setWake(r.wake.length > 1 ? r.wake.map(o => ({ x: o.x, z: o.z, width: o.w0 + (t - o.born) * .16, age: t - o.born })) : null);
  const mk = r.view?.marker; r.marker.visible = !!mk && r.coachOn; if (mk) { r.marker.position.set(mk.x, .3, mk.z); r.marker.cone.position.y = 5.5 + Math.sin(performance.now() / 400) * .5; }
  look(r, s, g, dt);
  const m = r.wind.mean; w.update(t, dt, { windDir: m.dir, windSpeed: m.speed, focus: g.position });
  r.windView.update(t, dt, { wind: r.wind, x: s.x, z: s.z, night: w.sky.night, length: r.dims.length, waves: w.waveHeight });
  renderer.info.reset(); renderer.render(r.scene, r.camera);
}

function ropes(r, g) { // mooring lines, from the deck to the jetty
  const list = r.lines || []; g.updateMatrixWorld();
  while (r.ropes.length < list.length) { const m = new THREE.Mesh(new THREE.CylinderGeometry(.018, .018, 1, 6), new THREE.MeshStandardMaterial({ color: '#e8e2cf', roughness: .9 })); m.userData.own = true; r.scene.add(m); r.ropes.push(m); }
  r.ropes.forEach((m, i) => { const l = list[i]; m.visible = !!l; if (!l) return; const deck = r.dims.length > 7 ? 1 : .55; tmp.set(l.boat[0], deck, l.boat[1]).applyMatrix4(g.matrixWorld); eye.set(l.shore[0], r.port.walls.some(w => w.kind === 'quay' && Math.hypot((w.a[0] + w.b[0]) / 2 - l.shore[0], (w.a[1] + w.b[1]) / 2 - l.shore[1]) < 30) ? .9 : .7, l.shore[1]); aim.subVectors(eye, tmp); const n = aim.length() || 1; m.position.copy(tmp).addScaledVector(aim, .5); m.scale.set(1, n, 1); m.quaternion.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, aim.divideScalar(n)); });
}

function look(r, s, g, dt) {
  const c = r.cam, cam = r.camera; let d = s.heading - c.yaw; d = ((d + 540) % 360) - 180; c.yaw += d * (dt ? 1 - Math.exp(-dt * 1.6) : 1);
  const tall = cam.aspect < .8 ? 1.45 : 1, yaw = c.yaw * RAD;
  const mk = r.view?.marker; // a staged meeting: turn the view so that the other vessel can be seen, until the person turns it
  if (mk?.name === 'meeting') { if (c.met == null) { c.met = true; } if (c.met === true && c.mode === 'chase') { let to = Math.atan2(mk.x - s.x, s.z - mk.z) + .28 - yaw - c.az; to = Math.atan2(Math.sin(to), Math.cos(to)); c.az += to * .07; } } else c.met = null;
  if (c.mode === 'chase') {
    const az = yaw + c.az, D = c.dist * tall; eye.set(s.x - Math.sin(az) * D * Math.cos(c.el), 1 + D * Math.sin(c.el), s.z + Math.cos(az) * D * Math.cos(c.el)); eye.y = Math.max(eye.y, r.world.waveAt(eye.x, eye.z, r.t).y + .8);
    aim.set(s.x, r.model.mast * .36, s.z);
  } else if (c.mode === 'helm') { r.model.eye.getWorldPosition(eye); const a = s.heading * RAD + c.look; aim.set(eye.x + Math.sin(a) * 20, eye.y - 1.5 + c.tilt * 20, eye.z - Math.cos(a) * 20); } else { const D = c.dist * 3.4 * tall; eye.set(s.x, D, s.z + D * .22); aim.set(s.x, 0, s.z); }
  cam.position.copy(eye); cam.up.set(0, 1, 0); cam.lookAt(aim); cam.fov = c.mode === 'helm' ? 68 : 50; cam.updateProjectionMatrix();
}

function resize() { if (!run) return; const v = $('view'), w = v.clientWidth || innerWidth, h = v.clientHeight || innerHeight; renderer.setPixelRatio(run.ratio); renderer.setSize(w, h, false); run.camera.aspect = w / h; run.camera.updateProjectionMatrix(); }
addEventListener('resize', resize);

/** Lets `real` seconds go by. Returns how much time passed on the water. */
function tick(real) {
  const r = run; if (r.demo && !r.paused && !r.view.finished) { r.demo.talk(real); r.view = r.coach.view; r.fast = held() ? 1 : r.demo.pace(real); }
  const dt = held() ? 0 : real * Math.max(r.rate, r.fast); let left = dt;
  while (left > 1e-4) { const q = Math.min(left, .05); step(q); left -= q; r.demo?.look(); if (held()) break; }
  if (!dt) effects(); if (r.view.finished && !r.ended) { r.ended = true; hud.finish(); }
  return dt;
}

function loop(now) {
  const r = run; if (!r) return; r.raf = requestAnimationFrame(loop);
  const gap = (now - r.last) / 1000, real = Math.min(.25, gap); r.last = now;
  const dt = tick(real); draw(dt); sound.update(r.boat.state, { quiet: !!held(), camera: r.cam.mode }); if (now - r.hudAt > 66) { r.hudAt = now; hud.update(); }
  r.slow = gap > .8 ? 0 : real > .04 ? r.slow + 1 : Math.max(0, r.slow - 2); if (r.slow > 45 && r.ratio > .7) { r.slow = 0; r.ratio *= .82; resize(); } // a slow device gets fewer pixels; a covered window, drawn once a second, does not count
}
document.addEventListener('visibilitychange', () => { if (document.hidden && run) { api.pause(true); sound.rest(); } }); // a hidden page draws nothing, so it must fall silent here

// ------------------------------------------------------------------ keys, drag, wheel
const KEYS = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', KeyW: 'in', ArrowUp: 'in', KeyS: 'out', ArrowDown: 'out', KeyR: 'jin', KeyF: 'jout' };
const PRESS = { KeyP: () => api.pause(), KeyV: () => api.camera(), KeyX: () => api.wind(), KeyZ: () => api.rate(), KeyC: () => api.coach(), KeyI: () => api.engine(), KeyE: () => api.throttle(run.boat.controls.throttle + .2), KeyQ: () => api.throttle(run.boat.controls.throttle - .2), KeyT: () => api.auto(), KeyB: () => api.back(), KeyG: () => run.lesson.id !== 'frei' && !run.intro && api.show(), Enter: () => api.next(), Space: () => api.next(), KeyN: () => api.mute(), KeyM: () => hud.map(), KeyH: () => hud.help() };
addEventListener('keydown', e => {
  if (!run || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.code === 'Escape') { if (!hud.escape()) api.pause(); return; }
  if (/^(Enter|Space)$/.test(e.code) && e.target.closest?.('button,summary,a')) return;
  const input = e.target.closest?.('input,select'); if (input && e.code.startsWith('Arrow')) return;
  if (KEYS[e.code] && !hud.modal) { if (run.demo) hud.coachSails(); else run.keys.add(KEYS[e.code]); e.preventDefault(); } else if (!e.repeat && PRESS[e.code]) { PRESS[e.code](); hud.refresh(); } else if (/^(Digit|Numpad)[1-4]$/.test(e.code)) hud.pick(+e.code.slice(-1) - 1);
});
addEventListener('pointerdown', () => run && sound.wake()); // a phone may have stopped the sound, after a call for example
addEventListener('keyup', e => run?.keys.delete(KEYS[e.code])); addEventListener('blur', () => run?.keys.clear());
{
  const v = $('view'), on = new Map(); let pinch = 0;
  v.addEventListener('pointerdown', e => { on.set(e.pointerId, [e.clientX, e.clientY]); v.setPointerCapture(e.pointerId); pinch = 0; });
  v.addEventListener('pointermove', e => {
    const a = on.get(e.pointerId); if (!a || !run) return; const c = run.cam, dx = e.clientX - a[0], dy = e.clientY - a[1]; on.set(e.pointerId, [e.clientX, e.clientY]);
    if (on.size === 2) { const [p, q] = [...on.values()], d = Math.hypot(p[0] - q[0], p[1] - q[1]); if (pinch) zoom(pinch / d); pinch = d; return; }
    if (c.mode === 'helm') { c.look = clamp(c.look - dx * .005, -2.8, 2.8); c.tilt = clamp(c.tilt + dy * .004, -.7, 1); } else { if (c.met) c.met = 'mine'; c.az += dx * .006; c.el = clamp(c.el + dy * .005, .02, 1.45); }
  });
  for (const n of ['pointerup', 'pointercancel']) v.addEventListener(n, e => { on.delete(e.pointerId); pinch = 0; });
  const zoom = k => { const c = run.cam; c.dist = clamp(c.dist * k, run.dims.length * 1.1, 120); };
  v.addEventListener('wheel', e => { if (!run) return; e.preventDefault(); zoom(Math.exp(e.deltaY * .0012)); }, { passive: false });
}

window.sim = { api, tick(s) { tick(s); hud.update(); }, step: (sec, dt = .05) => { for (let i = 0; i < sec / dt && !held(); i++) step(dt); hud.update(); }, draw: () => { draw(0.02); return { ...renderer.info.render }; }, stopLoop() { cancelAnimationFrame(run.raf); }, get D() { return D; } }; // for tests
boot().catch(e => { console.error(e); $('menu').textContent = tx('Der Simulator konnte nicht geladen werden. Bitte lade die Seite neu.', 'The simulator could not be loaded. Please reload the page.'); });
export { liveWeather, portsFor };
