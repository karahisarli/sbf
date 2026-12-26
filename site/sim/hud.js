// Everything drawn over the water: coach, commands, questions, wind dial, sheets, engine, chart.
import { el, fill } from './dom.js';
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
  const num = el('div', { class: 'num' }), pauseB = btn('', () => api.pause(), '', 'P'), rateB = btn('', () => api.rate(), '', 'Z');
  const bar = el('nav', { class: 'bar', 'aria-label': tx('Simulator', 'Simulator') }, btn(tx('Beenden', 'Leave'), () => api.quit()), pauseB, rateB, btn(tx('Kamera', 'Camera'), () => api.camera(), '', 'V'), btn('Wind', () => api.wind(), 'windb', 'X'), btn(tx('Ton', 'Sound'), () => api.mute(), 'soundb', 'N'), btn(tx('Karte', 'Chart'), () => hud.map(), '', 'M'), btn('Coach', () => api.coach(), 'coachb', 'C'), btn(tx('Hilfe', 'Help'), () => hud.help(), '', 'H'));
  const slider = (label, k, lo, hi, key) => { const input = el('input', { type: 'range', min: 0, max: 100, 'aria-label': label, oninput: e => api.sheet(k, e.target.value / 100) }), mark = el('i'), state = el('em'); return { k, input, mark, state, node: el('div', { class: 'sheet' }, el('div', { class: 'cap' }, el('strong', {}, label), state), el('div', { class: 'track' }, input, mark), el('div', { class: 'ends' }, el('span', {}, lo), el('kbd', {}, key), el('span', {}, hi))) }; };
  const sheets = [slider(tx('Großschot', 'Mainsheet'), 'main', tx('dicht', 'in'), tx('auf', 'out'), 'W S'), slider(tx('Fockschot', 'Jib sheet'), 'jib', tx('dicht', 'in'), tx('auf', 'out'), 'R F')];
  const helm = el('input', { type: 'range', class: 'helm', min: -100, max: 100, value: 0, 'aria-label': tx('Steuern', 'Steer'), oninput: e => api.helm(e.target.value / 100) }); for (const n of ['pointerup', 'pointercancel', 'change', 'blur']) helm.addEventListener(n, () => { helm.value = 0; api.helm(null); });
  const gas = el('input', { type: 'range', min: -100, max: 100, step: 5, 'aria-label': tx('Gas', 'Throttle'), oninput: e => api.throttle(e.target.value / 100) }), gasText = el('em'), engine = el('div', { class: 'sheet', hidden: true }, el('div', { class: 'cap' }, el('strong', {}, tx('Gas', 'Throttle')), gasText), gas, el('div', { class: 'ends' }, el('span', {}, tx('zurück', 'astern')), el('kbd', {}, 'Q E'), el('span', {}, tx('voraus', 'ahead'))));
  const tog = (label, fn, on) => { const b = btn(label, fn); b.isOn = on; return b; };
  const c = () => api.run.boat.controls, f = () => api.run.flags;
  const toggles = [tog(tx('Trimm automatisch', 'Automatic trim'), () => api.auto(), () => c().autoTrim), tog(tx('Fock back', 'Back the jib'), () => api.back(), () => c().jibSide !== 'auto'), tog(tx('Großsegel', 'Mainsail'), () => api.hoist('mainHoist'), () => c().mainHoist > .5), tog(tx('Fock', 'Jib'), () => api.hoist('jibHoist'), () => c().jibHoist > .5), tog(tx('Reff', 'Reef'), () => api.reef(), () => c().reef > 0), tog(tx('Schwert', 'Centreboard'), () => api.board(), () => c().board > .5), tog('Motor', () => api.engine(), () => c().engine), tog('Fender', () => api.fenders(), () => f().fenders), tog(tx('Leinen fest', 'Made fast'), () => { if (!api.lines()) flash(tx('Dafür musst du langsam und dicht am Steg sein.', 'For that you must be slow and close to the jetty.')); }, () => f().lines.bow || f().lines.stern)];
  const boat = el('details', { class: 'more' }, el('summary', {}, tx('Boot bedienen', 'Work the boat')), el('div', { class: 'togs' }, toggles)), rightB = btn(tx('Boot aufrichten', 'Right the boat'), () => api.right(), 'main');
  const trim = el('section', { class: 'trim glass', 'aria-label': tx('Segel und Motor', 'Sails and engine') }, sheets.map(s => s.node), engine, boat);
  root.append(bar, coach, chart, el('div', { class: 'left' }, dial, num), trim, el('div', { class: 'mid' }, speech, rightB, orders, helm), modal);
  const isText = o => [el('span', {}, say(o)), turkish && o.tr ? el('span', { class: 'tr', lang: 'tr' }, o.tr) : null];

  let sig = '', logSeen = 0, timer = 0, orderSig = '', qSig = '';
  function flash(text, who) { fill(speech, el('p', { class: 'glass' }, who && el('b', {}, who + ': '), text)); clearTimeout(timer); timer = setTimeout(() => speech.replaceChildren(), 4500); }
  const seg = s => s.map(x => typeof x === 'string' ? x : el('img', { src: '/' + x.img, alt: 'Signal' }));

  function drawCoach(v) {
    const on = api.run.coachOn, key = JSON.stringify([on, v.steps.map(s => [s.status, Math.round(s.progress * 20)]), v.step, v.hint, v.actions, v.needRetry, v.stage?.id, v.finished]); if (key === sig) return; sig = key;
    const at = v.steps.findIndex(s => s.status === 'active');
    fill(coach, el('h2', {}, say(v.title), v.stage && el('small', {}, `${v.stage.index + 1}/${v.stage.count} ${say(v.stage.title)}`)),
      el('ol', {}, v.steps.map((s, i) => ({ s, i })).filter(({ i }) => i >= at - 1 && i <= at + 2 || at < 0 && i > v.steps.length - 3).map(({ s }) => el('li', { class: s.status }, isText(s.text), s.status === 'active' && s.progress > 0 && s.progress < 1 && el('progress', { max: 1, value: s.progress })))),
      on && v.step?.detail && el('p', { class: 'detail' }, isText(v.step.detail)), v.step?.scope === 'bodensee' && el('p', { class: 'scope' }, tx('Gilt nur am Bodensee, nicht in der SBF-Prüfung.', 'Lake Constance only, not part of the SBF exam.')),
      on && v.hint && el('p', { class: 'hint' }, isText(v.hint)),
      v.step?.kind !== 'question' && v.actions.length ? el('div', { class: 'acts' }, v.actions.map(a => el('button', { class: v.step?.kind === 'checklist' ? 'check' : 'main', 'aria-pressed': v.step?.kind === 'checklist' ? String(a.done) : null, disabled: a.done, onclick: () => api.action(a.id) }, isText(a)))) : null,
      v.canRetry && api.run.lesson.id !== 'frei' && el('div', { class: 'again' }, btn(tx('Schritt neu versuchen', 'Try this step again'), () => api.retry(), v.needRetry ? 'main' : ''), btn(tx('Überspringen', 'Skip'), () => api.skip())));
  }
  function drawOrders(v) {
    const key = JSON.stringify([v.commands, v.step?.id]); if (key === orderSig) return; orderSig = key;
    fill(orders, ...v.commands.length ? [el('p', {}, v.step.kind === 'choice' ? say(v.step.text) : tx('Dein Kommando:', 'Your command:')), ...v.commands.map((o, i) => el('button', { onclick: () => api.command(o.id) }, el('kbd', {}, String(i + 1)), el('span', {}, isText(o))))] : []);
  }
  function drawQuestion(v) {
    const q = v.question, key = q ? q.id + q.chosen + (v.step?.kind) : ''; if (key === qSig) return; qSig = key;
    if (!q || v.step?.kind !== 'question') { if (modal.kind === 'q') close(); return; }
    const src = D.questions.questions.find(x => x.id === q.id), en = lang === 'en' && D.en[q.id], order = q.a.map(a => src.a.indexOf(a)), h = D.help[q.id];
    const body = [el('p', { class: 'src' }, tx('Prüfungsfrage zur Situation', 'Exam question for this moment')), el('h2', {}, seg(en ? en.q : q.q)), en && el('p', { lang: 'de', class: 'org' }, seg(q.q)),
      el('div', { class: 'ans' }, q.a.map((a, i) => el('button', { disabled: q.chosen != null, class: q.chosen == null ? '' : i === q.correct ? 'ok' : i === q.chosen ? 'no' : '', onclick: () => api.answer(i) }, seg(en ? en.a[order[i]] : a)))),
      q.chosen != null && el('p', { class: 'why' }, el('b', {}, q.chosen === q.correct ? tx('Richtig. ', 'Right. ') : tx('Die markierte Antwort ist richtig. ', 'The marked answer is right. ')), (h && (lang === 'de' ? h[2] : h[0])) || '', turkish && h && el('span', { class: 'tr', lang: 'tr' }, h[1])),
      el('div', { class: 'row' }, q.chosen != null ? btn(tx('Weiter', 'Continue'), () => api.action('continue'), 'main') : btn(tx('Überspringen', 'Skip'), () => api.skip())), el('p', { class: 'src' }, tx('Quelle: www.elwis.de, Wortlaut unverändert', 'Source: www.elwis.de. The English is our own translation'))];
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
    get modal() { return modal.kind === 'help' || modal.kind === 'end'; },
    open(r) { sig = orderSig = qSig = ''; logSeen = 0; root.hidden = false; close(); speech.replaceChildren(); chart.hidden = innerWidth < 1100; boat.open = false; toggles[5].hidden = r.settings.kind === 'yacht'; },
    close() { close(); root.hidden = true; },
    refresh() { if (api.run?.view) { api.run.view = api.run.coach.view; hud.update(); } },
    update() {
      const r = api.run; if (!r?.view) return; const v = r.view, s = r.boat.state, k = r.boat.controls;
      drawCoach(v); drawOrders(v); drawQuestion(v); drawDial(s); drawChart(r, s);
      fill(num, el('strong', {}, (Math.abs(s.speed) * KN).toFixed(1).replace('.', tx(',', '.')), el('small', {}, ' kn')), el('span', { class: 'course' }, k.engine && s.mainHoist < .1 && s.jibHoist < .1 ? tx('Unter Motor', 'Under engine') : COURSE[s.course]), el('span', {}, tx('Kurs ', 'Heading '), String(Math.round(s.heading) % 360).padStart(3, '0') + '°'), el('span', { class: 'w' }, `Wind ${rose(s.twd)} ${Math.round(s.tws * KN)} kn (${bft(s.tws * KN)} Bft)`), el('span', {}, tx('An Bord ', 'On board '), Math.round(s.aws * KN) + ' kn'), Math.abs(s.heel) > 4 && el('span', {}, tx('Lage ', 'Heel '), Math.round(Math.abs(s.heel)) + '°'));
      for (const o of sheets) { const t = s[o.k + 'Trim'], down = s[o.k + 'Hoist'] < .1; o.node.hidden = down; if (document.activeElement !== o.input || k.autoTrim || r.keys.size) o.input.value = k[o.k] * 100; o.mark.hidden = !r.coachOn; o.mark.style.left = `calc(10px + ${s[o.k + 'Ideal']} * (100% - 20px))`; o.state.textContent = r.coachOn ? TRIM[t] || '' : ''; o.state.className = t === 'good' ? 'good' : ''; }
      engine.hidden = !k.engine; if (document.activeElement !== gas) gas.value = k.throttle * 100; gasText.textContent = !k.throttle ? tx('ausgekuppelt', 'neutral') : `${Math.abs(Math.round(k.throttle * 100))} %`;
      for (const b of toggles) b.setAttribute('aria-pressed', String(!!b.isOn())); toggles[4].textContent = k.reef ? tx(`${k.reef}. Reff`, `Reef ${k.reef}`) : tx('Reff', 'Reef');
      pauseB.textContent = r.paused ? tx('Weiter', 'Resume') : 'Pause'; pauseB.setAttribute('aria-pressed', String(r.paused)); rateB.textContent = `${tx('Tempo', 'Speed')} ×${r.rate}`; bar.querySelector('.windb').setAttribute('aria-pressed', String(r.windView.group.visible)); bar.querySelector('.soundb').setAttribute('aria-pressed', String(api.sound)); bar.querySelector('.coachb').setAttribute('aria-pressed', String(r.coachOn)); rightB.hidden = !s.canRight; root.classList.toggle('paused', r.paused);
      for (const l of v.log.slice(logSeen)) if (l.who !== 'coach') flash(say(l), l.who === 'crew' ? 'Crew' : tx('Du', 'You')); logSeen = v.log.length;
    },
    event(e) { const t = EVENTS[e.type]?.(e); if (t) flash(t); },
    map() { chart.hidden = !chart.hidden; }, pick(i) { orders.querySelectorAll('button')[i]?.click(); },
    escape() { if (modal.kind === 'help') { close(); return true; } return false; },
    finish() {
      const r = api.run, list = [...new Set(r.view.mistakes.map(m => say(m)))], all = D.lessons.lessons, n = all[all.indexOf(r.lesson) + 1];
      show('end', el('h2', {}, tx('Geschafft', 'Done')), el('p', {}, say(r.lesson.goal)), list.length ? [el('h3', {}, tx('Daran kannst du noch arbeiten', 'You can still work on this')), el('ul', {}, list.slice(0, 5).map(t => el('li', {}, t)))] : null,
        el('div', { class: 'row' }, n && !n.stages && btn(tx('Weiter: ', 'Next: ') + say(n.title), () => { location.hash = '#/lektion/' + n.id; }, 'main'), btn(tx('Noch einmal', 'Again'), () => api.again()), btn(tx('Weitersegeln', 'Keep sailing'), () => close()), btn(tx('Zur Übersicht', 'All lessons'), () => { location.hash === '#/lektionen' ? api.quit() : location.hash = '#/lektionen'; })));
    },
    help() {
      if (modal.kind) return; const rows = [['A D', tx('nach links und rechts steuern (auch Pfeiltasten)', 'steer left and right (arrow keys too)')], ['W S', tx('Großschot dichter holen, fieren', 'mainsheet in, out')], ['R F', tx('Fockschot dichter holen, fieren', 'jib sheet in, out')], ['T', tx('Segel automatisch trimmen', 'trim the sails automatically')], ['B', tx('Fock back halten', 'hold the jib aback')], ['I', tx('Motor an und aus', 'engine on and off')], ['Q E', tx('weniger Gas (zurück), mehr Gas (voraus)', 'throttle down (astern), up (ahead)')], ['1–4', tx('Kommando geben', 'give a command')], ['V', tx('Kamera wechseln: hinten, am Ruder, oben', 'camera: behind, at the helm, above')], ['X', tx('Wind zeigen', 'show the wind')], ['N', tx('Ton an und aus', 'sound on and off')], ['M', tx('Karte', 'chart')], ['Z', tx('schneller laufen lassen', 'run faster')], ['P', 'Pause']];
      show('help', el('h2', {}, tx('Bedienung', 'Controls')), el('p', {}, tx('Hellblaue Streifen zeigen, wohin der Wind weht. Hellblaue Felder auf dem Wasser sind Böen. Im Windkreis zeigt der blaue Pfeil den wahren Wind, der weiße den Wind an Bord. Im orangen Bereich kann kein Boot segeln.', 'Light blue streaks show where the wind is blowing. Light blue patches on the water are gusts. In the dial the blue arrow is the true wind, the white one the wind on board. No boat can sail in the orange sector.')),
        el('dl', {}, rows.map(([k, t]) => [el('dt', {}, el('kbd', {}, k)), el('dd', {}, t)])), el('p', {}, tx('Mit der Maus oder dem Finger drehst du die Ansicht, mit dem Rad oder zwei Fingern zoomst du.', 'Drag with the mouse or a finger to turn the view, use the wheel or two fingers to zoom.')), el('p', { class: 'src' }, api.run.world.attribution), el('div', { class: 'row' }, btn(tx('Schließen', 'Close'), close, 'main')));
    },
  };
  return hud;
}
