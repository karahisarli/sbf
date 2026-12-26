import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createCoach, resolveStart, check, measure, mooringLines, portsFor, wayPoint, PORTS, norm180, DIMS, KN } from '../site/sim/coach.js';

const read = p => JSON.parse(readFileSync(new URL('../site/' + p, import.meta.url)));
const common = read('sim/data/lessons.json'), manoeuvres = read('sim/data/manoeuvres.json');
const harbour = read('sim/data/harbour.json'), questions = read('data/questions.json');
const ports = [harbour, ...readdirSync(new URL('../site/sim/data/ports/', import.meta.url)).filter(f => f.endsWith('.json')).map(f => read('sim/data/ports/' + f))];
const lesson = id => common.lessons.find(l => l.id === id);
const allSteps = common.lessons.flatMap(l => (l.stages || [{ id: '', steps: l.steps }]).flatMap(st => st.steps.map(s => ({ l, st, s, at: `${l.id}/${st.id}/${s.id}` }))));

const snapshot = (state = {}, controls = {}, flags = {}, events = []) => ({
  t: 0, events, world: {}, flags: { fenders: false, lifejackets: true, lines: { bow: false, stern: false }, ...flags },
  controls: { rudder: 0, main: 0.4, jib: 0.4, jibSide: 'auto', throttle: 0, engine: false, autoTrim: true, ...controls },
  state: { x: 0, z: 260, heading: 0, speed: 1.6, sway: 0, sog: 1.6, cog: 0, heel: 5, boom: -40, jib: -30, side: -1, mainHoist: 1, jibHoist: 1, reef: 0, tws: 5, twd: 90, twa: 90, aws: 5.5, awa: 70, course: 'halbwind', tack: 'starboard', mainTrim: 'good', jibTrim: 'good', mainIdeal: 0.4, jibIdeal: 0.4, flapMain: 0, flapJib: 0, impact: 0, touching: null, held: false, aground: false, capsized: false, ...state },
});
const start = (id, extra = {}) => createCoach({ lesson: lesson(id), manoeuvres, questions, common, harbour, start: resolveStart(lesson(id), null, harbour), ...extra });
const run = (coach, snap, seconds, dt = 0.1) => { for (let t = 0; t < seconds; t += dt) coach.update(dt, snap); };
const upwind = { course: 'am-wind', twa: 48, awa: 35, speed: 1.6 };

// ------------------------------------------------------------ data

test('every text has German, English and Turkish and is short enough', () => {
  let count = 0;
  const walk = (o, path) => {
    if (!o || typeof o !== 'object') return;
    if (typeof o.de === 'string') {
      count++;
      for (const l of ['de', 'en', 'tr']) assert.ok(typeof o[l] === 'string' && o[l].trim(), `${path}: ${l} missing`);
    }
    for (const [k, v] of Object.entries(o)) walk(v, path + '/' + k);
  };
  walk(common, 'lessons'); walk(manoeuvres, 'manoeuvres');
  assert.ok(count > 500);
  const short = (o, max, at) => { for (const l of ['de', 'en', 'tr']) assert.ok(o[l].length <= max, `${at} ${l} ${o[l].length}: ${o[l]}`); };
  for (const { s, at } of allSteps) { short(s.text, 90, at); if (s.hint) short(s.hint, 160, at); if (s.detail) short(s.detail, 160, at); }
  for (const h of common.hints) short(h, 160, h.id);
});

test('question ids, commands, manoeuvres, mistakes and step references exist', () => {
  const ids = new Set(questions.questions.map(q => q.id)), mans = new Map(manoeuvres.manoeuvres.map(m => [m.id, m]));
  const cmd = id => assert.ok(manoeuvres.commands[id], 'command ' + id);
  const hintIds = new Set(['traffic', ...common.hints.map(h => h.id), ...common.mistakes.map(h => h.id)]);
  for (const l of common.lessons) for (const m of l.manoeuvres || []) assert.ok(mans.has(m), l.id + ' ' + m);
  for (const { st, s, at } of allSteps) {
    if (s.kind === 'question') assert.ok(ids.has(s.question), at);
    if (s.kind === 'command') {
      assert.ok(mans.has(s.manoeuvre), at); s.options.forEach(cmd); Object.keys(s.wrong || {}).forEach(cmd);
      (Array.isArray(s.want) ? s.want.map(w => w.id) : [s.want]).forEach(cmd);
    }
    for (const q of s.quiet || []) assert.ok(hintIds.has(q), `${at} quiet ${q}`);
    if (s.retryFrom) assert.ok(st.steps.some(o => o.id === s.retryFrom), at + ' retryFrom');
    if (s.source) assert.ok(manoeuvres.sources[s.source], at + ' source');
    for (const f of s.fails || []) {
      const [m, id] = f.mistake.split('/');
      assert.ok((m === 'common' ? common.mistakes : mans.get(m).mistakes).some(x => x.id === id), at + ' ' + f.mistake);
      if (f.back) assert.ok(st.steps.findIndex(o => o.id === f.back) >= 0 && st.steps.findIndex(o => o.id === f.back) <= st.steps.indexOf(s), at + ' back');
    }
  }
  for (const m of manoeuvres.manoeuvres) {
    assert.equal(m.confirmed, false); assert.ok(m.sources.every(x => manoeuvres.sources[x]) && m.sources.length, m.id);
    assert.ok(m.mistakes.length && m.openQuestions.length, m.id);
    for (const s of m.sequence) { if (s.command) cmd(s.command); if (s.ref) assert.ok(mans.has(s.ref)); if (s.alternative) assert.ok(mans.has(s.alternative)); }
  }
  assert.ok(common.lessons.every(l => l.confirmed === false));
  for (const list of [common.lessons, manoeuvres.manoeuvres]) assert.equal(new Set(list.map(x => x.id)).size, list.length);
  for (const l of common.lessons) for (const st of l.stages || [l]) assert.equal(new Set(st.steps.map(s => s.id)).size, st.steps.length, l.id);
});

test('every condition in the data can be evaluated', () => {
  const snap = snapshot(), ctx = { harbour, targets: {}, dims: DIMS.jolle, state: snap.state, events: [], memory: {}, mob: { x: 0, z: 0 } };
  const m = measure(snap, ctx), known = new Set([...Object.keys(m)]);
  const walk = c => {
    if (!c) return;
    for (const o of c.all || c.any || (c.not ? [c.not] : [])) walk(o);
    if (c.var) assert.ok(known.has(c.var), 'unknown value ' + c.var);
    check(c, m, ctx);
  };
  for (const { s } of allSteps) { (s.hints || []).forEach(h => walk(h.when)); (Array.isArray(s.marker) ? s.marker : []).forEach(o => walk(o.when)); walk(s.when); walk(s.needs); walk(s.doneWhen); (s.fails || []).forEach(f => walk(f.when)); (s.items || []).forEach(i => walk(i.doneWhen)); if (Array.isArray(s.want)) s.want.forEach(w => walk(w.when)); }
  [...common.hints, ...common.mistakes].forEach(h => walk(h.when));
  for (const x of manoeuvres.manoeuvres) for (const s of x.sequence) { walk(s.until); walk(s.when); }
});

// ------------------------------------------------------------ start

test('resolveStart gives headings relative to any wind', () => {
  for (let dir = 0; dir < 360; dir += 30) for (const l of common.lessons) for (const st of l.stages || [{}]) {
    const r = resolveStart(l, { dir, speed: 4 }, harbour, { stage: st.id }), def = { ...l.start, ...st.start };
    assert.ok([r.x, r.z, r.heading, r.speed, r.wind.gust].every(Number.isFinite), l.id);
    if (def.twa != null) assert.ok(Math.abs(norm180(dir - r.heading) - def.twa) < 1e-6 || Math.abs(def.twa) === 180, `${l.id} ${dir}`);
  }
  assert.ok(Math.abs(resolveStart(lesson('wende'), null, harbour).wind.speed * KN - 9) < 1e-9, 'lesson wind is in knots');
});

test('the berth at the practice jetty is in the lee and against the wind', () => {
  for (const [dir, x, heading] of [[0, -1, 0], [90, -1, null], [270, 1, null], [180, null, 180]]) {
    const dock = resolveStart(lesson('anlegen'), { dir, speed: 4 }, harbour).targets.dock;
    if (x) assert.equal(Math.sign(dock.x - 140), x, 'wind ' + dir);
    if (heading != null) assert.equal(dock.heading, heading);
  }
});

test('mooring lines reach the jetty next to the boat', () => {
  const b = harbour.berths.home, l = mooringLines({ x: b.x, z: b.z, heading: b.heading }, harbour, DIMS.yacht);
  assert.deepEqual(new Set(l.map(o => o.flag)), new Set(['bow', 'stern']));
  for (const o of l) assert.ok(o.shore[0] > 28.7 && o.shore[0] < 31 && o.boat[0] < 0 && o.length > 0, JSON.stringify(o));
});

// ------------------------------------------------------------ engine

test('a state step needs its hold time, a short wobble does not reset it', () => {
  const c = start('kurse-zum-wind');
  run(c, snapshot(), 3); assert.equal(c.view.steps[0].status, 'active');
  const p = c.view.steps[0].progress; assert.ok(p > 0.4 && p < 1);
  run(c, snapshot({ course: 'am-wind', twa: 58 }), 0.4); assert.ok(c.view.steps[0].progress > 0.3);
  run(c, snapshot(), 4); assert.equal(c.view.steps[0].status, 'done'); assert.equal(c.view.steps[1].status, 'active');
});

test('commands: wrong ones are explained, right ones are answered by the crew', () => {
  const c = start('wende'), snap = snapshot(upwind);
  run(c, snap, 5);
  const offered = c.view.commands.map(x => x.id);
  assert.ok(offered.length >= 3 && offered.length <= 4 && offered.includes('klar-zur-wende'));
  assert.equal(c.command('klar-zur-halse'), false);
  assert.match(c.view.hint.de, /Halse/); assert.equal(c.view.mistakes.length, 1);
  assert.equal(c.command('boje-ueber-bord'), false, 'not offered now');
  assert.equal(c.command('klar-zur-wende'), true);
  assert.deepEqual(c.view.log.slice(-2).map(l => [l.who, l.de]), [['helm', 'Klar zur Wende?'], ['crew', 'Ist klar!']]);
  c.effects(); c.update(0.1, snap); assert.ok(c.command('ree'));
  const fx = c.effects();
  assert.ok(fx.some(e => e.type === 'set' && e.controls.jibSide === 'port'), 'jib stays sheeted to the old lee side');
  assert.ok(fx.some(e => e.type === 'say' && e.de === 'Ree!'));
  c.update(0.1, snapshot({ twa: -40, tack: 'port' }, {}, {}, [{ type: 'tack', tack: 'port' }]));
  assert.equal(c.view.step.id, 'ueber-die-fock'); c.update(0.1, snapshot({ twa: -40, tack: 'port' })); assert.ok(c.command('ueber-die-fock'));
  assert.ok(c.effects().some(e => e.controls?.jibSide === 'auto'));
});

test('a command waits until the boat is ready for it', () => {
  const c = start('wende'); run(c, snapshot(upwind), 5);
  c.update(0.1, snapshot({ ...upwind, speed: 0.2 }));
  assert.equal(c.command('klar-zur-wende'), false); assert.match(c.view.hint.de, /Fahrt/);
});

test('getting stuck in a tack is explained and leads back, never to a dead end', () => {
  const c = start('wende'), snap = snapshot(upwind);
  run(c, snap, 5); c.command('klar-zur-wende'); c.update(0.1, snap); c.command('ree');
  c.update(0.1, snapshot({ twa: 5, speed: 0.1, course: 'im-wind' }, {}, {}, [{ type: 'in-irons' }]));
  run(c, snapshot({ twa: 5, speed: 0.1, course: 'im-wind' }), 0.5);
  assert.equal(c.view.step.id, 'fahrt'); assert.match(c.view.lastMistake.de, /langsam/); assert.equal(c.view.finished, false);
  run(c, snap, 5); assert.equal(c.view.step.id, 'klar-zur-wende');
});

test('an accidental gybe is a mistake in any lesson, told once', () => {
  const c = start('kurse-zum-wind');
  run(c, snapshot(), 1); c.update(0.1, snapshot({}, {}, {}, [{ type: 'gybe', controlled: false, force: 1 }])); run(c, snapshot(), 2);
  assert.equal(c.view.mistakes.length, 1); assert.match(c.view.mistakes[0].de, /Patenthalse/);
});

test('live hints follow the situation', () => {
  const hintFor = (state, controls = {}, id = 'segeltrimm') => { const c = start(id); run(c, snapshot(state, { autoTrim: false, ...controls }), 5); return c.view.hint?.de || ''; };
  assert.match(hintFor({ mainTrim: 'ease' }), /zu dicht/);
  assert.match(hintFor({ jibTrim: 'flapping' }), /Fock killt/);
  assert.match(hintFor({ twa: 20, course: 'im-wind' }), /Zu hoch am Wind/);
  assert.match(hintFor({ twa: 5, course: 'im-wind', speed: 0.1 }), /steckst im Wind/);
  assert.match(hintFor({ twa: 175, boom: 40, course: 'vorm-wind' }), /Baum/);
  assert.match(hintFor({ heel: 30 }), /Krängung/);
  assert.match(hintFor({ x: 134, z: 50, heading: 90, cog: 90, sog: 2 }, {}, 'anlegen-segel'), /Zu schnell auf den Steg/);
  assert.match(hintFor({ mainTrim: 'flapping' }, {}, 'kurse-zum-wind'), /zu weit offen/);
  assert.equal(hintFor({ mainTrim: 'flapping' }, { autoTrim: true }, 'kurse-zum-wind'), '', 'automatic trim: no trim hints');
});

test('questions are shuffled, show the right answer and can be skipped', () => {
  const c = start('vorfahrt'), snap = snapshot(), official = new Map(questions.questions.map(q => [q.id, q]));
  c.update(0.1, snap); c.action('continue');
  const seen = new Set(), q0 = c.view.question, src = official.get(q0.id);
  assert.deepEqual(q0.q, src.q); assert.deepEqual(new Set(q0.a.map(x => JSON.stringify(x))), new Set(src.a.map(x => JSON.stringify(x))));
  assert.equal(q0.correct, null, 'not given away before answering');
  const d = start('vorfahrt'); d.update(0.1, snap); d.action('continue');
  for (let k = 0; k < 8; k++) {
    const q = d.view.question; d.answer(1); const a = d.view.question;
    assert.deepEqual(a.a[a.correct], official.get(q.id).a[0]); seen.add(a.correct); assert.equal(d.answer(2), false);
    if (k % 2) d.action('continue'); else d.skip();
  }
  assert.ok(seen.size > 1, 'the right answer moves around');
  d.action('continue'); assert.equal(d.view.finished, true);
});

test('checklists keep their order where it matters', () => {
  const c = start('ablegen'); c.update(0.1, snapshot({ mainHoist: 0, jibHoist: 0, speed: 0 }));
  assert.equal(c.action('starten'), false); assert.match(c.view.hint.de, /Zuerst/);
  assert.ok(c.action('leerlauf')); assert.ok(c.action('starten'));
  assert.ok(c.effects().some(e => e.type === 'set' && e.controls.engine === true));
});

test('the slack line goes first, depending on the wind', () => {
  for (const [twa, right, wrong] of [[20, 'achterleine-los', 'vorleine-los'], [160, 'vorleine-los', 'achterleine-los']]) {
    const c = start('ablegen'), snap = snapshot({ twa, mainHoist: 0, jibHoist: 0, speed: 0 }, {}, { lines: { bow: true, stern: true } });
    c.update(0.1, snap); c.skip(); c.update(0.1, snap); c.action('continue'); c.update(0.1, snap); c.command('klar-zum-ablegen'); c.update(0.1, snap);
    assert.equal(c.command(wrong), false); assert.match(c.view.hint.de, /hält das Boot/); assert.equal(c.command(right), true);
  }
});

test('wind on the beam: either line may go first', () => {
  for (const id of ['vorleine-los', 'achterleine-los']) {
    const c = start('ablegen'), snap = snapshot({ twa: 91, mainHoist: 0, jibHoist: 0, speed: 0 }, {}, { lines: { bow: true, stern: true } });
    c.update(0.1, snap); c.skip(); c.update(0.1, snap); c.action('continue'); c.update(0.1, snap); c.command('klar-zum-ablegen'); c.update(0.1, snap);
    assert.equal(c.command(id), true);
  }
});

test('with automatic trim the crew frees a boat that is stuck head to wind', () => {
  const c = start('wende'), stuck = snapshot({ twa: 10, speed: 0, course: 'im-wind' });
  run(c, stuck, 5); assert.ok(c.effects().some(e => e.controls?.jibSide === 'starboard' && e.controls.autoTrim === false));
  run(c, snapshot({ twa: 60, speed: 0.3 }), 0.3); assert.ok(c.effects().some(e => e.controls?.jibSide === 'auto' && e.controls.autoTrim));
});

test('person overboard: effect, position and clearing', () => {
  const c = start('mensch-ueber-bord'), snap = snapshot();
  run(c, snap, 5); const mob = c.effects().find(e => e.type === 'mob');
  assert.ok(Math.hypot(mob.x - snap.state.x, mob.z - snap.state.z) < 6); assert.deepEqual([c.view.marker.x, c.view.marker.z], [mob.x, mob.z]);
  assert.ok(c.view.log.some(l => l.who === 'crew' && /über Bord/.test(l.de)));
  while (c.view.step.id !== 'bergen') { c.skip(); c.update(0.1, snap); }
  c.effects(); for (const id of ['kontakt', 'sichern', 'an-bord', 'waerme']) assert.ok(c.action(id));
  c.update(0.1, snap); assert.ok(c.effects().some(e => e.type === 'mob' && e.clear));
});

test('retry puts the boat back to where the part began', () => {
  const c = start('wende'), from = snapshot({ ...upwind, x: 5, z: 250 });
  run(c, from, 5); c.command('klar-zur-wende'); c.update(0.1, snapshot({ ...upwind, x: 50 })); c.command('ree'); c.update(0.1, snapshot({ ...upwind, x: 60 }));
  c.effects(); c.retry();
  const place = c.effects().find(e => e.type === 'place');
  assert.equal(place.x, 5); assert.equal(place.z, 250); assert.equal(c.view.step.id, 'fahrt');
  run(c, from, 5); assert.equal(c.view.step.id, 'klar-zur-wende');
});

test('every lesson and stage can be skipped through to the end', () => {
  for (const l of common.lessons) for (const st of l.stages || [{}]) {
    const c = createCoach({ lesson: l, manoeuvres, questions, common, harbour, start: resolveStart(l, null, harbour, { stage: st.id }), stage: st.id });
    c.update(0.1, snapshot());
    for (let k = 0; !c.view.finished; k++) { assert.ok(k < 300, l.id); c.skip(); c.update(0.1, snapshot()); }
    assert.ok(c.view.steps.every(s => s.status === 'done'));
  }
});

test('stages of the cold start: jump, order and preset', () => {
  const l = lesson('kaltstart'), c = start('kaltstart'); c.update(0.1, snapshot());
  assert.deepEqual([c.view.stage.id, c.view.stage.count], ['vorbereiten', l.stages.length]);
  c.effects(); c.skipStage(); assert.equal(c.view.stage.id, 'motor');
  const place = c.effects().find(e => e.type === 'place'); assert.equal(place.flags.lines.bow, true);
  const s = resolveStart(l, null, harbour, { stage: 'segeln' }); assert.equal(s.controls.mainHoist, 1); assert.equal(s.stage, 'segeln');
});

test('rules that only hold on the Bodensee are labelled', () => {
  for (const { s, at } of allSteps) if (/Bodensee/.test(JSON.stringify([s.text.de, s.detail?.de || '']))) assert.equal(s.scope, 'bodensee', at);
});

// ------------------------------------------------------------ ports, boats, traffic, language

test('lessons say which boats, ports and traffic they allow', () => {
  for (const l of common.lessons) {
    assert.ok(l.boats.length && l.boats.every(b => DIMS[b]), l.id);
    for (const t of l.stages ? l.stages.map(s => s.traffic) : [l.traffic]) assert.ok([0, 1, 2, 3].includes(t), l.id);
    assert.ok(portsFor(l).length, l.id);
  }
  assert.deepEqual(portsFor(lesson('anlegen')), ['uebung']); assert.deepEqual(portsFor(lesson('kaltstart')), PORTS);
  assert.deepEqual(new Set(ports.map(p => p.id)), new Set(PORTS));
  assert.deepEqual(portsFor(lesson('ablegen'), ['lindau']), []);
  assert.equal(resolveStart(lesson('hafenverkehr'), null, harbour).traffic, 3);
  assert.equal(resolveStart(lesson('kaltstart'), null, harbour, { stage: 'vorbereiten' }).traffic, 2, 'a trip runs on, so it has its traffic from the start');
  assert.equal(resolveStart(lesson('wende'), null, harbour, { boat: 'yacht' }).boat, 'yacht');
  assert.equal(resolveStart(lesson('wind-finden'), null, harbour, { boat: 'yacht' }).boat, 'jolle', 'not offered: the default');
});

test('every port: berth, fairway, entrance and open water are understood', () => {
  const at = (p, port, heading = 0, dims = DIMS.yacht) => { const s = snapshot({ x: p.x, z: p.z, heading }); return measure(s, { harbour: port, dims }); };
  for (const port of ports) {
    const home = port.berths.home, m = at(home, port, home.heading);
    assert.ok(m.inHarbour && m.outside < -20, port.id); assert.ok(m.wallGap < 1.5, `${port.id} ${m.wallGap}`);
    const far = at({ x: port.openWater[0], z: port.openWater[1] }, port); assert.ok(!far.inHarbour && far.outside > 100, port.id);
    const sea = port.fairway.at(-1); assert.ok(at({ x: sea[0], z: sea[1] }, port).outside > 30, port.id + ': the step "hinaus" can be done');
    const ctx = { harbour: port, dims: DIMS.yacht, state: { ...home }, targets: {}, events: [], memory: {} };
    assert.ok(check({ all: [{ alongside: 'berth:home', max: 1.3 }, { parallel: 'berth:home', tol: 5 }] }, m, ctx), port.id);
    ctx.state = { ...home, heading: home.heading + 180 }; assert.ok(check({ parallel: 'berth:home', tol: 5 }, m, ctx));
    ctx.state = { ...home, heading: home.heading + 90 }; assert.ok(!check({ parallel: 'berth:home', tol: 20 }, m, ctx));
    // the marker leads out and in again
    for (const [dir, goal] of [['out', sea], ['in', port.fairway[0]]]) {
      const p = dir === 'out' ? { x: home.x, z: home.z } : { x: sea[0], z: sea[1] };
      for (let k = 0; k < 400; k++) { const w = wayPoint(port, p, dir), d = Math.hypot(w.x - p.x, w.z - p.z) || 1; p.x += (w.x - p.x) / d * Math.min(2, d); p.z += (w.z - p.z) / d * Math.min(2, d); }
      assert.ok(Math.hypot(p.x - goal[0], p.z - goal[1]) < 6, `${port.id} ${dir}`);
    }
    for (const l of common.lessons.filter(l => !l.ports || l.ports.includes(port.id))) for (const boat of l.boats) for (const st of l.stages || [{}]) {
      const r = resolveStart(l, { dir: 77, speed: 4 }, port, { stage: st.id, boat });
      assert.ok([r.x, r.z, r.heading].every(Number.isFinite)); const q = at(r, port, r.heading, DIMS[boat]);
      assert.ok(q.wallGap > 0.15, `${port.id} ${l.id} ${st.id}: starts ${q.wallGap} m from a wall`);
    }
    const lines = mooringLines(home, port, DIMS.yacht); assert.ok(lines.every(o => o.length < 9 && o.length > 0), port.id);
  }
});

test('courses in the text fit the port', () => {
  for (const port of ports) {
    const l = lesson('kurs-halten'), st = resolveStart(l, null, port), c = createCoach({ lesson: l, manoeuvres, questions, common, harbour: port, start: st });
    c.update(0.1, snapshot({ mainHoist: 0, jibHoist: 0 }, { engine: true }));
    assert.match(c.view.step.text.de, new RegExp(`Kurs ${st.courses.c1} Grad`)); assert.match(c.view.step.text.en, /Steer \d+ degrees/);
  }
});

test('the yacht has a wheel: other words, same step', () => {
  const words = boat => { const l = lesson('wende'), c = createCoach({ lesson: l, manoeuvres, questions, common, harbour, start: resolveStart(l, null, harbour, { boat }) }); c.update(0.1, snapshot()); return JSON.stringify(c.view.steps.map(s => [s.text.de, s.text.en])); };
  assert.match(words('jolle'), /Pinne/); assert.doesNotMatch(words('yacht'), /Pinne|[Tt]iller/); assert.match(words('yacht'), /Rad zum Wind/);
});

const other = (o = {}) => ({ id: 'yacht-1', rule: 'sail-port-starboard', duty: 'give-way', both: false, dist: 150, cpa: 3, tcpa: 40, phase: 'normal', text: { de: 'Du musst ausweichen.', en: 'You must give way.', tr: 'Yol ver.' }, vessel: { id: 'yacht-1', x: 0, z: 100 }, ...o });
const onWater = (state, traffic) => ({ ...snapshot(state), traffic: { situations: [], events: [], vessels: [], ...traffic } });

test('traffic: live advice, explained mistakes, a kind word', () => {
  const c = start('kurse-zum-wind'), s = other();
  run(c, onWater({}, { situations: [s] }), 1); assert.equal(c.view.hint.de, 'Du musst ausweichen.');
  c.update(0.1, onWater({}, { situations: [s], events: [{ type: 'forced-other', vessel: 'yacht-1', rule: s.rule, text: s.text }] }));
  assert.equal(c.view.mistakes.length, 1); assert.match(c.view.lastMistake.de, /musste dir ausweichen.*Du musst ausweichen/);
  c.update(0.1, onWater({}, { events: [{ type: 'near-miss', vessel: 'yacht-1', rule: null, text: null }] })); assert.equal(c.view.mistakes.length, 1, 'one meeting, one explanation');
  c.update(0.1, onWater({}, { events: [{ type: 'gave-way', vessel: 'yacht-2', rule: s.rule, text: s.text }] }));
  assert.equal(c.view.mistakes.length, 1); assert.match(c.view.log.at(-1).de, /^Gut/);
  c.update(0.1, snapshot()); // a page without traffic still works
});

test('a staged meeting: look, decide, act, explained', () => {
  const c = start('vorfahrt-segel'), port = { tack: 'port', twa: -90 };
  c.update(0.1, onWater(port)); c.action('continue'); run(c, onWater(port), 5);
  assert.equal(c.view.step.id, 'backbord-sehen');
  assert.deepEqual(c.effects().find(e => e.type === 'encounter').args, { rule: 'sail-port-starboard', duty: 'give-way' });
  run(c, onWater(port), 5); assert.ok(c.effects().some(e => e.type === 'encounter'), 'tried again when nothing could be staged');
  run(c, onWater(port), 20); assert.match(c.view.hint.de, /zu wenig Platz/); assert.equal(c.view.marker.name, 'openWater');
  const s = other(); run(c, onWater(port, { situations: [s] }), 1.5);
  assert.equal(c.view.step.kind, 'choice'); assert.equal(c.view.pause, true); assert.equal(c.view.commands.length, 3);
  run(c, onWater(port, { situations: [s] }), 3); assert.notEqual(c.view.hint?.de, s.text.de, 'the answer is not given away');
  assert.equal(c.command('andere'), false); assert.match(c.view.explain.de, /Backbord/); assert.equal(c.command('ich'), true);
  assert.match(c.view.hint.de, /Richtig/); assert.equal(c.view.marker.name, 'meeting');
  c.update(0.1, onWater(port, { situations: [s], events: [{ type: 'forced-other', vessel: 'yacht-1', rule: s.rule, text: s.text }] }));
  assert.equal(c.view.step.id, 'backbord-kurs', 'the meeting is staged once more');
  run(c, onWater(port), 5); run(c, onWater(port, { situations: [other({ id: 'yacht-1' })] }), 2); assert.equal(c.view.step.id, 'backbord-sehen', 'the old boat does not count');
  const n = other({ id: 'yacht-2', vessel: { id: 'yacht-2', x: 0, z: 200 } }); run(c, onWater(port, { situations: [n] }), 1.5); c.command('ich');
  run(c, onWater(port, { situations: [n] }), 2); assert.equal(c.view.step.id, 'backbord-handeln');
  n.vessel.z = 0; run(c, onWater(port), 5); assert.equal(c.view.step.id, 'steuerbord-kurs');
});

test('English pages are English: German only for commands and exam terms', () => {
  const known = /„[^“]+“|"[^"]+"|Bodenseeschifferpatent|Lake Constance|SBF|Bodensee/g, german = /[äöüßÄÖÜ]|\b(der|die|das|und|nicht|Boot|Wind von|Segel|Fahrt|Halse|Schoten?|Pinne|Kurs|Leinen?|Steg|Hafen)\b/;
  const walk = (o, path) => {
    if (!o || typeof o !== 'object') return;
    if (typeof o.de === 'string' && typeof o.en === 'string') {
      const command = path.startsWith('manoeuvres/commands') && !path.includes('meaning');
      if (command) assert.ok(o.en.startsWith(o.de) && /\(.+\)$/.test(o.en), path);
      else if (!path.includes('variants') && !path.includes('openQ')) assert.doesNotMatch(o.en.replace(known, ''), german, path + ': ' + o.en);
      assert.doesNotMatch(o.de, /\b(Sie|Ihnen|Ihre?)\b (?=müssen|sind|haben|können|sollten)|\b(the|and|with)\b/, path);
    }
    for (const [k, v] of Object.entries(o)) walk(v, path + '/' + k);
  };
  walk(common, 'lessons'); walk(manoeuvres, 'manoeuvres');
});
