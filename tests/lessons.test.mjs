// A scripted helmsman completes every lesson and every stage of the cold start with the real
// physics and the real coach, without a browser. Prints the simulated time.
// LESSON=wende TRACE=1 node --test tests/lessons.test.mjs   shows one lesson step by step.
// SWEEP=1 SEED=2 ...   tries eight wind directions with another gust pattern.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createBoat, createWind } from '../site/sim/physics.js';
import { createCoach, resolveStart, mooringLines, norm180, norm360, KN } from '../site/sim/coach.js';

const read = p => JSON.parse(readFileSync(new URL('../site/' + p, import.meta.url)));
const common = read('sim/data/lessons.json'), manoeuvres = read('sim/data/manoeuvres.json');
const harbour = read('sim/data/harbour.json'), questions = read('data/questions.json'), boats = read('sim/data/boats.json');
const DT = 1 / 20, LIMIT = 1500, RAD = Math.PI / 180;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const official = new Map(questions.questions.map(q => [q.id, q]));

// The same shelving shore as world/land.js close to the harbour, without the terrain files.
const depthAt = (x, z) => {
  const b = harbour.basin;
  if (x > b.x0 - 1.5 && x < b.x1 + 1.5 && z > b.z0 - 1.5 && z <= b.z1) return b.depth;
  const d = z - harbour.shoreZ;
  return d <= 0 ? -1 : 3 * (1 - Math.exp(-d / 9)) + 0.012 * d + Math.max(0, d - 95) * 0.055;
};

function simulate(lesson, wind, stage, seed = 1) {
  const set = boats[lesson.boat], dims = { length: set.length, beam: set.beam };
  const start = resolveStart(lesson, wind, harbour, { stage, dims });
  const steps = lesson.stages ? lesson.stages.find(s => s.id === stage).steps : lesson.steps;
  const one = { ...lesson, ...(lesson.stages ? { stages: lesson.stages.filter(s => s.id === stage) } : {}) };
  const coach = createCoach({ lesson: one, manoeuvres, questions, common, harbour, start, stage, dims, seed });
  const air = createWind({ ...start.wind, seed });
  const launch = (at, controls) => { boat = createBoat(set, at); Object.assign(boat.controls, controls); c = boat.controls; s = boat.state; };
  let boat, c, s; launch(start, start.controls);
  const flags = structuredClone(start.flags);
  const dock = start.targets.dock || { ...harbour.berths.home, heading: 0 };
  let t = 0, mob = null, lines = null, bot = {}, stepId = null, since = 0, wait = 0, retries = 0, engineI = 0, hdgI = 0;
  let feel = 1, told = 0; // the helmsman learns from what the coach explains
  const visits = {}, moored = () => {
    if (!flags.lines.bow && !flags.lines.stern) { lines = null; return []; }
    lines ??= mooringLines(s, harbour, dims);
    return lines.filter(l => flags.lines[l.flag]);
  };

  // ---------------------------------------------- hands of the helmsman
  const heading = (h, gain = 0.035) => {
    const e = norm180(h - s.heading); hdgI = clamp(hdgI + e * DT * 0.002, -0.4, 0.4); if (Math.abs(e) > 25) hdgI = 0;
    const back = s.speed < -0.05 ? -1 : 1;
    c.rudder = clamp(back * (e * gain - s.yawRate * 0.03 + hdgI), -1, 1);
  };
  const side = () => (s.twa >= 0 ? 1 : -1);
  const sail = (angle, sd = side()) => heading(s.twd - sd * angle); // angle to the true wind, sd = side of the wind
  const throttle = kn => {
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
    luven: () => sail(48), 'am-wind': () => sail(48), fahrt: () => sail(lesson.id === 'wende' || lesson.id === 'kaltstart' ? 49 : 85), 'fahrt-2': () => sail(49), 'erster-schlag': () => sail(47),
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
    lee: () => { const p = lesson.start?.at === 'buoy:A' && lesson.id === 'aufschiesser' ? harbour.buoys[0] : null; goto(downwindOf(p ? { x: p.at[0], z: p.at[1] } : mob || dock, lesson.boat === 'yacht' ? 24 : 13 + (visits.lee % 3) * 2)); },
    ran: () => (lesson.id === 'mob-motor' ? ranEngine() : ranSail()),
    drehen: () => sail(50, -bot.first), ruhe: () => { c.rudder = side() * (s.speed > -0.05 ? 0.9 : -0.3); },
    'bug-dreht': () => { c.rudder = s.speed < -0.05 ? side() * 0.8 : 0; },
    abstand: () => { if (lesson.id === 'mob-motor') { const p = downwindOf(mob, 38); heading(to(p)); throttle(3); } else sail(130); },
    // engine
    voraus: () => { heading(bot.h0); throttle(3.2); }, 'voraus-2': () => { heading(bot.h0); throttle(3.2); }, auskuppeln: () => { c.rudder = 0; coast(); },
    aufstoppen: () => { c.rudder = 0; c.throttle = -0.4; }, radeffekt: () => { c.rudder = 0; c.throttle = -0.7; },
    wenden2: () => {}, frei: () => { const turn = Math.abs(s.x - (stage ? 30 : 140)) < 4.2 ? 8 : 25; heading(stage ? 180 + turn : dock.heading + (dock.heading ? -1 : 1) * dock.side * turn); throttle(1.6); },
    'zur-ausfahrt': () => { heading(to(s.z < -27 ? { x: 14, z: -24 } : { x: 0, z: -14 })); throttle(2.5); },
    hinaus: () => { heading(to(s.z < -9 && Math.abs(s.x) > 2.5 ? { x: 0, z: -10 } : { x: 0, z: 45 })); throttle(2.6); },
    'in-den-wind': () => { if (mob) { heading(to(mob)); throttle(2); } else { heading(s.twd); throttle(1.6); } },
    'gross-oben': () => { heading(s.twd); throttle(1.6); }, unten: () => { heading(s.twd); throttle(1.6); },
    einlaufen: () => { heading(to(s.z > 22 && Math.abs(s.x) > 3 ? { x: 0, z: 22 } : { x: 0, z: -22 })); throttle(s.z > 45 ? 4 : 2.4); },
    anfahren: () => approach(), laengsseits: () => alongside(dock),
    'kurs-150': () => { heading(150); throttle(3.2); }, 'kurs-210': () => { heading(210); throttle(3.2); }, marke: () => { heading(to({ x: -170, z: 430 })); throttle(3.2); },
  };
  function approach() {
    if (stage) { // home berth: round the head of the jetty first
      if (s.z > -26) { heading(to({ x: 21, z: -30 })); throttle(2); return; }
    }
    alongside(dock);
  }
  const trimmed = on => { c.main += clamp((on ? s.mainIdeal : 1) - c.main, -DT * 0.5, DT); c.jib += clamp((on ? s.jibIdeal : 1) - c.jib, -DT * 0.5, DT); };
  function ranSail() { // sail up until the way left fits the speed, then free the sheets and shoot up
    const p = lesson.id === 'aufschiesser' ? { x: 0, z: 260 } : lesson.id === 'anlegen-segel' ? dock : mob, d = far(p), kn = s.speed * KN;
    const rel = Math.abs(norm180(s.twd - to(p))), quay = p === dock, run = lesson.boat === 'yacht' ? 5 : quay ? 2.9 : 2.7, gap = Math.abs(s.x - 140) - 1.5;
    c.autoTrim = false;
    if (quay && !dock.bowIn ? gap < 5.5 * feel : d < run * kn * feel) bot.shoot = true;
    if (kn < 0.8 && d > 6 && rel > 46) bot.shoot = false;
    if (bot.shoot) { heading(quay && !dock.bowIn ? s.twd : to(p), 0.05); trimmed(false); } else { goto(p); trimmed(!quay || kn < 2.4); }
  }
  function ranEngine() {
    heading(to(mob)); const d = far(mob);
    if (d < 13 || bot.cut) { bot.cut = s.speed * KN > 0.35 || d < 7; coast(); } else throttle(clamp(d * 0.09, 1.7, 2.6));
  }
  const pickCommand = def => {
    if (typeof def.want === 'string') return def.want;
    const ahead = Math.abs(s.twa) < 90;
    return { 'erste-leine': ahead ? 'achterleine-los' : 'vorleine-los', 'zweite-leine': flags.lines.bow ? 'vorleine-los' : 'achterleine-los', 'erste-fest': ahead ? 'vorleine-fest' : 'achterleine-fest', 'zweite-fest': flags.lines.bow ? 'achterleine-fest' : 'vorleine-fest' }[def.id];
  };

  const trace = [];
  while (t < LIMIT) {
    const v = coach.view;
    if (v.finished) break;
    if (v.step && v.step.id !== stepId) {
      if (process.env.TRACE) trace.push(`${t.toFixed(1).padStart(6)} ${v.step.id.padEnd(24)} x ${s.x.toFixed(0)} z ${s.z.toFixed(0)} hdg ${s.heading.toFixed(0)} twa ${(s.twa ?? 0).toFixed(0)} kn ${(s.speed * KN).toFixed(1)} main ${c.main.toFixed(2)}`);
      stepId = v.step.id; since = t; wait = 0; visits[stepId] = (visits[stepId] || 0) + 1;
      const keep = { first: bot.first, job: bot.job, h0: bot.h0 ?? s.heading }; bot = keep;
      const def = steps.find(o => o.id === stepId);
      if (def.remember || stepId === 'wenden' && lesson.id === 'kreuzen') bot.first = side() * (stepId === 'wenden' ? -1 : 1);
    }
    if (v.mistakes.length > told) { told = v.mistakes.length; feel = clamp(feel * (/zu schnell/.test(v.mistakes.at(-1).de) ? 1.2 : /stehen geblieben|Das Boot steht/.test(v.mistakes.at(-1).de) ? 0.88 : 1), 0.5, 2); }
    if (v.needRetry || t - since > 240) { since = t; coach.retry(); }
    if (v.step) {
      const def = steps.find(o => o.id === stepId), base = stepId.replace(/^(zweite|h)-/, '');
      wait += DT;
      if (def.kind === 'command' && wait > 1) { wait = 0; coach.command(pickCommand(def)); }
      if (def.kind === 'checklist' && wait > 0.8) { wait = 0; const next = v.actions.find(a => !a.done && !(def.items.find(i => i.id === a.id).after || []).some(id => !v.actions.find(o => o.id === id).done)); if (next) coach.action(next.id); }
      if (def.kind === 'info' && wait > 1) coach.action('continue');
      if (def.kind === 'question' && wait > 0.5) { if (v.question.chosen == null) coach.answer(v.question.a.findIndex(a => a === official.get(v.question.id).a[0])); else coach.action('continue'); }
      if (def.kind === 'state') {
        if (lesson.id === 'fahren-stoppen' && base === 'wenden') { c.rudder = 1; c.throttle = Math.floor((t - since) / 7) % 2 ? -0.6 : 0.6; if (c.throttle < 0) c.rudder = 0; bot.job = null; } else {
          assert.ok(jobs[base], `no helmsman job for ${lesson.id}/${base}`); bot.job = jobs[base];
        }
      }
      if (base === 'bergen') bot.job = null;
      if (bot.job) bot.job(); else if (!s.held && lesson.boat === 'yacht' && s.mainHoist < 0.1 && c.engine) { c.rudder = 0; if (def.kind !== 'state') coast(); } else if (s.mainHoist > 0.5 && def.kind !== 'state') { bot.keep ??= Math.max(45, Math.abs(s.twa)); if (lesson.id !== 'im-wind-stecken') sail(Math.min(bot.keep, 150)); }
      // while talking to the crew at the jetty or beside the person: hold still
      if (def.kind !== 'state' && ['laengsseits', 'ran', 'frei'].some(id => bot.job === jobs[id])) {
        if (lesson.boat === 'yacht' && c.engine && flags.lines.bow === false && bot.job === jobs.laengsseits) alongside(dock); else { coast(); c.rudder = 0; }
      }
    }
    for (const e of coach.effects()) {
      if (e.type === 'set') Object.assign(c, e.controls);
      if (e.type === 'flags') { const { lines: l, ...rest } = e.flags; Object.assign(flags, rest); Object.assign(flags.lines, l); }
      if (e.type === 'place') { launch(e, e.controls); Object.assign(flags, structuredClone(e.flags)); lines = null; bot = {}; retries++; }
      if (e.type === 'mob') mob = e.clear ? null : { x: e.x, z: e.z };
    }
    boat.step(DT, { t, wind: air, current: { x: 0, z: 0 }, depthAt, walls: harbour.walls, lines: moored(), fenders: flags.fenders });
    t += DT;
    coach.update(DT, { t, state: s, controls: c, events: boat.takeEvents(), world: { mob }, flags });
    assert.ok(Number.isFinite(s.x + s.z + s.heading + s.speed), 'physics gave NaN');
  }
  const v = coach.view;
  return { finished: v.finished, t, mistakes: v.mistakes.map(m => m.de), trace, stuck: v.step?.id, retries, s, reach: Math.hypot(s.x, s.z) };
}

const cases = [];
for (const l of common.lessons) {
  const base = l.wind.dir, speed = l.wind.speed / KN, gust = l.wind.gust / KN;
  const dirs = l.id === 'kaltstart' ? [base, 200] : /^an|^ab/.test(l.id) && l.id !== 'anluven-abfallen' ? [base, 200, 95, 290] : [base, base + 130];
  for (const st of l.stages || [{}]) for (const dir of dirs) cases.push({ l, stage: st.id, wind: { dir: norm360(dir), speed, gust } });
}
if (process.env.SWEEP) { // many winds and gust patterns, for tuning
  cases.length = 0;
  for (const l of common.lessons) for (const st of l.stages || [{}]) for (let dir = 0; dir < 360; dir += 45) cases.push({ l, stage: st.id, wind: { dir, speed: l.wind.speed / KN, gust: l.wind.gust / KN } });
}
const seed = +(process.env.SEED || 1);
const only = process.env.LESSON;
for (const { l, stage, wind } of cases) {
  const name = l.id + (stage ? '/' + stage : '');
  if (only && !name.startsWith(only)) continue;
  test(`${name}, wind from ${wind.dir}`, () => {
    const r = simulate(l, wind, stage, seed);
    if (process.env.TRACE) console.log(r.trace.join('\n'));
    console.log(`${name.padEnd(26)} wind ${String(wind.dir).padStart(3)}  ${r.finished ? 'done' : 'STUCK at ' + r.stuck}  ${Math.round(r.t)} s  retries: ${r.retries}  explained mistakes: ${r.mistakes.length}${r.mistakes.length ? '  (' + [...new Set(r.mistakes.map(m => m.slice(0, 40)))].join(' / ') + ')' : ''}`);
    assert.ok(r.finished, `${name} stuck at ${r.stuck} after ${Math.round(r.t)} s`);
  });
}
