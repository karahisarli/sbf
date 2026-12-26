// Ground: a detailed fan round the harbour and the far relief up to the Alps, both coloured by height, slope and noise.
import * as THREE from 'three';
import { ATMO, CURVE, LAYER_ENV, step01, lerp } from './shared.js';

const GROUND = /* glsl */`
uniform sampler2D uNoise;
varying vec3 vWP; varying vec3 vGN;
vec3 ground(vec3 p, vec3 n, float dist, out float rough){
  float slope = 1. - n.y, h = p.y;
  vec4 n1 = texture2D(uNoise, p.xz / 5200.), n2 = texture2D(uNoise, p.xz / 930. + .37), n3 = texture2D(uNoise, p.zx / 211. + .11);
  vec4 fl = texture2D(uNoise, p.xz / vec2(3600., 4300.) + vec2(n2.r, n2.g) * .006);
  vec3 grass = mix(vec3(.060,.108,.022), vec3(.115,.165,.040), n2.g), dark = vec3(.016,.036,.013), light = vec3(.026,.056,.017);
  // patchwork of fields: meadow, mown hay, grain, orchard and vine rows
  float id = fl.b; vec3 f = grass;
  f = mix(f, vec3(.245,.205,.085), step(.80, id)); f = mix(f, vec3(.150,.185,.055), step(.55, id) * step(id, .68)); f = mix(f, vec3(.085,.135,.03), step(.30, id) * step(id, .42));
  float rowsOn = step(.42, id) * step(id, .55) + step(.12, id) * step(id, .22);
  float ang = id * 40.; vec2 rd = vec2(cos(ang), sin(ang)); float rw = .5 + .5 * sin(dot(p.xz, rd) * 2.1);
  f = mix(f, mix(vec3(.105,.12,.045), vec3(.028,.062,.016), mix(.62, rw, exp(-dist / 260.))), rowsOn);
  f = mix(mix(dark, f, .35), f, smoothstep(.0, .22, fl.a));                                   // hedges and lanes
  float woods = smoothstep(.55, .63, n1.r * .62 + n2.r * .38 + smoothstep(.10, .30, slope) * .30 + smoothstep(60., 420., h) * .13);
  vec3 wood = mix(dark, light, n3.g * .6 + n2.g * .4);
  vec3 c = mix(f, wood, woods);
  // towns near the shore: pale walls and red roofs
  float town = smoothstep(.57, .66, n2.r) * smoothstep(.62, .4, n1.r) * smoothstep(75., 25., h) * smoothstep(1800., 3200., length(p.xz));
  float sp = texture2D(uNoise, p.xz / 640. + .7).g, sq = texture2D(uNoise, p.zx / 760. + .2).g;
  c = mix(c, mix(vec3(.45,.42,.37), vec3(.24,.085,.05), smoothstep(.45, .6, sq)), town * smoothstep(.52, .66, sp) * .85);
  // the mountains
  float hn = h + 395. + (n2.r - .5) * 420. + (n3.g - .5) * 180.;
  vec3 alp = mix(vec3(.075,.095,.032), vec3(.125,.125,.055), n3.r);
  c = mix(c, alp, smoothstep(1250., 1650., hn) * smoothstep(.42, .16, slope) );
  c = mix(c, wood * 1.1, smoothstep(900., 1100., hn) * smoothstep(1750., 1500., hn) * smoothstep(.12, .24, slope));
  float strat = .82 + .36 * texture2D(uNoise, vec2(h / 520., (p.x + p.z) / 5200.)).g; vec3 rock = mix(vec3(.21,.20,.185), vec3(.33,.32,.30), n3.r) * strat;
  float rk = smoothstep(.27, .46, slope + (n3.g - .5) * .16) * smoothstep(900., 1500., hn); rk = max(rk, smoothstep(1850., 2150., hn)); c = mix(c, rock, rk);
  float snow = smoothstep(1880., 2230., hn + (n3.r - .5) * 260. + n.z * -260.) * smoothstep(.56, .30, slope); c = mix(c, vec3(.80,.83,.88), snow * .93);
  rough = woods;
  return c;
}`;

export function groundMaterial(u, near, cover = null) {
  const m = new THREE.MeshLambertMaterial({ color: 0xffffff, fog: false });
  m.onBeforeCompile = s => {
    for (const k of ['uSkyLut', 'uSunDir', 'uKeyDir', 'uKeyCol', 'uAmbUp', 'uBeta', 'uNight', 'uTime', 'uCloud', 'uNoise', 'uWind']) s.uniforms[k] = u[k]; if (cover) s.uniforms.uCover = { value: cover };
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      varying vec3 vWP; varying vec3 vGN;`).replace('#include <begin_vertex>', `vec3 transformed = position; vWP = position; vGN = normal;
      vec2 cd = position.xz - cameraPosition.xz; transformed.y -= dot(cd, cd) * ${CURVE.toExponential()};`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      ${ATMO}
      ${GROUND}
      ${cover ? 'uniform sampler2D uCover;' : ''}
      uniform vec2 uWind;`).replace('#include <map_fragment>', `
      float gd = distance(vWP, cameraPosition), wd; vec3 gn = normalize(vGN);
      diffuseColor.rgb = ground(vWP, gn, gd, wd);
      ${near ? `
      { // shore, beach and grass texture close by
        vec4 d1 = texture2D(uNoise, vWP.xz / 23.), d2 = texture2D(uNoise, vWP.zx / 5.3 + .4), d3 = texture2D(uNoise, vWP.xz / 1.7);
        float edge = vWP.y + (d1.g - .5) * .5 + (d2.g - .5) * .25;
        vec3 lawn = mix(vec3(.052,.088,.022), vec3(.10,.135,.040), d1.r * .6 + d2.r * .4);
        float r0 = length(vWP.xz); 
${cover ? `
        { vec4 cv = texture2D(uCover, vec2(vWP.x, -vWP.z) / 1280. + .5); lawn = mix(lawn, cv.rgb * (.78 + .30 * d2.g + .18 * d3.g), cv.a); } // streets, squares, parks
` : `
        { // a road behind the harbour, lanes and the path along the shore
          vec2 q = vWP.xz; float w1 = q.y + 128. - 9. * sin(q.x / 71.) - 6. * sin(q.x / 29. + 1.), w2 = q.x - 62. - 10. * sin(q.y / 60.), w3 = q.x + 74. + 8. * sin(q.y / 45.), w4 = q.y + 46. - 5. * sin(q.x / 33.) - 2. * sin(q.x / 13.);
          float inl = smoothstep(-104., -128., q.y), rd = min(abs(w1) - 2.9, min(abs(w2) + 40. * (1. - inl), abs(w3) + 40. * (1. - inl)) - 2.3), pth = max(abs(w4) - 1.2, 76. - abs(q.x));
          vec3 tar = mix(vec3(.10,.10,.10), vec3(.155,.15,.145), d2.g), gv = mix(vec3(.24,.21,.165), vec3(.33,.30,.24), d3.g);
          lawn = mix(lawn, vec3(.085,.115,.035), smoothstep(1.4, .2, min(rd, pth)) * .6); lawn = mix(lawn, gv, smoothstep(.25, -.1, pth)); lawn = mix(lawn, tar, smoothstep(.2, -.1, rd)); }
`}
        diffuseColor.rgb = mix(lawn, diffuseColor.rgb, smoothstep(${cover ? '570., 640.' : '330., 620.'}, r0));
        diffuseColor.rgb *= mix(1., .62 + .76 * (d2.g * .5 + d3.g * .5), exp(-gd / 220.));
        vec3 gravel = mix(vec3(.20,.18,.145), vec3(.36,.34,.29), d3.g * .6 + d2.g * .4);
        diffuseColor.rgb = mix(gravel, diffuseColor.rgb, smoothstep(.55, .95, edge));
        diffuseColor.rgb *= mix(.42, 1., smoothstep(-.02, .22, vWP.y + (d2.r - .5) * .12));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.05,.10,.085), smoothstep(-.1, -1.2, vWP.y));
      }` : ''}
      `).replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
      { // small relief the mesh does not carry: tree canopy and rock
        float e = ${near ? '9.' : 'clamp(gd * .0016, 9., 70.)'}; vec2 q = vWP.xz / (e * 14.); float a0 = texture2D(uNoise, q).g; vec2 g = vec2(texture2D(uNoise, q + vec2(.012, 0.)).g - a0, texture2D(uNoise, q + vec2(0., .012)).g - a0);
        float st = ${near ? 'wd * 1.6' : 'mix(.8, 2.6, max(wd, smoothstep(700., 1500., vWP.y)))'}; normal = normalize(normal + (viewMatrix * vec4(-g.x, 0., -g.y, 0.)).xyz * st); }`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      { float up = gn.y * .5 + .5; reflectedLight.indirectDiffuse += diffuseColor.rgb * uAmbUp * (.25 + .75 * up) * .65 / 3.14159265;
        float cs = texture2D(uNoise, (vWP.xz - uWind * uTime * 9.) / 14000.).r; reflectedLight.directDiffuse *= mix(1., mix(.30, 1., smoothstep(.36, .60, cs + (.4 - uCloud) * .35)), smoothstep(.02, .3, uCloud) * smoothstep(900., 3500., length(vWP.xz))); }`)
      .replace('#include <opaque_fragment>', `outgoingLight = hazed(outgoingLight, vWP, cameraPosition);
      #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'ground' + near + !!cover; return m;
}

function sectorMeshes(pos, nor, tris, sectorOf, sectors, mat, group) { // tris: index list, split by azimuth so the camera can drop what is behind it
  const lists = Array.from({ length: sectors }, () => []); for (let i = 0; i < tris.length; i += 3) lists[sectorOf(tris[i])].push(tris[i], tris[i + 1], tris[i + 2]);
  const map = new Int32Array(pos.length / 3); let total = 0;
  for (const l of lists) { if (!l.length) continue; map.fill(-1); const p = [], no = [], idx = new Uint32Array(l.length); let c = 0;
    for (let i = 0; i < l.length; i++) { const v = l[i]; if (map[v] < 0) { map[v] = c++; p.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]); no.push(nor[v * 3], nor[v * 3 + 1], nor[v * 3 + 2]); } idx[i] = map[v]; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(no, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeBoundingSphere(); g.boundingSphere.radius += 450;
    const m = new THREE.Mesh(g, mat); m.matrixAutoUpdate = false; m.layers.enable(LAYER_ENV); group.add(m); total += l.length / 3; }
  return total;
}

export function createTerrain({ land, u, quality, cover = null }) {
  const group = new THREE.Group(), farG = new THREE.Group(); group.add(farG); const hi = quality !== 'low', F = land.meta.far, matN = groundMaterial(u, true, cover), matF = groundMaterial(u, false);
  const stats = {};
  { // far relief: polar grid as stored, only what can be seen from the lake
    const st = hi ? 1 : 2, A = F.az / st, R = F.rings, V = A * R, pos = new Float32Array(V * 3), nor = new Float32Array(V * 3), rad = new Float32Array(R), H = new Float32Array(V);
    for (let j = 0; j < R; j++) rad[j] = F.r0 * (F.r1 / F.r0) ** (j / (R - 1));
    for (let j = 0; j < R; j++) for (let i = 0; i < A; i++) { const k = j * A + i, a = i / A * 2 * Math.PI; let h = land.far[j * F.az + i * st]; if (st > 1) h = Math.max(h, land.far[j * F.az + (i * st + 1) % F.az] * .98); if (h <= 0) h = -25; H[k] = h; pos[k * 3] = Math.sin(a) * rad[j]; pos[k * 3 + 1] = h; pos[k * 3 + 2] = -Math.cos(a) * rad[j]; }
    for (let j = 0; j < R; j++) { const j0 = Math.max(0, j - 1), j1 = Math.min(R - 1, j + 1), dr = rad[j1] - rad[j0], da = rad[j] * 4 * Math.PI / A;
      for (let i = 0; i < A; i++) { const k = j * A + i, a = i / A * 2 * Math.PI, gr = (H[j1 * A + i] - H[j0 * A + i]) / dr, ga = (H[j * A + (i + 1) % A] - H[j * A + (i + A - 1) % A]) / da;
        const nx = -(gr * Math.sin(a) + ga * Math.cos(a)), nz = -(-gr * Math.cos(a) + ga * Math.sin(a)), l = 1 / Math.hypot(nx, 1, nz); nor[k * 3] = nx * l; nor[k * 3 + 1] = l; nor[k * 3 + 2] = nz * l; } }
    const vis = new Uint8Array(V); // seen from anywhere the boat may go: generous margin for parallax
    for (let i = 0; i < A; i++) { let m = -1; for (let j = 0; j < R; j++) { const k = j * A + i, d = rad[j], y = H[k] - d * d * CURVE, e = (y - 12) / d; if (H[k] > 0 && e + 45 / d + .0025 > m) vis[k] = 1; m = Math.max(m, (y - 30) / d); } }
    const tris = []; for (let j = 0; j < R - 1; j++) for (let i = 0; i < A; i++) { const north = i < A * .28 || i >= A * .82, w = north ? 2 : 1; if (north && i & 1) continue; // the low hills in the north need less
      const a = j * A + i, b = j * A + (i + w) % A, c = a + A, d = b + A; if (vis[a] || vis[b] || vis[c] || vis[d]) { tris.push(a, b, c, b, d, c); } }
    stats.far = sectorMeshes(pos, nor, tris, v => Math.floor((v % A) / A * 32), 32, matF, farG);
  }
  { // near fan, fine round the harbour
    const A = !hi ? 384 : cover ? 480 : 576, rad = [14]; while (rad[rad.length - 1] < 2560) { const r = rad[rad.length - 1]; rad.push(r + (hi ? 1 : 1.6) * (r < 190 ? 2.1 : 2.1 + (r - 190) * .045)); }
    const R = rad.length, V = A * R, pos = new Float32Array(V * 3), nor = new Float32Array(V * 3), H = new Float32Array(V);
    for (let j = 0; j < R; j++) for (let i = 0; i < A; i++) { const k = j * A + i, a = i / A * 2 * Math.PI, x = Math.sin(a) * rad[j], z = -Math.cos(a) * rad[j]; let h = land.height(x, z); if (rad[j] > 2500) h -= 1; H[k] = h; pos[k * 3] = x; pos[k * 3 + 1] = Math.max(h, -14); pos[k * 3 + 2] = z; }
    for (let k = 0; k < V; k++) { if (H[k] < -4) { nor[k * 3 + 1] = 1; continue; } const x = pos[k * 3], z = pos[k * 3 + 2], e = 1.5 + Math.hypot(x, z) * .008, gx = (land.height(x + e, z) - land.height(x - e, z)) / (2 * e), gz = (land.height(x, z + e) - land.height(x, z - e)) / (2 * e), l = 1 / Math.hypot(gx, 1, gz); nor[k * 3] = -gx * l; nor[k * 3 + 1] = l; nor[k * 3 + 2] = -gz * l; }
    const tris = []; for (let j = 0; j < R - 1; j++) for (let i = 0; i < A; i++) { const a = j * A + i, b = j * A + (i + 1) % A, c = a + A, d = b + A; if (rad[j] < 330) { if (Math.max(H[a], H[b], H[c], H[d]) > -1.4) tris.push(a, b, c, b, d, c); continue; }
      if (i & 1) continue; const e = j * A + (i + 2) % A, f = e + A; if (Math.max(H[a], H[b], H[e], H[c], H[f]) < -1.4) continue; // half as many columns further out
      if (rad[j - 1] < 330) tris.push(a, b, c, b, f, c, b, e, f); else tris.push(a, e, c, e, f, c); }
    const g = new THREE.Group(); stats.near = sectorMeshes(pos, nor, tris, v => Math.floor((v % A) / A * 12), 12, matN, g); g.children.forEach(m => m.receiveShadow = true); group.add(g);
  }
  return { group, farG, stats, mats: [matN, matF] };
}
