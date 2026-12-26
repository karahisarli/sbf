// Other vessels on the lake: how they move, who has to give way, and what the learner is told.
// Pure logic, no DOM and no three.js, runs in Node. Interface and signs: docs/simulator.md.
// Vessel values, rule texts and their sources: data/traffic.json.
//
// Units: metres, seconds, m/s; headings in compass degrees, x east, z south. "Clearance" is the
// distance from a point to the nearest shore, shoal, wall or harbour area.

const url = new URL('./data/traffic.json', import.meta.url);
const DATA = url.protocol === 'file:'
  ? JSON.parse(await (await import('node:fs/promises')).readFile(url, 'utf8'))
  : await (await fetch(url)).json();

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
const THINK = 0.25;      // seconds between two decisions of a vessel
const CELL = 10;         // metres of the clearance map
const HALF = 1000;       // half the width of that map
const CLEAR_DEPTH = 1.8; // shallower than this counts as shore

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const wrap = (d) => { d = ((d % 360) + 360) % 360; return d > 180 ? d - 360 : d; };
const wrap360 = (d) => ((d % 360) + 360) % 360;
const approach = (v, goal, step) => (v < goal ? Math.min(goal, v + step) : Math.max(goal, v - step));
const bearing = (dx, dz) => wrap360(Math.atan2(dx, -dz) * DEG);
const sin = (h) => Math.sin(h * RAD);
const cos = (h) => Math.cos(h * RAD);
const num = (v, fallback) => (Number.isFinite(v) ? v : fallback);

function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function interpolate(points, x) {
  for (let i = 1; i < points.length; i++) if (x <= points[i][0]) {
    const [x0, y0] = points[i - 1], [x1, y1] = points[i];
    return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return points[points.length - 1][1];
}

function segmentDistance(px, pz, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const k = clamp(((px - a[0]) * dx + (pz - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
  return Math.hypot(px - a[0] - dx * k, pz - a[1] - dz * k);
}

function insidePolygon(polygon, x, z) {
  let c = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [ax, az] = polygon[i], [bx, bz] = polygon[j];
    if ((az > z) !== (bz > z) && x < ((bx - ax) * (z - az)) / (bz - az) + ax) c = !c;
  }
  return c;
}

// Free water between two hulls, each taken as a round-ended strip. Negative = they touch.
function hullGap(a, b) {
  const ends = (v) => {
    const h = Math.max(0, v.length / 2 - v.beam / 2);
    return [[v.x - sin(v.heading) * h, v.z + cos(v.heading) * h], [v.x + sin(v.heading) * h, v.z - cos(v.heading) * h]];
  };
  const [a0, a1] = ends(a), [b0, b1] = ends(b);
  const side = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const crossing = side(a0, a1, b0) * side(a0, a1, b1) < 0 && side(b0, b1, a0) * side(b0, b1, a1) < 0;
  const d = crossing ? 0 : Math.min(segmentDistance(...a0, b0, b1), segmentDistance(...a1, b0, b1), segmentDistance(...b0, a0, a1), segmentDistance(...b1, a0, a1));
  return d - (a.beam + b.beam) / 2;
}

// Closest point of approach of two points that keep course and speed.
function closest(ax, az, avx, avz, bx, bz, bvx, bvz) {
  const dx = bx - ax, dz = bz - az, vx = bvx - avx, vz = bvz - avz;
  const vv = vx * vx + vz * vz;
  const t = vv < 1e-4 ? 0 : -(dx * vx + dz * vz) / vv;
  const at = Math.max(0, t);
  return { tcpa: t, cpa: Math.hypot(dx + vx * at, dz + vz * at), dist: Math.hypot(dx, dz) };
}

// ---------------------------------------------------------------- the rules

const RANK = { ship: 5, fishing: 4, sail: 3, oars: 2, engine: 1 };

/**
 * Who gives way when a and b are on a collision course?
 * a, b: {x, z, heading, speed, length, propulsion:'sail'|'engine'|'oars', tack, signal, vx, vz}; twd: wind direction.
 * waters: 'bodensee' (BSO), 'binnen' (BinSchStrO) or 'see' (KVR).
 * Returns {rule, giveWay:'a'|'b'|'both'}.
 */
export function rightOfWay(a, b, { twd = 0, waters = DATA.waters } = {}) {
  const from = (p, q) => wrap(bearing(q.x - p.x, q.z - p.z) - p.heading); // where p sees q
  const aSeesB = from(a, b), bSeesA = from(b, a);
  const vel = (v) => [num(v.vx, sin(v.heading) * v.speed), num(v.vz, -cos(v.heading) * v.speed)];
  const [avx, avz] = vel(a), [bvx, bvz] = vel(b);
  const closing = (avx - bvx) * (b.x - a.x) + (avz - bvz) * (b.z - a.z) > 0;
  // Coming up from more than 22.5 degrees abaft the beam.
  const overtakes = (seen, sees, fast, slow) => closing && Math.abs(seen) > 112.5 && Math.abs(sees) < 90 && fast.speed > slow.speed;
  const over = overtakes(bSeesA, aSeesB, a, b) ? 'a' : overtakes(aSeesB, bSeesA, b, a) ? 'b' : null;
  if (waters === 'see' && over) return { rule: 'overtaking', giveWay: over };

  const kind = (v) => {
    if (waters === 'bodensee' && v.signal === 'green-ball') return 'ship';
    if (waters === 'binnen' && v.length >= 20) return 'ship';
    if (waters !== 'binnen' && v.signal === 'white-ball') return 'fishing';
    return v.propulsion;
  };
  const ka = kind(a), kb = kind(b);
  if (ka !== kb) {
    const top = RANK[ka] > RANK[kb] ? ka : kb;
    const giveWay = top === ka ? 'b' : 'a';
    if (top === 'ship') return { rule: waters === 'binnen' ? 'large-vessel' : 'priority', giveWay };
    if (top === 'fishing') return { rule: 'fishing', giveWay };
    if (top === 'oars') return { rule: 'power-rowing', giveWay };
    return { rule: ka === 'oars' || kb === 'oars' ? 'sail-rowing' : 'power-sail', giveWay };
  }
  // Same kind of vessel.
  if (over) return { rule: 'overtaking', giveWay: over };
  if (ka === 'sail') {
    if (a.tack !== b.tack) return { rule: 'sail-port-starboard', giveWay: a.tack === 'port' ? 'a' : 'b' };
    const upwind = (v) => v.x * sin(twd) - v.z * cos(twd);
    return { rule: 'sail-windward', giveWay: upwind(a) > upwind(b) ? 'a' : 'b' };
  }
  if (Math.abs(wrap(a.heading - b.heading)) > 168 && Math.abs(aSeesB) < 20 && Math.abs(bSeesA) < 20) return { rule: 'power-head-on', giveWay: 'both' };
  return { rule: 'power-crossing', giveWay: aSeesB >= 0 ? 'a' : 'b' };
}

// ---------------------------------------------------------------- where there is water

// Making the map takes about 0.1 s, so a restarted lesson in the same port uses it again.
const charts = new WeakMap();
function chartOf(port, depthAt) {
  let c = charts.get(port);
  if (!c || c.depthAt !== depthAt) { c = { depthAt, chart: createChart(port, depthAt) }; charts.set(port, c); }
  return c.chart;
}

function createChart(port, depthAt) {
  const walls = port.walls || [];
  const { a, b, out } = port.entrance;
  const gate = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const open = port.openWater;
  const basin = port.basin && port.basin.polygon;
  const x0 = (gate[0] + open[0]) / 2 - HALF, z0 = (gate[1] + open[1]) / 2 - HALF;
  const n = Math.round((2 * HALF) / CELL);
  const depth = (x, z) => {
    if (typeof depthAt === 'function') { const d = depthAt(x, z); return Number.isFinite(d) ? d : 50; }
    return Number.isFinite(port.shoreZ) && z < port.shoreZ ? -1 : 50;
  };
  const wallDistance = (x, z) => {
    let d = Infinity;
    for (const w of walls) d = Math.min(d, segmentDistance(x, z, w.a, w.b) - w.width / 2);
    return d;
  };

  const water = new Float32Array(n * n).fill(1e4);
  const at = (i) => (i + 0.5) * CELL;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (depth(x0 + at(i), z0 + at(j)) < CLEAR_DEPTH) water[j * n + i] = 0;
  for (const w of walls) {
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    for (let s = 0; s <= len + 4; s += 4) {
      const k = Math.min(1, s / (len || 1));
      const i = Math.floor((w.a[0] + (w.b[0] - w.a[0]) * k - x0) / CELL), j = Math.floor((w.a[1] + (w.b[1] - w.a[1]) * k - z0) / CELL);
      if (i >= 0 && j >= 0 && i < n && j < n) water[j * n + i] = 0;
    }
  }
  // Everybody but the passenger ships keeps out of the harbour and away from its entrance.
  const lakeOnly = Float32Array.from(water);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = x0 + at(i), z = z0 + at(j);
    if (Math.hypot(x - gate[0], z - gate[1]) < 70 || (basin && insidePolygon(basin, x, z))) lakeOnly[j * n + i] = 0;
  }
  const spread = (d) => {
    const near = [[-1, 0, CELL], [0, -1, CELL], [-1, -1, CELL * 1.414], [1, -1, CELL * 1.414]];
    const pass = (s, e, st, sign) => {
      for (let j = s; j !== e; j += st) for (let i = s; i !== e; i += st) {
        let v = d[j * n + i];
        for (const [dx, dy, c] of near) {
          const p = i + dx * sign, q = j + dy * sign;
          if (p >= 0 && q >= 0 && p < n && q < n) v = Math.min(v, d[q * n + p] + c);
        }
        d[j * n + i] = v;
      }
    };
    pass(0, n, 1, 1); pass(n - 1, -1, -1, -1);
    return d;
  };
  spread(water); spread(lakeOnly);
  const reader = (d) => (x, z) => {
    const u = (x - x0) / CELL - 0.5, v = (z - z0) / CELL - 0.5;
    if (u < 0 || v < 0 || u >= n - 1 || v >= n - 1) return 0;
    const i = u | 0, j = v | 0, f = u - i, g = v - j, o = j * n + i;
    return (d[o] * (1 - f) + d[o + 1] * f) * (1 - g) + (d[o + n] * (1 - f) + d[o + n + 1] * f) * g;
  };
  const clearance = reader(lakeOnly), anyWater = reader(water);

  // The part of the lake that hangs together with the open water off the port.
  const seen = new Uint8Array(n * n);
  const start = Math.floor((open[1] - z0) / CELL) * n + Math.floor((open[0] - x0) / CELL);
  const queue = [start], openCells = [], shoreCells = [];
  seen[start] = 1;
  while (queue.length) {
    const c = queue.pop(), i = c % n, j = (c / n) | 0;
    const spot = [x0 + at(i), z0 + at(j)], free = lakeOnly[c];
    if (i > 2 && j > 2 && i < n - 3 && j < n - 3) {
      if (free > 70) openCells.push(spot);
      if (free > 25 && free < 130) shoreCells.push(spot);
    }
    for (const q of [i > 0 ? c - 1 : -1, i < n - 1 ? c + 1 : -1, c - n, c + n]) if (q >= 0 && q < n * n && !seen[q] && lakeOnly[q] > 14) { seen[q] = 1; queue.push(q); }
  }
  const sees = (field, p, q, need) => {
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]), steps = Math.max(1, Math.ceil(d / 12));
    for (let i = 1; i <= steps; i++) if (field(p[0] + ((q[0] - p[0]) * i) / steps, p[1] + ((q[1] - p[1]) * i) / steps) < need) return false;
    return true;
  };
  return { gate, out, basin, depth, wallDistance, clearance, anyWater, openCells, shoreCells, sees: (p, q, need) => sees(clearance, p, q, need), seesAny: (p, q, need) => sees(anyWater, p, q, need) };
}

// The track of a passenger ship: from far out to a waiting place beside the approach, then through the
// entrance to a place in the basin. Neither place is near the learner's way: hull at least KEEP metres off
// the fairway and the home berth. Points: [far, hold] or [far, hold, approach, gate, (bend,) dock].
const KEEP = 25;        // metres between a stopped ship and the fairway or the home berth
const OFF_ENTRANCE = 80; // metres between a waiting ship and the line between the pier heads
function createLane(port, chart, ship) {
  const { gate, out } = chart;
  const go = (p, dir, s) => [p[0] + sin(dir) * s, p[1] - cos(dir) * s];
  const fairway = port.fairway || [], home = port.berths && port.berths.home;
  const half = ship.length / 2, beam = ship.beam / 2;
  const lineDistance = (p, points) => points.reduce((d, q, i) => (i ? Math.min(d, segmentDistance(...p, points[i - 1], q)) : d), Infinity);
  // Is a ship lying at p with this heading out of the learner's way?
  const free = (p, dir) => {
    for (let s = -half; s <= half; s += 4) {
      const q = go(p, dir, s);
      if (lineDistance(q, fairway) < KEEP + beam || (home && Math.hypot(q[0] - home.x, q[1] - home.z) < KEEP + beam)) return false;
    }
    return true;
  };
  const room = (p, more) => chart.wallDistance(...p) > beam + more && chart.depth(...p) > CLEAR_DEPTH;
  const reach = (p, dir, most, more) => { let s = 0; while (s < most && room(go(p, dir, s + 2), more)) s += 2; return s; };

  // A place in the basin, straight ahead or round one bend.
  let inner = null;
  const inward = out + 180, straight = room(gate, 2.5) && reach(gate, out, 80, 2.5) >= 80 ? reach(gate, inward, 220, 2.5) : 0;
  let shortest = Infinity;
  for (let s = half + 8; s + half + 3 <= straight; s += 5) if (free(go(gate, inward, s), inward)) { inner = [go(gate, inward, s)]; shortest = s; break; }
  for (let first = 20; first <= straight - 10; first += 5) for (const turn of [30, -30, 45, -45, 60, -60, 75, -75]) {
    const bend = go(gate, inward, first), dir = inward + turn;
    if (!room(bend, 9)) continue;
    const most = reach(bend, dir, 160, 5) - half - 3;
    for (let s = half + 14; s <= most && first + s + 15 < shortest; s += 5) if (free(go(bend, dir, s), dir)) { inner = [bend, go(bend, dir, s)]; shortest = first + s + 15; break; }
  }

  // The waiting place, off to the side, also of the way between the fairway and open water.
  const approachPoint = go(gate, out, 70);
  const learnersWay = [...fairway.slice(-1), port.openWater];
  let best = null;
  for (let ahead = OFF_ENTRANCE + half + 6; ahead <= 200; ahead += 12) for (let aside = 60; aside <= 120; aside += 10) for (const side of [1, -1]) {
    const hold = go(go(gate, out, ahead), out + 90 * side, aside);
    if (!chart.seesAny(approachPoint, hold, ship.shoreMin)) continue;
    const clear = learnersWay.length > 1 ? lineDistance(hold, learnersWay) : 99;
    const from = Math.hypot(hold[0] - gate[0], hold[1] - gate[1]);
    // With a way in it waits further off, so that it can turn towards the entrance.
    const score = Math.abs(from - (inner ? 180 : 125)) + Math.max(0, 60 - clear) * 3;
    if (best && score >= best.score) continue;
    let far = null;
    for (let length = 800; length >= 250 && !far; length -= 50) for (let off = 0; off <= 80 && !far; off += 10) for (const s of [side, -side]) {
      const dir = out + s * off, p = go(hold, dir, length);
      if (free(hold, dir) && chart.seesAny(hold, p, 35)) { far = p; break; }
    }
    if (far) best = { score, far, hold };
  }
  if (!best) return null;
  return { points: inner ? [best.far, best.hold, approachPoint, gate, ...inner] : [best.far, best.hold], inside: !!inner };
}

function polyline(points) {
  const marks = [0];
  for (let i = 1; i < points.length; i++) marks.push(marks[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  const length = marks[marks.length - 1];
  return {
    length, marks,
    at(s) {
      s = clamp(s, 0, length);
      let i = 1;
      while (i < marks.length - 1 && marks[i] < s) i++;
      const k = (s - marks[i - 1]) / (marks[i] - marks[i - 1] || 1);
      return [points[i - 1][0] + (points[i][0] - points[i - 1][0]) * k, points[i - 1][1] + (points[i][1] - points[i - 1][1]) * k];
    },
    nearest(x, z) {
      let best = Infinity, found = 0;
      for (let i = 1; i < points.length; i++) {
        const [ax, az] = points[i - 1], dx = points[i][0] - ax, dz = points[i][1] - az;
        const k = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1);
        const d = Math.hypot(x - ax - dx * k, z - az - dz * k);
        if (d < best) { best = d; found = marks[i - 1] + k * (marks[i] - marks[i - 1]); }
      }
      return { s: found, distance: best };
    },
  };
}

// ---------------------------------------------------------------- traffic

export function createTraffic({ port, level = 1, seed = 1, depthAt = null, wind = null, waters = DATA.waters } = {}) {
  const L = DATA.limits;
  const rnd = random(seed * 7919 + 13);
  const between = (lo, hi) => lo + (hi - lo) * rnd();
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const chart = chartOf(port, depthAt);
  const lane = createLane(port, chart, DATA.types.ferry);
  const track = lane && polyline(lane.points);
  const holdMark = track ? track.marks[1] : 0;                       // the waiting place outside
  const gateMark = track && lane.inside ? track.marks[3] : Infinity; // the line between the pier heads
  const turnBack = gateMark - L.shipTurnBack;                        // up to here it can still go back and wait
  const crew = DATA.levels[clamp(Math.round(level), 0, DATA.levels.length - 1)];

  const vessels = [];
  const waiting = [];     // vessels to come back later: {type, at}
  const situations = [];
  const watched = new Map(); // vessel id -> what goes on between it and the learner
  let events = [];
  let clock = 0, count = 0, settled = false;
  let windNow = { dir: 0, speed: 0 };
  let own = null;

  const told = new Map(); // the same news about the same vessel only once in a while
  const emit = (event) => {
    const key = `${event.vessel} ${event.type}`;
    if (event.type !== 'collision' && clock - num(told.get(key), -99) < 40) return;
    told.set(key, clock);
    if (events.length < 200) events.push(event);
  };
  const windAt = (x, z) => {
    const w = wind && wind.at ? wind.at(x, z, clock) : null;
    return w ? { dir: num(w.dir, 0), speed: Math.max(0, num(w.speed, 0)) } : windNow;
  };
  const spec = (v) => DATA.types[v.type];
  const large = (v) => v.signal === 'green-ball' || v.signal === 'white-ball';

  function sailSpeed(v, heading) {
    const s = spec(v).sail, w = v.wind;
    return v.skill * s.hull * (1 - Math.exp(-w.speed / s.windScale)) * interpolate(s.polar, Math.abs(wrap(w.dir - heading)));
  }
  const legal = (v, heading) => v.propulsion !== 'sail' || Math.abs(wrap(v.wind.dir - heading)) >= spec(v).sail.closeHauled - 2;
  function cruise(v, heading) {
    if (v.propulsion === 'sail') return sailSpeed(v, heading);
    const t = spec(v);
    if (v.type === 'fishing') return v.signal ? t.hauling : v.cruise;
    // Close to the shore motorboats go at most 10 km/h.
    return t.slow && chart.clearance(v.x, v.z) < L.shoreZone && v.type === 'motorboat' && !v.staged ? t.slow : v.cruise;
  }

  function spawn(type, x, z, heading, extra = {}) {
    const t = DATA.types[type];
    const id = `${type}-${++count}`;
    const names = DATA.names[type] || [];
    const used = new Set(vessels.map((v) => v.name));
    const free = names.filter((name) => !used.has(name));
    const v = {
      id, type, x, z, heading: wrap360(heading), speed: 0, heel: 0, boom: 0, side: 1, tack: 'starboard',
      propulsion: t.propulsion, signal: t.signal || null, length: t.length, beam: t.beam,
      blinker: null, name: free.length ? free[Math.floor(rnd() * free.length)] : null,
    };
    // Things only this file needs stay out of the way of anybody who lists the vessel.
    const inner = {
      vx: 0, vz: 0, turnRate: 0, wind: windAt(x, z), skill: between(0.86, 1), cruise: t.speed ? between(...t.speed) : 0,
      goal: null, wantHeading: wrap360(heading), wantSpeed: 0, hold: null, dodge: null, think: rnd() * THINK, look: 0,
      boardSince: clock, legTime: between(45, 130), phase: null, until: 0, staged: null, stopped: 0, stuck: 0, astern: false, again: false, committed: false, blocked: 0, clearFor: 0, ...extra,
    };
    for (const key in inner) Object.defineProperty(v, key, { value: inner[key], writable: true, enumerable: false, configurable: true });
    v.tack = wrap(v.wind.dir - v.heading) >= 0 ? 'starboard' : 'port';
    v.speed = extra.speed ?? cruise(v, v.heading);
    v.wantSpeed = v.speed;
    sails(v, 10);
    move(v, 0);
    vessels.push(v);
    return v;
  }

  function remove(v) {
    const i = vessels.indexOf(v);
    if (i >= 0) vessels.splice(i, 1);
    watched.delete(v.id);
  }

  // ---- finding a way

  const centre = () => {
    if (own && chart.clearance(own.x, own.z) > 60) return [own.x, own.z];
    return port.openWater;
  };

  function newGoal(v) {
    const t = spec(v);
    const cells = t.area === 'shore' ? chart.shoreCells : chart.openCells;
    const [cx, cz] = centre();
    let fallback = null;
    for (let i = 0; i < 40 && cells.length; i++) {
      const p = pick(cells);
      const d = Math.hypot(p[0] - v.x, p[1] - v.z);
      if (d < 120 || (t.area === 'shore' && d > 500) || Math.hypot(p[0] - cx, p[1] - cz) > L.radius * 0.75) continue;
      if (v.type === 'motorboat' && chart.clearance(...p) < 200 && i < 25) continue;
      if (chart.sees([v.x, v.z], p, t.shoreMin)) return p;
      fallback = fallback || p;
    }
    return fallback || port.openWater;
  }

  function populate(type) {
    const t = DATA.types[type];
    const [cx, cz] = centre();
    if (t.area === 'lane') {
      if (!track) return;
      const first = !settled;
      const v = spawn(type, 0, 0, 0, { phase: 'in' });
      const s = first ? between(0, Math.max(1, holdMark - 150)) : 0;
      const p = track.at(s), q = track.at(s + 20);
      Object.assign(v, { x: p[0], z: p[1], heading: bearing(q[0] - p[0], q[1] - p[1]) });
      v.wantHeading = v.heading;
      if (own && Math.hypot(own.x - v.x, own.z - v.z) < 300) { remove(v); waiting.push({ type, at: clock + 30 }); return; }
      v.speed = v.wantSpeed = v.cruise;
      return;
    }
    const cells = t.area === 'shore' ? chart.shoreCells : chart.openCells;
    for (let i = 0; i < 80 && cells.length; i++) {
      const p = pick(cells);
      if (Math.hypot(p[0] - cx, p[1] - cz) > L.radius * 0.8) continue;
      if (own && Math.hypot(p[0] - own.x, p[1] - own.z) < L.spawnFromOwn) continue;
      if (vessels.some((o) => Math.hypot(p[0] - o.x, p[1] - o.z) < 60)) continue;
      if (track && track.nearest(...p).distance < 60) continue;
      const w = windAt(...p);
      let heading = between(0, 360);
      if (t.sail && Math.abs(wrap(w.dir - heading)) < 50) heading = w.dir + (rnd() < 0.5 ? 60 : -60);
      const v = spawn(type, p[0], p[1], heading);
      v.goal = newGoal(v);
      if (type === 'fishing') v.until = clock + between(40, 200);
      return;
    }
    waiting.push({ type, at: clock + 5 });
  }

  // Where the vessel would go if it were alone on the lake.
  function navigate(v) {
    const t = spec(v);
    if (v.type === 'fishing' && !v.staged && clock > v.until) {
      v.signal = v.signal ? null : t.signal;
      v.until = clock + (v.signal ? between(...t.haulTime) : between(60, 120));
    }
    if (v.phase) return ferry(v);
    if (v.staged && v.staged.phase !== 'free') return staged(v);
    if (v.hold) { // on a collision course as the one who keeps course and speed
      if (clock < v.hold.until && chart.clearance(v.x + sin(v.hold.heading) * 40, v.z - cos(v.hold.heading) * 40) > t.shoreMin * 0.7) {
        v.wantHeading = v.propulsion === 'sail' && !legal(v, v.hold.heading) ? wrap360(v.wind.dir - Math.sign(wrap(v.wind.dir - v.hold.heading) || 1) * t.sail.closeHauled) : v.hold.heading;
        v.wantSpeed = cruise(v, v.wantHeading);
        return;
      }
      v.hold = null;
    }
    if (!v.goal || Math.hypot(v.goal[0] - v.x, v.goal[1] - v.z) < 40) v.goal = newGoal(v);
    const direct = bearing(v.goal[0] - v.x, v.goal[1] - v.z);
    let heading = direct;
    if (t.sail) heading = sailTo(v, direct, t.sail);
    v.wantHeading = heading;
    v.wantSpeed = cruise(v, heading);
  }

  // Beat upwind and gybe downwind instead of steering straight at the goal.
  function sailTo(v, direct, S) {
    const w = v.wind.dir;
    const off = wrap(w - direct); // positive: on that course the wind comes from starboard
    const side = v.tack === 'starboard' ? 1 : -1;
    const beating = Math.abs(off) < S.closeHauled, running = Math.abs(off) > S.run;
    if (!beating && !running) return direct;
    const angle = beating ? S.closeHauled : S.run;
    const here = wrap360(w - side * angle), there = wrap360(w + side * angle);
    const since = clock - v.boardSince;
    const reaches = Math.abs(wrap(direct - there)) < 6 || since > v.legTime;
    if (since > 18 && v.speed > 0.4 && reaches && chart.sees([v.x, v.z], [v.x + sin(there) * 90, v.z - cos(there) * 90], spec(v).shoreMin) && quiet(v, there)) {
      v.boardSince = clock; v.legTime = between(45, 130);
      return there;
    }
    return here;
  }

  // Would this course bring trouble soon? Asked before tacking or gybing.
  function quiet(v, heading) {
    const s = Math.max(v.speed, 1);
    for (const o of others(v)) {
      const c = closest(v.x, v.z, sin(heading) * s, -cos(heading) * s, o.x, o.z, o.vx, o.vz);
      if (c.dist < 45 || (c.tcpa > 0 && c.tcpa < 40 && c.cpa < 35)) return false;
    }
    return true;
  }

  // phase: 'in', 'wait' (outside, until the entrance is free), 'dock', 'back' (astern to the waiting place), 'out'.
  // The ship decides at the waiting place; once in the narrow part it goes through and does not stop there.
  function ferry(v) {
    const t = spec(v);
    const place = track.nearest(v.x, v.z);
    const inside = lane.inside;
    v.clearFor = inside && busy(v, place.s) ? 0 : num(v.clearFor, 0) + THINK;
    const clear = !inside || v.clearFor > 5;
    if (v.phase === 'dock' || v.phase === 'wait') {
      v.wantSpeed = 0; v.wantHeading = v.heading; v.blocked = 0;
      if (v.phase === 'dock') { if (clock > v.until && clear) { v.phase = inside ? 'back' : 'out'; v.astern = inside; v.again = false; } }
      else if (clear) v.phase = 'in';
      else if (clock > v.until) v.phase = 'out'; // tired of waiting: goes on to the next port
      return;
    }
    // Somebody lies in the way for good: leave the narrow part the other way instead of both waiting there.
    if (inside && place.s > holdMark + 10 && v.blocked > 3) {
      v.blocked = 0;
      if (v.phase === 'in') { v.phase = 'back'; v.astern = v.again = true; }
      else if (v.phase === 'back') { v.phase = 'in'; v.astern = false; v.committed = true; }
    }
    if (v.phase === 'back') { // out of the harbour astern, then turn at the waiting place
      if (place.s <= holdMark + 3) {
        v.astern = v.committed = false;
        v.phase = v.again ? 'wait' : 'out';
        v.until = clock + t.patience;
        if (v.again) { v.wantSpeed = 0; v.wantHeading = v.heading; return; }
      } else {
        const p = track.at(place.s - 18);
        v.wantHeading = wrap360(bearing(p[0] - v.x, p[1] - v.z) + 180);
        v.wantSpeed = -brake(v, Math.min(2, 0.8 + (place.s - holdMark) * 0.1));
        return;
      }
    }
    const inward = v.phase === 'in';
    const p = track.at(place.s + (inward ? 1 : -1) * clamp(12 + v.speed * 5, 15, 40));
    v.wantHeading = bearing(p[0] - v.x, p[1] - v.z);
    let speed = v.cruise;
    if (place.s > holdMark - 60) speed = t.slow;
    if (place.s > gateMark - 80) speed = t.gate;
    if (Math.abs(wrap(v.wantHeading - v.heading)) > 40) speed = Math.min(speed, 0.8);
    if (inward) {
      const stopIn = (left) => Math.sqrt(Math.max(0, left - 1) * 0.12);
      const left = track.length - place.s, toHold = holdMark - place.s;
      speed = Math.min(speed, stopIn(left));
      if (left < 2.5) { v.phase = 'dock'; v.committed = false; v.until = clock + between(...t.wait); }
      else if (inside && !clear && !v.committed) {
        if (toHold > -4) {
          speed = Math.min(speed, stopIn(toHold));
          if (toHold < 2.5) { v.phase = 'wait'; v.until = clock + t.patience; speed = 0; }
        } else if (place.s < turnBack) { v.phase = 'back'; v.astern = v.again = true; speed = 0; }
      }
      if (place.s > holdMark - 20) speed = brake(v, speed);
    } else if (place.s < 15) {
      if (!own || Math.hypot(own.x - v.x, own.z - v.z) > 250) { waiting.push({ type: v.type, at: clock + between(...t.away) }); v.gone = true; }
      else { v.phase = 'in'; }
    } else if (place.s > holdMark - 20) speed = brake(v, speed);
    v.wantSpeed = speed;
  }
  // Would somebody be in the narrow part, or on the way to it, before the ship is through?
  function busy(v, mark) {
    const gate = chart.gate;
    const near = (o, room) => { const n = track.nearest(o.x, o.z); return n.s > turnBack && n.distance < room; };
    if (vessels.some((o) => o !== v && Math.abs(o.speed) > 0.15 && near(o, 38))) return true;
    if (!own) return false;
    if (near(own, 12 + (own.length + spec(v).beam) / 2)) return true; // also when it lies still
    const speed = Math.hypot(own.vx, own.vz);
    if (speed < 0.25) return false;
    const dx = own.x - gate[0], dz = own.z - gate[1], far = Math.hypot(dx, dz);
    if (far > 80 && own.vx * dx + own.vz * dz > 0.5 * speed * far) return false; // going away from it
    const through = v.phase === 'dock' ? mark - holdMark : Math.max(0, track.length - mark);
    return far < Math.max(speed, 1.5) * (Math.min(through, track.length - holdMark) / 1.7 + 15);
  }
  // Behind or in front of somebody in the narrow part: slow down, stop only right before touching.
  function brake(v, speed) {
    const dir = v.astern ? -1 : 1, fx = sin(v.heading) * dir, fz = -cos(v.heading) * dir;
    let stopped = false;
    for (const o of others(v)) {
      const dx = o.x - v.x, dz = o.z - v.z, ahead = dx * fx + dz * fz, across = Math.abs(dx * fz - dz * fx);
      const gap = ahead - v.length / 2 - o.length / 2;
      if (ahead > 0 && gap < 45 && across < v.beam / 2 + o.length / 2 + 2) { speed = Math.min(speed, Math.sqrt(Math.max(0, gap - 5) * 0.25)); if (speed < 0.3) stopped = true; }
    }
    v.blocked = stopped ? num(v.blocked, 0) + THINK : 0;
    return speed;
  }

  function* others(v) {
    if (own) yield own;
    for (const o of vessels) if (o !== v) yield o;
  }

  // ---- keeping clear

  const hullSum = (a, b) => (a.length + b.length) * 0.32 + (a.beam + b.beam) * 0.3;
  const margin = (a, b) => (large(a) || large(b) ? L.safeLarge : L.safe) + hullSum(a, b);

  function judge(v, o) {
    // The learner's own situation decides, so that both sides see the same rule.
    if (o === own) {
      const w = watched.get(v.id);
      if (w) return w.both ? 'both' : w.duty === 'give-way' ? 'stand-on' : 'give-way';
    }
    if (Math.abs(o.speed) < 0.25) return 'give-way';
    if (o !== own) {
      if (o.staged && o.staged.phase !== 'free') return 'give-way';
      if (v.staged && v.staged.phase !== 'free') return 'stand-on';
    }
    const { giveWay } = rightOfWay(v, o, { twd: v.wind.dir, waters });
    return giveWay === 'both' ? 'both' : giveWay === 'a' ? 'give-way' : 'stand-on';
  }

  function avoid(v) {
    const t = spec(v);
    let act = false, urgent = false, holding = false, starboard = false;
    const near = [];
    const obeys = !(v.staged && v.staged.obeys === false);
    for (const o of others(v)) {
      const c = closest(v.x, v.z, v.vx, v.vz, o.x, o.z, o.vx, o.vz);
      if (c.dist > 420) continue;
      if (c.dist < 90 || (c.tcpa > -3 && c.tcpa < 70)) near.push(o);
      const m = margin(v, o);
      const danger = (c.tcpa > 0 && c.tcpa < 34 && c.cpa < m) || c.dist < hullSum(v, o) + 9;
      if (!danger) continue;
      const planned = o === own && v.staged && (v.staged.phase === 'approach');
      const duty = judge(v, o);
      // A learner who is already turning away gets a little longer.
      const seen = o === own && watched.get(v.id), patience = seen && Math.abs(seen.turned) > 10 ? 0.6 : 1;
      const last = c.cpa < hullSum(v, o) + 9 && c.tcpa < (obeys ? t.escape * patience : 6) || c.dist < hullSum(v, o) + 9;
      if (last) {
        act = urgent = true;
        if (o === own && duty === 'stand-on') { const w = watched.get(v.id); if (w) w.escaped = true; }
      } else if (planned) continue;
      else if (duty === 'stand-on') holding = true;
      else if (obeys || o !== own) { act = true; if (duty === 'both') starboard = true; }
    }
    if (holding && !v.hold && !v.phase) v.hold = { heading: v.heading, until: clock + 45 };
    if (!holding && v.hold && !v.staged) v.hold = null;
    // Land ahead counts like another vessel that never gives way.
    const reach = clamp(Math.abs(v.speed) * 12, 18, 80) + v.length;
    const shore = !v.phase && !chart.sees([v.x, v.z], [v.x + sin(v.wantHeading) * reach, v.z - cos(v.wantHeading) * reach], t.shoreMin * 0.55);
    if (act || shore) {
      if (!v.dodge || clock > v.dodge.next || urgent && !v.dodge.urgent) choose(v, near, { shore, urgent, starboard });
    } else if (v.dodge) {
      // Back to the old course as soon as that is clear of everybody.
      if (clock > v.dodge.least && cost(v, v.wantHeading, v.wantSpeed, near, false) < 0.12) v.dodge = null;
      else if (clock > v.dodge.next) choose(v, near, { shore, urgent: false, starboard: false });
    }
  }

  const TIMES = [4, 8, 13, 19, 26, 35];
  function cost(v, heading, speed, near, looksAtShore) {
    const t = spec(v);
    let total = 0, h = v.heading, s = v.speed, x = v.x, z = v.z, before = 0;
    const gaps = near.map(() => Infinity);
    for (const time of TIMES) {
      const dt = time - before, turn = wrap(heading - h), most = v.turnMax * dt;
      const h1 = wrap360(h + clamp(turn, -most, most)), mid = h + clamp(turn, -most, most) * (Math.abs(turn) < most ? 0.8 : 0.5);
      const s1 = approach(s, speed, t.accel * dt), ds = ((s + s1) / 2) * dt;
      const nx = x + sin(mid) * ds, nz = z - cos(mid) * ds;
      near.forEach((o, i) => {
        // closest distance during this stretch
        const ax = o.x + o.vx * before - x, az = o.z + o.vz * before - z;
        const bx = o.x + o.vx * time - nx, bz = o.z + o.vz * time - nz;
        const dx = bx - ax, dz = bz - az, k = clamp(-(ax * dx + az * dz) / (dx * dx + dz * dz || 1), 0, 1);
        const d = Math.hypot(ax + dx * k, az + dz * k);
        if (d < gaps[i]) {
          gaps[i] = d;
          const m = margin(v, o), hull = hullSum(v, o);
          const late = 1 - 0.5 * (before / 35);
          const bad = (d < m ? (1 - d / m) ** 2 * 6 : 0) + (d < hull + 4 ? 40 * (1 - d / (hull + 4)) + 8 : 0);
          o.worst = Math.max(before ? num(o.worst, 0) : 0, bad * late);
        }
      });
      if (looksAtShore) {
        const c = chart.clearance(nx, nz), need = t.shoreMin * 0.6;
        if (c < need) total += (1 - c / need) * 25 * (1 - before / 45);
      }
      x = nx; z = nz; h = h1; s = s1; before = time;
    }
    near.forEach((o, i) => { if (gaps[i] < Infinity) total += num(o.worst, 0); });
    return total;
  }

  const TURNS = [0, 12, -12, 25, -25, 40, -40, 60, -60, 85, -85, 115, -115, 150, -150, 180];
  function choose(v, near, { shore, urgent, starboard }) {
    const t = spec(v);
    const base = v.wantHeading;
    let best = null;
    for (const turn of TURNS) {
      if (v.phase && Math.abs(turn) > 60) continue;
      if (Math.abs(turn) > 90 && !shore && !urgent) continue;
      const heading = wrap360(base + turn);
      if (!legal(v, heading)) continue;
      const full = v.propulsion === 'sail' ? sailSpeed(v, heading) : cruise(v, heading);
      const parts = v.propulsion === 'sail' ? [1, 0.5] : v.type === 'ferry' ? [1, 0.55, 0.15] : [1, 0.5, 0.08];
      for (const part of parts) {
        let c = cost(v, heading, full * part, near, true);
        c += (Math.abs(turn) / 90) * 0.7 + (1 - part) * 0.8 + (turn < 0 ? 0.12 : 0);
        if (starboard && turn < 12) c += 4;
        if (Math.abs(wrap(heading - v.heading)) > 100) c += 0.6;
        if (v.propulsion === 'sail' && (wrap(v.wind.dir - heading) >= 0) !== (v.tack === 'starboard')) c += 0.7;
        if (v.dodge && Math.abs(wrap(heading - v.dodge.heading)) < 8) c -= 0.35;
        if (!best || c < best.c) best = { c, heading, part };
      }
    }
    if (!best) return;
    v.dodge = { heading: best.heading, part: best.part, urgent, next: clock + (urgent ? 0.8 : 2.5), least: clock + 4 };
  }

  // ---- moving

  function sails(v, dt) {
    if (v.propulsion !== 'sail') return;
    const t = spec(v), twa = wrap(v.wind.dir - v.heading);
    if (Math.abs(twa) > 4 && Math.abs(twa) < 176) {
      const tack = twa > 0 ? 'starboard' : 'port';
      if (tack !== v.tack) { v.tack = tack; v.boardSince = clock; }
    }
    const lee = v.tack === 'starboard' ? -1 : 1;
    const goal = lee * clamp((Math.abs(twa) - 38) * 0.62 + 8, 5, 78);
    v.boom = approach(v.boom, goal, 70 * dt);
    v.side = v.boom < 0 ? -1 : 1;
    const press = clamp((v.wind.speed / 8) ** 2, 0, 1.4) * Math.max(0, Math.sin(Math.min(Math.abs(twa) * 1.05, 180) * RAD));
    v.heel += (lee * Math.min(t.heel * 1.3, t.heel * press) - v.heel) * Math.min(1, dt / 1.2);
  }

  function move(v, dt) {
    const dir = v.speed;
    v.vx = sin(v.heading) * dir; v.vz = -cos(v.heading) * dir;
    v.x += v.vx * dt; v.z += v.vz * dt;
  }

  function steer(v, dt) {
    const t = spec(v);
    let heading = v.wantHeading, speed = v.wantSpeed;
    if (v.dodge) {
      heading = v.dodge.heading;
      speed = (v.propulsion === 'sail' ? sailSpeed(v, v.heading) : v.phase ? Math.min(v.wantSpeed, v.cruise) : cruise(v, heading)) * v.dodge.part;
    } else if (v.propulsion === 'sail' && !v.staged) speed = sailSpeed(v, v.heading);
    if (v.stopped > 0) { v.stopped -= dt; speed = 0; heading = v.heading; }
    // The rudder of a boat needs some way on; a motorboat or rower can turn at rest.
    const bite = v.propulsion === 'sail' ? clamp(0.35 + Math.abs(v.speed) / 1.5, 0, 1) : 1;
    v.turnMax = t.turn * bite * (v.dodge && v.dodge.urgent ? 1.25 : 1);
    const error = wrap(heading - v.heading);
    const rate = clamp(error * 0.8, -v.turnMax, v.turnMax);
    v.turnRate += (rate - v.turnRate) * Math.min(1, dt / 0.6);
    v.heading = wrap360(v.heading + v.turnRate * dt);
    // Head to wind a sailing boat only loses way, it does not stop at once.
    const slack = v.propulsion === 'sail' && speed < v.speed ? 0.14 : t.accel;
    v.speed = approach(v.speed, speed, slack * dt * (v.dodge && v.dodge.urgent ? 1.6 : 1));
    if (v.propulsion === 'engine' && !v.phase) v.heel = clamp(-v.turnRate * v.speed * 0.09, -12, 12);
    const x = v.x, z = v.z;
    move(v, dt);
    // Never onto the shore, whatever happened before.
    if (!v.phase && chart.clearance(v.x, v.z) < 6 && chart.clearance(v.x, v.z) < chart.clearance(x, z)) { v.x = x; v.z = z; v.speed = 0; v.stuck += dt; }
    else if (v.stuck) v.stuck = Math.max(0, v.stuck - dt * 0.2);
    sails(v, dt);
  }

  // ---- the learner

  function follow(input, dt) {
    const heading = num(input.heading, 0), speed = num(input.speed, 0);
    const now = own || { x: input.x, z: input.z, vx: sin(heading) * speed, vz: -cos(heading) * speed };
    const mx = dt > 0 ? (input.x - now.x) / dt : now.vx, mz = dt > 0 ? (input.z - now.z) / dt : now.vz;
    if (!own || Math.hypot(mx, mz) > 25) { now.vx = sin(heading) * speed; now.vz = -cos(heading) * speed; } // first call or moved by hand
    else { const k = 1 - Math.exp(-dt / 0.8); now.vx += (mx - now.vx) * k; now.vz += (mz - now.vz) * k; }
    Object.assign(now, {
      x: input.x, z: input.z, heading, speed, length: num(input.length, 5), beam: num(input.beam, 2),
      propulsion: input.propulsion || 'sail', signal: null, held: !!input.held,
      tack: input.tack || (Number.isFinite(input.twd) && wrap(input.twd - heading) < 0 ? 'port' : 'starboard'),
    });
    now.inBasin = !!chart.basin && insidePolygon(chart.basin, now.x, now.z);
    own = now;
  }

  function speech(w) {
    const r = DATA.rules[w.rule], a = DATA.advice;
    const base = w.duty === 'give-way' ? r.giveWay || DATA.rules.overtaking.giveWay : r.standOn || r.giveWay;
    const extra = w.late ? (w.duty === 'stand-on' ? a.lastMoment : a.lastMomentGiveWay)
      : w.duty !== 'give-way' ? null : w.both ? a.starboard : w.rule === 'overtaking' ? a.wideBerth : w.passAstern ? a.passAstern : null;
    if (w.late && w.duty === 'stand-on') return extra;
    if (!extra) return base;
    return { de: `${base.de} ${extra.de}`, en: `${base.en} ${extra.en}`, tr: `${base.tr} ${extra.tr}` };
  }

  function watch(dt) {
    situations.length = 0;
    for (const v of vessels) {
      const c = closest(own.x, own.z, own.vx, own.vz, v.x, v.z, v.vx, v.vz);
      let w = watched.get(v.id);
      if (!w && (c.dist > 450 || own.held)) continue;
      const gap = c.dist < 60 ? hullGap(own, v) : c.dist - (own.length + v.length) / 2;

      if (c.dist < 60) contact(v, gap, w);

      const big = large(v), harbour = own.inBasin;
      const law = v.signal === 'white-ball' && Math.abs(wrap(bearing(own.x - v.x, own.z - v.z) - v.heading)) > 150 ? 120 : 50;
      const limit = harbour ? L.ownBasinCpa + v.length / 2 : big ? law + v.length / 2 : L.warnCpa + (own.length + v.length) * 0.3;
      const moving = Math.hypot(own.vx, own.vz) > 0.25;
      const tooNear = big && !harbour && gap < 50 && moving;
      const soon = c.tcpa > 0 && c.tcpa < L.warnTime && c.cpa < limit && moving;
      if (!w) {
        if (!(soon || tooNear)) continue;
        const { rule, giveWay } = rightOfWay(own, v, { twd: windNow.dir, waters });
        w = {
          as: `${own.propulsion} ${own.tack} ${v.signal}`, rule, both: giveWay === 'both', duty: giveWay === 'b' ? 'stand-on' : 'give-way', since: clock, quiet: 0, changed: 0,
          heading: own.heading, speed: Math.abs(own.speed), otherHeading: v.heading, turned: 0, slowed: 1, otherTurned: 0, least: Infinity, soonest: c.tcpa,
          escaped: false, told: false, late: false, passAstern: rule !== 'overtaking' && Math.abs(wrap(own.heading - v.heading)) > 25,
        };
        watched.set(v.id, w);
      }
      // What did both do since then?
      const turn = wrap(own.heading - w.heading);
      if (Math.abs(turn) > Math.abs(w.turned)) w.turned = turn;
      if (w.speed > 0.5) w.slowed = Math.min(w.slowed, Math.abs(own.speed) / w.speed);
      w.otherTurned = Math.max(w.otherTurned, Math.abs(wrap(v.heading - w.otherHeading)));
      w.least = Math.min(w.least, gap);
      if (c.tcpa > 0) w.soonest = Math.min(w.soonest, c.tcpa);

      // A different rule only when the learner or the signal changed (engine on, other tack, white ball down);
      // a boat that has to give way cannot get rid of its duty by tacking.
      if (w.rule !== 'overtaking' && c.tcpa > 4 && w.as !== `${own.propulsion} ${own.tack} ${v.signal}`) {
        const again = rightOfWay(own, v, { twd: windNow.dir, waters });
        const geometry = again.rule === 'overtaking' || again.rule === 'power-crossing' && w.rule === 'power-head-on' || again.rule === 'power-head-on' && w.rule === 'power-crossing'
          || again.rule === w.rule && (w.rule === 'sail-windward' || w.rule === 'power-crossing');
        const duty = again.giveWay === 'b' ? 'stand-on' : 'give-way';
        w.changed = !geometry && (again.rule !== w.rule || duty !== w.duty) ? w.changed + dt : 0;
        if (w.changed > 2.5) Object.assign(w, { as: `${own.propulsion} ${own.tack} ${v.signal}`, rule: again.rule, both: again.giveWay === 'both', duty, changed: 0, heading: own.heading, turned: 0, slowed: 1, speed: Math.abs(own.speed), told: false });
      } else w.changed = 0;

      const urgent = c.tcpa > 0 && c.tcpa < L.lastMoment && c.cpa < hullSum(own, v) + 6 && clock - w.since > 2;
      w.lateFor = urgent ? num(w.lateFor, 0) + dt : 0;
      if (w.lateFor > 0.6) w.late = true;
      else if (w.late && c.cpa > hullSum(own, v) + 14) w.late = false;

      if (w.escaped && !w.told && w.duty === 'give-way') { w.told = true; emit({ type: 'forced-other', vessel: v.id, rule: w.rule, sound: 'five-short', text: DATA.rules[w.rule].giveWay }); }

      const still = tooNear || (c.tcpa > -1 && c.tcpa < L.warnTime * 1.3 && c.cpa < limit * 1.5 && moving);
      w.quiet = still ? 0 : w.quiet + dt;
      if ((w.quiet > 2 && clock - w.since > 4) || c.dist > 520) { finish(v, w); watched.delete(v.id); continue; }
      situations.push({
        id: v.id, vessel: v, rule: w.rule, duty: w.duty, both: w.both, dist: c.dist, cpa: c.cpa, tcpa: c.tcpa, gap,
        bearing: wrap(bearing(v.x - own.x, v.z - own.z) - own.heading), phase: w.late ? 'last-moment' : 'normal',
        text: speech(w), title: DATA.rules[w.rule].title, scope: DATA.rules[w.rule].scope[waters] || waters, confirmed: false,
      });
    }
    situations.sort((p, q) => p.dist - q.dist);
  }

  function finish(v, w) {
    if (w.soonest > 45 || w.hit || w.told) return;
    const acted = Math.abs(w.turned) >= 10 || w.slowed < 0.75;
    const text = DATA.rules[w.rule].giveWay;
    const safe = w.least > (large(v) ? L.nearMissLarge : L.nearMiss);
    if (w.duty === 'give-way' && w.both) {
      if (acted && safe && w.turned > 0) emit({ type: 'gave-way', vessel: v.id, rule: w.rule, text });
      else if (!acted && w.otherTurned > 10) emit({ type: 'forced-other', vessel: v.id, rule: w.rule, text });
      else if (acted && w.turned < 0) emit({ type: 'wrong-side', vessel: v.id, rule: w.rule, text });
    } else if (w.duty === 'give-way') { if (acted && safe) emit({ type: 'gave-way', vessel: v.id, rule: w.rule, text }); }
    else if (!acted && safe && w.otherTurned > 8) emit({ type: 'stood-on', vessel: v.id, rule: w.rule, text: DATA.rules[w.rule].standOn });
  }

  function contact(v, gap, w) {
    const text = w ? DATA.rules[w.rule].giveWay : null, rule = w ? w.rule : null;
    if (gap < 0) {
      if (!v.hitAt || clock - v.hitAt > 10) emit({ type: 'collision', vessel: v.id, rule, text, speed: Math.hypot(own.vx - v.vx, own.vz - v.vz) });
      v.hitAt = clock; v.closeAt = clock; v.stopped = 6; v.speed *= 0.5;
      if (w) w.hit = true;
      const d = Math.hypot(v.x - own.x, v.z - own.z) || 1, push = Math.min(-gap, 0.4);
      const nx = v.x + ((v.x - own.x) / d) * push, nz = v.z + ((v.z - own.z) / d) * push;
      if (v.phase ? chart.wallDistance(nx, nz) > v.beam / 2 + 1 : chart.clearance(nx, nz) > 6) { v.x = nx; v.z = nz; }
    } else if (Math.hypot(own.vx, own.vz) > 0.25 && gap < (large(v) && !own.inBasin ? L.nearMissLarge : L.nearMiss)) {
      if (!v.closeAt || clock - v.closeAt > 15) emit({ type: 'near-miss', vessel: v.id, rule, text, gap });
      v.closeAt = clock;
    }
  }

  // ---- meetings made for a lesson

  // Steer so that the meeting really happens, until the learner acts or it is time to hold the course.
  function staged(v) {
    const s = v.staged, left = s.meet - clock;
    if (s.phase === 'approach') {
      const acted = Math.abs(wrap(bearing(own.vx, own.vz) - s.ownCourse)) > 16 && Math.hypot(own.vx, own.vz) > 0.5 && Math.abs(wrap(own.heading - s.ownHeading)) > 12;
      const px = own.x + own.vx * left, pz = own.z + own.vz * left;
      if (acted || left < s.commit) { s.phase = 'hold'; v.hold = { heading: v.heading, until: s.meet + 12 }; s.speed = v.speed; }
      else {
        const need = bearing(px - v.x, pz - v.z), pace = Math.hypot(px - v.x, pz - v.z) / left;
        let heading = wrap360(s.heading + clamp(wrap(need - s.heading), -14, 14));
        if (v.propulsion === 'sail') {
          const twa = wrap(v.wind.dir - heading), side = v.tack === 'starboard' ? 1 : -1, least = spec(v).sail.closeHauled;
          if (twa * side < least) heading = wrap360(v.wind.dir - side * least);
          else if (twa * side < 0 || Math.abs(twa) > 172) heading = wrap360(v.wind.dir - side * 172);
        }
        v.wantHeading = heading;
        v.wantSpeed = clamp(pace, s.pace * 0.6, s.pace * 1.35);
        return;
      }
    }
    if (clock > s.meet + 12) { s.phase = 'free'; v.hold = null; v.goal = newGoal(v); return navigate(v); }
    v.wantHeading = v.hold ? v.hold.heading : v.heading;
    if (v.propulsion === 'sail' && !legal(v, v.wantHeading)) v.wantHeading = wrap360(v.wind.dir - (v.tack === 'starboard' ? 1 : -1) * spec(v).sail.closeHauled);
    v.wantSpeed = s.speed;
  }

  const TYPES_FOR = {
    'sail-port-starboard': ['yacht', 'dinghy'], 'sail-windward': ['yacht', 'dinghy'], 'power-sail': ['motorboat', 'yacht', 'dinghy'],
    'power-head-on': ['motorboat'], 'power-crossing': ['motorboat'], 'power-rowing': ['rowing', 'sup'], 'sail-rowing': ['rowing', 'sup'],
    priority: ['ferry'], 'large-vessel': ['ferry'], fishing: ['fishing'], overtaking: ['yacht', 'dinghy', 'motorboat'],
  };

  /**
   * Stages a meeting on a collision course. rule: see data/traffic.json. Optional: type, duty ('give-way'|'stand-on'),
   * time (seconds to the meeting, 40..60 when left out), obeys:false for a vessel that ignores its duty.
   * Returns the vessel id, or null when wind, room or the learner's way of moving do not allow it now.
   */
  function encounter({ rule = 'power-sail', type = null, duty = null, time = null, obeys = true } = {}) {
    if (!own) return null;
    const speed = Math.hypot(own.vx, own.vz);
    const ownCourse = speed > 0.3 ? bearing(own.vx, own.vz) : own.heading;
    const types = (type ? [type] : TYPES_FOR[rule] || []).filter((name) => DATA.types[name]);
    const times = Number.isFinite(time) ? [time] : [50, 45, 57, 40, 65, 80, 35, 95];
    let best = null;
    for (const meet of times) {
      const px = own.x + own.vx * meet, pz = own.z + own.vz * meet;
      if (!chart.sees([own.x, own.z], [px, pz], 8) && !(own.inBasin || chart.clearance(own.x, own.z) < 8)) continue;
      const w = windAt(px, pz);
      for (const name of types) {
        const t = DATA.types[name];
        const probe = { type: name, propulsion: t.propulsion, signal: t.signal || null, length: t.length, beam: t.beam, wind: w, skill: 0.93, cruise: t.speed ? (t.speed[0] + t.speed[1]) / 2 : 0 };
        for (let turn = 0; turn < 360; turn += 10) {
          const heading = rule === 'power-head-on' ? wrap360(ownCourse + 180 + (turn < 60 ? (turn / 10 - 2.5) * 1.6 : 999)) : wrap360(ownCourse + turn);
          if (rule === 'power-head-on' && turn >= 60) break;
          let full;
          if (t.sail) { const twa = Math.abs(wrap(w.dir - heading)); if (twa < t.sail.closeHauled + 4 || twa > 170) continue; full = sailSpeed(probe, heading); }
          else full = name === 'fishing' ? Math.max(t.hauling, 1) : name === 'motorboat' ? 4 : probe.cruise;
          for (const part of [1, 0.75, 0.5]) {
            const pace = full * part;
            if (pace < 0.35) continue;
            if (part < 1 && !(rule === 'overtaking' || t.sail)) continue;
            const x = px - sin(heading) * pace * meet, z = pz + cos(heading) * pace * meet;
            const dist = Math.hypot(x - own.x, z - own.z);
            if (dist < L.encounterFromOwn + t.length / 2 || dist > 620) continue;
            const v = Object.assign({}, probe, { x, z, heading, speed: pace, tack: wrap(w.dir - heading) >= 0 ? 'starboard' : 'port', vx: sin(heading) * pace, vz: -cos(heading) * pace });
            // The rule must hold now and still hold shortly before the meeting.
            const later = meet * 0.65, mine = { ...own, x: own.x + own.vx * later, z: own.z + own.vz * later }, his = { ...v, x: x + v.vx * later, z: z + v.vz * later };
            const now = rightOfWay(own, v, { twd: windNow.dir, waters }), then = rightOfWay(mine, his, { twd: windNow.dir, waters });
            if (now.rule !== rule || then.rule !== rule || now.giveWay !== then.giveWay) continue;
            const mineToDo = now.giveWay === 'b' ? 'stand-on' : 'give-way';
            if (duty && now.giveWay !== 'both' && mineToDo !== duty) continue;
            const need = Math.min(t.shoreMin, 30);
            if (chart.clearance(x, z) < need || !chart.sees([x, z], [px, pz], Math.min(need, 14))) continue;
            if (vessels.some((o) => Math.hypot(o.x - x, o.z - z) < 45)) continue;
            // Best seen by the learner: ahead of the beam, crossing at a fair angle, at a middle distance.
            const seen = Math.abs(wrap(bearing(x - own.x, z - own.z) - own.heading));
            const angle = Math.abs(wrap(heading - ownCourse));
            let score = Math.abs(meet - 50) / 25 + (1 - part) * 0.8 + Math.abs(dist - 200) / 300;
            if (rule === 'overtaking') score += angle / 15;
            else if (rule !== 'power-head-on') score += (seen > 105 ? 1.5 : 0) + (angle < 35 || angle > 160 ? 1 : 0);
            score += rnd() * 0.25;
            if (!best || score < best.score) best = { score, name, x, z, heading, pace, meet };
          }
        }
      }
      if (best && best.score < 1.2) break;
    }
    if (!best) return null;
    // Others make room for the lesson.
    for (const o of [...vessels]) if (Math.hypot(o.x - own.x, o.z - own.z) > 260 && Math.hypot(o.x - best.x, o.z - best.z) < 120 && !o.phase) { remove(o); waiting.push({ type: o.type, at: clock + 60 }); }
    const v = spawn(best.name, best.x, best.z, best.heading, { speed: best.pace, cruise: best.pace });
    v.skill = 0.93;
    v.staged = { phase: 'approach', rule, meet: clock + best.meet, commit: 24, heading: best.heading, pace: best.pace, speed: best.pace, ownCourse, ownHeading: own.heading, obeys };
    return v.id;
  }

  // ---- every frame

  function update(dt, input, env = {}) {
    dt = clamp(num(dt, 0), 0, 0.25);
    clock = Number.isFinite(env && env.t) ? Math.max(clock, env.t) : clock + dt;
    if (!input || !Number.isFinite(input.x) || !Number.isFinite(input.z)) return;
    follow(input, dt);
    windNow = windAt(own.x, own.z);
    if (!wind && Number.isFinite(input.twd)) windNow = { dir: input.twd, speed: num(input.tws, 4) };
    if (!settled) {
      for (const type in crew) for (let i = 0; i < crew[type]; i++) populate(type);
      settled = true;
    }
    for (let i = waiting.length - 1; i >= 0; i--) if (clock >= waiting[i].at) { const [w] = waiting.splice(i, 1); populate(w.type); }
    if (!dt) return;

    for (const v of vessels) {
      v.think -= dt;
      if (v.think <= 0) {
        v.think += THINK;
        if (clock > v.look) { v.wind = windAt(v.x, v.z); v.look = clock + 1; }
        v.turnMax = num(v.turnMax, spec(v).turn);
        navigate(v);
        // Between the piers a ship only slows down, there is no room to turn.
        if (!v.phase || (v.phase !== 'dock' && v.phase !== 'wait' && v.phase !== 'back' && track.nearest(v.x, v.z).s < holdMark - 20)) avoid(v);
        else v.dodge = null;
      }
      steer(v, dt);
    }
    const [cx, cz] = centre();
    for (const v of [...vessels]) {
      const fromOwn = Math.hypot(v.x - own.x, v.z - own.z);
      const lost = !v.phase && ((Math.hypot(v.x - cx, v.z - cz) > L.radius && fromOwn > 500) || (v.stuck > 8 && fromOwn > 200));
      const extra = v.staged && v.staged.phase === 'free' && !v.phase && fromOwn > 320;
      if (v.gone || lost || extra) { remove(v); if (lost && !v.staged) waiting.push({ type: v.type, at: clock + 5 }); }
    }
    watch(dt);
  }

  return {
    vessels, situations, update, encounter,
    takeEvents() { const out = events; events = []; return out; },
    get level() { return level; },
  };
}

export { DATA as trafficData };
