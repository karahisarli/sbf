// Boat motion and wind for the sailing trainer. Runs in the browser and in Node, no DOM.
// Interface, units and signs: docs/simulator.md. All boat values: data/boats.json.
//
// Inside this file angles are radians. Boat frame: X forward, Y to starboard, yaw positive
// clockwise seen from above (heading grows), heel positive with the starboard side down.
// Every foil (sails, keel, rudder) uses one chord convention: chord angle c is where its
// trailing edge points, measured from straight aft, positive to starboard. With flow coming
// from angle f (positive = from starboard) the angle of attack is f + c.

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
const G = 9.81;
const RHO_AIR = 1.22;
const RHO_WATER = 1000;
const MAX_STEP = 1 / 120;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, k) => a + (b - a) * k;
const smooth = (lo, hi, v) => { // 0 at lo, 1 at hi (lo may be the larger one)
  const k = clamp((v - lo) / (hi - lo), 0, 1);
  return k * k * (3 - 2 * k);
};
const wrapPi = (a) => {
  a %= 2 * Math.PI;
  return a > Math.PI ? a - 2 * Math.PI : a < -Math.PI ? a + 2 * Math.PI : a;
};
const wrap360 = (d) => ((d % 360) + 360) % 360;
const approach = (v, target, step) => (v < target ? Math.min(target, v + step) : Math.max(target, v - step));
const num = (v, fallback) => (Number.isFinite(v) ? v : fallback);

function table(points, x) {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i];
    if (x <= x1) {
      const [x0, y0] = points[i - 1];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return points[points.length - 1][1];
}

// ---------------------------------------------------------------- wind

const GUST_CELL = 110; // metres
const SHIFT_CELL = 320;

function noise(seed) {
  const hash = (i, j) => {
    let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(seed | 0, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1103515245);
    h = Math.imul(h ^ (h >>> 16), 2246822519);
    return ((h ^ (h >>> 15)) >>> 0) / 2147483647.5 - 1;
  };
  const ease = (k) => k * k * k * (k * (k * 6 - 15) + 10);
  return (x, y) => {
    const i = Math.floor(x), j = Math.floor(y);
    const a = ease(x - i), b = ease(y - j);
    return lerp(lerp(hash(i, j), hash(i + 1, j), a), lerp(hash(i, j + 1), hash(i + 1, j + 1), a), b);
  };
}

/** speed = mean wind, gust = speed in the strongest gusts, both m/s; shiftiness = largest shift in degrees. */
export function createWind({ dir = 0, speed = 4, gust = speed, shiftiness = 6, seed = 1 } = {}) {
  const gusts = noise(seed);
  const fine = noise(seed + 101);
  const shifts = noise(seed + 202);
  const keys = ['speed', 'gust', 'shiftiness'];
  let from = { dir: wrap360(dir), speed: Math.max(0, speed), gust, shiftiness };
  let to = { ...from };
  let t0 = 0, span = 1, seen = 0;
  let ox = 0, oz = 0; // how far the gust pattern has travelled at t0

  const velocity = (w) => [-Math.sin(w.dir * RAD) * w.speed, Math.cos(w.dir * RAD) * w.speed];

  function mean(t) {
    const k = smooth(0, 1, (t - t0) / span);
    const out = { dir: wrap360(from.dir + wrapPi((to.dir - from.dir) * RAD) * DEG * k) };
    for (const key of keys) out[key] = lerp(from[key], to[key], k);
    return out;
  }
  function travelled(t) {
    const a = velocity(from), b = velocity(to);
    const e = Math.max(0, t - t0);
    const k = Math.min(1, e / span);
    const eased = span * (k * k * k - (k * k * k * k) / 2) + Math.max(0, e - span); // integral of the smooth step
    return [ox + a[0] * e + (b[0] - a[0]) * eased, oz + a[1] * e + (b[1] - a[1]) * eased];
  }

  return {
    at(x, z, t = 0) {
      if (t > seen) seen = t;
      const m = mean(t);
      const [dx, dz] = travelled(t);
      const px = x - dx, pz = z - dz;
      const n = clamp(1.25 * (0.75 * gusts(px / GUST_CELL, pz / GUST_CELL)
        + 0.25 * fine((px * 2.7) / GUST_CELL, (pz * 2.7) / GUST_CELL)), -1, 1);
      const spread = Math.max(0, m.gust - m.speed);
      const shift = clamp(1.3 * shifts(px / SHIFT_CELL, pz / SHIFT_CELL) + 0.25 * n, -1, 1);
      return {
        dir: wrap360(m.dir + m.shiftiness * shift),
        speed: Math.max(0, m.speed + spread * (n > 0 ? n : 0.6 * n)),
      };
    },
    /** New mean values, reached after `ease` seconds (default 12). */
    set(next = {}) {
      const now = mean(seen);
      const moved = travelled(seen);
      const oldSpread = Math.max(0, to.gust - to.speed);
      from = now;
      to = { ...to };
      if (Number.isFinite(next.dir)) to.dir = wrap360(next.dir);
      for (const key of keys) if (Number.isFinite(next[key])) to[key] = Math.max(0, next[key]);
      if (Number.isFinite(next.speed) && !Number.isFinite(next.gust)) to.gust = to.speed + oldSpread;
      [ox, oz] = moved;
      t0 = seen;
      span = Math.max(0.001, num(next.ease, 12));
    },
    /** Mean values now, without gusts and shifts. */
    get mean() { return mean(seen); },
  };
}

// ---------------------------------------------------------------- foils

// How full of wind a sail is: 0 flapping, 1 filled.
const filled = (sail, a) => smooth(sail.luffFrom * RAD, sail.luffTo * RAD, a)
  * smooth(sail.luffFrom * RAD, sail.luffTo * RAD, Math.PI - a);

function sailCoefficients(sail, alpha, out) {
  const a = Math.abs(alpha);
  const peak = sail.peak * RAD;
  const fill = filled(sail, a);
  const attached = sail.clMax * Math.sin((Math.PI / 2) * Math.min(1, a / peak));
  const stall = smooth(peak, peak + 18 * RAD, a);
  const s = Math.sin(a);
  const cl = lerp(attached, sail.plateCl * Math.sin(2 * a), stall) * fill;
  const cd = lerp(sail.cd0 + (attached * attached) / (Math.PI * sail.aspect), sail.cd0 + sail.plateCd * s * s, stall);
  out.cl = alpha < 0 ? -cl : cl;
  out.cd = lerp(sail.flapCd, cd, fill);
}

function finCoefficients(fin, alpha, aspect, out) {
  let a = Math.abs(alpha);
  const reversed = a > Math.PI / 2; // flow from the trailing edge
  if (reversed) a = Math.PI - a;
  const slope = ((2 * Math.PI * aspect) / (aspect + 2)) * (reversed ? 0.7 : 1);
  const limit = fin.stall * RAD;
  const attached = slope * Math.min(a, limit);
  const stall = smooth(limit, limit + 15 * RAD, a);
  const s = Math.sin(a);
  let cl = lerp(attached, 0.95 * Math.sin(2 * a), stall);
  if (reversed) cl = -cl;
  out.cl = alpha < 0 ? -cl : cl;
  out.cd = lerp(fin.cd0 + (attached * attached) / (Math.PI * aspect), fin.cd0 + 1.2 * s * s, stall);
}

const coef = { cl: 0, cd: 0 };

// Force of a flow (fx, fy = velocity of the fluid relative to the foil).
function foilForce(rho, area, fx, fy, out) {
  const k = 0.5 * rho * area * Math.hypot(fx, fy);
  out.x = k * (coef.cl * -fy + coef.cd * fx);
  out.y = k * (coef.cl * fx + coef.cd * fy);
}

// ---------------------------------------------------------------- walls

function wallPolygon(wall) {
  const [ax, az] = wall.a, [bx, bz] = wall.b;
  const len = Math.hypot(bx - ax, bz - az) || 1;
  const nx = (-(bz - az) / len) * (wall.width / 2), nz = ((bx - ax) / len) * (wall.width / 2);
  return [[ax + nx, az + nz], [bx + nx, bz + nz], [bx - nx, bz - nz], [ax - nx, az - nz]];
}

function centre(poly) {
  let x = 0, z = 0;
  for (const p of poly) { x += p[0]; z += p[1]; }
  return [x / poly.length, z / poly.length];
}

function inside(poly, x, z, margin) {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const ex = q[0] - p[0], ez = q[1] - p[1];
    const d = (ex * (z - p[1]) - ez * (x - p[0])) / (Math.hypot(ex, ez) || 1);
    if (Math.abs(d) <= margin) continue;
    if (sign && Math.sign(d) !== sign) return false;
    sign = Math.sign(d);
  }
  return true;
}

// Separating axis test. gap > 0 apart, < 0 overlap; normal points from the wall to the hull.
function separation(hull, wall) {
  const hc = centre(hull), wc = centre(wall);
  let best = null;
  for (const poly of [wall, hull]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length];
      let nx = -(q[1] - p[1]), nz = q[0] - p[0];
      const len = Math.hypot(nx, nz);
      if (len < 1e-9) continue;
      nx /= len; nz /= len;
      // Outward from the polygon that owns the edge, then turned to point wall -> hull.
      const own = poly === wall ? wc : hc;
      if ((own[0] - p[0]) * nx + (own[1] - p[1]) * nz > 0) { nx = -nx; nz = -nz; }
      if (poly === hull) { nx = -nx; nz = -nz; }
      let low = Infinity, high = -Infinity;
      for (const h of hull) low = Math.min(low, h[0] * nx + h[1] * nz);
      for (const w of wall) high = Math.max(high, w[0] * nx + w[1] * nz);
      const gap = low - high;
      if (!best || gap > best.gap + 1e-9) best = { gap, nx, nz };
    }
  }
  return best;
}

function contactPoint(hull, wall, normal, reach) {
  let x = 0, z = 0, n = 0;
  for (const p of hull) if (inside(wall, p[0], p[1], reach + 0.01)) { x += p[0]; z += p[1]; n++; }
  for (const p of wall) if (inside(hull, p[0], p[1], reach + 0.01)) { x += p[0]; z += p[1]; n++; }
  if (n) return [x / n, z / n];
  let low = Infinity; // fall back to the hull corner nearest to the wall
  for (const p of hull) {
    const d = p[0] * normal.nx + p[1] * normal.nz;
    if (d < low) { low = d; x = p[0]; z = p[1]; }
  }
  return [x, z];
}

// ---------------------------------------------------------------- boat

export const courseName = (twa) => {
  const a = Math.abs(twa);
  return a < 38 ? 'im-wind' : a < 60 ? 'am-wind' : a < 110 ? 'halbwind' : a < 165 ? 'raumschots' : 'vorm-wind';
};

export function createBoat(settings, { x = 0, z = 0, heading = 0, speed = 0 } = {}) {
  const S = settings;
  const { main: MAIN, jib: JIB, rudder: RUD, keel: KEEL, engine: ENG, stability: STAB, crew: CREW } = S;
  const massX = S.mass + S.addedSurge, massY = S.mass + S.addedSway;
  const crewMoment = CREW.mass * G * CREW.reach;
  const comfortMoment = S.mass * G * table(STAB.gz, STAB.comfortHeel) + crewMoment * CREW.balance;
  const discArea = (Math.PI * ENG.propDiameter ** 2) / 4;
  const hullReach = Math.max(...S.hull.map((p) => Math.hypot(p[0], p[1])));
  const walkSide = ENG.propwalkAsternTo === 'starboard' ? 1 : -1;

  const controls = {
    rudder: 0, main: 0.5, jib: 0.5, jibSide: 'auto', mainHoist: 1, jibHoist: 1, reef: 0, board: 1,
    throttle: 0, engine: false, hike: 'auto', autoTrim: false,
  };

  // Motion through the water in the boat frame, everything else in radians.
  const m = {
    x, z, psi: heading * RAD, u: speed, v: 0, r: 0, phi: 0, p: 0,
    boom: 0, boomRate: 0, jib: 0, jibRate: 0, delta: 0,
    sheetMain: controls.main, sheetJib: controls.jib, jibSide: 0, jibFree: 0,
    mainHoist: 1, jibHoist: 1, reef: 0, board: 1, crew: 0,
    shaft: 0, rpm: 0, shift: 0, gear: 0,
    capsized: false, capsizeTime: 0, righting: false,
    mainIdeal: 0.3, jibIdeal: 0.3, trimClock: 0, mainTrim: 'good', jibTrim: 'good',
  };
  const state = {};
  let events = [];
  let started = false;
  let windSide = 0;     // last clear side of the wind, +1 starboard
  let overBow = false;  // last seen well forward: a change of sides now is a tack
  let boomSide = 0;     // side the boom last settled on
  let gybe = null;
  let ironsClock = 0, ironsTold = false;
  let wasAground = false;
  let polygons = { source: null, list: [] };
  let touchClock = new Map();
  const force = { x: 0, y: 0 };
  const total = { x: 0, y: 0, n: 0, k: 0 };
  const info = { alphaMain: 0, alphaJib: 0, flapMain: 0, flapJib: 0, heelMoment: 0, mainHeel: 0, jibHeel: 0, thrust: 0, impact: 0, touching: null, aground: false, awa: 0, aws: 0, twa: 0, tws: 0, twd: 0, driveX: 0 };

  const emit = (event) => { if (events.length < 200) events.push(event); };
  const add = (fx, fy, px, py = 0) => { total.x += fx; total.y += fy; total.n += px * fy - py * fx; };

  const sheetAngle = (sail, sheet) => (sail.minAngle + (sail.maxAngle - sail.minAngle) * sheet) * RAD;
  const reefValue = (key) => {
    const i = Math.min(S.reefs.length - 1, Math.floor(m.reef));
    const j = Math.min(S.reefs.length - 1, i + 1);
    return lerp(S.reefs[i][key], S.reefs[j][key], m.reef - i);
  };
  const mainArea = () => MAIN.area * m.mainHoist * reefValue('area');
  const mainHeight = () => MAIN.height * reefValue('height') * (0.35 + 0.65 * m.mainHoist);

  // Wind past the sail pushes the boom to leeward, or swings it over when the wind gets behind the leech.
  function swing(sail, area, angle, rate, wind, fx, fy, low, high, h) {
    const alpha = wrapPi(wind + angle);
    const sign = alpha < 0 ? -1 : 1;
    let a = Math.abs(alpha);
    // By the lee the twisted upper sail is caught first, so the boom comes over before the flat chord would say.
    const byLee = Math.PI - Math.abs(wind);
    if (wind * sign < 0 && Math.abs(wind) > Math.PI / 2) a = Math.max(a, Math.min(a + sail.byLeeGain * byLee, 1.5 * Math.PI));
    const q = 0.5 * RHO_AIR * (fx * fx + fy * fy);
    let torque = -sign * Math.sin(a) * q * area * 0.4 * sail.foot * 1.2;
    torque += sail.boomMass * G * 0.5 * sail.foot * Math.sin(m.phi) * Math.cos(angle);
    const inertia = sail.boomInertia;
    rate = (rate + (h * torque) / inertia) / (1 + h * (sail.boomDamping + (0.1 * Math.sqrt(q) * area * sail.foot) / inertia));
    angle += rate * h;
    let hit = 0;
    if (angle > high) { hit = Math.max(0, rate); angle = high; rate = Math.min(0, rate); }
    if (angle < low) { hit = Math.max(hit, -rate); angle = low; rate = Math.max(0, rate); }
    return [angle, rate, hit];
  }

  function blanket(awa, jibAngle) {
    if (m.mainHoist < 0.3 || jibAngle * m.boom <= 0) return 1;
    return 1 - JIB.blanket * m.mainHoist * smooth(125 * RAD, 165 * RAD, Math.abs(awa));
  }

  // Best sheet position now: most drive for little side force, without more heel than the boat should carry.
  function bestSheet(sail, area, arm, fx, fy, otherMoment, factor) {
    const awa = Math.atan2(-fy, -fx);
    const lee = awa > 0 ? -1 : 1;
    const f = { x: 0, y: 0 };
    // Already heeled too far: let the sheet out until she comes up again.
    const carry = comfortMoment * clamp(1 - (Math.abs(m.phi) * DEG - STAB.comfortHeel * 1.2) / 12, 0, 1);
    let best = 0, top = -Infinity, found = 0;
    const value = (sheet) => {
      const angle = lee * Math.min(sheetAngle(sail, sheet), Math.abs(awa));
      sailCoefficients(sail, wrapPi(awa + angle), coef);
      foilForce(RHO_AIR, area * factor, fx, fy, f);
      const excess = Math.max(0, Math.abs(f.y * arm + otherMoment) - carry);
      return f.x - S.trim.sidePenalty * Math.abs(f.y) - (1.5 * excess) / arm;
    };
    for (let i = 0; i <= 40; i++) {
      const score = value(i / 40);
      if (score > top + 1e-6) { top = score; best = i / 40; found = f.x; }
    }
    // Too close to the wind no sheet position drives: leave the sail in and bear away.
    const idle = Math.abs(info.twa) < S.trim.noGo * RAD || (found <= 0 && carry >= comfortMoment);
    return { sheet: idle ? 0 : best, idle, value, top };
  }

  function trimAdvice(sail, hoist, sheet, best, alpha, flap, held) {
    if (hoist < 0.15) return 'down';
    if (held) return 'backed';
    if (best.idle) return flap > 0.25 || sheet > S.trim.tolerance ? 'flapping' : 'good';
    const now = best.value(sheet);
    if (Math.abs(sheet - best.sheet) <= S.trim.tolerance || (now > 0 && now >= best.top * S.trim.goodShare)) return flap > 0.6 ? 'flapping' : 'good';
    if (sheet > best.sheet) return flap > 0.4 ? 'flapping' : 'sheet-in';
    return Math.abs(alpha) > (sail.peak + 14) * RAD && Math.abs(info.awa) < 130 * RAD ? 'stalled' : 'ease';
  }

  function updateTrim(mainFlow, jibFlow, h) {
    m.trimClock -= h;
    if (m.trimClock > 0) return;
    m.trimClock = 0.1;
    const bestMain = bestSheet(MAIN, Math.max(0.1, mainArea()), mainHeight() + KEEL.depth, mainFlow[0], mainFlow[1], info.jibHeel, 1);
    const lee = info.awa > 0 ? -1 : 1;
    const bestJib = bestSheet(JIB, Math.max(0.1, JIB.area * m.jibHoist), JIB.height + KEEL.depth, jibFlow[0], jibFlow[1], 0, blanket(info.awa, lee));
    // Without way on, a tight main only pushes the bow back into the wind: keep it eased until she sails.
    const slow = clamp(1 - m.u / S.trim.wayOn, 0, 1) * smooth(S.trim.noGo * RAD, (S.trim.noGo + 8) * RAD, Math.abs(info.twa))
      * smooth(150 * RAD, 120 * RAD, Math.abs(info.twa)) * m.jibHoist;
    bestMain.sheet = Math.min(1, bestMain.sheet + S.trim.slowEase * slow);
    if (slow > 0.05) bestMain.top = Math.max(0, bestMain.value(bestMain.sheet));
    m.mainIdeal = bestMain.sheet;
    m.jibIdeal = bestJib.sheet;
    const held = m.jibSide === -lee && Math.abs(info.awa) < 130 * RAD && info.flapJib < 0.5;
    const winged = m.jibSide === -lee && Math.abs(info.awa) >= 130 * RAD;
    if (winged) m.jibIdeal = 1;
    m.mainTrim = trimAdvice(MAIN, m.mainHoist, clamp(num(controls.main, 0.5), 0, 1), bestMain, info.alphaMain, info.flapMain, false);
    m.jibTrim = trimAdvice(JIB, m.jibHoist, clamp(num(controls.jib, 0.5), 0, 1), bestJib, info.alphaJib, info.flapJib, held);
    if (winged && m.jibTrim !== 'down') m.jibTrim = controls.jib > 0.7 ? 'good' : 'ease';
  }

  function autoTrim(h) {
    let goal = m.mainIdeal;
    // The wind is about to cross the stern: haul the main in first, as for a proper gybe.
    const turning = -m.r * Math.sign(info.awa);
    const crossing = turning > 3 * RAD && Math.abs(info.awa) + turning * 2.5 > Math.PI;
    const byLee = m.boom * info.awa > 0 && Math.abs(info.awa) > 2 && Math.abs(info.awa) < 172 * RAD;
    if (crossing || byLee) goal = 0;
    const step = S.trim.autoRate * h;
    controls.main = approach(clamp(num(controls.main, 0.5), 0, 1), goal, goal === 0 ? 2 * step : step);
    controls.jib = approach(clamp(num(controls.jib, 0.5), 0, 1), m.jibIdeal, step);
  }

  function gear(h) {
    const wanted = controls.engine ? clamp(num(controls.throttle, 0), -1, 1) : 0;
    const direction = Math.abs(wanted) < 0.03 ? 0 : Math.sign(wanted);
    if (direction !== m.gear) { m.gear = direction; m.shift = ENG.shiftTime; }
    m.shift = Math.max(0, m.shift - h);
    const idle = ENG.idle / ENG.maxRpm;
    const revs = direction ? lerp(idle, 1, Math.abs(wanted)) : idle;
    const target = m.shift > 0 ? 0 : direction * revs;
    m.shaft += (target - m.shaft) * (1 - Math.exp(-h / ENG.lag));
    if (Math.abs(m.shaft) < 1e-4 && !target) m.shaft = 0;
    const rpmTarget = controls.engine ? (m.shift > 0 ? ENG.idle : revs * ENG.maxRpm) : 0;
    m.rpm += (rpmTarget - m.rpm) * (1 - Math.exp(-h / ENG.lag));
    const n = m.shaft;
    let thrust = ENG.thrust * Math.abs(n) * (n - m.u / ENG.topSpeed);
    if (thrust < 0) thrust *= ENG.asternFactor;
    return thrust;
  }

  function propeller(thrust) {
    if (!m.shaft) return;
    const steer = ENG.steers ? m.delta : 0;
    add(thrust * Math.cos(steer), -thrust * Math.sin(steer), ENG.x);
    // Propwalk: strong astern while the boat has little way on, weak ahead.
    const fade = 1 / (1 + (m.u / ENG.propwalkFade) ** 2);
    const load = ENG.thrust * m.shaft * m.shaft * fade;
    if (m.shaft < 0) add(0, walkSide * ENG.propwalk * load, ENG.x);
    else add(0, -walkSide * ENG.propwalkAhead * load, ENG.x);
  }

  function water(thrust) {
    const { resistance: R, lateral: L } = S;
    const cosHeel = Math.max(0.15, Math.cos(m.phi));
    const grip = cosHeel * cosHeel;
    const speedU = Math.abs(m.u);
    let drag = 0.5 * RHO_WATER * R.wetted * R.cf * m.u * m.u
      + S.mass * G * table(R.residuary, speedU / Math.sqrt(G * S.lwl));
    drag *= 1 + R.heelFactor * Math.sin(m.phi) ** 2 * 4;
    if (m.u < 0) drag *= R.asternFactor;
    if (m.capsized) drag += 400 * speedU + 500 * m.u * m.u;
    // A linear part so that the boat comes to rest.
    total.x -= Math.sign(m.u) * drag + 0.004 * S.mass * m.u;

    // Sideways flow past the hull, in strips along its length.
    const strips = 7;
    for (let i = 0; i < strips; i++) {
      const px = L.length * ((i + 0.5) / strips - 0.5);
      const deep = 1.5 * (1 - (2 * px / L.length) ** 2) * L.depth; // the hull is deepest amidships
      const vy = m.v + px * m.r;
      add(0, -0.5 * RHO_WATER * L.cd * ((L.length * deep) / strips) * vy * Math.abs(vy) - (0.03 * S.mass * vy) / strips, px);
    }
    total.n -= L.yawLinear * m.r * speedU + L.yawQuadratic * m.r * Math.abs(m.r) + 0.05 * S.yawInertia * m.r;
    total.n -= (massY - massX) * m.u * m.v; // flow pressure turns a drifting hull across its path
    total.n -= 0.5 * RHO_WATER * L.heelYaw * S.lwl * L.depth * 0.1 * m.u * speedU * Math.sin(m.phi);

    const down = KEEL.lifting ? m.board : 1;
    if (down > 0.02) {
      const fy = -(m.v + KEEL.x * m.r);
      const aspect = Math.max(0.3, KEEL.aspect * down);
      finCoefficients(KEEL, Math.atan2(-fy, m.u), aspect, coef);
      foilForce(RHO_WATER, KEEL.area * down * grip, -m.u, fy, force);
      add(force.x, force.y, KEEL.x);
    }

    const air = 1 - RUD.ventilateLoss * smooth(RUD.ventilateFrom * RAD, (RUD.ventilateFrom + 18) * RAD, Math.abs(m.phi));
    const fy = -(m.v + RUD.x * m.r);
    const blade = (share, along) => {
      finCoefficients(RUD, wrapPi(Math.atan2(-fy, along) + m.delta), RUD.aspect, coef);
      foilForce(RHO_WATER, RUD.area * share * grip * air, -along, fy, force);
      add(force.x, force.y, RUD.x);
    };
    // Going ahead under engine the propeller blows on part of the rudder.
    const wash = ENG.washShare > 0 && m.shaft > 0 && thrust > 0 ? ENG.washShare : 0;
    if (wash) blade(wash, Math.sqrt(Math.max(0, m.u) ** 2 + (2 * thrust) / (RHO_WATER * discArea)));
    blade(1 - wash, m.u);
  }

  function air(windX, windY) {
    // Wind over the hull and the bare rig.
    const W = S.windage;
    const fx = windX - m.u, fy = windY - m.v;
    const flow = Math.hypot(fx, fy);
    const side = 0.5 * RHO_AIR * W.side * flow * fy;
    add(0.5 * RHO_AIR * W.front * flow * fx, side, W.x);
    info.aws = flow;
    info.awa = Math.atan2(-fy, -fx);
    total.k += side * W.height;
    info.heelMoment = side * W.height;
    if (m.capsized) return null;

    const cosHeel = Math.cos(m.phi), sinHeel = Math.sin(m.phi);
    const pull = (sail, area, height, angle, factor) => {
      const sx = windX - m.u;
      const sy = (windY - m.v - sail.x * m.r - m.p * height) * cosHeel;
      const alpha = wrapPi(Math.atan2(-sy, -sx) + angle);
      sailCoefficients(sail, alpha, coef);
      foilForce(RHO_AIR, area * factor, sx, sy, force);
      const across = 0.4 * sail.foot * Math.sin(angle) * cosHeel + height * sinHeel;
      add(force.x, force.y * cosHeel, sail.x, across);
      const moment = force.y * (height + KEEL.depth);
      total.k += moment;
      return [alpha, 1 - filled(sail, Math.abs(alpha)), moment, sx, sy];
    };
    const h = mainHeight();
    const a = pull(MAIN, mainArea(), h, m.boom, 1);
    const b = pull(JIB, JIB.area * m.jibHoist, JIB.height, m.jib, blanket(info.awa, m.jib));
    [info.alphaMain, info.flapMain, info.mainHeel] = a;
    [info.alphaJib, info.flapJib, info.jibHeel] = b;
    info.heelMoment += info.mainHeel + info.jibHeel;
    return [[a[3], a[4]], [b[3], b[4]]];
  }

  function rig(flows, h) {
    const mainGoal = clamp(num(controls.main, 0.5), 0, 1), jibGoal = clamp(num(controls.jib, 0.5), 0, 1);
    m.sheetMain = approach(m.sheetMain, mainGoal, h * (mainGoal > m.sheetMain ? MAIN.sheetOut : MAIN.sheetIn));

    // The crew changes the jib sheet over once the wind is clearly on the new side.
    const lee = info.awa > 0 ? -1 : 1;
    let side = m.jibSide || lee;
    if (controls.jibSide === 'port') side = -1;
    else if (controls.jibSide === 'starboard') side = 1;
    else if (Math.abs(info.awa) > JIB.tackAngle * RAD && Math.abs(info.awa) < 176 * RAD) side = lee;
    if (side !== m.jibSide) {
      if (m.jibSide) { m.jibFree = JIB.tackDelay; m.sheetJib = 1; }
      m.jibSide = side;
    }
    m.jibFree = Math.max(0, m.jibFree - h);
    if (!m.jibFree) m.sheetJib = approach(m.sheetJib, jibGoal, h * (jibGoal > m.sheetJib ? JIB.sheetOut : JIB.sheetIn));

    if (m.capsized || !flows) return;
    const limit = sheetAngle(MAIN, m.sheetMain);
    const before = m.boom;
    let hit;
    const [mf, jf] = flows;
    [m.boom, m.boomRate, hit] = swing(MAIN, Math.max(0.8, mainArea()), m.boom, m.boomRate, Math.atan2(-mf[1], -mf[0]), mf[0], mf[1], -limit, limit, h);
    // The sheet lets the clew move in an arc around its lead on the side it is sheeted to.
    const lead = JIB.minAngle * RAD, slack = sheetAngle(JIB, m.sheetJib) - lead;
    const lo = side > 0 ? lead - slack : -lead - slack, hi = side > 0 ? lead + slack : -lead + slack;
    [m.jib, m.jibRate] = swing(JIB, Math.max(0.3, JIB.area * m.jibHoist), m.jib, m.jibRate, Math.atan2(-jf[1], -jf[0]), jf[0], jf[1], lo, hi, h);

    if (m.mainHoist < 0.3) { gybe = null; boomSide = 0; return; }
    if (Math.abs(info.awa) > Math.PI / 2 && before * m.boom <= 0 && before !== m.boom && boomSide && Math.sign(m.boom) !== boomSide && !gybe) {
      gybe = { controlled: limit <= S.gybe.controlledAngle * RAD, rate: 0 };
    }
    if (gybe) gybe.rate = Math.max(gybe.rate, Math.abs(m.boomRate), hit);
    if (Math.abs(m.boom) >= 0.9 * limit) {
      const now = Math.sign(m.boom);
      if (boomSide && now !== boomSide && gybe && Math.abs(info.awa) > Math.PI / 2) {
        // A sheet that is hauled in and then paid out by hand takes most of the slam away.
        const share = gybe.controlled ? S.gybe.controlledShare : 1;
        emit({ type: 'gybe', controlled: gybe.controlled, force: clamp((share * gybe.rate * DEG) / S.gybe.hardRate, 0, 1), tack: now > 0 ? 'port' : 'starboard' });
      }
      boomSide = now;
      gybe = null;
    }
  }

  /** The crew let the boat heel a little in a breeze (CREW.heel degrees) and sit out against the rest. */
  function hiking() {
    const lee = Math.sign(info.heelMoment), push = Math.abs(info.heelMoment) * CREW.balance, rest = CREW.heel * smooth(0.12 * crewMoment, 0.75 * crewMoment, push);
    const out = Math.max(0, push - S.mass * G * table(STAB.gz, rest)) / crewMoment;
    return clamp(-lee * out - CREW.react * (m.phi - lee * rest * RAD + CREW.moveTime * m.p), -1, 1);
  }

  function gearOnDeck(h) {
    // A main full of wind can hardly be hoisted, so turn into the wind first.
    const mainGoal = clamp(num(controls.mainHoist, 1), 0, 1);
    const load = mainGoal > m.mainHoist ? 1 - 0.85 * (1 - info.flapMain) * smooth(1, 4, info.aws) : 1;
    m.mainHoist = approach(m.mainHoist, mainGoal, (h * load) / MAIN.hoistTime);
    m.jibHoist = approach(m.jibHoist, clamp(num(controls.jibHoist, 1), 0, 1), h / JIB.hoistTime);
    m.reef = approach(m.reef, clamp(Math.round(num(controls.reef, 0)), 0, S.reefs.length - 1), h / S.reefTime);
    m.board = KEEL.lifting ? approach(m.board, clamp(num(controls.board, 1), 0, 1), h / 1.5) : 1;
    m.delta = approach(m.delta, clamp(num(controls.rudder, 0), -1, 1) * RUD.maxAngle * RAD, h * RUD.rate * RAD);
    const goal = Number.isFinite(controls.hike)
      ? clamp(controls.hike, -1, 1)
      : hiking();
    m.crew += (goal - m.crew) * (1 - Math.exp(-h / CREW.moveTime));
  }

  function roll(h) {
    if (m.capsized) {
      m.capsizeTime += h;
      const side = m.phi < 0 ? -1 : 1;
      if (m.righting) {
        m.phi = approach(m.phi, 0, (h * 90 * RAD) / STAB.rightingTime);
        if (m.phi === 0) { m.capsized = false; m.righting = false; m.p = 0; emit({ type: 'righted' }); }
      } else {
        m.phi += (side * 90 * RAD - m.phi) * (1 - Math.exp(-h * 1.5));
      }
      m.p = 0;
      return;
    }
    const a = Math.abs(m.phi) * DEG;
    const upright = -Math.sign(m.phi) * S.mass * G * table(STAB.gz, a);
    const crew = m.crew * crewMoment * Math.cos(m.phi);
    m.p = (m.p + (h * (total.k + upright + crew)) / S.rollInertia) / (1 + (h * S.rollDamping) / S.rollInertia);
    m.phi += m.p * h;
    if (Math.abs(m.phi) * DEG > STAB.capsizeAngle) {
      m.capsized = true; m.capsizeTime = 0; m.p = 0;
      controls.main = 1; controls.jib = 1; // everybody lets go of the sheets
      emit({ type: 'capsize', side: m.phi > 0 ? 'starboard' : 'port' });
    }
  }

  function mooring(lines, current, h) {
    const P = S.line;
    const s = Math.sin(m.psi), c = Math.cos(m.psi);
    for (const line of lines) {
      if (!line || !line.boat || !line.shore) continue;
      const px = -line.boat[1], py = line.boat[0];
      const dx = line.shore[0] - (m.x + px * s + py * c), dz = line.shore[1] - (m.z - px * c + py * s);
      const dist = Math.hypot(dx, dz);
      const stretch = dist - num(line.length, 0);
      if (stretch <= 0 || dist < 1e-6) continue;
      const nx = (dx * s - dz * c) / dist, ny = (dx * c + dz * s) / dist; // along the line, boat frame
      const cu = current.x * s - current.z * c, cv = current.x * c + current.z * s;
      const rate = -((m.u + cu - m.r * py) * nx + (m.v + cv + m.r * px) * ny);
      const pull = clamp(P.stiffness * stretch + P.damping * rate * Math.min(1, stretch / 0.05), 0, P.maxForce);
      add(pull * nx, pull * ny, px, py);
    }
  }

  function ground(depthAt, current, h) {
    info.aground = false;
    if (typeof depthAt !== 'function') return;
    const s = Math.sin(m.psi), c = Math.cos(m.psi);
    const keelDraft = lerp(S.draft, S.draftBoard, KEEL.lifting ? m.board : 1) * Math.max(0.5, Math.cos(m.phi));
    const reach = 0.42 * S.length;
    const bodyDraft = KEEL.lifting ? S.draft : S.draft * 0.3;
    let deep = 0, slope = 0;
    const gx = m.u * s + m.v * c + current.x, gz = -m.u * c + m.v * s + current.z;
    const over = Math.hypot(gx, gz);
    for (const [offset, draft] of [[0, keelDraft], [reach, bodyDraft], [-reach, bodyDraft]]) {
      const px = m.x + offset * s, pz = m.z - offset * c;
      const depth = num(depthAt(px, pz), Infinity);
      if (draft - depth > deep) {
        deep = draft - depth;
        slope = over > 1e-3 ? num(depthAt(px + (gx / over) * 0.5, pz + (gz / over) * 0.5), depth) - depth : 0;
      }
    }
    if (deep <= 0) return;
    info.aground = true;
    // The bottom holds the boat; back the way she came is easier than further on.
    const hold = 3.5 * Math.min(deep, 3) * (slope > 0.005 ? 0.35 : 1) * h;
    const k = over > hold ? 1 - hold / over : 0;
    const cu = current.x * s - current.z * c, cv = current.x * c + current.z * s;
    m.u = (m.u + cu) * k - cu;
    m.v = (m.v + cv) * k - cv;
    m.r *= Math.max(0, 1 - 4 * Math.min(1, deep * 3) * h);
  }

  function hullPoints() {
    const s = Math.sin(m.psi), c = Math.cos(m.psi);
    return S.hull.map(([bx, bz]) => [m.x - bz * s + bx * c, m.z + bz * c + bx * s]);
  }

  function collide(env, current, h) {
    const walls = env.walls || [];
    if (polygons.source !== walls || polygons.list.length !== walls.length) {
      polygons = { source: walls, list: walls.map((wall) => {
        const points = wallPolygon(wall);
        const [cx, cz] = centre(points);
        return { id: wall.id, points, cx, cz, radius: Math.max(...points.map((p) => Math.hypot(p[0] - cx, p[1] - cz))) };
      }) };
    }
    const C = S.contact;
    const cushion = env.fenders ? C.fender : 0;
    for (const [id, left] of touchClock) { if (left <= h) touchClock.delete(id); else touchClock.set(id, left - h); }
    let hull = null;
    for (const wall of polygons.list) {
      if (Math.hypot(m.x - wall.cx, m.z - wall.cz) > wall.radius + hullReach + cushion) continue;
      hull = hull || hullPoints();
      const near = separation(hull, wall.points);
      if (near.gap >= cushion) continue;
      const s = Math.sin(m.psi), c = Math.cos(m.psi);
      const [cx, cz] = contactPoint(hull, wall.points, near, Math.max(0, near.gap));
      const px = (cx - m.x) * s - (cz - m.z) * c, py = (cx - m.x) * c + (cz - m.z) * s;
      const nx = near.nx * s - near.nz * c, ny = near.nx * c + near.nz * s;
      const cu = current.x * s - current.z * c, cv = current.x * c + current.z * s;
      const vx = m.u + cu - m.r * py, vy = m.v + cv + m.r * px;
      const closing = -(vx * nx + vy * ny);
      const speed = Math.max(0, closing);
      const arm = px * ny - py * nx;
      const give = nx * nx / massX + ny * ny / massY + arm * arm / S.yawInertia;
      let push = 0;
      if (cushion) push = Math.max(0, C.fenderStiffness * (cushion - Math.max(0, near.gap)) + C.fenderDamping * closing) * h;
      if (near.gap < 0) push = Math.max(push, closing > 0 ? ((1 + (closing > 0.15 ? C.restitution : 0)) * closing) / give : 0);
      const tx = -ny, ty = nx, along = vx * tx + vy * ty, tArm = px * ty - py * tx;
      const giveT = tx * tx / massX + ty * ty / massY + tArm * tArm / S.yawInertia;
      const rub = clamp(-along / giveT, -push * (cushion ? C.fenderFriction : C.friction), push * (cushion ? C.fenderFriction : C.friction));
      m.u += (push * nx + rub * tx) / massX;
      m.v += (push * ny + rub * ty) / massY;
      m.r += (push * arm + rub * tArm) / S.yawInertia;
      if (near.gap < 0) {
        m.x -= near.nx * near.gap; m.z -= near.nz * near.gap;
        hull = null;
      }
      info.touching = wall.id ?? null;
      info.impact = Math.max(info.impact, speed);
      if (!touchClock.has(wall.id) && speed > 0.02) emit({ type: 'impact', speed, wall: wall.id ?? null, fenders: cushion > 0 });
      touchClock.set(wall.id, 0.8);
    }
  }

  function readWind(env) {
    const w = env.wind && env.wind.at ? env.wind.at(m.x, m.z, num(env.t, 0)) : null;
    info.tws = Math.max(0, num(w && w.speed, 0));
    info.twd = num(w && w.dir, 0);
    info.twa = wrapPi(info.twd * RAD - m.psi);
  }

  function substep(h, env, current) {
    // Air velocity seen from the moving water, in the boat frame.
    info.twa = wrapPi(info.twd * RAD - m.psi);
    const s = Math.sin(m.psi), c = Math.cos(m.psi);
    const cu = current.x * s - current.z * c, cv = current.x * c + current.z * s;
    const windX = -info.tws * Math.cos(info.twa) - cu, windY = -info.tws * Math.sin(info.twa) - cv;

    total.x = 0; total.y = 0; total.n = 0; total.k = 0;
    if (!started) { // sails start on the correct side
      started = true;
      info.awa = Math.atan2(-(windY - m.v), -(windX - m.u));
      const lee = info.awa > 0 ? -1 : 1;
      m.sheetMain = clamp(num(controls.main, 0.5), 0, 1);
      m.sheetJib = clamp(num(controls.jib, 0.5), 0, 1);
      m.mainHoist = clamp(num(controls.mainHoist, 1), 0, 1);
      m.jibHoist = clamp(num(controls.jibHoist, 1), 0, 1);
      m.reef = clamp(Math.round(num(controls.reef, 0)), 0, S.reefs.length - 1);
      m.board = KEEL.lifting ? clamp(num(controls.board, 1), 0, 1) : 1;
      m.boom = lee * Math.min(Math.abs(info.awa), sheetAngle(MAIN, m.sheetMain));
      m.jib = lee * Math.min(Math.abs(info.awa), sheetAngle(JIB, m.sheetJib));
    }

    const thrust = gear(h);
    info.thrust = thrust;
    propeller(thrust);
    water(thrust);
    const flows = air(windX, windY);
    if (env.lines && env.lines.length) mooring(env.lines, current, h);

    if (flows) {
      updateTrim(flows[0], flows[1], h);
      if (controls.autoTrim) autoTrim(h);
    }
    rig(flows, h);
    gearOnDeck(h);
    roll(h);

    const du = (total.x + massY * m.v * m.r) / massX;
    const dv = (total.y - massX * m.u * m.r) / massY;
    info.driveX = du;
    m.u += du * h;
    m.v += dv * h;
    m.r += (total.n / S.yawInertia) * h;

    ground(env.depthAt, current, h);
    collide(env, current, h);

    const s2 = Math.sin(m.psi), c2 = Math.cos(m.psi);
    m.x += (m.u * s2 + m.v * c2 + current.x) * h;
    m.z += (-m.u * c2 + m.v * s2 + current.z) * h;
    m.psi = (m.psi + m.r * h) % (2 * Math.PI);
  }

  function watch(dt, env) {
    const twa = info.twa * DEG;
    const side = twa >= 0 ? 1 : -1;
    if (!windSide) windSide = side;
    if (side !== windSide && Math.abs(twa) > 30 && Math.abs(twa) < 165) {
      // The wind changed sides: over the bow or over the stern?
      if (overBow) emit({ type: 'tack', tack: side > 0 ? 'starboard' : 'port', speed: m.u });
      else if (m.mainHoist < 0.3 && m.jibHoist >= 0.3) emit({ type: 'gybe', controlled: true, force: 0, tack: side > 0 ? 'starboard' : 'port' });
      windSide = side;
    }
    if (Math.abs(twa) < 60) overBow = true;
    else if (Math.abs(twa) > 120) overBow = false;

    const sails = m.mainHoist > 0.3 || m.jibHoist > 0.3;
    const stuck = sails && !m.capsized && !info.aground && !state.held && Math.abs(m.shaft) < 0.05
      && Math.abs(twa) < 38 && m.u < 0.3 && info.tws > 0.8;
    ironsClock = stuck ? ironsClock + dt : 0;
    if (ironsClock > 3 && !ironsTold) { ironsTold = true; emit({ type: 'in-irons' }); }
    if (Math.abs(twa) > 45 || m.u > 0.9) ironsTold = false;
    state.inIrons = ironsTold;

    if (info.aground && !wasAground) emit({ type: 'aground', speed: state.sog || 0 });
    wasAground = info.aground;
  }

  function publish(env, current, dt) {
    const s = Math.sin(m.psi), c = Math.cos(m.psi);
    const gx = m.u * s + m.v * c + current.x, gz = -m.u * c + m.v * s + current.z;
    const twa = info.twa * DEG, awa = info.awa * DEG;
    const lines = (env.lines || []).length;
    const sog = Math.hypot(gx, gz);
    const mainUp = m.mainHoist >= 0.15;
    const alpha = mainUp ? info.alphaMain : info.alphaJib;
    if (!state.tack || (Math.abs(twa) > 3 && Math.abs(twa) < 177)) state.tack = twa >= 0 ? 'starboard' : 'port';
    // Bow comes up a little with drive and drops when stopping; only for the eye.
    const pitchGoal = clamp(2.5 * smooth(0.3, 0.55, Math.abs(m.u) / Math.sqrt(G * S.lwl)) + info.driveX * 1.2, -4, 5);
    Object.assign(state, {
      x: m.x, z: m.z, heading: wrap360(m.psi * DEG), speed: m.u, sway: m.v, yawRate: m.r * DEG,
      sog, cog: sog > 0.02 ? wrap360(Math.atan2(gx, -gz) * DEG) : wrap360(m.psi * DEG),
      heel: m.phi * DEG, pitch: num(state.pitch, 0) + (pitchGoal - num(state.pitch, 0)) * (1 - Math.exp(-dt / 0.8)),
      boom: m.boom * DEG, jib: m.jib * DEG, side: alpha > 0 ? -1 : 1,
      mainHoist: m.mainHoist, jibHoist: m.jibHoist, reef: Math.round(m.reef), rudderAngle: m.delta * DEG,
      board: m.board, crew: m.crew, tws: info.tws, twd: info.twd, twa, aws: info.aws, awa,
      leeway: Math.hypot(m.u, m.v) > 0.1 ? Math.atan2(m.v, Math.abs(m.u)) * DEG : 0,
      course: courseName(twa), mainTrim: m.capsized ? 'flapping' : m.mainTrim, jibTrim: m.capsized ? 'flapping' : m.jibTrim,
      mainIdeal: m.mainIdeal, jibIdeal: m.jibIdeal,
      flapMain: m.capsized || !mainUp ? 0 : info.flapMain * smooth(0.5, 3, info.aws),
      flapJib: m.capsized || m.jibHoist < 0.15 ? 0 : info.flapJib * smooth(0.5, 3, info.aws),
      rpm: m.rpm, engine: !!controls.engine, shaft: m.shaft, thrust: info.thrust,
      aground: info.aground, capsized: m.capsized, canRight: m.capsized && !m.righting && m.capsizeTime >= STAB.capsizeWait,
      impact: info.impact, touching: info.touching, held: lines >= 2 && sog < 0.5,
    });
  }

  const NONE = { x: 0, z: 0 };
  const currentOf = (env) => (env.current ? { x: num(env.current.x, 0), z: num(env.current.z, 0) } : NONE);

  function step(dt, env = {}) {
    dt = clamp(num(dt, 0), 0, 0.1);
    if (!dt) return state;
    const current = currentOf(env);
    readWind(env);
    info.impact = 0;
    info.touching = null;
    const n = Math.ceil(dt / MAX_STEP - 1e-9);
    for (let i = 0; i < n; i++) substep(dt / n, env, current);
    watch(dt, env);
    publish(env, current, dt);
    return state;
  }

  publish({}, NONE, 0.1);
  return {
    settings: S,
    controls,
    state,
    step,
    takeEvents() { const out = events; events = []; return out; },
    /** Starts righting a capsized dinghy. False while it is too early or not capsized. */
    right() {
      if (!m.capsized || m.righting || m.capsizeTime < STAB.capsizeWait) return false;
      controls.main = 1; controls.jib = 1;
      m.righting = true;
      return true;
    },
  };
}

// ---------------------------------------------------------------- checking

/** Steady speeds for a boat with good trim. tws in m/s. Rows: {twa, speed, vmg, leeway, heel, awa, rudder}, speeds m/s. */
export function polar(boatSettings, tws, angles = [40, 45, 50, 60, 75, 90, 110, 130, 150, 170, 180]) {
  const wind = { at: () => ({ dir: 0, speed: tws }) };
  return angles.map((twa) => {
    const heading = wrap360(-twa); // wind from starboard
    const boat = createBoat(boatSettings, { heading, speed: Math.min(2, tws * 0.4) });
    boat.controls.autoTrim = true;
    const mean = { speed: 0, leeway: 0, heel: 0, awa: 0, rudder: 0 };
    const dt = 0.05, settle = 1200, count = 200;
    for (let i = 0; i < settle + count; i++) {
      const s = boat.state;
      const error = wrapPi((heading - s.heading) * RAD) * DEG;
      boat.controls.rudder = clamp(error * 0.06 - s.yawRate * 0.04 + (boat.trimHelm = clamp((boat.trimHelm || 0) + error * dt * 0.02, -0.6, 0.6)), -1, 1);
      boat.step(dt, { t: i * dt, wind });
      if (i >= settle) for (const key in mean) mean[key] += (key === 'rudder' ? s.rudderAngle : s[key]) / count;
    }
    return { twa, ...mean, vmg: mean.speed * Math.cos((twa + Math.abs(mean.leeway)) * RAD) };
  });
}
