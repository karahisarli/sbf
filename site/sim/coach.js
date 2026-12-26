// Coach engine of the sailing trainer. Pure logic: no DOM, no three.js, runs in Node.
// Reads lessons.json / manoeuvres.json, watches snapshots, tells the page what to show.
// Training, not a game: there is no score, no clock and no failing. A mistake is explained,
// then the learner goes on or tries again. Interface: docs/simulator.md, extras are marked (+).

export const KN = 1.943844; // knots per m/s
const RAD = Math.PI / 180;
export const norm360 = a => ((a % 360) + 360) % 360;
export const norm180 = a => { const r = norm360(a); return r > 180 ? r - 360 : r; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const LANGS = ['de', 'en', 'tr'];
const EMPTY_FLAGS = { fenders: false, lifejackets: false, lines: { bow: false, stern: false } };

/** Rough hull size, used for distances to jetties, buoys and people. Pass `dims` to override. */
export const DIMS = { jolle: { length: 5, beam: 1.8 }, yacht: { length: 9.1, beam: 3 } };

// ---------------------------------------------------------------- geometry

/** Unit vector pointing to where the wind comes from. */
const upwind = dir => ({ x: Math.sin(dir * RAD), z: -Math.cos(dir * RAD) });
const bearing = (from, to) => norm360(Math.atan2(to.x - from.x, -(to.z - from.z)) / RAD);

function hullPoints(s, d) {
  const h = s.heading * RAD, fx = Math.sin(h), fz = -Math.cos(h), rx = Math.cos(h), rz = Math.sin(h);
  const L = d.length / 2, B = d.beam / 2;
  return [[L, 0], [L * .6, B * .75], [L * .6, -B * .75], [0, B], [0, -B], [-L, B * .75], [-L, -B * .75]]
    .map(([f, r]) => ({ x: s.x + fx * f + rx * r, z: s.z + fz * f + rz * r }));
}
function nearestOnWall(p, w) {
  const [ax, az] = w.a, [bx, bz] = w.b, dx = bx - ax, dz = bz - az;
  const u = clamp(((p.x - ax) * dx + (p.z - az) * dz) / (dx * dx + dz * dz), 0, 1);
  return { x: ax + dx * u, z: az + dz * u };
}
const gap = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
/** Distance from the hull edge to a point (0 when alongside or on top of it). */
function hullToPoint(s, d, p) {
  const h = s.heading * RAD, dx = p.x - s.x, dz = p.z - s.z;
  const f = dx * Math.sin(h) - dz * Math.cos(h), r = dx * Math.cos(h) + dz * Math.sin(h);
  return Math.hypot(Math.max(0, Math.abs(f) - d.length / 2), Math.max(0, Math.abs(r) - d.beam / 2));
}

function inside(poly, x, z) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, az] = poly[i], [bx, bz] = poly[j];
    if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) c = !c;
  }
  return c;
}
/** Walls near a boat; real harbours have hundreds of short ones. */
function hullGap(s, d, walls, limit = Infinity) {
  const pts = hullPoints(s, d), reach = Math.hypot(d.length, d.beam) / 2;
  let g = limit, wall = null;
  for (const w of walls) {
    if (gap(s, nearestOnWall(s, w)) - reach - w.width / 2 > g) continue;
    const k = Math.max(0, Math.min(...pts.map(p => gap(p, nearestOnWall(p, w)))) - w.width / 2);
    if (k < g || !wall) { g = k; wall = w; }
  }
  return { g, wall };
}

// ---------------------------------------------------------------- the port: entrance, fairway, berth

const xz = a => ({ x: a[0], z: a[1] });
const middle = e => ({ x: (e.a[0] + e.b[0]) / 2, z: (e.a[1] + e.b[1]) / 2 });
/** Metres seaward of the line between the pier heads (negative = inside) and metres beside its middle. */
function gate(p, port) {
  const m = middle(port.entrance), o = upwind(port.entrance.out), x = p.x - m.x, z = p.z - m.z;
  return { outside: x * o.x + z * o.z, across: Math.abs(-x * o.z + z * o.x) };
}
const pathLength = pts => pts.slice(1).reduce((n, p, i) => n + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
/** Point on a path after `s` metres, with the direction of travel. */
function along(pts, s) {
  for (let i = 1; i < pts.length; i++) {
    const a = xz(pts[i - 1]), b = xz(pts[i]), l = gap(a, b);
    if (s <= l || i === pts.length - 1) { const k = clamp(s / l, 0, 1); return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, heading: bearing(a, b) }; }
    s -= l;
  }
}
/** Nearest place on a path: metres from its start and distance to it. */
function project(pts, p) {
  let best = { d: Infinity, s: 0 }, sum = 0;
  for (let i = 1; i < pts.length; i++) {
    const n = nearestOnWall(p, { a: pts[i - 1], b: pts[i] }), d = gap(p, n);
    if (d < best.d) best = { d, s: sum + gap(xz(pts[i - 1]), n) };
    sum += gap(xz(pts[i - 1]), xz(pts[i]));
  }
  return best;
}
/** (+) Next point to steer for along the fairway of a port. dir 'out' or 'in'; ahead in metres. */
export function wayPoint(port, state, dir, ahead = 18) {
  const pts = dir === 'in' ? port.fairway.slice().reverse() : port.fairway, n = project(pts, state);
  return along(pts, n.s + Math.max(5, ahead - n.d));
}
const berthWall = (port, b) => port.walls.find(w => w.id === b.wall) || hullGap(b, { length: 0.1, beam: 0.1 }, port.walls.filter(w => w.kind !== 'breakwater')).wall;

/** (+) Ids of the ports a lesson can be done in, the default first. available: ids to choose from. */
export const PORTS = ['uebung', 'langenargen', 'lindau', 'konstanz'];
export function portsFor(lesson, available = PORTS) { return lesson.ports ? available.filter(id => lesson.ports.includes(id)) : available.slice(); }

// ---------------------------------------------------------------- start of a lesson

/** Where to berth at a jetty for this wind: always on the lee side and against the wind. */
function dockTarget(def, dir, harbour, d) {
  const wall = harbour.walls.find(w => w.id === def.wall), u = upwind(dir);
  const x0 = wall.a[0], side = u.x > 0.02 ? -1 : u.x < -0.02 ? 1 : -1, half = wall.width / 2;
  const z = -u.z >= 0 ? 48 : 60; // always with deep water on the lee side
  const along = def.mode === 'engine' || Math.abs(u.x) < 0.5;
  if (along) {
    return { x: x0 + side * (half + d.beam / 2 + 0.4), z, heading: -u.z >= 0 ? 0 : 180, side, wall: wall.id, bowIn: false };
  }
  const back = d.length / 2 + 0.7;
  return { x: x0 + side * half - u.x * back, z: z - u.z * back, heading: norm360(dir), side, wall: wall.id, bowIn: true };
}

/**
 * Turns the relative start of a lesson into numbers for createWind / createBoat.
 * wind: null for the lesson's own wind, or {dir, speed, gust} with speeds in m/s like createWind.
 * harbour: the port JSON. (+) opts.stage: start at this stage of a staged lesson; opts.boat: one of lesson.boats;
 * opts.dims: hull size. Returns {x,z,heading,speed, controls, flags, wind:{dir,speed,gust}, targets, boat, stage,
 * traffic (level 0..3 for createTraffic), courses}. speed in m/s.
 */
export function resolveStart(lesson, wind, harbour, opts = {}) {
  const stage = lesson.stages ? (lesson.stages.find(s => s.id === opts.stage) || lesson.stages[0]) : null;
  const def = { ...(lesson.start || {}), ...(stage?.start || {}) };
  const lw = lesson.wind, boat = lesson.boats.includes(opts.boat) ? opts.boat : lesson.boats[0], dims = opts.dims || DIMS[boat];
  const num = v => metres(v, dims);
  const w = {
    dir: norm360(wind?.dir ?? lw.dir),
    speed: wind?.speed ?? lw.speed / KN,
    gust: wind?.gust ?? (wind?.speed != null ? wind.speed * 1.2 : lw.gust / KN),
  };
  const targets = {};
  for (const [k, v] of Object.entries({ ...lesson.targets, ...stage?.targets })) {
    if (v.type === 'jetty') targets[k] = dockTarget(v, w.dir, harbour, dims);
    else { // a point given relative to the wind
      const b = point(v.at, { harbour, targets, dims }), a = upwind(w.dir);
      targets[k] = { x: b.x + a.x * num(v.up || 0) - a.z * num(v.right || 0), z: b.z + a.z * num(v.up || 0) + a.x * num(v.right || 0) };
    }
  }
  const seaward = Math.round(bearing(middle(harbour.entrance), xz(harbour.openWater)) / 10) * 10;
  const courses = Object.fromEntries(Object.entries(lesson.courses || {}).map(([k, plus]) => [k, norm360(seaward + plus)]));
  const base = point(def.at, { harbour, targets, dims });
  if (!base) throw new Error(`lesson ${lesson.id}: unknown start ${def.at}`);
  const u = upwind(w.dir), right = { x: -u.z, z: u.x };
  let x = base.x, z = base.z, heading = def.heading === 'seaward' ? norm360(seaward) : def.heading ?? (def.twa != null ? norm360(w.dir - def.twa) : base.heading ?? 0);
  if (def.offset) {
    const down = num(def.offset.down || 0), side = num(def.offset.right || 0);
    x += -u.x * down + right.x * side + (base.side || 0) * num(def.offset.out || 0);
    z += -u.z * down + right.z * side;
  }
  if (def.approach) { // engine approach along the jetty: back along the berth heading, out from the jetty
    const h = base.heading * RAD;
    x += -Math.sin(h) * num(def.approach.back) + base.side * num(def.approach.out);
    z += Math.cos(h) * num(def.approach.back);
    heading = base.heading;
  }
  const hoist = def.hoist || {}, eng = def.engine || {};
  return {
    x, z, heading, speed: (def.speed || 0) / KN, boat, stage: stage?.id || null, wind: w, targets, courses,
    // the traffic of a trip that runs on through several stages is that of the busiest one
    traffic: lesson.stages ? Math.max(...lesson.stages.slice(lesson.stages.indexOf(stage)).map(o => o.traffic || 0)) : lesson.traffic || 0,
    controls: {
      rudder: 0, main: def.main ?? 0.5, jib: def.jib ?? 0.5, jibSide: def.jibBack ? (norm180(w.dir - heading) >= 0 ? 'starboard' : 'port') : 'auto',
      mainHoist: hoist.main ?? 0, jibHoist: hoist.jib ?? 0, reef: def.reef || 0, board: 1,
      throttle: eng.throttle || 0, engine: !!eng.on, hike: 'auto', autoTrim: !!(def.autoTrim ?? lesson.autoTrim),
    },
    flags: { ...EMPTY_FLAGS, ...def.flags, lines: { ...EMPTY_FLAGS.lines, ...def.flags?.lines } },
  };
}

/** Numbers in the data are metres; "3L" means three boat lengths. */
const metres = (v, dims) => typeof v === 'string' && v.endsWith('L') ? parseFloat(v) * dims.length : v;

function point(name, ctx) {
  const [kind, id] = name.split(':'), port = ctx.harbour;
  switch (kind) {
    case 'openWater': return xz(port.openWater);
    case 'sea': return xz(port.fairway.at(-1)); // outside, in front of the entrance
    case 'passage': { const a = port.fairway.at(-1), b = port.openWater; return { x: (a[0] + b[0]) / 2, z: (a[1] + b[1]) / 2 }; }
    case 'fairway': return along(port.fairway, +id); // metres from the berth, bow towards the lake
    case 'inbound': { // the same place, bow towards the berth, but inside the harbour
      const s = Math.min(+id, project(port.fairway, middle(port.entrance)).s - 12), p = along(port.fairway, s);
      return { ...p, heading: norm360(p.heading + 180) };
    }
    case 'way-out': return ctx.state && wayPoint(port, ctx.state, 'out');
    case 'way-in': return ctx.state && wayPoint(port, ctx.state, 'in');
    case 'meeting': return ctx.meeting ? { x: ctx.meeting.vessel.x, z: ctx.meeting.vessel.z } : null;
  }
  if (kind === 'buoy') { const b = ctx.harbour?.buoys.find(o => o.id === id); return b && { x: b.at[0], z: b.at[1] }; }
  if (kind === 'berth') { const b = ctx.harbour?.berths[id]; return b && { x: b.x, z: b.z, heading: b.heading, wall: berthWall(ctx.harbour, b).id }; }
  if (kind === 'mob') return ctx.mob || null;
  if (kind === 'entrance') return middle(port.entrance);
  return ctx.targets?.[kind] || null;
}

/** (+) Mooring lines for env.lines. Call once when the boat is made fast, keep the result, and
 *  pass only the ones whose flag is on: lines.filter(l => flags.lines[l.flag]). */
export function mooringLines(state, harbour, dims) {
  const out = [], h = state.heading * RAD, c = Math.cos(h), n = Math.sin(h);
  const world = ([bx, bz]) => ({ x: state.x + bx * c - bz * n, z: state.z + bx * n + bz * c });
  const jetties = harbour.walls.filter(w => w.kind !== 'breakwater');
  const wall = jetties.map(w => ({ w, g: gap(state, nearestOnWall(state, w)) })).sort((a, b) => a.g - b.g)[0].w;
  const near = nearestOnWall(state, wall), rel = (near.x - state.x) * c + (near.z - state.z) * n;
  const sx = (rel >= 0 ? 1 : -1) * dims.beam * 0.42, L = dims.length;
  const add = (id, flag, boatZ, shoreZ) => {
    const from = world([sx, boatZ]), aim = world([sx, shoreZ]), axis = nearestOnWall(aim, wall);
    const g = gap(aim, axis) || 1, half = wall.width / 2 * 0.9;
    const shore = { x: axis.x + (aim.x - axis.x) / g * Math.min(half, g), z: axis.z + (aim.z - axis.z) / g * Math.min(half, g) };
    const straight = gap(from, shore);
    out.push({ id, flag, boat: [sx, boatZ], shore: [shore.x, shore.z], length: Math.max(Math.abs(boatZ - shoreZ) + 0.6, Math.min(straight, straight * 0.9)) });
  };
  add('bow', 'bow', -L * 0.42, -L * 0.62);
  add('stern', 'stern', L * 0.42, L * 0.62);
  add('spring-fore', 'bow', -L * 0.3, L * 0.15);
  add('spring-aft', 'stern', L * 0.3, -L * 0.15);
  return out;
}

// ---------------------------------------------------------------- measuring and conditions

/** (+) Flat values the conditions in the data can use. */
export function measure(snap, ctx = {}) {
  const s = snap.state, c = snap.controls || {}, f = snap.flags || {}, d = ctx.dims || DIMS.yacht;
  const m = {
    t: snap.t, stepTime: ctx.stepTime || 0, x: s.x, z: s.z, heading: norm360(s.heading),
    speed: s.speed, speedKn: s.speed * KN, absSpeedKn: Math.abs(s.speed) * KN,
    moveKn: Math.hypot(s.speed || 0, s.sway || 0) * KN,
    twa: s.twa, absTwa: Math.abs(s.twa), awa: s.awa, absAwa: Math.abs(s.awa),
    twsKn: s.tws * KN, awsKn: s.aws * KN, course: s.course, tack: s.tack, heel: s.heel, absHeel: Math.abs(s.heel || 0),
    boom: s.boom, side: s.side, mainHoist: s.mainHoist, jibHoist: s.jibHoist, reef: s.reef ?? c.reef,
    mainTrim: s.mainTrim, jibTrim: s.jibTrim, flapMain: s.flapMain, flapJib: s.flapJib,
    main: c.main, jib: c.jib, mainError: c.main - s.mainIdeal, jibError: c.jib - s.jibIdeal, jibSide: c.jibSide,
    jibBacked: s.jibTrim === 'backed',
    autoTrim: !!c.autoTrim, engine: !!(s.engine ?? c.engine), throttle: c.throttle || 0, rudder: c.rudder || 0,
    absRudder: Math.abs(c.rudder || 0), board: s.board, aground: !!s.aground, capsized: !!s.capsized,
    impact: s.impact || 0, touching: !!s.touching, held: !!s.held,
    fenders: !!f.fenders, lifejackets: !!f.lifejackets, lineBow: !!f.lines?.bow, lineStern: !!f.lines?.stern,
    turned: ctx.turned || 0, absTurned: Math.abs(ctx.turned || 0),
  };
  m.windShift = m.absTwa - m.absAwa; // how far the apparent wind has moved forward
  m.windGain = m.awsKn - m.twsKn; // apparent minus true wind speed
  m.sailsUp = (s.mainHoist || 0) > 0.05 || (s.jibHoist || 0) > 0.05;
  m.sailing = (s.mainHoist || 0) > 0.5;
  m.byLee = m.sailing && m.absTwa > 150 && Math.abs(s.boom) > 5 && s.boom * s.twa > 0;
  m.boatType = ctx.boat; m.noRoom = ctx.tries > 3; // a meeting could not be staged here
  const port = ctx.harbour;
  if (port?.walls?.length) {
    const near = hullGap(s, d, port.walls); m.wallGap = near.g; m.wall = near.wall.id;
    m.ahead = m.wallGap < 25 && s.speed > 0 ? closing(s, port.walls) : 0;
    m.inHarbour = inside(port.basin.polygon, s.x, s.z);
    Object.assign(m, gate(s, port));
    if (m.inHarbour && m.outside > 5) m.outside = -gap(s, middle(port.entrance)); // a basin that bends round behind the pier
  }
  return m;
}
/** Speed towards the nearest wall, m/s. */
function closing(s, walls) {
  let best = null;
  for (const w of walls) { const p = nearestOnWall(s, w), g = gap(s, p); if (!best || g < best.g) best = { p, g }; }
  if (!best.g) return 0;
  const h = (s.cog ?? s.heading) * RAD, v = s.sog ?? s.speed;
  return Math.max(0, v * ((best.p.x - s.x) * Math.sin(h) - (best.p.z - s.z) * Math.cos(h)) / best.g);
}

const inRange = (v, c, d) => typeof v === 'number' && !Number.isNaN(v) && v >= (metres(c.min, d) ?? -Infinity) && v <= (metres(c.max, d) ?? Infinity);

/** (+) Evaluates one declarative condition. See docs in lessons.json "about". */
export function check(cond, m, ctx) {
  if (!cond) return true;
  if (cond.all) return cond.all.every(c => check(c, m, ctx));
  if (cond.any) return cond.any.some(c => check(c, m, ctx));
  if (cond.not) return !check(cond.not, m, ctx);
  if (cond.event) return ctx.events.some(e => e.type === cond.event && Object.entries(cond.with || {}).every(([k, v]) => e[k] === v));
  const s = ctx.state;
  if (cond.dist) { const p = point(cond.dist, ctx); return !!p && inRange(gap(s, p), cond, ctx.dims); }
  if (cond.hull) { const p = point(cond.hull, ctx); return !!p && inRange(hullToPoint(s, ctx.dims, p), cond, ctx.dims); }
  if (cond.downwind) { // metres the boat is on the lee side of the target
    const p = point(cond.downwind, ctx), u = upwind(s.twd); if (!p) return false;
    return inRange((p.x - s.x) * u.x + (p.z - s.z) * u.z, cond, ctx.dims);
  }
  if (cond.alongside) { // hull gap to the jetty a berth belongs to
    const p = point(cond.alongside, ctx), w = p && ctx.harbour?.walls.find(o => o.id === p.wall); if (!w) return false;
    const across = q => Math.sign((w.b[0] - w.a[0]) * (q.z - w.a[1]) - (w.b[1] - w.a[1]) * (q.x - w.a[0]));
    if (cond.max != null && across(s) !== across(p)) return false; // on the wrong side of the jetty
    return inRange(hullGap(s, ctx.dims, [w]).g, cond, ctx.dims);
  }
  if (cond.parallel) { const p = point(cond.parallel, ctx); return !!p && Math.abs(norm180(2 * (s.heading - p.heading))) / 2 <= cond.tol; } // bow either way
  if (cond.situation) return (ctx.traffic || []).some(o => Object.entries(cond.situation).every(([k, v]) => o[k] === v)); // any vessel to look out for
  if (cond.meeting) { const w = ctx.meeting; return cond.meeting === 'over' ? !!w?.over : cond.meeting === 'calm' ? !!w && w.phase !== 'last-moment' : !!w; }
  if (cond.aim) { const p = point(cond.aim, ctx); return !!p && Math.abs(norm180(s.heading - bearing(s, p))) <= cond.tol; }
  if (cond.headingNear) return cond.headingNear.some(h => Math.abs(norm180(s.heading - value(h, ctx) - (cond.plus || 0))) <= cond.tol);
  if (cond.var) {
    const v = m[cond.var];
    if ('is' in cond) return v === value(cond.is, ctx);
    if ('isNot' in cond) return v !== value(cond.isNot, ctx);
    if (cond.in) return cond.in.includes(v);
    return inRange(v, cond, ctx.dims);
  }
  throw new Error('unknown condition ' + JSON.stringify(cond));
}
const value = (v, ctx) => typeof v === 'string' && v[0] === '$' ? ctx.memory[v.slice(1)] : v;

/** Small seeded shuffle, so tests are repeatable. */
function shuffle(list, seed) {
  const a = list.slice(); let r = seed >>> 0 || 1;
  for (let i = a.length - 1; i > 0; i--) {
    r = (Math.imul(r, 1664525) + 1013904223) >>> 0;
    const j = Math.floor(r / 4294967296 * (i + 1)); [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------------------------------------------------------------- the coach

/**
 * lesson: one entry of lessons.json. manoeuvres: manoeuvres.json. questions: questions.json (or its list).
 * (+) common: the whole lessons.json (shared hints, mistakes, phrases). Needed for live hints.
 * (+) boat: 'jolle' or 'yacht', otherwise the one of `start`. (+) harbour: the port JSON. start: the result of resolveStart. stage: id of the stage to start with.
 * (+) dims {length, beam}, seed for the shuffling.
 */
export function createCoach({ lesson, manoeuvres, questions, common = {}, harbour = null, start = null, stage = null, boat, dims, seed = 1 }) {
  boat = boat || start?.boat || lesson.boats[0];
  const cmds = manoeuvres?.commands || {};
  const phrases = common.phrases || {};
  const qlist = Array.isArray(questions) ? questions : questions?.questions || [];
  const stages = lesson.stages || [{ id: null, title: lesson.title, steps: lesson.steps }];
  const firstStage = Math.max(0, stages.findIndex(s => s.id === (stage ?? start?.stage)));
  const steps = stages.slice(firstStage).flatMap((s, i) => s.steps.map(def => ({
    def, stage: s, stageIndex: firstStage + i, status: 'todo', progress: 0,
  })));
  const hintDefs = (common.hints || []).filter(h => !h.boats || h.boats.includes(boat)).sort((a, b) => b.priority - a.priority);
  const failDefs = common.mistakes || [];
  const ctx = {
    harbour, targets: start?.targets || {}, dims: dims || DIMS[boat], boat,
    memory: { ...start?.courses }, traffic: [], meeting: null, tries: 0, events: [], mob: null, stepTime: 0, turned: 0, state: null,
  };
  let i = -1, held = 0, fx = [], log = [], mistakes = [], lastMistake = null, needRetry = false, finished = false;
  let mistakeAge = 0, latched = new Set(), timers = new Map(), hint = null, hintAge = 0, lastHeading = null, snap = null, m = null;
  let pending = null, qs = null, offered = [], itemsDone = new Set(), explain = null, seedNow = seed;
  const checkpoints = new Map(), met = new Set(), told = new Map();
  let note = null, noteAge = 0, clock = 0, staged = 0, repeats = 0;

  /** The words for this boat (a yacht has a wheel, no tiller), with the courses of this port filled in. */
  const text = o => {
    if (!o) return null;
    const w = boat === 'yacht' && o.yacht || o;
    return Object.fromEntries(LANGS.map(l => [l, w[l]?.replace(/\{(\w+)\}/g, (_, k) => ctx.memory[k])]));
  };
  const join = (...parts) => { const w = parts.filter(Boolean).map(text); return Object.fromEntries(LANGS.map(l => [l, w.map(p => p[l]).join(' ')])); };
  const say = (who, t, spoken = true) => {
    if (!t) return;
    log.push({ who, ...text(t) }); if (log.length > 40) log.shift();
    if (spoken) fx.push({ type: 'say', who, ...text(t) });
  };
  function emit(list) {
    for (const e of list || []) {
      if (e.type === 'set') {
        const controls = { ...e.controls }, w = snap?.state;
        // 'hold': keep the jib on the side it is sheeted to now (it will come aback in a tack). 'windward': pull it aback.
        const jibLee = w ? (w.twa >= 0 ? 'port' : 'starboard') : 'auto';
        if (controls.jibSide === 'hold') controls.jibSide = snap?.controls?.jibSide && snap.controls.jibSide !== 'auto' ? snap.controls.jibSide : jibLee;
        if (controls.jibSide === 'windward') controls.jibSide = jibLee === 'port' ? 'starboard' : 'port';
        fx.push({ type: 'set', controls });
      } else if (e.type === 'mob' && !e.clear) {
        const s = snap?.state;
        if (s) { // falls in at the lee side, a little behind the middle of the boat
          const h = s.heading * RAD, lee = s.twa >= 0 ? -1 : 1, r = lee * (ctx.dims.beam / 2 + 1), b = -ctx.dims.length * 0.3;
          ctx.mob = { x: s.x + Math.sin(h) * b + Math.cos(h) * r, z: s.z - Math.cos(h) * b + Math.sin(h) * r };
        }
        fx.push({ type: 'mob', ...ctx.mob });
      } else if (e.type === 'mob') { ctx.mob = null; fx.push({ type: 'mob', clear: true }); } else fx.push(structuredClone(e));
    }
  }
  const meet = () => { staged = clock; ctx.tries++; ctx.meeting = null; fx.push({ type: 'encounter', args: { ...step().def.encounter } }); };
  const step = () => steps[i];
  const commandText = id => { const c = cmds[id]; if (!c) throw new Error('unknown command ' + id); return c; };
  const wanted = def => typeof def.want === 'string' ? def.want : (def.want.find(w => check(w.when, m, ctx)) || def.want.at(-1)).id;

  function enter(n) {
    i = n; held = 0; ctx.stepTime = 0; ctx.turned = 0; ctx.events = []; latched = new Set(); timers = new Map();
    pending = null; qs = null; offered = []; itemsDone = new Set(); explain = null;
    if (n >= steps.length) { finished = true; hint = null; return; }
    const st = step(), d = st.def; st.status = 'active'; st.progress = 0;
    if (snap && !checkpoints.has(n)) checkpoints.set(n, checkpoint()); // the first visit counts: after a mistake the boat may lie badly
    if (d.remember) for (const [k, v] of Object.entries(d.remember)) ctx.memory[k] = m[v];
    emit(d.effects);
    if (d.encounter) { ctx.tries = 0; if (ctx.meeting) met.add(ctx.meeting.id); meet(); }
    for (const l of d.log || []) say(l.who, l);
    if (d.kind === 'question') {
      const q = qlist.find(o => o.id === d.question);
      if (!q) throw new Error('unknown question ' + d.question);
      const order = shuffle(q.a.map((_, k) => k), seedNow += 13);
      qs = { id: q.id, q: q.q, a: order.map(k => q.a[k]), correct: null, chosen: null, scope: d.scope || null, order };
    }
  }
  const checkpoint = () => {
    const s = snap.state, c = snap.controls || {};
    return {
      x: s.x, z: s.z, heading: s.heading, speed: s.speed, mob: ctx.mob, flags: structuredClone(snap.flags || EMPTY_FLAGS),
      controls: { ...c, rudder: 0, jibSide: 'auto' }, memory: { ...ctx.memory }, meeting: ctx.meeting,
    };
  };
  function done(skipped = false) {
    const st = step(), d = st.def; st.status = 'done'; st.progress = 1; st.skipped = skipped;
    if (!skipped) emit(d.effectsDone); else emit(d.skipEffects || d.effectsDone);
    if (!skipped && d.praise) say('coach', d.praise, false);
    needRetry = false; lastMistake = null;
    enter(i + 1);
  }
  function mistakeText(ref) {
    if (typeof ref !== 'string') return ref;
    const [man, id] = ref.split('/');
    const src = man === 'common' ? failDefs : manoeuvres.manoeuvres.find(o => o.id === man)?.mistakes;
    const x = src?.find(o => o.id === id);
    if (!x) throw new Error('unknown mistake ' + ref);
    return join(x.text, x.why);
  }
  /** Explain what went wrong; go back to the step the data names, without moving the boat. */
  function fail(def) {
    const t = mistakeText(def.mistake);
    mistakes.push(t); lastMistake = t; mistakeAge = 0; say('coach', t, false);
    if (def.effects) emit(def.effects);
    if (def.placeAgain) needRetry = true;
    const back = def.back ? steps.findIndex(s => s.def.id === def.back && s.stage === step().stage) : -1;
    if (back >= 0 && back <= i) {
      for (let k = back; k <= i; k++) { steps[k].status = 'todo'; steps[k].progress = 0; }
      fx.push({ type: 'set', controls: { jibSide: 'auto' } });
      const keep = latched; enter(back); latched = keep;
    }
  }
  const tell = t => { note = text(t); noteAge = 0; say('coach', t, false); };

  /** Other vessels: follow the staged meeting, explain what went wrong or right. Returns true when the step changed. */
  function traffic(dt) {
    const d = step().def, w = ctx.meeting;
    if (d.encounter && !w) {
      const s = ctx.traffic.find(o => o.rule === d.encounter.rule && !met.has(o.id) && (!d.encounter.duty || o.both || o.duty === d.encounter.duty) && (!o.vessel?.staged || o.vessel.staged.phase !== 'free'));
      if (s) ctx.tries = 0, ctx.meeting = { id: s.id, vessel: s.vessel, phase: s.phase, quiet: 0, last: s.dist, over: false };
      else { // no room or a wrong course: try again, but not while one is on its way
        const coming = snap.traffic?.vessels?.some(v => v.staged && v.staged.phase !== 'free' && !met.has(v.id));
        if (clock - staged > (snap.traffic?.vessels ? (coming ? 100 : 4) : 45)) { if (coming) ctx.tries = 0; meet(); }
      }
    } else if (w && !w.over) {
      const s = ctx.traffic.find(o => o.id === w.id), dist = gap(snap.state, w.vessel);
      w.phase = s?.phase || 'normal';
      w.quiet = !s && dist >= w.last - 1e-3 ? w.quiet + dt : 0; w.last = dist;
      w.age = (w.age || 0) + dt;
      if (w.quiet > 3 || dist > 450 || w.age > 150) w.over = true;
    }
    for (const e of snap.traffic?.events || []) {
      const def = common.traffic?.[e.type]; if (!def) continue;
      const key = (def.good ? '+' : '-') + e.vessel;
      if (clock - (told.get(key) ?? -99) < 20 && e.type !== 'collision') continue;
      told.set(key, clock);
      if (def.good) { tell(def.text); continue; }
      const st = step(), mine = e.vessel === ctx.meeting?.id, back = mine && d.meetAgain && repeats < 2 ? d.meetAgain : null;
      if (back) repeats++;
      fail({ mistake: join(def.text, e.text || def.why), back });
      if (step() !== st) return true;
    }
    return false;
  }
  function watch(def, key, dt) { // true once per occurrence, after `hold` seconds
    if (!check(def.when, m, ctx)) { timers.delete(key); latched.delete(key); return false; }
    const t = (timers.get(key) || 0) + dt; timers.set(key, t);
    if (t < (def.hold || 0) || latched.has(key)) return false;
    latched.add(key); return true;
  }

  /** With automatic trim the learner has no sheet to free a stuck boat with, so the crew backs the jib. */
  let helping = false, stuck = 0;
  function crewHelp(dt) {
    if (helping) {
      if (m.absTwa < 52 && m.absTwa > 0 && ctx.stepTime < 60) return;
      helping = false; stuck = 0; emit([{ type: 'set', controls: { autoTrim: true, jibSide: 'auto' } }]);
      say('crew', cmds['ueber-die-fock']?.reply); return;
    }
    const lies = m.autoTrim && m.sailing && !m.engine && !m.held && m.absTwa < 36 && m.absSpeedKn < 0.8 && !(step().def.quiet || []).includes('irons');
    stuck = lies ? stuck + dt : 0;
    if (stuck < 4) return;
    helping = true; ctx.stepTime = 0;
    emit([{ type: 'set', controls: { autoTrim: false, main: 1, jib: 0.2, jibSide: 'windward' } }]);
    say('crew', cmds['fock-back']?.reply);
  }

  function pickHint(dt) {
    hintAge += dt;
    const d = step().def, quiet = new Set([...(lesson.quiet || []), ...(d.quiet || [])]);
    let next = null;
    // what the rules ask for now; urgent advice goes before everything except a capsize
    const s = !quiet.has('traffic') && !d.encounter && d.kind !== 'choice' && ctx.traffic.find(o => o.phase === 'last-moment' || o.tcpa < 45);
    const live = s ? { ...s.text, key: s.id + s.duty + s.phase, priority: s.phase === 'last-moment' ? 92 : s.duty === 'give-way' ? 78 : 62 } : null;
    for (const h of [...(d.hints || []), ...hintDefs]) {
      if (live && !next && live.priority > (h.priority || 0)) { next = live; break; }
      if (h.id && quiet.has(h.id)) { continue; }
      const key = 'hint:' + (h.id || h.de);
      if (!check(h.when, m, ctx)) { timers.delete(key); continue; }
      const t = (timers.get(key) || 0) + dt; timers.set(key, t);
      if (t >= (h.hold ?? 1.5)) { next = h; break; }
    }
    if (!next && live) next = live;
    if (!next && d.hint && ctx.stepTime > (d.hintAfter ?? 6)) next = d.hint;
    if (next === hint || next?.key && next.key === hint?.key) return;
    if (hint && hintAge < 3 && !(next?.priority > (hint.priority || 0))) return; // do not flicker
    hint = next; hintAge = 0;
  }

  const coach = {
    update(dt, snapshot) {
      snap = snapshot; ctx.state = snap.state; clock += dt; noteAge += dt; ctx.traffic = snap.traffic?.situations || [];
      if (snap.world?.harbour) ctx.harbour = snap.world.harbour;
      if (snap.world?.mob) ctx.mob = { x: snap.world.mob.x, z: snap.world.mob.z };
      const h = snap.state.heading;
      if (lastHeading != null) ctx.turned += norm180(h - lastHeading);
      lastHeading = h; ctx.stepTime += dt; ctx.events.push(...(snap.events || []), ...(snap.traffic?.events || []));
      m = measure(snap, ctx);
      if (i < 0) { enter(0); m = measure(snap, ctx); }
      if (finished) return;
      if (!checkpoints.has(i)) checkpoints.set(i, checkpoint());
      mistakeAge += dt;
      for (const f of failDefs) if (f.when && !(step().def.quiet || []).includes(f.id) && watch(f, 'fail:' + f.id, dt)) fail({ mistake: 'common/' + f.id, placeAgain: f.placeAgain });
      if (traffic(dt)) { pickHint(dt); return; }
      const st = step(), d = st.def;
      if (d.kind === 'command' && !offered.length) { // chosen now, when the effects of the last command have arrived
        pending = wanted(d); offered = shuffle([...new Set([pending, ...d.options])].slice(0, 4), seedNow += 7);
      }
      for (const [k, f] of (d.fails || []).entries()) if (watch(f, st.def.id + k, dt)) { fail(f); if (step() !== st) { pickHint(dt); return; } }
      if (d.doneWhen && check(d.doneWhen, m, ctx)) { done(); return; }
      if (d.kind === 'state') {
        const need = d.hold || 0;
        if (check(d.when, m, ctx)) held += dt; else held = Math.max(0, held - dt * 1.5); // a short wobble does not start again from zero
        st.progress = need ? clamp(held / need, 0, 1) : 0;
        if (held > 0 && held >= need) { done(); return; }
      } else if (d.kind === 'checklist') {
        for (const it of d.items) if (it.doneWhen && !itemsDone.has(it.id) && check(it.doneWhen, m, ctx)) itemsDone.add(it.id);
        st.progress = itemsDone.size / d.items.length;
        if (itemsDone.size === d.items.length) { done(); return; }
      }
      crewHelp(dt); pickHint(dt);
    },

    command(id) {
      if (finished || i < 0) return false;
      if (step().def.kind === 'choice') {
        const d = step().def; if (!d.options.some(o => o.id === id)) return false;
        if (id !== d.want) { explain = text(d.wrong[id]); mistakes.push(explain); say('coach', d.wrong[id], false); return false; }
        done(); tell(d.right); return true;
      }
      if (step().def.kind !== 'command' || !offered.includes(id)) return false;
      const d = step().def, c = commandText(id);
      say(c.who || 'helm', c);
      const list = Array.isArray(d.want) ? d.want.map(w => w.id) : [d.want];
      if (id !== pending && !(d.either && list.includes(id) && check(d.either, m, ctx))) { // either: a borderline case, both are fine
        const t = d.wrong?.[id] || join(phrases.notNow, c.meaning);
        explain = t; mistakes.push(text(t)); say('coach', t, false);
        return false;
      }
      if (d.needs && !check(d.needs, m, ctx)) { explain = d.needsText; say('crew', phrases.notReady || d.needsText); return false; }
      if (c.reply) say('crew', c.reply);
      emit(c.effects); done();
      return true;
    },

    answer(index) {
      if (!qs || qs.chosen != null || !(index in qs.order)) return false;
      qs.chosen = index; qs.correct = qs.order.indexOf(0);
      return index === qs.correct;
    },

    action(id) {
      if (finished || i < 0) return false;
      if (id === 'skip') { coach.skip(); return true; }
      if (id === 'retry') { coach.retry(); return true; }
      const d = step().def;
      if (id === 'continue') {
        if (d.kind === 'info' || (d.kind === 'question')) { done(); return true; }
        return false;
      }
      if (d.kind !== 'checklist') return false;
      const it = d.items.find(o => o.id === id);
      if (!it || itemsDone.has(id)) return false;
      if (it.needs && !check(it.needs, m, ctx)) { explain = it.needsText; return false; }
      const missing = (it.after || []).find(a => !itemsDone.has(a));
      if (missing) { explain = join(phrases.first, d.items.find(o => o.id === missing)); return false; }
      explain = null; itemsDone.add(id); emit(it.effects);
      if (it.reply) say('crew', it.reply);
      return true;
    },

    /** (+) Try the step again: the boat goes back to where the step (or its first part) began. */
    retry() {
      if (i < 0) return;
      if (finished) return;
      const d = step().def;
      let k = d.retryFrom ? steps.findIndex(s => s.def.id === d.retryFrom && s.stage === step().stage) : i;
      if (k < 0 || k > i) k = i;
      const cp = checkpoints.get(k);
      for (let n = k; n <= i; n++) { steps[n].status = 'todo'; steps[n].progress = 0; }
      if (cp) {
        ctx.memory = { ...cp.memory }; ctx.mob = cp.mob; ctx.meeting = cp.meeting;
        fx.push(cp.mob ? { type: 'mob', ...cp.mob } : { type: 'mob', clear: true });
        fx.push({ type: 'place', x: cp.x, z: cp.z, heading: cp.heading, speed: cp.speed, controls: { ...cp.controls }, flags: structuredClone(cp.flags) });
        lastHeading = null;
      }
      helping = false; needRetry = false; lastMistake = null; snap = null; // the next snapshot is the replaced boat
      const keep = cp; enter(k); if (keep) checkpoints.set(k, keep);
    },

    /** (+) Go on without doing the step. Effects the later steps need still happen. */
    skip() {
      if (finished || i < 0) return;
      const d = step().def;
      if (d.kind === 'command') emit(commandText(pending || wanted(d)).effects);
      if (d.kind === 'checklist') for (const it of d.items) if (!itemsDone.has(it.id)) emit(it.effects);
      if (d.kind === 'state' && !d.keepJib) fx.push({ type: 'set', controls: { jibSide: 'auto' } });
      done(true);
    },

    /** (+) Jump to the next stage; needs `harbour` and `start` to place the boat. */
    skipStage() {
      if (finished || i < 0) return;
      const n = steps.findIndex((s, k) => k > i && s.stage !== step().stage);
      for (let k = i; k < (n < 0 ? steps.length : n); k++) { steps[k].status = 'done'; steps[k].skipped = true; }
      if (n < 0) { finished = true; return; }
      if (ctx.mob) emit([{ type: 'mob', clear: true }]);
      if (harbour && start) {
        const p = resolveStart(lesson, start.wind, harbour, { stage: steps[n].stage.id, dims: ctx.dims, boat });
        ctx.targets = p.targets; snap = null; lastHeading = null;
        fx.push({ type: 'place', x: p.x, z: p.z, heading: p.heading, speed: p.speed, controls: p.controls, flags: p.flags });
      }
      needRetry = false; lastMistake = null; enter(n);
    },

    effects() { const out = fx; fx = []; return out; },

    get view() {
      const cur = finished || i < 0 ? null : step(), d = cur?.def;
      const stageNow = cur?.stage || steps.at(-1).stage, inStage = steps.filter(s => s.stage === stageNow);
      const actions = [];
      if (d?.kind === 'checklist') for (const it of d.items) actions.push({ id: it.id, ...text(it), done: itemsDone.has(it.id) });
      if (d?.kind === 'info' || (d?.kind === 'question' && qs?.chosen != null)) actions.push({ id: 'continue', ...text(phrases.continue || { de: 'Weiter', en: 'Continue', tr: 'Devam' }), done: false });
      const name = Array.isArray(d?.marker) ? d.marker.find(o => m && check(o.when, m, ctx))?.at : d?.marker, mark = name && point(name, ctx);
      return {
        title: text(lesson.title), goal: text(lesson.goal),
        stage: lesson.stages ? { id: stageNow.id, title: text(stageNow.title), index: stages.indexOf(stageNow), count: stages.length } : null,
        steps: inStage.map(s => ({ id: s.def.id, kind: s.def.kind, text: text(s.def.text), status: s.status, progress: s.progress, skipped: !!s.skipped, scope: s.def.scope || null })),
        step: d ? { id: d.id, kind: d.kind, text: text(d.text), detail: text(d.detail), how: text(d.hint), scope: d.scope || null, command: d.kind === 'command' && m ? { id: pending || wanted(d), ...text(commandText(pending || wanted(d))), meaning: text(commandText(pending || wanted(d)).meaning) } : null } : null, // how, command: for the coach who shows it
        hint: text(explain || (lastMistake && mistakeAge < 8 ? lastMistake : note && noteAge < 7 ? note : hint)),
        explain: text(explain),
        commands: d?.kind === 'command' ? offered.map(id => ({ id, ...text(commandText(id)) })) : d?.kind === 'choice' ? d.options.map(o => ({ id: o.id, ...text(o) })) : [],
        pause: d?.kind === 'choice', // (+) the page may stop the clock while the learner thinks
        actions, question: qs && { id: qs.id, q: qs.q, a: qs.a, chosen: qs.chosen, correct: qs.correct, scope: qs.scope },
        log: log.slice(), finished, mistakes: mistakes.slice(), lastMistake, needRetry,
        marker: mark ? { x: mark.x, z: mark.z, heading: mark.heading ?? null, name } : null,
        canRetry: !finished && i >= 0, canSkip: !finished && i >= 0,
      };
    },
  };
  return coach;
}
