// Low-poly boats for the traffic around the trainer. Contract: docs/simulator.md
// createVessel(type, {seed, quality, length, beam}) -> {group, set, dims, dispose}
//   set({boom, side, heel, time, speed, windSpeed, night}): boom and heel in RADIANS (+ = starboard), speed m/s.
// The caller places group (position, rotation.y = -heading); heel is applied inside, so that the foam stays flat.
// Vertices carry a palette slot in the roughness (r + 2 * slot): 0 fixed colour, 1 hull, 2 accent, 3 sail,
// 4 clothing, 5 window (lit at night), 6 lamp (billboard, only seen at night and only from its sector).
import * as THREE from 'three';
import { Build, paintStyle as S, xform as X, spline, rng, lerp, clamp, sstep } from './dinghy.js';

const { sin, cos, abs, min, max, sqrt, PI, pow, hypot } = Math, V3 = THREE.Vector3;
const mk = () => { const b = new Build(); b.open = true; return b; };   // rods without end caps
const T = (slot, r = 0.45, m = 0, hex = '#ffffff') => S(hex, r + 2 * slot, m);
const WHITE = S('#eef0ee', 0.4), DECK = S('#cfd3d1', 0.8), DARK = S('#1f2429', 0.55), ALU = S('#b9bfc4', 0.4, 0.6), WOOD = S('#a8713f', 0.5), TEAK = S('#b98d5e', 0.75), SKIN = S('#d3a081', 0.7),
  VEST = S('#d8301f', 0.7), GLASS = T(5, 0.12, 0, '#1b2a33'), HULL = T(1, 0.35), ACC = T(2, 0.5), SAIL = T(3, 0.8), CLOTH = T(4, 0.85), PANTS = S('#2a3442', 0.9), WL = S('#23303c', 0.6);

// ───────────────────────── materials
const VPARS = `#include <common>
attribute vec2 aRM; varying vec2 vRM; varying float vSlot; varying vec2 vQ; uniform vec3 uPal[4]; uniform float uNight;`;
const FPARS = `#include <common>
varying vec2 vRM; varying float vSlot; varying vec2 vQ; uniform float uNight;`;
function patch(m, pal, night, cloth) {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uPal = { value: pal }; sh.uniforms.uNight = { value: night };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', VPARS)
      .replace('#include <color_vertex>', `#include <color_vertex>
        vSlot = floor(aRM.x * .5 + .001); vRM = vec2(aRM.x - 2. * vSlot, aRM.y); vQ = uv;
        if (vSlot > .5 && vSlot < 4.5) vColor.rgb *= uPal[int(vSlot + .5) - 1];`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        if (vSlot > 5.5) {
          vec3 up = normalize((modelViewMatrix * vec4(0., 1., 0., 0.)).xyz), to = -mvPosition.xyz, f = (modelViewMatrix * vec4(normal, 0.)).xyz;
          to = normalize(to - up * dot(to, up));
          float on = uNight * step(aRM.y, dot(to, normalize(f)) + .002), d = length(mvPosition.xyz);
          mvPosition.xyz *= 1. - min(.25, .1 * d) / d;
          mvPosition.xy += uv * on * max(.055, d * .0025);
          gl_Position = projectionMatrix * mvPosition;
        }`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', FPARS)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vRM.x;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSlot > 5.5 ? 0. : vRM.y;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        ${cloth ? 'if (vSlot > 2.5 && vSlot < 3.5) { float s = abs(fract(vQ.y + vQ.x * .06) - .5); diffuseColor.rgb *= 1. - .16 * smoothstep(.485, .495, s); }' : ''}`)
      .replace('#include <emissivemap_fragment>', `
        if (vSlot > 5.5) { if (dot(vQ, vQ) > 1.) discard; diffuseColor.rgb = vec3(0.); totalEmissiveRadiance = vColor.rgb * (vColor.b > .5 ? 1.8 : 1.2); }
        else if (vSlot > 4.5) totalEmissiveRadiance = vec3(1., .66, .32) * uNight * .8;`);
    // lamps and lit windows keep their colour whatever the exposure at night is
    sh.fragmentShader = sh.fragmentShader.replace('#include <tonemapping_fragment>', `#include <tonemapping_fragment>
      #ifdef TONE_MAPPING
        if (vSlot > 5.5) gl_FragColor.rgb = vColor.rgb; else if (vSlot > 4.5) gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(.9, .56, .24), uNight * .85);
      #endif`);
    if (cloth) sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      #if ( NUM_DIR_LIGHTS > 0 )
        if (vSlot > 2.5 && vSlot < 3.5) { float bl = dot(-normal, directionalLights[ 0 ].direction);
          reflectedLight.directDiffuse *= smoothstep(.03, .3, -bl);
          reflectedLight.directDiffuse += smoothstep(0., .3, bl) * (.15 + .85 * bl) * directionalLights[ 0 ].color * .6 * RECIPROCAL_PI * diffuseColor.rgb; }
      #endif`);
  };
  m.customProgramCacheKey = () => 'vessel' + (cloth ? 1 : 0); m.defines = { ...m.defines, USE_UV: '' };
  return m;
}
const mats = new Map(), geos = new Map();
function material(pal, night, cloth) {
  const k = pal.join() + night + cloth; let m = mats.get(k);
  if (!m) mats.set(k, m = patch(new THREE.MeshStandardMaterial({ vertexColors: true, side: cloth ? THREE.DoubleSide : THREE.FrontSide }), pal.map((c) => new THREE.Color(c)), night ? 1 : 0, cloth));
  return m;
}

// foam: moves aft with the distance sailed, bow ridge and wake grow with the speed
function foamMaterial() {
  const m = new THREE.MeshLambertMaterial({ color: 0xf3f8fa, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide, forceSinglePass: true });
  const u = m.userData.u = { uS: { value: 0 }, uD: { value: 0 }, uL: { value: 1 } };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aF; varying vec4 vF; varying vec2 vP; uniform float uS;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvF = aF; vP = position.xz; transformed.y += aF.w * min(uS * uS, 1.6);');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec4 vF; varying vec2 vP; uniform float uS, uD, uL;
      float h2(vec2 p) { p = fract(p * vec2(.1031, .1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 7.); }
      float ns(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }`)
      
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;')
      .replace('#include <color_fragment>', `
      vec2 q = vec2(vP.x, (vP.y - uD) * .55) * uL; float n = ns(q * 2.2) * .5 + ns(q * 5.3 + 7.) * .32 + ns(q * 13. + 3.) * .18;
      float edge = smoothstep(0., .25, vF.y) * smoothstep(1., .55, vF.y), d = vF.z * edge * clamp(uS * 1.15, 0., 1.25);
      diffuseColor.a = smoothstep(1. - d, 1.25 - d * .55, n + .28) * min(1., uS * 2.5) * .9;`);
  };
  m.customProgramCacheKey = () => 'vessel-foam'; return m;
}
function foamGeo(F, o = {}) {
  const { L, B } = F, t0 = F.wl0(), p = [], a = [], idx = [], NS = 14, w0 = o.width || 0.32, y0 = 0.035, H = (o.ridge ?? 0.12);
  const strip = (n, m, fn) => { const s = p.length / 3; for (let j = 0; j <= n; j++) for (let i = 0; i <= m; i++) { const q = fn(j / n, i / m); p.push(q[0], q[1], q[2]); a.push(j / n, i / m, q[3], q[4] || 0); }
    for (let j = 0; j < n; j++) for (let i = 0; i < m; i++) { const k = s + j * (m + 1) + i; idx.push(k, k + 1, k + m + 1, k + 1, k + m + 2, k + m + 1); } };
  for (const s of [-1, 1]) strip(NS, 4, (u, v) => {
    const t = lerp(t0, 1.7, pow(u, 1.25)), q = F.wlAt(min(t, 1)), k = (t - t0) / (1 - t0), w = B * w0 * (0.95 * pow(k, 0.7));
    return [s * (q[0] * 0.97 + (t > 1 ? (t - 1) * B * 0.3 : 0) + w * (v - 0.12)), y0, q[2] + max(0, t - 1) * L - 0.004 * L, lerp(1.15, 0.12, pow(u, 0.6)), H * Math.exp(-pow((k - 0.1) / 0.1, 2)) * sin(PI * min(1, v * 1.25))];
  });
  strip(12, 6, (u, v) => [(v - 0.5) * B * lerp(0.95 * (o.stern || 1), 1.9, u), y0, L / 2 - 0.03 * L + u * L * (o.wake || 1.5), lerp(o.churn || 0.9, 0.05, pow(u, 0.7)), 0]);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  const n = new Float32Array(p.length); for (let i = 1; i < n.length; i += 3) n[i] = 1; g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
  g.setAttribute('aF', new THREE.Float32BufferAttribute(a, 4)); g.setIndex(idx); return g;
}

// ───────────────────────── parts
const lamp = (b, x, y, z, hex, dir, half) => {   // half: half of the sector in degrees, >= 180 all round
  const o = b.count, st = T(6, 0.5, half >= 180 ? -2 : cos(half * PI / 180), hex), a = dir * PI / 180;
  for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) b.vert(x, y, z, sin(a), 0, -cos(a), u, v, st);
  b.i.push(o, o + 1, o + 2, o, o + 2, o + 3);
};
const RED = '#ff1408', GREEN = '#08ff50', LW = '#fff0d0';
const sidelights = (b, x, y, z) => { lamp(b, -x, y, z, RED, -56.25, 56.25); lamp(b, x, y, z, GREEN, 56.25, 56.25); };

function hullForm(o) {
  const { L, B, stem = 0, flare = 0.08, camber = 0.03 } = o, fb = spline(...o.beam), fk = spline(...o.keel), fs = spline(...o.sheer), fn = spline(...o.full);
  const prof = (t, h) => { const n = fn(t); return pow(max(0, 1 - pow(1 - clamp(h, 0, 1), n)), 1 / n) * (1 - flare * (1 - h) * sstep(0, 0.4, t)); };
  return {
    L, B, beam: (z) => fb(clamp(z / L + 0.5, 0, 1)) * B / 2, sheer: (z) => fs(clamp(z / L + 0.5, 0, 1)),
    at(t, h) { const K = fk(t), y = K + (fs(t) - K) * h; return [fb(t) * B / 2 * prof(t, h), y, -L / 2 + t * L + stem * L * pow(1 - t, 5) * pow(1 - h, 1.6)]; },
    half(z, y) { const t = clamp(z / L + 0.5, 0, 1), K = fk(t); return fb(t) * B / 2 * prof(t, (y - K) / (fs(t) - K)); },
    wlAt(t) { const K = fk(t); return this.at(t, max(0, -K / (fs(t) - K))); },
    wl0() { let t = 0; while (t < 0.3 && fk(t) > -0.005) t += 0.002; return t; },
    // bands: [distance from the sheer, style] from top to bottom, the last goes down to the water, below it dark
    shell(b, bands, nt, under = WL, nb = 3) {
      const rows = []; for (let k = 0; k < bands.length; k++) { const a = bands[k][0], e = k + 1 < bands.length ? bands[k + 1][0] : null, n = e === null ? nb + 1 : 1; for (let i = 0; i <= n; i++) rows.push([a, e, i / n, bands[k][1]]); }
      const nu = 3; for (let i = 0; i <= nu; i++) rows.push(['u', 0, i / nu, under]);
      const wlY = o.boot ?? 0.03;
      for (const s of [-1, 1]) b.grid(nt, rows.length - 1, (u, v, i, j) => {
        const t = pow(u, 1.2), K = fk(t), Sh = fs(t), [a, e, f] = rows[j], w = max(K, min(wlY, Sh));
        const y = a === 'u' ? lerp(w, K, f) : max(w, e === null ? lerp(Sh - a, w, f) : Sh - lerp(a, e, f)), h = (y - K) / (Sh - K || 1), q = this.at(t, h); q[0] *= s; return q;
      }, bands[0][1], { flip: s < 0, style: (u, v) => rows[Math.round(v * (rows.length - 1))][3] });
      const N = 8; b.grid(4, N, (u, v) => { const q = this.at(1, 1 - v); return [q[0] * (2 * u - 1), q[1] + (v === 0 ? camber * (1 - (2 * u - 1) ** 2) : 0), q[2]]; }, bands[0][1], { flip: true, style: (u, v, q) => (q[1] < wlY - 0.02 ? under : bands[bands.length - 1][1]) });
    },
    // deck with an open well: w = {z0, z1, floor, side, st, wall, fst}
    deck(b, st, w, n = 16) {
      const y = (x, z) => { const h = this.beam(z) || 1; return this.sheer(z) + camber * (1 - pow(min(1, abs(x) / h), 2)); }; this.deckY = y;
      const open = (z) => (!w ? 0 : max(0, this.beam(z) - w.side) * pow(max(0, 1 - pow(abs(2 * clamp((z - w.z0) / (w.z1 - w.z0), 0, 1) - 1), 14)), 0.5)), R = [];
      if (!w) for (let i = 0; i <= n; i++) R.push(-L / 2 + L * pow(i / n, 1.15)); else {
        for (let i = 0; i < 4; i++) R.push(lerp(-L / 2, w.z0, i / 4)); for (let i = 0; i <= n; i++) R.push(lerp(w.z0, w.z1, 0.5 - 0.5 * cos(PI * i / n))); if (w.z1 < L / 2 - 0.02) R.push(L / 2);
      }
      for (const s of [-1, 1]) b.grid(2, R.length - 1, (u, v, i, j) => { const x = lerp(this.beam(R[j]), open(R[j]), u); return [s * x, y(x, R[j]), R[j]]; }, st, { flip: s < 0 });
      if (!w) return this;
      const lp = []; for (let i = 0; i <= n; i++) { const z = lerp(w.z0, w.z1, 0.5 - 0.5 * cos(PI * i / n)); lp.push([open(z), z]); }
      const low = (x, z) => min(x, max(0, this.half(clamp(z, w.z0 + 0.05, w.z1), w.floor) - 0.04));
      for (const s of [-1, 1]) b.grid(2, n, (u, v, i, j) => { const [x, z] = lp[j]; return [s * lerp(x, low(x, z), u), lerp(y(x, z) + 0.012, w.floor, u), z]; }, w.wall || st, { flip: s < 0 });
      b.grid(2, n, (u, v, i, j) => { const [x, z] = lp[j], l = low(x, z); return [lerp(-l, l, u), w.floor, z]; }, w.fst || st, { flip: true });
      return this;
    },
  };
}
// house with flat walls over a convex outline [[x, z] ...]; win {y0, y1, step, gap, min}
function house(b, poly, y0, y1, st, { inset = 0, win = null, roof = 0, th = 0.06, rst = st } = {}) {
  const n = poly.length, cx = poly.reduce((a, p) => a + p[0], 0) / n, cz = poly.reduce((a, p) => a + p[1], 0) / n, area = poly.reduce((a, p, i) => { const q = poly[(i + 1) % n]; return a + p[0] * q[1] - q[0] * p[1]; }, 0);
  if (area < 0) poly = poly.slice().reverse();      // now x -> z, seen from above: clockwise
  const top = poly.map(([x, z]) => { const l = hypot(x - cx, z - cz) || 1; return [x - (x - cx) / l * inset, z - (z - cz) / l * inset]; });
  const quad = (a, c, d, e, s) => { const ux = c[0] - a[0], uy = c[1] - a[1], uz = c[2] - a[2], vx = e[0] - a[0], vy = e[1] - a[1], vz = e[2] - a[2]; let nx = vy * uz - vz * uy, ny = vz * ux - vx * uz, nz = vx * uy - vy * ux; const l = hypot(nx, ny, nz) || 1, o = b.count; for (const q of [a, c, d, e]) b.vert(q[0], q[1], q[2], nx / l, ny / l, nz / l, 0, 0, s); b.i.push(o, o + 2, o + 1, o, o + 3, o + 2); };
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, p = poly[i], q = poly[j], P = top[i], Q = top[j]; quad([p[0], y0, p[1]], [q[0], y0, q[1]], [Q[0], y1, Q[1]], [P[0], y1, P[1]], st);
    const len = hypot(q[0] - p[0], q[1] - p[1]);
    if (win && len > (win.min || 0.5)) {
      const k = max(1, Math.round((len - win.gap) / win.step)), nx = (q[1] - p[1]) / len * 0.02, nz = -(q[0] - p[0]) / len * 0.02;
      const at = (f, y) => { const g = (y - y0) / (y1 - y0), ax = lerp(p[0], P[0], g), az = lerp(p[1], P[1], g), bx = lerp(q[0], Q[0], g), bz = lerp(q[1], Q[1], g); return [lerp(ax, bx, f) + nx, y, lerp(az, bz, f) + nz]; };
      for (let w = 0; w < k; w++) { const w0 = (win.gap / 2 + w * (len / k)) / len, w1 = ((w + 1) * (len / k) - win.gap / 2) / len; quad(at(w0, win.y0), at(w1, win.y0), at(w1, win.y1), at(w0, win.y1), GLASS); }
    }
  }
  const o = roof, rp = top.map(([x, z]) => { const l = hypot(x - cx, z - cz) || 1; return [x + (x - cx) / l * o, z + (z - cz) / l * o]; });
  if (roof) for (let i = 0; i < n; i++) { const p = rp[i], q = rp[(i + 1) % n]; quad([p[0], y1, p[1]], [q[0], y1, q[1]], [q[0], y1 + th, q[1]], [p[0], y1 + th, p[1]], rst); }
  for (const [y, up] of roof ? [[y1 + th, 1], [y1, -1]] : [[y1, 1]]) { const c = b.count; for (const [x, z] of rp) b.vert(x, y, z, 0, up, 0, x, z, rst); for (let i = 1; i < n - 1; i++) up > 0 ? b.i.push(c, c + i + 1, c + i) : b.i.push(c, c + i, c + i + 1); }
}
const rot = (y, z, a) => [y * cos(a) - z * sin(a), y * sin(a) + z * cos(a)];
// person facing -z, p = hip; hands in the person's frame or null
function person(b, p, yaw, { pose = 'sit', lean = 0, hands = null, top = CLOTH, vest = VEST, hat = null, hair = S('#4a3626', 0.9), k = 1, tiny = false } = {}) {
  const c = mk(), at = (x, y, z) => { const [yy, zz] = rot(y, z, -lean); return [x, yy, zz]; }, M = X(0, 0, 0, -lean, 0, 0);
  const ns = tiny ? 6 : 9, tr = [{ y: -0.1, w: 0.13, d: 0.1, st: PANTS }, { y: 0.02, w: 0.17, d: 0.125, st: PANTS }, { y: 0.06, w: 0.18, d: 0.14, st: vest || top }, { y: 0.32, w: 0.19, d: 0.145, st: vest || top }, { y: 0.47, w: 0.16, d: 0.1, st: vest || top }, { y: 0.53, w: 0.06, d: 0.06, st: vest || top }].map((s) => ({ ...s, n: 2 }));
  c.loft(tiny ? [tr[0], tr[2], tr[4], tr[5]] : tr, top, M, ns);
  if (!tiny) c.rod(at(0, 0.5, 0), at(0, 0.62, -0.005), 0.05, SKIN, 6);
  const bead = (q, r, st) => c.geo(new THREE.SphereGeometry(r, 5, 4), st, X(...q));
  c.ball(1, SKIN, M.clone().multiply(X(0, 0.70, -0.01, 0, 0, 0, 0.077, 0.115, 0.094)), tiny ? 6 : 9);
  c.geo(new THREE.SphereGeometry(1, tiny ? 6 : 9, 3, 0, 2 * PI, 0, 1.45), hat || hair, M.clone().multiply(X(0, 0.706, 0.008, 0.25, 0, 0, 0.094, 0.133, 0.118)));
  const knee = pose === 'sit' ? [0.10, 0.03, -0.43] : [0.10, -0.43, -0.03], foot = pose === 'sit' ? [0.10, -0.40, -0.46] : [0.12, -0.84, 0.02], leg = tiny ? 5 : 7;
  for (const s of [-1, 1]) {
    c.rod([s * 0.09, -0.02, 0], [s * knee[0], knee[1], knee[2]], 0.085, PANTS, leg, 0.062).rod([s * knee[0], knee[1] + (pose === 'sit' ? 0.03 : 0.03), knee[2]], [s * foot[0], foot[1], foot[2]], 0.062, PANTS, leg, 0.045);
    if (!tiny) c.box(0.085, 0.07, 0.24, DARK, X(s * foot[0], foot[1] - 0.02, foot[2] - 0.06));
    const sh = at(s * 0.195, 0.44, 0), h = hands ? hands[s < 0 ? 0 : 1] : pose === 'sit' ? [s * 0.13, 0.10, -0.30] : [s * 0.25, -0.08, -0.06];
    const d = hypot(h[0] - sh[0], h[1] - sh[1], h[2] - sh[2]), sagE = 0.5 * sqrt(max(0.0004, 0.57 * 0.57 - d * d)), e = [(sh[0] + h[0]) / 2 + s * sagE * 0.55, (sh[1] + h[1]) / 2 - sagE * 0.8, (sh[2] + h[2]) / 2 + sagE * 0.2];
    if (tiny) c.rod(sh, h, 0.05, top, 4, 0.035); else { c.rod(sh, e, 0.058, top, 6, 0.046).rod(e, h, 0.046, top, 6, 0.036); bead(h, 0.046, SKIN); bead(sh, 0.064, top); }
  }
  b.merge(c, X(p[0], p[1], p[2], 0, yaw, 0, k));
}
// sail along +y with the chord to +z and the belly to +x
function sail(b, o) {
  const { luff, foot, head = 0.1, roach = 0, camber = 0.11, twist = 0.25, nu = 6, nv = 9, clew = 0, y0 = 0, footShape = 0.3 } = o;
  const V = []; for (let i = 0; i <= nv; i++) V.push(i / nv); if (o.band) V.push(o.band[0], o.band[0] + 0.001, o.band[1], o.band[1] + 0.001); V.sort((x, y) => x - y);
  b.grid(nu, V.length - 1, (u, _, i, j) => {
    const v = V[j], c = lerp(foot, head, v) + roach * sin(PI * v), a = twist * v * v, k = camber * c * 4 * u * (1 - u) * (1.35 - 0.7 * u) * lerp(footShape, 1, sstep(0, 0.25, v)) * (1 - 0.3 * v), x = u * c;
    return [x * sin(a) + k * cos(a), y0 + v * luff + clew * u * (1 - v), x * cos(a) - k * sin(a)];
  }, SAIL, { uv: (u, w) => [u * foot / 0.9, V[Math.round(w * (V.length - 1))] * luff / 0.95], style: o.band ? (u, w) => { const v = V[Math.round(w * (V.length - 1))]; return v > o.band[0] + 0.0005 && v < o.band[1] + 0.0005 ? T(2, 0.8) : SAIL; } : null });
}
const loop3 = (n, f) => { for (let i = 0; i < n; i++) f(i); };

// ───────────────────────── the types; each returns {hull, main?, jib?, crew?, morph?, ...}
const TYPES = {};
TYPES.dinghy = { length: 5, beam: 1.8, height: 6.9, ref: 3.2,
  pal: [['#f2f3f0', '#1d4e89', '#f1efe6', '#2d4d70'], ['#b5212a', '#f3f3f0', '#efece0', '#d8dad6'], ['#1f5a86', '#e8b23a', '#f4f2ea', '#8b2f36'], ['#f0ead8', '#2f6b4f', '#eee6d0', '#39465a'], ['#e9ecee', '#e06a1b', '#f3f1ea', '#5d6f7f']],
  build(L, B) {
    const F = hullForm({ L, B, stem: 0.06, beam: [[0, 0.1, 0.3, 0.5, 0.7, 1], [0.03, 0.34, 0.74, 0.95, 1, 0.84]], keel: [[0, 0.06, 0.3, 0.6, 1], [0.15, -0.02, -0.15, -0.16, -0.03]], sheer: [[0, 0.4, 0.8, 1], [0.74, 0.59, 0.54, 0.55]], full: [[0, 0.3, 1], [1.35, 2, 2.7]] });
    const b = mk(), mz = -0.16 * L; F.shell(b, [[0, ACC], [0.09, HULL]], 14, HULL);
    F.deck(b, WHITE, { z0: -0.1 * L, z1: 0.43 * L, floor: 0.2, side: 0.3, wall: DECK, fst: DECK }, 12);
    b.box(0.06, 0.2, 0.26 * L, DECK, X(0, 0.28, 0.05 * L)).box(B * 0.62, 0.03, 0.2, WOOD, X(0, 0.4, 0.1 * L));
    b.rod([0, 0.6, mz], [0, 6.85, mz], 0.045, ALU, 7, 0.028); for (const s of [-1, 1]) b.rod([s * 0.75, 0.6, mz + 0.2], [0, 5.2, mz], 0.006, ALU, 3).rod([0, 3.3, mz], [s * 0.38, 3.35, mz + 0.12], 0.012, ALU, 4);
    b.rod([0, 0.76, -L / 2 + 0.07], [0, 5.25, mz], 0.006, ALU, 3);
    b.box(0.035, 1.05, 0.26, WHITE, X(0, 0.0, L / 2 + 0.13)).rod([0, 0.62, L / 2 + 0.1], [0, 0.66, L / 2 - 0.85], 0.018, WOOD, 5).box(0.03, 0.95, 0.36, WHITE, X(0, -0.5, 0.02 * L));
    lamp(b, 0, 6.95, mz, LW, 0, 180);
    const m = mk(); m.rod([0, 1.18, 0.04], [0, 1.26, 2.62], 0.036, ALU, 6); sail(m, { luff: 5.45, foot: 2.55, head: 0.14, roach: 0.45, y0: 1.24, clew: 0.07, footShape: 0.15, band: [0.6, 0.72] });
    const j = mk(); sail(j, { luff: 4.1, foot: 1.75, head: 0.05, camber: 0.12, y0: 0.2, nv: 7, nu: 5, clew: 0.62, twist: 0.2 });
    const c = mk();
    person(c, [0.70, 0.66, 0.24 * L], PI / 2 - 0.3, { lean: -0.12, hands: [[-0.14, 0.24, -0.33], [0.18, 0.22, -0.32]], hat: S('#ecebe4', 0.9) });
    person(c, [0.70, 0.67, 0.0], PI / 2 - 0.3, { lean: -0.08, hair: S('#a87c45', 0.9), top: S('#cfd4d2', 0.9), k: 0.95 });
    return { hull: b, main: m, mainAt: [0, 0, mz + 0.05], jib: j, stay: [[0, 0.76, -L / 2 + 0.07], [0, 5.25, mz]], crew: c, foam: foamGeo(F, { ridge: 0.13, churn: 0.5, wake: 1.1 }) };
  } };

TYPES.yacht = { length: 9.5, beam: 3.1, height: 13.6, ref: 3.6,
  pal: [['#f4f5f3', '#1c3f73', '#f2f0e8', '#23456b'], ['#18335a', '#d9b45a', '#f3f1ea', '#c9cdcb'], ['#f3f1ea', '#a32030', '#f1eee4', '#a32030'], ['#efeee8', '#2f6f73', '#ede5d2', '#46617a'], ['#7c1f2b', '#efe6cf', '#efe8d8', '#d9d6cc']],
  build(L, B) {
    const F = hullForm({ L, B, stem: 0.05, flare: 0.07, camber: 0.05, boot: 0.08, beam: [[0, 0.1, 0.3, 0.55, 0.75, 1], [0.03, 0.34, 0.76, 1, 0.97, 0.78]], keel: [[0, 0.05, 0.3, 0.6, 0.9, 1], [0.25, -0.05, -0.42, -0.45, -0.1, 0.02]], sheer: [[0, 0.4, 0.8, 1], [1.38, 1.12, 1.03, 1.05]], full: [[0, 0.3, 1], [1.35, 2, 2.6]] });
    const b = mk(), mz = -0.09 * L; F.shell(b, [[0, WHITE], [0.05, HULL], [0.16, ACC], [0.24, HULL]], 16);
    const y = 1.1; F.deck(b, WHITE, { z0: 0.17 * L, z1: 0.46 * L, floor: 0.55, side: 0.62, wall: WHITE, fst: TEAK }, 10);
    house(b, [[-0.35, -0.24 * L], [0.35, -0.24 * L], [0.95, -0.03 * L], [1.02, 0.165 * L], [-1.02, 0.165 * L], [-0.95, -0.03 * L]], y - 0.03, y + 0.44, WHITE, { inset: 0.14, win: { y0: y + 0.13, y1: y + 0.31, step: 0.95, gap: 0.22, min: 1.2 } });
    house(b, [[-0.8, 0.13 * L], [0.8, 0.13 * L], [0.95, 0.19 * L], [-0.95, 0.19 * L]], y + 0.42, y + 0.95, ACC, { inset: 0.12, win: { y0: y + 0.5, y1: y + 0.82, step: 0.8, gap: 0.12 } }); // sprayhood
    b.box(0.62, 0.05, 0.62, DARK, X(0, y + 0.46, -0.13 * L));
    for (const s of [-1, 1]) {
      b.box(0.42, 0.36, 0.26 * L, WHITE, X(s * 0.72, 0.72, 0.31 * L)).box(0.36, 0.05, 0.25 * L, TEAK, X(s * 0.72, 0.92, 0.31 * L));
      const P = []; loop3(6, (i) => { const z = lerp(-0.42, 0.46, i / 5) * L; P.push([s * (F.beam(z) - 0.07), F.sheer(z), z]); });
      P.forEach((p, i) => { b.rod(p, [p[0], p[1] + 0.6, p[2]], 0.014, ALU, 4); if (i) { const q = P[i - 1]; for (const h of [0.6, 0.32]) b.rod([q[0], q[1] + h, q[2]], [p[0], p[1] + h, p[2]], 0.006, ALU, 3); } });
      b.rod([P[0][0], P[0][1] + 0.6, P[0][2]], [0, 2.02, -L / 2 + 0.05], 0.016, ALU, 4).rod([0, 1.38, -L / 2 + 0.12], [0, 2.02, -L / 2 + 0.05], 0.014, ALU, 4).rod([P[5][0], P[5][1] + 0.6, P[5][2]], [s * 0.35, 1.66, L / 2 - 0.05], 0.016, ALU, 4);
      b.rod([s * 1.32, 1.12, mz + 0.25], [s * 0.85, 7.0, mz + 0.15], 0.009, ALU, 3).rod([s * 0.85, 7.0, mz + 0.15], [0, 12.4, mz], 0.009, ALU, 3).rod([0, 6.95, mz], [s * 0.85, 7.0, mz + 0.15], 0.025, ALU, 5, 0.015);
    }
    b.rod([0, y + 0.4, mz], [0, 13.4, mz], 0.085, ALU, 8, 0.055).rod([0, 1.38, -L / 2 + 0.1], [0, 12.6, mz], 0.011, ALU, 3).rod([0, 1.06, L / 2 - 0.06], [0, 13.35, mz], 0.009, ALU, 3).rod([0, 13.4, mz], [0, 13.75, mz], 0.008, DARK, 3);
    b.geo(new THREE.TorusGeometry(0.42, 0.018, 4, 14), ALU, X(0, 1.35, 0.375 * L)).box(0.18, 0.75, 0.16, WHITE, X(0, 0.92, 0.36 * L));  // wheel
    b.box(0.09, 1.25, 1.35, DARK, X(0, -0.95, 0.03 * L)).box(0.06, 1.1, 0.42, DARK, X(0, -0.45, 0.43 * L));
    b.geo(new THREE.TorusGeometry(0.24, 0.05, 5, 12), S('#e8b51f', 0.7), X(-1.0, 1.5, 0.48 * L, 0, 0.3, 0));
    flag(b, 0.9, 1.65, L / 2 - 0.08, 0.75);
    sidelights(b, 0.32, 1.95, -L / 2 + 0.35); lamp(b, 0, 1.75, L / 2, LW, 180, 67.5);
    person(b, [0.05, 1.42, 0.425 * L], 0, { pose: 'stand', hands: [[-0.28, 0.13, -0.38], [0.24, 0.16, -0.38]], hat: S('#ecebe4', 0.9) });
    person(b, [-0.66, 1.03, 0.25 * L], -PI / 2, { hair: S('#8a6238', 0.9), top: S('#d8d4c8', 0.9), vest: VEST });
    person(b, [0.66, 1.03, 0.29 * L], PI / 2, { hair: S('#2b221c', 0.9), vest: VEST });
    const m = mk(); m.rod([0, 1.98, 0.06], [0, 2.1, 3.95], 0.065, ALU, 7); sail(m, { luff: 10.8, foot: 3.8, head: 0.18, roach: 0.45, y0: 2.12, clew: 0.1, footShape: 0.12, nv: 11, nu: 7 });
    const j = mk(); sail(j, { luff: 11.0, foot: 3.7, head: 0.06, y0: 0.35, clew: 1.15, nv: 10, nu: 6, twist: 0.22 });
    return { hull: b, main: m, mainAt: [0, 0, mz + 0.09], jib: j, stay: [[0, 1.38, -L / 2 + 0.1], [0, 12.6, mz]], foam: foamGeo(F, { ridge: 0.2, churn: 0.52, wake: 1.0 }) };
  } };
function flag(b, h, y, z, w, x = 0) {   // German ensign on a staff, waving aft
  b.rod([x, y - 0.5, z], [x, y + h, z + 0.12 * h], 0.012, WHITE, 4);
  ['#d9a514', '#b5121b', '#16161a'].forEach((c, i) => { for (const f of [false, true]) b.grid(4, 1, (u, v) => [x + 0.07 * w * sin(u * 5) * u, y + h * 0.42 + (i + v) * w * 0.2, z + 0.1 * h + u * w], S(c, 0.9), { flip: f }); });
}

TYPES.motorboat = { length: 6.5, beam: 2.4, height: 2.6, ref: 6,
  pal: [['#f4f5f4', '#1a3c6e', '#fff', '#3a5a7c'], ['#1b2d49', '#cfd4d6', '#fff', '#c8c4b8'], ['#f1f1ee', '#b3202c', '#fff', '#a8433c'], ['#e9edef', '#1f7f8c', '#fff', '#5c6f55'], ['#5a1f27', '#efe5cf', '#fff', '#7f8b95']],
  build(L, B) {
    const F = hullForm({ L, B, stem: 0.11, flare: 0.16, camber: 0.1, beam: [[0, 0.1, 0.3, 0.55, 1], [0.04, 0.42, 0.85, 1, 0.9]], keel: [[0, 0.08, 0.3, 1], [0.35, 0.0, -0.32, -0.36]], sheer: [[0, 0.4, 1], [1.12, 0.98, 0.84]], full: [[0, 0.3, 1], [1.15, 1.45, 1.9]] });
    const b = mk(); F.shell(b, [[0, DARK], [0.05, HULL], [0.18, ACC], [0.34, HULL]], 11, WL, 2);
    F.deck(b, WHITE, { z0: -0.1 * L, z1: 0.41 * L, floor: 0.34, side: 0.2, wall: S('#dcd8cc', 0.8), fst: S('#a89a84', 0.9) }, 10);
    for (const s of [-1, 1]) for (const f of [false, true]) { // windscreen
      b.grid(3, 1, (u, v) => { const a = u * 1.0; return [s * (0.95 * u) * (1 - 0.08 * v), 1.03 + v * 0.42 - 0.05 * u, -0.12 * L + 0.55 * pow(a, 2.5) + v * 0.3]; }, S('#22333d', 0.1), { flip: f });
    }
    for (const s of [-1, 1]) b.rod([0, 1.45, -0.12 * L + 0.3], [s * 0.88, 1.4, -0.12 * L + 0.85], 0.016, ALU, 4).rod([s * 0.95, 0.98, -0.12 * L + 0.55], [s * 0.88, 1.4, -0.12 * L + 0.85], 0.016, ALU, 4)
      .rod([s * 0.75, 1.03, -0.27 * L], [s * 0.18, 1.3, -0.45 * L], 0.014, ALU, 4).rod([s * 0.18, 1.3, -0.45 * L], [s * 0.18, 1.1, -0.46 * L], 0.014, ALU, 4).box(0.5, 0.42, 0.5, WHITE, X(s * 0.45, 0.55, 0.03 * L)).box(0.5, 0.55, 0.1, ACC, X(s * 0.45, 0.93, 0.03 * L + 0.28, -0.15));
    b.box(B * 0.72, 0.42, 0.5, WHITE, X(0, 0.55, 0.34 * L)).box(B * 0.72, 0.45, 0.12, ACC, X(0, 0.92, 0.34 * L + 0.3, -0.15)).box(0.5, 0.36, 0.22, DARK, X(0.45, 0.86, -0.06 * L)).geo(new THREE.TorusGeometry(0.17, 0.018, 4, 10), DARK, X(0.45, 1.02, -0.035 * L, -0.5));
    motor(b, 0, 0.92, L / 2 + 0.24, 1.25);
    b.rod([0, 1.0, 0.4 * L], [0, 2.4, 0.42 * L], 0.018, ALU, 4); flag(b, 0.55, 1.2, L / 2 - 0.12, 0.5, -0.8);
    sidelights(b, 0.75, 1.12, -0.25 * L); lamp(b, 0, 2.45, 0.42 * L, LW, 0, 180);
    person(b, [0.45, 0.86, 0.02 * L], 0, { vest: null, hands: [[-0.14, 0.2, -0.42], [0.14, 0.2, -0.42]], hat: S('#e9e6da', 0.9) });
    person(b, [-0.45, 0.86, 0.02 * L], -0.3, { vest: null, hair: S('#b98c4e', 0.9), top: S('#d7dbd9', 0.9), k: 0.95 }); person(b, [-0.35, 0.86, 0.33 * L], 0.2, { vest: VEST, hair: S('#5a3f28', 0.9), k: 0.78, tiny: true });
    return { hull: b, foam: foamGeo(F, { ridge: 0.26, width: 0.5, churn: 0.95, wake: 2.2 }), trim: 0.045 };
  } };
function motor(b, x, y, z, k = 1) {
  const m = mk(); m.loft([{ y: 0, w: 0.1, d: 0.17 }, { y: 0.06, w: 0.14, d: 0.22 }, { y: 0.3, w: 0.14, d: 0.22 }, { y: 0.38, w: 0.1, d: 0.16 }, { y: 0.385, w: 0, d: 0 }].map((s) => ({ ...s, n: 3 })), DARK, null, 10).box(0.09, 1.0, 0.16, S('#4a5056', 0.5), X(0, -0.45, 0)).box(0.05, 0.05, 0.5, DARK, X(0, 0.05, -0.1));
  b.merge(m, X(x, y, z, 0, 0, 0, k));
}

TYPES.fishing = { length: 8, beam: 2.6, height: 3.4, ref: 4,
  pal: [['#6f8791', '#2c4a57', '#fff', '#d9781f'], ['#3d6b55', '#e6e4d8', '#fff', '#cf7a24'], ['#a9b2b5', '#28405e', '#fff', '#4f7a3c'], ['#2f5278', '#d8d9d2', '#fff', '#d6a11e']],
  build(L, B) {
    const F = hullForm({ L, B, stem: 0.07, flare: 0.13, beam: [[0, 0.08, 0.25, 0.55, 1], [0.12, 0.45, 0.83, 1, 0.86]], keel: [[0, 0.08, 0.35, 1], [0.2, -0.05, -0.24, -0.2]], sheer: [[0, 0.35, 0.8, 1], [1.12, 0.82, 0.74, 0.78]], full: [[0, 0.3, 1], [1.3, 2.0, 2.8]] });
    const b = mk(); F.shell(b, [[0, ACC], [0.12, HULL]], 11, WL, 2); F.deck(b, S('#98a1a3', 0.7), { z0: -0.36 * L, z1: 0.46 * L, floor: 0.27, side: 0.11, wall: S('#87949a', 0.75), fst: S('#6b655a', 0.95) }, 12);
    for (const z of [-0.24, -0.02]) b.box(2 * F.half(z * L, 0.55) - 0.14, 0.04, 0.26, TEAK, X(0, 0.58, z * L));
    // net drum on the starboard side, crates with nets and fish, floats
    b.cyl(0.24, 0.24, 0.5, ALU, X(0.82, 1.08, -0.1 * L, 0, 0, PI / 2), 10).cyl(0.31, 0.31, 0.04, DARK, X(0.56, 1.08, -0.1 * L, 0, 0, PI / 2), 10).cyl(0.31, 0.31, 0.04, DARK, X(1.08, 1.08, -0.1 * L, 0, 0, PI / 2), 10).box(0.42, 0.55, 0.12, ALU, X(0.82, 0.68, -0.1 * L));
    [[-0.55, 0.08, '#2f6fae'], [0.05, 0.08, '#2f6fae'], [-0.55, 0.19, '#c8a53a'], [0.55, 0.17, '#b8bfc2']].forEach(([x, z, c]) => { b.box(0.56, 0.32, 0.72, S(c, 0.75), X(x, 0.44, z * L)); b.geo(new THREE.SphereGeometry(1, 8, 3, 0, 2 * PI, 0, PI / 2), S('#8fa39a', 1), X(x, 0.6, z * L, 0, 0, 0, 0.24, 0.13, 0.31)); });
    loop3(5, (i) => b.ball(0.1, S(i % 2 ? '#e9e7dd' : '#e0641c', 0.7), X(-0.8 + (i % 3) * 0.16, 0.36, (-0.3 + i * 0.012) * L), 6));
    motor(b, 0.15, 0.86, L / 2 + 0.2, 1.15); b.rod([0.15, 0.98, L / 2], [0.0, 1.06, L / 2 - 0.62], 0.025, DARK, 5);
    b.rod([-0.55, 0.5, -0.3 * L], [-0.55, 3.0, -0.3 * L], 0.025, ALU, 5).ball(0.2, S('#fbfbf8', 0.5), X(-0.55, 3.15, -0.3 * L), 10); // white ball: professional fisherman
    sidelights(b, 0.7, 1.12, -0.38 * L); lamp(b, -0.55, 3.42, -0.3 * L, LW, 0, 180);
    const oil = CLOTH; person(b, [-0.3, 1.12, 0.36 * L], 0, { pose: 'stand', top: oil, vest: oil, hands: [[-0.25, -0.05, -0.1], [0.27, -0.03, 0.12]], hat: S('#39434a', 0.9) });
    person(b, [0.3, 1.12, -0.13 * L], -PI / 2, { pose: 'stand', lean: 0.3, top: oil, vest: oil, hands: [[-0.12, 0.05, -0.42], [0.16, 0.05, -0.42]], hair: S('#6b6a66', 0.9) });
    return { hull: b, foam: foamGeo(F, { ridge: 0.16, churn: 1.05 }) };
  } };

TYPES.rowing = { length: 4.6, beam: 1.5, height: 1.3, ref: 2.4, cycle: 2.6,
  pal: [['#f0eee6', '#7a4a28', '#fff', '#3f6b8e'], ['#2f6b57', '#d9c08a', '#fff', '#c9c6bb'], ['#9b5a2c', '#e9dcc0', '#fff', '#a33a3a'], ['#d8e2e6', '#1f4f86', '#fff', '#d6b64a']],
  build(L, B) {
    const F = hullForm({ L, B, stem: 0.08, flare: 0.16, camber: 0.01, beam: [[0, 0.1, 0.3, 0.55, 0.8, 1], [0.04, 0.38, 0.82, 1, 0.9, 0.62]], keel: [[0, 0.07, 0.35, 0.8, 1], [0.15, -0.02, -0.12, -0.1, 0.0]], sheer: [[0, 0.5, 1], [0.66, 0.43, 0.54]], full: [[0, 0.3, 1], [1.3, 1.9, 2.3]] });
    const b = mk(); F.shell(b, [[0, ACC], [0.07, HULL]], 12); F.deck(b, ACC, { z0: -0.4 * L, z1: 0.45 * L, floor: 0.11, side: 0.06, wall: T(1, 0.6, 0, '#d8d8d2'), fst: TEAK }, 12);
    for (const z of [-0.22, 0.03, 0.31]) b.box(2 * F.half(z * L, 0.29) - 0.12, 0.035, 0.24, TEAK, X(0, 0.31, z * L));
    for (const s of [-1, 1]) b.rod([s * B * 0.49, 0.42, -0.08 * L], [s * B * 0.49, 0.54, -0.08 * L], 0.014, ALU, 5);
    person(b, [0, 0.41, 0.31 * L], 0, { hair: S('#a8763d', 0.9), top: S('#d9d2c4', 0.9), hat: S('#e3d3a4', 0.95), k: 0.95 }); lamp(b, 0, 1.45, 0.36 * L, LW, 0, 180);
    // rower faces aft; oars: angle a (handles aft when negative), blade height h
    const px = B * 0.49, pz = -0.08 * L, key = (a, h, lean) => {
      const m = mk(), g = mk(), H = []; const seat = 0.03 * L;
      for (const s of [-1, 1]) {
        const dir = [s * cos(a), sin(h), sin(a) * -1]; const at = (r) => [s * px + dir[0] * r, 0.53 + dir[1] * r, pz + dir[2] * r];
        const hd = at(-0.62); H.push([-hd[0], (hd[1] - 0.41), -(hd[2] - seat)]);   // person is turned by 180 degrees
        g.rod(hd, at(1.35), 0.02, WOOD, 5); const m1 = X(...at(1.55), 0, 0, 0); m1.multiply(new THREE.Matrix4().makeBasis(new V3(...dir), new V3(-dir[1] * s, abs(dir[0]), 0).normalize(), new V3(0, 0, s)));
        g.box(0.46, 0.15, 0.02, ACC, m1);
      }
      person(m, [0, 0.41, seat], PI, { lean, hands: [H[1], H[0]], vest: null, hair: S('#33271d', 0.9) }); m.merge(g); return m;
    };
    const A = 0.62, Z = 0.5; return { hull: b, morph: [key(A, -0.27, 0.42), key(-Z, -0.27, -0.38), key(-Z, -0.02, -0.3), key(A, -0.02, 0.42)], foam: foamGeo(F, { ridge: 0.05, churn: 0.45, wake: 1 }) };
  } };

TYPES.sup = { length: 3.3, beam: 0.8, height: 2.0, ref: 2, cycle: 2.2,
  pal: [['#f2f2ee', '#1f8a9a', '#fff', '#2c3e55'], ['#f0a02a', '#22466b', '#fff', '#b23a48'], ['#3f8fc4', '#f3f1e8', '#fff', '#e2ded2'], ['#e9e4d4', '#c8443a', '#fff', '#3f6f5c']],
  build(L, B) {
    const F = hullForm({ L, B, stem: 0.03, flare: 0.05, camber: 0.008, boot: 0.01, beam: [[0, 0.08, 0.25, 0.5, 0.8, 1], [0.08, 0.5, 0.88, 1, 0.88, 0.42]], keel: [[0, 0.12, 0.5, 1], [0.07, -0.02, -0.04, -0.01]], sheer: [[0, 0.15, 0.5, 1], [0.17, 0.12, 0.105, 0.11]], full: [[0, 0.5, 1], [2, 3, 3]] });
    const b = mk(); F.shell(b, [[0, HULL], [0.04, ACC]], 14, WL, 1); F.deck(b, HULL, null, 14);
    b.grid(2, 6, (u, v) => [(u - 0.5) * 0.56, 0.122, lerp(-0.12, 0.33, v) * L], T(2, 0.95), { flip: true }); b.box(0.02, 0.2, 0.2, DARK, X(0, -0.12, 0.42 * L));
    b.box(0.3, 0.13, 0.24, S('#d9b21f', 0.7), X(0, 0.17, -0.3 * L));                         // dry bag
    const key = (pitch, low, lean) => {   // paddle on the starboard side
      const m = mk(), hip = [0, 0.99, 0.05 * L], piv = [0.34, 1.10 - low * 0.18, hip[2] - 0.30], d = [0.10, -cos(pitch), sin(pitch)], at = (r) => [piv[0] + d[0] * r, piv[1] + d[1] * r, piv[2] + d[2] * r];
      const top = at(-0.72), mid = at(0.02), rel = (p) => [p[0] - hip[0], p[1] - hip[1], p[2] - hip[2]];
      m.rod(top, at(1.02), 0.015, DARK, 5).rod([top[0] - 0.05, top[1], top[2]], [top[0] + 0.05, top[1], top[2]], 0.016, DARK, 5).box(0.19, 0.42, 0.018, ACC, X(...at(1.2), -pitch, 0, 0.1));
      person(m, hip, 0, { pose: 'stand', lean, hands: [rel(top), rel(mid)], hair: S('#6a4a2c', 0.9), k: 1 }); return m;
    };
    lamp(b, 0, 1.95, 0.05 * L + 0.05, LW, 0, 180);
    return { hull: b, morph: [key(-0.5, 1, 0.34), key(0.42, 1, 0.12), key(0.42, -0.9, 0.05), key(-0.5, -0.9, 0.22)], foam: foamGeo(F, { ridge: 0.03, churn: 0.4, wake: 1.0 }) };
  } };

TYPES.ferry = { length: 45, beam: 8.6, height: 12.5, ref: 5.5,
  pal: [['#f6f7f5', '#1c4a86', '#fff', '#2f7d8c'], ['#f6f7f5', '#a3242e', '#fff', '#c98a2c'], ['#f7f6f1', '#1f6f66', '#fff', '#44607c'], ['#f6f7f5', '#27364a', '#fff', '#b04a3a']],
  build(L, B, seed, hi) {
    const F = hullForm({ L, B, stem: 0.05, flare: 0.05, camber: 0.04, boot: 0.22, beam: [[0, 0.06, 0.16, 0.3, 0.8, 0.94, 1], [0.03, 0.34, 0.74, 0.98, 1, 0.9, 0.72]], keel: [[0, 0.04, 0.2, 0.85, 1], [0.6, -0.3, -1.25, -1.25, -0.25]], sheer: [[0, 0.15, 0.35, 0.9, 1], [3.1, 2.35, 1.85, 1.8, 1.95]], full: [[0, 0.2, 0.5, 1], [1.3, 1.9, 3.6, 3]] });
    const b = mk(), hb = B / 2, z = (f) => f * L; F.shell(b, [[0, HULL], [0.35, ACC], [0.62, HULL]], 26, S('#2a3b49', 0.6)); F.deck(b, S('#8fa09a', 0.85), null, 18);
    const D1 = 1.8, D2 = 4.35, D3 = 6.85, W = hb * 0.92;
    // bulwark at the bow is the sheer itself; main saloon, upper saloon, wheelhouse
    house(b, [[-W * 0.42, z(-0.335)], [W * 0.42, z(-0.335)], [W * 0.84, z(-0.29)], [W, z(-0.22)], [W, z(0.36)], [W * 0.8, z(0.405)], [-W * 0.8, z(0.405)], [-W, z(0.36)], [-W, z(-0.22)], [-W * 0.84, z(-0.29)]], D1 - 0.1, D2, HULL, { win: { y0: D1 + 0.75, y1: D2 - 0.42, step: 1.62, gap: 0.3, min: 1.2 }, roof: 0.28, th: 0.14, rst: S('#dfe2df', 0.7) });
    const W2 = hb * 0.80; house(b, [[-W2 * 0.55, z(-0.265)], [W2 * 0.55, z(-0.265)], [W2, z(-0.205)], [W2, z(0.075)], [-W2, z(0.075)], [-W2, z(-0.205)]], D2 + 0.14, D3, HULL, { win: { y0: D2 + 0.95, y1: D3 - 0.4, step: 1.62, gap: 0.3, min: 1.2 }, roof: 0.3, th: 0.13, rst: S('#dfe2df', 0.7) });
    const W3 = hb * 0.46; house(b, [[-W3 * 0.6, z(-0.222)], [W3 * 0.6, z(-0.222)], [W3, z(-0.185)], [W3, z(-0.105)], [-W3, z(-0.105)], [-W3, z(-0.185)]], D3 + 0.13, D3 + 2.25, HULL, { inset: -0.1, win: { y0: D3 + 1.05, y1: D3 + 1.95, step: 1.15, gap: 0.14, min: 0.8 }, roof: 0.35, th: 0.12, rst: ACC });
    b.box(W * 2.02, 0.16, z(0.5), ACC, X(0, D2 + 0.07, z(0.085)));                              // stripe at the deck edge
    // railings: deck edge of the upper deck, bow, stern, roof
    const rail = (P, y, h = 1.05, closed = false) => { const n = P.length; for (let i = 0; i < n; i++) { const p = P[i], q = P[(i + 1) % n], yy = typeof y === 'function' ? y : () => y; b.rod([p[0], yy(p[1]), p[1]], [p[0], yy(p[1]) + h, p[1]], 0.03, WHITE, 3); if (i < n - 1 || closed) { const l = hypot(q[0] - p[0], q[1] - p[1]), m = Math.floor(l / 1.7); for (let k = 1; k < m; k++) { const x = lerp(p[0], q[0], k / m), v = lerp(p[1], q[1], k / m); b.rod([x, yy(v), v], [x, yy(v) + h, v], 0.022, WHITE, 3); } for (const f of hi ? [1, 0.68, 0.36] : [1, 0.5]) b.rod([p[0], yy(p[1]) + h * f, p[1]], [q[0], yy(q[1]) + h * f, q[1]], f === 1 ? 0.03 : 0.016, WHITE, 3); } } };
    const e = W + 0.15; rail([[e, z(-0.2)], [e, z(0.36)], [W * 0.8, z(0.41)], [-W * 0.8, z(0.41)], [-e, z(0.36)], [-e, z(-0.2)]], D2 + 0.14);
    for (const s of [-1, 1]) { const P = [[0.05, z(-0.488)], ...[-0.45, -0.4, -0.35, -0.3].map((f) => [F.beam(z(f)) - 0.12, z(f)])].map(([x, v]) => [s * x, v]); rail(P, (v) => F.sheer(v), 0.95); }
    rail([[-F.beam(z(0.43)) + 0.12, z(0.42)], [-F.beam(z(0.49)) + 0.1, z(0.49)], [F.beam(z(0.49)) - 0.1, z(0.49)], [F.beam(z(0.43)) - 0.12, z(0.42)]], F.sheer(z(0.46)), 1.0);
    // sun deck: awning on posts, benches, funnel
    b.box(W * 1.7, 0.09, z(0.15), ACC, X(0, D3 + 0.02, z(0.165))); for (const s of [-1, 1]) for (const f of [0.1, 0.165, 0.23]) b.rod([s * W * 0.8, D2 + 0.14, z(f)], [s * W * 0.8, D3, z(f)], 0.04, WHITE, 4);
    const nb = max(2, Math.round(L * 0.24 / 2.1)); for (let i = 0; i < nb; i++) for (const s of [-1, 1]) { const q = z(0.115) + i * 2.1; b.box(1.9, 0.07, 0.42, TEAK, X(s * 1.75, D2 + 0.6, q)).box(1.9, 0.42, 0.06, TEAK, X(s * 1.75, D2 + 0.86, q + 0.22)).box(1.5, 0.42, 0.08, DARK, X(s * 1.75, D2 + 0.36, q)); }
    b.loft([{ y: 0, w: 0.75, d: 1.15 }, { y: 1.1, w: 0.7, d: 1.05, z: 0.12 }, { y: 1.11, w: 0.71, d: 1.06, z: 0.12, st: ACC }, { y: 1.65, w: 0.68, d: 1.0, z: 0.2, st: ACC }, { y: 1.66, w: 0.66, d: 0.98, z: 0.2, st: DARK }, { y: 1.85, w: 0.6, d: 0.9, z: 0.22, st: DARK }, { y: 1.86, w: 0, d: 0, z: 0.22, st: DARK }], HULL, X(0, D3 + 0.1, z(0.02)), 14);
    // mast with radar, green ball by day, lamps
    const mt = z(-0.125), my = D3 + 2.3; b.rod([0, my, mt], [0, my + 3.1, mt + 0.3], 0.09, WHITE, 6, 0.05).rod([-0.95, my + 1.75, mt + 0.17], [0.95, my + 1.75, mt + 0.17], 0.03, WHITE, 4).box(1.5, 0.1, 0.14, WHITE, X(0, my + 0.95, mt - 0.25)).ball(0.42, S('#0c8a3a', 0.45), X(0.95, my + 1.25, mt + 0.17), hi ? 14 : 10).rod([0.95, my + 1.6, mt + 0.17], [0.95, my + 1.75, mt + 0.17], 0.01, DARK, 3);
    // life rafts, life buoys, fender strip, doors, anchor, flags
    for (const s of [-1, 1]) {
      for (const f of [-0.06, -0.02]) b.cyl(0.3, 0.3, 1.15, WHITE, X(s * W2 * 0.72, D3 + 0.45, z(f), PI / 2), 10);
      for (const f of [-0.15, 0.05, 0.25]) b.geo(new THREE.TorusGeometry(0.33, 0.075, 5, 12), S('#e2521c', 0.6), X(s * (e + 0.05), D2 + 0.75, z(f), 0, PI / 2, 0));
      b.box(0.14, 0.16, z(0.62), DARK, X(s * (hb + 0.02), 1.42, z(0.08))).box(0.03, 1.95, 1.25, ACC, X(s * (W + 0.03), D1 + 1.0, z(0.12))).box(0.03, 1.95, 1.25, ACC, X(s * (W + 0.03), D1 + 1.0, z(-0.13)));
      b.cyl(0.13, 0.13, 0.1, DARK, X(s * F.half(z(-0.44), 1.9), 1.95, z(-0.44), 0, 0, PI / 2), 8);
    }
    flag(b, 1.9, F.sheer(z(0.5)) + 0.5, z(0.49), 1.7); b.rod([0, 3.0, z(-0.49)], [0, 5.1, z(-0.497)], 0.03, WHITE, 4);
    b.grid(3, 1, (u, v) => [0.05 * sin(u * 5) * u, 4.35 + v * 0.7, z(-0.495) + u * 1.0], ACC); b.grid(3, 1, (u, v) => [0.05 * sin(u * 5) * u, 4.35 + v * 0.7, z(-0.495) + u * 1.0], ACC, { flip: true });
    // passengers
    const r = rng(1234 + (seed | 0) * 97), CO = [CLOTH, S('#d8d4c6', 0.9), S('#a83a3a', 0.9), S('#3f5f86', 0.9), S('#d8b03c', 0.9), S('#55705a', 0.9)];
    const nP = hi ? 17 : 10; for (let i = 0; i < nP; i++) {
      const s = i % 2 ? 1 : -1, o = { tiny: true, vest: null, top: CO[(r() * 6) | 0], hair: S(['#3a2b20', '#a57b42', '#6f6c68', '#ded9cc'][(r() * 4) | 0], 0.9), k: 0.93 + r() * 0.1 };
      if (i < 5) person(b, [s * W * 0.93, D2 + 1.0, z(0.1 + r() * 0.24)], -s * PI / 2, { ...o, pose: 'stand', hands: [[-0.2, 0.18, -0.25], [0.2, 0.18, -0.25]] });
      else if (i < 7) person(b, [s * (0.8 + r()), F.sheer(z(-0.39)) + 0.86, z(-0.39 + r() * 0.02)], r() - 0.5, { ...o, pose: 'stand' });
      else person(b, [s * (1.1 + r() * 1.25), D2 + 0.72, z(0.115) + ((r() * nb) | 0) * 2.1 + 0.05], 0, o);
    }
    sidelights(b, W3 + 0.45, D3 + 1.5, z(-0.17)); lamp(b, 0, my + 2.3, mt - 0.1, LW, 0, 112.5); lamp(b, 0, my + 3.3, mt + 0.3, GREEN, 0, 180); lamp(b, 0, 3.6, z(0.5) + 0.1, LW, 180, 67.5);
    return { hull: b, foam: foamGeo(F, { ridge: 0.42, width: 0.24, churn: 1.2, wake: 1.3 }) };
  } };

// ───────────────────────── geometry cache
function geometries(type, L, B, hi, variant) {
  const key = [type, L, B, hi, variant].join(); let G = geos.get(key); if (G) return G;
  const r = TYPES[type].build(L, B, variant, hi); G = { ...r };
  for (const k of ['hull', 'main', 'jib', 'crew']) if (r[k]) G[k] = r[k].geometry();
  if (r.morph) {
    const [a, ...rest] = r.morph.map((b) => b.geometry()); a.morphTargetsRelative = false;
    a.morphAttributes.position = rest.map((g) => g.attributes.position); a.morphAttributes.normal = rest.map((g) => g.attributes.normal); G.morph = a;
  }
  for (const k of ['hull', 'main', 'jib', 'crew', 'morph', 'foam']) if (G[k]) G[k].computeBoundingSphere();
  G.foam.boundingSphere.radius *= 1.1; geos.set(key, G); return G;
}
export const VESSEL_TYPES = Object.keys(TYPES);
export function disposeVesselCache() { for (const G of geos.values()) for (const k of ['hull', 'main', 'jib', 'crew', 'morph', 'foam']) if (G[k]) G[k].dispose(); for (const m of mats.values()) m.dispose(); geos.clear(); mats.clear(); }

export function createVessel(type, { seed = 1, quality = 'high', length, beam } = {}) {
  const D = TYPES[type]; if (!D) throw new Error('unknown vessel type: ' + type);
  const h = Math.imul((seed | 0) + 0x9e3779b9, 0x85ebca6b) >>> 0, rnd = rng((((h ^ (h >>> 13)) >>> 0) % 2147483646) + 1); rnd(); rnd();
  const pal = D.pal[(rnd() * D.pal.length) | 0], phase0 = rnd(), hi = quality !== 'low', L = length || D.length, B = beam || D.beam;
  const G = geometries(type, L, B, hi, type === 'ferry' ? (rnd() * 3) | 0 : 0);
  const group = new THREE.Group(), body = new THREE.Group(); group.name = 'vessel-' + type; group.add(body);
  const solid = [], cloth = [];
  const mesh = (g, list, parent = body) => { const m = new THREE.Mesh(g, material(pal, false, list === cloth)); m.castShadow = true; m.receiveShadow = list !== cloth; list.push(m); parent.add(m); return m; };
  mesh(G.hull, solid).name = type;
  let main = null, jib = null, jibG = null, crew = null, morph = null;
  if (G.main) { main = mesh(G.main, cloth); main.position.set(...G.mainAt); main.name = 'main'; }
  if (G.jib) { jibG = new THREE.Group(); const a = new V3(...G.stay[0]), d = new V3(...G.stay[1]).sub(a).normalize(); jibG.position.copy(a); jibG.quaternion.setFromUnitVectors(new V3(0, 1, 0), d); body.add(jibG); jib = mesh(G.jib, cloth, jibG); jib.name = 'jib'; }
  if (G.crew) { crew = mesh(G.crew, solid); crew.name = 'crew'; }
  if (G.morph) { morph = mesh(G.morph, solid); morph.name = 'crew'; }
  const fm = foamMaterial(), foam = new THREE.Mesh(G.foam, fm), fu = fm.userData.u; foam.renderOrder = 1; foam.name = 'foam'; group.add(foam); fu.uL.value = type === 'ferry' ? 0.5 : 1;
  const st = { boom: 0.3, side: 1, heel: 0, time: 0, speed: 0, windSpeed: 5, night: false }; let belly = 1, windward = -1, last = null, night = false, stroke = phase0;
  const signed = (x) => (abs(x) < 0.06 ? (x < 0 ? -0.06 : 0.06) : x);
  function set(o) {
    for (const k in st) if (o[k] !== undefined && o[k] === o[k]) st[k] = o[k];
    const snap = last === null || st.time < last || st.time - last > 1, dt = snap ? 0 : st.time - last; last = st.time; const ease = (r) => (snap ? 1 : 1 - Math.exp(-dt * r));
    const v = abs(st.speed), side = st.side < 0 ? -1 : 1;
    body.rotation.z = -st.heel; if (G.trim) body.rotation.x = G.trim * sstep(1.5, 7, v) * 1.3;
    if (main) {
      belly += (side - belly) * ease(3.5); const fl = 0.025 * sstep(0.35, 0, abs(belly)) * sin(st.time * 14);
      main.rotation.y = st.boom + fl; main.scale.x = signed(belly);
      jib.rotation.y = side * (0.16 + 0.62 * min(abs(st.boom), 1.2)) * abs(belly); jib.scale.x = signed(belly);
    }
    if (crew) { windward += (-side - windward) * ease(2.2); crew.scale.x = signed(windward); }
    if (morph) {                       // catch, pull, finish, forward again; rests when the boat stands still
      stroke += dt * sstep(0.05, 0.5, v) / D.cycle; const p = (stroke % 1 + 1) % 1, m = morph.morphTargetInfluences, pull = p < 0.42 ? sstep(0, 0.42, p) : 1 - sstep(0.5, 0.95, p), up = p < 0.42 ? 0 : p < 0.5 ? (p - 0.42) / 0.08 : p < 0.93 ? 1 : (1 - p) / 0.07;
      m[0] = pull * (1 - up); m[1] = pull * up; m[2] = (1 - pull) * up;
    }
    const s = clamp(v / D.ref, 0, 1.3); foam.visible = v > 0.12; fu.uS.value = s; fu.uD.value = snap ? fu.uD.value : (fu.uD.value + dt * v) % 500;
    if (!!st.night !== night) { night = !!st.night; for (const m of solid) m.material = material(pal, night, false); for (const m of cloth) m.material = material(pal, night, true); }
  }
  set({});
  last = null;
  return { group, set, dims: { length: L, beam: B, height: D.height }, dispose() { fm.dispose(); group.removeFromParent(); } };
}

/** People for another boat model, one mesh: seats [{at:[x,y,z] hip, yaw, pose, lean, hands, k}] */
export function createCrew(seats) {
  const b = mk(), looks = [{ hat: S('#ecebe4', 0.9) }, { hair: S('#8a6238', 0.9), top: S('#d8d4c8', 0.9) }, { hair: S('#2b221c', 0.9) }];
  seats.forEach((s, i) => person(b, s.at, s.yaw, { ...looks[i % 3], ...s }));
  const m = new THREE.Mesh(b.geometry(), material(TYPES.yacht.pal[0], false, false)); m.castShadow = m.receiveShadow = true; m.name = 'crew'; return m;
}
