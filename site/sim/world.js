// The Bodensee for the sailing trainer. See docs/simulator.md. Parts are in world/.
import * as THREE from 'three';
import { U, LAYER_ENV, noiseTexture, step01 } from './world/shared.js';
import { createSky } from './world/sky.js';
import { loadLand } from './world/land.js';
import { createTerrain } from './world/terrain.js';
import { createWater, waveHeight } from './world/water.js';
import { textures } from './world/build.js';
import { createHarbour } from './world/harbour.js';
import { createPort, groundCover } from './world/ports.js';
import { createShore } from './world/shore.js';

export const ORIGIN = { lat: 47.585, lon: 9.5665 };   // between Langenargen and Kressbronn
export const ATTRIBUTION = 'Terrain Tiles: Mapzen/Tilezen. Produced using Copernicus data and information funded by the European Union - EU-DEM layers. Austria terrain data © offene Daten Österreichs – Digitales Geländemodell (DGM) Österreich. GMTED2010 and SRTM data courtesy of the U.S. Geological Survey. Modified. Training harbour invented.';

// port: contents of data/harbour.json or data/ports/*.json. quality: 'high' (mirror), 'medium', 'low'
export async function createWorld({ renderer, scene, camera, port = null, quality = 'medium', base = '/sim/' }) {
  const hi = quality !== 'low', u = U(), aniso = Math.min(hi ? 8 : 4, renderer.capabilities.getMaxAnisotropy());
  const harbourData = port || await (await fetch(base + 'data/harbour.json')).json(), real = !!harbourData.geo, land = await loadLand(base, harbourData);
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  camera.near = Math.max(camera.near, .25); camera.far = Math.max(camera.far, 130000); camera.updateProjectionMatrix();
  u.uNoise.value = noiseTexture(aniso);

  const root = new THREE.Group(); root.name = 'world'; scene.add(root);
  const sky = createSky({ renderer, scene, u, quality }), tex = textures(aniso), cover = real ? groundCover(harbourData, quality) : null, terrain = createTerrain({ land, u, quality, cover }); root.add(terrain.group);
  sky.su.uNoise = u.uNoise;
  const envSize = hi ? 256 : 128, envRT = new THREE.WebGLCubeRenderTarget(envSize, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }), cube = new THREE.CubeCamera(1, 130000, envRT); cube.layers.set(LAYER_ENV); cube.children.forEach(c => c.layers.set(LAYER_ENV)); { const o = harbourData.openWater || [0, 260], d = Math.hypot(...o); cube.position.set(o[0] / d * 60, 6, o[1] / d * 60); } scene.add(cube);
  const pmrem = new THREE.PMREMGenerator(renderer); let envMap = null;
  const shore = createShore({ renderer, scene, land, u, tex, quality, harbour: harbourData }); root.add(shore.group);
  const harbour = (real ? createPort : createHarbour)({ data: harbourData, tex, land, u, quality }); root.add(harbour.group);
  const far = [terrain.group, sky.dome, ...harbour.noMirror, ...shore.noMirror]; const hide = () => { const list = nearHarbour ? far : [...far, ...harbour.boats], v = list.map(o => o.visible); list.forEach(o => o.visible = false); return () => list.forEach((o, i) => o.visible = v[i]); };
  const water = createWater({ renderer, scene: root, u, quality, land, envTex: envRT.texture, hide }); water.mat.uniforms.uEnvMax.value = Math.log2(envSize) - 2;

  // glow of lamps at night
  const gg = new THREE.BufferGeometry(), gp = new Float32Array(harbour.lamps.length * 3), gc = new Float32Array(harbour.lamps.length * 3); harbour.lamps.forEach((l, i) => gp.set([l.x, l.y, l.z], i * 3)); gg.setAttribute('position', new THREE.BufferAttribute(gp, 3)); gg.setAttribute('color', new THREE.BufferAttribute(gc, 3));
  const glowMat = new THREE.ShaderMaterial({ uniforms: { uH: { value: 800 } }, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexShader: 'uniform float uH; varying vec3 vC; void main(){ vC = color; vec4 v = viewMatrix * vec4(position, 1.); v.xyz -= normalize(v.xyz) * .5; gl_Position = projectionMatrix * v; gl_PointSize = clamp(uH * 2.6 / -v.z, 5., 260.); }',
    fragmentShader: 'varying vec3 vC; void main(){ float q = length(gl_PointCoord - .5) * 2.; float a = exp(-q * q * 26.) * 1.2 + exp(-q * 6.5) * .35; gl_FragColor = vec4(vC * a * smoothstep(1., .7, q), 1.);\n#include <colorspace_fragment>\n}' }), glow = new THREE.Points(gg, glowMat); glow.frustumCulled = false; glow.renderOrder = 7; root.add(glow);

  let nearHarbour = true; const home = harbourData.berths.home;
  function renderEnv() {
    const sh = renderer.shadowMap.autoUpdate, tm = renderer.toneMapping; renderer.shadowMap.autoUpdate = false; renderer.toneMapping = THREE.NoToneMapping; scene.environment = null; sky.su.uDisc.value = 0; cube.update(renderer, scene); sky.su.uDisc.value = 1; if (sky.envDirty !== 'clouds' || !envMap) envMap = pmrem.fromCubemap(envRT.texture, envMap); scene.environment = envMap.texture; /* drifting clouds alone do not change the light */ renderer.shadowMap.autoUpdate = sh; renderer.toneMapping = tm; sky.clearEnv(); 
  }

  const setting = { hour: 13, cloud: .3, warning: 0 }, lampOut = harbour.lamps.map(l => ({ x: l.x, y: l.y, z: l.z, color: l.color, power: 0, kind: l.kind })), lastEnv = { t: -99 }; let lastT = 0, nightLevel = 0;
  function setSky(o = {}) { for (const k of ['hour', 'cloud', 'warning', 'day']) if (o[k] != null) setting[k] = +o[k]; setting.cloud = Math.min(1, Math.max(0, setting.cloud)); sky.set(setting); renderer.toneMappingExposure = sky.state.exposure; nightLevel = step01(4, -4, sky.state.sunElevation); shore.night = nightLevel; harbour.night = nightLevel; }
  setSky(setting); renderEnv();

  const size = new THREE.Vector2(), focus0 = new THREE.Vector3();
  const world = {
    harbour: harbourData, origin: real ? { lat: harbourData.lat, lon: harbourData.lon } : ORIGIN, attribution: real ? ATTRIBUTION.replace('Training harbour invented.', '') + 'Harbour, town and shoreline: ' + harbourData.attribution + '. Depths, building heights and boats simplified or invented.' : ATTRIBUTION, quality, setSky, sky: sky.state, sun: sky.sun, moored: harbour.moored, stats: terrain.stats,
    waveAt: water.waveAt, depthAt: land.depthAt, get waveHeight() { return water.hs; },
    update(t, dt, { windDir = 225, windSpeed = 4, focus = focus0 } = {}) {
      lastT = t; u.uTime.value = t; u.uWindSpeed.value = windSpeed; const a = windDir * Math.PI / 180; u.uWind.value.set(-Math.sin(a), Math.cos(a)); const o = { windDir, windSpeed, focus, dt };
      sky.update(dt, focus); water.update(t, dt, o); harbour.update(t, o, water.waveAt); shore.update(t, o, camera.position); const nearH = real ? Math.min(Math.hypot(focus.x, focus.z), Math.hypot(focus.x - home.x, focus.z - home.z)) < 170 : Math.hypot(focus.x, focus.z + 50) < 190; nearHarbour = nearH; for (const m of harbour.boats) m.castShadow = nearH; for (const m of [...harbour.casters, ...shore.casters]) m.castShadow = nearH;
      if (sky.envDirty && (sky.jumped || Math.abs(t - lastEnv.t) > 2)) { lastEnv.t = t; renderEnv(); }
      // lights: steady harbour lights with a slow isophase rhythm, storm warning 40 or 90 flashes per minute
      const iso = (t % 4) < 2 ? 1 : 0, w = setting.warning, flash = w > 0 && ((t * w / 60) % 1) < .32 ? 1 : 0;
      harbour.lamps.forEach((l, i) => { let k = 0, day = 0; if (l.kind === 'warning') { k = flash; day = flash; } else if (l.kind === 'street') k = nightLevel; else k = iso * nightLevel; const g = (l.kind === 'warning' ? k * (.55 + .7 * nightLevel) : k * .8) * (l.kind === 'street' ? .55 : 1); gc[i * 3] = l.color.r * g; gc[i * 3 + 1] = l.color.g * g; gc[i * 3 + 2] = l.color.b * g; lampOut[i].power = l.power * k; if (l.mesh) l.mesh.material.emissiveIntensity = .12 + (l.kind === 'warning' ? day * 7 : k * 3); });
      gg.attributes.color.needsUpdate = true; const cam = camera.position; water.setLamps([...lampOut].filter(l => l.power > 0).sort((p, q) => Math.hypot(p.x - cam.x, p.z - cam.z) / Math.sqrt(p.power) - Math.hypot(q.x - cam.x, q.z - cam.z) / Math.sqrt(q.power)));
      renderer.getDrawingBufferSize(size); glowMat.uniforms.uH.value = size.y; shore.pixelRatio = renderer.getPixelRatio();
    },
    addBuoy(x, z, o) { return harbour.addBuoy(x, z, o); }, removeBuoy(b) { b?.remove?.(); },
    setMob(x, z) { harbour.mob.position.set(x, 0, z); harbour.mob.visible = true; return harbour.mob; }, clearMob() { harbour.mob.visible = false; },
    setWake: water.setWake, setWindField: water.setWindField, setHull: water.setHull, overview: overview(land, harbourData, harbour.berths),
    dispose() { water.dispose(); sky.dispose(); shore.dispose(); harbour.dispose?.(); cover?.dispose(); envRT.dispose(); envMap?.dispose(); pmrem.dispose(); scene.environment = null; scene.remove(root, cube); root.traverse(o => { o.geometry?.dispose(); for (const m of [].concat(o.material || [])) { m.map?.dispose(); m.emissiveMap?.dispose(); m.dispose(); } }); u.uNoise.value.dispose(); },
  };
  return world;
}

function overview(land, h, berths) { // 2D chart for the mini map, north up
  const o = h.openWater || [0, 260], R = 640, cx = h.geo ? Math.round(o[0] / 2) : 0, cz = h.geo ? Math.round(o[1] / 2) : 240, x0 = cx - R, z0 = cz - R, x1 = cx + R, z1 = cz + R, S = 640, k = S / (x1 - x0), c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d'), im = g.createImageData(S, S);
  for (let j = 0, i = 0; j < S; j++) for (let q = 0; q < S; q++, i += 4) { const d = land.depthAt(x0 + (q + .5) / k, z0 + (j + .5) / k), col = d < -.05 ? [236, 222, 176] : d < 2 ? [122, 186, 222] : d < 5 ? [160, 208, 234] : d < 10 ? [196, 226, 242] : [232, 243, 249]; im.data.set([...col, 255], i); }
  g.putImageData(im, 0, 0); g.setTransform(k, 0, 0, k, -x0 * k, -z0 * k); g.lineCap = 'round'; if (h.geo) { g.fillStyle = '#c9b193'; for (const [x, z, w, d, a] of h.geo.buildings) { g.save(); g.translate(x / 10, z / 10); g.rotate(-a / 2 * Math.PI / 180); g.fillRect(-w / 20, -d / 20, w / 10, d / 10); g.restore(); } }
  for (const w of h.walls) { g.strokeStyle = w.kind === 'jetty' ? '#7a5a3a' : '#4a4a46'; g.lineWidth = Math.max(w.width, 1.2); g.beginPath(); g.moveTo(...w.a); g.lineTo(...w.b); g.stroke(); }
  g.fillStyle = '#8b98a3'; for (const b of berths) { g.save(); g.translate(b.x, b.z); g.rotate(b.heading * Math.PI / 180); g.beginPath(); g.ellipse(0, 0, b.beam / 2, b.length / 2, 0, 0, 7); g.fill(); g.restore(); }
  for (const l of h.lights) { g.fillStyle = l.colour === 'red' ? '#d01818' : '#0a8a44'; g.beginPath(); g.arc(...l.at, 5, 0, 7); g.fill(); } for (const b of h.buoys) { g.fillStyle = '#f0b400'; g.strokeStyle = '#6a5000'; g.lineWidth = 1.5; g.beginPath(); g.arc(...b.at, 6, 0, 7); g.fill(); g.stroke(); }
  return { canvas: c, x0, z0, x1, z1 };
}
export { waveHeight };
