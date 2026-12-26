// The coach shows a lesson: before every step a card with what comes now, long enough to read, while the simulation waits. Then the helmsman sails it.
import { createHelmsman } from './helmsman.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const CLOSE = /ran$|laengsseits|handeln|wind$|bug$|drehen|frei$/; // steps to watch at normal speed

/** read(o) gives the text of {de, en, tr} in the language of the page, why(id) the explanation of an exam question. */
export function createDemo(o, { read, why }) {
  const man = createHelmsman({ ...o, pace: { choice: .3, checklist: 1.3, info: 0 } }), seen = new Set();
  let card = null, sailed = 0, right = null, asked = null;
  const time = (...texts) => { const s = texts.filter(Boolean).join(' '), t = clamp(1.6 + s.length / 15, 2.4, 14); return seen.has(s) ? Math.max(1.6, t * .5) : (seen.add(s), t); };

  /** Looks for a new step and puts its card up. */
  function look() {
    if (!man.read()) return; const v = o.coach.view, s = v.step; sailed = 0; card = null;
    if (s.kind === 'question') { man.rest.question = time(v.question.q.join(' '), v.question.a.flat().join(' ')); right = null; return; }
    const t = time(read(right), read(s.text), read(s.detail), s.kind === 'command' ? read(s.command) + read(s.command.meaning) : read(s.how), ...(s.kind === 'choice' ? v.commands.map(read) : []));
    card = { left: t, all: t, note: right }; right = s.kind === 'choice' ? man.step.right : null;
  }
  return {
    man, look, get card() { return card; },
    /** Skip the waiting time. */
    next() { if (card) card.left = 0; else man.rest.question = 0; },
    /** Speaks and answers in real time; true while the simulation has to wait for the reader. */
    talk(seconds) {
      look(); if (card && (card.left -= seconds) > 0) return; card = null; man.talk(seconds);
      const q = o.coach.view.question; if (q?.chosen != null && asked !== q.id) { asked = q.id; man.rest.question = time(why(q.id)) + 1; }
      look();
    },
    /** How fast the time may run: long stretches where nothing new happens go by quicker. */
    pace(seconds) { if (man.step?.kind !== 'state') return 1; sailed += seconds; return sailed > 9 && !CLOSE.test(man.step.id) ? 3 : 1; },
  };
}
