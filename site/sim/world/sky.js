// Atmosphere (computed on the CPU into a small table), volumetric clouds (rendered now and then into a panorama), stars, moon, lights.
import * as THREE from 'three';
import { ATMO, LAYER_ENV, rng, step01, lerp } from './shared.js';

const RG = 6360e3, RT = 6460e3, BR = [5.8e-6, 13.5e-6, 33.1e-6], OZ = [.65e-6, 1.881e-6, .085e-6], SUN = 5.2;
function atmosphere(mie) {
  const BM = 4e-6 * mie, NH = 40, NM = 80, tab = new Float32Array(NH * NM * 3);
  // transmittance towards the sun for height x cos(zenith)
  for (let i = 0; i < NH; i++) for (let j = 0; j < NM; j++) {
    const h = 60 + (i / (NH - 1)) ** 2 * 99e3, mu = -.25 + 1.25 * (j / (NM - 1)) ** 1.5, r0 = RG + h, o = (i * NM + j) * 3;
    const b = r0 * mu, disc = b * b - r0 * r0 + RG * RG; let shade = 1;
    if (mu < 0 && disc > 0) shade = 0;
    const L = -b + Math.sqrt(b * b - r0 * r0 + RT * RT), n = 24; let dr = 0, dm = 0, dz = 0;
    for (let k = 0; k < n; k++) { const s0 = (k / n) ** 2 * L, s1 = ((k + 1) / n) ** 2 * L, s = (s0 + s1) / 2, y = Math.sqrt(r0 * r0 + s * s + 2 * s * b) - RG, ds = s1 - s0;
      dr += Math.exp(-y / 8000) * ds; dm += Math.exp(-y / 1200) * ds; dz += Math.max(0, 1 - Math.abs(y - 25e3) / 15e3) * ds; }
    for (let c = 0; c < 3; c++) tab[o + c] = shade * Math.exp(-(BR[c] * dr + BM * 1.1 * dm + OZ[c] * dz));
  }
  const trans = (h, mu, out) => {
    let fi = Math.sqrt(Math.max(0, h - 60) / 99e3) * (NH - 1), fj = Math.max(0, (mu + .25) / 1.25) ** (1 / 1.5) * (NM - 1);
    fi = Math.min(fi, NH - 1.001); fj = Math.min(fj, NM - 1.001); const i = fi | 0, j = fj | 0, a = fi - i, b = fj - j, o = (i * NM + j) * 3, p = NM * 3;
    for (let c = 0; c < 3; c++) out[c] = lerp(lerp(tab[o + c], tab[o + 3 + c], b), lerp(tab[o + p + c], tab[o + p + 3 + c], b), a);
    return out;
  };
  const t = [0, 0, 0], tm = [0, 0, 0];
  const radiance = (dx, dy, dz, s, out) => { // sky radiance in direction d, sun direction s
    const msk = step01(-.22, .06, s.y), mu = dx * s.x + dy * s.y + dz * s.z, pr = .0596831 * (1 + mu * mu), g = .78, pm = .1193662 * (1 - g * g) * (1 + mu * mu) / ((2 + g * g) * Math.pow(1 + g * g - 2 * g * mu, 1.5));
    const r0 = RG + 400, b = r0 * dy, L = -b + Math.sqrt(b * b - r0 * r0 + RT * RT), n = 28; let dr = 0, dm = 0, doz = 0; out[0] = out[1] = out[2] = 0;
    for (let k = 0; k < n; k++) {
      const s0 = (k / n) ** 2 * L, s1 = ((k + 1) / n) ** 2 * L, q = (s0 + s1) / 2, ds = s1 - s0;
      const px = q * dx, py = r0 + q * dy, pz = q * dz, r = Math.hypot(px, py, pz), h = r - RG, er = Math.exp(-h / 8000) * ds, em = Math.exp(-h / 1200) * ds;
      dr += er / 2; dm += em / 2; doz += Math.max(0, 1 - Math.abs(h - 25e3) / 15e3) * ds;
      const ms = (px * s.x + py * s.y + pz * s.z) / r; trans(h, ms, t); trans(h, ms * .8 + .16, tm);
      for (let c = 0; c < 3; c++) {
        const T = Math.exp(-(BR[c] * dr + BM * 1.1 * dm + OZ[c] * doz)), sc = BR[c] * er, sm = BM * em;
        out[c] += SUN * T * (t[c] * (sc * pr + sm * pm) + tm[c] * (sc + sm) * .042 * (1 + c * .12) * msk);
      }
      dr += er / 2; dm += em / 2;
    }
    return out;
  };
  return { trans, radiance };
}

function cloudNoise() { // tiling 3D noise. R puffy base, G small billows
  const S = 64, d = new Uint8Array(S * S * S * 2), rand = rng(77);
  const cells = n => { const a = new Float32Array(n * n * n * 3); for (let i = 0; i < a.length; i++) a[i] = rand(); return a; };
  const grid = n => { const a = new Float32Array(n * n * n); for (let i = 0; i < a.length; i++) a[i] = rand(); return a; };
  const fr = [4, 8, 16], wc = fr.map(cells), vn = [4, 8, 16], vg = vn.map(grid);
  const worley = (x, y, z, k) => { const n = fr[k], c = wc[k], X = x * n, Y = y * n, Z = z * n, xi = X | 0, yi = Y | 0, zi = Z | 0; let m = 4;
    for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let e = -1; e < 2; e++) {
      const o = (((zi + a + n) % n) * n * n + ((yi + b + n) % n) * n + (xi + e + n) % n) * 3;
      const dx = xi + e + c[o] - X, dy = yi + b + c[o + 1] - Y, dz = zi + a + c[o + 2] - Z, q = dx * dx + dy * dy + dz * dz; if (q < m) m = q; }
    return 1 - Math.min(1, Math.sqrt(m)); };
  const val = (x, y, z, k) => { const n = vn[k], g = vg[k], X = x * n, Y = y * n, Z = z * n, xi = X | 0, yi = Y | 0, zi = Z | 0, f = t => t * t * (3 - 2 * t), u = f(X - xi), v = f(Y - yi), w = f(Z - zi);
    const at = (a, b, c) => g[((zi + c) % n) * n * n + ((yi + b) % n) * n + (xi + a) % n];
    return lerp(lerp(lerp(at(0, 0, 0), at(1, 0, 0), u), lerp(at(0, 1, 0), at(1, 1, 0), u), v), lerp(lerp(at(0, 0, 1), at(1, 0, 1), u), lerp(at(0, 1, 1), at(1, 1, 1), u), v), w); };
  let i = 0;
  for (let z = 0; z < S; z++) for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const X = x / S, Y = y / S, Z = z / S, w0 = worley(X, Y, Z, 0), w1 = worley(X, Y, Z, 1), w2 = worley(X, Y, Z, 2);
    const v = val(X, Y, Z, 0) * .55 + val(X, Y, Z, 1) * .3 + val(X, Y, Z, 2) * .15, w = w0 * .6 + w1 * .28 + w2 * .12;
    d[i++] = Math.max(0, Math.min(255, (v * .5 + w * .5) * 330 - 45)); d[i++] = Math.max(0, Math.min(255, (w1 * .55 + w2 * .45) * 300 - 30));
  }
  const t = new THREE.Data3DTexture(d, S, S, S); t.format = THREE.RGFormat; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.minFilter = t.magFilter = THREE.LinearFilter; t.unpackAlignment = 1; t.needsUpdate = true; return t;
}

const CLOUD_FRAG = /* glsl */`
precision highp sampler3D;
uniform sampler3D uVol; uniform vec3 uSun; uniform float uCov, uSteps; uniform vec2 uDrift; varying vec2 vUv;
const float B = 1300., TH = 1500.;
float dens(vec3 p, bool fine){
  float h = (p.y - B) / TH; if (h < 0. || h > 1.) return 0.;
  vec3 q = vec3(p.x + uDrift.x, p.y, p.z + uDrift.y);
  float w = texture(uVol, vec3(q.xz / 21000., .37)).r * .6 + texture(uVol, vec3(q.zx / 9000., .81)).r * .4;     // where clouds are
  float top = mix(.25, 1., smoothstep(.35, .8, w));                                  // taller in the middle of a field
  float prof = smoothstep(0., .05, h) * smoothstep(top, top * .25, h);
  float n = texture(uVol, q / vec3(5200., 3600., 5200.)).r;
  float cov = mix(.85, .27, pow(uCov, .85)) - (w - .5) * .80;
  float d = (n * (.55 + .45 * prof) - cov) * prof;
  if (d <= 0.) return 0.;
  if (fine) { float e = texture(uVol, q / 1150.).g; float e2 = texture(uVol, q.zxy / 430.).g; d -= .012 + max(.62 - e, 0.) * .15 * (1. - d) + (.6 - e2) * .05; }
  return clamp(d * 5.5, 0., 1.);
}
float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main(){
  float el = vUv.y * vUv.y * 1.5707964, az = vUv.x * 6.2831853;
  vec3 d = vec3(sin(az) * cos(el), max(sin(el), .004), -cos(az) * cos(el));
  // flat layer bent by the curvature of the earth
  float R = 6370e3, b = R * d.y, t0 = -b + sqrt(b*b + 2.*R*B), t1 = -b + sqrt(b*b + 2.*R*(B + TH));
  t1 = min(t1, t0 + 14000.);
  float n = uSteps, dt = (t1 - t0) / n, t = t0 + dt * hash(gl_FragCoord.xy);
  float T = 1., sun = 0., amb = 0., dist = 0., wsum = 0.;
  float mu = dot(d, uSun), g1 = .55, g2 = -.15;
  float ph = mix((1.-g2*g2)/pow(1.+g2*g2-2.*g2*mu,1.5), (1.-g1*g1)/pow(1.+g1*g1-2.*g1*mu,1.5), .5);
  float SIG = .018;
  if (t0 < 75000.) for (int i = 0; i < 96; i++) {
    if (float(i) >= n || T < .02) break;
    vec3 p = d * t; float y = p.y + dot(p.xz, p.xz) / (2. * R); p.y = y;
    float k = dens(p, true);
    if (k > 0.) {
      float od = 0.; float ls = 55.; vec3 lp = p;
      for (int j = 0; j < 5; j++) { lp += uSun * ls; od += dens(lp, j < 2) * ls; ls *= 1.75; }
      float a = 1. - exp(-k * SIG * dt);
      float li = exp(-od * SIG) * .75 + .32 * exp(-od * SIG * .22);           // two octaves stand for multiple scattering
      float hh = (y - B) / TH;
      sun += T * a * li * mix(ph, 1., .35) * (.55 + .45 * smoothstep(0., .35, k + hh)); amb += T * a * (.45 + .75 * hh);
      dist += t * T * a; wsum += T * a; T *= 1. - a;
    }
    t += dt;
  }
  float A = 1. - T; dist = wsum > 0. ? dist / wsum : 60000.;
  float inv = A > .001 ? 1. / A : 0.;
  gl_FragColor = vec4(clamp(sun * inv * .5, 0., 1.), clamp(amb * inv * .8, 0., 1.), exp(-dist / 26000.), A * smoothstep(75000., 50000., dist));
}`;

const SKY_FRAG = /* glsl */`
${ATMO}
uniform sampler2D uCloudA, uCloudB, uNoise; uniform float uMix, uMoonGlow, uDisc; uniform vec3 uMoon, uCloudSun, uCloudAmb, uDiscCol, uWaterCol;
varying vec3 vDir;
float h3(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
void main(){
  vec3 d = normalize(vDir);
  if (d.y < -.002) { gl_FragColor = vec4(uDisc > .5 ? uWaterCol : mix(skyRad(vec3(d.x, -d.y, d.z)) * .8, uWaterCol, smoothstep(.12, .5, -d.y)), 1.); // blurred reflections must not pick up black
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return; }
  d.y = max(d.y, 0.);
  vec3 col = skyRad(d);
  float el = asin(d.y), v = sqrt(el / 1.5707964), u = atan(d.x, -d.z) / 6.2831853;
  vec2 uv = vec2(u, clamp(v, .012, .995));
  vec4 c = mix(textureLod(uCloudA, uv, 0.), textureLod(uCloudB, uv, 0.), uMix);
  if (uNight > .01) {   // stars and moon
    vec3 q = d * 190., f = floor(q); float s = h3(f);
    vec3 ctr = f + .5 + (vec3(h3(f+1.), h3(f+2.), h3(f+3.)) - .5) * .6;
    float st = step(.9925, s) * smoothstep(.42, .0, length(q - ctr)) * pow(fract(s * 917.), 2.5);
    col += st * vec3(.75, .85, 1.) * uNight * .22 * smoothstep(.02, .25, d.y);
    float m = dot(d, uMoon); col += uMoonGlow * vec3(.8, .88, 1.) * (uDisc * smoothstep(.99995, .99997, m) * 1.4 * (.75 + .25 * texture2D(uNoise, d.xy * 34.).r) + .010 * pow(max(m, 0.), 700.) + .003 * pow(max(m, 0.), 60.));
  }
  float mu = dot(d, uSunDir);
  col += uDiscCol * (uDisc * smoothstep(.999955, .999972, mu) * 30. + .10 * pow(max(mu, 0.), 2200.) + .02 * pow(max(mu, 0.), 260.));
  vec3 cc = uCloudSun * c.r * 2. + uCloudAmb * c.g;
  cc = mix(col, cc, mix(c.b, 1., .12));
  col = mix(col, cc, c.a * smoothstep(0., .012, d.y));
  gl_FragColor = vec4(col, 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createSky({ renderer, scene, u, quality }) {
  const hi = quality === 'high', W = hi ? 2048 : 1280, H = hi ? 640 : 384;
  const lut = new THREE.DataTexture(new Uint16Array(64 * 64 * 4), 64, 64, THREE.RGBAFormat, THREE.HalfFloatType);
  lut.minFilter = lut.magFilter = THREE.LinearFilter; u.uSkyLut.value = lut;
  const mk = () => { const r = new THREE.WebGLRenderTarget(W, H, { depthBuffer: false, wrapS: THREE.RepeatWrapping }); return r; };
  let front = mk(), back = mk(), mix = 1, column = -1, dirty = false, sinceRender = 0; const COLS = hi ? 24 : 16;
  const vol = cloudNoise();
  const cu = { uVol: { value: vol }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uCov: { value: .3 }, uSteps: { value: hi ? 56 : 34 }, uDrift: { value: new THREE.Vector2() } };
  const cloudMat = new THREE.ShaderMaterial({ uniforms: cu, vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: CLOUD_FRAG, depthTest: false, depthWrite: false, toneMapped: false });
  const quadScene = new THREE.Scene(), quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), cloudMat); quad.frustumCulled = false; quadScene.add(quad);
  const su = { ...u, uCloudA: { value: front.texture }, uCloudB: { value: front.texture }, uMix: { value: 1 }, uMoon: { value: new THREE.Vector3(.35, .5, .75).normalize() }, uMoonGlow: { value: 0 }, uDisc: { value: 1 },
    uCloudSun: { value: new THREE.Color() }, uCloudAmb: { value: new THREE.Color() }, uDiscCol: { value: new THREE.Color() }, uWaterCol: { value: new THREE.Color() } };
  const mat = new THREE.ShaderMaterial({ uniforms: su, side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false,
    vertexShader: 'varying vec3 vDir; void main(){ vDir = (modelMatrix * vec4(position, 0.)).xyz; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * vDir, 1.); gl_Position = vec4(p.xy, p.w * .9999999, p.w); }', fragmentShader: SKY_FRAG });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), mat); dome.frustumCulled = false; dome.renderOrder = 5; dome.layers.enable(LAYER_ENV); scene.add(dome);

  const sun = new THREE.DirectionalLight(0xffffff, 1), hemi = new THREE.HemisphereLight(0xffffff, 0x445544, 1);
  sun.castShadow = true; sun.layers.enable(LAYER_ENV); hemi.layers.enable(LAYER_ENV);
  const S = hi ? 42 : 34, ms = hi ? 2048 : 1024; sun.shadow.mapSize.set(ms, ms); Object.assign(sun.shadow.camera, { left: -S, right: S, top: S, bottom: -S, near: 1, far: 420 }); sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -.0004; sun.shadow.normalBias = .035; sun.shadow.radius = 2.2;
  scene.add(sun, sun.target, hemi); const fog = scene.fog = new THREE.FogExp2(0xffffff, 7e-5);

  let atm = null, lastSun = new THREE.Vector3(), lastCloud = -1, lastCloudSun = new THREE.Vector3(), lastCov = -1, envDirty = true;
  const state = { hour: 13, cloud: .3, warning: 0, day: 196, exposure: 1, sunElevation: 0 };

  function sunVector(hour, day, out) { // hour = local clock time (CEST in summer, CET in winter), 47.6 N, 9.6 E
    const summer = day > 88 && day < 299, dec = -23.44 * Math.cos((day + 10) / 365 * 2 * Math.PI) * Math.PI / 180, B = (day - 81) / 364 * 2 * Math.PI, eot = 9.87 * Math.sin(2 * B) - 7.53 * Math.cos(B) - 1.5 * Math.sin(B);
    const st = hour - (summer ? 2 : 1) + 9.57 / 15 + eot / 60, ha = (st - 12) * 15 * Math.PI / 180, la = 47.585 * Math.PI / 180;
    const y = Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha);
    const north = Math.cos(la) * Math.sin(dec) - Math.sin(la) * Math.cos(dec) * Math.cos(ha), east = -Math.cos(dec) * Math.sin(ha);
    return out.set(east, y, -north).normalize();
  }

  function recompute() {
    const s = u.uSunDir.value, cl = state.cloud, ov = step01(.62, 1, cl); atm = atm || atmosphere(2.1);
    const a = [0, 0, 0], N = 64, d = lut.image.data, amb = [0, 0, 0]; let wsum = 0;
    const night = step01(.02, -.16, s.y); u.uNight.value = night; const sh = Math.hypot(s.x, s.z) || 1, sx = s.x / sh, sz = s.z / sh;
    const buf = new Float32Array(N * N * 3);
    for (let j = 0; j < N; j++) { const el = (j / (N - 1)) ** 2 * Math.PI / 2, ce = Math.cos(el), se = Math.sin(el);
      for (let i = 0; i < N; i++) { const az = i / (N - 1) * Math.PI, ca = Math.cos(az), sa = Math.sin(az), dx = ce * (sx * ca - sz * sa), dz = ce * (sz * ca + sx * sa);
        atm.radiance(dx, Math.max(se, .004), dz, s, a); const w = ce * se * (2 * j + 1); // solid angle times cosine, up to a factor
        const nz = night * (.0040 + .006 * Math.exp(-el * 5)); a[0] += nz * .34; a[1] += nz * .60; a[2] += nz * 1.15;
        for (let c = 0; c < 3; c++) { buf[(j * N + i) * 3 + c] = a[c]; amb[c] += a[c] * w; } wsum += w; } }
    for (let c = 0; c < 3; c++) amb[c] *= Math.PI / wsum;
    // overcast: a grey deck, brighter towards the zenith
    const t = [0, 0, 0]; atm.trans(60, s.y, t); const lum = (amb[0] + amb[1] + amb[2]) / 3 + (t[0] + t[1] + t[2]) / 3 * SUN * Math.max(0, s.y) * .28, grey = [lum * .95 / Math.PI, lum / Math.PI, lum * 1.09 / Math.PI];
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const k = j * N + i, se = Math.sin((j / (N - 1)) ** 2 * Math.PI / 2);
      for (let c = 0; c < 3; c++) d[k * 4 + c] = THREE.DataUtils.toHalfFloat(Math.min(60, lerp(buf[k * 3 + c], grey[c] * (.62 + .5 * se), ov * .94))); d[k * 4 + 3] = 15360; }
    lut.needsUpdate = true;
    for (let c = 0; c < 3; c++) amb[c] = lerp(amb[c], grey[c] * Math.PI * .85, ov * .94);
    // key light: sun, or the moon at night
    const useMoon = s.y < -.07, k = u.uKeyDir.value, thin = (1 - .95 * ov) * (1 - .18 * step01(.1, .6, cl)); let kc;
    if (useMoon) { k.copy(su.uMoon.value); const f = .034 * step01(-.07, -.2, s.y) * thin; kc = [f * .62, f * .8, f]; }
    else { k.copy(s); k.y = Math.max(k.y, .015); k.normalize(); const f = SUN * thin * step01(-.02, .03, s.y); kc = [t[0] * f, t[1] * f, t[2] * f]; }
    u.uKeyCol.value.setRGB(...kc, THREE.LinearSRGBColorSpace); const cAmb = amb.map((v, c) => v + kc[c] * Math.max(0, k.y) * cl * .06); u.uAmbUp.value.setRGB(...cAmb, THREE.LinearSRGBColorSpace);
    su.uMoonGlow.value = night * (1 - ov); su.uDiscCol.value.setRGB(t[0] * SUN * (1 - ov), t[1] * SUN * (1 - ov), t[2] * SUN * (1 - ov), THREE.LinearSRGBColorSpace);
    // clouds are high up and still catch red light after sunset
    const tc = [0, 0, 0]; atm.trans(2600, s.y, tc); const cs = useMoon ? kc.map(v => v * .5) : tc.map(v => v * SUN * .36 * (1 - .6 * ov));
    su.uCloudSun.value.setRGB(...cs, THREE.LinearSRGBColorSpace); su.uCloudAmb.value.setRGB(amb[0] / Math.PI * 1.35 + cs[0] * .13, amb[1] / Math.PI * 1.25 + cs[1] * .13, amb[2] / Math.PI * 1.12 + cs[2] * .13, THREE.LinearSRGBColorSpace);
    const E = amb.map((v, c) => v + kc[c] * Math.max(0, k.y)); su.uWaterCol.value.setRGB(E[0] * .02, E[1] * .04, E[2] * .052, THREE.LinearSRGBColorSpace);
    const L = (E[0] * .25 + E[1] * .65 + E[2] * .1); state.exposure = 1.22 * Math.pow(4.6 / Math.max(L, .002), .27) * Math.pow(Math.max(1, .15 / Math.max(L, .002)), .5); state.exposure = Math.min(state.exposure, 8);
    sun.color.setRGB(...kc, THREE.LinearSRGBColorSpace); sun.intensity = 1;
    hemi.color.copy(u.uAmbUp.value); hemi.groundColor.copy(u.uAmbUp.value).multiplyScalar(.28); hemi.intensity = .35; scene.environmentIntensity = .7;
    const a0 = [0, 0, 0], ix = 32, jx = 6; for (let c = 0; c < 3; c++) a0[c] = lerp(buf[(jx * N + ix) * 3 + c], grey[c] * .65, ov * .94); fog.color.setRGB(...a0, THREE.LinearSRGBColorSpace);
    const hz = 1 + cl * .55; u.uBeta.value.set(1.05e-5 * hz, 1.45e-5 * hz, 2.15e-5 * hz); u.uCloud.value = cl;
    state.sunElevation = Math.asin(s.y) * 180 / Math.PI; state.night = night; envDirty = true;
  }
  function drawClouds(target, c0, c1) {
    const old = renderer.getRenderTarget(), ac = renderer.autoClear, sh = renderer.shadowMap.autoUpdate; renderer.autoClear = false; renderer.shadowMap.autoUpdate = false;
    target.scissorTest = true; target.scissor.set(c0, 0, c1 - c0, H); target.viewport.set(0, 0, W, H);
    renderer.setRenderTarget(target); renderer.render(quadScene, quadCam); renderer.setRenderTarget(old); renderer.autoClear = ac; renderer.shadowMap.autoUpdate = sh;
  }
  const drift = new THREE.Vector2(); function startClouds() { cu.uDrift.value.copy(drift); cu.uSun.value.copy(u.uSunDir.value.y > -.12 ? u.uSunDir.value : su.uMoon.value); cu.uSun.value.y = Math.max(cu.uSun.value.y, .02); cu.uSun.value.normalize(); cu.uCov.value = state.cloud; lastCloudSun.copy(u.uSunDir.value); lastCov = state.cloud; column = 0; dirty = false; }
  let first = true, jumped = false;
  return {
    dome, sun, hemi, state, get envDirty() { return envDirty; }, get jumped() { return jumped; }, clearEnv() { envDirty = false; jumped = false; }, su,
    set(o) {
      Object.assign(state, o); state.hour = ((state.hour % 24) + 24) % 24; sunVector(state.hour, state.day, u.uSunDir.value);
      if (first || lastSun.distanceTo(u.uSunDir.value) > .004 || Math.abs(lastCloud - state.cloud) > .01) { lastSun.copy(u.uSunDir.value); lastCloud = state.cloud; recompute(); }
      const jump = lastCloudSun.distanceTo(u.uSunDir.value) > .25 || Math.abs(lastCov - state.cloud) > .12;
      if (first || jump) { jumped = envDirty = true; startClouds(); drawClouds(front, 0, W); column = -1; mix = 1; su.uCloudA.value = su.uCloudB.value = front.texture; sinceRender = 0; first = false; }
      else if (lastCloudSun.distanceTo(u.uSunDir.value) > .03 || Math.abs(lastCov - state.cloud) > .02) dirty = true;
    },
    update(dt, focus) {
      const w = u.uWind.value; drift.x -= w.x * dt * 9; drift.y -= w.y * dt * 9; sinceRender += dt;
      if (mix < 1) { mix = Math.min(1, mix + dt / 5); su.uMix.value = mix; if (mix === 1) { su.uCloudA.value = front.texture; envDirty = envDirty || 'clouds'; } }
      else if (column < 0 && (dirty || sinceRender > (hi ? 12 : 30))) { startClouds(); sinceRender = 0; }
      if (column >= 0) { drawClouds(back, Math.floor(W * column / COLS), Math.floor(W * (column + 1) / COLS)); if (++column >= COLS) { column = -1; [front, back] = [back, front]; su.uCloudA.value = back.texture; su.uCloudB.value = front.texture; mix = 0; su.uMix.value = 0; } }
      const k = u.uKeyDir.value, tex = S * 2 / ms; // snap so shadows do not crawl
      sun.target.position.set(Math.round(focus.x / tex / 8) * tex * 8, 0, Math.round(focus.z / tex / 8) * tex * 8); sun.position.copy(sun.target.position).addScaledVector(k, 200);
      dome.position.set(0, 0, 0);
    },
    dispose() { front.dispose(); back.dispose(); vol.dispose(); lut.dispose(); mat.dispose(); cloudMat.dispose(); dome.geometry.dispose(); scene.remove(dome, sun, sun.target, hemi); scene.fog = null; },
  };
}
