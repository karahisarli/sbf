// German training dinghy (Ausbildungsjolle), fully procedural. Contract: docs/simulator.md
// Boat frame: bow -z, starboard +x, y up, origin = waterline midships. Metres, radians.
//
// Water in the cockpit: rig.waterMask is an invisible lid over the cockpit opening. It writes
// depth only and has renderOrder 5. Everything opaque of the boat is drawn before it (0), the
// water must be drawn after it: opaque water needs renderOrder >= 6.
// Then water behind the lid fails the depth test, so none shows in the cockpit. A transparent
// water (as in world/water.js) comes after all opaque meshes anyway, with any renderOrder.
//
// Draw calls: most meshes in `parts` are proxies on layer PROXY_LAYER. They keep their place and
// live vertices for labels (Box3, raycaster.layers.enable(PROXY_LAYER)), but are drawn merged in
// three batches (boat-paint, boat-wood, boat-moving). To highlight a part, give it another
// material and call mesh.layers.enable(0).
import * as THREE from 'three';

const { sin, cos, abs, min, max, sqrt, PI, exp, pow, hypot, atan2 } = Math;
const V3 = THREE.Vector3;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// ───────────────────────── dimensions
export const PROXY_LAYER = 31;
export const DIMS = {
  loa: 5.0, beam: 1.9, draftHull: 0.18, draftBoard: 1.15, mastTop: 7.06, mastZ: -0.85,
  gooseneck: [0, 1.2, -0.79], boomLength: 2.8, mainLuff: 5.6, mainFoot: 2.7, jibLuff: 4.2, jibFoot: 1.9,
  mainArea: 9.6, jibArea: 3.8, freeboardBow: 0.78, freeboardMid: 0.57, freeboardStern: 0.57,
};
const L2 = DIMS.loa / 2;
const MZ = DIMS.mastZ;
const GY = DIMS.gooseneck[1], GZ = DIMS.gooseneck[2];
const FLOOR = 0.055;
const CK0 = -0.5, CK1 = 2.12;          // cockpit opening fore/aft

function spline(xs, ys) {             // monotone cubic
  const n = xs.length, d = [], m = [];
  for (let i = 0; i < n - 1; i++) d[i] = (ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]);
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : 2 * d[i - 1] * d[i] / (d[i - 1] + d[i]);
  return (x) => {
    x = clamp(x, xs[0], xs[n - 1]);
    let i = 0; while (i < n - 2 && x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
    return ys[i] * (2 * t3 - 3 * t2 + 1) + m[i] * h * (t3 - 2 * t2 + t) + ys[i + 1] * (3 * t2 - 2 * t3) + m[i + 1] * h * (t3 - t2);
  };
}
const fB = spline([0, 0.03, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1], [0.022, 0.12, 0.3, 0.505, 0.665, 0.79, 0.88, 0.935, 0.95, 0.925, 0.87, 0.785]);
const fK = spline([0, 0.04, 0.1, 0.2, 0.35, 0.5, 0.7, 0.85, 1], [0.12, 0.0, -0.07, -0.13, -0.17, -0.18, -0.15, -0.09, -0.02]);
const fS = spline([0, 0.2, 0.4, 0.6, 0.8, 1], [0.79, 0.69, 0.612, 0.572, 0.562, 0.58]);
const fN = spline([0, 0.1, 0.3, 0.5, 0.8, 1], [1.3, 1.45, 1.95, 2.35, 2.7, 2.8]);
const tz = (z) => clamp((z + L2) / DIMS.loa, 0, 1);
const beamAt = (z) => fB(tz(z));
const sheerAt = (z) => fS(tz(z));
const camberAt = (z) => lerp(0.085, 0.035, sstep(-1.6, 0.2, z));
const deckY = (x, z) => { const b = beamAt(z), r = min(1, abs(x) / b); return sheerAt(z) + camberAt(z) * (1 - r * r); };
// half width of the cockpit opening
function openHalf(z) {
  const q = clamp((z - CK0) / (CK1 - CK0), 0, 1), w = min(0.665, beamAt(z) - 0.275);
  return w * pow(max(0, 1 - pow(abs(2 * q - 1), 12)), 0.5);
}
function hullPoint(t, a, out) {        // a: -1 port sheer .. 0 keel .. 1 starboard sheer
  const B = fB(t), K = fK(t), S = fS(t), n = fN(t), th = abs(a) * PI / 2;
  const sx = pow(sin(th), 2 / n), h = 1 - pow(cos(th), 2 / n);
  const x = B * sx * (1 - 0.09 * (1 - h) * sstep(0, 0.4, t)) * Math.sign(a);
  const rake = pow(1 - t, 5) * 0.42 * pow(1 - h, 1.7);
  out[0] = x; out[1] = K + (S - K) * h; out[2] = -L2 + t * DIMS.loa + rake;
  return out;
}

// ───────────────────────── static geometry builder
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _nm = new THREE.Matrix3();
function X(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  _q.setFromEuler(_e.set(rx, ry, rz));
  return new THREE.Matrix4().compose(new V3(x, y, z), _q, new V3(sx, sy, sz));
}
const col = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
const S = (hex, r = 0.5, m = 0) => ({ c: col(hex), r, m });
class Build {
  constructor() { this.p = []; this.n = []; this.uv = []; this.c = []; this.rm = []; this.i = []; }
  get count() { return this.p.length / 3; }
  vert(x, y, z, nx, ny, nz, u, v, st) {
    this.p.push(x, y, z); this.n.push(nx, ny, nz); this.uv.push(u, v);
    this.c.push(st.c[0], st.c[1], st.c[2]); this.rm.push(st.r, st.m);
  }
  geo(g, st, mat, uvFn) {
    const o = this.count, p = g.attributes.position, n = g.attributes.normal, v = new V3(), w = new V3();
    if (mat) _nm.getNormalMatrix(mat); else _nm.identity();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i); if (mat) v.applyMatrix4(mat);
      w.fromBufferAttribute(n, i).applyMatrix3(_nm).normalize();
      const u = uvFn ? uvFn(v, w) : [v.x, v.z];
      this.vert(v.x, v.y, v.z, w.x, w.y, w.z, u[0], u[1], st);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) this.i.push(o + g.index.getX(i));
    else for (let i = 0; i < p.count; i++) this.i.push(o + i);
    g.dispose(); return this;
  }
  box(w, h, d, st, mat) { return this.geo(new THREE.BoxGeometry(w, h, d), st, mat); }
  cyl(r0, r1, h, st, mat, n = 10) { return this.geo(new THREE.CylinderGeometry(r1, r0, h, n, 1), st, mat); }
  ball(r, st, mat, n = 10) { return this.geo(new THREE.SphereGeometry(r, n, max(6, n * 0.7 | 0)), st, mat); }
  // parametric patch; normal = d/du x d/dv, flip reverses
  grid(nu, nv, fn, st, { flip = false, uv = null, style = null } = {}) {
    const o = this.count, P = [];
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const q = fn(i / nu, j / nv, i, j); P.push([q[0], q[1], q[2]]); }
    const at = (i, j) => P[clamp(j, 0, nv) * (nu + 1) + clamp(i, 0, nu)];
    const near = (a, b) => abs(a[0] - b[0]) + abs(a[1] - b[1]) + abs(a[2] - b[2]) < 1e-6;
    const closed = near(at(0, nv >> 1), at(nu, nv >> 1));
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const a = closed && i === 0 ? at(nu - 1, j) : at(i - 1, j), b = closed && i === nu ? at(1, j) : at(i + 1, j);
      let c = at(i, j - 1), d = at(i, j + 1), e = a, f = b;
      if (near(a, b)) { const jj = j < nv / 2 ? j + 1 : j - 1; e = at(i - 1, jj); f = at(i + 1, jj); }
      const ux = f[0] - e[0], uy = f[1] - e[1], uz = f[2] - e[2], vx = d[0] - c[0], vy = d[1] - c[1], vz = d[2] - c[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = (hypot(nx, ny, nz) || 1) * (flip ? -1 : 1), q = at(i, j);
      const t = uv ? uv(i / nu, j / nv, q) : [q[0], q[2]];
      this.vert(q[0], q[1], q[2], nx / l, ny / l, nz / l, t[0], t[1], style ? style(i / nu, j / nv, q) : st);
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = o + j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
      if (flip) this.i.push(a, c, b, b, c, d); else this.i.push(a, b, c, b, d, c);
    }
    return this;
  }
  tube(pts, r, st, n = 8, closed = false) {
    const c = new THREE.CatmullRomCurve3(pts.map((p) => new V3(...p)), closed, 'catmullrom', 0.5);
    return this.geo(new THREE.TubeGeometry(c, max(2, (pts.length - 1) * (pts.length > 2 ? 5 : 1)), r, n, closed), st);
  }
  rod(a, b, r, st, n = 6, r2 = r) {
    const A = new V3(...a), B = new V3(...b), d = B.clone().sub(A), l = d.length();
    _q.setFromUnitVectors(new V3(0, 1, 0), d.normalize());
    return this.geo(new THREE.CylinderGeometry(r2, r, l, n, 1, !!this.open), st, new THREE.Matrix4().compose(A.add(B).multiplyScalar(0.5), _q, new V3(1, 1, 1)));
  }
  // stacked superellipse sections along y: {y, w, d, z, x, n, st}
  loft(secs, st, mat, ns = 16, sub = 1) {
    const b = new Build(), rows = secs.length - 1;
    b.grid(ns, rows, (u, v, i, j) => {
      const s = secs[j], a = u * PI * 2, e = 2 / (s.n || 2.6), ca = cos(a), sa = sin(a);
      return [(s.x || 0) + s.w * Math.sign(ca) * pow(abs(ca), e), s.y, (s.z || 0) + s.d * Math.sign(sa) * pow(abs(sa), e)];
    }, st, { flip: true, style: (u, v) => secs[Math.round(v * rows)].st || st });
    return this.merge(b, mat);
  }
  merge(b, mat) {
    const o = this.count, v = new V3();
    if (mat) _nm.getNormalMatrix(mat);
    for (let i = 0; i < b.count; i++) {
      v.fromArray(b.p, i * 3); if (mat) v.applyMatrix4(mat); this.p.push(v.x, v.y, v.z);
      v.fromArray(b.n, i * 3); if (mat) v.applyMatrix3(_nm).normalize(); this.n.push(v.x, v.y, v.z);
    }
    this.uv = this.uv.concat(b.uv); this.c = this.c.concat(b.c); this.rm = this.rm.concat(b.rm);
    for (const k of b.i) this.i.push(o + k);
    return this;
  }
  geometry() {
    for (let i = 0; i < this.n.length; i += 3) if (hypot(this.n[i], this.n[i + 1], this.n[i + 2]) < 0.5) { this.n[i] = this.n[i + 2] = 0; this.n[i + 1] = 1; } // collapsed ends: no NaN in the shader
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('aRM', new THREE.Float32BufferAttribute(this.rm, 2));
    g.setIndex(this.i);
    return g;
  }
  mesh(mat, name, cast = true, receive = true) {
    const m = new THREE.Mesh(this.geometry(), mat);
    m.name = name; m.castShadow = cast; m.receiveShadow = receive; return m;
  }
}

// ───────────────────────── dynamic geometry (ropes, people, telltales)
class Dyn {
  constructor() { this.b = new Build(); this.lofts = []; }
  loft(nr, ns, st) {                  // st: style or (ring, side) => style
    const o = this.b.count;
    for (let r = 0; r < nr; r++) for (let s = 0; s < ns; s++) this.b.vert(0, 0, 0, 0, 1, 0, 0, 0, typeof st === 'function' ? st(r, s / ns) : st);
    for (let r = 0; r < nr - 1; r++) for (let s = 0; s < ns; s++) {
      const a = o + r * ns + s, b = o + r * ns + (s + 1) % ns; this.b.i.push(a, b, a + ns, b, b + ns, a + ns);
    }
    const cs = new Float32Array(ns), sn = new Float32Array(ns);
    for (let s = 0; s < ns; s++) { cs[s] = cos(s / ns * 2 * PI); sn[s] = sin(s / ns * 2 * PI); }
    return { o, nr, ns, cs, sn };
  }
  rigid(b) { const o = this.b.count; this.b.merge(b); return { o, n: b.count, p: new Float32Array(b.p), nn: new Float32Array(b.n) }; }
  mesh(mat, name, radius = 9) {
    const m = this.b.mesh(mat, name); const g = m.geometry;
    g.attributes.position.setUsage(THREE.DynamicDrawUsage); g.attributes.normal.setUsage(THREE.DynamicDrawUsage);
    g.boundingSphere = new THREE.Sphere(new V3(0, 1.5, 0), radius);
    this.P = g.attributes.position.array; this.N = g.attributes.normal.array; this.g = g; this.b = null; this.m = m; return m;
  }
  // ring: centre c, axes A (ra), B (rb), A x B = direction of the loft; sl = slope of the normal along it
  ring(L, r, cx, cy, cz, A, ra, B, rb, sl = 0) {
    const P = this.P, N = this.N; let k = (L.o + r * L.ns) * 3;
    const tx = A.y * B.z - A.z * B.y, ty = A.z * B.x - A.x * B.z, tz_ = A.x * B.y - A.y * B.x;
    for (let s = 0; s < L.ns; s++, k += 3) {
      const c = L.cs[s], q = L.sn[s];
      P[k] = cx + A.x * ra * c + B.x * rb * q; P[k + 1] = cy + A.y * ra * c + B.y * rb * q; P[k + 2] = cz + A.z * ra * c + B.z * rb * q;
      const na = c * rb, nb = q * ra, l0 = sqrt(na * na + nb * nb) || 1;
      let nx = (A.x * na + B.x * nb) / l0 + tx * sl, ny = (A.y * na + B.y * nb) / l0 + ty * sl, nz = (A.z * na + B.z * nb) / l0 + tz_ * sl;
      const l = sqrt(nx * nx + ny * ny + nz * nz) || 1;
      N[k] = nx / l; N[k + 1] = ny / l; N[k + 2] = nz / l;
    }
  }
  place(R, o, ax, ay, az, sc = 1) {    // rigid template with basis columns
    const P = this.P, N = this.N, p = R.p, n = R.nn;
    for (let i = 0, k = R.o * 3; i < R.n * 3; i += 3, k += 3) {
      const x = p[i] * sc, y = p[i + 1] * sc, z = p[i + 2] * sc, a = n[i], b = n[i + 1], c = n[i + 2];
      P[k] = o.x + ax.x * x + ay.x * y + az.x * z; P[k + 1] = o.y + ax.y * x + ay.y * y + az.y * z; P[k + 2] = o.z + ax.z * x + ay.z * y + az.z * z;
      N[k] = ax.x * a + ay.x * b + az.x * c; N[k + 1] = ax.y * a + ay.y * b + az.y * c; N[k + 2] = ax.z * a + ay.z * b + az.z * c;
    }
  }
  // tube through L.nr points of buffer Q
  rope(L, Q, rad) {
    const n = L.nr, dx = Q[(n - 1) * 3] - Q[0], dy = Q[(n - 1) * 3 + 1] - Q[1], dz = Q[(n - 1) * 3 + 2] - Q[2];
    const ax = abs(dx), ay = abs(dy), az = abs(dz);
    _ref.set(0, 0, 0); if (ax <= ay && ax <= az) _ref.x = 1; else if (ay <= az) _ref.y = 1; else _ref.z = 1;
    for (let i = 0; i < n; i++) {
      const a = max(0, i - 1) * 3, b = min(n - 1, i + 1) * 3;
      _t.set(Q[b] - Q[a], Q[b + 1] - Q[a + 1], Q[b + 2] - Q[a + 2]);
      if (_t.lengthSq() < 1e-10) _t.set(0, 1, 0); _t.normalize();
      _a.crossVectors(_t, _ref); if (_a.lengthSq() < 1e-6) _a.set(0.7, 0.1, 0.7); _a.normalize(); _b.crossVectors(_t, _a);
      this.ring(L, i, Q[i * 3], Q[i * 3 + 1], Q[i * 3 + 2], _a, rad, _b, rad);
    }
  }
  hide() { if (this.P[0] || this.P[1] || this.P[2]) this.P.fill(0); }
  flush() { this.g.attributes.position.needsUpdate = true; this.g.attributes.normal.needsUpdate = true; }
}
const _ref = new V3(), _t = new V3(), _a = new V3(), _b = new V3();
const Q = new Float32Array(64 * 3);
// n points from a to b hanging by sag, written to Q from index i0
function hang(i0, n, a, b, sag) {
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1), k = (i0 + i) * 3;
    Q[k] = a.x + (b.x - a.x) * t; Q[k + 1] = a.y + (b.y - a.y) * t - sag * 4 * t * (1 - t); Q[k + 2] = a.z + (b.z - a.z) * t;
  }
}

// ───────────────────────── textures
function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }
function tex(c, srgb = true) {
  const t = new THREE.CanvasTexture(c); t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8; return t;
}
function rng(s) { return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; }
function woodTexture(N) {
  const [c, g] = canvas(N, N), r = rng(7);
  g.fillStyle = '#c98a4e'; g.fillRect(0, 0, N, N);
  for (let b = 0; b < 4; b++) { g.fillStyle = `rgba(${b % 2 ? '96,44,16' : '255,214,150'},${0.05 + r() * 0.08})`; g.fillRect(b * N / 4, 0, N / 4, N); }
  for (let i = 0; i < N * 1.1; i++) {
    const x = r() * N, w = 0.5 + r() * 2, a = 0.05 + r() * 0.13, f = 1 + (r() * 2 | 0), ph = r() * 6.28, am = 1.5 + r() * 4;
    g.strokeStyle = r() < 0.7 ? `rgba(84,36,12,${a})` : `rgba(255,212,150,${a})`; g.lineWidth = w; g.beginPath();
    for (let y = 0; y <= N; y += N / 24) g.lineTo(x + am * sin(y / N * 2 * PI * f + ph), y);
    g.stroke();
  }
  for (let i = 0; i < N * 3; i++) { g.fillStyle = 'rgba(70,28,8,.16)'; g.fillRect(r() * N, r() * N, 1, 4 + r() * 14); }
  const t = tex(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
const HTX = 0.36;                     // hull texture: port 0..HTX, starboard HTX..2HTX, transom above
const GIRTH = 1.35;
function hullTexture(W) {
  const H = W / 2, [c, g] = canvas(W, H), k = W / 5.0;
  g.fillStyle = '#f4f5f2'; g.fillRect(0, 0, W, H);
  const vy = (v) => H * (1 - v), ppm = H * HTX / GIRTH;
  for (let s = 0; s < 2; s++) {
    const top = vy((s + 1) * HTX), bot = vy(s * HTX);       // sheer at the top edge
    g.fillStyle = '#17416f'; g.fillRect(0, top + 0.10 * ppm, W, 0.05 * ppm);
    g.fillStyle = '#c9252c'; g.fillRect(0, top + 0.165 * ppm, W, 0.013 * ppm);
    g.fillStyle = 'rgba(120,128,110,.10)'; g.fillRect(0, top + 0.66 * ppm, W, bot - top);
    // registration on the bow, both sides
    g.save(); g.fillStyle = '#17233a'; g.textBaseline = 'middle';
    g.font = `700 ${0.17 * ppm}px "Barlow Semi Condensed", Arial, sans-serif`;
    const x = 0.62 * k; g.translate(s ? W - x : x, top + 0.30 * ppm);
    g.scale(k / ppm, 1); g.textAlign = s ? 'right' : 'left'; g.fillText('SBF 27', 0, 0); g.restore();
  }
  // transom
  g.save(); g.translate(W / 2, vy(2 * HTX + (1 - 2 * HTX) * 0.70)); g.scale(W / 1.7 / (H * (1 - 2 * HTX) / 0.65), 1);
  g.fillStyle = '#17416f'; g.textAlign = 'center'; g.textBaseline = 'middle';
  const tp = H * (1 - 2 * HTX) / 0.65; g.font = `italic 700 ${0.12 * tp}px Georgia, serif`;
  g.fillText('Übung', 0.36 * tp, 0); g.restore();
  return tex(c);
}

function sailTexture(W, H, o) {       // o: foot, luff (m), chord(v), seams, battens, reefs, win, tint
  const [c, g] = canvas(W, H), kx = W / o.foot, ky = H / o.luff, X_ = (m) => m * kx, Y_ = (m) => H - m * ky, r = rng(11);
  const lx = (y) => o.chord(clamp(y / o.luff, 0, 1));
  g.fillStyle = '#f0eee6'; g.fillRect(0, 0, W, H);
  // cross-cut panels: seams square to the leech
  const slope = o.slope, step = o.step;
  for (let i = -3; i * step < o.luff + 1; i++) {
    const y0 = i * step;
    g.fillStyle = r() < 0.5 ? `rgba(255,255,255,${0.1 + r() * 0.35})` : `rgba(150,146,128,${0.02 + r() * 0.07})`;
    g.beginPath(); g.moveTo(0, Y_(y0)); g.lineTo(W, Y_(y0 + slope * o.foot)); g.lineTo(W, Y_(y0 + step + slope * o.foot)); g.lineTo(0, Y_(y0 + step)); g.fill();
  }
  for (let i = -3; i * step < o.luff + 1; i++) {
    const y0 = i * step;
    g.lineWidth = 0.022 * ky; g.strokeStyle = 'rgba(120,116,100,.20)'; g.beginPath(); g.moveTo(0, Y_(y0)); g.lineTo(W, Y_(y0 + slope * o.foot)); g.stroke();
    g.lineWidth = max(1, 0.0035 * ky); g.strokeStyle = 'rgba(96,92,80,.5)';
    for (const d of [-0.011, 0.011]) { g.beginPath(); g.moveTo(0, Y_(y0 + d)); g.lineTo(W, Y_(y0 + d + slope * o.foot)); g.stroke(); }
  }
  // faint creases of a used cloth
  for (let i = 0; i < 60; i++) {
    const x = r() * W, y = r() * H, a = r() * 3.14, l = 30 + r() * 120; g.lineWidth = 1 + r() * 3;
    g.strokeStyle = `rgba(${r() < 0.5 ? '255,255,255' : '110,108,100'},.07)`; g.beginPath(); g.moveTo(x, y); g.lineTo(x + cos(a) * l, y + sin(a) * l); g.stroke();
  }
  // corner reinforcements
  const patch = (x, y, R) => { for (let k = 4; k >= 1; k--) { g.fillStyle = 'rgba(190,184,160,.17)'; g.strokeStyle = 'rgba(96,92,80,.35)'; g.lineWidth = max(1, 0.003 * ky); g.beginPath(); g.ellipse(X_(x), Y_(y), R * k / 4 * kx, R * k / 4 * ky, 0, 0, 7); g.fill(); g.stroke(); } };
  patch(0, 0, 0.42); patch(o.foot, 0, 0.5); patch(0, o.luff, 0.5);
  // luff tape, leech and foot tabling
  g.fillStyle = 'rgba(228,226,216,1)'; g.fillRect(0, 0, X_(0.045), H); g.fillStyle = 'rgba(96,92,80,.45)'; g.fillRect(X_(0.045), 0, max(1, 0.004 * kx), H);
  g.fillRect(0, Y_(0.04), W, max(1, 0.004 * ky));
  g.strokeStyle = 'rgba(96,92,80,.45)'; g.lineWidth = max(1, 0.004 * kx); g.beginPath();
  for (let y = 0; y <= o.luff; y += o.luff / 60) g.lineTo(X_(lx(y) - 0.035), Y_(y)); g.stroke();
  for (const [y, len] of o.battens || []) {
    const x1 = lx(y), dy = -slope * 0 + 0.06 * len;
    g.save(); g.translate(X_(x1), Y_(y)); g.beginPath();
    g.moveTo(X_(-len), -(-dy - 0.03) * ky); g.lineTo(0, -0.03 * ky); g.lineTo(0, 0.03 * ky); g.lineTo(X_(-len), (dy + 0.09) * ky); g.closePath();
    g.fillStyle = 'rgba(214,209,190,.75)'; g.fill(); g.strokeStyle = 'rgba(90,86,74,.6)'; g.lineWidth = max(1, 0.005 * ky); g.stroke(); g.restore();
  }
  for (const y of o.reefs || []) {
    patch(0, y, 0.24); patch(lx(y), y, 0.28);
    g.fillStyle = 'rgba(205,200,180,.55)'; g.fillRect(0, Y_(y + 0.04), W, 0.08 * ky);
    const n = 6;
    for (let i = 0; i <= n; i++) {
      const x = X_(lerp(0.09, lx(y) - 0.09, i / n)), q = i === 0 || i === n;
      g.fillStyle = '#8a8d90'; g.beginPath(); g.arc(x, Y_(y), (q ? 0.032 : 0.017) * ky, 0, 7); g.fill();
      g.fillStyle = '#3a3a38'; g.beginPath(); g.arc(x, Y_(y), (q ? 0.019 : 0.009) * ky, 0, 7); g.fill();
      if (!q) { g.strokeStyle = '#35588c'; g.lineWidth = 0.012 * ky; g.beginPath(); g.moveTo(x, Y_(y)); g.quadraticCurveTo(x + 0.02 * kx, Y_(y - 0.1), x + 0.005 * kx, Y_(y - 0.2)); g.stroke(); }
    }
  }
  for (const w of o.win || []) { // stitched frame around the window
    g.fillStyle = 'rgba(222,219,206,.9)'; g.fillRect(X_(w[0] - 0.05), Y_(w[1] + w[3] + 0.05), X_(w[2] + 0.1), (w[3] + 0.1) * ky);
    g.strokeStyle = 'rgba(90,86,74,.6)'; g.lineWidth = max(1, 0.004 * ky); g.strokeRect(X_(w[0] - 0.05), Y_(w[1] + w[3] + 0.05), X_(w[2] + 0.1), (w[3] + 0.1) * ky);
  }
  return tex(c);
}
function numberTexture() {            // sail number with class sign, alpha only
  const [c, g] = canvas(512, 512);
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 17; g.strokeStyle = '#fff'; g.lineCap = 'round'; g.lineJoin = 'round';
  // gull over two waves (own class sign)
  g.beginPath(); g.moveTo(130, 118); g.quadraticCurveTo(200, 40, 256, 112); g.quadraticCurveTo(312, 40, 382, 118); g.stroke();
  for (const y of [165, 205]) { g.beginPath(); for (let x = 150; x <= 362; x += 4) g.lineTo(x, y + 10 * sin((x - 150) / 212 * 4 * PI)); g.stroke(); }
  g.font = '700 150px "Barlow Semi Condensed", "Arial Narrow", Arial, sans-serif'; g.fillText('SBF 27', 256, 370, 470);
  const t = tex(c, false); return t;
}

// ───────────────────────── materials
const RM_PARS_V = '#include <common>\nattribute vec2 aRM; varying vec2 vRM;';
const RM_PARS_F = '#include <common>\nvarying vec2 vRM;';
function rmPatch(sh) {
  sh.vertexShader = sh.vertexShader.replace('#include <common>', RM_PARS_V).replace('#include <begin_vertex>', '#include <begin_vertex>\nvRM = aRM;');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', RM_PARS_F)
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vRM.x;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vRM.y;');
}
function paintMaterial(map = null) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, map }); m.onBeforeCompile = rmPatch; m.customProgramCacheKey = () => 'dinghy-paint'; return m;
}
function clothMaterial(map, { win, num = null, r0, r1, trans = 0.62 }) {
  const m = new THREE.MeshStandardMaterial({ map, side: THREE.DoubleSide, roughness: 0.72, metalness: 0 });
  const U = { uWin: { value: win }, uNum: { value: num }, uR0: { value: r0 || new THREE.Vector4(9, 9, 1, 1) }, uR1: { value: r1 || new THREE.Vector4(9, 9, 1, 1) }, uTrans: { value: trans } };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      uniform vec4 uWin, uR0, uR1; uniform sampler2D uNum; uniform float uTrans;`)
      .replace('#include <map_fragment>', `#include <map_fragment>
      vec2 wq = abs((vMapUv - uWin.xy) / uWin.zw - .5);
      if (max(wq.x, wq.y) < .5) discard;
      ${num ? `{ vec2 a = (vMapUv - uR0.xy) / uR0.zw, b = (vMapUv - uR1.xy) / uR1.zw; b.x = 1. - b.x;
        float na = texture2D(uNum, a).a, nb = texture2D(uNum, b).a;
        float f = gl_FrontFacing ? 1. : 0.;
        float k = max(mix(nb, na, f), .16 * mix(na, nb, f));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.012, .045, .16), k * .93); }` : ''}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      #if ( NUM_DIR_LIGHTS > 0 )
        reflectedLight.directDiffuse *= smoothstep(.03, .3, dot(normal, directionalLights[ 0 ].direction)); // no self-shadow fringe
        #pragma unroll_loop_start
        for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {
          { float bl = saturate(dot(-normal, directionalLights[ i ].direction));
            reflectedLight.directDiffuse += (bl * .85 + .15 * smoothstep(0., .3, bl)) * directionalLights[ i ].color * uTrans * RECIPROCAL_PI * diffuseColor.rgb * vec3(1., .965, .87); }
        }
        #pragma unroll_loop_end
      #endif
      reflectedLight.indirectDiffuse *= 1.25;`);
  };
  m.customProgramCacheKey = () => 'dinghy-cloth' + (num ? 1 : 0);
  return m;
}
function windowMaterial(win) {
  const m = new THREE.MeshStandardMaterial({ color: 0xcfe0e4, side: THREE.DoubleSide, roughness: 0.12, metalness: 0, transparent: true, opacity: 0.2, depthWrite: false, map: null });
  m.defines = { USE_UV: '' };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uWin = { value: win };
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec4 uWin;')
      .replace('#include <map_fragment>', 'vec2 wq = abs((vUv - uWin.xy) / uWin.zw - .5); if (max(wq.x, wq.y) > .5) discard;');
  };
  m.customProgramCacheKey = () => 'dinghy-window';
  return m;
}

// colours
const ALU = S('#c9ced2', 0.32, 0.85), STEEL = S('#d5d8da', 0.22, 1), BLACK = S('#17191b', 0.5), GEL = S('#e9ebe8', 0.35), GREYDECK = S('#c3c8c8', 0.8),
  ROPE = S('#e6e2d4', 0.9), BLUE = S('#1d4f8a', 0.45), VAR = S('#ffffff', 0.24), VARD = S('#b98a66', 0.3), RUBBER = S('#22262a', 0.85);

// ───────────────────────── sails
const mainChord = (v) => 2.7 * (1 - v) + 0.12 * v + 0.5 * pow(max(0, sin(PI * min(1, v * 1.02))), 0.95) * (0.75 + 0.45 * v);
const jibChord = (v) => 1.9 * (1 - v) + 0.03 - 0.07 * sin(PI * v);

class Sail {
  constructor(NU, NV, o) {
    Object.assign(this, o); this.NU = NU; this.NV = NV;
    const n = (NU + 1) * (NV + 1), g = this.g = new THREE.BufferGeometry(), idx = [];
    this.P = new Float32Array(n * 3); this.N = new Float32Array(n * 3); this.T = new Float32Array(n * 2);
    g.setAttribute('position', new THREE.BufferAttribute(this.P, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('normal', new THREE.BufferAttribute(this.N, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('uv', new THREE.BufferAttribute(this.T, 2).setUsage(THREE.DynamicDrawUsage));
    for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) { const a = j * (NU + 1) + i, b = a + 1, c = a + NU + 1, d = c + 1; idx.push(a, b, c, b, d, c); }
    g.setIndex(idx); g.boundingSphere = new THREE.Sphere(new V3(0, 3.5, 0), 6);
    this.u = new Float32Array(NU + 1); this.pr = new Float32Array(NU + 1); this.off = new Float32Array(NU + 1); this.fr = new Float32Array(NU + 1); this.pw = new Float32Array(NU + 1);
    for (let i = 0; i <= NU; i++) {
      const u = this.u[i] = i / NU, p = 0.42;
      this.pr[i] = u < p ? (2 * p * u - u * u) / (p * p) : (1 - 2 * p + 2 * p * u - u * u) / ((1 - p) * (1 - p));
      this.fr[i] = exp(-pow((u - 0.09) / 0.2, 2)); this.pw[i] = pow(u, 1.05);
    }
  }
  // a: chord angle, s: belly side -1..1, dir: way it flips, hoist, luff, t, ws: wind m/s, full: scale of the chord while the jib passes the mast
  update(a, s, dir, hoist, luff, t, ws, full) {
    const { NU, NV, P, N, T, u, pr, off, fr, pw, ox, oy, oz, ly, lz, len, chord, foot, jib } = this;
    const v0 = 1 - hoist, out = min(1, abs(a) / 1.2), low = sstep(0.6, 0.15, hoist) * 0.6;
    const flap = max(sstep(0.22, 1, luff), low), bub = sstep(0.0, 0.32, luff), wl = 1 - 0.75 * flap;
    const om = 2 * PI * (1.05 + 0.13 * min(ws, 14)), amp = flap * (0.05 + 0.007 * min(ws, 12)), wind = sstep(0, 2.5, ws);
    const s2 = s * 1.9, sm = 1.3 * (1 - s * s) * dir, twist = (jib ? 0.17 : 0.15) + (jib ? 0.12 : 0.19) * out;
    for (let j = 0; j <= NV; j++) {
      const v = j / NV, vm = v0 + v * hoist, h = v * hoist * len, c = chord(vm) * full, ds = c / NU;
      const lo = sstep(0, 0.22, v), shape = lerp(jib ? 0.55 : 0.12, 1, sstep(0, 0.28, v)) * lerp(1, 0.72, sstep(0.6, 1, v));
      let ang = a + s * twist * (0.25 * v + 0.75 * v * v) + flap * lo * 0.10 * sin(om * 0.5 * t + v * 2.2) * (0.3 + v);
      ang = clamp(ang, -1.66, 1.66);
      const ca = cos(ang), sa = sin(ang), cam = (0.085 + 0.04 * out + (1 - full) * 0.35) * shape * c * wl * lerp(0.55, 1, wind);
      const am = amp * c * lerp(jib ? 0.75 : 0.05, 1, lo), sag = jib ? 0.07 * pow(1 - v, 7) * hoist : 0;
      const px = ox, py = oy + h * ly, pz = oz + h * lz;
      let k = j * (NU + 1) * 3, q = j * (NU + 1) * 2, x = 0, po = 0;
      for (let i = 0; i <= NU; i++, k += 3, q += 2) {
        const w = u[i]; let loc = s2 + sm * (0.42 - w); loc = clamp(loc, -1, 1); loc = loc * (1.5 - 0.5 * loc * loc);
        const ph = 9.2 * w - om * t + 2.4 * v;
        let o = cam * (pr[i] * loc - bub * loc * fr[i] * (0.85 + 0.35 * sin(om * 1.3 * t + 5 * v)))
          + am * pw[i] * (sin(ph) + 0.45 * sin(1.83 * ph + 3.1 * v + 1) + 0.16 * sin(2.9 * ph - 4 * v))
          + bub * 0.012 * c * fr[i] * sin(2.6 * ph);
        if (i) { const d = o - po, r = ds * ds - d * d; x += r > ds * ds * 0.12 ? sqrt(r) : ds * 0.346; }
        po = o;
        P[k] = px + sa * x + ca * o;
        P[k + 1] = py + this.rise * w * (1 - v) * c / foot - sag * 4 * w * (1 - w) + flap * 0.02 * c * pw[i] * cos(ph) * lo;
        P[k + 2] = pz + ca * x - sa * o;
        T[q] = w * chord(vm) / foot; T[q + 1] = vm;
      }
    }
    // normals from neighbours
    const R = (NU + 1) * 3;
    for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) {
      const k = j * R + i * 3, l = i ? k - 3 : k, r = i < NU ? k + 3 : k, d = j ? k - R : k, e = j < NV ? k + R : k;
      const ux = P[r] - P[l], uy = P[r + 1] - P[l + 1], uz = P[r + 2] - P[l + 2], vx = P[e] - P[d], vy = P[e + 1] - P[d + 1], vz = P[e + 2] - P[d + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, m = 1 / (sqrt(nx * nx + ny * ny + nz * nz) || 1);
      N[k] = nx * m; N[k + 1] = ny * m; N[k + 2] = nz * m;
    }
    const A = this.g.attributes; A.position.needsUpdate = A.normal.needsUpdate = A.uv.needsUpdate = true;
  }
  at(i, j, out) { const k = (j * (this.NU + 1) + i) * 3; return out.set(this.P[k], this.P[k + 1], this.P[k + 2]); }
}

// ───────────────────────── people
const SKIN = S('#d9a583', 0.6);
function headBuild({ hair, cap, tail }) {
  const b = new Build(), HA = S(hair, 0.75), CP = S(cap, 0.8);
  const shape = (x, y, z, g = 0) => {  // unit direction -> head surface, face to -z
    const jaw = y < 0 ? 1 - 0.30 * y * y : 1;
    return [x * (0.073 + g) * jaw, y * (0.113 + g) + (y < -0.3 && z < 0 ? -0.004 : 0), z * (0.092 + g) * (z < 0 ? lerp(1, 0.94, max(0, -y)) : 1.03 * (y < 0 ? 1 - 0.2 * y * y : 1))];
  };
  const dome = (n, m, y0, y1, a0, a1, g, st) => b.grid(n, m, (u, v) => {
    const a = lerp(a0, a1, u), e = lerp(y0, y1, v); return shape(cos(e) * sin(a), sin(e), cos(e) * cos(a), g);
  }, st);
  dome(18, 13, -PI / 2, PI / 2, 0, 2 * PI, 0, SKIN);
  dome(14, 5, -0.62, 0.55, -1.72, 1.72, 0.011, HA);                     // back of the head
  dome(18, 6, 0.29, PI / 2, 0, 2 * PI, 0.0135, CP);                      // cap
  b.grid(10, 2, (u, v) => { const a = PI + lerp(-0.98, 0.98, u), r = 1 + v * 0.78 * pow(cos(a - PI), 0.7); return [sin(a) * 0.083 * lerp(1, r, 0.35), 0.043 - 0.018 * v + 0.010 * cos((a - PI) * 1.6), cos(a) * 0.099 * r]; }, CP);
  b.grid(10, 2, (u, v) => { const a = PI + lerp(-0.98, 0.98, u), r = 1 + v * 0.78 * pow(cos(a - PI), 0.7); return [sin(a) * 0.083 * lerp(1, r, 0.35), 0.039 - 0.018 * v + 0.010 * cos((a - PI) * 1.6), cos(a) * 0.099 * r]; }, S('#5a6068', 0.9), { flip: true });
  b.geo(new THREE.ConeGeometry(0.0135, 0.042, 7), SKIN, X(0, -0.012, -0.094, -0.42, 0, 0, 1, 1, 1.1));
  for (const s of [-1, 1]) b.ball(0.02, SKIN, X(s * 0.074, -0.008, 0.008, 0, 0, 0, 0.45, 1.25, 0.8), 7);
  dome(12, 2, 0.03, 0.30, PI - 1.15, PI + 1.15, 0.0075, S('#101418', 0.08, 0.35)); // sunglasses
  dome(6, 1, -0.60, -0.545, PI - 0.3, PI + 0.3, 0.0015, S('#a8675a', 0.6));
  if (tail) b.tube([[0, 0.02, 0.10], [0, 0.0, 0.135], [0, -0.08, 0.142], [0, -0.17, 0.125]], 0.021, HA, 7).ball(0.021, HA, X(0, -0.17, 0.125, 0, 0, 0, 1, 1.5, 1), 7);
  return b;
}
function footBuild(st) {
  const b = new Build();
  b.loft([{ y: -0.085, w: 0.036, d: 0.118, z: -0.052 }, { y: -0.08, w: 0.044, d: 0.128, z: -0.052 }, { y: -0.062, w: 0.045, d: 0.129, z: -0.052, st: S('#d8d8d4', 0.8) },
    { y: -0.058, w: 0.043, d: 0.126, z: -0.052 }, { y: -0.035, w: 0.042, d: 0.108, z: -0.038 }, { y: -0.005, w: 0.041, d: 0.066, z: -0.004 }, { y: 0.04, w: 0.042, d: 0.05, z: 0.006 }, { y: 0.10, w: 0.05, d: 0.054, z: 0.006 }], st, null, 12);
  b.grid(1, 1, (u, v) => [(u - 0.5) * 0.08, -0.085, -0.17 + v * 0.23], S('#d8d8d4', 0.8));
  return b;
}
function handBuild(glove) {            // along -z from the wrist, fist closed
  const b = new Build();
  b.ball(0.04, glove, X(0, 0, -0.038, 0, 0, 0, 0.82, 0.95, 1.12), 9);
  for (let i = 0; i < 4; i++) b.geo(new THREE.CapsuleGeometry(0.0105, 0.026, 2, 6), SKIN, X((i - 1.5) * 0.017, -0.022, -0.074, 0.5, 0, 0));
  b.geo(new THREE.CapsuleGeometry(0.0115, 0.028, 2, 6), SKIN, X(0.03, 0.012, -0.056, -0.8, 0, 0.5));
  b.cyl(0.036, 0.034, 0.03, glove, X(0, 0, -0.004, PI / 2, 0, 0), 8);
  return b;
}
const LEG = [[0, 0.02, 0.092], [0, 0.35, 0.088], [0, 0.72, 0.073], [0, 0.92, 0.069], [1, 0, 0.066], [1, 0.07, 0.066], [1, 0.16, 0.065], [1, 0.42, 0.065], [1, 0.8, 0.052], [1, 0.97, 0.056]];
const ARM = [[0, -0.12, 0.03], [0, 0.0, 0.066], [0, 0.35, 0.062], [0, 0.72, 0.053], [0, 0.92, 0.051], [1, 0, 0.049], [1, 0.07, 0.05], [1, 0.2, 0.05], [1, 0.6, 0.043], [1, 0.95, 0.038], [1, 1.0, 0.026]];
const TORSO = [[-0.115, 0.05, 0.04, -0.9], [-0.09, 0.13, 0.105, -0.5], [-0.02, 0.178, 0.135, 0], [0.09, 0.165, 0.12, 0], [0.2, 0.158, 0.112, 0], [0.34, 0.176, 0.12, 0], [0.43, 0.178, 0.108, 0.25], [0.5, 0.115, 0.082, 0.7], [0.535, 0.062, 0.062, 0.4], [0.56, 0.049, 0.054, 0], [0.63, 0.048, 0.054, 0]];
const VEST = [[0.10, 0.165, 0.12, -0.8], [0.105, 0.197, 0.156, -0.3], [0.17, 0.197, 0.163, 0], [0.172, 0.200, 0.166, 0], [0.205, 0.200, 0.166, 0], [0.207, 0.196, 0.165, 0], [0.34, 0.198, 0.168, 0], [0.342, 0.200, 0.170, 0], [0.372, 0.199, 0.168, 0], [0.374, 0.196, 0.164, 0], [0.44, 0.183, 0.147, 0.35], [0.50, 0.14, 0.118, 0.7], [0.535, 0.095, 0.092, 0.5], [0.555, 0.082, 0.085, 0.5], [0.54, 0.062, 0.066, 0.6]];

class Person {
  constructor(o, paint) {
    const d = this.d = new Dyn(), RED = S('#cf1f1c', 0.62), sl = S(o.sleeve, 0.85), tr = S(o.trousers, 0.85), belt = S('#15181b', 0.6), refl = S('#cfd5d6', 0.35, 0.2);
    this.k = o.scale; this.z = o.z;
    this.torso = d.loft(TORSO.length, 14, (r) => (r >= 9 ? SKIN : r < 3 ? tr : sl));
    this.vest = d.loft(VEST.length, 18, (r, a) => (r >= 3 && r <= 4 ? belt : r >= 7 && r <= 8 ? refl : abs(a - 0.25) < 0.02 && r > 0 && r < 11 ? belt : RED));
    this.legs = [d.loft(LEG.length, 12, tr), d.loft(LEG.length, 12, tr)];
    this.arms = [d.loft(ARM.length, 10, sl), d.loft(ARM.length, 10, sl)];
    const f = footBuild(S(o.boots, 0.75)), h = handBuild(S('#23282d', 0.8));
    this.feet = [d.rigid(f), d.rigid(f)]; this.hands = [d.rigid(h), d.rigid(h)];
    this.head = d.rigid(headBuild(o));
    this.mesh = d.mesh(paint, o.name, 4);
    this.hip = new V3(); this.eye = new V3(); this.chest = new V3(); this.F = new V3(); this.R = new V3();
    this.hand = [new V3(), new V3()];    // wanted: [left, right]
    this.grip = [new V3(), new V3()];    // reached
    this.s = 1; this.hike = 0;
    this.noHead = false;
  }
  // hip, torso and frame; hands come later, once their targets are known
  body(s, hike, heel, duck) {
    const as = min(1, abs(s)), sg = s >= 0 ? 1 : -1, t = sstep(0.3, 0.85, as), k = this.k, F = this.F, R = this.R;
    const q = sg * 1.36 * sstep(0, 0.75, as);
    F.set(-sin(q), 0, -cos(q)); R.set(cos(q), 0, -sin(q));
    this.t = t;
    const hx = s * 0.745, hy = lerp(0.47, 0.60 + 0.115, t);
    this.hip.set(hx + sg * hike * t * 0.175, hy - hike * t * 0.035, this.z);
    this.foot0 = this.foot0 || new V3(); this.foot0.set(hx, 0, this.z);
    const up = clamp(heel * 0.75, -0.42, 0.42);
    _up.set(-sin(up), cos(up), 0);
    const p0 = lerp(0.75 * duck + 0.12, 0.02, t) - hike * t * 0.86, p1 = lerp(1.05 * duck + 0.2, 0.17, t) - hike * t * 0.66;
    this.frame(p0, this.U0 = this.U0 || new V3(), this.B0 = this.B0 || new V3());
    this.frame(p1, this.U1 = this.U1 || new V3(), this.B1 = this.B1 || new V3());
    // spine: straight to the waist, then bent
    this.waist = this.waist || new V3(); this.waist.copy(this.hip).addScaledVector(this.U0, 0.15 * k);
    this.chest.copy(this.waist).addScaledVector(this.U1, 0.2 * k);
  }
  frame(p, U, B) {
    const F = this.F, d = F.dot(_up); _a.copy(F).addScaledVector(_up, -d).normalize();
    U.copy(_up).multiplyScalar(cos(p)).addScaledVector(_a, sin(p)).normalize();
    B.crossVectors(U, this.R).normalize(); // forward side of the body
  }
  spine(h, out) {
    return h < 0.15 ? out.copy(this.hip).addScaledVector(this.U0, h * this.k) : out.copy(this.waist).addScaledVector(this.U1, (h - 0.15) * this.k);
  }
  finish(look, side2) {
    const d = this.d, k = this.k, R = this.R, F = this.F, t = this.t;
    for (const [L, T] of this.lists || (this.lists = [[this.torso, TORSO], [this.vest, VEST]])) for (let r = 0; r < T.length; r++) {
      const h = T[r][0], w = sstep(0.05, 0.25, h); this.spine(h, _c);
      _u.copy(this.U0).lerp(this.U1, w).normalize(); _a2.copy(R).addScaledVector(_u, -R.dot(_u)).normalize(); _b2.crossVectors(_u, _a2);
      d.ring(L, r, _c.x, _c.y, _c.z, _a2, T[r][1] * k, _b2, T[r][2] * k, T[r][3]);
    }
    // legs
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1;
      _h.copy(this.hip).addScaledVector(R, s * 0.09 * k).addScaledVector(this.U0, -0.02);
      _f.copy(this.foot0).addScaledVector(F, lerp(0.10, 0.47, t)).addScaledVector(R, s * lerp(0.165, 0.115, t)); _f.y = FLOOR + 0.105;
      _p.copy(F).multiplyScalar(0.5); _p.y += 1; _p.addScaledVector(R, s * lerp(0.22, 0.1, t));
      ik(_h, _f, 0.44 * k, 0.43 * k, _p, _j);
      this.limb(this.legs[i], LEG, _h, _j, _f, R);
      _z.copy(F).negate(); d.place(this.feet[i], _f, R, _Y, _z, k);
    }
    // arms, i = 0 left, 1 right
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1;
      this.spine(0.445, _h).addScaledVector(R, s * 0.178 * k);
      _d.copy(this.hand[i]).sub(_h); const l = _d.length(); _d.divideScalar(l || 1);
      _f.copy(_h).addScaledVector(_d, min(l - 0.055, 0.545 * k));
      _p.copy(R).multiplyScalar(s * 0.7).addScaledVector(this.B1, -0.35); _p.y -= 1;
      ik(_h, _f, 0.29 * k, 0.265 * k, _p, _j);
      _z.copy(_f).sub(_j).normalize();
      _a2.crossVectors(_z, this.U1); if (_a2.lengthSq() < 0.02) _a2.copy(R); _a2.normalize();
      this.limb(this.arms[i], ARM, _h, _j, _f, _a2);
      this.grip[i].copy(_f).addScaledVector(_z, 0.055);
      _b2.crossVectors(_a2, _z); _z.negate(); _a2.crossVectors(_b2, _z);
      d.place(this.hands[i], _f, _a2, _b2, _z, k);
    }
    // head: stays rather upright, looks where the work is
    _u.copy(this.U1).lerp(_up, 0.7).normalize();
    _z.copy(F).lerp(look, 0.78); _z.addScaledVector(_u, -_z.dot(_u)).normalize();
    this.spine(0.60, _c).addScaledVector(_u, 0.105 * k).addScaledVector(_z, 0.012);
    this.eye.copy(_c).addScaledVector(_z, 0.10).addScaledVector(_u, 0.02);
    _a2.crossVectors(_z, _u); _z.negate();
    d.place(this.head, _c, _a2, _u, _z, this.noHead ? 0 : k);
    if (this.noHead) for (let r = 9; r < TORSO.length; r++) d.ring(this.torso, r, _h.x, _h.y - 0.05, _h.z, _a2, 0, _u, 0);
    d.flush();
  }
  limb(L, T, a, b, c, axis) {
    const d = this.d, k = this.k, n = T.length;
    for (let r = 0; r < n; r++) {
      const [sg, f, rad] = T[r]; if (sg) _c.copy(b).lerp(c, f); else _c.lerpVectors(a, b, f);
      if (!sg) _t2.subVectors(b, a); else if (f === 0) { _t2.subVectors(b, a).normalize(); _u2.subVectors(c, b).normalize(); _t2.add(_u2); } else _t2.subVectors(c, b);
      _t2.normalize(); _a3.copy(axis).addScaledVector(_t2, -axis.dot(_t2)); if (_a3.lengthSq() < 1e-4) _a3.set(0, 1, 0).addScaledVector(_t2, -_t2.y); _a3.normalize();
      _b3.crossVectors(_t2, _a3);
      d.ring(L, r, _c.x, _c.y, _c.z, _a3, rad * k, _b3, rad * k * (f === 0 && sg ? 1.18 : 1));
    }
  }
}
const _up = new V3(), _c = new V3(), _u = new V3(), _a2 = new V3(), _b2 = new V3(), _h = new V3(), _f = new V3(), _p = new V3(), _j = new V3(), _z = new V3(), _d = new V3(), _t2 = new V3(), _u2 = new V3(), _a3 = new V3(), _b3 = new V3(), _Y = new V3(0, 1, 0), _k = new V3();
function ik(a, c, l1, l2, pole, out) {  // elbow/knee; pulls c in when out of reach
  _k.subVectors(c, a); let l = _k.length(); const m = (l1 + l2) * 0.995; _k.divideScalar(l || 1);
  if (l > m) { l = m; c.copy(a).addScaledVector(_k, l); }
  l = max(l, abs(l1 - l2) + 0.02);
  const x = (l * l + l1 * l1 - l2 * l2) / (2 * l), y = sqrt(max(0, l1 * l1 - x * x));
  _t2.copy(pole).addScaledVector(_k, -pole.dot(_k)).normalize();
  out.copy(a).addScaledVector(_k, x).addScaledVector(_t2, y);
}

// ───────────────────────── the boat
export function createDinghy({ quality = 'high' } = {}) {
  const hi = quality !== 'low', group = new THREE.Group(); group.name = 'dinghy';
  const paint = paintMaterial(), wood = paintMaterial(woodTexture(hi ? 1024 : 512));
  const hullMat = new THREE.MeshPhysicalMaterial({ map: hullTexture(hi ? 2048 : 1024), roughness: 0.28, clearcoat: hi ? 0.6 : 0, clearcoatRoughness: 0.12 });
  const add = (m, p = group) => { p.add(m); return m; };
  const woodUV = (v) => [v.x * 1.6, v.z * 0.42];

  // hull shell
  const NT = hi ? 44 : 28, NA = hi ? 32 : 22, hb = new Build(), pt = [0, 0, 0], W1 = S('#ffffff');
  for (const s of [-1, 1]) {
    hb.grid(NA / 2, NT, (u, v) => hullPoint(pow(v, 1.25), s * lerp(1, 0, pow(u, 0.85)), pt), W1, { flip: s > 0, uv: (u, v, q) => {
      const t = pow(v, 1.25), d = clamp(hypot(q[0] - s * fB(t), q[1] - fS(t)) / GIRTH, 0, 0.99); // distance from the sheer
      return s < 0 ? [(q[2] + L2) / 5, HTX * (1 - d)] : [1 - (q[2] + L2) / 5, HTX * (2 - d)];
    } });
  }
  hb.grid(10, 14, (u, v) => { hullPoint(1, v, pt); return [pt[0] * (2 * u - 1), pt[1], pt[2]]; }, W1, { uv: (u, v, q) => [q[0] / 1.7 + 0.5, 2 * HTX + (1 - 2 * HTX) * clamp((q[1] + 0.03) / 0.65, 0, 1)] });
  // fair the normals over the keel line
  const hull = add(hb.mesh(hullMat, 'rumpf'));
  { const n = hull.geometry.attributes.normal, p = hull.geometry.attributes.position; for (let i = 0; i < n.count; i++) if (abs(p.getX(i)) < 1e-5 && p.getZ(i) < L2 - 0.01) { const l = hypot(n.getY(i), n.getZ(i)) || 1; n.setXYZ(i, 0, n.getY(i) / l, n.getZ(i) / l); } }

  // deck with the cockpit opening
  const rows = []; const nf = hi ? 14 : 9, no = hi ? 44 : 30;
  for (let i = 0; i < nf; i++) rows.push(lerp(-L2 + 0.005, CK0, pow(i / nf, 1.15)));
  for (let i = 0; i <= no; i++) rows.push(CK0 + (CK1 - CK0) * (0.5 - 0.5 * cos(PI * i / no)));
  for (let i = 1; i <= 3; i++) rows.push(lerp(CK1, L2 - 0.004, i / 3));
  const db = new Build();
  for (const s of [-1, 1]) db.grid(7, rows.length - 1, (u, v, i, j) => {
    const z = rows[j], x = lerp(beamAt(z), openHalf(z), u); return [s * x, deckY(x, z), z];
  }, VAR, { flip: s < 0, uv: (u, v, q) => woodUV({ x: q[0] + (s > 0 ? 0.37 : 0), z: q[2] }) });
  { // analytic normals, no shading seam at the centre line
    for (let i = 0; i < db.count; i++) { const x = db.p[i * 3], z = db.p[i * 3 + 2], e = 0.01, b = beamAt(z); const gx = -2 * camberAt(z) * x / (b * b), gz = (sheerAt(min(L2, z + e)) - sheerAt(max(-L2, z - e))) / (2 * e), l = hypot(gx, 1, gz); db.n[i * 3] = -gx / l; db.n[i * 3 + 1] = 1 / l; db.n[i * 3 + 2] = -gz / l; }
  }
  const deck = add(db.mesh(wood, 'deck'));

  // varnished trim: rub rail, coaming, thwart, floor boards, centreboard case cap, breakwater
  const tb = new Build();
  for (const s of [-1, 1]) {
    tb.grid(8, hi ? 36 : 24, (u, v) => { const z = lerp(-L2, L2, pow(v, 1.2)), a = lerp(1.9, -1.7, u); return [s * (beamAt(z) + 0.022 * cos(a) - 0.004), sheerAt(z) + 0.026 * sin(a), z]; }, VARD, { flip: s > 0 });
    // breakwater
    tb.grid(5, 8, (u, v) => { const w = [[-0.012, -0.01], [-0.012, 0.045], [-0.006, 0.055], [0.006, 0.055], [0.012, 0.045], [0.012, -0.01]][Math.round(u * 5)], x = v * 0.56, z = -1.32 + v * v * 0.02 + v * 0.46; return [s * x, deckY(x, z) + w[1] * (1 - 0.35 * v), z + w[0]]; }, VARD, { flip: s < 0 });
  }
  tb.grid(16, 2, (u, v) => { const x = lerp(-0.785, 0.785, u); return [x, deckY(x, L2) + (v === 0 ? 0.004 : v === 1 ? -0.035 : 0.004), L2 + (v === 0 ? -0.0 : 0.014)]; }, VARD, { flip: true });
  const loop = []; for (let i = 0; i <= no; i++) { const z = CK0 + (CK1 - CK0) * (0.5 - 0.5 * cos(PI * i / no)); loop.push([openHalf(z), z]); }
  const ring = loop.concat(loop.slice(1, -1).reverse().map(([x, z]) => [-x, z])); ring.push(ring[0]);
  const NR = ring.length - 1, prof = [[0.022, 0.0], [0.022, 0.018], [0.012, 0.026], [-0.006, 0.024], [-0.012, 0.014], [-0.012, -0.03]];
  const ringN = (j) => { const a = ring[(j - 1 + NR) % NR], b = ring[(j + 1) % NR], dx = b[0] - a[0], dz = b[1] - a[1], l = hypot(dx, dz) || 1; return [dz / l, -dx / l]; };
  tb.grid(5, NR, (u, v, i, j) => { const [x, z] = ring[j % NR], n = ringN(j), p = prof[i]; return [x + n[0] * p[0], deckY(abs(x), z) + p[1], z + n[1] * p[0]]; }, VARD, { flip: false });
  // floor boards
  for (let i = 0; i < 5; i++) for (const s of [-1, 1]) {
    const x = 0.075 + i * 0.098, w = 0.084; let a = CK0 + 0.03, b = CK1 - 0.03; while (openHalf(a) - 0.05 < x + w) a += 0.01; while (openHalf(b) - 0.05 < x + w) b -= 0.01;
    tb.box(w, 0.014, b - a, S(['#e8cfae', '#f3dcbc', '#dfc3a0', '#eed6b4', '#e4c9a5'][(i * 2 + (s > 0 ? 1 : 0)) % 5], 0.5), X(s * (x + w / 2), FLOOR + 0.02, (a + b) / 2));
  }
  tb.box(0.27, 0.022, 0.05, VARD, X(0, 0.36, -0.47));
  tb.box(0.105, 0.022, 1.36, VAR, X(0, 0.355, 0.19));
  tb.geo(new THREE.BoxGeometry(1.3, 0.028, 0.24, 1, 1, 1), VAR, X(0, 0.385, 0.50), (v) => [v.z * 1.6, v.x * 0.42]);
  for (const s of [-1, 1]) tb.box(0.03, 0.05, 0.24, VARD, X(s * 0.63, 0.35, 0.5));
  // paddle on the port side bench foot
  tb.rod([-0.575, 0.12, 0.72], [-0.575, 0.125, 1.65], 0.014, VAR, 8).loft([{ y: 0, w: 0.012, d: 0.02 }, { y: 0.1, w: 0.012, d: 0.075 }, { y: 0.34, w: 0.008, d: 0.085 }, { y: 0.42, w: 0.004, d: 0.05 }], VAR, X(-0.575, 0.12, 0.76, -PI / 2, 0, 0), 10);
  const trim = add(tb.mesh(wood, 'holz'));

  // cockpit liner and all small fixed fittings
  const cb = new Build();
  cb.grid(5, NR, (u, v, i, j) => { const [x, z] = ring[j % NR], n = ringN(j), y0 = deckY(abs(x), z), k = [0, 0.05, 0.85, 0.96, 0.99, 1][i], inn = [0, 0, 0.03, 0.05, 0.075, 0.11][i]; return [x - n[0] * inn * 1, lerp(y0, FLOOR, k), z - n[1] * inn]; }, GEL, { flip: false });
  cb.grid(8, no, (u, v, i, j) => { const [x, z] = loop[j]; return [lerp(-x, x, u) * 0.93, FLOOR, clamp(z, CK0 + 0.08, CK1 - 0.08)]; }, GREYDECK, { flip: true });
  cb.box(0.078, 0.3, 1.32, GEL, X(0, 0.2, 0.19));                       // centreboard case
  // hatches in the side tanks, bailers
  for (const s of [-1, 1]) for (const z of [-0.1, 1.55]) {
    const x = openHalf(z) - 0.012; cb.cyl(0.075, 0.075, 0.012, S('#f7f7f5', 0.4), X(s * x, 0.34, z, 0, 0, PI / 2), 18).cyl(0.05, 0.05, 0.016, S('#d3d6d6', 0.5), X(s * x, 0.34, z, 0, 0, PI / 2), 14);
  }
  // toe straps
  for (const s of [-1, 1]) for (const [a, b] of [[-0.34, 0.36], [0.68, 1.95]]) {
    cb.grid(1, 10, (u, v) => [s * 0.24 + (u - 0.5) * 0.05, lerp(0.09, 0.205, pow(sin(PI * v), 0.35)), lerp(a, b, v)], S('#20252a', 0.9), { flip: true });
    cb.grid(1, 10, (u, v) => [s * 0.24 + (u - 0.5) * 0.05, lerp(0.09, 0.202, pow(sin(PI * v), 0.35)), lerp(a, b, v)], S('#20252a', 0.9));
  }
  // jib leads with cam cleats, chain plates, mooring cleats, bow fitting
  const LEAD = [new V3(-0.70, 0.655, 0.12), new V3(0.70, 0.655, 0.12)];
  for (const s of [-1, 1]) {
    const L = LEAD[s > 0 ? 1 : 0], dy = deckY(0.7, 0.12);
    cb.box(0.03, 0.012, 0.34, ALU, X(s * 0.7, dy + 0.012, 0.1)).cyl(0.02, 0.02, 0.012, BLACK, X(L.x, L.y - 0.005, L.z, 0, 0, PI / 2), 12).box(0.006, 0.045, 0.03, STEEL, X(L.x + 0.01, dy + 0.03, L.z)).box(0.006, 0.045, 0.03, STEEL, X(L.x - 0.01, dy + 0.03, L.z));
    const kx = s * 0.665; cb.cyl(0.014, 0.012, 0.02, BLACK, X(kx, dy + 0.04, 0.26), 8).cyl(0.014, 0.012, 0.02, BLACK, X(kx + s * 0.035, dy + 0.04, 0.26), 8).box(0.07, 0.012, 0.03, ALU, X(kx + s * 0.017, dy + 0.024, 0.26));
    const cx = beamAt(-0.62) - 0.045; cb.box(0.005, 0.075, 0.026, STEEL, X(s * cx, deckY(cx, -0.62) + 0.03, -0.62));
    for (const [x, z] of [[0.5, 2.3]]) { const y = deckY(x, z) + 0.022; cb.rod([s * x, y, z - 0.07], [s * x, y, z + 0.07], 0.008, STEEL, 6).cyl(0.011, 0.009, 0.024, STEEL, X(s * x, y - 0.012, z - 0.02), 6).cyl(0.011, 0.009, 0.024, STEEL, X(s * x, y - 0.012, z + 0.02), 6); }
  }
  { const y = deckY(0, -1.95) + 0.022; cb.rod([0, y, -2.02], [0, y, -1.88], 0.009, STEEL, 6).cyl(0.012, 0.01, 0.024, STEEL, X(0, y - 0.012, -1.97), 6).cyl(0.012, 0.01, 0.024, STEEL, X(0, y - 0.012, -1.93), 6); }
  const stem = [0, 0.885, -2.44];
  cb.box(0.05, 0.008, 0.16, STEEL, X(0, deckY(0, -2.4) + 0.006, -2.4, 0.06)).box(0.006, 0.05, 0.05, STEEL, X(0, 0.882, -2.42));
  cb.cyl(0.07, 0.065, 0.018, ALU, X(0, deckY(0, MZ) + 0.005, MZ), 16);
  // halyard tails cleated on the mast foot deck, coiled
  for (const s of [-1, 1]) { const x = s * 0.13, z = MZ + 0.12, y = deckY(0.13, z) + 0.012; cb.box(0.02, 0.012, 0.09, BLACK, X(x, y, z)); cb.geo(new THREE.TorusGeometry(0.05, 0.008, 5, 16), s > 0 ? ROPE : S('#b8c7d8', 0.9), X(x + s * 0.06, y, z + 0.07, PI / 2)).geo(new THREE.TorusGeometry(0.043, 0.008, 5, 16), s > 0 ? ROPE : S('#b8c7d8', 0.9), X(x + s * 0.06, y + 0.011, z + 0.075, PI / 2)); }
  // mainsheet block and jammer on the case
  const BASE = new V3(0, 0.475, 0.80);
  cb.cyl(0.026, 0.02, 0.05, STEEL, X(0, 0.385, 0.80), 10).cyl(0.034, 0.034, 0.02, BLACK, X(-0.012, 0.445, 0.80, 0, 0, PI / 2), 14).cyl(0.034, 0.034, 0.02, BLACK, X(0.014, 0.445, 0.80, 0, 0, PI / 2), 14).box(0.05, 0.075, 0.018, STEEL, X(0, 0.44, 0.80)).box(0.04, 0.012, 0.06, ALU, X(0, 0.445, 0.87, -0.4));
  // bailer (Oesfass) and coil under the thwart, transom rudder fittings, outboard bracket
  cb.loft([{ y: 0, w: 0.07, d: 0.09 }, { y: 0.012, w: 0.078, d: 0.1 }, { y: 0.13, w: 0.088, d: 0.112 }, { y: 0.131, w: 0.08, d: 0.104 }, { y: 0.02, w: 0.07, d: 0.09 }], S('#e07a1c', 0.55), X(0.34, FLOOR + 0.03, 0.46), 14);
  for (const y of [0.42, 0.12]) cb.box(0.06, 0.022, 0.06, STEEL, X(0, y, 2.53));
  const OX = -0.44;
  cb.box(0.2, 0.2, 0.03, S('#2a2e33', 0.6), X(OX, 0.5, 2.525)).box(0.17, 0.04, 0.08, S('#2a2e33', 0.6), X(OX, 0.61, 2.52));
  const cockpit = add(cb.mesh(paint, 'cockpit'));

  // hidden lid for the water
  const mb = new Build();
  mb.grid(4, no, (u, v, i, j) => { const [x, z] = loop[j]; const q = lerp(-x, x, u); return [q, deckY(x, z) + 0.004, z]; }, W1, { flip: true });
  const waterMask = add(new THREE.Mesh(mb.geometry(), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true, side: THREE.DoubleSide })));
  waterMask.name = 'wassermaske'; waterMask.renderOrder = 5; waterMask.raycast = () => {};

  // ── mast, shrouds, forestay
  const hound = 5.32, spr = 3.35, spX = 0.40, spZ = MZ + 0.14;
  const rm = new Build();
  rm.loft([{ y: deckY(0, MZ), w: 0.036, d: 0.047 }, { y: 4.6, w: 0.036, d: 0.047 }, { y: 6.98, w: 0.024, d: 0.031 }, { y: 7.0, w: 0.018, d: 0.024 }].map((s) => ({ ...s, n: 2.2 })), ALU, X(0, 0, MZ), 14);
  rm.box(0.012, 5.75, 0.012, BLACK, X(0, 4.05, MZ + 0.046, 0.0014));
  rm.box(0.05, 0.03, 0.1, STEEL, X(0, 6.99, MZ + 0.03)).cyl(0.03, 0.03, 0.014, BLACK, X(0, 6.975, MZ + 0.075, 0, 0, PI / 2), 10).box(0.018, 0.05, 0.05, STEEL, X(0, hound, MZ - 0.05)).box(0.05, 0.035, 0.05, STEEL, X(0, GY, MZ + 0.055));
  rm.rod([0.042, 0.8, MZ + 0.02], [0.03, 6.9, MZ + 0.02], 0.004, ROPE, 4).rod([-0.042, 0.8, MZ - 0.02], [-0.02, hound, MZ - 0.045], 0.004, S('#b8c7d8', 0.9), 4);
  rm.box(0.012, 0.012, 0.09, ALU, X(0.045, 0.98, MZ)).box(0.012, 0.012, 0.09, ALU, X(-0.045, 0.92, MZ));
  const mast = add(rm.mesh(paint, 'mast'));
  const sb = new Build();
  for (const s of [-1, 1]) sb.rod([s * 0.02, spr, MZ], [s * spX, spr + 0.03, spZ], 0.014, ALU, 8, 0.01).ball(0.014, BLACK, X(s * spX, spr + 0.03, spZ), 7);
  const saling = add(sb.mesh(paint, 'saling'));
  const wb = new Build(), cpx = beamAt(-0.62) - 0.045, cpy = deckY(cpx, -0.62) + 0.06;
  for (const s of [-1, 1]) wb.rod([s * cpx, cpy + 0.12, -0.62], [s * spX, spr + 0.03, spZ], 0.0035, STEEL, 5).rod([s * spX, spr + 0.03, spZ], [s * 0.03, hound, MZ], 0.0035, STEEL, 5).rod([s * cpx, cpy - 0.01, -0.62], [s * cpx * 0.99, cpy + 0.13, -0.621], 0.0085, STEEL, 6);
  const wanten = add(wb.mesh(paint, 'wanten'));
  const fb = new Build().rod(stem, [0, hound, MZ - 0.05], 0.0035, STEEL, 5).rod(stem, [0, 0.885 + 0.075, -2.44 + 0.027], 0.0085, STEEL, 6);
  const vorstag = add(fb.mesh(paint, 'vorstag'));

  // ── wind indicator
  const vane = add(new THREE.Group()); vane.position.set(0, 7.02, MZ);
  const vb = new Build();
  vb.rod([0, 0.13, -0.2], [0, 0.13, 0.12], 0.0035, BLACK, 5).geo(new THREE.ConeGeometry(0.016, 0.06, 8), S('#d3201f', 0.5), X(0, 0.13, -0.23, -PI / 2));
  for (const f of [false, true]) vb.grid(1, 1, (u, v) => [0, 0.13 + (u - 0.5) * lerp(0.05, 0.1, v), 0.09 + v * 0.13], S('#d3201f', 0.6), { flip: f });
  const vaneMesh = add(vb.mesh(paint, 'verklicker'), vane);
  const vb2 = new Build().rod([0, -0.03, 0], [0, 0.14, 0], 0.004, BLACK, 5);
  for (const s of [-1, 1]) vb2.rod([0, 0.075, 0], [s * 0.1, 0.075, 0.16], 0.0025, BLACK, 4).box(0.034, 0.034, 0.003, S('#d3201f', 0.6), X(s * 0.1, 0.075, 0.16, 0, s * 0.56, 0));
  const vaneFix = add(vb2.mesh(paint, 'verklicker-marken')); vaneFix.position.copy(vane.position);

  // ── boom
  const boomG = add(new THREE.Group()); boomG.position.set(0, GY, GZ);
  const BL = DIMS.boomLength, BR = 0.03;    // rises BR per metre
  const bb = new Build(), tilt = -Math.atan(BR);
  bb.loft([{ y: 0.02, w: 0.024, d: 0.03 }, { y: 0.05, w: 0.03, d: 0.04 }, { y: BL - 0.02, w: 0.03, d: 0.04 }, { y: BL, w: 0.026, d: 0.035 }].map((s) => ({ ...s, n: 2.8 })), ALU, X(0, 0, 0, PI / 2 + tilt), 12);
  bb.loft([{ y: BL, w: 0.031, d: 0.041 }, { y: BL + 0.02, w: 0.031, d: 0.041 }, { y: BL + 0.03, w: 0.015, d: 0.02 }], BLACK, X(0, 0, 0, PI / 2 + tilt), 12);
  const SHX = 1.60, VGX = 0.62;             // mainsheet and vang positions on the boom
  const blk = (z, y = 0) => { const by = BR * z - 0.075 - y; bb.cyl(0.027, 0.027, 0.018, BLACK, X(0, by, z, 0, 0, PI / 2), 12).box(0.028, 0.05, 0.012, STEEL, X(0, by + 0.018, z)).box(0.066, 0.012, 0.03, STEEL, X(0, BR * z - 0.044, z)); };
  blk(SHX); blk(SHX + 0.12); bb.box(0.012, 0.045, 0.03, STEEL, X(0, BR * VGX - 0.055, VGX));
  bb.rod([0.033, BR * 1.7 + 0.0, 1.7], [0.033, BR * 2.7, 2.7], 0.004, S('#c44', 0.9), 4);
  const boomMesh = add(bb.mesh(paint, 'grossbaum'), boomG);

  // flaked mainsail on the boom
  const CL = S('#e9e6da', 0.85), TIE = S('#1f4f8c', 0.8), k0 = rng(5), ties = [0.35, 0.95, 1.55, 2.15];
  const tieAt = (z) => ties.reduce((m, t) => max(m, exp(-pow((z - t) / 0.055, 2))), 0);
  const fm = new Build(), ph = Array.from({ length: 6 }, () => k0() * 6.28);
  fm.grid(26, hi ? 56 : 36, (u, v) => {
    const z = 0.03 + v * 2.52, a = u * 2 * PI, tie = tieAt(z), end = pow(max(0, 1 - pow(abs(2 * v - 1), 7)), 0.5);
    let r = 1 + 0.13 * sin(6 * a + 2.2 * sin(z * 2.3 + ph[0]) + z * 1.1) + 0.07 * sin(11 * a + 3 * sin(z * 3.1 + ph[1])) + 0.05 * sin(z * 9 + ph[2] + 2 * a);
    r *= lerp(1, 0.64, tie) * end; const hh = lerp(0.155, 0.10, v) * (1 + 0.1 * sin(z * 4 + ph[3])), ww = lerp(0.10, 0.075, v) * (1 + 0.14 * sin(z * 5.1 + ph[4]));
    return [ww * r * cos(a) * (sin(a) < 0 ? 1.12 : 1), hh * (0.72 + r * sin(a) * 0.95), z];
  }, CL, { flip: false, style: (u, v) => (tieAt(0.03 + v * 2.52) > 0.6 ? TIE : CL) });
  const bundle = add(fm.mesh(paint, 'grosssegel-aufgetucht'), boomG); bundle.position.y = 0.035; bundle.rotation.x = -Math.atan(BR);

  // lowered jib on the foredeck
  const jm = new Build();
  jm.grid(hi ? 30 : 20, hi ? 36 : 24, (u, v) => {
    const z = lerp(-2.32, -1.12, v), w = min(0.36, beamAt(z) * 0.62) * pow(max(0, 1 - pow(abs(2 * v - 1), 5)), 0.5) * (1 + 0.16 * sin(z * 11 + ph[5]) + 0.1 * sin(z * 23)), q = 2 * u - 1, x = q * w;
    const f = pow(max(0, 1 - q * q), 0.55) * pow(max(0, sin(PI * clamp(v, 0, 1))), 0.4);
    const h = f * (0.085 + 0.032 * sin(q * 9 + 3 * sin(z * 5) + z * 4) + 0.022 * sin(q * 17 - z * 13) + 0.02 * sin(z * 19 + q * 4));
    return [x, deckY(abs(x), z) + 0.004 + h, z];
  }, CL, { flip: true });
  const jbundle = add(jm.mesh(paint, 'fock-geborgen'));

  // ── sails
  const mWin = new THREE.Vector4(1.05 / 2.7, 0.42 / 5.6, 0.85 / 2.7, 0.42 / 5.6), jWin = new THREE.Vector4(0.62 / 1.9, 0.36 / 4.2, 0.6 / 1.9, 0.34 / 4.2);
  const mTex = sailTexture(hi ? 1024 : 512, hi ? 2048 : 1024, { foot: 2.7, luff: 5.6, chord: mainChord, slope: 0.10, step: 0.78, battens: [[1.18, 0.75], [2.28, 0.8], [3.36, 0.72], [4.42, 0.55]], reefs: [1.0, 1.95], win: [[1.05, 0.42, 0.85, 0.42]] });
  const jTex = sailTexture(hi ? 512 : 256, hi ? 1024 : 512, { foot: 1.93, luff: 4.2, chord: jibChord, slope: 0.16, step: 0.72, win: [[0.62, 0.36, 0.6, 0.34]] });
  jWin.set(0.62 / 1.93, 0.36 / 4.2, 0.6 / 1.93, 0.34 / 4.2);
  const num = numberTexture();
  // front face of the grid looks to port when the boom is amidships; port number sits lower
  const nb = 0.98, mk = (x, y) => new THREE.Vector4(x / 2.7, y / 5.6, nb / 2.7, nb / 5.6);
  const mMat = clothMaterial(mTex, { win: mWin, num, r0: mk(0.42, 2.42), r1: mk(0.42, 3.30) });
  const jMat = clothMaterial(jTex, { win: jWin });
  const main = new Sail(hi ? 26 : 16, hi ? 34 : 20, { ox: 0, oy: GY + 0.055, oz: GZ + 0.005, ly: 1, lz: 0, len: 5.6, chord: mainChord, foot: 2.7, rise: BR * 2.7, jib: false });
  const sd = new V3(0, hound - stem[1], MZ - 0.05 - stem[2]).normalize();
  const jib = new Sail(hi ? 20 : 12, hi ? 26 : 16, { ox: 0, oy: stem[1] + sd.y * 0.12, oz: stem[2] + sd.z * 0.12, ly: sd.y, lz: sd.z, len: 4.2, chord: jibChord, foot: 1.93, rise: 0.05, jib: true });
  const sailMesh = (s, m, w, name) => {
    const a = new THREE.Mesh(s.g, m), b = new THREE.Mesh(s.g, windowMaterial(w));
    a.name = name; b.name = name + '-fenster'; a.castShadow = a.receiveShadow = true; b.renderOrder = 20; b.raycast = () => {}; group.add(a, b); return [a, b];
  };
  const [mainMesh, mainWin] = sailMesh(main, mMat, mWin, 'grosssegel'), [jibMesh, jibWin] = sailMesh(jib, jMat, jWin, 'fock');

  // ── running rigging
  const msD = new Dyn(), BLUEROPE = S('#dfe4ea', 0.9), RR = (a, b) => (r) => (r % 2 ? a : b);
  const msL = [0, 1, 2].map(() => msD.loft(2, 6, BLUEROPE)), msT = msD.loft(12, 6, BLUEROPE);
  const mainsheet = add(msD.mesh(paint, 'grossschot', 6));
  const jsD = new Dyn(), GR = S('#3c8f5a', 0.9), jsL = [jsD.loft(11, 6, GR), jsD.loft(11, 6, GR)], jsT = [jsD.loft(8, 6, GR), jsD.loft(8, 6, GR)];
  const jibsheet = add(jsD.mesh(paint, 'fockschot', 6));
  const vgD = new Dyn(), vgL = [0, 1].map(() => vgD.loft(2, 6, S('#c8413a', 0.9))), vgB = vgD.loft(6, 8, BLACK);
  const vang = add(vgD.mesh(paint, 'baumniederholer', 4));
  const dkD = new Dyn(), dkL = dkD.loft(8, 4, ROPE), dirk = add(dkD.mesh(paint, 'dirk', 8));

  // telltales: jib luff 3 heights x 2 sides, main leech 3
  const ttD = new Dyn(), TT = [];
  const tr = S('#c8191d', 0.8), tg = S('#0d8a3c', 0.8), bl = S('#20242a', 0.8);
  for (const f of [0.22, 0.47, 0.7]) for (const s of [-1, 1]) TT.push({ L: ttD.loft(7, 4, s < 0 ? tr : tg), sail: jib, i: Math.round(jib.NU * 0.2), j: Math.round(jib.NV * f), s, len: 0.2, ph: f * 9 + s });
  for (const f of [0.28, 0.54, 0.79]) TT.push({ L: ttD.loft(7, 4, bl), sail: main, i: main.NU, j: Math.round(main.NV * f), s: 0, len: 0.19, ph: f * 11 });
  const tell = add(ttD.mesh(paint, 'windfaeden')); tell.castShadow = false;

  // ── rudder, tiller, extension
  const rudG = add(new THREE.Group()); rudG.position.set(0, 0, 2.57);
  const rb = new Build();
  const foil = (b, secs, st, mat) => b.grid(14, secs.length - 1, (u, v, i, j) => { const s = secs[j], a = u * 2 * PI, c = (1 - cos(a)) / 2; return [s.t * 0.5 * 2.6 * (0.55 * sqrt(c) * (1 - c) + 0.12 * (1 - c)) * Math.sign(sin(a) || 0) * 1.6, s.y, s.z + c * s.c]; }, st, { flip: false });
  foil(rb, [{ y: 0.10, z: 0.0, c: 0.25, t: 0.034 }, { y: -0.2, z: 0.005, c: 0.25, t: 0.034 }, { y: -0.5, z: 0.02, c: 0.225, t: 0.028 }, { y: -0.66, z: 0.04, c: 0.18, t: 0.02 }, { y: -0.72, z: 0.075, c: 0.09, t: 0.008 }, { y: -0.725, z: 0.1, c: 0.02, t: 0.002 }], S('#eef0ee', 0.35));
  for (const s of [-1, 1]) rb.loft([{ y: 0, w: 0.007, d: 0.075 }, { y: 0.2, w: 0.007, d: 0.10 }, { y: 0.46, w: 0.007, d: 0.075 }, { y: 0.6, w: 0.007, d: 0.05 }].map((q) => ({ ...q, n: 5 })), ALU, X(s * 0.026, 0.05, 0.075), 12);
  rb.cyl(0.028, 0.028, 0.062, STEEL, X(0, 0.12, 0.075, 0, 0, PI / 2), 12).rod([0, 0.08, 0.0], [0, 0.48, 0.0], 0.009, STEEL, 6).box(0.05, 0.05, 0.1, BLACK, X(0, 0.635, 0.05));
  rb.rod([0.02, 0.3, 0.12], [0.02, 0.62, 0.05], 0.003, ROPE, 4);
  const rudMesh = add(rb.mesh(paint, 'ruder'), rudG);
  const TL = 0.98, TY = 0.66, pb = new Build();
  pb.loft([{ y: -0.1, w: 0.02, d: 0.021 }, { y: 0.1, w: 0.021, d: 0.024 }, { y: 0.6, w: 0.018, d: 0.019 }, { y: TL, w: 0.014, d: 0.014 }, { y: TL + 0.012, w: 0.008, d: 0.008 }], VAR, X(0, TY - 0.02, 0, -PI / 2 + 0.035), 10);
  const pinne = add(pb.mesh(wood, 'pinne'), rudG);
  const exG = add(new THREE.Group()), xb = new Build();
  xb.cyl(0.0095, 0.0095, 0.98, ALU, X(0, 0, 0.49, PI / 2), 8).cyl(0.0135, 0.0135, 0.2, RUBBER, X(0, 0, 0.88, PI / 2), 8).ball(0.017, BLACK, X(0, 0, 0.99), 7).cyl(0.012, 0.012, 0.05, BLACK, X(0, 0, 0.0, PI / 2), 8);
  const extension = add(xb.mesh(paint, 'pinnenausleger'), exG);

  // ── centreboard
  const boardG = add(new THREE.Group()); boardG.position.set(0, 0.02, -0.12);
  const sbd = new Build();
  foil(sbd, [{ y: 0.2, z: -0.10, c: 0.38, t: 0.026 }, { y: -0.2, z: -0.10, c: 0.38, t: 0.028 }, { y: -0.7, z: -0.03, c: 0.33, t: 0.026 }, { y: -1.05, z: 0.04, c: 0.26, t: 0.02 }, { y: -1.15, z: 0.1, c: 0.14, t: 0.01 }, { y: -1.165, z: 0.15, c: 0.03, t: 0.002 }], S('#e6e9e8', 0.35));
  const board = add(sbd.mesh(paint, 'schwert'), boardG);

  // ── outboard
  const obG = add(new THREE.Group()); obG.position.set(OX, 0.66, 2.60);
  const ob = new Build(), CW = S('#23272c', 0.38), CG = S('#8c9298', 0.45);
  ob.loft([{ y: 0.02, w: 0.0, d: 0.0 }, { y: 0.021, w: 0.075, d: 0.12 }, { y: 0.04, w: 0.098, d: 0.158 }, { y: 0.10, w: 0.104, d: 0.168 }, { y: 0.102, w: 0.104, d: 0.168, st: S('#d8dcde', 0.4) }, { y: 0.122, w: 0.105, d: 0.169, st: S('#d8dcde', 0.4) }, { y: 0.124, w: 0.105, d: 0.169 }, { y: 0.22, w: 0.103, d: 0.164 }, { y: 0.275, w: 0.09, d: 0.14 }, { y: 0.30, w: 0.065, d: 0.10 }, { y: 0.308, w: 0.0, d: 0.0 }].map((s) => ({ ...s, n: 3.2 })), CW, X(0, 0, 0.09), 20);
  ob.loft([{ y: 0.03, w: 0.05, d: 0.08 }, { y: -0.12, w: 0.042, d: 0.07 }, { y: -0.45, w: 0.032, d: 0.062 }, { y: -0.66, w: 0.028, d: 0.06 }, { y: -0.8, w: 0.02, d: 0.055 }].map((s) => ({ ...s, n: 2.3 })), CG, X(0, 0, 0.09), 12);
  ob.box(0.13, 0.008, 0.2, CG, X(0, -0.645, 0.13)).loft([{ y: -0.15, w: 0.0, d: 0.0 }, { y: -0.12, w: 0.02, d: 0.02 }, { y: -0.05, w: 0.033, d: 0.035 }, { y: 0.06, w: 0.034, d: 0.036 }, { y: 0.12, w: 0.025, d: 0.026 }, { y: 0.17, w: 0.012, d: 0.012 }, { y: 0.18, w: 0, d: 0 }].map((s) => ({ ...s, n: 2 })), CG, X(0, -0.79, 0.11, PI / 2), 10);
  ob.box(0.008, 0.12, 0.09, CG, X(0, -0.88, 0.11));
  for (let i = 0; i < 3; i++) { const a = i * 2 * PI / 3, m = X(0, -0.79, 0.262, 0, 0, a); m.multiply(X(0, 0.055, 0, 0, 0.6, 0, 1, 1, 1)); ob.ball(0.05, S('#3a3f44', 0.4, 0.5), m.multiply(X(0, 0, 0, 0, 0, 0, 0.62, 1, 0.09)), 8); }
  ob.box(0.13, 0.16, 0.05, CW, X(0, -0.08, -0.01)).box(0.035, 0.035, 0.05, CW, X(0, 0.07, -0.07));
  const outboard = add(ob.mesh(paint, 'aussenborder'), obG);
  const ohG = add(new THREE.Group(), obG); ohG.position.set(0, 0.075, -0.09);
  const outHandle = add(new Build().rod([0, 0, 0], [0, 0.01, -0.2], 0.014, CW, 8).rod([0, 0.01, -0.2], [0, 0.015, -0.32], 0.019, RUBBER, 8).mesh(paint, 'aussenborder-pinne'), ohG);

  // ── fenders and lines
  const fdb = new Build();
  for (const s of [-1, 1]) for (const z of [-0.75, 1.15]) {
    const x = beamAt(z) + 0.085, y = 0.27; fdb.loft([{ y: -0.23, w: 0.0, d: 0.0 }, { y: -0.225, w: 0.04, d: 0.04 }, { y: -0.18, w: 0.072, d: 0.072 }, { y: -0.12, w: 0.08, d: 0.08 }, { y: 0.12, w: 0.08, d: 0.08 }, { y: 0.18, w: 0.07, d: 0.07 }, { y: 0.22, w: 0.03, d: 0.03, st: BLUE }, { y: 0.25, w: 0.018, d: 0.018, st: BLUE }, { y: 0.255, w: 0, d: 0, st: BLUE }].map((q) => ({ ...q, n: 2 })), S('#f0f1ef', 0.5), X(s * x, y, z), 14);
    const ix = openHalf(z) + (z < 0 ? 0.3 : 0.0); fdb.tube([[s * x, y + 0.24, z], [s * (x - 0.055), deckY(beamAt(z), z) + 0.03, z], [s * (beamAt(z) - 0.12), deckY(beamAt(z) - 0.12, z) + 0.008, z]], 0.006, BLUE, 5);
  }
  const fenders = add(fdb.mesh(paint, 'fender'));
  const lnD = new Dyn(), lnL = [lnD.loft(14, 6, S('#22252b', 0.9)), lnD.loft(14, 6, S('#22252b', 0.9))], lines = add(lnD.mesh(paint, 'festmacher', 9));

  // ── crew
  const helm = new Person({ name: 'steuermann', z: 1.27, scale: 1.0, sleeve: '#2c4a6b', trousers: '#2b3036', boots: '#1d2124', hair: '#4a3626', cap: '#f0f0ec' }, paint);
  const trimmer = new Person({ name: 'vorschoter', z: 0.0, scale: 0.955, sleeve: '#d9dcd8', trousers: '#243a57', boots: '#33383c', hair: '#b98c4e', cap: '#27486e', tail: true }, paint);
  add(helm.mesh); add(trimmer.mesh);
  const helmEye = add(new THREE.Object3D()); helmEye.name = 'helmEye';

  // ───────────────────────── batches: static paint, static wood, everything that moves
  const proxy = (m) => { m.layers.set(PROXY_LAYER); return m; };
  const concat = (list, get, T = Float32Array) => { let n = 0; for (const m of list) n += get(m).length; const a = new T(n); n = 0; for (const m of list) { a.set(get(m), n); n += get(m).length; } return a; };
  function batch(list, mat, name) {
    const g = new THREE.BufferGeometry();
    for (const [k, w] of [['position', 3], ['normal', 3], ['uv', 2], ['color', 3], ['aRM', 2]]) g.setAttribute(k, new THREE.BufferAttribute(concat(list, (m) => m.geometry.attributes[k].array), w));
    const idx = []; let o = 0; for (const m of list) { const a = m.geometry.index.array; for (let i = 0; i < a.length; i++) idx.push(a[i] + o); m.userData.first = o; o += m.geometry.attributes.position.count; proxy(m); }
    g.setIndex(idx); const b = new THREE.Mesh(g, mat); b.name = name; b.castShadow = b.receiveShadow = true; b.raycast = () => {}; group.add(b); return b;
  }
  // vaneFix is the only static one with an offset
  vaneFix.geometry.translate(vaneFix.position.x, vaneFix.position.y, vaneFix.position.z); vaneFix.position.set(0, 0, 0);
  batch([cockpit, mast, saling, wanten, vorstag, vaneFix], paint, 'boat-paint'); batch([deck, trim], wood, 'boat-wood');
  const dyns = [msD, jsD, vgD, dkD, ttD, helm.d, trimmer.d], rigids = [boomMesh, vaneMesh, rudMesh, extension, board, outboard, outHandle];
  const moving = batch([...dyns.map((d) => d.m), ...rigids], paint, 'boat-moving'), mvA = moving.geometry.attributes;
  mvA.position.setUsage(THREE.DynamicDrawUsage); mvA.normal.setUsage(THREE.DynamicDrawUsage); moving.geometry.boundingSphere = new THREE.Sphere(new V3(0, 2.6, 0), 6.5);
  for (const d of dyns) {              // ropes and crew write straight into the batch
    const a = d.m.userData.first * 3, b = a + d.P.length; d.P = mvA.position.array.subarray(a, b); d.N = mvA.normal.array.subarray(a, b);
    d.g.attributes.position.array = d.P; d.g.attributes.normal.array = d.N;
  }
  const rigidOf = (m) => ({ m, last: new Float64Array(16), p: m.geometry.attributes.position.array, n: m.geometry.attributes.normal.array, o: m.userData.first });
  const RG = rigids.map(rigidOf), rm4 = new THREE.Matrix4();
  function placeRigids() {
    const P = mvA.position.array, N = mvA.normal.array;
    for (let q = 0; q < RG.length; q++) {
      const R = RG[q], e = rm4.elements; let g = R.m, same = true; g.updateMatrix(); rm4.copy(g.matrix);
      while ((g = g.parent) !== group) { g.updateMatrix(); rm4.premultiply(g.matrix); }
      for (let i = 0; i < 16; i++) if (R.last[i] !== e[i]) { same = false; R.last[i] = e[i]; }
      if (same) continue;
      for (let i = 0, k = R.o * 3; i < R.p.length; i += 3, k += 3) {
        const x = R.p[i], y = R.p[i + 1], z = R.p[i + 2], a = R.n[i], b = R.n[i + 1], c = R.n[i + 2];
        P[k] = e[0] * x + e[4] * y + e[8] * z + e[12]; P[k + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]; P[k + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
        N[k] = e[0] * a + e[4] * b + e[8] * c; N[k + 1] = e[1] * a + e[5] * b + e[9] * c; N[k + 2] = e[2] * a + e[6] * b + e[10] * c;
      }
    }
    mvA.position.needsUpdate = mvA.normal.needsUpdate = true;
  }

  // ───────────────────────── state
  const st = { boom: 0.35, jib: 0.3, side: 1, main: 1, jibOut: 1, rudder: 0, luff: 0, luffJib: null, stall: 0, stallJib: 0, time: 0, heel: 0, windSpeed: 5 };
  const cs = { side: 0, hike: 0, count: 2, trimmer: null }, bd = { want: 1, now: 1 }, od = { want: 0, now: 0 };
  let sMain = 1, sJib = 1, dMain = 1, dJib = 1, sLuff = 0, sLuffJ = 0, last = null, quiet = 0, lastSide = -1, bal = 0;
  const clew = new V3(), v1 = new V3(), v2 = new V3(), v3 = new V3(), tip = new V3(), look = new V3(0, 0.16, -1).normalize(), look2 = new V3(0, 0.5, -1).normalize(), gM = new V3(), gJ = new V3(), stowed = new V3(0.16, 0, -1.1);
  stowed.y = deckY(0.16, -1.1) + 0.03;

  function update(dt, snap) {
    const t = st.time, ws = st.windSpeed, ease = (r) => (snap ? 1 : 1 - exp(-dt * r));
    const luff = sLuff += (clamp(st.luff, 0, 1) - sLuff) * ease(9), luffJ = sLuffJ += (clamp(st.luffJib == null ? st.luff : st.luffJib, 0, 1) - sLuffJ) * ease(9);
    // belly follows the lee side, S-shaped on the way
    const want = clamp(st.side, -1, 1);
    if (abs(want - sMain) > 0.02) dMain = want > sMain ? 1 : -1; if (abs(want - sJib) > 0.02) dJib = want > sJib ? 1 : -1;
    sMain += (want - sMain) * ease(4.5); sJib += (want - sJib) * ease(5.5);
    const m = clamp(st.main, 0, 1), jo = clamp(st.jibOut, 0, 1);
    const shake = 0.02 * sstep(0.3, 1, luff) * sin(2 * PI * (1.05 + 0.13 * min(ws, 14)) * 0.5 * t) * sstep(1, 5, ws) * m;
    const boom = st.boom + shake;
    boomG.rotation.y = boom;

    // main
    mainMesh.visible = mainWin.visible = m > 0.03; bundle.visible = m < 0.985;
    if (mainMesh.visible) main.update(boom, sMain, dMain, m, luff, t, ws, 1);
    if (bundle.visible) { const q = sqrt(1 - m); bundle.scale.set(q, q, 1); }
    // jib: the clew is dragged around the mast when the angle passes zero
    jibMesh.visible = jibWin.visible = jo > 0.03; jbundle.visible = jo < 0.97;
    const full = lerp(0.70, 1, sstep(0.015, 0.17, abs(st.jib)));
    if (jibMesh.visible) { jib.update(st.jib, sJib, dJib, jo, luffJ, t + 0.37, ws, full); jib.at(jib.NU, 0, clew); } else clew.copy(stowed);
    if (jo < 0.25) clew.lerp(stowed, sstep(0.25, 0.03, jo));
    if (jbundle.visible) { jbundle.scale.y = 1; jbundle.scale.x = lerp(0.55, 1, 1 - jo); jbundle.position.y = -0.09 * sstep(0.6, 1, jo); }

    // crew places
    const cw = clamp(cs.side, -1, 1);
    if (abs(cw) > 0.12) lastSide = cw > 0 ? 1 : -1;
    quiet = abs(cw) < 0.3 ? quiet + dt : 0;                  // light wind or run: sit on both sides
    const balance = quiet > 1.2 || (snap && abs(cw) < 0.12 && cs.balance) ? 1 : 0;
    bal += (balance - bal) * ease(1.6);
    const hw = lerp(Math.sign(cw) * min(1, sstep(0, 0.62, abs(cw))), lastSide, bal);
    let tw = cs.trimmer == null ? lerp(cw, -0.86 * lastSide, bal) : clamp(cs.trimmer, -1, 1);
    const move = (p, to, r) => { const d = (to - p.s) * ease(r); p.s += snap ? d : clamp(d, -dt * 1.9, dt * 1.9); };
    move(helm, hw, 5); move(trimmer, tw, 6.5);
    const hk = clamp(cs.hike, 0, 1) * (1 - bal); helm.hike += (hk - helm.hike) * ease(3); trimmer.hike += (hk - trimmer.hike) * ease(3.4);

    // rudder and tiller
    rudG.rotation.y = st.rudder; pinne.rotation.y = 0;
    tip.set(-sin(st.rudder) * (TL - 0.02), TY + 0.012, 2.57 - cos(st.rudder) * (TL - 0.02));
    const hasHelm = cs.count > 0, hasTrim = cs.count > 1;
    helm.mesh.visible = hasHelm; trimmer.mesh.visible = hasTrim; if (!hasHelm) helm.d.hide(); if (!hasTrim) trimmer.d.hide();
    helm.body(helm.s, helm.hike, st.heel, 1); trimmer.body(trimmer.s, trimmer.hike, st.heel, 0.9);

    if (hasHelm) {
      const p = helm, w = sstep(-0.22, 0.22, p.s);           // left hand steers on starboard, right hand on port
      gM.copy(p.chest).addScaledVector(p.B1, 0.30).addScaledVector(p.U1, -0.02); gM.z += 0.15;   // tiller hand
      v1.copy(gM).sub(tip); const l = v1.length() || 1; if (l > 0.93) gM.copy(tip).addScaledVector(v1, 0.93 / l);
      v2.copy(p.chest).addScaledVector(p.B1, 0.35).addScaledVector(p.U1, -0.13); v2.z -= 0.20;   // sheet hand
      p.hand[0].lerpVectors(v2, gM, w); p.hand[1].lerpVectors(gM, v2, w);
      p.finish(look, 0);
      gM.copy(w > 0.5 ? p.grip[0] : p.grip[1]); if (w > 0.05 && w < 0.95) gM.lerpVectors(p.grip[1], p.grip[0], w);
      v3.copy(w > 0.5 ? p.grip[1] : p.grip[0]); if (w > 0.05 && w < 0.95) v3.lerpVectors(p.grip[0], p.grip[1], w);
      helmEye.position.copy(p.eye);
    } else { gM.set(0.05, 0.7, 0.95); v3.set(0.12, FLOOR + 0.05, 1.05); helmEye.position.set(0, 1.35, 1.27); }
    exG.position.copy(tip); v1.copy(gM).sub(tip).normalize(); exG.quaternion.setFromUnitVectors(_zAxis, v1);

    // mainsheet: three parts between boom and case, tail to the hand
    const sb_ = sin(boom), cb_ = cos(boom);
    for (let i = 0; i < 3; i++) {
      const bz = SHX + (i === 0 ? 0 : 0.12), side = (i - 1) * 0.018;
      v1.set(sb_ * bz + cb_ * side, GY + BR * bz - 0.085, GZ + cb_ * bz - sb_ * side); v2.set(BASE.x + (i === 2 ? 0.02 : i ? 0 : -0.02), BASE.y, BASE.z);
      hang(0, 2, v2, v1, 0); msD.rope(msL[i], Q, 0.0052);
    }
    v2.set(0, BASE.y - 0.03, BASE.z + 0.04); hang(0, 6, v2, v3, 0.03);
    v1.set(v3.x * 0.55, FLOOR + 0.035, v3.z - 0.05); hang(5, 7, v3, v1, hasHelm ? 0.05 : 0);
    for (let i = 5; i < 12; i++) { const k = i * 3 + 1; if (Q[k] < FLOOR + 0.035) Q[k] = FLOOR + 0.035; }
    msD.rope(msT, Q, 0.0052); msD.flush();

    // vang
    v1.set(0, 0.79, MZ + 0.05);
    for (let i = 0; i < 2; i++) { v2.set(sb_ * VGX + cb_ * (i - 0.5) * 0.02, GY + BR * VGX - 0.075, GZ + cb_ * VGX); hang(0, 2, v1, v2, 0); vgD.rope(vgL[i], Q, 0.004); }
    v2.set(sb_ * VGX, GY + BR * VGX - 0.075, GZ + cb_ * VGX); v2.sub(v1).normalize(); hang(0, 6, v3.copy(v1).addScaledVector(v2, 0.07), v2.multiplyScalar(0.15).add(v1), 0);
    vgD.rope(vgB, Q, 0.017); vgD.flush();

    dirk.visible = m < 0.97; if (!dirk.visible) dkD.hide();
    if (dirk.visible) { v1.set(0, 6.95, MZ + 0.07); v2.set(sb_ * (BL - 0.03), GY + BR * BL + 0.045, GZ + cb_ * (BL - 0.03)); hang(0, 8, v1, v2, 0.12 * sstep(0.05, 0.4, m)); dkD.rope(dkL, Q, 0.0032); dkD.flush(); }

    // trimmer: hands on the working sheet
    const js = st.jib, act = sstep(-0.05, 0.05, js);          // 1 = starboard sheet works
    if (hasTrim) {
      const p = trimmer;
      v1.copy(p.chest).addScaledVector(p.B1, 0.34).addScaledVector(p.U1, -0.06); v1.z -= 0.04; v2.copy(p.chest).addScaledVector(p.B1, 0.21).addScaledVector(p.U1, -0.17); v2.z += 0.05;
      const w = sstep(-0.22, 0.22, p.s); p.hand[1].lerpVectors(v2, v1, w); p.hand[0].lerpVectors(v1, v2, w);
      p.finish(look2, 0); gJ.lerpVectors(p.grip[0], p.grip[1], w);
    }
    // jib sheets: working one straight to the lead, lazy one round the front of the mast
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1, on = i ? act : 1 - act, lz = sstep(0.05, 0.22, -s * js) * (jo > 0.1 ? 1 : 0), L = LEAD[i];
      const sag = lerp(0.02, 0.14, 1 - on) + 0.1 * luffJ * on * sstep(0.2, 0.7, luffJ);
      v1.set(-s * 0.07, max(clew.y - 0.02, 0.78), MZ - 0.10); v2.lerpVectors(clew, L, 0.45).lerp(v1, lz);
      hang(0, 6, clew, v2, sag * 0.35 + luffJ * on * 0.02 * sin(t * 19)); hang(5, 6, v2, L, sag * 0.6);
      if (lz < 1) for (let q = 1; q < 10; q++) { const k = q * 3, f = q / 10, sg = sag * 4 * f * (1 - f) * (1 - lz); Q[k] = lerp(clew.x + (L.x - clew.x) * f, Q[k], lz); Q[k + 1] = lerp(clew.y + (L.y - clew.y) * f, Q[k + 1], lz) - sg; Q[k + 2] = lerp(clew.z + (L.z - clew.z) * f, Q[k + 2], lz); }
      for (let q = 1; q < 10; q++) { const k = q * 3, x = abs(Q[k]), z = Q[k + 2]; if (z < CK0 && z > -2.4 && x < beamAt(z)) { const y = deckY(x, z) + 0.012; if (Q[k + 1] < y) Q[k + 1] = y; } }
      if (lz > 0) for (let n = 0; n < 3; n++) for (let k = 3; k < 30; k++) Q[k] = lerp(Q[k], (Q[k - 3] + Q[k + 3]) * 0.5, 0.5 * lz);
      jsD.rope(jsL[i], Q, 0.0055);
      v1.set(s * 0.60, 0.63, 0.30); if (hasTrim) v1.lerp(gJ, on);
      hang(0, 5, L, v1, lerp(0.0, 0.03, on)); v2.set(s * lerp(0.52, 0.3, on), FLOOR + 0.04, 0.22); hang(4, 4, v1, v2, 0); jsD.rope(jsT[i], Q, 0.0055);
    }
    jsD.flush();

    // telltales
    const air = sstep(0.3, 2.5, ws);
    for (let n = 0; n < TT.length; n++) {
      const T = TT[n], S_ = T.sail, isJ = S_ === jib, on = (isJ ? jo : m) > 0.3; if (!on) { for (let r = 0; r < 7; r++) ttD.ring(T.L, r, 0, 3, 0, _Y, 0, look, 0); continue; }
      S_.at(T.i, T.j, v1); S_.at(T.i - 1, T.j, v2); v2.subVectors(v1, v2).normalize();
      const k = (T.j * (S_.NU + 1) + T.i) * 3; v3.set(-S_.N[k], -S_.N[k + 1], -S_.N[k + 2]);  // +: starboard side of the cloth
      const lee = T.s * sJib > 0, lf = isJ ? luffJ : luff, sl = isJ ? st.stallJib : st.stall;
      const wild = isJ ? (lee ? max(sstep(0.05, 0.6, sl), sstep(0.35, 0.8, lf)) : max(sstep(0.03, 0.28, lf), 0.3 * sl)) : max(sstep(0.05, 0.6, sl), 0.6 * sstep(0.2, 0.8, lf));
      const f1 = 15 + ws, base = isJ ? (lee ? -0.05 : 0.95) * wild : 0;
      v1.addScaledVector(v3, T.s * 0.012);
      for (let r = 0; r < 7; r++) {
        const u = r / 6, i3 = r * 3; Q[i3] = v1.x; Q[i3 + 1] = v1.y; Q[i3 + 2] = v1.z;
        const an = base + (0.07 + 1.0 * wild) * sin(f1 * t + T.ph - 4 * u) * (0.4 + u) - (1 - air) * 1.45, sd_ = isJ ? T.s * 0.05 : wild * sJib * 0.9 * sin(f1 * 0.7 * t + T.ph);
        const e = T.len / 6, ca = cos(an); v1.addScaledVector(v2, e * ca).addScaledVector(v3, e * sd_ * u); v1.y += e * sin(an);
      }
      ttD.rope(T.L, Q, 0.0042);
    }
    ttD.flush();

    bd.now += (bd.want - bd.now) * ease(2.2); boardG.rotation.x = -(1 - bd.now) * 1.42;
    od.now += (od.want - od.now) * ease(2.5); obG.rotation.x = -(1 - od.now) * 1.22; ohG.rotation.x = (1 - od.now) * 2.6;
    placeRigids();
  }

  const rig = {
    waterMask, helmEye,
    set(o) {
      for (const k in st) { const v = o[k]; if (v !== undefined && (v === null || v === v)) st[k] = v; }
      const snap = last === null || st.time < last || st.time - last > 0.6, dt = snap ? 0 : st.time - last; last = st.time;
      update(dt, snap);
    },
    setVane(a) { vane.rotation.y = -a; placeRigids(); },
    crew(o) { if (o.side !== undefined) cs.side = o.side; if (o.hike !== undefined) cs.hike = o.hike; if (o.count !== undefined) cs.count = o.count; if (o.trimmer !== undefined) cs.trimmer = o.trimmer; if (o.balance !== undefined) cs.balance = o.balance; },
    board(v) { bd.want = clamp(v, 0, 1); },
    outboard(o) { od.want = o.down ? 1 : 0; },
    firstPerson(on) { helm.noHead = !!on; },
    harbour(on, { side = 1, showLines = true, bow = null, stern = null } = {}) {
      fenders.visible = !!on; lines.visible = !!on && showLines;
      if (lines.visible) {
        const a = v1.set(0, deckY(0, -1.95) + 0.03, -1.95), b = v2.set(side * 1.9, 0.95, -2.7); if (bow) b.set(bow[0], bow[1], bow[2]);
        hang(0, 14, a, b, 0.12); lnD.rope(lnL[0], Q, 0.007);
        a.set(side * 0.5, deckY(0.5, 2.3) + 0.03, 2.3); b.set(side * 1.9, 0.95, 3.0); if (stern) b.set(stern[0], stern[1], stern[2]);
        hang(0, 14, a, b, 0.09); lnD.rope(lnL[1], Q, 0.007); lnD.flush();
      }
    },
    dispose() { const t = new Set(); group.traverse((o) => { if (o.geometry) { o.geometry.dispose(); t.add(o.material); } }); for (const m of t) { if (m.map) m.map.dispose(); m.dispose(); } num.dispose(); },
  };

  const parts = {
    rumpf: [hull], deck: [deck], cockpit: [cockpit], mast: [mast], grossbaum: [boomMesh], grosssegel: [mainMesh], fock: [jibMesh], vorstag: [vorstag], wanten: [wanten], saling: [saling],
    ruder: [rudMesh], pinne: [pinne], pinnenausleger: [extension], schwert: [board], grossschot: [mainsheet], fockschot: [jibsheet], baumniederholer: [vang], verklicker: [vaneMesh, vaneFix],
    windfaeden: [tell], dirk: [dirk], aussenborder: [outboard, outHandle], fender: [fenders], festmacher: [lines], steuermann: [helm.mesh], vorschoter: [trimmer.mesh], holz: [trim],
  };
  rig.setVane(0); rig.harbour(false); rig.crew({ side: -0.9, hike: 0, count: 2 }); rig.set({ time: 0 }); last = null;
  return { group, parts, rig, dims: { ...DIMS } };
}
const _zAxis = new V3(0, 0, 1);

// building blocks shared with traffic-models.js
export { Build, S as paintStyle, X as xform, spline, rng, lerp, clamp, sstep };
