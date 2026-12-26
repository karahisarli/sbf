// The invented training harbour, built from harbour.json: walls, jetties, boats at their berths, harbour office.
import * as THREE from 'three';
import { Bag } from './build.js';
import { canvasTexture } from './shared.js';
import { createKit, srgb, DECK, QUAY } from './kit.js';

export function createHarbour({ data, tex, land, u, quality }) {
  const group = new THREE.Group(), kit = createKit({ data, tex, land, u, quality, group }), { M, std, r, wood, post, conc, stone, seg, bollard, ladder, pile } = kit, rocks = [];
  for (const w of data.walls) { const { dx, dz, l, rot } = seg(w), mx = (w.a[0] + w.b[0]) / 2, mz = (w.a[1] + w.b[1]) / 2, W = w.width;
    if (w.kind === 'jetty') kit.jetty(w); else { // mole or quay: masonry with a concrete crown; rubble on the lake side
      const top = QUAY, quay = w.kind === 'quay' || Math.abs(dx) < .5; stone.box(mx, -3.4, mz, W, 3.4 + top - .22, l + W, { rot, s: 4, col: [.80, .79, .75] }); conc.box(mx, top - .22, mz, W + .16, .22, l + W + .16, { rot, s: 4, bottom: true, col: [.95, .94, .9] });
      stone.box(mx, -.25, mz, W + .03, .42, l + W + .03, { rot, s: 4, col: [.16, .20, .13] }); // weed line
      if (!quay || mz + l / 2 > -30) for (let d = -.5; d < l + .8; d += .74) for (let k = 0; k < 2; k++) { const x = w.a[0] + dx * d, z = w.a[1] + dz * d; let side; if (!quay) side = 1; else { if (z < -29) continue; side = 0; } const o = W / 2 + .2 + k * .85 + r() * .3, y = .55 - k * .52 + r() * .25, sc = .50 + r() * .46; if (!quay) rocks.push([x + (r() - .5) * .4, y, z + o, sc]); else rocks.push([x + Math.sign(mx) * o, y, z + (r() - .5) * .4, sc]); }
    } }
  // rounded heads at the entrance, promenade round the basin
  for (const s of [-1, 1]) { conc.tube(s * 9, -3.4, 0, 1.78, 1.72, 3.4 + QUAY + .02, { n: 24, s: 4, col: [.92, .91, .87] }); for (let i = 0; i < 26; i++) { const a = r() * Math.PI, o = 1.9 + r() * .9; if (Math.cos(a) * 1 < .15) rocks.push([s * (9.4 + Math.abs(Math.cos(a)) * 0) , .1 - r() * .4, o, .4 + r() * .3]); } }
  const B = data.basin, pw = 7.5; conc.box((B.x0 + B.x1) / 2, .7, B.z0 - 1.5 - pw / 2 + .3, B.x1 - B.x0 + 2 * pw + 3, QUAY - .7 - .015, pw, { s: 4, col: [.88, .86, .81] }); for (const s of [-1, 1]) { const len = -B.z0 + data.shoreZ + 1.5; conc.box(s * (B.x1 + 1.5 + pw / 2 - .3), .7, B.z0 - 1.5 + len / 2, pw, QUAY - .7 - .015, len, { s: 4, col: [.88, .86, .81] }); }
  for (let x = -55; x <= 55; x += 11) if (Math.abs(Math.abs(x) - 30) > 3) bollard(x, QUAY, B.z0 + .9); for (let z = -84; z <= -8; z += 14) { bollard(-59.2, QUAY, z); bollard(59.2, QUAY, z); }
  for (let x = 16; x <= 52; x += 12) { bollard(x, QUAY, 0); bollard(-x, QUAY, 0); }
  for (const x of [-46, 8, 46]) ladder(x, B.z0 + 1.56, 0, QUAY); for (const s of [-1, 1]) ladder(s * 58.44, -46, Math.PI / 2, QUAY);

  // moored boats: bow to the jetty, stern lines to piles
  const berths = [], add = (x, z, heading, L, kind) => berths.push({ x, z, heading, length: L, beam: L * (kind ? .37 : .33), kind });
  const row = (jx, side, z0, z1, skip) => { for (let z = z0, i = 0; z <= z1; z += 4.4, i++) { const L = 6.9 + r() * 2.0, kind = r() < .24 ? 1 : 0, off = 1.2 + .75; pile(jx + side * (1.2 + 10.6), z - 2.2, 2.2); if (z + 4.4 > z1) pile(jx + side * (1.2 + 10.6), z + 2.2, 2.2); if (skip.includes(i)) continue; const len = kind ? L * .84 : L, x = jx + side * (off + len / 2); add(x, z, side > 0 ? 270 : 90, len, kind);
    for (const k of [-1, 1]) post.tube(0, 0, 0, .018, .018, 0, { a: [jx + side * (off + len), .75, z + k * len * .13], b: [jx + side * 11.8, 1.25, z + k * 2.2], n: 4, col: [1.2, 1.15, 1.0], cap: false }), post.tube(0, 0, 0, .018, .018, 0, { a: [jx + side * (off + .5), .85, z + k * .2], b: [jx + side * 1.1, DECK + .08, z + k * 1.0], n: 4, col: [1.2, 1.15, 1.0], cap: false }); } };
  row(-30, -1, -88, -38, [2, 7]); row(-30, 1, -88, -38, [5, 9]); row(30, 1, -88, -38, [3, 8]); row(30, -1, -90, -72, [2]);
  kit.moor(berths); for (const l of data.lights) kit.entranceLight(l);

  // harbour office, mast with storm light, windsock and flags
  const ox = 13, oz = B.z0 - 15; const fac = new Bag(), roof = new Bag(), W = 12, H = 5.6, D = 8, y = QUAY - .15, wall = (a, b, u0) => fac.quad([a[0], y, a[1]], [b[0], y, b[1]], [b[0], y + H, b[1]], [a[0], y + H, a[1]], [0, 0, u0, 0, u0, 1, 0, 1], srgb(250, 244, 226));
  const x0 = ox - W / 2, x1 = ox + W / 2, z0 = oz - D / 2, z1 = oz + D / 2; wall([x0, z1], [x1, z1], 1); wall([x1, z1], [x1, z0], .5); wall([x1, z0], [x0, z0], 1); wall([x0, z0], [x0, z1], .5);
  const e = .7, ridge = y + H + 3.1, ey = y + H - .25; roof.quad([x0 - e, ey, z1 + e], [x1 + e, ey, z1 + e], [x1 + e, ridge, oz], [x0 - e, ridge, oz], [0, 0, 4, 0, 4, 2, 0, 2]); roof.quad([x1 + e, ey, z0 - e], [x0 - e, ey, z0 - e], [x0 - e, ridge, oz], [x1 + e, ridge, oz], [0, 0, 4, 0, 4, 2, 0, 2]);
  for (const s of [-1, 1]) { const x = s < 0 ? x0 : x1; fac.p.push(x, y + H, z1, x, y + H, z0, x, ridge - .12, oz); for (let i = 0; i < 3; i++) { fac.n.push(s, 0, 0); fac.c.push(...srgb(250, 244, 226)); } fac.t.push(.01, .9, .015, .9, .012, .95); const k = fac.p.length / 3 - 3; s > 0 ? fac.i.push(k, k + 1, k + 2) : fac.i.push(k, k + 2, k + 1); }
  wood.box(ox, y + 2.75, z1 + 1.1, W + .4, .1, 2.2, { s: 2, bottom: true, col: [.7, .55, .4] }); for (let i = 0; i < 4; i++) post.box(x0 + .4 + i * (W - .8) / 3, y, z1 + 2.05, .13, 2.75, .13, { s: 1.2, col: [.7, .55, .4] }); // porch
  wood.box(ox + 1.2, y, z1 + .04, 1.1, 2.15, .08, { s: 2, col: [.22, .33, .48] });
  kit.mast(-2, B.z0 - 4.6);
  const signs = new Bag(), signTex = canvasTexture(512, 128, (c, w, h) => { c.fillStyle = '#12426e'; c.fillRect(0, 0, w, h); c.strokeStyle = '#fff'; c.lineWidth = 5; c.strokeRect(9, 9, w - 18, h - 18); c.fillStyle = '#fff'; c.font = '600 66px "Helvetica Neue", Arial, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('Hafenmeister', w / 2, h / 2 + 3); }, { repeat: false }); signs.quad([ox - 2, y + 2.95, z1 + 2.26], [ox + 2, y + 2.95, z1 + 2.26], [ox + 2, y + 3.95, z1 + 2.26], [ox - 2, y + 3.95, z1 + 2.26], [0, 0, 1, 0, 1, 1, 0, 1]);
  group.add(signs.mesh(new THREE.MeshStandardMaterial({ map: signTex, roughness: .6, vertexColors: true, side: THREE.DoubleSide }), { cast: false }));
  kit.stormLight(-59.5, -3); kit.windsock(59.5, -3); kit.rubble(rocks); for (const x of [-48, -18, 22, 50]) kit.streetLamp(x, B.z0 - 2.4); for (const x of [-30, 30]) { kit.paint.tube(x, DECK, -33, .05, .04, 2.6, { n: 6, col: srgb(168, 174, 176) }); kit.glass.tube(x, DECK + 2.6, -33, .10, .12, .24, { n: 8 }); }
  const fm = new THREE.MeshStandardMaterial({ map: tex.facade, emissiveMap: tex.facadeN, emissive: 0xffffff, emissiveIntensity: 0, roughness: .9, vertexColors: true }); group.add(fac.mesh(fm), roof.mesh(std({ map: tex.roof, roughness: .8, side: THREE.DoubleSide }))); kit.finish();
  return { group, noMirror: kit.noMirror, get boats() { return kit.boats; }, casters: [], lamps: kit.lamps, buoys: kit.buoys, addBuoy: kit.addBuoy, mob: kit.mob, berths, moored: berths.map(({ x, z, heading, length, beam }) => ({ x, z, heading, length, beam })), set night(v) { kit.night = v; fm.emissiveIntensity = v * 1.3; }, update: kit.update };
}
