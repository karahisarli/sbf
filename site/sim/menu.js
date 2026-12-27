// The page before sailing: choose lesson, port, boat and wind.
import { el, svg, fill } from './dom.js';
import { lang, turkish, home, tx, say } from './lang.js';
import { portsFor } from './coach.js';
import { liveWeather, warningFor, bft, rose } from './weather.js';

const LAKE = 'M518 303L527 312L536 330L507 328L499 330L497 334L493 347L490 351L485 352L471 351L467 348L466 340L462 338L457 340L448 348L444 351L434 351L424 348L415 344L407 338L383 357L367 362L305 307L302 306L292 280L290 276L284 269L173 203L157 179L173 178L172 168L157 146L152 131L148 117L143 103L134 90L122 82L95 71L83 63L61 39L55 29L82 33L152 84L171 88L176 90L179 99L184 121L187 125L251 168L264 172L293 173L305 175L342 194L363 196L370 200L376 208L379 217L381 227L385 237L396 251L407 257L434 262L462 276L490 296Z'; // Natural Earth, public domain, simplified
const SPOT = { uebung: [416, 262, 'n'], langenargen: [396, 250, 'w'], lindau: [495, 303, 'n'], konstanz: [158, 184, 's'] };
const PRESETS = [[tx('Leicht', 'Light'), 5, 7], [tx('Schön', 'Fair'), 10, 13], [tx('Frisch', 'Fresh'), 16, 21], [tx('Stark', 'Strong'), 21, 28]];

const FIRST = { 'wind-finden': 'wind', 'kurse-zum-wind': 'kurse', segeltrimm: 'trimm', wende: 'wende', halse: 'halse' }; // lessons with a 2D chapter, as in CHAPTERS of site/basics.js

export function createMenu(root, D, start) {
  const ui = { tab: 'lektionen', lesson: D.lessons.lessons[0], stage: null, port: 'uebung', boat: 'jolle', wind: 'lesson', own: { dir: 240, speed: 10, gust: 13 }, live: null, hour: 13, traffic: 1, berth: false, quality: matchMedia('(pointer:coarse)').matches ? 'low' : 'medium' };
  const cold = D.lessons.lessons.find(l => l.stages), lessons = D.lessons.lessons.filter(l => l !== cold), TABS = [['lektionen', tx('Lektionen', 'Lessons')], ['kaltstart', tx('Kaltstart', 'Cold start')], ['frei', tx('Frei segeln', 'Free sailing')]];
  const menu = { back: '#/lektionen' }, note = el('p', { class: 'err', role: 'alert', hidden: true });
  const main = el('main', { class: 'pick' }), side = el('section', { class: 'set', 'aria-label': tx('Hafen, Boot und Wind', 'Port, boat and wind') });
  const path = p => location.pathname.replace(/^\/(en|tr)(?=\/sim)/, '').replace(/^/, p === 'de' ? '' : '/en').replace(/\/+$/, '');
  const other = lang === 'de' ? 'en' : 'de', sw = el('a', { class: 'btn', lang: other, hreflang: other }, lang === 'de' ? 'English' : 'Deutsch');
  const tabs = el('nav', { class: 'tabs', 'aria-label': tx('Im Simulator', 'In the simulator') });
  const areas = el('nav', { class: 'areas', 'aria-label': tx('Bereiche', 'Areas') }, el('a', { href: home + '#/2d' }, tx('Grundlagen', 'Basics'), el('span', { class: 'long' }, ' in 2D')), el('a', { href: '#/lektionen', 'aria-current': 'true' }, 'Simulator'), el('a', { href: home + '#/boat' }, tx('Boote', 'Boats'), el('span', { class: 'long' }, ' in 3D')), el('a', { href: home + '#/learn' }, tx('Fragen', 'Questions'), el('span', { class: 'long' }, tx(' und Lernen', ' and learning')))); // the same menu as in site/index.html
  root.append(el('header', { class: 'top' }, el('a', { class: 'brand', href: home }, svg('<path d="M11 2v15H3z"/><path d="M13 6v11h7z"/><path d="M2 19h20l-3 3H5z"/>', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }), tx('SBF-Training', 'SBF training')), areas, sw),
    el('div', { class: 'cols' }, el('div', {}, tabs, main), side),
    el('footer', {}, tx('Zum Üben, nicht zur Navigation: Tiefen, Tonnen und der Übungshafen sind erfunden. Kommandos und Erklärungen hat noch kein Segellehrer geprüft.', 'For training, not for navigation: depths, buoys and the training harbour are invented. No sailing instructor has checked the commands and explanations yet.'), ' ',
      tx('Karten: ', 'Maps: '), '© OpenStreetMap contributors, Overture Maps Foundation (ODbL). ', tx('Gelände: ', 'Terrain: '), 'Mapzen/Tilezen, Copernicus EU-DEM, DGM Österreich, USGS. ', tx('Wetter: ', 'Weather: '), el('a', { href: 'https://open-meteo.com/' }, 'Open-Meteo.com'), ' (CC BY 4.0).'));

  const toSet = () => { if (matchMedia('(max-width:1000px)').matches) setTimeout(() => side.scrollIntoView({ block: 'start' }), 30); }; // on a phone the choice of port and boat is below the list
  const lesson = () => ui.tab === 'frei' ? D.free : ui.lesson;
  const radio = (name, value, now, set, ...kids) => el('label', { class: 'opt' + (value === now ? ' on' : '') }, el('input', { type: 'radio', name, value, checked: value === now, onchange: () => { set(value); drawSide(); side.querySelector(`input[name="${name}"]:checked`)?.focus(); } }), ...kids);
  const range = (id, label, min, max, get, set, unit) => { const out = el('output', { for: id }, unit(get())); return el('label', { class: 'range', for: id }, el('span', {}, label), el('input', { id, type: 'range', min, max, value: get(), oninput: e => { set(+e.target.value); out.textContent = unit(get()); wind(); } }), out); };

  function drawMain() {
    tabs.replaceChildren(...TABS.map(([id, n]) => el('a', { href: '#/' + id, 'aria-current': ui.tab === id ? 'page' : null }, n)));
    if (ui.tab === 'lektionen') fill(main, el('h1', {}, tx('Segeln lernen am Bodensee', 'Learn to sail on Lake Constance')), el('p', { class: 'lead' }, tx('Wähle eine Lektion. Ohne Uhr, ohne Punkte: Der Coach erklärt jeden Schritt.', 'Pick a lesson. No clock, no score: the coach explains every step.')),
      ...D.lessons.groups.filter(g => g.id !== cold.group).map(g => el('section', {}, el('h2', {}, say(g)), el('ol', { class: 'lessons' }, lessons.filter(l => l.group === g.id).map(l => el('li', {}, el('button', { 'aria-pressed': String(l === ui.lesson), onclick: () => { location.hash = '#/lektion/' + l.id; toSet(); } }, el('b', {}, String(l.order)), el('span', {}, el('strong', {}, say(l.title)), el('small', {}, say(l.goal)), turkish && el('small', { lang: 'tr' }, l.title.tr)))))))));
    else if (ui.tab === 'kaltstart') fill(main, el('h1', {}, say(cold.title)), el('p', { class: 'lead' }, say(cold.goal), ' ', tx('Beginne von vorn oder übe einen Abschnitt für sich.', 'Start from the beginning or practise one stage on its own.')),
      el('ol', { class: 'lessons stages' }, cold.stages.map((s, i) => el('li', {}, el('button', { 'aria-pressed': String((ui.stage || cold.stages[0].id) === s.id), onclick: () => { ui.stage = s.id; draw(); toSet(); } }, el('b', {}, String(i + 1)), el('span', {}, el('strong', {}, say(s.title)), el('small', {}, tx(`${s.steps.length} Schritte`, `${s.steps.length} steps`))))))));
    else fill(main, el('h1', {}, tx('Frei segeln', 'Free sailing')), el('p', { class: 'lead' }, say(D.free.goal)),
      el('section', {}, el('h2', {}, tx('Start', 'Start')), el('div', { class: 'opts' }, [[false, tx('Auf dem Wasser, Segel oben', 'On the water, sails up')], [true, tx('Fest am Steg', 'Moored at the jetty')]].map(([v, n]) => el('button', { 'aria-pressed': String(ui.berth === v), onclick: () => { ui.berth = v; draw(); } }, n)))),
      el('section', {}, el('h2', {}, tx('Andere Boote', 'Other boats')), el('div', { class: 'opts' }, [tx('Keine', 'None'), tx('Wenige', 'A few'), tx('Normal', 'Normal'), tx('Sommersonntag', 'Summer Sunday')].map((n, i) => el('button', { 'aria-pressed': String(ui.traffic === i), onclick: () => { ui.traffic = i; draw(); } }, n)))));
  }

  let arrow, dialText;
  const now = () => ui.wind === 'own' ? ui.own : ui.wind === 'live' && ui.live && !ui.live.error ? ui.live : lesson().wind;
  function wind() { const w = now(); arrow.setAttribute('transform', `translate(118 285) rotate(${w.dir})`); dialText.textContent = `${rose(w.dir)} ${Math.round(w.speed)} kn, ${bft(w.speed)} Bft`; for (const b of side.querySelectorAll('[data-preset]')) b.setAttribute('aria-pressed', String(ui.own.speed === +b.dataset.preset)); }
  async function live() {
    const p = D.ports[ui.port], key = ui.port; ui.live = null; drawSide();
    try { const w = await liveWeather(p.lat, p.lon); if (key !== ui.port) return; ui.live = w; ui.hour = Math.round(w.hour); } catch { ui.live = { error: true }; }
    if (ui.wind === 'live') drawSide();
  }
  function drawSide() {
    const l = lesson(), ports = portsFor(l), go = el('button', { class: 'main go', onclick: begin }, ui.tab === 'frei' ? tx('Leinen los', 'Set off') : tx('Starten', 'Start'));
    if (!ports.includes(ui.port)) ui.port = ports[0]; if (!l.boats.includes(ui.boat)) ui.boat = l.boats[0];
    const chart = svg(`<rect x="30" y="8" width="520" height="368" fill="var(--land)"/><path d="${LAKE}" fill="var(--shoal)" stroke="var(--ink)" stroke-width="1.5"/><g font-size="15" fill="var(--soft)"><text x="42" y="146">Überlinger See</text><text x="390" y="180">${tx('Deutschland', 'Germany')}</text><text x="240" y="330">${tx('Schweiz', 'Switzerland')}</text><text x="470" y="371">${tx('Österreich', 'Austria')}</text></g>`, { viewBox: '30 8 520 368', class: 'lake', role: 'img', 'aria-label': tx('Karte vom Bodensee mit den Häfen', 'Map of Lake Constance with the ports') });
    const ns = 'http://www.w3.org/2000/svg', mk = (t, a, txt) => { const e = document.createElementNS(ns, t); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); if (txt) e.textContent = txt; return e; };
    for (const [id, [x, y, where]] of Object.entries(SPOT)) { const ok = ports.includes(id), on = id === ui.port, g = mk('g', { class: 'port' + (ok ? '' : ' off') + (on ? ' on' : '') }); g.append(mk('circle', { cx: x, cy: y, r: on ? 9 : 6 }), mk('text', { x: where === 'w' ? x - 13 : where === 'n' && id === 'uebung' ? x + 6 : x, y: where === 'w' ? y - 6 : id === 'uebung' ? y - 14 : where === 's' ? y + 27 : y - 15, 'text-anchor': where === 'w' ? 'end' : id === 'uebung' ? 'start' : 'middle' }, id === 'uebung' ? tx('Übungshafen', 'Training harbour') : say(D.ports[id].name))); if (ok) g.addEventListener('click', () => { ui.port = id; ui.wind === 'live' ? live() : drawSide(); }); chart.append(g); }
    chart.append(mk('circle', { cx: 118, cy: 285, r: 50, class: 'dial' }), mk('text', { x: 118, y: 250, 'text-anchor': 'middle', class: 'north' }, 'N')); arrow = mk('path', { d: 'M-7 -46H7V-12H15L0 14L-15 -12H-7Z', class: 'arrow' }); dialText = mk('text', { x: 118, y: 358, 'text-anchor': 'middle', class: 'dialtext' }); chart.append(arrow, dialText);
    const turn = e => { const b = chart.getBoundingClientRect(), k = 520 / b.width, x = (e.clientX - b.left) * k + 30 - 118, y = (e.clientY - b.top) * k + 8 - 285; if (Math.hypot(x, y) > 60 && !turning) return; turning = true; if (ui.wind !== 'own') { ui.own = { ...now(), speed: Math.round(now().speed), gust: Math.round(now().gust) }; ui.wind = 'own'; } ui.own.dir = Math.round((Math.atan2(x, -y) * 180 / Math.PI + 360) / 5) * 5 % 360; wind(); };
    let turning = false; chart.addEventListener('pointerdown', e => { turn(e); if (turning) chart.setPointerCapture(e.pointerId); }); chart.addEventListener('pointermove', e => { if (turning) turn(e); }); chart.addEventListener('pointerup', () => { if (turning) { turning = false; drawSide(); } });
    const w = ui.live, windBox = ui.wind === 'live' ? el('p', { class: 'hint', role: 'status' }, !w ? tx('Wetter wird geladen …', 'Loading the weather …') : w.error ? tx('Das Wetter ist gerade nicht erreichbar. Es gilt der Wind der Lektion.', 'The weather cannot be reached right now. The wind of the lesson is used.') : tx(`Jetzt (${w.time} Uhr): ${rose(w.dir)} ${Math.round(w.speed)} kn, Böen ${Math.round(w.gust)} kn, ${Math.round(w.temp)} °C. Modellwerte, keine Messung.`, `Now (${w.time}): ${rose(w.dir)} ${Math.round(w.speed)} kn, gusts ${Math.round(w.gust)} kn, ${Math.round(w.temp)} °C. Model values, not measured.`), w && !w.error && w.speed < 4 && ui.tab !== 'frei' ? tx(' Für diese Übung ist das sehr wenig Wind.', ' That is very little wind for this exercise.') : '', w && !w.error && w.gust > 24 ? tx(' Das ist sehr viel Wind für eine Übung.', ' That is a lot of wind for an exercise.') : '')
      : ui.wind === 'own' ? el('div', { class: 'own' }, el('div', { class: 'opts small' }, PRESETS.map(([n, s, g]) => el('button', { 'data-preset': s, onclick: () => { ui.own.speed = s; ui.own.gust = g; drawSide(); } }, n))),
        range('wd', tx('Richtung', 'Direction'), 0, 355, () => ui.own.dir, v => ui.own.dir = v, v => `${rose(v)} ${v}°`), range('ws', tx('Stärke', 'Strength'), 2, 30, () => ui.own.speed, v => { ui.own.speed = v; ui.own.gust = Math.max(v, ui.own.gust); }, v => `${v} kn`), range('wg', tx('Böen', 'Gusts'), 2, 40, () => ui.own.gust, v => ui.own.gust = Math.max(v, ui.own.speed), v => `${v} kn`)) : null;
    fill(side, el('div', { class: 'what' }, el('h2', {}, say(l.title)), el('p', {}, say(l.goal), turkish && el('span', { lang: 'tr', class: 'tr' }, l.goal.tr)), FIRST[l.id] && el('p', {}, el('a', { href: `${home}#/2d/${FIRST[l.id]}` }, tx('Erst in 2D ansehen', 'See it in 2D first')))), chart,
      el('fieldset', {}, el('legend', {}, tx('Hafen', 'Port')), el('div', { class: 'opts' }, ports.map(id => radio('port', id, ui.port, v => { ui.port = v; if (ui.wind === 'live') live(); }, id === 'uebung' ? tx('Übungshafen', 'Training harbour') : say(D.ports[id].name)))), ports.length === 1 && el('p', { class: 'hint' }, tx('Diese Übung braucht den Übungssteg.', 'This exercise needs the practice jetty.'))),
      el('fieldset', {}, el('legend', {}, tx('Boot', 'Boat')), el('div', { class: 'opts' }, l.boats.map(id => radio('boat', id, ui.boat, v => ui.boat = v, say(D.boats[id].name))))),
      el('fieldset', {}, el('legend', {}, 'Wind'), el('div', { class: 'opts' }, radio('wind', 'lesson', ui.wind, v => ui.wind = v, ui.tab === 'frei' ? tx('Vorschlag', 'Suggested') : tx('Aus der Lektion', 'From the lesson')), radio('wind', 'live', ui.wind, v => { ui.wind = v; live(); }, tx('Echtes Wetter', 'Real weather')), radio('wind', 'own', ui.wind, v => { ui.own = { dir: Math.round(now().dir / 5) * 5 % 360, speed: Math.round(now().speed), gust: Math.round(now().gust) }; ui.wind = v; }, tx('Eigener Wind', 'My own'))), windBox),
      el('details', {}, el('summary', {}, tx('Tageszeit und Grafik', 'Time of day and graphics')), range('hr', tx('Uhrzeit', 'Time'), 5, 23, () => ui.hour, v => ui.hour = v, v => tx(`${v} Uhr`, `${v}:00`)), el('div', { class: 'opts small' }, [['low', tx('Einfach', 'Simple')], ['medium', 'Normal'], ['high', tx('Hoch', 'High')]].map(([id, n]) => radio('q', id, ui.quality, v => ui.quality = v, n)))),
      note, go); wind(); if (ui.keep) { side.querySelector('details').open = true; }
  }
  side.addEventListener('toggle', e => { if (e.target.tagName === 'DETAILS') ui.keep = e.target.open; }, true);
  function begin() {
    note.hidden = true; const w = ui.wind === 'lesson' || ui.wind === 'live' && (!ui.live || ui.live.error) ? null : now();
    start({ lesson: lesson(), stage: ui.tab === 'kaltstart' ? ui.stage : null, port: ui.port, boat: ui.boat, wind: w && { dir: w.dir, speed: w.speed, gust: w.gust }, hour: ui.hour, cloud: ui.wind === 'live' ? ui.live?.cloud : .3, day: ui.wind === 'live' ? Math.floor((Date.now() - new Date(new Date().getFullYear(), 0, 0)) / 864e5) : null, warning: warningFor(now().gust), traffic: ui.traffic, berth: ui.berth, quality: ui.quality });
  }
  function draw() { drawMain(); drawSide(); }
  menu.route = () => {
    const [, tab, id] = location.hash.split('/'), hash = location.hash; sw.href = path(other) + hash;
    if (tab === 'lektion') { ui.tab = 'lektionen'; const l = lessons.find(x => x.id === id); if (l && l !== ui.lesson) { ui.lesson = l; ui.boat = l.boats[0]; } if (!l) ui.lesson = lessons[0]; } else { ui.tab = TABS.some(t => t[0] === tab) ? tab : 'lektionen'; if (ui.tab === 'kaltstart') { ui.lesson = cold; ui.boat = cold.boats[0]; if (id && cold.stages.some(s => s.id === id)) ui.stage = id; } else if (ui.lesson === cold) { ui.lesson = lessons[0]; ui.boat = ui.lesson.boats[0]; } }
    menu.back = hash || '#/lektionen'; draw();
  };
  menu.next = l => lessons[lessons.indexOf(l) + 1] || null;
  menu.error = t => { note.textContent = t; note.hidden = false; note.scrollIntoView({ block: 'nearest' }); };
  menu.route(); return menu;
}
