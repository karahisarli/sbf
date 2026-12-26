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
import { createCoach, resolveStart, mooringLines, portsFor, wayPoint, norm180, norm360, KN } from '../site/sim/coach.js';

const read = p => JSON.parse(readFileSync(new URL('../site/' + p, import.meta.url)));
const common = read('sim/data/lessons.json'), manoeuvres = read('sim/data/manoeuvres.json');
const training = read('sim/data/harbour.json'), questions = read('data/questions.json'), boats = read('sim/data/boats.json');
const DT = 1 / 20, LIMIT = 2000, RAD = Math.PI / 180;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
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
  let steps = lesson.stages ? lesson.stages.find(s => s.id === stage).steps : lesson.steps;
  const one = { ...lesson, ...(lesson.stages && !whole ? { stages: lesson.stages.filter(s => s.id === stage) } : {}) };
  const coach = createCoach({ lesson: one, manoeuvres, questions, common, harbour, start, stage, dims, seed });
  const air = createWind({ ...start.wind, seed }), limit = whole ? 5000 : LIMIT;
  const traffic = createTraffic({ port: harbour, level: start.traffic, seed, depthAt, wind: air });
  const launch = (at, controls) => { boat = createBoat(set, at); Object.assign(boat.controls, controls); c = boat.controls; s = boat.state; };
  let key = null, boat, c, s; launch(start, start.controls);
  const flags = structuredClone(start.flags);
  const dock = start.targets.dock || { ...harbour.berths.home, heading: norm360(harbour.berths.home.heading + 180), side: 0, wall: harbour.berths.home.wall || 'steg-b' };
  let t = 0, mob = null, lines = null, bot = {}, stepId = null, since = 0, wait = 0, retries = 0, engineI = 0, hdgI = 0;
  let feel = 1, told = 0; // the helmsman learns from what the coach explains
  const visits = {}, moored = () => {
    if (!flags.lines.bow && !flags.lines.stern) { lines = null; return []; }
    lines ??= mooringLines(s, harbour, dims);
    return lines.filter(l => flags.lines[l.flag]);
  };

  // ---------------------------------------------- hands of the helmsman
  const sailing = () => s.mainHoist > 0.5 && !c.engine;
  let want = start.heading;
  const heading = (h, gain = 0.035) => {
    want = h; if (swerve) h = norm360(h + swerve.turn);
    const e = norm180(h - s.heading); hdgI = clamp(hdgI + e * DT * 0.002, -0.4, 0.4); if (Math.abs(e) > 25) hdgI = 0;
    const back = s.speed < -0.05 ? -1 : 1;
    c.rudder = clamp(back * (e * gain - s.yawRate * 0.03 + hdgI), -1, 1);
  };
  const side = () => (s.twa >= 0 ? 1 : -1);
  const sail = (angle, sd = side()) => heading(s.twd - sd * angle); // angle to the true wind, sd = side of the wind
  const throttle = kn => {
    if (swerve) kn *= swerve.pace;
    const e = kn / KN - s.speed; engineI = clamp(engineI + e * DT * 0.06, -0.3, 0.5);
    c.throttle = clamp(e * 0.9 + engineI, -0.6, 0.7);
  };
  const coast = () => { c.throttle = 0; engineI = 0; };
  const to = p => norm360(Math.atan2(p.x - s.x, -(p.z - s.z)) / RAD);
  const far = p => Math.hypot(p.x - s.x, p.z - s.z);
  const downwindOf = (p, d, across = 0) => { const w = start.wind.dir * RAD, ux = Math.sin(w), uz = -Math.cos(w); return { x: p.x - ux * d - uz * across, z: p.z - uz * d + ux * across }; };
  const goto = p => { // sail to a point, beating or avoiding a dead run when needed
    if (Math.abs(s.twa) < 36 && s.speed < 0.4) bot.irons = true;
    if (bot.irons) { // stuck: back the jib, rudder reversed while drifting astern
      if (!c.autoTrim) { c.main = 1; c.jib = 0.2; c.jibSide = s.twa >= 0 ? 'starboard' : 'port'; }
      c.rudder = -side() * (s.speed < -0.05 ? -0.8 : 0.8);
      if (Math.abs(s.twa) < 52) return;
      bot.irons = false; if (stepId === 'ran') c.jibSide = 'auto';
    }
    const rel = norm180(s.twd - to(p)), a = Math.abs(rel);
    if (a < 48) {
      if (!bot.board) bot.board = side();
      if (rel * bot.board < 0 && a > 40) bot.board = -bot.board;
      sail(48, bot.board);
    } else { bot.board = 0; sail(Math.min(a, 155), a > 155 ? side() : Math.sign(rel)); }
  };
  // Look out: when the rules or the last moment ask for it, take the smallest change that keeps clear.
  let swerve = null, swerveUntil = 0;
  const lookout = () => {
    const urgent = traffic.situations.some(o => (o.duty === 'give-way' && o.tcpa < 38) || o.phase === 'last-moment') || !harbourIs(s) && traffic.vessels.some(o => o.type === 'ferry' && far(o) < 80);
    if (!urgent) { if (t > swerveUntil) swerve = null; return; }
    if (t < swerveUntil - 2) return;
    const base = want, inside = coach.view.step && harbourIs(s), both = traffic.situations.some(o => o.both);
    let best = null;
    for (const turn of inside ? [0, 12, -12] : [0, 20, 30, -30, 45, -45, 60, -60, 80, -80, ...(sailing() ? [] : [120, -120, 170])]) for (const pace of sailing() ? [1] : [1, 0.5, 0]) {
      const h = base + turn, v = Math.max(s.speed, 0.5) * pace, twa = norm180(s.twd - h);
      if (sailing() && (Math.abs(twa) < 42 || Math.abs(twa) > 160 || twa * s.twa < 0)) continue;
      if (depthAt(s.x + Math.sin(h * RAD) * 40, s.z - Math.cos(h * RAD) * 40) < 2.5 && !inside) continue;
      let cost = Math.abs(turn) / 60 + (1 - pace) * 0.7 + (both && turn < 12 ? 5 : 0);
      for (const o of traffic.vessels) {
        const need = (o.type === 'ferry' ? inside ? 12 : 60 : inside ? 7 : 20) + (o.length + dims.length) / 2;
        let d = Infinity, end = 0;
        for (let q = 2; q < 45; q += 1.5) d = Math.min(d, end = Math.hypot(s.x + Math.sin(h * RAD) * v * q - o.x - o.vx * q, s.z - Math.cos(h * RAD) * v * q - o.z - o.vz * q));
        if (d < need) cost += 6 * (1 - d / need) + (d < need / 2 ? 6 : 0) + 4 * Math.max(0, 1 - end / need);
      }
      if (!best || cost < best.cost) best = { turn, pace, cost };
    }
    swerve = best; swerveUntil = t + 3;
  };
  const harbourIs = p => { const m = harbour.entrance, o = m.out * RAD; return (p.x - (m.a[0] + m.b[0]) / 2) * Math.sin(o) - (p.z - (m.a[1] + m.b[1]) / 2) * Math.cos(o) < 25; };
  const pt = a => ({ x: a[0], z: a[1] }), sea = pt(harbour.fairway.at(-1)), open = pt(harbour.openWater), passage = { x: (sea.x + open.x) / 2, z: (sea.z + open.z) / 2 };
  const way = (dir, ahead) => heading(to(wayPoint(harbour, s, dir, ahead)));
  const wallSide = h => { const w = harbour.walls.find(o => o.id === dock.wall), dx = w.b[0] - w.a[0], dz = w.b[1] - w.a[1], k = clamp(((dock.x - w.a[0]) * dx + (dock.z - w.a[1]) * dz) / (dx * dx + dz * dz), 0, 1); return Math.sign((w.a[0] + dx * k - dock.x) * Math.cos(h * RAD) + (w.a[1] + dz * k - dock.z) * Math.sin(h * RAD)); };
  const cruiseSail = sd => { // about a beam reach, on the side that keeps us in open water
    if (side() !== sd) return sail(48, sd);
    const [a, b] = [68, 115].map(q => { const h = (s.twd - sd * q) * RAD; return Math.hypot(s.x + Math.sin(h) * 60 - open.x, s.z - Math.cos(h) * 60 - open.z); });
    bot.reach ??= far(open) < 200 ? 90 : a < b ? 68 : 115; sail(bot.reach, sd);
  };
  const alongside = p => { // follow the line of the berth, then stop beside it
    const h = p.heading * RAD, fx = Math.sin(h), fz = -Math.cos(h), dx = p.x - s.x, dz = p.z - s.z;
    const ahead = dx * fx + dz * fz, right = dx * Math.cos(h) + dz * Math.sin(h);
    if (ahead > 9) { heading(p.heading + clamp(right * 5, -45, 45)); throttle(clamp(0.9 + ahead * 0.05, 1.3, 2.6)); return; }
    heading(p.heading + clamp(right * 14, -25, 25), 0.05);
    if (ahead > 0.6 || Math.abs(right) > 0.6 && ahead > -3) throttle(clamp(ahead * 0.22, 0.75, 1.5)); else throttle(0);
  };

  // What to do in a step. Every rule reads like an instruction a learner could follow.
  const jobs = {
    fahren: () => sail(90), halbwind: () => sail(90), gerade: () => sail(90), normal: () => sail(90), start: () => sail(90), staerker: () => sail(48),
    luven: () => sail(48), 'am-wind': () => sail(48), fahrt: () => { if (lesson.id === 'mob-motor') { heading(bot.h0); throttle(3.2); return; } sail(lesson.id === 'wende' || lesson.id === 'kaltstart' ? 49 : 85); }, 'fahrt-2': () => sail(49), 'erster-schlag': () => sail(47),
    fallen: () => sail(135), raumschots: () => sail(140), 'vorm-wind': () => sail(171), 'im-wind': () => sail(5), raum: () => sail(142), 'raum-neu': () => sail(140),
    'nach-vorn': () => sail(95), schwaecher: () => sail(155),
    auffieren: () => { sail(75); c.main = clamp(c.main + DT * 0.1, 0, 1); },
    dichtholen: () => { sail(75); c.main += clamp(s.mainIdeal - c.main, -DT * 0.15, DT * 0.15); },
    'zu-dicht': () => { sail(75); c.main = clamp(c.main - DT * 0.15, 0, 1); },
    'gross-gut': () => jobs.dichtholen(), 'fock-gut': () => { jobs.dichtholen(); c.jib += clamp(s.jibIdeal - c.jib, -DT * 0.2, DT * 0.2); },
    'neuer-kurs': () => { jobs['fock-gut'](); sail(135); },
    wenden: () => sail(48, bot.first), ziel: () => goto(start.targets.luv),
    'durch-den-wind': () => sail(48, -bot.first), 'neuer-bug': () => sail(lesson.id === 'halse' ? 140 : 49), fertig: () => sail(49),
    'schot-dicht': () => { sail(150); c.main = clamp(c.main - DT * 0.5, 0, 1); },
    'heck-durch-den-wind': () => sail(155, -bot.first),
    'schot-auf': () => { sail(140); c.main = clamp(c.main + DT * 0.8, 0, 1); },
    anluven: () => sail(48), abfallen: () => sail(lesson.id === 'kaltstart' ? 75 : 135),
    lee: () => { const p = lesson.id === 'aufschiesser' ? harbour.buoys[0] : null; goto(downwindOf(p ? { x: p.at[0], z: p.at[1] } : mob || dock, boatId === 'yacht' ? 24 : 13 + (visits.lee % 3) * 2)); },
    ran: () => (lesson.id === 'mob-motor' ? ranEngine() : ranSail()),
    drehen: () => sail(50, -bot.first), ruhe: () => { c.rudder = side() * (s.speed > -0.05 ? 0.9 : -0.3); },
    'bug-dreht': () => { c.rudder = s.speed < -0.05 ? side() * 0.8 : 0; },
    abstand: () => { if (lesson.id === 'mob-motor') { const p = downwindOf(mob, dims.length * 4.2); heading(to(p)); throttle(3); } else sail(130); },
    // engine
    voraus: () => { heading(bot.h0); throttle(3.2); }, 'voraus-2': () => { heading(bot.h0); throttle(3.2); }, auskuppeln: () => { c.rudder = 0; coast(); },
    aufstoppen: () => { c.rudder = 0; c.throttle = -0.4; }, radeffekt: () => { c.rudder = 0; c.throttle = -0.7; },
    frei: () => {
      if (lesson.stages) { const h = harbour.berths.home.heading; if (Math.hypot(s.x - dock.x, s.z - dock.z) < 7) heading(h - wallSide(h) * 8); else way('out', 14); } else heading(dock.heading - wallSide(dock.heading) * (Math.abs(s.x - 140) < 1.5 + dims.beam / 2 + 1.2 ? 8 : 25));
      throttle(1.6);
    },
    'zur-ausfahrt': () => { way('out', 14); throttle(2.6); }, hinaus: () => { way('out', 16); throttle(2.8); },
    'freies-wasser': () => { heading(to(passage)); throttle(4.5); }, 'vor-die-einfahrt': () => { heading(to(sea)); throttle(far(sea) > 60 ? 5 : 3); },
    'in-den-wind': () => { if (mob) { heading(to(mob)); throttle(2); } else { heading(s.twd); throttle(1.6); } },
    'gross-oben': () => { heading(s.twd); throttle(1.6); }, unten: () => { heading(s.twd); throttle(1.6); },
    einlaufen: () => { way('in', 16); throttle(2.6); },
    anfahren: () => approach(), laengsseits: () => approach(),
    'kurs-1': () => { heading(start.courses.c1); throttle(3.2); }, 'kurs-2': () => { heading(start.courses.c2); throttle(3.2); }, marke: () => { heading(to(pt(harbour.buoys[1].at))); throttle(3.2); },
    // meetings with other vessels
    kurs: () => {
      if (coach.view.marker?.name === 'openWater') bot.back = true; else if (far(open) < 230) bot.back = false;
      if (bot.back) { if (sailing()) goto(open); else { heading(to(open)); throttle(3.4); } bot.hold = bot.reach = null; bot.sd = null; return; }
      if (sailing()) cruiseSail(/^backbord/.test(stepId) ? -1 : /^steuerbord/.test(stepId) ? 1 : bot.sd ??= side()); else { bot.hold ??= far(open) > 220 ? to(open) : s.heading; heading(bot.hold); throttle(3.4); } },
    sehen: () => { if (coach.view.marker?.name === 'openWater') { if (sailing()) goto(open); else { heading(to(open)); throttle(3.4); } bot.hold = to(open); bot.reach = null; return; } if (sailing()) { bot.reach ??= clamp(Math.abs(s.twa), 60, 120); sail(bot.reach); } else { bot.hold ??= s.heading; heading(bot.hold); throttle(3.4); } }, handeln: () => jobs.sehen(),
  };
  function approach() {
    if (lesson.stages && !bot.last) { // along the fairway, then to a point well before the berth and a little off the jetty
      const h = dock.heading * RAD, off = wallSide(dock.heading) * 2, pre = { x: dock.x - Math.sin(h) * 19 - Math.cos(h) * off, z: dock.z + Math.cos(h) * 19 - Math.sin(h) * off };
      const straight = Math.abs(norm180(to(pre) - to(wayPoint(harbour, s, 'in', 14)))) < 40;
      if (far(pre) < 6 || bot.pre && (s.x - pre.x) * Math.sin(h) - (s.z - pre.z) * Math.cos(h) > 0) bot.last = true;
      if (far(pre) < 24 && (straight || bot.pre)) { bot.pre = true; heading(to(pre)); } else way('in', 14);
      throttle(2); if (far(dock) > 14) return;
    }
    alongside(dock);
    if (boatId === 'yacht' && Math.abs(norm180(want - s.heading)) > 28 && s.speed < 1.4 && far(dock) > 8) c.throttle = 0.4; // a burst ahead makes the rudder work
  }
  const trimmed = on => { c.main += clamp((on ? s.mainIdeal : 1) - c.main, -DT * 0.5, DT); c.jib += clamp((on ? s.jibIdeal : 1) - c.jib, -DT * 0.5, DT); };
  function ranSail() { // sail up until the way left fits the speed, then free the sheets and shoot up
    const p = lesson.id === 'aufschiesser' ? pt(harbour.buoys[0].at) : lesson.id === 'anlegen-segel' ? dock : mob, d = far(p), kn = s.speed * KN;
    const rel = Math.abs(norm180(s.twd - to(p))), quay = p === dock, run = boatId === 'yacht' ? 5 : quay ? 2.9 : 2.7, gap = Math.abs(s.x - 140) - 1.5;
    c.autoTrim = false;
    if (quay && !dock.bowIn ? gap < 5.5 * feel : d < run * kn * feel) bot.shoot = true;
    if (kn < 0.8 && d > 6 && rel > 46) bot.shoot = false;
    if (bot.shoot) { heading(quay && !dock.bowIn ? s.twd : to(p), 0.05); trimmed(false); } else { goto(p); trimmed(!quay || kn < 2.4); }
  }
  function ranEngine() {
    heading(to(mob)); const d = far(mob);
    if (d < dims.length * 1.4 || bot.cut) { bot.cut = s.speed * KN > 0.35 || d < dims.length * 0.75; coast(); } else throttle(clamp(d * 0.09, 1.7, 2.6));
  }
  const pickCommand = def => {
    if (typeof def.want === 'string') return def.want;
    const ahead = Math.abs(s.twa) < 90;
    return { 'erste-leine': ahead ? 'achterleine-los' : 'vorleine-los', 'zweite-leine': flags.lines.bow ? 'vorleine-los' : 'achterleine-los', 'erste-fest': ahead ? 'vorleine-fest' : 'achterleine-fest', 'zweite-fest': flags.lines.bow ? 'achterleine-fest' : 'vorleine-fest' }[def.id];
  };

  let holdNow = null;
  const trace = [];
  const hits = [], done = new Set();
  while (t < limit) {
    const v = coach.view;
    if (v.finished) break;
    if (v.stage) steps = lesson.stages.find(o => o.id === v.stage.id).steps;
    if (v.step && (v.stage?.id || '') + v.step.id !== key) {
      key = (v.stage?.id || '') + v.step.id;
      if (process.env.TRACE) trace.push(`${t.toFixed(1).padStart(6)} ${v.step.id.padEnd(24)} x ${s.x.toFixed(0)} z ${s.z.toFixed(0)} hdg ${s.heading.toFixed(0)} twa ${(s.twa ?? 0).toFixed(0)} kn ${(s.speed * KN).toFixed(1)} main ${c.main.toFixed(2)}`);
      stepId = v.step.id; since = t; wait = 0; visits[stepId] = (visits[stepId] || 0) + 1;
      const keep = { last: bot.last, pre: bot.pre, first: bot.first, job: bot.job, h0: bot.h0 ?? s.heading }; bot = keep; if (/sehen|handeln/.test(stepId)) { bot.hold = bot.job && holdNow; }
      const def = steps.find(o => o.id === stepId);
      if (def.remember || stepId === 'wenden' && lesson.id === 'kreuzen') bot.first = side() * (stepId === 'wenden' ? -1 : 1);
    }
    if (v.mistakes.length > told) { told = v.mistakes.length; feel = clamp(feel * (/zu schnell/.test(v.mistakes.at(-1).de) ? 1.2 : /stehen geblieben|Das Boot steht/.test(v.mistakes.at(-1).de) ? 0.88 : 1), 0.5, 2); }
    if (v.needRetry || t - since > (lesson.stages ? 420 : 240)) { since = t; coach.retry(); }
    if (v.step) {
      const def = steps.find(o => o.id === stepId), base = stepId.replace(/^(zweite|h|backbord|steuerbord|luv-lee|ueberholen|kreuzen|entgegen|segler|schiff)-/, '');
      wait += DT;
      if (def.kind === 'command' && wait > 1) { wait = 0; coach.command(pickCommand(def)); }
      if (def.kind === 'choice' && wait > 2) { wait = 0; if (!done.has(stepId)) { done.add(stepId); coach.command(def.options.find(o => o.id !== def.want).id); } else coach.command(def.want); } // wrong once, to read why
      if (def.kind === 'checklist' && wait > 0.8) { wait = 0; const next = v.actions.find(a => !a.done && !(def.items.find(i => i.id === a.id).after || []).some(id => !v.actions.find(o => o.id === id).done)); if (next) coach.action(next.id); }
      if (def.kind === 'info' && wait > 1) coach.action('continue');
      if (def.kind === 'question' && wait > 0.5) { if (v.question.chosen == null) coach.answer(v.question.a.findIndex(a => a === official.get(v.question.id).a[0])); else coach.action('continue'); }
      if (def.kind === 'state') {
        if (lesson.id === 'fahren-stoppen' && base === 'wenden') { c.rudder = 1; c.throttle = Math.floor((t - since) / 7) % 2 ? -0.6 : 0.6; if (c.throttle < 0) c.rudder = 0; bot.job = null; } else {
          assert.ok(jobs[base], `no helmsman job for ${lesson.id}/${base}`); bot.job = jobs[base];
        }
      }
      if (base === 'bergen') bot.job = null;
      lookout();
      // a passenger ship on its way through the entrance: wait well clear of it
      const g = pt(harbour.entrance.a.map((q, k) => (q + harbour.entrance.b[k]) / 2)), ship = traffic.vessels.find(o => o.type === 'ferry' && o.phase !== 'dock' && Math.hypot(o.x - g.x, o.z - g.z) < 170);
      const waits = ship && !bot.last && far(g) > 58 && far(ship) > 30 && ['zur-ausfahrt', 'hinaus', 'anfahren', 'vor-die-einfahrt', 'einlaufen'].includes(stepId);
      if (waits) { since += DT; if (Math.abs(s.speed) < 0.3) heading(s.twd); else c.rudder = 0; swerve = null; throttle(0); }
      else if (bot.job) bot.job(); else if (!s.held && s.mainHoist < 0.1 && c.engine) { c.rudder = 0; if (def.kind !== 'state') coast(); if (harbourIs(s) && lesson.stages && s.speed > 0.2) way('out', 14); } else if (s.mainHoist > 0.5 && def.kind !== 'state') { bot.keep ??= Math.max(45, Math.abs(s.twa)); if (lesson.id !== 'im-wind-stecken') sail(Math.min(bot.keep, 150)); }
      // while talking to the crew at the jetty or beside the person: hold still
      if (def.kind !== 'state' && ['laengsseits', 'ran', 'frei'].some(id => bot.job === jobs[id])) {
        if (c.engine && flags.lines.bow === false && bot.job === jobs.laengsseits) approach(); else { coast(); c.rudder = 0; }
      }
    }
    for (const e of coach.effects()) {
      if (e.type === 'set') Object.assign(c, e.controls);
      if (e.type === 'flags') { const { lines: l, ...rest } = e.flags; Object.assign(flags, rest); Object.assign(flags.lines, l); }
      if (e.type === 'place') { launch(e, e.controls); Object.assign(flags, structuredClone(e.flags)); lines = null; bot = {}; retries++; }
      if (e.type === 'encounter') { const id = traffic.encounter(e.args); if (process.env.TRACE) trace.push(`${t.toFixed(1).padStart(6)}   meeting ${JSON.stringify(e.args)} -> ${id}`); }
      if (e.type === 'mob') mob = e.clear ? null : { x: e.x, z: e.z };
    }
    boat.step(DT, { t, wind: air, current: { x: 0, z: 0 }, depthAt, walls: harbour.walls, lines: moored(), fenders: flags.fenders });
    t += DT;
    traffic.update(DT, { x: s.x, z: s.z, heading: s.heading, speed: s.speed, length: dims.length, beam: dims.beam, propulsion: s.engine ? 'engine' : 'sail', tack: s.tack, twd: s.twd, tws: s.tws, course: s.course, held: s.held }, { t });
    const met = traffic.takeEvents(); hits.push(...met.filter(e => e.type === 'collision'));
    holdNow = s.heading;
    if (process.env.TRACE) for (const e of met) { const o = traffic.vessels.find(q => q.id === e.vessel) || {}; trace.push(`${t.toFixed(1).padStart(6)}   ${e.type} ${e.vessel} ${e.rule} at ${o.x?.toFixed(0)},${o.z?.toFixed(0)} hdg ${o.heading?.toFixed(0)} ${o.speed?.toFixed(1)} m/s ${o.phase || ''}, own ${s.x.toFixed(0)},${s.z.toFixed(0)} hdg ${s.heading.toFixed(0)} ${s.speed.toFixed(1)} m/s${swerve ? ' swerve ' + swerve.turn + ' pace ' + swerve.pace : ''}`); }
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
