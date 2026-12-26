import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createBoat, createWind, polar } from '../site/sim/physics.js';

const read = (name) => JSON.parse(readFileSync(new URL(`../site/sim/data/${name}.json`, import.meta.url)));
const boats = read('boats');
const harbour = read('harbour');
const KN = 1 / 1.94384;
const steady = (kn, dir = 0) => ({ at: () => ({ dir, speed: kn * KN }) });
const wrap = (d) => ((((d + 180) % 360) + 360) % 360) - 180;
const clamp = (v) => Math.max(-1, Math.min(1, v));
const steer = (heading) => (s, c) => { c.rudder = clamp(wrap(heading - s.heading) * 0.05 - s.yawRate * 0.03); };
const usual = { jolle: 10, yacht: 12 };
const ids = Object.keys(usual);

function run(boat, seconds, env, each, dt = 1 / 60) {
  const n = Math.round(seconds / dt);
  for (let i = 0; i < n; i++) {
    boat.time = (boat.time || 0) + dt;
    if (each) each(boat.state, boat.controls, i * dt);
    boat.step(dt, { ...env, t: boat.time });
  }
  return boat.state;
}
function underSail(id, heading, kn = usual[id], seconds = 40) {
  const boat = createBoat(boats[id], { heading, speed: 2 });
  boat.controls.autoTrim = true;
  run(boat, seconds, { wind: steady(kn) }, steer(heading));
  boat.controls.autoTrim = false;
  boat.takeEvents();
  return boat;
}
function bare(id, at, controls = {}) {
  const boat = createBoat(boats[id], at);
  Object.assign(boat.controls, { mainHoist: 0, jibHoist: 0, ...controls });
  return boat;
}
const types = (boat) => boat.takeEvents().map((e) => e.type);
const near = (v, lo, hi, what) => assert.ok(v >= lo && v <= hi, `${what}: ${v} not in ${lo}..${hi}`);

test('boats.json has what the other modules need', () => {
  for (const id of ids) {
    const b = boats[id];
    assert.equal(b.confirmed, false);
    for (const lang of ['de', 'en', 'tr']) assert.ok(b.name[lang]);
    assert.ok(b.length > 0 && b.beam > 0 && b.hull.length > 5);
    for (const [x, z] of b.hull) assert.ok(Math.abs(x) <= b.beam / 2 + 1e-9 && Math.abs(z) <= b.length / 2 + 1e-9);
  }
});

test('polar: speeds, leeway and heel at the reference winds', () => {
  const at = (id, twa) => polar(boats[id], usual[id] * KN, [twa])[0];
  const j45 = at('jolle', 45), j90 = at('jolle', 90), y45 = at('yacht', 45), y90 = at('yacht', 90), y180 = at('yacht', 180);
  near(j45.speed / KN, 3.7, 4.7, 'dinghy close-hauled');
  near(-j45.leeway, 3, 7, 'dinghy leeway');
  near(j90.speed / KN, 5, 6, 'dinghy beam reach');
  near(y45.speed / KN, 4.7, 5.5, 'yacht close-hauled');
  near(-y45.leeway, 3, 7, 'yacht leeway');
  near(y90.speed / KN, 6, 6.7, 'yacht beam reach');
  near(-y45.heel, 10, 22, 'yacht heel');
  assert.ok(y180.speed < y90.speed);
  near(-j45.rudder, 0, 5, 'dinghy weather helm');
  near(-y45.rudder, 0.5, 6, 'yacht weather helm');
});

test('head to wind the boat stops, and reports being in irons', () => {
  for (const id of ids) {
    const boat = underSail(id, 315);
    let stopped = null, flap = 0;
    run(boat, 45, { wind: steady(usual[id]) }, (s, c, t) => {
      steer(0)(s, c);
      if (stopped === null && s.speed < 0.4 * KN) stopped = t;
      if (Math.abs(s.twa) < 5) flap = Math.max(flap, s.flapMain);
    });
    near(stopped, 7, 27, `${id} stops`);
    assert.ok(boat.state.speed < 0.1);
    assert.ok(types(boat).includes('in-irons'));
    assert.equal(boat.state.course, 'im-wind');
    assert.equal(boat.state.mainTrim, 'flapping');
    assert.ok(flap > 0.9);
  }
});

test('a tack works with way on and fails when started too slowly', () => {
  for (const id of ids) {
    const wind = steady(usual[id]);
    const tack = (boat) => {
      boat.controls.autoTrim = true;
      let through = false;
      run(boat, 25, { wind }, (s, c) => {
        if (s.twa < -42) through = true;
        if (through) steer(45)(s, c); else c.rudder = 0.8;
      });
      return through;
    };
    const quick = underSail(id, 315);
    assert.ok(tack(quick), `${id} tacks`);
    near(-quick.state.twa, 35, 55, `${id} new course`);
    assert.ok(quick.state.boom > 0 && quick.state.jib > 0, 'sails out to starboard with the wind from port');
    assert.equal(quick.state.tack, 'port');
    assert.deepEqual(types(quick), ['tack']);
    assert.ok(!tack(createBoat(boats[id], { heading: 315, speed: 1 * KN })), `${id} must not tack from 1 kn`);
  }
});

test('a backed jib brings the bow out of irons, to the side away from it', () => {
  for (const id of ids) for (const [side, sign] of [['port', 1], ['starboard', -1]]) {
    const boat = createBoat(boats[id], {});
    Object.assign(boat.controls, { main: 0.4, jib: 0, jibSide: side });
    run(boat, 10, { wind: steady(usual[id]) });
    const turned = wrap(boat.state.heading) * sign;
    assert.ok(turned > 35, `${id} ${side} turned ${turned}`);
    assert.equal(boat.state.jibTrim, 'backed');
    boat.controls.jibSide = 'auto';
    boat.controls.autoTrim = true;
    run(boat, 25, { wind: steady(usual[id]) }, steer(60 * sign));
    assert.ok(boat.state.speed > 3 * KN);
  }
});

test('letting go one sheet turns the boat: jib luffs, main bears away', () => {
  for (const id of ids) {
    const after = (change) => {
      const boat = underSail(id, 315);
      boat.controls.rudder = boat.state.rudderAngle / boats[id].rudder.maxAngle;
      Object.assign(boat.controls, change);
      return run(boat, 8, { wind: steady(usual[id]) }).twa;
    };
    assert.ok(after({ jib: 1 }) < 43);
    assert.ok(after({ main: 1 }) > 52);
  }
});

test('bad trim costs speed and the advice says why', () => {
  for (const id of ids) {
    const wind = steady(usual[id]);
    const speedWith = (main, jib) => {
      const boat = underSail(id, 270);
      boat.controls.main = main; boat.controls.jib = jib;
      run(boat, 40, { wind }, steer(270));
      return boat.state;
    };
    const good = underSail(id, 270).state;
    assert.equal(good.mainTrim, 'good');
    assert.equal(good.jibTrim, 'good');
    const tight = speedWith(0, 0), loose = speedWith(1, 1);
    assert.ok(tight.speed < 0.88 * good.speed, `${id} overtrimmed ${tight.speed} of ${good.speed}`);
    assert.ok(loose.speed < 0.7 * good.speed, `${id} flapping ${loose.speed} of ${good.speed}`);
    assert.ok(['ease', 'stalled'].includes(tight.mainTrim));
    assert.equal(loose.mainTrim, 'flapping');
    assert.ok(tight.mainIdeal > 0.2 && tight.mainIdeal < 0.8);
  }
});

test('gybe: the boom swings over; hauling the main in first makes it a controlled one', () => {
  for (const id of ids) for (const controlled of [true, false]) {
    const wind = steady(usual[id]);
    const boat = createBoat(boats[id], { heading: 200, speed: 2 });
    boat.controls.main = 1;
    run(boat, 10, { wind }, steer(200));
    assert.ok(boat.state.boom < -60);
    if (controlled) { boat.controls.main = 0; run(boat, 4, { wind }, steer(200)); }
    boat.takeEvents();
    run(boat, 14, { wind }, (s, c) => { steer(150)(s, c); if (s.boom > 2) c.main = 0.9; });
    assert.ok(boat.state.boom > 50, `${id} boom ${boat.state.boom}`);
    const events = boat.takeEvents().filter((e) => e.type === 'gybe');
    assert.equal(events.length, 1);
    assert.equal(events[0].controlled, controlled);
    assert.ok(events[0].force > 0);
  }
});

test('turning rates, and a centred rudder nearly holds the course', () => {
  for (const [id, lo, hi] of [['jolle', 24, 40], ['yacht', 10, 18]]) {
    const boat = bare(id, { speed: 4 * KN }, { rudder: 1 });
    let rate = 0;
    run(boat, 3, { wind: steady(0) }, (s) => { rate = Math.max(rate, s.yawRate); });
    near(rate, lo, hi, `${id} turn rate`);
    const free = underSail(id, 315);
    free.controls.rudder = 0;
    run(free, 6, { wind: steady(usual[id]) });
    near(free.state.twa, 28, 47, `${id} hands off, luffs slowly`);
  }
});

test('the rudder needs flow and works the other way going astern', () => {
  for (const id of ids) {
    const still = bare(id, {}, { rudder: 1 });
    run(still, 5, { wind: steady(0) });
    assert.ok(Math.abs(wrap(still.state.heading)) < 0.1);
    const astern = bare(id, { speed: -1.5 }, { rudder: 1 });
    run(astern, 4, { wind: steady(0) });
    assert.ok(wrap(astern.state.heading) < -5);
  }
});

test('board up means much more leeway', () => {
  const leeway = (board) => {
    const boat = underSail('jolle', 300);
    boat.controls.board = board;
    run(boat, 15, { wind: steady(10) }, steer(300));
    return -boat.state.leeway;
  };
  assert.ok(leeway(0) > 2.5 * leeway(1));
});

test('dinghy: capsize when overpowered, then righting', () => {
  const boat = createBoat(boats.jolle, { heading: 270, speed: 3 });
  Object.assign(boat.controls, { main: 0, jib: 0 });
  run(boat, 20, { wind: steady(24) }, steer(270));
  assert.ok(boat.state.capsized);
  assert.equal(types(boat).filter((t) => t === 'capsize').length, 1);
  assert.ok(boat.right());
  run(boat, 6, { wind: steady(8) });
  assert.ok(!boat.state.capsized && Math.abs(boat.state.heel) < 20);
  assert.ok(types(boat).includes('righted'));
});

test('yacht: rounds up when overpowered, never capsizes; a reef takes heel off', () => {
  const boat = createBoat(boats.yacht, { heading: 270, speed: 3 });
  Object.assign(boat.controls, { main: 0, jib: 0 });
  let least = 180;
  run(boat, 40, { wind: steady(27) }, (s, c) => { steer(270)(s, c); least = Math.min(least, Math.abs(s.twa)); });
  assert.ok(least < 40, `closest to the wind ${least}`);
  assert.ok(!boat.state.capsized);
  const heel = (reef) => {
    const b = createBoat(boats.yacht, { heading: 300, speed: 2 });
    Object.assign(b.controls, { reef, main: 0.2, jib: 0.1 });
    return Math.abs(run(b, 30, { wind: steady(16) }, steer(300)).heel);
  };
  assert.ok(heel(1) < heel(0) - 1.5);
});

test('engine: speed, stopping distance, propwalk, steering', () => {
  const calm = { wind: steady(0) };
  const full = bare('yacht', {}, { engine: true, throttle: 1 });
  run(full, 90, calm, steer(0));
  near(full.state.speed / KN, 5, 7, 'yacht flat out');
  near(full.state.rpm, 3000, 3200, 'rpm');

  const stop = bare('yacht', { speed: 3 * KN }, { engine: true, throttle: -0.7 });
  let done = null;
  run(stop, 20, calm, (s) => { if (done === null && s.speed <= 0) done = -s.z; });
  near(done / boats.yacht.length, 0.6, 2, 'stopping distance in boat lengths');

  const walk = bare('yacht', {}, { engine: true, throttle: -0.6 });
  run(walk, 5, calm);
  near(wrap(walk.state.heading), 3, 40, 'stern walks to port, so the bow goes to starboard');
  const other = structuredClone(boats.yacht);
  other.engine.propwalkAsternTo = 'starboard';
  const left = createBoat(other);
  Object.assign(left.controls, { mainHoist: 0, jibHoist: 0, engine: true, throttle: -0.6 });
  run(left, 5, calm);
  assert.ok(Math.abs(wrap(left.state.heading) + wrap(walk.state.heading)) < 1e-6);

  const kick = bare('yacht', {}, { engine: true, throttle: 0.5, rudder: 1 });
  run(kick, 4, calm);
  assert.ok(wrap(kick.state.heading) > 6, 'prop wash turns a boat with little way on');

  const out = bare('jolle', {}, { engine: true, throttle: 0.5, rudder: 1 });
  run(out, 4, calm);
  assert.ok(wrap(out.state.heading) > 10);
  const off = bare('yacht', {}, { throttle: 1 });
  run(off, 5, calm);
  assert.ok(Math.abs(off.state.speed) < 1e-6 && off.state.rpm === 0);
});

test('bare boat drifts downwind and the bow falls off', () => {
  for (const id of ids) {
    const boat = bare(id, { heading: 315 });
    run(boat, 60, { wind: steady(12) });
    near(boat.state.sog / (12 * KN), 0.02, 0.13, `${id} drift`);
    assert.ok(boat.state.z > 5 && boat.state.twa > 50);
  }
});

test('current carries the boat', () => {
  const boat = bare('yacht', {});
  run(boat, 10, { wind: steady(0), current: { x: 0.5, z: 0 } });
  assert.ok(Math.abs(boat.state.x - 5) < 0.3);
  near(boat.state.cog, 85, 95, 'cog');
});

test('mooring lines hold the boat', () => {
  const berth = harbour.berths.home;
  for (const id of ids) {
    const boat = bare(id, { x: berth.x, z: berth.z, heading: berth.heading });
    const c = boats[id].cleats, half = boats[id].length / 2;
    const line = (name, cleat, dz) => ({ id: name, boat: c[cleat], shore: [28.9, berth.z + dz], length: Math.hypot(28.9 - berth.x + c[cleat][0], 2) + 0.2 });
    const lines = [line('bow', 'bow-port', half + 1), line('stern', 'stern-port', -half - 1)];
    run(boat, 90, { wind: steady(18, 90), lines, walls: harbour.walls, fenders: true });
    assert.ok(Math.hypot(boat.state.x - berth.x, boat.state.z - berth.z) < 2, `${id} at ${boat.state.x},${boat.state.z}`);
    assert.ok(boat.state.held && boat.state.sog < 0.1);
  }
});

test('walls stop the boat; the event tells wall and speed', () => {
  for (const id of ids) for (const fenders of [false, true]) {
    const boat = bare(id, { x: 100, z: 20, heading: 90, speed: 1 });
    let impact = 0;
    run(boat, 60, { wind: steady(8, 270), walls: harbour.walls, fenders }, (s) => { impact = Math.max(impact, s.impact); });
    assert.ok(boat.state.x < 138.5);
    const hit = boat.takeEvents().find((e) => e.type === 'impact');
    assert.equal(hit.wall, 'uebungssteg');
    near(hit.speed, 0.2, 1.2, 'contact speed');
    assert.ok(impact >= hit.speed - 1e-9);
  }
  // Pier head against the side of the hull: no hull corner is inside the wall.
  const side = bare('yacht', { x: -9.0 + 1.6, z: 0, heading: 0 });
  run(side, 60, { wind: steady(20, 90), walls: harbour.walls, fenders: true });
  assert.ok(side.state.x > -9);
});

test('grounding stops the boat; board up or engine astern frees her', () => {
  const depthAt = (x, z) => 3 + z * 0.05; // shoaling to the north
  for (const id of ids) {
    const boat = bare(id, { speed: 1.5, z: -20 });
    run(boat, 60, { wind: steady(0), depthAt }, id === 'yacht' ? undefined : (s, c) => { c.engine = !s.aground; c.throttle = 0.5; });
    assert.ok(types(boat).includes('aground'), id);
    Object.assign(boat.controls, { engine: true, throttle: -1, board: 0 });
    run(boat, 40, { wind: steady(0), depthAt });
    assert.ok(!boat.state.aground, `${id} free again`);
  }
});

test('hoisting takes time and is hard with a full main', () => {
  const time = (heading) => {
    const boat = createBoat(boats.yacht, { heading });
    Object.assign(boat.controls, { mainHoist: 0, jibHoist: 0, main: 0.5 });
    run(boat, 0.2, { wind: steady(10) });
    boat.controls.mainHoist = 1;
    let t = 0;
    while (boat.state.mainHoist < 1 && t < 200) { run(boat, 0.5, { wind: steady(10) }, steer(heading)); t += 0.5; }
    return t;
  };
  const up = time(0);
  near(up, 15, 30, 'into the wind');
  assert.ok(time(250) > 1.5 * up);
});

test('port and starboard are mirror images', () => {
  for (const id of ids) {
    const plain = structuredClone(boats[id]);
    plain.engine.propwalk = plain.engine.propwalkAhead = 0;
    const go = (sign) => {
      const boat = createBoat(plain, { heading: 0, speed: 1 });
      const wind = steady(11, sign * 50);
      run(boat, 90, { wind }, (s, c, t) => {
        c.rudder = sign * 0.5 * Math.sin(t / 5);
        c.main = 0.5 + 0.5 * Math.sin(t / 7);
        c.jib = 0.5 + 0.5 * Math.cos(t / 9);
        c.engine = t > 50; c.throttle = Math.sin(t / 6);
      });
      return boat.state;
    };
    const a = go(1), b = go(-1);
    for (const key of ['x', 'sway', 'heel', 'boom', 'jib', 'twa', 'awa', 'yawRate']) assert.ok(Math.abs(a[key] + b[key]) < 1e-4, `${id} ${key}: ${a[key]} ${b[key]}`);
    for (const key of ['z', 'speed', 'mainIdeal', 'jibIdeal']) assert.ok(Math.abs(a[key] - b[key]) < 1e-4, `${id} ${key}`);
  }
});

test('the step size does not change the result much', () => {
  for (const id of ids) {
    const go = (dt) => {
      const boat = createBoat(boats[id], { heading: 300, speed: 1 });
      boat.controls.autoTrim = true;
      return run(boat, 60, { wind: steady(usual[id]) }, steer(300), dt);
    };
    const a = go(1 / 60), b = go(0.1);
    assert.ok(Math.abs(a.speed - b.speed) < 0.08, `${id} ${a.speed} ${b.speed}`);
    assert.ok(Math.abs(a.heel - b.heel) < 1.5);
  }
});

test('ten minutes of random handling stay finite and sane', () => {
  let seed = 7;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
  const pick = (list) => list[Math.floor(random() * list.length)];
  for (const id of ids) {
    const boat = createBoat(boats[id], { x: 0, z: 100, heading: 20 });
    const wind = createWind({ dir: 200, speed: 9, gust: 16, seed: 3 });
    const depthAt = (x, z) => 3 + (z + 25) * 0.02;
    let lines = [];
    let t = 0;
    for (let block = 0; block < 200; block++) {
      Object.assign(boat.controls, {
        rudder: random() * 2 - 1, main: random(), jib: random(), jibSide: pick(['auto', 'port', 'starboard']),
        mainHoist: pick([0, 0.5, 1, 1]), jibHoist: pick([0, 1, 1]), reef: pick([0, 1, 2]), board: random(),
        throttle: random() * 2 - 1, engine: random() < 0.4, hike: pick(['auto', 'auto', -1, 1]), autoTrim: random() < 0.2,
      });
      if (block % 40 === 39) wind.set({ dir: random() * 360, speed: random() * 14 });
      lines = random() < 0.1 ? [{ id: 'a', boat: [0, -2], shore: [boat.state.x + 2, boat.state.z], length: 1 }] : [];
      const dt = pick([1 / 60, 0.033, 0.1]);
      for (let k = 0; k < 3 / dt; k++) {
        t += dt;
        const s = boat.step(dt, { t, wind, depthAt, walls: harbour.walls, lines, fenders: block % 2 === 0, current: { x: 0.1, z: -0.1 } });
        for (const key in s) if (typeof s[key] === 'number') assert.ok(Number.isFinite(s[key]), `${id} ${key} at ${t}`);
        assert.ok(Math.abs(s.speed) < 12 && Math.abs(s.sway) < 6 && Math.abs(s.yawRate) < 200 && Math.abs(s.heel) < 150, `${id} ${JSON.stringify(s)}`);
      }
      if (boat.state.canRight) boat.right();
      boat.takeEvents();
    }
  }
});

test('bad control values do no harm', () => {
  const boat = createBoat(boats.jolle, { heading: 300 });
  Object.assign(boat.controls, { rudder: NaN, main: undefined, jib: 7, throttle: 'x', reef: 9, board: null });
  run(boat, 5, { wind: steady(10) });
  assert.ok(Number.isFinite(boat.state.x) && Number.isFinite(boat.state.speed));
  boat.step(0, {});
  boat.step(0.05, {});
});

test('wind: repeatable, within its gusts, moves downwind, eases to new values', () => {
  const options = { dir: 220, speed: 5, gust: 9, shiftiness: 8, seed: 11 };
  const a = createWind(options), b = createWind(options);
  let high = 0, low = 99, sum = 0, n = 0;
  for (let t = 0; t < 3000; t += 1) {
    const p = a.at(10, 20, t), q = b.at(10, 20, t);
    assert.deepEqual(p, q);
    high = Math.max(high, p.speed); low = Math.min(low, p.speed); sum += p.speed; n++;
    assert.ok(Math.abs(wrap(p.dir - 220)) <= 8 + 1e-9);
  }
  near(high, 7, 9.0001, 'gusts');
  near(low, 2.4, 4.9, 'lulls');
  near(sum / n, 4.3, 5.9, 'mean');
  // What is here now is one second later 5 m further downwind (wind from 220 blows towards 40).
  const ux = Math.sin(40 / 57.29578), uz = -Math.cos(40 / 57.29578);
  assert.ok(Math.abs(b.at(0, 0, 3000).speed - b.at(5 * ux, 5 * uz, 3001).speed) < 1e-3);
  const before = a.at(0, 0, 3000);
  a.set({ dir: 300, speed: 10, gust: 12, ease: 10 });
  const just = a.at(0, 0, 3000.05);
  assert.ok(Math.abs(just.speed - before.speed) < 0.1 && Math.abs(wrap(just.dir - before.dir)) < 1);
  a.at(0, 0, 3015);
  assert.ok(Math.abs(a.mean.speed - 10) < 1e-9 && Math.abs(a.mean.dir - 300) < 1e-9);
  const other = createWind({ ...options, seed: 12 });
  assert.notEqual(other.at(0, 0, 0).speed, b.at(0, 0, 0).speed);
});
