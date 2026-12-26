// Everything drawn over the water: coach, commands, questions, wind dial, sheets, engine, chart.
import { el, fill, svg } from './dom.js';
import { lang, turkish, tx, say } from './lang.js';
import { KN, bft, rose } from './weather.js';

const RAD = Math.PI / 180;
const COURSE = { 'im-wind': tx('Im Wind', 'Head to wind (Im Wind)'), 'am-wind': tx('Am Wind', 'Close-hauled (Am Wind)'), halbwind: tx('Halber Wind', 'Beam reach (Halber Wind)'), raumschots: tx('Raumschots', 'Broad reach (Raumschots)'), 'vorm-wind': tx('Vor dem Wind', 'Running (Vor dem Wind)') };
const TRIM = { flapping: tx('killt: dichter holen', 'flapping: pull in'), ease: tx('zu dicht: fieren', 'too tight: let out'), good: tx('steht gut', 'well set'), 'sheet-in': tx('zu offen: dichter holen', 'too far out: pull in'), stalled: tx('viel zu dicht: fieren', 'far too tight: let out'), backed: tx('steht back', 'aback'), down: tx('geborgen', 'lowered') };
const EVENTS = { impact: e => e.speed > .25 && tx(`Berührt mit ${(e.speed * KN).toFixed(1)} kn.`, `Contact at ${(e.speed * KN).toFixed(1)} kn.`), aground: () => tx('Aufgelaufen: Hier ist es zu flach.', 'Aground: too shallow here.'), capsize: () => tx('Gekentert!', 'Capsized!'), righted: () => tx('Das Boot steht wieder.', 'The boat is upright again.') };

export function createHud(root, D, api) {
  const btn = (label, fn, cls = '', key) => el('button', { class: cls, onclick: () => { fn(); hud.refresh(); }, title: key ? `${label} (${key})` : null }, label);
  const coach = el('section', { class: 'coach glass', 'aria-label': 'Coach' }), orders = el('div', { class: 'orders', role: 'group' }), speech = el('div', { class: 'speech', 'aria-live': 'polite' }), modal = el('div', { class: 'modal', hidden: true });
  const dial = el('canvas', { class: 'dial', width: 360, height: 360, role: 'img', 'aria-label': tx('Windanzeige', 'Wind dial') }), chart = el('canvas', { class: 'chart', width: 440, height: 440, hidden: true, role: 'img', 'aria-label': tx('Karte', 'Chart') });
  const num = el('div', { class: 'num' }), cue = el('section', { class: 'cue', 'aria-live': 'polite' }), bar2 = el('div', { class: 'time' }, el('i')), doingP = el('p', { class: 'doing' }), showB = btn('', () => api.show(), 'showb', 'G'), pauseB = btn('', () => api.pause(), '', 'P'), rateB = btn('', () => api.rate(), '', 'Z');
  const bar = el('nav', { class: 'bar', 'aria-label': tx('Simulator', 'Simulator') }, btn(tx('Beenden', 'Leave'), () => api.quit()), showB, pauseB, rateB, btn(tx('Kamera', 'Camera'), () => api.camera(), '', 'V'), btn('Wind', () => api.wind(), 'windb', 'X'), btn(tx('Ton', 'Sound'), () => api.mute(), 'soundb', 'N'), btn(tx('Karte', 'Chart'), () => hud.map(), '', 'M'), btn('Coach', () => api.coach(), 'coachb', 'C'), btn(tx('Hilfe', 'Help'), () => hud.help(), '', 'H'));
  const slider = (label, k, lo, hi, key) => { const input = el('input', { type: 'range', min: 0, max: 100, 'aria-label': label, oninput: e => api.sheet(k, e.target.value / 100) }), mark = el('i'), state = el('em'); return { k, input, mark, state, node: el('div', { class: 'sheet' }, el('div', { class: 'cap' }, el('strong', {}, label), state), el('div', { class: 'track' }, input, mark), el('div', { class: 'ends' }, el('span', {}, lo), el('kbd', {}, key), el('span', {}, hi))) }; };
  const sheets = [slider(tx('Großschot', 'Mainsheet'), 'main', tx('dicht', 'in'), tx('auf', 'out'), 'W S'), slider(tx('Fockschot', 'Jib sheet'), 'jib', tx('dicht', 'in'), tx('auf', 'out'), 'R F')];
  const helm = el('input', { type: 'range', class: 'helm', min: -100, max: 100, value: 0, 'aria-label': tx('Steuern', 'Steer'), oninput: e => api.helm(e.target.value / 100) }); for (const n of ['pointerup', 'pointercancel', 'change', 'blur']) helm.addEventListener(n, () => { helm.value = 0; api.helm(null); });
  const gas = el('input', { type: 'range', min: -100, max: 100, step: 5, 'aria-label': tx('Gas', 'Throttle'), oninput: e => api.throttle(e.target.value / 100) }), gasText = el('em'), engine = el('div', { class: 'sheet', hidden: true }, el('div', { class: 'cap' }, el('strong', {}, tx('Gas', 'Throttle')), gasText), gas, el('div', { class: 'ends' }, el('span', {}, tx('zurück', 'astern')), el('kbd', {}, 'Q E'), el('span', {}, tx('voraus', 'ahead'))));
  const tog = (label, fn, on) => { const b = btn(label, fn); b.isOn = on; return b; };
  const c = () => api.run.boat.controls, f = () => api.run.flags;
  const toggles = [tog(tx('Trimm automatisch', 'Automatic trim'), () => api.auto(), () => c().autoTrim), tog(tx('Fock back', 'Back the jib'), () => api.back(), () => c().jibSide !== 'auto'), tog(tx('Großsegel', 'Mainsail'), () => api.hoist('mainHoist'), () => c().mainHoist > .5), tog(tx('Fock', 'Jib'), () => api.hoist('jibHoist'), () => c().jibHoist > .5), tog(tx('Reff', 'Reef'), () => api.reef(), () => c().reef > 0), tog(tx('Schwert', 'Centreboard'), () => api.board(), () => c().board > .5), tog('Motor', () => api.engine(), () => c().engine), tog('Fender', () => api.fenders(), () => f().fenders), tog(tx('Leinen fest', 'Made fast'), () => { if (!api.lines()) flash(tx('Dafür musst du langsam und dicht am Steg sein.', 'For that you must be slow and close to the jetty.')); }, () => f().lines.bow || f().lines.stern)];
  const boat = el('details', { class: 'more' }, el('summary', {}, tx('Boot bedienen', 'Work the boat')), el('div', { class: 'togs' }, toggles)), rightB = btn(tx('Boot aufrichten', 'Right the boat'), () => api.right(), 'main');
  const trim = el('section', { class: 'trim glass', 'aria-label': tx('Segel und Motor', 'Sails and engine') }, sheets.map(s => s.node), engine, boat);
  const lean = svg('<path class="sea" d="M-46 14H46"/><path class="up" d="M0 -40V-46M-20 -34.6L-23 -39.8M20 -34.6L23 -39.8M-34.6 -20L-39.8 -23M34.6 -20L39.8 -23"/><g><path class="sail" d="M0 6V-38"/><path class="hull" d="M-19 5H19C18 16 10 21 0 21S-18 16 -19 5Z"/><path class="keel" d="M0 21V38"/></g>', { viewBox: '-48 -48 96 90', 'aria-hidden': 'true' }), leanN = el('strong'), heel = el('div', { class: 'heel' }, lean, el('div', {}, leanN, el('span', {}, tx('Krängung', 'Heel'))));
  const now = el('div', { class: 'now' }, cue, orders, speech); root.append(bar, coach, chart, el('div', { class: 'left' }, dial, num, heel), trim, now, el('div', { class: 'mid' }, rightB, helm), modal);
  const isText = o => [el('span', {}, say(o)), turkish && o.tr ? el('span', { class: 'tr', lang: 'tr' }, o.tr) : null];

  let sig = '', logSeen = 0, timer = 0, orderSig = '', qSig = '', cueSig = '', cueStep = '', fresh = 0, shownIntro = false;
  function flash(text, who) { fill(speech, el('p', { class: 'glass' }, who && el('b', {}, who + ': '), text)); clearTimeout(timer); timer = setTimeout(() => speech.replaceChildren(), 4500); }
  const seg = s => s.map(x => typeof x === 'string' ? x : el('img', { src: '/' + x.img, alt: 'Signal' }));

  const steer = () => { // what the coach's hands are doing, in words
    const r = api.run, k = r.boat.controls, now = performance.now(); if (now - doing.at < 500 || r.demo.card) return doing.text; const dt = (now - doing.at) / 1000 * r.fast, moved = q => dt < 2 ? (k[q] - doing[q]) / dt : 0, main = moved('main'), jib = moved('jib');
    const gas = k.engine ? k.throttle > .04 ? tx('Gas voraus', 'throttle ahead') : k.throttle < -.04 ? tx('Gas zurück', 'throttle astern') : tx('ausgekuppelt', 'in neutral') : null;
    const sheet = (v, name) => Math.abs(v) > .05 && name + (v > 0 ? tx(' fieren', ' out') : tx(' dichter', ' in'));
    const text = [k.rudder > .14 ? tx('Pinne nach links', 'Tiller to the left') : k.rudder < -.14 ? tx('Pinne nach rechts', 'Tiller to the right') : tx('Pinne mittschiffs', 'Tiller amidships'), k.mainHoist > .5 && sheet(main, tx('Großschot', 'mainsheet')), k.jibHoist > .5 && sheet(jib, tx('Fockschot', 'jib sheet')), gas].filter(Boolean).join(' · ');
    Object.assign(doing, { at: now, main: k.main, jib: k.jib, text }); return text;
  }, doing = { at: 0, main: 0, jib: 0, text: '' };

  function drawCoach(v) {
    const key = JSON.stringify([v.steps.map(s => [s.id, s.status]), v.stage?.id]); if (key === sig) return; sig = key;
    const at = v.steps.findIndex(s => s.status === 'active');
    fill(coach, el('h2', {}, say(v.title), v.stage && el('small', {}, `${v.stage.index + 1}/${v.stage.count} ${say(v.stage.title)}`)),
      el('ol', {}, v.steps.map((s, i) => ({ s, i })).filter(({ i }) => i >= at - 1 && i <= at + 3 || at < 0 && i > v.steps.length - 4).map(({ s }) => el('li', { class: s.status }, isText(s.text)))));
  }
  /** The middle of the screen: what comes now. A new step appears large in the middle; while you sail it moves up. */
  function drawCue(v) {
    const r = api.run, s = v.step, demo = r.demo, card = demo?.card, on = r.coachOn || demo, free = r.lesson.id === 'frei', show = s && !r.intro && s.kind !== 'question' && !(free && !v.hint); cue.hidden = !show; if (!show) { cueSig = ''; return; }
    if (cueStep !== s.id + v.stage?.id + !!demo) { cueStep = s.id + v.stage?.id + !!demo; fresh = performance.now(); }
    const still = card || (s.kind !== 'state' && !(demo && s.kind === 'command')), mid = still || !demo && !free && performance.now() - fresh < 2600, at = v.steps.findIndex(x => x.status === 'active');
    now.classList.toggle('centre', !!mid);
    const act = v.actions.length ? v.actions : null, prog = Math.round((v.steps[at]?.progress || 0) * 20) / 20, hint = !demo && on && v.hint, order = demo && s.command;
    const key = JSON.stringify([cueStep, !!card, prog, hint, act, v.needRetry, on]);
    if (key !== cueSig) {
      cueSig = key;
      fill(cue, !free && el('p', { class: 'eye' }, demo ? s.kind === 'command' ? tx('Der Coach gibt das Kommando', 'The coach gives the command') : tx('Der Coach zeigt es', 'The coach shows it') : s.kind === 'command' ? tx('Dein Kommando', 'Your command') : tx('Jetzt du', 'Your turn'), ` · ${tx('Schritt', 'Step')} ${at + 1} ${tx('von', 'of')} ${v.steps.length}`),
        card?.note && el('p', { class: 'hint' }, isText(card.note)),
        !free && el('h2', {}, order ? isText(order) : isText(s.text)), order && card && el('p', {}, isText(order.meaning)), on && (card || !demo) && s.detail && el('p', {}, isText(s.detail)), card && s.kind !== 'command' && s.how && el('p', {}, isText(s.how)),
        s.scope === 'bodensee' && el('p', { class: 'scope' }, tx('Gilt nur am Bodensee, nicht in der SBF-Prüfung.', 'Lake Constance only, not part of the SBF exam.')),
        hint && el('p', { class: 'hint' }, isText(v.hint)),
        demo && s.kind === 'choice' && el('ul', {}, v.commands.map(o => el('li', {}, isText(o)))),
        s.kind === 'state' && prog > 0 && prog < 1 && el('progress', { max: 1, value: prog }),
        act && !(demo && s.kind === 'info') && el('div', { class: 'acts' }, act.map(a => el('button', { class: s.kind === 'checklist' ? 'check' : 'main', 'aria-pressed': s.kind === 'checklist' ? String(a.done) : null, disabled: a.done || !!demo, onclick: () => api.action(a.id) }, isText(a)))),
        card ? el('div', { class: 'wait' }, bar2, btn(tx('Weiter', 'Go on'), () => api.next(), 'main')) : demo ? doingP
          : v.canRetry && !free && el('div', { class: 'again' }, btn(tx('Zeig es mir', 'Show me'), () => api.show(true)), btn(tx('Noch einmal', 'Try again'), () => api.retry(), v.needRetry ? 'main' : ''), btn(tx('Überspringen', 'Skip'), () => api.skip())));
    }
    if (card) bar2.firstChild.style.width = 100 * (1 - Math.max(0, card.left) / card.all) + '%'; else if (demo) doingP.textContent = steer() + (r.fast > 1 ? tx(' · Zeitraffer', ' · time-lapse') : '');
  }
  function drawIntro(r, v) {
    if (r.intro === shownIntro) return; shownIntro = r.intro; if (!r.intro) { if (modal.kind === 'intro') close(); return; }
    const steps = v.steps, cmds = [...new Set((r.lesson.stages ? r.lesson.stages.find(s => s.id === v.stage.id) : r.lesson).steps.filter(s => s.kind === 'command').flatMap(s => typeof s.want === 'string' ? [s.want] : s.want.map(w => w.id)))].map(id => D.manoeuvres.commands[id]);
    show('intro', el('p', { class: 'src' }, v.stage ? `${say(v.title)} · ${v.stage.index + 1}/${v.stage.count}` : tx(`Lektion mit ${steps.length} Schritten`, `Lesson with ${steps.length} steps`)), el('h2', { class: 'big' }, say(v.stage ? v.stage.title : v.title)), el('p', { class: 'lead' }, isText(v.goal)),
      cmds.length ? [el('h3', {}, tx('Diese Kommandos kommen vor', 'The commands you will use')), el('ol', { class: 'cmds' }, cmds.map(c => el('li', {}, el('strong', {}, isText(c)), el('span', {}, isText(c.meaning)))))] : null,
      el('div', { class: 'row two' }, btn(tx('Coach zeigt es mir', 'Coach shows me'), () => api.show(true), 'main'), btn(tx('Selbst segeln', 'I sail myself'), () => api.sail())),
      el('p', { class: 'src' }, tx('Der Coach segelt die Lektion vor und erklärt jeden Schritt. Du kannst jederzeit übernehmen.', 'The coach sails the lesson and explains every step. You can take over at any time.')));
  }
  function drawOrders(v) {
    const key = JSON.stringify([v.commands, v.step?.id, !!api.run.demo, !!api.run.intro]); if (key === orderSig) return; orderSig = key;
    fill(orders, ...v.commands.length && !api.run.demo && !api.run.intro ? v.commands.map((o, i) => el('button', { onclick: () => api.command(o.id) }, el('kbd', {}, String(i + 1)), el('span', {}, isText(o)))) : []);
  }
  function drawQuestion(v) {
    const q = v.question, key = q ? q.id + q.chosen + (v.step?.kind) : ''; if (key === qSig) return; qSig = key;
    if (!q || v.step?.kind !== 'question') { if (modal.kind === 'q') close(); return; }
    const src = D.questions.questions.find(x => x.id === q.id), en = lang === 'en' && D.en[q.id], order = q.a.map(a => src.a.indexOf(a)), h = D.help[q.id];
    const body = [el('p', { class: 'src' }, tx('Prüfungsfrage zur Situation', 'Exam question for this moment')), el('h2', {}, seg(en ? en.q : q.q)), en && el('p', { lang: 'de', class: 'org' }, seg(q.q)),
      el('div', { class: 'ans' }, q.a.map((a, i) => el('button', { disabled: q.chosen != null, class: q.chosen == null ? '' : i === q.correct ? 'ok' : i === q.chosen ? 'no' : '', onclick: () => api.answer(i) }, seg(en ? en.a[order[i]] : a)))),
      q.chosen != null && el('p', { class: 'why' }, el('b', {}, q.chosen === q.correct ? tx('Richtig. ', 'Right. ') : tx('Die markierte Antwort ist richtig. ', 'The marked answer is right. ')), (h && (lang === 'de' ? h[2] : h[0])) || '', turkish && h && el('span', { class: 'tr', lang: 'tr' }, h[1])),
      el('div', { class: 'row' }, q.chosen != null ? btn(tx('Weiter', 'Continue'), () => api.action('continue'), 'main') : api.run.demo ? btn(tx('Antwort zeigen', 'Show the answer'), () => api.next()) : btn(tx('Überspringen', 'Skip'), () => api.skip())), el('p', { class: 'src' }, tx('Quelle: www.elwis.de, Wortlaut unverändert', 'Source: www.elwis.de. The English is our own translation'))];
    show('q', ...body);
  }
  function show(kind, ...kids) { modal.kind = kind; modal.hidden = false; modal.replaceChildren(el('div', { class: 'card', role: 'dialog', 'aria-modal': 'true', tabindex: -1 }, ...kids)); modal.firstChild.focus({ preventScroll: true }); }
  function close() { modal.hidden = true; modal.kind = null; modal.replaceChildren(); document.getElementById('view').focus({ preventScroll: true }); }

  function drawDial(s) {
    const g = dial.getContext('2d'), R = 150; g.clearRect(0, 0, 360, 360); g.save(); g.translate(180, 180);
    g.fillStyle = 'rgba(6,36,58,.72)'; g.beginPath(); g.arc(0, 0, 176, 0, 7); g.fill();
    const turn = (a, fn) => { g.save(); g.rotate(a * RAD); fn(); g.restore(); };
    turn(s.twa, () => { g.fillStyle = 'rgba(255,145,89,.30)'; g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, R - 8, (-90 - 42) * RAD, (-90 + 42) * RAD); g.fill(); });
    turn(-s.heading, () => { g.strokeStyle = 'rgba(255,255,255,.65)'; g.lineWidth = 3; for (let a = 0; a < 360; a += 15) turn(a, () => { g.beginPath(); g.moveTo(0, -R - 4); g.lineTo(0, -R + (a % 45 ? 4 : 11)); g.stroke(); }); g.fillStyle = '#fff'; g.font = '700 25px Barlow, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; [['N', 0], [tx('O', 'E'), 90], ['S', 180], ['W', 270]].forEach(([t, a]) => turn(a, () => { g.translate(0, -R + 27); g.rotate((s.heading - a) * RAD); g.fillText(t, 0, 0); })); });
    g.strokeStyle = '#fff'; g.lineWidth = 4; g.fillStyle = 'rgba(255,255,255,.14)'; g.beginPath(); g.moveTo(0, -62); g.bezierCurveTo(32, -30, 30, 20, 21, 58); g.lineTo(-21, 58); g.bezierCurveTo(-30, 20, -32, -30, 0, -62); g.fill(); g.stroke();
    const sail = (y, len, ang, up, side) => { if (up < .1) return; g.save(); g.translate(0, y); g.rotate(-ang * RAD); g.strokeStyle = '#ffd3b8'; g.lineWidth = 7; g.lineCap = 'round'; g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(side * len * .2, len * .5, 0, len); g.stroke(); g.restore(); };
    sail(-16, 66, s.boom, s.mainHoist, s.side); sail(-58, 44, s.jib, s.jibHoist, s.side);
    g.save(); g.translate(0, 58); g.rotate(-s.rudderAngle * RAD); g.strokeStyle = '#fff'; g.lineWidth = 6; g.beginPath(); g.moveTo(0, 0); g.lineTo(0, 22); g.stroke(); g.restore();
    const arrow = (a, fill, k) => turn(a, () => { g.fillStyle = fill; g.strokeStyle = '#06243a'; g.lineWidth = 2; g.beginPath(); g.moveTo(0, -R + 56 * k); g.lineTo(-19 * k, -R + 16); g.lineTo(-7 * k, -R + 20); g.lineTo(-7 * k, -R - 20); g.lineTo(7 * k, -R - 20); g.lineTo(7 * k, -R + 20); g.lineTo(19 * k, -R + 16); g.closePath(); g.fill(); g.stroke(); });
    arrow(s.awa, '#fff', .7); arrow(s.twa, '#8fd6ff', 1); g.restore();
  }
  function drawChart(r, s) {
    if (chart.hidden) return; const g = chart.getContext('2d'), o = r.world.overview, S = 440, span = r.zoomMap || 420, k = S / span, x0 = s.x - span / 2, z0 = s.z - span / 2;
    g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#e8f3f9'; g.fillRect(0, 0, S, S); g.setTransform(k, 0, 0, k, -x0 * k, -z0 * k); g.drawImage(o.canvas, o.x0, o.z0, o.x1 - o.x0, o.z1 - o.z0);
    g.lineWidth = 2 / k; g.strokeStyle = '#0b5f96'; g.beginPath(); r.track.forEach((p, i) => i ? g.lineTo(p.x, p.z) : g.moveTo(p.x, p.z)); g.stroke();
    const ship = (x, z, h, l, b, col) => { g.save(); g.translate(x, z); g.rotate(h * RAD); const q = Math.max(1, 17 / k / l); g.scale(q, q); g.fillStyle = col; g.strokeStyle = '#fff'; g.lineWidth = 1.2 / k / q; g.beginPath(); g.moveTo(0, -l / 2); g.quadraticCurveTo(b * .7, 0, b * .4, l / 2); g.lineTo(-b * .4, l / 2); g.quadraticCurveTo(-b * .7, 0, 0, -l / 2); g.fill(); g.stroke(); g.restore(); };
    for (const v of r.traffic.vessels) ship(v.x, v.z, v.heading, v.length, v.beam, '#5b6b75'); const m = r.view?.marker; if (m) { g.strokeStyle = '#d9500f'; g.lineWidth = 3 / k; g.beginPath(); g.arc(m.x, m.z, 9 / k, 0, 7); g.stroke(); } if (r.mob) { g.fillStyle = '#d0201a'; g.beginPath(); g.arc(r.mob.x, r.mob.z, 6 / k, 0, 7); g.fill(); }
    ship(s.x, s.z, s.heading, r.dims.length * 1.6, r.dims.beam * 1.6, '#d9500f');
    g.setTransform(1, 0, 0, 1, 34, 36); g.rotate(s.twd * RAD); g.fillStyle = '#1c7fae'; g.beginPath(); g.moveTo(-5, -24); g.lineTo(5, -24); g.lineTo(5, 4); g.lineTo(13, 4); g.lineTo(0, 24); g.lineTo(-13, 4); g.lineTo(-5, 4); g.fill();
  }

  const hud = {
    get modal() { return ['help', 'end', 'intro'].includes(modal.kind); },
    coachSails() { flash(tx('Der Coach segelt gerade. Mit G übernimmst du.', 'The coach is sailing. Press G to take over.')); },
    open(r) { sig = orderSig = qSig = cueSig = cueStep = ''; shownIntro = false; logSeen = 0; root.hidden = false; close(); speech.replaceChildren(); chart.hidden = innerWidth < 1100; boat.open = false; toggles[5].hidden = r.settings.kind === 'yacht'; },
    close() { close(); root.hidden = true; },
    refresh() { if (api.run?.view) { api.run.view = api.run.coach.view; hud.update(); } },
    update() {
      const r = api.run; if (!r?.view) return; const v = r.view, s = r.boat.state, k = r.boat.controls;
      drawIntro(r, v); drawCoach(v); drawCue(v); drawOrders(v); if (!r.intro) drawQuestion(v); drawDial(s); drawChart(r, s);
      fill(num, el('strong', {}, (Math.abs(s.speed) * KN).toFixed(1).replace('.', tx(',', '.')), el('small', {}, ' kn')), el('span', { class: 'course' }, k.engine && s.mainHoist < .1 && s.jibHoist < .1 ? tx('Unter Motor', 'Under engine') : COURSE[s.course]), el('span', {}, tx('Kurs ', 'Heading '), String(Math.round(s.heading) % 360).padStart(3, '0') + '°'), el('span', { class: 'w' }, `Wind ${rose(s.twd)} ${Math.round(s.tws * KN)} kn (${bft(s.tws * KN)} Bft)`), el('span', {}, tx('An Bord ', 'On board '), Math.round(s.aws * KN) + ' kn'));
      lean.querySelector('g').setAttribute('transform', `rotate(${s.heel.toFixed(1)})`); leanN.textContent = Math.round(Math.abs(s.heel)) + '°'; heel.classList.toggle('much', Math.abs(s.heel) > (r.settings.kind === 'yacht' ? 28 : 18));
      for (const o of sheets) { const t = s[o.k + 'Trim'], down = s[o.k + 'Hoist'] < .1; o.node.hidden = down; if (document.activeElement !== o.input || k.autoTrim || r.keys.size) o.input.value = k[o.k] * 100; o.mark.hidden = !r.coachOn; o.mark.style.left = `calc(10px + ${s[o.k + 'Ideal']} * (100% - 20px))`; o.state.textContent = r.coachOn ? TRIM[t] || '' : ''; o.state.className = t === 'good' ? 'good' : ''; }
      engine.hidden = !k.engine; if (document.activeElement !== gas) gas.value = k.throttle * 100; gasText.textContent = !k.throttle ? tx('ausgekuppelt', 'neutral') : `${Math.abs(Math.round(k.throttle * 100))} %`;
      for (const b of toggles) b.setAttribute('aria-pressed', String(!!b.isOn())); toggles[4].textContent = k.reef ? tx(`${k.reef}. Reff`, `Reef ${k.reef}`) : tx('Reff', 'Reef');
      pauseB.textContent = r.paused ? tx('Weiter', 'Resume') : 'Pause'; pauseB.setAttribute('aria-pressed', String(r.paused)); rateB.textContent = `${tx('Tempo', 'Speed')} ×${r.rate}`; bar.querySelector('.windb').setAttribute('aria-pressed', String(r.windView.group.visible)); bar.querySelector('.soundb').setAttribute('aria-pressed', String(api.sound)); bar.querySelector('.coachb').setAttribute('aria-pressed', String(r.coachOn)); rightB.hidden = !s.canRight || !!r.demo; showB.hidden = r.lesson.id === 'frei' || r.intro; showB.textContent = r.demo ? tx('Selbst segeln', 'I sail myself') : tx('Zeig es mir', 'Show me'); showB.setAttribute('aria-pressed', String(!!r.demo)); root.classList.toggle('demo', !!r.demo); root.classList.toggle('paused', r.paused);
      for (const l of v.log.slice(logSeen)) if (l.who !== 'coach') flash(say(l), l.who === 'crew' ? 'Crew' : tx('Du', 'You')); logSeen = v.log.length;
    },
    event(e) { const t = EVENTS[e.type]?.(e); if (t) flash(t); },
    map() { chart.hidden = !chart.hidden; }, pick(i) { orders.querySelectorAll('button')[i]?.click(); },
    escape() { if (modal.kind === 'help') { close(); return true; } return false; },
    finish() {
      const r = api.run; if (r.demo) { show('end', el('h2', { class: 'big' }, tx('So geht es. Jetzt du!', 'That is how it goes. Now you!')), el('p', { class: 'lead' }, isText(r.lesson.goal)), el('div', { class: 'row two' }, btn(tx('Jetzt selbst segeln', 'Sail it myself'), () => api.start({ ...r.o, mode: 'sail' }), 'main'), btn(tx('Noch einmal zeigen', 'Show it again'), () => api.start({ ...r.o, mode: 'show' }))), el('div', { class: 'row' }, btn(tx('Zur Übersicht', 'All lessons'), () => { location.hash === '#/lektionen' ? api.quit() : location.hash = '#/lektionen'; }))); return; }
      const list = [...new Set(r.view.mistakes.map(m => say(m)))], all = D.lessons.lessons, n = all[all.indexOf(r.lesson) + 1];
      show('end', el('h2', {}, tx('Geschafft', 'Done')), el('p', {}, say(r.lesson.goal)), list.length ? [el('h3', {}, tx('Daran kannst du noch arbeiten', 'You can still work on this')), el('ul', {}, list.slice(0, 5).map(t => el('li', {}, t)))] : null,
        el('div', { class: 'row' }, n && !n.stages && btn(tx('Weiter: ', 'Next: ') + say(n.title), () => { location.hash = '#/lektion/' + n.id; }, 'main'), btn(tx('Noch einmal', 'Again'), () => api.again()), btn(tx('Weitersegeln', 'Keep sailing'), () => close()), btn(tx('Zur Übersicht', 'All lessons'), () => { location.hash === '#/lektionen' ? api.quit() : location.hash = '#/lektionen'; })));
    },
    help() {
      if (modal.kind) return; const rows = [['A D', tx('nach links und rechts steuern (auch Pfeiltasten)', 'steer left and right (arrow keys too)')], ['W S', tx('Großschot dichter holen, fieren', 'mainsheet in, out')], ['R F', tx('Fockschot dichter holen, fieren', 'jib sheet in, out')], ['T', tx('Segel automatisch trimmen', 'trim the sails automatically')], ['B', tx('Fock back halten', 'hold the jib aback')], ['I', tx('Motor an und aus', 'engine on and off')], ['Q E', tx('weniger Gas (zurück), mehr Gas (voraus)', 'throttle down (astern), up (ahead)')], ['1–4', tx('Kommando geben', 'give a command')], ['G', tx('Coach zeigt es, oder du übernimmst', 'the coach shows it, or you take over')], ['V', tx('Kamera wechseln: hinten, am Ruder, oben', 'camera: behind, at the helm, above')], ['X', tx('Wind zeigen', 'show the wind')], ['N', tx('Ton an und aus', 'sound on and off')], ['M', tx('Karte', 'chart')], ['Z', tx('schneller laufen lassen', 'run faster')], ['P', 'Pause']];
      show('help', el('h2', {}, tx('Bedienung', 'Controls')), el('p', {}, tx('Hellblaue Streifen zeigen, wohin der Wind weht. Hellblaue Felder auf dem Wasser sind Böen. Im Windkreis zeigt der blaue Pfeil den wahren Wind, der weiße den Wind an Bord. Im orangen Bereich kann kein Boot segeln.', 'Light blue streaks show where the wind is blowing. Light blue patches on the water are gusts. In the dial the blue arrow is the true wind, the white one the wind on board. No boat can sail in the orange sector.')),
        el('dl', {}, rows.map(([k, t]) => [el('dt', {}, el('kbd', {}, k)), el('dd', {}, t)])), el('p', {}, tx('Mit der Maus oder dem Finger drehst du die Ansicht, mit dem Rad oder zwei Fingern zoomst du.', 'Drag with the mouse or a finger to turn the view, use the wheel or two fingers to zoom.')), el('p', { class: 'src' }, api.run.world.attribution), el('div', { class: 'row' }, btn(tx('Schließen', 'Close'), close, 'main')));
    },
  };
  return hud;
}
