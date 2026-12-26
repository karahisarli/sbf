import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { createBoat, createWind } from '../site/sim/physics.js';
import { createTraffic, rightOfWay, trafficData as data } from '../site/sim/traffic.js';

const file = (name) => new URL(`../site/${name}`, import.meta.url);
const read = (name) => JSON.parse(readFileSync(file(name)));
const boats = read('sim/data/boats.json');
const training = read('sim/data/harbour.json');
const questions = new Map(read('data/questions.json').questions.map((q) => [q.id, q]));
const KN = 1 / 1.94384;
const wrap = (d) => ((((d + 180) % 360) + 360) % 360) - 180;
const clamp = (v) => Math.max(-1, Math.min(1, v));
const DT = 1 / 30;

// The real shore line, without its drawing library.
registerHooks({ resolve: (name, context, next) => (name === 'three' ? { url: 'data:text/javascript,export default 0', shortCircuit: true } : next(name, context)) });
async function realDepth(port) {
  const { loadLand } = await import('../site/sim/world/land.js');
  const before = globalThis.fetch;
  globalThis.fetch = async (path) => new Response(readFileSync(file(path.slice(1))));
  try { return (await loadLand('/sim/', port)).depthAt; } finally { globalThis.fetch = before; }
}

// A learner at the helm of the real boat physics.
function learner({ id = 'yacht', x = 0, z = 400, heading, wind, engine = false }) {
  const boat = createBoat(boats[id], { x, z, heading, speed: 2 });
  if (engine) Object.assign(boat.controls, { mainHoist: 0, jibHoist: 0, engine: true, throttle: 0.45 });
  else boat.controls.autoTrim = true;
  const me = { boat, t: 0, course: heading };
  me.view = () => {
    const s = boat.state;
    return { x: s.x, z: s.z, heading: s.heading, speed: s.speed, length: boats[id].length, beam: boats[id].beam, propulsion: engine ? 'engine' : 'sail', tack: s.tack, twd: s.twd, course: s.course };
  };
  me.step = (traffic) => {
    me.t += DT;
    const s = boat.state;
    boat.controls.rudder = clamp(wrap(me.course - s.heading) * 0.05 - s.yawRate * 0.03);
    boat.step(DT, { t: me.t, wind });
    traffic.update(DT, me.view(), { t: me.t });
  };
  return me;
}

function meeting({ rule, duty, id = 'yacht', engine = false, dir = 0, kn = 10, twa = 60, react = null, obeys = true, seed = 5, waters }) {
  const wind = createWind({ dir, speed: kn * KN, gust: kn * 1.2 * KN, shiftiness: 4, seed });
  const me = learner({ id, heading: ((dir - twa) % 360 + 360) % 360, wind, engine });
  const traffic = createTraffic({ port: training, level: 0, seed, wind, waters });
  for (let i = 0; i < 20 / DT; i++) me.step(traffic);
  const start = me.t, vessel = traffic.encounter({ rule, duty, obeys });
  const out = { vessel, events: [], situation: null, texts: new Set(), cpa: null, least: Infinity, start: null };
  if (!vessel) return out;
  const v0 = traffic.vessels.find((v) => v.id === vessel);
  out.start = Math.hypot(v0.x - me.boat.state.x, v0.z - me.boat.state.z);
  while (me.t < start + 110) {
    me.step(traffic);
    const v = traffic.vessels.find((o) => o.id === vessel);
    if (!v) break;
    const s = traffic.situations.find((q) => q.id === vessel);
    if (s) {
      out.situation = out.situation || { rule: s.rule, duty: s.duty, scope: s.scope, tcpa: s.tcpa };
      out.texts.add(s.text.de);
      if (out.cpa === null && s.tcpa < 25) out.cpa = s.cpa;
      if (react && s.tcpa < 34) { react(me, v, s); react = null; }
    }
    out.least = Math.min(out.least, Math.hypot(v.x - me.boat.state.x, v.z - me.boat.state.z));
    out.events.push(...traffic.takeEvents());
  }
  return out;
}
const types = (m) => m.events.map((e) => e.type);

test('data: texts in three languages, sources, scopes, nothing confirmed', () => {
  assert.equal(data.confirmed, false);
  const full = (t, what) => { for (const lang of ['de', 'en', 'tr']) assert.ok(t[lang] && t[lang].length > 3, `${what} ${lang}`); };
  for (const [id, r] of Object.entries(data.rules)) {
    full(r.title, id);
    assert.ok(r.giveWay || r.standOn, id);
    if (r.giveWay) full(r.giveWay, id);
    if (r.standOn) full(r.standOn, id);
    assert.equal(r.confirmed, false);
    for (const scope in r.scope) assert.ok(['bodensee', 'binnen', 'see'].includes(scope));
    assert.ok(r.sources.length);
    for (const s of r.sources) assert.match(data.sources[s].url, /^https:\/\//);
    for (const q of r.questions) assert.ok(questions.has(q), q);
  }
  assert.equal(data.rules.priority.scope.see, undefined);
  for (const d of data.differences) { full(d.bodensee, d.id); for (const s of d.sources) assert.ok(data.sources[s], s); }
  for (const t of Object.values(data.types)) full(t.name, 'type');
});

test('the rules agree with the official questions', () => {
  const right = (id) => questions.get(id).a[0].filter((p) => typeof p === 'string').join(' ');
  const sail = (heading, x, z, tack, speed = 2) => ({ heading, x, z, tack, speed, length: 7, propulsion: 'sail' });
  const power = (heading, x, z, speed = 3, more = {}) => ({ heading, x, z, speed, length: 7, propulsion: 'engine', ...more });
  for (const waters of ['bodensee', 'binnen', 'see']) {
    const ask = (a, b, twd = 0) => rightOfWay(a, b, { twd, waters });
    // Wind from different sides: binnen-144, binnen-185
    assert.match(right('binnen-144'), /Wind von Backbord dem Segelfahrzeug mit Wind von Steuerbord ausweichen/);
    assert.deepEqual(ask(sail(45, 0, 0, 'port'), sail(315, 100, 0, 'starboard')), { rule: 'sail-port-starboard', giveWay: 'a' });
    assert.equal(ask(sail(315, 100, 0, 'starboard'), sail(45, 0, 0, 'port')).giveWay, 'b');
    // Same side: windward gives way: see-126, binnen-186
    assert.match(right('see-126'), /luvwärtige Fahrzeug dem leewärtigen/);
    assert.deepEqual(ask(sail(270, 100, -80, 'starboard'), sail(310, 90, 40, 'starboard')), { rule: 'sail-windward', giveWay: 'a' });
    // Engine and sail: see-128, binnen-140
    assert.match(right('see-128'), /Maschinenfahrzeug muss ausweichen/);
    assert.deepEqual(ask(sail(90, 0, 0, 'port'), power(0, 60, 60)), { rule: 'power-sail', giveWay: 'b' });
    // Head-on: basis-14; crossing: basis-15
    assert.match(right('basis-14'), /nach Steuerbord/);
    assert.deepEqual(ask(power(0, 0, 0), power(180, 5, -150)), { rule: 'power-head-on', giveWay: 'both' });
    assert.match(right('basis-15'), /Steuerbordseite/);
    assert.deepEqual(ask(power(0, 0, 0), power(270, 100, -100)), { rule: 'power-crossing', giveWay: 'a' });
    assert.deepEqual(ask(power(0, 0, 0), power(90, -100, -100)), { rule: 'power-crossing', giveWay: 'b' });
    // Overtaking among equals: see-137
    assert.match(right('see-137'), /auszuweichen/);
    assert.deepEqual(ask(power(0, 0, 100, 5), power(0, 0, 0, 2)), { rule: 'overtaking', giveWay: 'a' });
    assert.deepEqual(ask(sail(60, 0, 0, 'port', 1), sail(60, -86, 50, 'port', 3)), { rule: 'overtaking', giveWay: 'b' });
  }
});

test('where the waters differ', () => {
  const sail = { heading: 90, x: 0, z: 0, tack: 'port', speed: 2, length: 7, propulsion: 'sail' };
  const ship = { heading: 0, x: 60, z: 60, speed: 5, length: 32, propulsion: 'engine', signal: 'green-ball' };
  const fisher = { heading: 0, x: 60, z: 60, speed: 0.6, length: 8, propulsion: 'engine', signal: 'white-ball' };
  assert.deepEqual(rightOfWay(sail, ship, { waters: 'bodensee' }), { rule: 'priority', giveWay: 'a' });
  assert.deepEqual(rightOfWay(sail, ship, { waters: 'binnen' }), { rule: 'large-vessel', giveWay: 'a' });
  assert.deepEqual(rightOfWay(sail, ship, { waters: 'see' }), { rule: 'power-sail', giveWay: 'b' });
  assert.deepEqual(rightOfWay(sail, fisher, { waters: 'bodensee' }), { rule: 'fishing', giveWay: 'a' });
  assert.deepEqual(rightOfWay(sail, fisher, { waters: 'see' }), { rule: 'fishing', giveWay: 'a' });
  assert.deepEqual(rightOfWay(sail, fisher, { waters: 'binnen' }), { rule: 'power-sail', giveWay: 'b' });
  // A sailing boat overtaking a motorboat: keeps clear at sea, the order of Art. 6.05 applies on the Bodensee.
  const slow = { heading: 90, x: 80, z: 0, speed: 1, length: 6, propulsion: 'engine' };
  assert.deepEqual(rightOfWay({ ...sail, speed: 3 }, slow, { waters: 'see' }), { rule: 'overtaking', giveWay: 'a' });
  assert.deepEqual(rightOfWay({ ...sail, speed: 3 }, slow, { waters: 'bodensee' }), { rule: 'power-sail', giveWay: 'b' });
});

test('a staged meeting is a real collision course with the wanted rule, for any wind', () => {
  const cases = [
    ['sail-port-starboard', false], ['sail-windward', false], ['overtaking', false], ['power-sail', false], ['sail-rowing', false], ['priority', false], ['fishing', false],
    ['power-sail', true], ['power-head-on', true], ['power-crossing', true], ['power-rowing', true],
  ];
  let n = 0;
  for (const [rule, engine] of cases) for (const [kn, dir, twa, id] of [[4, 0, 55, 'jolle'], [11, 130, -90, 'yacht'], [16, 250, 140, 'yacht'], [8, 300, -50, 'jolle']]) {
    const what = `${rule} ${kn} kn from ${dir}, twa ${twa}`;
    const m = meeting({ rule, engine, kn, dir, twa, id, seed: ++n });
    assert.ok(m.vessel, `${what}: staged`);
    assert.ok(m.start >= 60, `${what}: starts ${m.start} m away`);
    assert.ok(m.situation, `${what}: seen`);
    assert.equal(m.situation.rule, rule, what);
    if (m.cpa !== null) assert.ok(m.cpa < 13, `${what}: cpa ${m.cpa}`);
    assert.ok(!types(m).includes('collision'), `${what}: ${types(m)}`);
  }
});

test('learner does nothing: as stand-on boat the other gives way, as give-way boat the other escapes', () => {
  for (const [duty, twa, event] of [['give-way', -60, 'forced-other'], ['stand-on', 60, 'stood-on']]) {
    const m = meeting({ rule: 'sail-port-starboard', duty, twa });
    assert.equal(m.situation.duty, duty);
    assert.ok(types(m).includes(event), `${duty}: ${types(m)}`);
    assert.ok(m.least > 9);
  }
  const text = [...meeting({ rule: 'sail-port-starboard', duty: 'stand-on', twa: 60 }).texts][0];
  assert.match(text, /Wind von Steuerbord.*Kurs und Geschwindigkeit halten/);
});

test('learner gives way early: praised, no alarm', () => {
  const astern = (me, v) => {
    const s = me.boat.state;
    const gap = (turn) => {
      const h = ((me.course + turn) * Math.PI) / 180;
      let d = Infinity;
      for (let t = 4; t < 50; t++) d = Math.min(d, Math.hypot(s.x + Math.sin(h) * s.speed * t - v.x - v.vx * t, s.z - Math.cos(h) * s.speed * t - v.z - v.vz * t));
      return d;
    };
    me.course += gap(55) > gap(-55) ? 55 : -55;
  };
  for (const [rule, engine, react] of [['power-crossing', true, astern], ['power-sail', true, astern], ['power-head-on', true, (me) => { me.course += 45; }]]) {
    const m = meeting({ rule, engine, duty: 'give-way', react });
    assert.ok(types(m).includes('gave-way'), `${rule}: ${types(m)}`);
    assert.ok(!types(m).some((t) => ['collision', 'near-miss', 'forced-other'].includes(t)), `${rule}: ${types(m)}`);
  }
  const wrong = meeting({ rule: 'power-head-on', engine: true, react: (me) => { me.course -= 45; } });
  assert.ok(!types(wrong).includes('gave-way'));
});

test('a vessel that ignores its duty: the text tells the learner to act in the last moment', () => {
  const m = meeting({ rule: 'power-crossing', engine: true, duty: 'stand-on', obeys: false });
  assert.ok([...m.texts].some((t) => t.includes('Manöver des letzten Augenblicks')), [...m.texts].join(' / '));
});

test('advice does not flicker', () => {
  for (const [rule, engine, seed] of [['sail-windward', false, 3], ['priority', false, 4], ['power-crossing', true, 6]]) {
    const m = meeting({ rule, engine, kn: 12, seed });
    assert.ok(m.texts.size <= 2, [...m.texts].join(' / '));
  }
});

test('impossible meetings return null', () => {
  const calm = createTraffic({ port: training, level: 0, wind: createWind({ speed: 0, gust: 0 }) });
  const own = { x: 0, z: 400, heading: 90, speed: 1.5, length: 5, beam: 1.8, propulsion: 'sail', tack: 'port', twd: 0 };
  assert.equal(calm.encounter({ rule: 'power-sail' }), null, 'before the first update');
  calm.update(DT, own, { t: 0 });
  assert.equal(calm.encounter({ rule: 'sail-port-starboard' }), null, 'no wind');
  assert.equal(calm.encounter({ rule: 'power-head-on' }), null, 'learner is sailing');
  assert.equal(calm.encounter({ rule: 'nonsense' }), null);
});

test('traffic in all ports: off the shore and the walls, legal sailing, no pile-ups, ships use the harbour', async () => {
  for (const name of [null, 'langenargen', 'lindau', 'konstanz']) {
    const port = name ? read(`sim/data/ports/${name}.json`) : training;
    const depthAt = await realDepth(port);
    const wind = createWind({ dir: 230, speed: 5, gust: 7, seed: 2 });
    const traffic = createTraffic({ port, level: 3, seed: 4, depthAt, wind });
    const own = { x: port.openWater[0], z: port.openWater[1], heading: 90, speed: 0, length: 9.1, beam: 3, propulsion: 'sail', tack: 'port', twd: 230 };
    const wallGap = (v) => Math.min(...port.walls.map((w) => {
      const dx = w.b[0] - w.a[0], dz = w.b[1] - w.a[1];
      let d = Infinity;
      for (const s of [-1, -0.5, 0, 0.5, 1]) { // points along the ship
        const h = (v.heading * Math.PI) / 180, r = (v.length - v.beam) / 2, x = v.x + Math.sin(h) * r * s, z = v.z - Math.cos(h) * r * s;
        const k = Math.max(0, Math.min(1, ((x - w.a[0]) * dx + (z - w.a[1]) * dz) / (dx * dx + dz * dz || 1)));
        d = Math.min(d, Math.hypot(x - w.a[0] - dx * k, z - w.a[1] - dz * k) - w.width / 2 - v.beam / 2);
      }
      return d;
    }));
    const [ga, gb] = [port.entrance.a, port.entrance.b], gate = [(ga[0] + gb[0]) / 2, (ga[1] + gb[1]) / 2];
    let ferryAtGate = Infinity, sailing = 0, legal = 0;
    const known = new Set();
    for (let i = 0; i < 700 * 15; i++) {
      const t = i / 15;
      traffic.update(1 / 15, own, { t });
      if (i % 15) continue;
      for (const v of traffic.vessels) {
        for (const key of ['x', 'z', 'heading', 'speed', 'heel', 'boom', 'side']) assert.ok(Number.isFinite(v[key]), `${port.id} ${v.id} ${key}`);
        if (!known.has(v.id)) { known.add(v.id); assert.ok(Math.hypot(v.x - own.x, v.z - own.z) > 150, `${v.id} appears too close`); }
        assert.ok(depthAt(v.x, v.z) > 1, `${port.id} ${v.id} depth ${depthAt(v.x, v.z)} at ${v.x},${v.z}`);
        if (v.type === 'ferry') {
          ferryAtGate = Math.min(ferryAtGate, Math.hypot(v.x - gate[0], v.z - gate[1]));
          assert.ok(wallGap(v) > 0.8, `${port.id} ship ${wallGap(v)} m from a wall`);
        }
        if (v.propulsion === 'sail') { sailing++; if (Math.abs(wrap(wind.at(v.x, v.z, t).dir - v.heading)) > 36) legal++; }
        for (const o of traffic.vessels) if (o !== v) assert.ok(Math.hypot(o.x - v.x, o.z - v.z) > (o.beam + v.beam) / 2 + 1, `${port.id} ${o.id} hits ${v.id}`);
      }
    }
    // The basins of Langenargen and the training harbour leave no room for a ship off the fairway, it calls off the port there.
    assert.ok(ferryAtGate < (['langenargen', 'uebung'].includes(port.id) ? 160 : 15), `${port.id}: ship came within ${ferryAtGate} m of the entrance`);
    assert.ok(legal / sailing > 0.95, `${port.id} legal ${legal / sailing}`);
    assert.deepEqual(traffic.takeEvents().filter((e) => e.type === 'collision'), []);
  }
});

// ---- the passenger ship and the learner's way in and out

const segment = (x, z, a, b) => {
  const dx = b[0] - a[0], dz = b[1] - a[1], k = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(x - a[0] - dx * k, z - a[1] - dz * k);
};
const hull = (v) => [-1, -0.5, 0, 0.5, 1].map((k) => {
  const h = (v.heading * Math.PI) / 180, r = ((v.length - v.beam) / 2) * k;
  return [v.x + Math.sin(h) * r, v.z - Math.cos(h) * r];
});
// Free water from the ship's side to a line or a point.
const toLine = (v, line) => Math.min(...hull(v).flatMap(([x, z]) => line.slice(1).map((q, i) => segment(x, z, line[i], q)))) - v.beam / 2;
const ports = [null, 'langenargen', 'lindau', 'konstanz'].map((name) => (name ? read(`sim/data/ports/${name}.json`) : training));

// A learner who goes along a line of points at a given pace, from a given second on; stays at the end.
// Stops while the ship is right ahead, so that the two could block each other.
function walker(points, pace, start) {
  const own = { x: points[0][0], z: points[0][1], heading: 0, speed: 0, length: 9.1, beam: 3, propulsion: 'engine', tack: 'port', twd: 230 };
  let i = 1;
  return { own, step(t, dt, ship) {
    own.speed = 0;
    if (t < start) return;
    if (ship && i < points.length) {
      const dx = points[i][0] - own.x, dz = points[i][1] - own.z, d = Math.hypot(dx, dz) || 1, near = (k) => toLine(ship, [[own.x, own.z], [own.x + (dx / d) * k, own.z + (dz / d) * k]]);
      if (near(15) < 10 && near(15) < near(0) - 0.5) return;
    }
    let left = pace * dt;
    while (left > 0 && i < points.length) {
      const dx = points[i][0] - own.x, dz = points[i][1] - own.z, d = Math.hypot(dx, dz);
      if (d <= left) { own.x = points[i][0]; own.z = points[i][1]; left -= d; i++; continue; }
      own.x += (dx / d) * left; own.z += (dz / d) * left; left = 0;
      own.heading = (Math.atan2(dx, -dz) * 180) / Math.PI; own.speed = pace;
    }
  } };
}

// Runs the ship for a while and checks every stop it makes. Returns what it did.
function watchShip(port, depthAt, me, seconds, what) {
  const traffic = createTraffic({ port, level: 2, seed: 4, depthAt });
  const { a, b, out } = port.entrance, h = (out * Math.PI) / 180, gate = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const outside = (x, z) => (x - gate[0]) * Math.sin(h) - (z - gate[1]) * Math.cos(h);
  const seen = { phases: new Set(), docks: 0, longest: 0, collisions: 0, last: null };
  let still = 0;
  const dt = 0.2;
  for (let t = 0; t < seconds; t += dt) {
    me.step(t, dt, seen.last);
    traffic.update(dt, me.own, { t });
    seen.collisions += traffic.takeEvents().filter((e) => e.type === 'collision' && e.vessel.startsWith('ferry')).length;
    const v = traffic.vessels.find((o) => o.type === 'ferry');
    seen.last = v;
    if (!v) { still = 0; continue; }
    seen.phases.add(v.phase);
    still = Math.abs(v.speed) < 0.1 ? still + dt : 0;
    const where = `${port.id} ${what} ${t.toFixed(0)} s: ship ${v.phase} at ${v.x.toFixed(0)},${v.z.toFixed(0)}, learner ${me.own.x.toFixed(0)},${me.own.z.toFixed(0)}`;
    const beyond = Math.min(...hull(v).map((q) => outside(...q)));
    if (v.phase === 'dock' || v.phase === 'wait') {
      still = 0;
      assert.ok(toLine(v, port.fairway) >= 25, `${where}: ${toLine(v, port.fairway)} m off the fairway`);
      const { x, z } = port.berths.home;
      assert.ok(toLine(v, [[x, z], [x, z]]) >= 25, `${where}: too near the berth`);
      if (v.phase === 'dock') seen.docks++;
      if (v.phase === 'wait' || outside(v.x, v.z) > 0) {
        assert.ok(beyond >= 80, `${where}: waits ${beyond} m off the entrance`);
        const aside = Math.min(...hull(v).map(([x, z]) => Math.abs((x - gate[0]) * Math.cos(h) + (z - gate[1]) * Math.sin(h))));
        assert.ok(aside > 30, `${where}: waits ${aside} m beside the approach`);
      }
    } else if (beyond < 80) seen.longest = Math.max(seen.longest, still);
  }
  return seen;
}

test('passenger ship: stops at least 25 m off the fairway and the berth, in all ports', async () => {
  for (const port of ports) {
    const depthAt = await realDepth(port);
    const seen = watchShip(port, depthAt, walker([port.openWater], 0, 0), 500, 'alone');
    assert.ok(seen.docks > 0, `${port.id}: calls at the port`);
    assert.ok(seen.longest < 3, `${port.id}: stood ${seen.longest} s in the entrance`);
  }
});

test('passenger ship: never stops in or near the entrance while the learner goes in or out, in all ports', async () => {
  for (const port of ports) {
    const depthAt = await realDepth(port), way = [...port.fairway, port.openWater];
    let waited = 0;
    for (const start of [0, 60, 120, 160, 200, 240, 280, 320]) for (const pace of [0.8, 2]) for (const [name, points] of [['out', way], ['in', [...way].reverse()]]) {
      const what = `${name} from ${start} s at ${pace} m/s`;
      const me = walker(points, pace, start), seen = watchShip(port, depthAt, me, 700, what), end = points.at(-1);
      if (pace === 2 && start <= 200) assert.ok(Math.hypot(me.own.x - end[0], me.own.z - end[1]) < 1, `${port.id} ${what}: the learner gets there`);
      assert.ok(seen.longest < 8, `${port.id} ${what}: stood ${seen.longest} s in the entrance`);
      assert.equal(seen.collisions, 0, `${port.id} ${what}`);
      if (seen.phases.has('wait')) waited++;
    }
    if (['lindau', 'konstanz'].includes(port.id)) assert.ok(waited > 0, `${port.id}: waits outside for a learner`);
  }
});

test('passenger ship: a learner who turns about off the entrance keeps it outside; one who lies in the entrance does not lock it in', async () => {
  for (const port of ports) {
    const depthAt = await realDepth(port), h = (port.entrance.out * Math.PI) / 180, gate = [0, 1].map((i) => (port.entrance.a[i] + port.entrance.b[i]) / 2);
    const at = (s, aside) => [gate[0] + Math.sin(h) * s + Math.cos(h) * aside, gate[1] - Math.cos(h) * s + Math.sin(h) * aside];
    const tacking = Array.from({ length: 60 }, (_, i) => at(i % 4 < 2 ? 30 : 60, i % 2 ? 25 : -25));
    const circles = watchShip(port, depthAt, walker(tacking, 1.2, 0), 600, 'to and fro');
    assert.ok(circles.longest < 5, `${port.id}: stood ${circles.longest} s in the entrance`);
    assert.equal(circles.collisions, 0);
    // The learner comes from open water and stops between the pier heads for good.
    for (const start of [0, 100, 180, 220, 260, 300, 340]) {
      const seen = watchShip(port, depthAt, walker([port.openWater, at(60, 0), at(0, 0)], 2.5, start), 900, `lies in the entrance from ${start} s`);
      assert.ok(seen.longest < 20, `${port.id} from ${start} s: stood ${seen.longest} s in the entrance`);
      assert.equal(seen.collisions, 0, `${port.id} from ${start} s`);
    }
  }
});

test('sailing about for ten minutes on a busy day without looking: hardly ever a collision', () => {
  let collisions = 0;
  for (const seed of [1, 2]) {
    const wind = createWind({ dir: 240, speed: 5, gust: 7, seed });
    const me = learner({ heading: 170, z: 260, wind });
    const traffic = createTraffic({ port: training, level: 3, seed, wind });
    let rules = 0;
    for (let i = 0; i < 600 / DT; i++) {
      if (i % 2700 === 2699) me.course = [330, 170, 300, 100][Math.floor(i / 2700) % 4];
      me.step(traffic);
      const order = traffic.situations.map((s) => s.dist);
      assert.deepEqual(order, [...order].sort((a, b) => a - b));
      for (const e of traffic.takeEvents()) { if (e.type === 'collision') collisions++; rules++; }
    }
    assert.ok(rules > 1, 'something to learn happens');
  }
  assert.equal(collisions, 0);
});

test('deterministic by seed; level 0 is empty', () => {
  const go = (seed) => {
    const wind = createWind({ dir: 90, speed: 5, gust: 6, seed: 9 });
    const traffic = createTraffic({ port: training, level: 2, seed, wind });
    const own = { x: 0, z: 300, heading: 0, speed: 0, length: 5, beam: 2, propulsion: 'sail', twd: 90 };
    for (let i = 0; i < 1500; i++) traffic.update(1 / 20, own, { t: i / 20 });
    return JSON.stringify(traffic.vessels);
  };
  assert.equal(go(3), go(3));
  assert.notEqual(go(3), go(4));
  const none = createTraffic({ port: training, level: 0 });
  none.update(DT, { x: 0, z: 300, heading: 0, speed: 0 }, { t: 1 });
  assert.equal(none.vessels.length, 0);
});

test('thirty vessels take well under a millisecond per frame', () => {
  const wind = createWind({ dir: 90, speed: 6, gust: 8, seed: 9 });
  const traffic = createTraffic({ port: training, level: 3, seed: 2, wind });
  const own = { x: 0, z: 300, heading: 0, speed: 1, length: 5, beam: 2, propulsion: 'sail', twd: 90 };
  traffic.update(DT, own, { t: 0 });
  assert.ok(traffic.vessels.length >= 27);
  const start = performance.now();
  for (let i = 1; i <= 3000; i++) traffic.update(1 / 60, own, { t: i / 60 });
  assert.ok((performance.now() - start) / 3000 < 1);
});
