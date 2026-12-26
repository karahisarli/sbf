// Wind, sails and motor as sound, made in the browser (no recordings). It follows the boat: the wind on board, sails that flap or fill, the engine's revs.
// main.js calls `update(state, {quiet, camera})` for every picture. `quiet` fades everything out while the simulation stands still.

const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// `main`, `jib`: pitch of the flapping cloth in Hz. `fire`: bangs per turn of the engine. `low`, `box`, `high`: what the hull lets through of them, in Hz.
const BOATS = {
  jolle: { main: 480, jib: 800, cloth: .8, fire: 1, low: 210, box: 620, high: 1700, engine: .3 }, // small outboard: buzzes
  yacht: { main: 290, jib: 500, cloth: 1.1, fire: 1.5, low: 130, box: 380, high: 950, engine: .36 }, // inboard diesel: knocks
};
const NEAR = { helm: 1, chase: .8, top: .45 };

export function createSound(makeContext = () => new AudioContext()) {
  let ctx = null, n = null, on = true, boat = BOATS.yacht, last = -1, was = null, next = { main: 0, jib: 0 };

  const to = (param, v, time = .12) => param.setTargetAtTime(v, ctx.currentTime, time);
  const gain = (v, out) => { const g = ctx.createGain(); g.gain.value = v; g.connect(out); return g; };
  const filter = (type, f, q, out) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; b.connect(out); return b; };

  function build() {
    ctx = makeContext();
    const rate = ctx.sampleRate, len = Math.round(rate * 5), fade = Math.round(rate * .1), raw = new Float32Array(len + fade); let slow = 0;
    for (let i = 0; i < raw.length; i++) { const w = Math.random() * 2 - 1; slow = slow * .97 + w * .03; raw[i] = w * .45 + slow * 2.2; } // softer than plain hiss
    const buffer = ctx.createBuffer(1, len, rate), d = buffer.getChannelData(0); d.set(raw.subarray(0, len));
    for (let i = 0; i < fade; i++) { const k = i / fade; d[i] = raw[i] * k + raw[len + i] * (1 - k); } // the end runs into the start, so the loop doesn't click
    const noise = (out, at) => { const s = ctx.createBufferSource(); s.buffer = buffer; s.loop = true; s.connect(out); s.start(0, at); };

    const limit = ctx.createDynamicsCompressor(); limit.threshold.value = -12; limit.connect(ctx.destination);
    const master = gain(on ? 1 : 0, limit), world = gain(0, master);
    // one band of noise with its own volume
    const band = (f, q, at) => { const g = gain(0, world), b = filter('bandpass', f, q, g); noise(b, at); return { gain: g.gain, f: b.frequency }; };
    // motor: a sawtooth bent into short bangs, heard through the hull, and noise let through with every bang
    const engine = gain(0, world), osc = ctx.createOscillator(), bang = ctx.createWaveShaper(), curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) curve[i] = Math.exp(-i / 146) * Math.min(1, i / 25);
    bang.curve = curve; osc.type = 'sawtooth'; osc.frequency.value = 5; osc.connect(bang); osc.start();
    const low = filter('bandpass', 130, 1.1, gain(1.3, engine)), box = filter('bandpass', 380, 1.4, gain(2.4, engine)), high = filter('bandpass', 950, .8, gain(2, engine)), rattle = gain(0, high);
    bang.connect(low); bang.connect(box); bang.connect(rattle.gain); noise(rattle, 2.4);
    // wind: a broad rush, and a thin whistle in the rigging when it blows; then one band for each sail
    n = { master, world, rush: band(300, .5, 0), whistle: band(950, 14, 1.3), main: band(300, .8, 2.1), jib: band(500, .8, 3.2), engine, osc, low, box, high };
  }

  /** One clap of cloth, a little after now. */
  function clap(ch, at, loud, f, length) {
    ch.f.setValueAtTime(f, at); ch.gain.setTargetAtTime(loud, at, .008); ch.gain.setTargetAtTime(0, at + .03, length);
  }

  function flapping(k, amount, aws) {
    const ch = n[k], t = ctx.currentTime, loud = boat.cloth * (k === 'main' ? 2.1 : 1.4) * smooth(.12, .8, amount) * (.22 + .82 * smooth(2, 13, aws)); if (next[k] < t) next[k] = t + .02;
    if (loud < .004) return;
    while (next[k] < t + .25) { // a flogging sail has a beat, but never an even one
      clap(ch, next[k], loud * (.45 + Math.random() * .55), boat[k] * (.75 + Math.random() * .6), .035 + Math.random() * .03);
      next[k] += (k === 'main' ? 1 : .72) * boat.cloth / (2.2 + aws * .42) * (.6 + Math.random() * .8);
    }
  }

  return {
    get on() { return on; },
    /** Browsers allow sound only after a click or a key, so this is called from one. */
    wake() { try { if (!ctx) build(); if (on && ctx.state !== 'running') ctx.resume().catch(() => {}); } catch { ctx = n = null; /* no sound here, everything else works */ } },
    toggle() { on = !on; this.wake(); if (n) to(n.master.gain, on ? 1 : 0, .04); },
    boat(id) { boat = BOATS[id]; was = null; if (n) { to(n.low.frequency, boat.low); to(n.box.frequency, boat.box); to(n.high.frequency, boat.high); } },
    update(s, { quiet = false, camera = 'chase' } = {}) {
      if (!n || ctx.currentTime - last < .04) return; last = ctx.currentTime;
      to(n.world.gain, quiet ? 0 : 1, quiet ? .08 : .25); if (quiet) return;
      const near = NEAR[camera], aws = s.aws, blow = smooth(.5, 16, aws), breath = 1 + .16 * Math.sin(last * .9) + .1 * Math.sin(last * 2.3 + 1);
      to(n.rush.gain, (.04 + .46 * blow) * breath * smooth(.2, 1.5, aws), .25); to(n.rush.f, 230 + aws * 34, .3);
      to(n.whistle.gain, .5 * smooth(7, 17, aws) * breath, .3); to(n.whistle.f, 620 + aws * 42, .4);
      flapping('main', s.flapMain * s.mainHoist * near, aws); flapping('jib', s.flapJib * s.jibHoist * near, aws);
      if (was && !s.capsized) { // a sail that fills again goes "whump"
        for (const [k, flap, up] of [['main', 'flapMain', s.mainHoist], ['jib', 'flapJib', s.jibHoist]]) {
          was[k] = Math.max(s[flap], was[k] * .93); if (was[k] > .45 && s[flap] < .12 && up > .5) { was[k] = 0; clap(n[k], last + .03, 1.5 * boat.cloth * near * smooth(1, 9, aws), boat[k] * .5, .09); }
        }
      } else was = { main: 0, jib: 0 };
      const turns = s.rpm / 60; to(n.osc.frequency, Math.max(4, turns * boat.fire), .06);
      to(n.engine.gain, boat.engine * near * smooth(150, 700, s.rpm) * (.6 + .4 * smooth(800, 3500, s.rpm)), .08);
    },
    /** The boom comes across. */
    event(e) { if (n && e.type === 'gybe' && e.force > .05) { clap(n.main, ctx.currentTime + .02, boat.cloth * (1 + 2 * e.force), boat.main * .45, .1); next.main = ctx.currentTime + .4; } },
    rest() { if (n) to(n.world.gain, 0, .06); },
    /** Sound signals of a ship: 'long' (4 s) or 'short' (1 s). */
    horn(blasts) {
      this.wake(); if (!n) return; let t = ctx.currentTime + .05;
      for (const b of blasts) {
        const d = b === 'long' ? 4 : 1, v = gain(0, n.master), lp = filter('lowpass', 1100, 1, v);
        v.gain.setValueAtTime(0, t); v.gain.linearRampToValueAtTime(.12, t + .06); v.gain.setValueAtTime(.12, t + d - .1); v.gain.linearRampToValueAtTime(0, t + d);
        for (const f of [310, 370]) { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.connect(lp); o.start(t); o.stop(t + d); } t += d + 1;
      }
    },
  };
}
