// The lake. Wave shape is summed from a fixed set of waves (same numbers in JS and in the shader), ripples come from a normal map.
import * as THREE from 'three';
import { ATMO, CURVE, rng, step01, lerp, tileNoise } from './shared.js';

const NW = 14, G = 9.81, DM = 1024, DN = 512;       // waves drawn at once; depth map covers +-DM metres
const LENGTHS = [1.9, 2.9, 4.3, 6.4, 9.5, 14, 21], DIRS = 16;

export function waveHeight(U) { return Math.min(1.5, .25 * Math.pow(Math.max(U, 0) / 6.2, 1.6)); }   // significant height, m; short lake fetch

function rippleTexture(aniso) { // slopes x,z in RG, height in B, foam pattern in A; a wind sea running towards +x
  const S = 512, sx = new Float32Array(S * S), sz = new Float32Array(S * S), h = new Float32Array(S * S), r = rng(3), W = 110; let v = 0;
  for (let w = 0; w < W; w++) {
    const k = Math.exp(lerp(Math.log(5), Math.log(75), Math.pow(r(), .85))), th = (r() + r() + r() - 1.5) * 1.25, kx = Math.round(k * Math.cos(th)), kz = Math.round(k * Math.sin(th)), K = Math.hypot(kx, kz) || 1, ph = r() * 6.283, a = Math.pow(K, -.55) / K;
    const cx = new Float32Array(S), sn = new Float32Array(S), cz = new Float32Array(S), sN = new Float32Array(S); for (let i = 0; i < S; i++) { const p = i / S * 2 * Math.PI; cx[i] = Math.cos(kx * p + ph); sn[i] = Math.sin(kx * p + ph); cz[i] = Math.cos(kz * p); sN[i] = Math.sin(kz * p); }
    for (let y = 0, o = 0; y < S; y++) for (let x = 0; x < S; x++, o++) { const s = sn[x] * cz[y] + cx[x] * sN[y], c = cx[x] * cz[y] - sn[x] * sN[y], q = 1 + .35 * c; h[o] += a * c; sx[o] -= a * kx * s * q; sz[o] -= a * kz * s * q; }
  }
  for (let i = 0; i < sx.length; i++) v += sx[i] * sx[i] + sz[i] * sz[i]; const n = 1 / Math.sqrt(v / sx.length); // unit slope variance
  const f1 = tileNoise(S, 8, 5, 31, .62), f2 = tileNoise(S, 40, 3, 32, .6), d = new Uint8Array(S * S * 4), c8 = x => Math.max(0, Math.min(255, x));
  for (let i = 0; i < sx.length; i++) { d[i * 4] = c8(127.5 + sx[i] * n * 40); d[i * 4 + 1] = c8(127.5 + sz[i] * n * 40); d[i * 4 + 2] = c8(127.5 + h[i] * n * 700);
    const a = 1 - Math.abs(f1[i] * 2 - 1) * 2.6, b = 1 - Math.abs(f2[i] * 2 - 1) * 1.7; d[i * 4 + 3] = c8((Math.max(0, a) * .6 + Math.max(0, b) * .4) * 290 - 30); } // stringy foam
  const t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = aniso; t.needsUpdate = true; return t;
}

const WAVES = /* glsl */`
uniform vec4 uW[${NW}]; uniform float uA[${NW}]; uniform sampler2D uDepth;
float calmAt(vec2 p){           // sheltered water inside the breakwaters
  float in_ = smoothstep(-61., -58., p.x) * smoothstep(61., 58., p.x) * smoothstep(1.5, -1.5, p.y);
  return mix(1., .09 + .42 * exp(-length(p) / 17.), in_);
}
float depthMap(vec2 p){ vec2 q = p / ${(DM * 2).toFixed(1)} + .5; vec2 e = min(q, 1. - q); return min(e.x, e.y) < .002 ? 60. : texture2D(uDepth, q).r; }
`;
const VERT = /* glsl */`
attribute vec2 ring; uniform vec3 uGrid; varying vec3 vP; varying vec3 vBase;
${WAVES}
void main(){
  float az = uGrid.x + ring.x + .62 * sin(ring.x) * -1.; float r = ring.y * uGrid.y;
  vec2 p = cameraPosition.xz + vec2(sin(az), -cos(az)) * r;
  float y = 0., sp = max(r * .030, .22 * uGrid.y);
  if (r < 900.) { float k = calmAt(p) * smoothstep(-.1, 2., depthMap(p));
    for (int i = 0; i < ${NW}; i++) { vec4 w = uW[i]; float K = length(w.xy), L = 6.2831853 / K; float c = dot(w.xy, p) + w.z, a = uA[i]; y += a * (cos(c) + .5 * w.w * a * K * cos(2. * c)) * clamp((L / sp - 2.) * .5, 0., 1.); }
    y *= k; }
  vBase = vec3(p.x, y, p.y); vP = vBase; vP.y -= r * r * ${CURVE.toExponential()};
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.);
}`;
const FRAG = /* glsl */`
#include <packing>
varying vec3 vP; varying vec3 vBase;
${ATMO}
${WAVES}
uniform sampler2D uRip, uNoise, uWake, uGust; uniform samplerCube uEnv; uniform vec4 uWakeBox, uGustBox; uniform vec4 uRot[2]; uniform vec4 uScr[2]; uniform vec2 uRotW;
uniform vec3 uGrid, uWaterCol; uniform float uPix, uWindSpeed, uHs, uEnvMax; uniform vec2 uWind;
uniform vec4 uLP[LAMPS]; uniform vec3 uLC[LAMPS];
uniform vec4 uHull; uniform vec4 uHullDir;
#ifdef MIRROR
uniform sampler2D uMirror; uniform mat4 uMirrorM;
#endif
vec2 rip(vec2 p, vec4 R, vec4 sc, float s, float bias){ vec2 q = vec2(dot(p, R.xy), dot(p, R.zw)); vec2 t = texture2D(uRip, q / s - vec2(sc.x, 0.), bias).rg * 6.375 - 3.1875; return R.xy * t.x + R.zw * t.y; }
void main(){
  vec2 P = vBase.xz; vec3 V = cameraPosition - vP; float d = length(V); V /= d;
  #ifdef HULL
  if (uHull.w > 0.) { vec2 q = P - uHull.xy; vec2 b = vec2(dot(q, uHullDir.xy), dot(q, uHullDir.zw)); // b.x to starboard, b.y ahead
    float f = b.y / (uHull.z * .5); float hw = uHull.w * .5 * (f > 0. ? sqrt(max(1. - f * f * f, 0.)) : mix(1., .78, f * f)); if (abs(f) < 1. && abs(b.x) < hw) discard; }
  #endif
  float depth = depthMap(P), calm = calmAt(P), foot = uPix * d, fz = foot / max(V.y, .03);       // pixel size across and along the view
  float fp = pow(foot, .38) * pow(fz, .62);
  // wind over the water: measured field near the boat, drifting noise elsewhere
  vec2 gp = P - uWind * uTime * uWindSpeed * .8;
  float gn = texture2D(uNoise, gp / 1900.).r * .6 + texture2D(uNoise, gp.yx / 760.).r * .4;
  float far01 = smoothstep(500., 4000., d);
  float gust = 1. + (gn - .5) * mix(1.4, .8, far01);
  if (uGustBox.w > 0.) { vec2 q = (P - uGustBox.xy) / uGustBox.z + .5; vec2 e = min(q, 1. - q); float k = smoothstep(0., .08, min(e.x, e.y)); gust = mix(gust, texture2D(uGust, q).r * 2. + (gn - .5) * .25, k); }
  gust = clamp(gust, .25, 2.2); float U = uWindSpeed * gust;
  // slopes of the waves that carry the boat
  vec2 S = vec2(0.); float unres = 0., shallow = smoothstep(-.1, 2., depth), h = 0.;
  for (int i = 0; i < ${NW}; i++) { vec4 w = uW[i]; float K = length(w.xy), a = uA[i]; vec2 kd = w.xy / K;
    float fr = foot + (fz - foot) * abs(dot(kd, V.xz)) , vis = exp(-pow(fr * K * .30, 2.));
    float c = dot(w.xy, P) + w.z; S -= w.xy * a * (sin(c) + w.w * a * K * sin(2. * c)) * vis; h += a * cos(c) * vis; unres += (1. - vis * vis) * .5 * a * a * K * K; }
  float ck = calm * shallow; S *= ck; unres *= ck * ck; h *= ck;
  // ripples and chop below that size
  float str = clamp((.0014 + .0038 * U) , .0008, .085) * mix(.22, 1., smoothstep(.05, .9, calm)) * mix(.5, 1., smoothstep(0., 1.5, depth));
  float sm = 1.; vec4 wk = vec4(0.); { vec2 q = (P - uWakeBox.xy) / uWakeBox.z + .5; vec2 e = min(q, 1. - q); if (min(e.x, e.y) > 0. && uWakeBox.z > 0.) { wk = texture2D(uWake, vec2(q.x, 1. - q.y)); sm = 1. - .75 * wk.g; } }
  str *= sm * sm; float amp = sqrt(str * .5);
  vec2 rs = vec2(0.); float v1 = exp(-pow(fp * 1.6, 2.) - pow(fz * .45, 2.)), v2 = exp(-pow(fp * .42, 2.) - pow(fz * .15, 2.)), v3 = exp(-pow(fp * .15, 2.) - pow(fz * .045, 2.));
  for (int i = 0; i < 2; i++) { vec4 R = uRot[i]; float w = uRotW[i];
    rs += w * (rip(P, R, vec4(uScr[i].x), 2.9, 0.) * .62 * v1 + rip(P + 3.7, R, vec4(uScr[i].y), 9.7, 0.) * .60 * v2 + rip(P + 41., R, vec4(uScr[i].z), 37., 0.) * .46 * v3); }
  S += rs * amp * (.7 + .6 * texture2D(uNoise, P / 143.).r); unres += str * (.30 + .36 * (1. - v1) + .36 * (1. - v2) + .2 * (1. - v3));
  #ifdef FINE
  { vec2 q = P * 1.37; float w = exp(-foot * 90.); if (w > .02) S += (rip(q, uRot[0], vec4(uScr[0].w), 1.0, 0.) * uRotW.x + rip(q, uRot[1], vec4(uScr[1].w), 1.0, 0.) * uRotW.y) * amp * .42 * w; }
  #endif
  S += (wk.ba - .5) * .9 * step(.001, uWakeBox.z) * step(.002, wk.b + wk.a) * smoothstep(0., .02, wk.r + wk.g + abs(wk.b - .5) + abs(wk.a - .5));
  float s2 = unres + .00012, sg = sqrt(s2);
  vec3 N = normalize(vec3(-S.x, 1., -S.y));
  float sT = sqrt(s2 + str * .30 + .10 * uHs * uHs * ck * ck), c0 = .07 + sT * .95;                 // facets turned away are hidden behind their neighbours
  float nv = dot(N, V); nv = .5 * (nv + sqrt(nv * nv + c0 * c0));
  float cosv = max(nv, sg * .55);                                         // what faces the viewer on a rough surface
  float F = .02 + .98 * pow(1. - min(nv, 1.), 5. * exp(-2.69 * sT * .7)) / (1. + 22.7 * pow(sT, 1.5));
  // reflection: sky, clouds and hills, blurred with roughness
  vec3 Nr = normalize(vec3(-S.x, 1., -S.y) + vec3(V.x, 0., V.z) * (sg * .9 + sT * .55) * (1. - V.y)); vec3 R = reflect(-V, Nr); R.y = sqrt(R.y * R.y + .004 * sT) + sT * .05; R = normalize(R);
  vec3 refl = textureLod(uEnv, R, clamp(log2(1. + sg * 300.), 0., uEnvMax)).rgb;
  #ifdef MIRROR
  if (d < 420.) { vec4 m = uMirrorM * vec4(vBase.x, 0., vBase.z, 1.); vec2 mu = m.xy / m.w + (viewMatrix * vec4(S.x, 0., S.y, 0.)).xy * vec2(.20, 0.) + vec2(0., (S.x * V.x + S.y * V.z) * .13);
    float lod = clamp(sg * 24., 0., 4.); vec4 mc = textureLod(uMirror, clamp(mu, .002, .998), lod); refl = mix(refl, mc.rgb / max(mc.a, .001), clamp(mc.a, 0., 1.) * smoothstep(420., 260., d)); }
  #endif
  // light coming back out of the water
  vec3 E = uAmbUp + uKeyCol * max(uKeyDir.y, 0.);
  vec3 deepC = vec3(.0050, .0215, .0325), body = deepC * E;
  float dz = max(depth, 0.); vec3 bed = vec3(.20, .19, .135) * exp(-dz * vec3(1.0, .56, .64)); body += bed * E * .19 * smoothstep(9., 1., dz);
  float back = pow(max(dot(V, -normalize(vec3(uKeyDir.x, 0., uKeyDir.z))), 0.), 3.); float crest = clamp(h / max(uHs, .12) + .35, 0., 1.3);
  body += uKeyCol * vec3(.004, .030, .027) * crest * crest * (.35 + 1.3 * back) * smoothstep(.08, .7, uHs) * ck * (1. - far01);
  vec3 col = body * (1. - F) + refl * F;
  // glitter: slope statistics of the surface inside the pixel
  vec3 H = normalize(V + uKeyDir); { vec3 hn = H / max(H.y, .02); vec2 ds = -hn.xz - S; float ss = s2 + .0009 + .0011 * uNight; float D = exp(-dot(ds, ds) / (2. * ss)) / (6.2831853 * ss);
    float hv = max(dot(V, H), .01), Fs = .02 + .98 * pow(1. - hv, 5.); float sp = D * Fs / (4. * max(cosv, .06) * pow(max(H.y, .2), 4.));
    // at a distance the mean hides single flashes, bring them back
    float tw = texture2D(uNoise, P / (fp * 60. + 3.) + uTime * .043).g * texture2D(uNoise, P.yx / (fp * 47. + 2.) - uTime * .037).g; float glint = mix(1., smoothstep(.20, .52, tw) * 2.1, smoothstep(.004, .02, unres) * .8);
    col += uKeyCol * min(sp * glint, 60.) * smoothstep(-.01, .03, uKeyDir.y); }
  #if LAMPS > 0
  if (uNight > .02) for (int i = 0; i < LAMPS; i++) { vec3 l = uLP[i].xyz - vP; float dl = length(l); l /= dl; vec3 Hl = normalize(V + l); vec3 hn = Hl / max(Hl.y, .02); vec2 ds = -hn.xz - S; float ss = s2 + .0016; float D = exp(-dot(ds, ds) / (2. * ss)) / (6.2831853 * ss); float hv = max(dot(V, Hl), .01);
    col += uLC[i] * uLP[i].w * uNight * D * (.02 + .98 * pow(1. - hv, 5.)) / (4. * max(cosv, .08)) * max(l.y, .02) / (dl * dl + 4.) + uLC[i] * uLP[i].w * uNight * .0012 * max(l.y, 0.) / (dl * dl + 9.); }
  #endif
  // foam: breaking crests, wake, a thin line on the shore
  vec2 fq = vec2(dot(P, uRot[0].xy), dot(P, uRot[0].zw)); float ft = texture2D(uRip, fq / vec2(5.2, 3.3)).a, ft2 = texture2D(uRip, fq.yx / 1.45 + .3).a, big = texture2D(uNoise, (P - uWind * uTime * 1.1) / 27.).g * .75 + texture2D(uNoise, (P - uWind * uTime * .9) / 190.).g * .25;
  float cap = smoothstep(6., 13.5, U) * calm * shallow;
  float th = mix(1.12, .40, cap), hh = h / max(uHs * .5, .05); float near_ = smoothstep(420., 60., d);
  float ww = smoothstep(th, th + .28, hh * .50 * near_ + (big - .36) * 1.35 + (1. - near_) * .34) * step(.001, cap);
  float foam = ww * smoothstep(.24, .50, ft * .5 + ft2 * .62) * .9;
  foam = mix(foam, ww * .38, smoothstep(.15, .7, fp));
  foam = max(foam, smoothstep(1. - clamp(wk.r, 0., 1.), 1.35 - clamp(wk.r, 0., 1.), ft * .55 + ft2 * .65) * step(.004, wk.r));
  foam = max(foam, smoothstep(.22, .04, abs(depth - .10)) * .35 * smoothstep(.3, .7, ft) * smoothstep(1., 8., U));
  vec3 fc = vec3(.72, .75, .77) * E / 3.14159265; col = mix(col, fc, clamp(foam, 0., 1.) * .88);
  col = hazed(col, vP, cameraPosition);
  float alpha = d < 1400. ? smoothstep(-.02, .22, depth) : 1.;
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const WAKE_N = 96;
export function createWater({ renderer, scene, u, quality, depthAt, envTex, hide }) {
  const hi = quality === 'high', aniso = Math.min(hi ? 8 : 4, renderer.capabilities.getMaxAnisotropy());
  // depth map, shared by JS and shader
  const dArr = new Float32Array(DN * DN), half = new Uint16Array(DN * DN); for (let j = 0, i = 0; j < DN; j++) for (let k = 0; k < DN; k++, i++) { half[i] = THREE.DataUtils.toHalfFloat(Math.max(-2, Math.min(60, depthAt((k + .5) / DN * DM * 2 - DM, (j + .5) / DN * DM * 2 - DM)))); dArr[i] = THREE.DataUtils.fromHalfFloat(half[i]); }
  const depthTex = new THREE.DataTexture(half, DN, DN, THREE.RedFormat, THREE.HalfFloatType); depthTex.minFilter = depthTex.magFilter = THREE.LinearFilter; depthTex.needsUpdate = true;
  const depthMap = (x, z) => { let p = (x / (DM * 2) + .5), q = (z / (DM * 2) + .5); if (Math.min(p, q, 1 - p, 1 - q) < .002) return 60; p = p * DN - .5; q = q * DN - .5; const i = Math.floor(p), j = Math.floor(q), f = p - i, g = q - j, o = j * DN + i; return lerp(lerp(dArr[o], dArr[o + 1], f), lerp(dArr[o + DN], dArr[o + DN + 1], f), g); };

  // fixed candidates; amplitudes follow the wind, so nothing jumps when it shifts
  const r = rng(41), cand = []; for (const L0 of LENGTHS) for (let i = 0; i < DIRS; i++) { const L = L0 * (.88 + .24 * r()), k = 2 * Math.PI / L, a = (i + .7 * (r() - .5)) / DIRS * 2 * Math.PI; cand.push({ L, k, kx: k * Math.sin(a), kz: -k * Math.cos(a), a, om: Math.sqrt(G * k), ph: r() * 6.283, A: 0 }); }
  let active = cand.slice(0, NW), wind = { dir: 225, speed: 5 }, hs = .1;
  const w4 = Array.from({ length: NW }, () => new THREE.Vector4()), amps = new Array(NW).fill(0);
  function setWaves(dir, U, ease) {
    const to = (dir + 180) * Math.PI / 180, Lp = Math.min(24, Math.max(1.6, 7.6 * Math.pow(Math.max(U, .3) / 6.2, 1.15))), w = [];
    for (const c of cand) { const co = Math.cos(c.a - to), sp = co > 0 ? co ** 4 : 0, q = Math.log(c.L / Lp); w.push(sp * Math.exp(-q * q / (2 * (q > 0 ? .13 : .42)))); }
    const lim = [...w].sort((a, b) => b - a)[NW]; let m = 0; for (let i = 0; i < w.length; i++) { w[i] = Math.max(0, w[i] - lim); m += w[i] * w[i] / 2; } const s = waveHeight(U) / 4 / Math.sqrt(m || 1);
    for (let i = 0; i < cand.length; i++) cand[i].A += (w[i] * s - cand[i].A) * ease;
    active = [...cand].sort((a, b) => b.A - a.A).slice(0, NW); hs = lerp(hs, waveHeight(U), ease);
  }
  const phase = (c, t) => c.ph - (c.om * t) % (2 * Math.PI);
  const calmAt = (x, z) => { const k = step01(-61, -58, x) * (1 - step01(58, 61, x)) * (1 - step01(-1.5, 1.5, z)); return lerp(1, .09 + .42 * Math.exp(-Math.hypot(x, z) / 17), k); };
  function waveAt(x, z, t) {
    let y = 0, sx = 0, sz = 0; for (const c of active) { const p = c.kx * x + c.kz * z + phase(c, t), a = c.A, st = a * c.k, s = a * (Math.sin(p) + st * Math.sin(2 * p)); y += a * (Math.cos(p) + .5 * st * Math.cos(2 * p)); sx -= c.kx * s; sz -= c.kz * s; }
    const k = calmAt(x, z) * step01(-.1, 2, depthMap(x, z)); sx *= k; sz *= k; const l = 1 / Math.hypot(sx, 1, sz); return { y: y * k, nx: -sx * l, nz: -sz * l };
  }

  // polar grid round the camera: dense ahead and close, thin behind and far away
  const AZ = hi ? 208 : 140, rings = [0, .5]; while (rings[rings.length - 1] < 95000) { const q = rings[rings.length - 1]; rings.push(q + Math.max(hi ? .22 : .3, q * (q < 200 ? (hi ? .034 : .048) : q < 1500 ? .07 : .2))); }
  const vr = [], ix = []; for (const q of rings) for (let i = 0; i <= AZ; i++) vr.push((i / AZ * 2 - 1) * Math.PI, q);
  for (let j = 0; j < rings.length - 1; j++) for (let i = 0; i < AZ; i++) { const a = j * (AZ + 1) + i, b = a + 1, c = a + AZ + 1, d = c + 1; if (j) ix.push(a, b, c); ix.push(b, d, c); }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('ring', new THREE.Float32BufferAttribute(vr, 2)); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vr.length / 2 * 3), 3)); geo.setIndex(ix);

  // wake strip drawn from above into a small texture
  const wakeRT = new THREE.WebGLRenderTarget(hi ? 512 : 256, hi ? 512 : 256, { depthBuffer: false }), wakeScene = new THREE.Scene(), wakeCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 10), WB = 150;
  const wg = new THREE.BufferGeometry(), wp = new Float32Array(WAKE_N * 6), wa = new Float32Array(WAKE_N * 8), wi = []; for (let i = 0; i < WAKE_N - 1; i++) wi.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  wg.setAttribute('position', new THREE.BufferAttribute(wp, 3)); wg.setAttribute('info', new THREE.BufferAttribute(wa, 4)); wg.setIndex(wi); wg.setDrawRange(0, 0);
  const wakeMat = new THREE.ShaderMaterial({ side: THREE.DoubleSide, transparent: true, depthTest: false, blending: THREE.NoBlending, toneMapped: false, vertexShader: 'attribute vec4 info; varying vec4 vI; void main(){ vI = info; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }',
    fragmentShader: `varying vec4 vI; void main(){ float s = vI.x, age = vI.y, w = vI.z; float core = exp(-pow(s * 3.2, 2.)); float life = exp(-age / 7.), edge = smoothstep(.62, .82, abs(s)) * smoothstep(1., .86, abs(s));
      float foam = core * life * .85 + edge * exp(-age / 3.) * .42; float calm = smoothstep(.75, .2, abs(s)) * exp(-age / 22.);
      float ridge = sin((abs(s) - .75) * 22.) * smoothstep(.5, .75, abs(s)) * smoothstep(1., .85, abs(s)) * exp(-age / 9.) * sign(s);
      gl_FragColor = vec4(foam, calm, .5 + ridge * .22 * cos(vI.w), .5 + ridge * .22 * sin(vI.w)); }` });
  const wakeMesh = new THREE.Mesh(wg, wakeMat); wakeMesh.frustumCulled = false; wakeScene.add(wakeMesh); let wakeOn = false;
  // wind field map
  const GN = 40, gArr = new Uint8Array(GN * GN).fill(128), gustTex = new THREE.DataTexture(gArr, GN, GN, THREE.RedFormat); gustTex.minFilter = gustTex.magFilter = THREE.LinearFilter; gustTex.unpackAlignment = 1; gustTex.needsUpdate = true; let windField = null, gRow = 0; const gBox = new THREE.Vector4(0, 0, 900, 0);

  const LAMPS = hi ? 6 : 3;
  const mu = { ...u, uW: { value: w4 }, uA: { value: amps }, uDepth: { value: depthTex }, uRip: { value: rippleTexture(aniso) }, uGrid: { value: new THREE.Vector3(0, 1, 0) }, uPix: { value: .001 }, uHs: { value: .1 }, uEnv: { value: envTex }, uEnvMax: { value: 5 },
    uRot: { value: [new THREE.Vector4(), new THREE.Vector4()] }, uScr: { value: [new THREE.Vector4(), new THREE.Vector4()] }, uRotW: { value: new THREE.Vector2(1, 0) }, uWake: { value: wakeRT.texture }, uWakeBox: { value: new THREE.Vector4() }, uGust: { value: gustTex }, uGustBox: { value: gBox },
    uLP: { value: Array.from({ length: LAMPS }, () => new THREE.Vector4(0, 5, 0, 0)) }, uLC: { value: Array.from({ length: LAMPS }, () => new THREE.Color(0, 0, 0)) }, uHull: { value: new THREE.Vector4() }, uHullDir: { value: new THREE.Vector4() }, uMirror: { value: null }, uMirrorM: { value: new THREE.Matrix4() } };
  const defines = { LAMPS, HULL: 1 }; if (hi) { defines.MIRROR = 1; defines.FINE = 1; }
  const mat = new THREE.ShaderMaterial({ uniforms: mu, defines, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: true, side: THREE.FrontSide });
  const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mesh.renderOrder = -1; mesh.name = 'water'; scene.add(mesh);
  const lay = new THREE.Vector3(), size = new THREE.Vector2();

  // planar mirror for harbour, boats and trees, only in 'high'
  let mirrorRT = null; const mc = new THREE.PerspectiveCamera(), plane = new THREE.Plane(), cp = new THREE.Vector4(), qv = new THREE.Vector4(), rot = new THREE.Matrix4(), eye = new THREE.Vector3(), look = new THREE.Vector3(), up = new THREE.Vector3(), cc = new THREE.Color();
  if (hi) { mirrorRT = new THREE.WebGLRenderTarget(512, 288, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }); mu.uMirror.value = mirrorRT.texture; }
  let busy = false;
  mesh.onBeforeRender = (rr, sc, cam) => {
    if (busy || !cam.isPerspectiveCamera) return;
    rr.getDrawingBufferSize(size); const rt = rr.getRenderTarget(), hgt = rt ? rt.height : size.y;
    cam.getWorldDirection(lay); mu.uGrid.value.set(Math.atan2(lay.x, -lay.z), Math.max(1, Math.min(12, cam.position.y / 7)), 0); mu.uPix.value = 2 * Math.tan(cam.fov * Math.PI / 360) / hgt;
    if (!mirrorRT || cam.position.y < .05) return;
    const mw = Math.max(64, Math.round(size.x / 2)), mh = Math.max(64, Math.round(size.y / 2)); if (mirrorRT.width !== mw || mirrorRT.height !== mh) mirrorRT.setSize(mw, mh);
    eye.setFromMatrixPosition(cam.matrixWorld); rot.extractRotation(cam.matrixWorld); look.set(0, 0, -1).applyMatrix4(rot).add(eye); up.set(0, 1, 0).applyMatrix4(rot);
    mc.position.set(eye.x, -eye.y, eye.z); mc.up.set(up.x, -up.y, up.z); mc.lookAt(look.x, -look.y, look.z);
    mc.near = cam.near; mc.far = Math.min(cam.far, 900); mc.updateMatrixWorld(); mc.projectionMatrix.copy(cam.projectionMatrix);
    mu.uMirrorM.value.set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1).multiply(mc.projectionMatrix).multiply(mc.matrixWorldInverse);
    plane.setComponents(0, 1, 0, .03).applyMatrix4(mc.matrixWorldInverse); cp.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant); const pm = mc.projectionMatrix, e = pm.elements;
    qv.set((Math.sign(cp.x) + e[8]) / e[0], (Math.sign(cp.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]); cp.multiplyScalar(2 / cp.dot(qv)); e[2] = cp.x; e[6] = cp.y; e[10] = cp.z + 1 - .003; e[14] = cp.w;
    busy = true; mesh.visible = false; const undo = hide(), sh = rr.shadowMap.autoUpdate, fg = sc.fog, ca = rr.getClearAlpha(); rr.getClearColor(cc); rr.shadowMap.autoUpdate = false; rr.setClearColor(0x000000, 0);
    rr.setRenderTarget(mirrorRT); rr.state.buffers.depth.setMask(true); rr.clear(); rr.render(sc, mc); rr.setRenderTarget(rt); rr.setClearColor(cc, ca); rr.shadowMap.autoUpdate = sh; undo(); mesh.visible = true; busy = false;
  };

  function rowOfWind(t, x, z, dir, sp) { if (gRow === 0) { gBox.x = Math.round(x / 22.5) * 22.5; gBox.y = Math.round(z / 22.5) * 22.5; }
    for (let i = 0; i < GN; i++) { const w = windField(gBox.x + ((i + .5) / GN - .5) * gBox.z, gBox.y + ((gRow + .5) / GN - .5) * gBox.z, t); gArr[gRow * GN + i] = Math.max(0, Math.min(255, w.speed / Math.max(sp, .5) * 127.5)); } if (++gRow >= GN) { gRow = 0; gBox.w = 1; gustTex.needsUpdate = true; } }

  let first = true;
  return {
    mesh, mat, waveAt, depthMap, get hs() { return hs; }, get mirror() { return mirrorRT; },
    setWindField(f) { windField = f; gRow = 0; if (!f) gBox.w = 0; },
    setHull(o) { if (!o) { mu.uHull.value.w = 0; return; } const a = o.heading * Math.PI / 180; mu.uHull.value.set(o.x, o.z, o.length, o.beam); mu.uHullDir.value.set(Math.cos(a), Math.sin(a), Math.sin(a), -Math.cos(a)); },
    setLamps(list) { for (let i = 0; i < LAMPS; i++) { const l = list[i]; if (l) { mu.uLP.value[i].set(l.x, l.y, l.z, l.power); mu.uLC.value[i].copy(l.color); } else mu.uLP.value[i].w = 0; } },
    setWake(pts) {
      if (!pts || pts.length < 2) { wakeOn = false; wg.setDrawRange(0, 0); return; } const n = Math.min(pts.length, WAKE_N), st = pts.length - n; let last = 0;
      for (let i = 0; i < n; i++) { const p = pts[st + i], a = pts[st + Math.max(0, i - 1)], b = pts[st + Math.min(n - 1, i + 1)]; let dx = b.x - a.x, dz = b.z - a.z; const l = Math.hypot(dx, dz); if (l > 1e-4) { dx /= l; dz /= l; } else { dx = 1; dz = 0; } const w = p.width / 2;
        wp.set([p.x - dz * w, 0, p.z + dx * w, p.x + dz * w, 0, p.z - dx * w], i * 6); last = Math.atan2(dx, -dz); wa.set([-1, p.age, p.width, last, 1, p.age, p.width, last], i * 8); }
      wg.attributes.position.needsUpdate = wg.attributes.info.needsUpdate = true; wg.setDrawRange(0, (n - 1) * 6); wakeOn = true;
    },
    update(t, dt, o) {
      setWaves(o.windDir, o.windSpeed, first ? 1 : 1 - Math.exp(-dt / 6)); first = false; mu.uHs.value = hs; wind = o;
      for (let i = 0; i < NW; i++) { const c = active[i]; w4[i].set(c.kx, c.kz, phase(c, t), 1); amps[i] = c.A; }
      const to = ((o.windDir + 180) % 360 + 360) % 360 / 22.5, b = Math.floor(to), f = to - b, e = f * f * (3 - 2 * f), sp = [1.1, 1.75, 2.9, .62], per = [2.9, 9.7, 37, 1.0], nrm = 1 / Math.hypot(1 - e, e); mu.uRotW.value.set((1 - e) * nrm, e * nrm);
      const even = b % 2 === 0; for (const [slot, k] of even ? [[0, b], [1, b + 1]] : [[1, b], [0, b + 1]]) { const a = (k % 16) * 22.5 * Math.PI / 180, dx = Math.sin(a), dz = -Math.cos(a); mu.uRot.value[slot].set(dx, dz, -dz, dx); mu.uScr.value[slot].set(...sp.map((v, i) => (v * t / per[i] + k * .31) % 1)); }
      if (!even) mu.uRotW.value.set(e * nrm, (1 - e) * nrm);
      if (windField) for (let i = 0; i < 3; i++) rowOfWind(t, o.focus.x, o.focus.z, o.windDir, o.windSpeed);
      if (wakeOn) { const q = WB / (hi ? 512 : 256), cx = Math.round(o.focus.x / q) * q, cz = Math.round(o.focus.z / q) * q; wakeCam.left = -WB / 2; wakeCam.right = WB / 2; wakeCam.top = WB / 2; wakeCam.bottom = -WB / 2; wakeCam.position.set(cx, 5, cz); wakeCam.up.set(0, 0, -1); wakeCam.lookAt(cx, 0, cz); wakeCam.updateProjectionMatrix(); wakeCam.updateMatrixWorld();
        const rt = renderer.getRenderTarget(), ca = renderer.getClearAlpha(), sh = renderer.shadowMap.autoUpdate; renderer.getClearColor(cc); renderer.setClearColor(new THREE.Color().setRGB(0, 0, .5, THREE.LinearSRGBColorSpace), .5); renderer.shadowMap.autoUpdate = false; renderer.setRenderTarget(wakeRT); renderer.clear(); renderer.render(wakeScene, wakeCam); renderer.setRenderTarget(rt); renderer.setClearColor(cc, ca); renderer.shadowMap.autoUpdate = sh; mu.uWakeBox.value.set(cx, cz, WB, 1); }
      else mu.uWakeBox.value.z = 0;
    },
    dispose() { geo.dispose(); mat.dispose(); depthTex.dispose(); mu.uRip.value.dispose(); wakeRT.dispose(); wg.dispose(); wakeMat.dispose(); gustTex.dispose(); mirrorRT?.dispose(); scene.remove(mesh); },
  };
}
