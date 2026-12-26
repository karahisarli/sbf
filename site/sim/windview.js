// Makes the wind visible: light blue streaks that travel with it, and a light blue sheen on the water where a gust is.
import * as THREE from 'three';
const RAD = Math.PI / 180, N = 320, R = 70, G = 40, SIZE = 260;

export function createWindView(scene) {
  const root = new THREE.Group(); root.name = 'wind'; scene.add(root);
  // streaks: thin ribbons, x across, z along (tail to +z, head to -z before turning)
  const base = new THREE.PlaneGeometry(1, 1, 1, 8).rotateX(-Math.PI / 2), geo = new THREE.InstancedBufferGeometry();
  geo.index = base.index; geo.setAttribute('position', base.attributes.position); geo.setAttribute('uv', base.attributes.uv);
  const at = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4), look = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3); at.usage = look.usage = THREE.DynamicDrawUsage;
  geo.setAttribute('aAt', at); geo.setAttribute('aLook', look); // at: x y z length; look: direction, strength, phase
  const mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uT: { value: 0 }, uNight: { value: 1 } },
    vertexShader: `attribute vec4 aAt; attribute vec3 aLook; varying vec2 vUv; varying float vK; uniform float uT;
      void main(){ vUv = uv; vK = aLook.y; float s = sin(aLook.x), c = cos(aLook.x), l = position.z * aAt.w;
      float bend = sin(position.z * 5. + uT * 2.2 + aLook.z * 6.3) * .22;
      vec3 centre = aAt.xyz + vec3(c * bend + s * l, sin(position.z * 4. + uT * 1.7 + aLook.z * 9.) * .12, -s * bend + c * l);
      vec3 along = vec3(s, 0., c), eye = normalize(cameraPosition - centre), across = normalize(cross(along, eye) + 1e-4);
      float w = position.x * (.06 + .0042 * distance(cameraPosition, centre));
      gl_Position = projectionMatrix * viewMatrix * vec4(centre + across * w, 1.); }`,
    fragmentShader: `varying vec2 vUv; varying float vK; uniform float uNight; void main(){ float a = smoothstep(0., .85, vUv.y) * smoothstep(1., .93, vUv.y) * (1. - abs(vUv.x * 2. - 1.) * .6);
      gl_FragColor = vec4(mix(vec3(.45,.8,1.), vec3(.74,.93,1.), vUv.y) * uNight, a * vK);\n#include <colorspace_fragment>\n}` });
  const streaks = new THREE.Mesh(geo, mat); streaks.frustumCulled = false; streaks.renderOrder = 12; root.add(streaks);
  const p = Array.from({ length: N }, () => ({ x: 0, z: 0, y: 0, age: 9, life: 0, ph: Math.random() }));

  // gusts: a grid of wind strength around the boat, painted on the water in light blue
  const data = new Uint8Array(G * G * 4), tex = new THREE.DataTexture(data, G, G); tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
  const gm = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uG: { value: tex }, uO: { value: new THREE.Vector2() }, uBoat: { value: new THREE.Vector2() }, uDir: { value: new THREE.Vector2(0, 1) }, uRun: { value: 0 }, uNight: mat.uniforms.uNight, uClear: { value: 5 } },
    vertexShader: 'varying vec2 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.); vW = w.xz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `varying vec2 vW; uniform sampler2D uG; uniform vec2 uO, uBoat, uDir; uniform float uRun, uNight, uClear;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5); }
      void main(){ vec2 q = (vW - uO) / ${SIZE.toFixed(1)} + .5; float g = texture2D(uG, q).r;
      vec2 a = vec2(dot(vW, vec2(-uDir.y, uDir.x)), dot(vW, uDir) - uRun); float row = floor(a.x / 1.6), x = fract(a.x / 1.6) - .5; float s = fract(a.y / 14. + h(vec2(row, 3.)));
      float line = smoothstep(.3, .0, abs(x)) * smoothstep(.35, .95, s) * smoothstep(1., .96, s);
      float edge = smoothstep(.5, .36, max(abs(q.x - .5), abs(q.y - .5))) * smoothstep(uClear, uClear + 7., distance(vW, uBoat));
      gl_FragColor = vec4(vec3(.42, .78, 1.) * uNight, g * edge * (.38 + .6 * line));\n#include <colorspace_fragment>\n}` });
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(SIZE, SIZE).rotateX(-Math.PI / 2), gm); sheet.renderOrder = 8; sheet.frustumCulled = false; root.add(sheet);
  let row = 0, run = 0, origin = { x: 0, z: 0 }, first = true;

  return {
    group: root,
    update(t, dt, { wind, x, z, night = 0, length = 5, waves = 0 }) {
      if (!root.visible) return;
      mat.uniforms.uT.value = t; mat.uniforms.uNight.value = 1 - .55 * night;
      const mean = wind.mean, spread = Math.max(.6, mean.gust - mean.speed), md = mean.dir * RAD; run += mean.speed * dt;
      p.forEach((o, i) => {
        const far = Math.hypot(o.x - x, o.z - z);
        if (o.age > o.life || far > R * 1.25) { const a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * R; o.x = x + Math.cos(a) * r + Math.sin(md) * 12; o.z = z + Math.sin(a) * r - Math.cos(md) * 12; o.y = waves * .6 + .35 + Math.random() ** 2 * 7; o.life = 2 + Math.random() * 3; o.age = first ? Math.random() * o.life : 0; }
        o.age += dt; const w = wind.at(o.x, o.z, t), d = w.dir * RAD; o.x -= Math.sin(d) * w.speed * dt; o.z += Math.cos(d) * w.speed * dt;
        const strong = Math.min(1, Math.max(0, (w.speed - mean.speed) / spread)), k = Math.sin(Math.PI * Math.min(1, o.age / o.life)) * (.5 + .5 * strong) * Math.min(1, w.speed / 2.5);
        at.array.set([o.x, o.y, o.z, 1.2 + w.speed * .9], i * 4); look.array.set([Math.PI - d, k, o.ph], i * 3); // the bright head points to where the wind goes
      });
      at.needsUpdate = look.needsUpdate = true;
      if (first || Math.hypot(origin.x - x, origin.z - z) > SIZE / 8) { origin = { x: Math.round(x), z: Math.round(z) }; row = 0; first = true; }
      for (let k = first ? G : 5; k--; row = (row + 1) % G) for (let i = 0; i < G; i++) { const w = wind.at(origin.x + (i / (G - 1) - .5) * SIZE, origin.z + (row / (G - 1) - .5) * SIZE, t); data[(row * G + i) * 4] = 255 * Math.min(1, Math.max(0, (w.speed - mean.speed) / spread * 1.3)); }
      tex.needsUpdate = true; first = false;
      sheet.position.set(origin.x, .12 + waves * .35, origin.z); gm.uniforms.uO.value.set(origin.x, origin.z); gm.uniforms.uBoat.value.set(x, z); gm.uniforms.uDir.value.set(-Math.sin(md), Math.cos(md)); gm.uniforms.uRun.value = run; gm.uniforms.uClear.value = length * .7;
    },
    dispose() { scene.remove(root); base.dispose(); geo.dispose(); mat.dispose(); gm.dispose(); tex.dispose(); sheet.geometry.dispose(); },
  };
}
