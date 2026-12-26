// A scripted helmsman completes every lesson and every stage of the cold start with the real
// physics and the real coach, without a browser. Prints the simulated time.
// Every lesson runs with every allowed boat; in the training harbour, in a turned copy of it (entrance
// facing 300 degrees) and in every port under data/ports, always with the traffic the lesson asks for.
// LESSON=wende PORT=lindau BOAT=yacht TRACE=1 node --test tests/lessons.test.mjs   shows one lesson step by step.
// SWEEP=1 SEED=2 ...   tries four wind directions everywhere with another gust pattern.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { createBoat, createWind } from '../site/sim/physics.js';
import { createTraffic } from '../site/sim/traffic.js';
import { createCoach, resolveStart, mooringLines, norm360, KN } from '../site/sim/coach.js';
import { createHelmsman } from '../site/sim/helmsman.js';

const read = p => JSON.parse(readFileSync(new URL('../site/' + p, import.meta.url)));
const common = read('sim/data/lessons.json'), manoeuvres = read('sim/data/manoeuvres.json');
const training = read('sim/data/harbour.json'), questions = read('data/questions.json'), boats = read('sim/data/boats.json');
const DT = 1 / 20, LIMIT = 2000, RAD = Math.PI / 180;
const official = new Map(questions.questions.map(q => [q.id, q]));

// The real shore and depths, without the drawing library.
registerHooks({ resolve: (name, context, next) => (name === 'three' ? { url: 'data:text/javascript,export default 0', shortCircuit: true } : next(name, context)) });
async function realDepth(port) {
  const { loadLand } = await import('../site/sim/world/land.js'), before = globalThis.fetch;
  globalThis.fetch = async path => new Response(readFileSync(new URL('../site' + path, import.meta.url)));
  try { return (await loadLand('/sim/', port)).depthAt; } finally { globalThis.fetch = before; }
}
/** The training harbour turned round, so that nothing can rely on an entrance facing south. */
function turnedPort(out) {
  const a = (out - training.entrance.out) * RAD, c = Math.cos(a), n = Math.sin(a), p = ([x, z]) => [x * c - z * n, x * n + z * c];
  const port = structuredClone(training), { walls, entrance: e, basin } = port, h = port.berths.home;
  port.id = 'gedreht'; port.name = { de: 'Gedreht', en: 'Turned', tr: 'Dönük' };
  port.walls = walls.filter(w => w.id !== 'uebungssteg').map(w => ({ ...w, a: p(w.a), b: p(w.b) }));
  port.entrance = { ...e, a: p(e.a), b: p(e.b), out };
  port.basin = { polygon: basin.polygon.map(p), depth: basin.depth };
  const [x, z] = p([h.x, h.z]); port.berths = { home: { ...h, x, z, heading: norm360(h.heading + out - e.out) } };
  port.fairway = port.fairway.map(p); port.openWater = p(port.openWater); port.buoys = port.buoys.map(b => ({ ...b, at: p(b.at) }));
  delete port.shoreZ;
  return { port, back: (X, Z) => [X * c + Z * n, -X * n + Z * c] };
}
const ports = [];
ports.push({ port: training, depthAt: await realDepth(training) });
{ const { port, back } = turnedPort(300), d = ports[0].depthAt; ports.push({ port, depthAt: (x, z) => d(...back(x, z)) }); }
for (const f of readdirSync(new URL('../site/sim/data/ports/', import.meta.url)).filter(f => f.endsWith('.json')).sort()) {
  const port = read('sim/data/ports/' + f); ports.push({ port, depthAt: await realDepth(port) });
}

function simulate({ port: harbour, depthAt }, lesson, boatId, wind, stage, whole, seed = 1) {
  const set = boats[boatId], dims = { length: set.length, beam: set.beam };
  const start = resolveStart(lesson, wind, harbour, { stage, dims, boat: boatId });
  const one = { ...lesson, ...(lesson.stages && !whole ? { stages: lesson.stages.filter(s => s.id === stage) } : {}) };
  const coach = createCoach({ lesson: one, manoeuvres, questions, common, harbour, start, stage, dims, seed });
  const air = createWind({ ...start.wind, seed }), limit = whole ? 5000 : LIMIT;
  const traffic = createTraffic({ port: harbour, level: start.traffic, seed, depthAt, wind: air });
  const launch = (at, controls) => { boat = createBoat(set, at); Object.assign(boat.controls, controls); c = boat.controls; s = boat.state; };
  let boat, c, s; launch(start, start.controls);
  const flags = structuredClone(start.flags);
  let t = 0, mob = null, lines = null, retries = 0;
  const moored = () => {
    if (!flags.lines.bow && !flags.lines.stern) { lines = null; return []; }
    lines ??= mooringLines(s, harbour, dims);
    return lines.filter(l => flags.lines[l.flag]);
  };

  const man = createHelmsman({ lesson, port: harbour, depthAt, start, dims, boatId, coach, now: () => ({ boat, flags, mob, traffic, t }), right: id => official.get(id).a[0], wrongFirst: true });
  const trace = [], hits = [];
  while (t < limit) {
    if (coach.view.finished) break;
    if (man.read() && process.env.TRACE) trace.push(`${t.toFixed(1).padStart(6)} ${coach.view.step.id.padEnd(24)} x ${s.x.toFixed(0)} z ${s.z.toFixed(0)} hdg ${s.heading.toFixed(0)} twa ${(s.twa ?? 0).toFixed(0)} kn ${(s.speed * KN).toFixed(1)} main ${c.main.toFixed(2)}`);
    man.talk(DT); man.steer(DT);
    for (const e of coach.effects()) {
      if (e.type === 'set') Object.assign(c, e.controls);
      if (e.type === 'flags') { const { lines: l, ...rest } = e.flags; Object.assign(flags, rest); Object.assign(flags.lines, l); }
      if (e.type === 'place') { launch(e, e.controls); Object.assign(flags, structuredClone(e.flags)); lines = null; man.placed(); retries++; }
      if (e.type === 'encounter') { const id = traffic.encounter(e.args); if (process.env.TRACE) trace.push(`${t.toFixed(1).padStart(6)}   meeting ${JSON.stringify(e.args)} -> ${id}`); }
      if (e.type === 'mob') mob = e.clear ? null : { x: e.x, z: e.z };
    }
    boat.step(DT, { t, wind: air, current: { x: 0, z: 0 }, depthAt, walls: harbour.walls, lines: moored(), fenders: flags.fenders });
    t += DT;
    traffic.update(DT, { x: s.x, z: s.z, heading: s.heading, speed: s.speed, length: dims.length, beam: dims.beam, propulsion: s.engine ? 'engine' : 'sail', tack: s.tack, twd: s.twd, tws: s.tws, course: s.course, held: s.held }, { t });
    const met = traffic.takeEvents(); hits.push(...met.filter(e => e.type === 'collision'));
    if (process.env.TRACE) for (const e of met) { const o = traffic.vessels.find(q => q.id === e.vessel) || {}; trace.push(`${t.toFixed(1).padStart(6)}   ${e.type} ${e.vessel} ${e.rule} at ${o.x?.toFixed(0)},${o.z?.toFixed(0)} hdg ${o.heading?.toFixed(0)} ${o.speed?.toFixed(1)} m/s ${o.phase || ''}, own ${s.x.toFixed(0)},${s.z.toFixed(0)} hdg ${s.heading.toFixed(0)} ${s.speed.toFixed(1)} m/s${man.swerve ? ' swerve ' + man.swerve.turn + ' pace ' + man.swerve.pace : ''}`); }
    coach.update(DT, { t, state: s, controls: c, events: boat.takeEvents(), world: { mob }, flags, traffic: { situations: traffic.situations, events: met, vessels: traffic.vessels } });
    assert.ok(Number.isFinite(s.x + s.z + s.heading + s.speed), 'physics gave NaN');
  }
  const v = coach.view;
  return { finished: v.finished, t, mistakes: v.mistakes.map(m => m.de), trace, stuck: v.step?.id, retries, s, hits: hits.map(e => `${e.vessel}${e.rule ? ' ' + e.rule : ''}`), reach: Math.hypot(s.x, s.z) };
}

const cases = [], add = (at, l, boat, dir, stage, whole) => cases.push({ at, l, boat, stage, whole, wind: { dir: norm360(dir), speed: l.wind.speed / KN, gust: l.wind.gust / KN } });
for (const at of ports) for (const l of common.lessons) {
  if (l.ports && !l.ports.includes(at.port.id)) continue;
  const base = l.wind.dir, dirs = process.env.SWEEP ? [0, 90, 180, 270] : at.port !== training ? [base] : l.stages ? [base, 200] : l.ports ? [base, 200, 95, 290] : [base, base + 130];
  for (const boat of l.boats) for (const dir of dirs) {
    if (at.port !== training && boat !== l.boats[0] && !process.env.SWEEP) continue;
    for (const st of l.stages || [{}]) add(at, l, boat, dir, st.id);
    if (l.stages) add(at, l, boat, dir, l.stages[0].id, true); // the whole trip in one go
  }
}
const seed = +(process.env.SEED || 1), { LESSON, PORT, BOAT, WIND } = process.env;
for (const { at, l, boat, stage, whole, wind } of cases) {
  const name = l.id + (whole ? '/ganz' : stage ? '/' + stage : '');
  if (LESSON && !name.startsWith(LESSON) || PORT && at.port.id !== PORT || BOAT && boat !== BOAT || WIND && +WIND !== wind.dir) continue;
  test(`${name}, ${boat}, ${at.port.id}, wind from ${wind.dir}`, () => {
    const r = simulate(at, l, boat, wind, stage, whole, seed);
    if (process.env.TRACE) console.log(r.trace.join('\n'));
    console.log(`${name.padEnd(24)} ${boat.padEnd(5)} ${at.port.id.padEnd(11)} wind ${String(wind.dir).padStart(3)}  ${r.finished ? 'done' : 'STUCK at ' + r.stuck}  ${Math.round(r.t)} s  retries: ${r.retries}  explained mistakes: ${r.mistakes.length}${r.mistakes.length ? '  (' + [...new Set(r.mistakes.map(m => m.slice(0, 40)))].join(' / ') + ')' : ''}${r.hits.length ? '  COLLISIONS: ' + r.hits.join(', ') : ''}`);
    assert.ok(r.finished, `${name} stuck at ${r.stuck} after ${Math.round(r.t)} s`);
  });
}
