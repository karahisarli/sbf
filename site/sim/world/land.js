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

export async function loadLand(base, harbour) {
  const meta = await (await fetch(base + 'data/terrain.json')).json(), { far: F, near: N } = meta;
  const [far, near] = await Promise.all([unpack(base + 'data/terrain-far.bin', F.az, F.rings), unpack(base + 'data/terrain-near.bin', N.n, N.n)]);
  const n = N.n, half = (n - 1) / 2 * N.step, lr = Math.log(F.r1 / F.r0) / (F.rings - 1);

  // signed distance to the shore (positive on land), smoothed so the 24 m grid does not show
  const cham = inside => { const d = new Float32Array(n * n); for (let i = 0; i < d.length; i++) d[i] = inside(near[i]) ? 1e4 : 0;
    const pass = (s, e, st, o) => { for (let y = s; y !== e; y += st) for (let x = s; x !== e; x += st) { const i = y * n + x; for (const [dx, dy, c] of o) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < n && Y < n) d[i] = Math.min(d[i], d[Y * n + X] + c); } } };
    pass(0, n, 1, [[-1, 0, 1], [0, -1, 1], [-1, -1, 1.41], [1, -1, 1.41]]); pass(n - 1, -1, -1, [[1, 0, 1], [0, 1, 1], [1, 1, 1.41], [-1, 1, 1.41]]); return d; };
  const dl = cham(h => h > 0), dw = cham(h => h <= 0); let sd = new Float32Array(n * n);
  for (let i = 0; i < sd.length; i++) sd[i] = (dl[i] > 0 ? dl[i] - .5 : -(dw[i] - .5)) * N.step;
  for (let k = 0; k < 2; k++) { const o = new Float32Array(sd); for (let y = 1; y < n - 1; y++) for (let x = 1; x < n - 1; x++) { const i = y * n + x; o[i] = (sd[i] * 4 + (sd[i - 1] + sd[i + 1] + sd[i - n] + sd[i + n]) * 2 + sd[i - n - 1] + sd[i - n + 1] + sd[i + n - 1] + sd[i + n + 1]) / 16; } sd = o; }

  const bil = (a, x, z) => { let u = (x + half) / N.step, v = (z + half) / N.step; u = Math.min(Math.max(u, 0), n - 1.001); v = Math.min(Math.max(v, 0), n - 1.001);
    const i = u | 0, j = v | 0, f = u - i, g = v - j, o = j * n + i; return lerp(lerp(a[o], a[o + 1], f), lerp(a[o + n], a[o + n + 1], f), g); };
  const farH = (x, z) => { const r = Math.hypot(x, z); let a = Math.atan2(x, -z) / (2 * Math.PI) * F.az; if (a < 0) a += F.az; const k = Math.min(Math.max(Math.log(r / F.r0) / lr, 0), F.rings - 1.001), j = k | 0, g = k - j, i = a | 0, f = a - i, i0 = i % F.az, i1 = (i + 1) % F.az;
    return lerp(lerp(far[j * F.az + i0], far[j * F.az + i1], f), lerp(far[(j + 1) * F.az + i0], far[(j + 1) * F.az + i1], f), g); };

  const no = noise2(9), no2 = noise2(21), sh = harbour.shoreZ, b = harbour.basin, steg = harbour.walls.find(w => w.id === 'uebungssteg');
  const wiggle = x => { const k = step01(b.x1 + 8, b.x1 + 45, Math.abs(x)) * (steg ? step01(6, 30, Math.abs(x - steg.a[0])) : 1); return k * ((no(x / 34, 3.3) - .5) * 15 + (no(x / 11, 8.1) - .5) * 5); };
  const local = (x, z) => step01(430, 230, Math.abs(x)) * step01(520, 340, Math.abs(z));
  // distance to the shore line, positive on land
  function shore(x, z) { const w = local(x, z); let s = w < 1 ? bil(sd, x, z) + (no(x / 26, z / 26) - .5) * 14 * (1 - w) : 0; if (w > 0) s = lerp(s, sh + wiggle(x) - z, w); return s; }
  const deep = d => 3 * (1 - Math.exp(-d / 9)) + .012 * d + Math.max(0, d - 95) * .055;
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
  return { meta, far, farH, height, depthAt, shore, half };
}
