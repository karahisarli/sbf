// Heights and depths: real elevation data blended with the invented harbour. No rendering here.
import { step01, lerp, noise2 } from './shared.js';

async function unpack(url, w, h) {
  const res = await fetch(url); if (!res.ok) throw new Error(url + ' ' + res.status);
  const b = new Uint8Array(await new Response(res.body.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  const n = w * h, q = new Int32Array(n), out = new Float32Array(n);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    const z = b[i] | b[n + i] << 8, d = z & 1 ? -((z + 1) >> 1) : z >> 1;
    q[i] = d + (x ? q[i - 1] : 0) + (y ? q[i - w] : 0) - (x && y ? q[i - w - 1] : 0);
    out[i] = q[i] < 400 ? q[i] / 4 : 100 + (q[i] - 400) * 1.5;
  }
  return out;
}

export function undm(v) { const o = []; let x = 0, z = 0; for (let i = 0; i < v.length; i += 2) { x += v[i]; z += v[i + 1]; o.push([x / 10, z / 10]); } return o; } // lines are stored as steps in decimetres

const deep = d => 3 * (1 - Math.exp(-d / 9)) + .012 * d + Math.max(0, d - 95) * .055; // invented bottom: depth against distance from the shore
function samplers({ F, N, far, n, half, lr }) {
  const bil = (a, x, z) => { let u = (x + half) / N.step, v = (z + half) / N.step; u = Math.min(Math.max(u, 0), n - 1.001); v = Math.min(Math.max(v, 0), n - 1.001);
    const i = u | 0, j = v | 0, f = u - i, g = v - j, o = j * n + i; return lerp(lerp(a[o], a[o + 1], f), lerp(a[o + n], a[o + n + 1], f), g); };
  const farH = (x, z) => { const r = Math.hypot(x, z); let a = Math.atan2(x, -z) / (2 * Math.PI) * F.az; if (a < 0) a += F.az; const k = Math.min(Math.max(Math.log(r / F.r0) / lr, 0), F.rings - 1.001), j = k | 0, g = k - j, i = a | 0, f = a - i, i0 = i % F.az, i1 = (i + 1) % F.az;
    return lerp(lerp(far[j * F.az + i0], far[j * F.az + i1], f), lerp(far[(j + 1) * F.az + i0], far[(j + 1) * F.az + i1], f), g); };
  return { bil, farH };
}

export async function loadLand(base, harbour) {
  const meta = await (await fetch(base + 'data/terrain.json')).json(), { far: F, near: N } = meta, file = harbour.geo ? `data/ports/${harbour.id}-` : 'data/terrain-';
  if (harbour.geo) meta.origin = { lat: harbour.lat, lon: harbour.lon };
  const [far, near] = await Promise.all([unpack(base + file + 'far.bin', F.az, F.rings), unpack(base + file + 'near.bin', N.n, N.n)]);
  const n = N.n, half = (n - 1) / 2 * N.step, lr = Math.log(F.r1 / F.r0) / (F.rings - 1);

  if (harbour.geo) return portLand({ meta, far, near, harbour, n, half, lr });

  // signed distance to the shore (positive on land), smoothed so the 24 m grid does not show
  const cham = inside => { const d = new Float32Array(n * n); for (let i = 0; i < d.length; i++) d[i] = inside(near[i]) ? 1e4 : 0;
    const pass = (s, e, st, o) => { for (let y = s; y !== e; y += st) for (let x = s; x !== e; x += st) { const i = y * n + x; for (const [dx, dy, c] of o) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < n && Y < n) d[i] = Math.min(d[i], d[Y * n + X] + c); } } };
    pass(0, n, 1, [[-1, 0, 1], [0, -1, 1], [-1, -1, 1.41], [1, -1, 1.41]]); pass(n - 1, -1, -1, [[1, 0, 1], [0, 1, 1], [1, 1, 1.41], [-1, 1, 1.41]]); return d; };
  const dl = cham(h => h > 0), dw = cham(h => h <= 0); let sd = new Float32Array(n * n);
  for (let i = 0; i < sd.length; i++) sd[i] = (dl[i] > 0 ? dl[i] - .5 : -(dw[i] - .5)) * N.step;
  for (let k = 0; k < 2; k++) { const o = new Float32Array(sd); for (let y = 1; y < n - 1; y++) for (let x = 1; x < n - 1; x++) { const i = y * n + x; o[i] = (sd[i] * 4 + (sd[i - 1] + sd[i + 1] + sd[i - n] + sd[i + n]) * 2 + sd[i - n - 1] + sd[i - n + 1] + sd[i + n - 1] + sd[i + n + 1]) / 16; } sd = o; }

  const { bil, farH } = samplers({ F, N, far, n, half, lr });

  const no = noise2(9), no2 = noise2(21), sh = harbour.shoreZ, b = harbour.basin, steg = harbour.walls.find(w => w.id === 'uebungssteg');
  const wiggle = x => { const k = step01(b.x1 + 8, b.x1 + 45, Math.abs(x)) * (steg ? step01(6, 30, Math.abs(x - steg.a[0])) : 1); return k * ((no(x / 34, 3.3) - .5) * 15 + (no(x / 11, 8.1) - .5) * 5); };
  const local = (x, z) => step01(430, 230, Math.abs(x)) * step01(520, 340, Math.abs(z));
  // distance to the shore line, positive on land
  function shore(x, z) { const w = local(x, z); let s = w < 1 ? bil(sd, x, z) + (no(x / 26, z / 26) - .5) * 14 * (1 - w) : 0; if (w > 0) s = lerp(s, sh + wiggle(x) - z, w); return s; }
  function height(x, z) { // metres above the lake, negative under water
    const r = Math.hypot(x, z); if (r > 2500) { const h = farH(x, z); return h > .2 ? h : -90; }
    const s = shore(x, z); let h;
    if (s <= 0) h = -Math.min(90, deep(-s));
    else {
      const w = local(x, z), real = bil(near, x, z), loc = 2.1 + Math.max(0, s - 60) * .006 + (no2(x / 40, z / 40) - .5) * 1.0, inland = Math.max(lerp(real, Math.min(loc, real + 2), w), 1.3);
      h = Math.min(.16 * s, lerp(.8 + s * .03, inland, step01(0, 70, s))) + (no2(x / 9, z / 9) - .5) * .35 * step01(4, 20, s);
      if (r > 2300) h = lerp(h, Math.max(farH(x, z), .3), step01(2300, 2500, r));
    }
    // the basin and the paved ground around it
    const dx = Math.max(b.x0 - x, x - b.x1), dz = Math.max(b.z0 - z, z - b.z1), out = Math.max(dx, dz);
    if (z < sh + 8 && out < 26) { const land = z < sh ? 1.15 : null; if (out < 4.5) return out < 3.2 ? -b.depth : -1.5; if (land != null && s > 0) h = lerp(land, h, step01(9, 26, out)); }
    else if (out <= 0) return -b.depth;
    return h;
  }
  const depthAt = (x, z) => { const inB = x > b.x0 - 1.5 && x < b.x1 + 1.5 && z > b.z0 - 1.5 && z <= b.z1; return inB ? b.depth : z < sh && x > b.x0 - 4.6 && x < b.x1 + 4.6 && z > b.z0 - 4.6 ? -1.2 : -height(x, z); };
  const calmAt = (x, z) => { const k = step01(-61, -58, x) * (1 - step01(58, 61, x)) * (1 - step01(-1.5, 1.5, z)); return lerp(1, .09 + .42 * Math.exp(-Math.hypot(x, z) / 17), k); }; // sheltered water inside the breakwaters
  return { meta, far, farH, height, depthAt, drawDepth: depthAt, calmAt, shore, half };
}

// ---- real ports: shoreline from mapped polygons
const within = (P, x, z) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [ax, az] = P[i], [bx, bz] = P[j]; if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) c = !c; } return c; };
const toSeg = (x, z, a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], k = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(x - a[0] - dx * k, z - a[1] - dz * k); };
function grid(R, step) { // square map of distances round the origin
  const n = Math.round(2 * R / step), at = i => (i + .5) * step - R;
  const splat = (d, segs, reach) => { for (const [a, b] of segs) { const i0 = Math.max(0, Math.floor((Math.min(a[0], b[0]) - reach + R) / step)), i1 = Math.min(n - 1, Math.ceil((Math.max(a[0], b[0]) + reach + R) / step)), j0 = Math.max(0, Math.floor((Math.min(a[1], b[1]) - reach + R) / step)), j1 = Math.min(n - 1, Math.ceil((Math.max(a[1], b[1]) + reach + R) / step)); for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const q = toSeg(at(i), at(j), a, b); if (q < reach && q < d[j * n + i]) d[j * n + i] = q; } } return d; };
  const spread = d => { const pass = (s, e, st, o) => { for (let y = s; y !== e; y += st) for (let x = s; x !== e; x += st) { let v = d[y * n + x]; for (const [dx, dy, c] of o) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < n && Y < n) v = Math.min(v, d[Y * n + X] + c * step); } d[y * n + x] = v; } }; pass(0, n, 1, [[-1, 0, 1], [0, -1, 1], [-1, -1, 1.414], [1, -1, 1.414]]); pass(n - 1, -1, -1, [[1, 0, 1], [0, 1, 1], [1, 1, 1.414], [-1, 1, 1.414]]); return d; };
  const fill = rings => { const m = new Uint8Array(n * n); for (let j = 0; j < n; j++) { const z = at(j), xs = []; for (const P of rings) for (let i = 0, k = P.length - 1; i < P.length; k = i++) { const [ax, az] = P[i], [bx, bz] = P[k]; if ((az > z) !== (bz > z)) xs.push((bx - ax) * (z - az) / (bz - az) + ax); } xs.sort((p, q) => p - q); for (let q = 0; q + 1 < xs.length; q += 2) { const e = Math.min(n - 1, Math.floor((xs[q + 1] + R) / step - .5)); for (let i = Math.max(0, Math.ceil((xs[q] + R) / step - .5)); i <= e; i++) m[j * n + i] = 1; } } return m; };
  const get = (d, x, z) => { const u = Math.min(Math.max((x + R) / step - .5, 0), n - 1.001), v = Math.min(Math.max((z + R) / step - .5, 0), n - 1.001), i = u | 0, j = v | 0, f = u - i, g = v - j, o = j * n + i; return (d[o] * (1 - f) + d[o + 1] * f) * (1 - g) + (d[o + n] * (1 - f) + d[o + n + 1] * f) * g; };
  return { n, R, step, at, splat, spread, fill, get, empty: () => new Float32Array(n * n).fill(1e4) };
}

function portLand({ meta, far, near, harbour, n, half, lr }) {
  const { bil, farH } = samplers({ F: meta.far, N: meta.near, far, n, half, lr }), rings = harbour.geo.water.map(undm), basin = harbour.basin, no = noise2(9), no2 = noise2(21), B = 3100;
  const segs = rings.flatMap(P => P.map((p, i) => [p, P[(i + 1) % P.length]])).filter(([a, b]) => !([0, 1].some(k => Math.abs(a[k]) > B && Math.abs(b[k]) > B && a[k] * b[k] > 0))); // the frame of the cut-out is no shore
  const signed = (R, step) => { const g = grid(R, step), d = g.spread(g.splat(g.empty(), segs, step * 3)), m = g.fill(rings); for (let i = 0; i < d.length; i++) if (m[i]) d[i] = -d[i]; return (x, z) => g.get(d, x, z); };
  const fine = signed(700, 2), coarse = signed(3072, 12), gq = grid(700, 2), hard = harbour.walls.filter(w => w.kind === 'quay').map(w => [w.a, w.b]), qd = gq.splat(gq.empty(), hard, 34);
  const bd = (() => { const g = grid(700, 2), P = basin.polygon, d = g.spread(g.splat(g.empty(), P.map((p, i) => [p, P[(i + 1) % P.length]]), 6)), m = g.fill([P]); for (let i = 0; i < d.length; i++) if (m[i]) d[i] = -d[i]; return (x, z) => Math.max(Math.abs(x), Math.abs(z)) > 690 ? 1e3 : g.get(d, x, z); })();
  const edge = (x, z) => Math.max(Math.abs(x), Math.abs(z)), quayD = (x, z) => edge(x, z) > 695 ? 1e4 : Math.min(gq.get(qd, x, z), 34);
  function shore(x, z) { const e = edge(x, z); return e < 600 ? fine(x, z) : e > 690 ? coarse(x, z) : lerp(fine(x, z), coarse(x, z), step01(600, 690, e)); }
  const wet = (x, z, s) => { let d = deep(Math.max(-s, 0)); const b = bd(x, z); if (b < 12) d = Math.max(d, basin.depth * step01(12, 4, b)); return Math.min(90, d); };
  function height(x, z) {
    const r = Math.hypot(x, z); if (r > 2500) { const h = farH(x, z); return h > .2 ? h : -90; }
    const s = shore(x, z), q = quayD(x, z); if (s <= 0) return -wet(x, z, s);
    const real = Math.max(bil(near, x, z), 1.3); let h = Math.min(.16 * s, lerp(.8 + s * .03, real, step01(0, 70, s))) + (no2(x / 9, z / 9) - .5) * .3 * step01(4, 20, s) * step01(24, 60, q);
    if (r > 2300) h = lerp(h, Math.max(farH(x, z), .3), step01(2300, 2500, r));
    if (q < 34) { if (q < 5.5) return -1.5; h = q < 14 ? 1.1 : lerp(1.1, h, step01(14, 34, q)); }
    return h;
  }
  const depthAt = (x, z) => { const s = shore(x, z); return s <= 0 ? wet(x, z, s) : -Math.max(.05, height(x, z)) - (quayD(x, z) < 5.5 ? 1.2 : 0); };
  const drawDepth = (x, z) => { const s = shore(x, z); if (s <= 0 && s > -8 && quayD(x, z) < -s + 5) return Math.max(2.2, wet(x, z, s)); return s <= 0 ? wet(x, z, s) : quayD(x, z) < 5.5 && s < 7 ? 2.2 : -height(x, z); }; // the lake runs on under the quay so its edge stays sharp
  const { a, b } = harbour.entrance, gate = Math.hypot(b[0] - a[0], b[1] - a[1]) / 18;
  const calmAt = (x, z) => { const e = bd(x, z); if (e > 8) return 1; return lerp(.09 + .42 * Math.exp(-Math.max(0, Math.hypot(x, z) - gate * 5) / (17 * gate)), 1, step01(-6, 8, e)); };
  return { meta, far, farH, height, depthAt, drawDepth, calmAt, shore, quayD, half };
}
