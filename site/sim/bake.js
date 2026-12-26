// Draws a model made of many small meshes with few draw calls: everything that never moves on its own is merged.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** poses: functions that move the model; frames: groups that move as a whole; skip: groups to leave alone. */
export function bake(root, { poses, frames, skip = [] }) {
  const all = [root, ...frames], inside = (o, g) => { for (; o; o = o.parent) if (o === g) return true; return false; };
  const list = []; root.traverse(o => { if (o.isMesh && !skip.some(g => inside(o, g))) list.push({ o, ok: true, rel: null, version: o.geometry.attributes.position.version, geo: o.geometry, home: all.findLast(f => inside(o, f)) }); });
  const m = new THREE.Matrix4(), shown = o => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
  for (const pose of poses) {
    pose(); root.updateMatrixWorld(true);
    for (const e of list) { m.copy(e.home.matrixWorld).invert().multiply(e.o.matrixWorld); if (!e.rel) { e.rel = m.clone(); e.ok = shown(e.o); } else if (!shown(e.o) || e.geo !== e.o.geometry || m.elements.some((v, i) => Math.abs(v - e.rel.elements[i]) > 1e-4)) e.ok = false; if (e.o.geometry.attributes.position.version !== e.version) e.ok = false; }
  }
  const groups = new Map();
  for (const e of list) {
    const k = e.o.material; if (!e.ok || Array.isArray(k) || !k.isMeshStandardMaterial) continue;
    const plain = !k.map && !k.bumpMap && !k.normalMap && !k.transparent && !k.emissiveMap && !k.vertexColors && !(k.transmission > 0), key = [all.indexOf(e.home), plain ? [k.type, k.side, Math.round(k.roughness * 5), Math.round(k.metalness * 4), k.emissive.getHex()] : k.uuid, e.o.renderOrder].join();
    (groups.get(key) ?? groups.set(key, { home: e.home, plain, list: [] }).get(key)).list.push(e);
  }
  for (const { home, plain, list: l } of groups.values()) {
    if (l.length < 2) continue;
    const parts = l.map(({ o, rel }) => { const src = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry, g = new THREE.BufferGeometry(); if (!src.attributes.normal) src.computeVertexNormals(); for (const n of ['position', 'normal']) g.setAttribute(n, src.attributes[n].clone()); const n = g.attributes.position.count; g.setAttribute('uv', src.attributes.uv?.clone() ?? new THREE.BufferAttribute(new Float32Array(n * 2), 2)); g.applyMatrix4(rel); if (rel.determinant() < 0) for (const a of Object.values(g.attributes)) for (let i = 0; i < n; i += 3) for (let c = 0; c < a.itemSize; c++) { const t = a.array[(i + 1) * a.itemSize + c]; a.array[(i + 1) * a.itemSize + c] = a.array[(i + 2) * a.itemSize + c]; a.array[(i + 2) * a.itemSize + c] = t; }
      if (plain) { const c = o.material.color, col = new Float32Array(n * 3); for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); } return g; });
    let mat = l[0].o.material; if (plain) { mat = mat.clone(); mat.color.set('#fff'); mat.vertexColors = true; }
    const one = new THREE.Mesh(mergeGeometries(parts), mat); one.castShadow = l.some(e => e.o.castShadow); one.receiveShadow = l.some(e => e.o.receiveShadow); one.renderOrder = l[0].o.renderOrder; home.add(one); for (const { o } of l) o.removeFromParent(); parts.forEach(g => g.dispose());
  }
}
