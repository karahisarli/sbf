// The helmsman sails a lesson the way the coach asks for it: he reads the active step and uses the same controls as the learner.
// The page uses him to show a lesson (demo.js), and tests/lessons.test.mjs lets him sail every lesson in every port.
import { wayPoint, norm180, norm360, KN } from './coach.js';

const RAD = Math.PI / 180, clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/**
 * now() gives what changes: {boat, flags, mob, traffic, t}. right(id) gives the right answer of an exam question.
 * wrongFirst: in a choice take a wrong answer first, to read why (tests). pace: seconds before he speaks, ticks or answers.
 */
export function createHelmsman({ lesson, port, depthAt, start, dims, boatId, coach, now, right, wrongFirst = false, pace = {} }) {
  const wind = start.wind.dir, dock = start.targets.dock || { ...port.berths.home, heading: norm360(port.berths.home.heading + 180), side: 0, wall: port.berths.home.wall || 'steg-b' };
  const rest = { command: 1, choice: 2, checklist: .8, info: 1, question: .5, ...pace }, visits = {}, done = new Set();
  let { boat, flags, mob, traffic, t } = now(), s = boat.state, c = boat.controls, dt = .05;
  let key = null, def = null, bot = {}, stepId = null, since = t, wait = 0, engineI = 0, hdgI = 0, holdNow = null;
  let feel = 1, told = coach.view.mistakes.length; // he learns from what the coach explains
  const look = () => { ({ boat, flags, mob, traffic, t } = now()); s = boat.state; c = boat.controls; };

  const sailing = () => s.mainHoist > 0.5 && !c.engine;
  let want = start.heading;
  const heading = (h, gain = 0.035) => {
    want = h; if (swerve) h = norm360(h + swerve.turn);
    const e = norm180(h - s.heading); hdgI = clamp(hdgI + e * dt * 0.002, -0.4, 0.4); if (Math.abs(e) > 25) hdgI = 0;
    const back = s.speed < -0.05 ? -1 : 1;
    c.rudder = clamp(back * (e * gain - s.yawRate * 0.03 + hdgI), -1, 1);
  };
  const side = () => (s.twa >= 0 ? 1 : -1);
  const sail = (angle, sd = side()) => heading(s.twd - sd * angle); // angle to the true wind, sd = side of the wind
  const throttle = kn => {
    if (swerve) kn *= swerve.pace;
    const e = kn / KN - s.speed; engineI = clamp(engineI + e * dt * 0.06, -0.3, 0.5);
    c.throttle = clamp(e * 0.9 + engineI, -0.6, 0.7);
  };
  const coast = () => { c.throttle = 0; engineI = 0; };
  const to = p => norm360(Math.atan2(p.x - s.x, -(p.z - s.z)) / RAD);
  const far = p => Math.hypot(p.x - s.x, p.z - s.z);
  const downwindOf = (p, d, across = 0) => { const w = wind * RAD, ux = Math.sin(w), uz = -Math.cos(w); return { x: p.x - ux * d - uz * across, z: p.z - uz * d + ux * across }; };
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
    const urgent = traffic.situations.some(o => (o.duty === 'give-way' && o.tcpa < 38) || o.phase === 'last-moment') || !inPort(s) && traffic.vessels.some(o => o.type === 'ferry' && far(o) < 80);
    if (!urgent) { if (t > swerveUntil) swerve = null; return; }
    if (t < swerveUntil - 2) return;
    const base = want, inside = coach.view.step && inPort(s), both = traffic.situations.some(o => o.both);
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
  const inPort = p => { const m = port.entrance, o = m.out * RAD; return (p.x - (m.a[0] + m.b[0]) / 2) * Math.sin(o) - (p.z - (m.a[1] + m.b[1]) / 2) * Math.cos(o) < 25; };
  const pt = a => ({ x: a[0], z: a[1] }), sea = pt(port.fairway.at(-1)), open = pt(port.openWater), passage = { x: (sea.x + open.x) / 2, z: (sea.z + open.z) / 2 };
  const way = (dir, ahead) => heading(to(wayPoint(port, s, dir, ahead)));
  const wallSide = h => { const w = port.walls.find(o => o.id === dock.wall), dx = w.b[0] - w.a[0], dz = w.b[1] - w.a[1], k = clamp(((dock.x - w.a[0]) * dx + (dock.z - w.a[1]) * dz) / (dx * dx + dz * dz), 0, 1); return Math.sign((w.a[0] + dx * k - dock.x) * Math.cos(h * RAD) + (w.a[1] + dz * k - dock.z) * Math.sin(h * RAD)); };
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
    auffieren: () => { sail(75); c.main = clamp(c.main + dt * 0.1, 0, 1); },
    dichtholen: () => { sail(75); c.main += clamp(s.mainIdeal - c.main, -dt * 0.15, dt * 0.15); },
    'zu-dicht': () => { sail(75); c.main = clamp(c.main - dt * 0.15, 0, 1); },
    'gross-gut': () => jobs.dichtholen(), 'fock-gut': () => { jobs.dichtholen(); c.jib += clamp(s.jibIdeal - c.jib, -dt * 0.2, dt * 0.2); },
    'neuer-kurs': () => { jobs['fock-gut'](); sail(135); },
    'crew-innen': () => sail(48), ausreiten: () => sail(48), 'schot-fieren': () => { sail(48); c.autoTrim = false; if (Math.abs(s.heel) > (boatId === 'yacht' ? 5 : 10)) c.main = clamp(c.main + dt * .12, 0, .7); },
    wenden: () => sail(48, bot.first), ziel: () => goto(start.targets.luv),
    'durch-den-wind': () => sail(48, -bot.first), 'neuer-bug': () => sail(lesson.id === 'halse' ? 140 : 49), fertig: () => sail(49),
    'schot-dicht': () => { sail(150); c.main = clamp(c.main - dt * 0.5, 0, 1); },
    'heck-durch-den-wind': () => sail(155, -bot.first),
    'schot-auf': () => { sail(140); c.main = clamp(c.main + dt * 0.8, 0, 1); },
    anluven: () => sail(48), abfallen: () => sail(lesson.id === 'kaltstart' ? 75 : 135),
    lee: () => { if (mob && boatId === 'yacht') { // to leeward and a little aside, on this tack, so that the way back is close-hauled
      bot.sd ??= side(); const b = (s.twd - bot.sd * 50) * RAD, p = { x: mob.x - Math.sin(b) * 32, z: mob.z + Math.cos(b) * 32 }, rel = norm180(s.twd - to(p));
      if (Math.abs(s.twa) > 60 && rel * s.twa < 0) sail(150); else goto(p); return;
    } const p = lesson.id === 'aufschiesser' ? port.buoys[0] : null; goto(downwindOf(p ? { x: p.at[0], z: p.at[1] } : mob || dock, boatId === 'yacht' ? 24 : 13 + (visits.lee % 3) * 2)); },
    ran: () => (lesson.id === 'mob-motor' ? ranEngine() : ranSail()),
    drehen: () => sail(50, -bot.first), ruhe: () => { c.rudder = side() * (s.speed > -0.05 ? 0.9 : -0.3); },
    'bug-dreht': () => { c.rudder = s.speed < -0.05 ? side() * 0.8 : 0; },
    abstand: () => { if (lesson.id === 'mob-motor') { const p = downwindOf(mob, dims.length * 4.2); heading(to(p)); throttle(3); } else sail(130); },
    // engine
    voraus: () => { heading(bot.h0); throttle(3.2); }, 'voraus-2': () => { heading(bot.h0); throttle(3.2); }, auskuppeln: () => { c.rudder = 0; coast(); },
    aufstoppen: () => { c.rudder = 0; c.throttle = -0.4; }, radeffekt: () => { c.rudder = 0; c.throttle = -0.7; },
    frei: () => {
      if (lesson.stages) { const h = port.berths.home.heading; if (Math.hypot(s.x - dock.x, s.z - dock.z) < 7) heading(h - wallSide(h) * 8); else way('out', 14); } else heading(dock.heading - wallSide(dock.heading) * (Math.abs(s.x - 140) < 1.5 + dims.beam / 2 + 1.2 ? 8 : 25));
      throttle(1.6);
    },
    'zur-ausfahrt': () => { way('out', 14); throttle(2.6); }, hinaus: () => { way('out', 16); throttle(2.8); },
    'freies-wasser': () => { heading(to(passage)); throttle(4.5); }, 'vor-die-einfahrt': () => { heading(to(sea)); throttle(far(sea) > 60 ? 5 : 3); },
    'in-den-wind': () => { if (mob) { heading(to(mob)); throttle(2); } else { heading(s.twd); throttle(1.6); } },
    'gross-oben': () => { heading(s.twd); throttle(1.6); }, unten: () => { heading(s.twd); throttle(1.6); },
    einlaufen: () => { way('in', 16); throttle(2.6); },
    anfahren: () => approach(), laengsseits: () => approach(),
    'kurs-1': () => { heading(start.courses.c1); throttle(3.2); }, 'kurs-2': () => { heading(start.courses.c2); throttle(3.2); }, marke: () => { heading(to(pt(port.buoys[1].at))); throttle(3.2); },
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
      const straight = Math.abs(norm180(to(pre) - to(wayPoint(port, s, 'in', 14)))) < 40;
      if (far(pre) < 6 || bot.pre && (s.x - pre.x) * Math.sin(h) - (s.z - pre.z) * Math.cos(h) > 0) bot.last = true;
      if (far(pre) < 24 && (straight || bot.pre)) { bot.pre = true; heading(to(pre)); } else way('in', 14);
      throttle(2); if (far(dock) > 14) return;
    }
    alongside(dock);
    if (boatId === 'yacht' && Math.abs(norm180(want - s.heading)) > 28 && s.speed < 1.4 && far(dock) > 8) c.throttle = 0.4; // a burst ahead makes the rudder work
  }
  const trimmed = on => { c.main += clamp((on ? s.mainIdeal : 1) - c.main, -dt * 0.5, dt); c.jib += clamp((on ? s.jibIdeal : 1) - c.jib, -dt * 0.5, dt); };
  function ranSail() { // sail up until the way left fits the speed, then free the sheets and shoot up
    const p = lesson.id === 'aufschiesser' ? pt(port.buoys[0].at) : lesson.id === 'anlegen-segel' ? dock : mob, d = far(p), kn = s.speed * KN;
    const rel = Math.abs(norm180(s.twd - to(p))), quay = p === dock, run = boatId === 'yacht' ? lesson.id === 'aufschiesser' ? 6.2 : rel < 42 && !lesson.stages ? 5 : 4.6 : quay ? 2.9 : 2.7, gap = Math.abs(s.x - 140) - 1.5;
    c.autoTrim = false;
    if (p === mob && boatId === 'yacht' && Math.abs(s.twa) > 85) { heading(s.twd - Math.sign(s.twa) * 60, 0.05); trimmed(true); return; } // round up on the same tack, never through a gybe
    if (p === mob && boatId === 'yacht' && rel > 42 && rel < 82 && s.twa * norm180(s.twd - to(p)) > 0) { heading(to(p), 0.05); trimmed(kn < clamp(d * 0.2 + 0, 0.8, 3.6)); return; } // a heavy boat: close to the wind, the sheets set the speed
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

  /** Looks which step is on. True when it is a new one. */
  function read() {
    look(); const v = coach.view; if (v.finished || !v.step) { def = null; return false; }
    const k = (v.stage?.id || '') + v.step.id, fresh = k !== key;
    if (fresh) {
      const first = key === null; key = k; stepId = v.step.id; since = t; wait = 0; visits[stepId] = (visits[stepId] || 0) + 1;
      def = (v.stage ? lesson.stages.find(o => o.id === v.stage.id) : lesson).steps.find(o => o.id === stepId);
      bot = { last: bot.last, pre: bot.pre, first: bot.first, job: bot.job, h0: bot.h0 ?? s.heading }; if (/sehen|handeln/.test(stepId)) bot.hold = bot.job && holdNow;
      if (def.remember || stepId === 'wenden' && lesson.id === 'kreuzen') bot.first = side() * (stepId === 'wenden' ? -1 : 1);
      else if (first) bot.first ??= side(); // he took over in the middle of a manoeuvre
    }
    if (v.mistakes.length > told) { told = v.mistakes.length; feel = clamp(feel * (/zu schnell/.test(v.mistakes.at(-1).de) ? 1.2 : /stehen geblieben|Das Boot steht/.test(v.mistakes.at(-1).de) ? 0.88 : 1), 0.5, 2); }
    if (v.needRetry || t - since > (lesson.stages ? 420 : 240)) { since = t; coach.retry(); }
    return fresh;
  }

  /** Speaks, ticks off and answers. Runs on while the simulation waits for that. */
  function talk(seconds) {
    if (!def) return; const v = coach.view; if (v.step?.id !== stepId) return; wait += seconds;
    const early = stepId === 'fier-auf' && lesson.id === 'halse' && Math.abs(s.twa) > 158; // first the boom has to be over
    if (def.kind === 'command' && wait > rest.command && !early) { wait = 0; coach.command(pickCommand(def)); }
    if (def.kind === 'choice' && wait > rest.choice) { wait = 0; if (wrongFirst && !done.has(stepId)) { done.add(stepId); coach.command(def.options.find(o => o.id !== def.want).id); } else coach.command(def.want); }
    if (def.kind === 'checklist' && wait > rest.checklist) { wait = 0; const next = v.actions.find(a => !a.done && !(def.items.find(i => i.id === a.id).after || []).some(id => !v.actions.find(o => o.id === id).done)); if (next) coach.action(next.id); }
    if (def.kind === 'info' && wait > rest.info) coach.action('continue');
    if (def.kind === 'question' && wait > rest.question) { if (v.question.chosen == null) { wait = 0; coach.answer(v.question.a.findIndex(a => a === right(v.question.id))); } else coach.action('continue'); }
  }

  /** Tiller, sheets and throttle for the next `seconds` of sailing. */
  function steer(seconds) {
    look(); dt = seconds; holdNow = s.heading; if (!def) return;
    const base = stepId.replace(/^(zweite|h|backbord|steuerbord|luv-lee|ueberholen|kreuzen|entgegen|segler|schiff)-/, '');
    if (def.kind === 'state') {
      if (lesson.id === 'fahren-stoppen' && base === 'wenden') { c.rudder = 1; c.throttle = Math.floor((t - since) / 7) % 2 ? -0.6 : 0.6; if (c.throttle < 0) c.rudder = 0; bot.job = null; } else {
        if (!jobs[base]) throw new Error(`no helmsman job for ${lesson.id}/${base}`); bot.job = jobs[base];
      }
    }
    if (base === 'bergen') bot.job = null;
    lookout();
    // a passenger ship on its way through the entrance: wait well clear of it
    const g = pt(port.entrance.a.map((q, k) => (q + port.entrance.b[k]) / 2)), ship = traffic.vessels.find(o => o.type === 'ferry' && o.phase !== 'dock' && Math.hypot(o.x - g.x, o.z - g.z) < 170);
    const waits = ship && !bot.last && far(g) > 58 && far(ship) > 30 && ['zur-ausfahrt', 'hinaus', 'anfahren', 'vor-die-einfahrt', 'einlaufen'].includes(stepId);
    if (waits) { since += dt; if (Math.abs(s.speed) < 0.3) heading(s.twd); else c.rudder = 0; swerve = null; throttle(0); }
    else if (bot.job) bot.job(); else if (!s.held && s.mainHoist < 0.1 && c.engine) { c.rudder = 0; if (def.kind !== 'state') coast(); if (inPort(s) && lesson.stages && s.speed > 0.2) way('out', 14); } else if (s.mainHoist > 0.5 && def.kind !== 'state') { bot.keep ??= Math.max(45, Math.abs(s.twa)); if (lesson.id !== 'im-wind-stecken') sail(Math.min(bot.keep, 150)); }
    // while talking to the crew at the jetty or beside the person: hold still
    if (def.kind !== 'state' && ['laengsseits', 'ran', 'frei'].some(id => bot.job === jobs[id])) {
      if (c.engine && flags.lines.bow === false && bot.job === jobs.laengsseits) approach(); else { coast(); c.rudder = 0; }
    }
  }

  return { read, talk, steer, rest, placed() { bot = {}; }, get step() { return def; }, get swerve() { return swerve; } };
}
