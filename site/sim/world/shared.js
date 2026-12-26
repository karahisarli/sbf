// Shared uniforms and shader code: sky look-up table, haze, noise.
import * as THREE from 'three';

export const CURVE = 6.8e-8;          // earth curvature with refraction: drop = CURVE * d^2
export const LAYER_ENV = 5;           // objects seen by the environment cube camera

export const U = () => ({
  uSkyLut: { value: null },
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },     // real sun, may be below the horizon
  uKeyDir: { value: new THREE.Vector3(0, 1, 0) },     // sun or moon, whatever lights the scene
  uKeyCol: { value: new THREE.Color(1, 1, 1) },       // irradiance of the key light
  uAmbUp: { value: new THREE.Color(.3, .4, .6) },     // irradiance from the sky on a flat surface
  uBeta: { value: new THREE.Vector3(1.7e-5, 2.2e-5, 3.0e-5) },
  uNight: { value: 0 },
  uTime: { value: 0 },
  uCloud: { value: .3 },
  uNoise: { value: null },
  uWind: { value: new THREE.Vector2(0, 1) },          // unit vector the wind blows towards
  uWindSpeed: { value: 5 },
});

export const ATMO = /* glsl */`
uniform sampler2D uSkyLut;
uniform vec3 uSunDir, uKeyDir, uKeyCol, uAmbUp, uBeta;
uniform float uNight, uTime, uCloud;
vec3 skyRad(vec3 d){
  float el = asin(clamp(d.y, 0., 1.));
  vec2 h = d.xz / max(length(d.xz), 1e-5), s = uSunDir.xz / max(length(uSunDir.xz), 1e-5);
  float az = acos(clamp(dot(h, s), -1., 1.)) / 3.14159265;
  return texture2D(uSkyLut, vec2(az * (63./64.) + .5/64., sqrt(el / 1.5707964) * (63./64.) + .5/64.)).rgb;
}
vec3 hazed(vec3 col, vec3 p, vec3 cam){
  vec3 v = p - cam; float d = length(v); v /= max(d, 1e-4);
  float q = max(p.y, 0.) / 1400.;
  float dens = q > .01 ? (1. - exp(-q)) / q : 1.;
  vec3 ext = exp(-uBeta * d * dens);
  return col * ext + skyRad(normalize(vec3(v.x, .035, v.z))) * vec3(.76,.88,1.00) * (1. - ext);
}
`;

export const step01 = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export const lerp = (a, b, t) => a + (b - a) * t;
export function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// value noise that repeats every `per` cells
function lattice(per, rand) { const g = new Float32Array(per * per); for (let i = 0; i < g.length; i++) g[i] = rand(); return g; }
export function tileNoise(size, per, octaves, seed, gain = .5) {
  const r = rng(seed), out = new Float32Array(size * size); let amp = 1, sum = 0;
  for (let o = 0; o < octaves; o++, per *= 2, amp *= gain) {
    const g = lattice(per, r), k = per / size; sum += amp;
    for (let y = 0; y < size; y++) {
      const fy = y * k, y0 = fy | 0, ty = fy - y0, sy = ty * ty * (3 - 2 * ty), a = (y0 % per) * per, b = ((y0 + 1) % per) * per;
      for (let x = 0; x < size; x++) {
        const fx = x * k, x0 = fx | 0, tx = fx - x0, sx = tx * tx * (3 - 2 * tx), c = x0 % per, d = (x0 + 1) % per;
        const p = g[a + c] + (g[a + d] - g[a + c]) * sx, q = g[b + c] + (g[b + d] - g[b + c]) * sx;
        out[y * size + x] += amp * (p + (q - p) * sy);
      }
    }
  }
  for (let i = 0; i < out.length; i++) out[i] /= sum;
  return out;
}
export function noise2(seed) { // JS-side value noise, unbounded
  const n = 256, g = lattice(n, rng(seed));
  return (x, y) => { const xi = Math.floor(x), yi = Math.floor(y); let u = x - xi, v = y - yi; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
    const a = (yi & 255) * n, b = ((yi + 1) & 255) * n, c = xi & 255, d = (xi + 1) & 255;
    return lerp(lerp(g[a + c], g[a + d], u), lerp(g[b + c], g[b + d], u), v); };
}
const clamp8 = v => v < 0 ? 0 : v > 255 ? 255 : v;

// R soft fbm, G fine fbm, B field cell id, A field cell edge
export function noiseTexture(aniso) {
  const S = 512, a = tileNoise(S, 4, 7, 11), b = tileNoise(S, 32, 4, 12, .6), d = new Uint8Array(S * S * 4), r = rng(5), G = 22;
  const px = new Float32Array(G * G), py = new Float32Array(G * G), id = new Float32Array(G * G);
  for (let i = 0; i < G * G; i++) { px[i] = .15 + .7 * r(); py[i] = .15 + .7 * r(); id[i] = r(); }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const gx = x / S * G, gy = y / S * G, cx = gx | 0, cy = gy | 0; let d1 = 9, d2 = 9, best = 0;
    for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) {
      const k = ((cy + j + G) % G) * G + (cx + i + G) % G;
      const e = Math.abs(cx + i + px[k] - gx) + .8 * Math.abs(cy + j + py[k] - gy); // straight-ish edges
      if (e < d1) { d2 = d1; d1 = e; best = id[k]; } else if (e < d2) d2 = e;
    }
    const o = (y * S + x) * 4;
    d[o] = clamp8((a[y * S + x] - .5) * 420 + 128); d[o + 1] = clamp8((b[y * S + x] - .5) * 380 + 128); d[o + 2] = best * 255; d[o + 3] = clamp8((d2 - d1) * 900);
  }
  const t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = aniso; t.needsUpdate = true; return t;
}

export function canvas(w, h, draw) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); return c; }
export function canvasTexture(w, h, draw, { repeat = true, aniso = 4, srgb = true } = {}) {
  const t = new THREE.CanvasTexture(canvas(w, h, draw)); if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso; return t;
}
