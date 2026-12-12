/* A glossy vinyl-toy unicorn, built from scratch in three.js.
   The body is one smooth sculpted shape (a signed distance field polygonised with marching cubes);
   the mane and tail are tapered clay locks; the face details are placed on the surface by tracing the field.
   The model faces +x, stands on y = 0 and is about two units long with its tail. */
import * as THREE from './vendor/three.module.js';
import { MarchingCubes } from './vendor/MarchingCubes.js';
import { RoomEnvironment } from './vendor/RoomEnvironment.js';

const V = (x, y, z = 0) => new THREE.Vector3(x, y, z);

export const COLORS = {
  body: '#fff7f3', pink: '#ff5fb0', blush: '#ffa3c6', lilac: '#b384ff', yellow: '#ffd25e', blue: '#8fb0ff',
  softPink: '#ff8fcb', hoof: '#ff6fa8', gold: '#ffc94a', earIn: '#ffb6cf', ink: '#2a1d2e', heart: '#ff6fb5'
};

// ---------- the sculpted body
const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
const sdE = (p, c, r) => {   // ellipsoid (approximate distance)
  const x = (p.x - c.x) / r.x, y = (p.y - c.y) / r.y, z = (p.z - c.z) / r.z;
  const k0 = Math.hypot(x, y, z), k1 = Math.hypot(x / r.x, y / r.y, z / r.z);
  return k1 === 0 ? -Math.min(r.x, r.y, r.z) : k0 * (k0 - 1) / k1;
};
const sdCap = (p, a, b, r) => {
  const pa = p.clone().sub(a), ba = b.clone().sub(a);
  const h = Math.min(1, Math.max(0, pa.dot(ba) / ba.dot(ba)));
  return pa.sub(ba.multiplyScalar(h)).length() - r;
};
const P = {
  torso: [V(0, 0.64), V(0.48, 0.34, 0.33)], chest: [V(0.22, 0.68), V(0.31, 0.33, 0.31)], rump: [V(-0.25, 0.67), V(0.32, 0.33, 0.33)],
  neckA: V(0.22, 0.86), neckB: V(0.40, 1.20), head: [V(0.44, 1.42), V(0.41, 0.385, 0.39)], snout: [V(0.76, 1.26), V(0.27, 0.215, 0.265)],
  cheek: [V(0.56, 1.28), V(0.26, 0.22, 0.33)]
};
export function bodySDF(p) {
  let d = sdE(p, ...P.torso);
  d = smin(d, sdE(p, ...P.chest), 0.12);
  d = smin(d, sdE(p, ...P.rump), 0.12);
  d = smin(d, sdCap(p, P.neckA, P.neckB, 0.2), 0.14);
  let h = sdE(p, ...P.head);
  h = smin(h, sdE(p, ...P.cheek), 0.12);
  h = smin(h, sdE(p, ...P.snout), 0.16);
  return smin(d, h, 0.12);
}
const grad = p => {
  const e = 0.002, f = bodySDF;
  return V(f(V(p.x + e, p.y, p.z)) - f(V(p.x - e, p.y, p.z)), f(V(p.x, p.y + e, p.z)) - f(V(p.x, p.y - e, p.z)), f(V(p.x, p.y, p.z + e)) - f(V(p.x, p.y, p.z - e))).normalize();
};
// march from a point inside along a direction to the surface
function surfaceFrom(o, dir) {
  const d = dir.clone().normalize(); let t = 0;
  for (let i = 0; i < 200; i++) { const p = o.clone().addScaledVector(d, t); const s = bodySDF(p); if (s > 0) { // bisect back
      let a = t - 0.01, b = t; for (let j = 0; j < 30; j++) { const m = (a + b) / 2; bodySDF(o.clone().addScaledVector(d, m)) > 0 ? b = m : a = m; }
      const q = o.clone().addScaledVector(d, b); return { p: q, n: grad(q) }; }
    t += 0.01; }
  return null;
}
const snap = (p) => { // pull a point near the surface onto it along the gradient
  let q = p.clone(); for (let i = 0; i < 8; i++) { const s = bodySDF(q); q.addScaledVector(grad(q), -s); } return q;
};

function bodyMesh(mat) {
  const RES = 96, C = V(0.12, 1.0), E = 1.18;
  const mc = new MarchingCubes(RES, mat, false, false, 200000);
  mc.isolation = 0;
  const p = V(0, 0);
  for (let z = 0; z < RES; z++) for (let y = 0; y < RES; y++) for (let x = 0; x < RES; x++) {
    p.set(C.x + (x / (RES - 1) * 2 - 1) * E, C.y + (y / (RES - 1) * 2 - 1) * E, (z / (RES - 1) * 2 - 1) * E);
    mc.field[x + y * RES + z * RES * RES] = -bodySDF(p) * 40;
  }
  mc.update();
  // MarchingCubes maps the grid onto -1..1, a little inside the edge cells
  mc.position.copy(C); mc.scale.setScalar(E);
  return mc;
}

// ---------- tapered locks, ear, horn
function tube(points, r0, r1, mat, opt = {}) {
  const curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.5);
  const N = opt.seg || 64, R = opt.radial || 18, flat = opt.flat || 0.78;
  const fr = curve.computeFrenetFrames(N, false);
  const pos = [], nor = [], idx = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N, c = curve.getPointAt(t);
    let r = r0 + (r1 - r0) * t; r *= 1 + (opt.bulge ?? 0.25) * Math.sin(Math.PI * t);
    if (t > 0.86) r *= Math.sqrt(Math.max(0, 1 - ((t - 0.86) / 0.14) ** 2)) * 0.9 + 0.1 * (1 - (t - 0.86) / 0.14);   // a rounded tip
    if (opt.capStart && t < 0.08) r *= Math.sqrt(Math.max(0.02, 1 - ((0.08 - t) / 0.08) ** 2));
    const nn = fr.normals[i], bb = fr.binormals[i];
    for (let j = 0; j <= R; j++) {
      const a = j / R * Math.PI * 2, cs = Math.cos(a), sn = Math.sin(a) * flat;
      const n = nn.clone().multiplyScalar(cs).addScaledVector(bb, sn);
      pos.push(c.x + n.x * r, c.y + n.y * r, c.z + n.z * r);
      const m = nn.clone().multiplyScalar(cs * flat).addScaledVector(bb, Math.sin(a)).normalize(); nor.push(m.x, m.y, m.z);
    }
  }
  for (let i = 0; i < N; i++) for (let j = 0; j < R; j++) { const a = i * (R + 1) + j, b = a + R + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setIndex(idx);
  g.computeVertexNormals();
  return new THREE.Mesh(g, mat);
}
function hornMesh(mat) {   // a cone with a raised spiral ridge
  const H = 0.44, R0 = 0.1, g = new THREE.CylinderGeometry(0.004, R0, H, 64, 64, false);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), t = (y + H / 2) / H, a = Math.atan2(z, x), r = Math.hypot(x, z);
    if (r < 1e-4) continue;
    const ridge = 1 + 0.16 * Math.pow(0.5 + 0.5 * Math.sin(a + t * Math.PI * 2 * 3.6), 2.0) * (1 - t * 0.6);
    const rr = r * ridge * (t < 0.92 ? 1 : 1 - (t - 0.92) * 4);
    p.setXYZ(i, Math.cos(a) * rr, y + H / 2, Math.sin(a) * rr);
  }
  g.computeVertexNormals();
  return new THREE.Mesh(g, mat);
}
function heartShape(s) {
  const h = new THREE.Shape();
  h.moveTo(0, -0.5 * s);
  h.bezierCurveTo(-0.15 * s, -0.32 * s, -0.55 * s, -0.12 * s, -0.5 * s, 0.17 * s);
  h.bezierCurveTo(-0.46 * s, 0.42 * s, -0.12 * s, 0.48 * s, 0, 0.24 * s);
  h.bezierCurveTo(0.12 * s, 0.48 * s, 0.46 * s, 0.42 * s, 0.5 * s, 0.17 * s);
  h.bezierCurveTo(0.55 * s, -0.12 * s, 0.15 * s, -0.32 * s, 0, -0.5 * s);
  return h;
}
// put an object on the body surface, facing out along the normal (its +z), with "up" kept as close to +y as it can
function placeOn(obj, hit, lift = 0) {
  const n = hit.n, up = V(0, 1, 0), x = up.clone().cross(n).normalize(), y = n.clone().cross(x).normalize();
  obj.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, n));
  obj.position.copy(hit.p).addScaledVector(n, lift);
  return obj;
}

// ---------- the whole toy
export function buildUnicorn() {
  const vinyl = (c, o = {}) => new THREE.MeshPhysicalMaterial(Object.assign({ color: c, roughness: 0.42, clearcoat: 0.8, clearcoatRoughness: 0.22, sheen: 0.25, sheenColor: new THREE.Color('#ffffff') }, o));
  const M = {
    body: vinyl(COLORS.body, { roughness: 0.5 }),
    gold: new THREE.MeshPhysicalMaterial({ color: COLORS.gold, metalness: 0.35, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.15 }),
    hoof: vinyl(COLORS.hoof), earIn: vinyl(COLORS.earIn, { roughness: 0.6, clearcoat: 0.2 }),
    ink: new THREE.MeshStandardMaterial({ color: COLORS.ink, roughness: 0.5 }),
    blush: new THREE.MeshStandardMaterial({ color: COLORS.blush, roughness: 0.8, transparent: true, opacity: 0.75, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
    nose: vinyl('#ff9cc4'), heart: vinyl(COLORS.heart, { roughness: 0.3 }),
    hair: ['pink', 'lilac', 'yellow', 'blue', 'softPink'].reduce((o, k) => (o[k] = vinyl(COLORS[k], { roughness: 0.32, clearcoat: 1 }), o), {})
  };
  const rig = new THREE.Group();          // pitches and hops
  const body = new THREE.Group(); rig.add(body);
  body.add(bodyMesh(M.body));

  // legs: pivot at the hip, hoof at the bottom; the hoof bottom sits on y = 0 when the leg hangs straight
  const HIP_Y = 0.56, legs = {};
  for (const [k, x, z] of [['F1', 0.24, 0.17], ['F2', 0.24, -0.17], ['B1', -0.26, 0.17], ['B2', -0.26, -0.17]]) {
    const g = new THREE.Group(); g.position.set(x, HIP_Y, z);
    const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.125, 0.34, 8, 24), M.body); leg.position.y = -0.25; g.add(leg);
    const hoof = new THREE.Mesh(new THREE.CylinderGeometry(0.138, 0.145, 0.12, 40), M.hoof); hoof.position.y = -0.50; g.add(hoof);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.138, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2), M.hoof); cap.scale.y = 0.12; cap.position.y = -0.44; g.add(cap);
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.141, 0.011, 12, 48), M.gold); band.rotation.x = Math.PI / 2; band.position.y = -0.445; g.add(band);
    body.add(g); legs[k] = g;
  }

  // the head pieces live in their own group so they can nod about the top of the neck
  const head = new THREE.Group(); body.add(head);
  // ears
  for (const s of [1, -1]) {
    const ear = new THREE.Group(); ear.position.set(0.28, 1.74, 0.29 * s); ear.rotation.set(-0.55 * s, 0, -0.1);
    const o = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), M.body); o.scale.set(0.085, 0.17, 0.065); o.position.y = 0.1; ear.add(o);
    const i = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), M.earIn); i.scale.set(0.05, 0.12, 0.03); i.position.set(0.045, 0.1, 0); ear.add(i);
    head.add(ear);
  }
  // horn
  const horn = hornMesh(M.gold); horn.position.set(0.52, 1.72, 0); horn.rotation.z = -0.28; head.add(horn);
  // closed happy eyes with lashes
  const C = P.head[0];
  for (const s of [1, -1]) {
    const hit = surfaceFrom(C, V(0.62, 0.12, 0.62 * s));
    const n = hit.n, t = V(1, 0, 0).sub(n.clone().multiplyScalar(n.x)).normalize(), b = n.clone().cross(t).multiplyScalar(s).normalize();
    const pts = [];
    for (let i = 0; i <= 12; i++) { const u = i / 12 * 2 - 1; pts.push(snap(hit.p.clone().addScaledVector(t, u * 0.085).addScaledVector(b, 0.045 * (1 - u * u)))); }
    const lift = q => q.clone().addScaledVector(grad(q), 0.006);
    head.add(tube(pts.map(lift), 0.014, 0.012, M.ink, { bulge: 0, flat: 1, radial: 10, seg: 32, capStart: true }));
    for (let k = 0; k < 3; k++) {   // lashes at the outer (back) end
      const base = pts[1 + k], dir = b.clone().multiplyScalar(0.6).addScaledVector(t, -0.6 - k * 0.15).normalize();
      head.add(tube([lift(base), lift(base).addScaledVector(dir, 0.035), lift(base).addScaledVector(dir, 0.06).addScaledVector(n, 0.01)], 0.008, 0.003, M.ink, { bulge: 0, flat: 1, radial: 8, seg: 10 }));
    }
    // cheek
    const ch = surfaceFrom(C, V(0.55, -0.26, 0.62 * s));
    const blush = new THREE.Mesh(new THREE.CircleGeometry(0.085, 32), M.blush); blush.scale.set(1.15, 0.75, 1); head.add(placeOn(blush, ch, 0.004));
    // nostril
    const ns = surfaceFrom(P.snout[0], V(0.9, 0.22, 0.32 * s));
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.024, 20, 12), M.nose); nose.scale.z = 0.4; head.add(placeOn(nose, ns, 0.002));
    // smile
    const sm = surfaceFrom(P.snout[0], V(0.62, -0.42, 0.66 * s));
    const st = V(1, 0, 0).sub(sm.n.clone().multiplyScalar(sm.n.x)).normalize(), sb = sm.n.clone().cross(st).multiplyScalar(s).normalize();
    const sp = [];
    for (let i = 0; i <= 10; i++) { const u = i / 10 * 2 - 1; sp.push(lift(snap(sm.p.clone().addScaledVector(st, u * 0.07).addScaledVector(sb, -0.03 * (1 - u * u))))); }
    head.add(tube(sp, 0.009, 0.008, M.ink, { bulge: 0, flat: 1, radial: 8, seg: 24, capStart: true }));
  }
  // hearts on the hips
  for (const s of [1, -1]) {
    const hit = surfaceFrom(P.rump[0], V(-0.05, 0.12, s));
    const g = new THREE.ExtrudeGeometry(heartShape(0.17), { depth: 0.012, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 4, curveSegments: 24 });
    const m = new THREE.Mesh(g, M.heart); placeOn(m, hit, -0.006); body.add(m);
  }

  // ---------- mane: a sculpted cap that swoops over the brow, then locks falling down both sides of the neck
  const H = M.hair, mane = new THREE.Group(); head.add(mane);
  const lock = (mat, pts, r0, r1, o) => mane.add(tube(pts.map(a => V(...a)), r0, r1, mat, o));
  // crown and forelock, sweeping forward and curling to one side
  const F = { flat: 0.62, bulge: 0.35 };
  lock(H.pink,     [[0.14, 1.80, 0.00], [0.40, 1.90, 0.02], [0.64, 1.84, 0.10], [0.80, 1.66, 0.20], [0.76, 1.52, 0.28], [0.66, 1.54, 0.30]], 0.17, 0.07, F);
  lock(H.lilac,    [[0.12, 1.76, -0.12], [0.38, 1.87, -0.14], [0.62, 1.82, -0.06], [0.78, 1.66, 0.06], [0.74, 1.54, 0.14]], 0.15, 0.06, F);
  lock(H.yellow,   [[0.20, 1.80, 0.14], [0.44, 1.86, 0.20], [0.64, 1.76, 0.28], [0.68, 1.62, 0.34], [0.60, 1.54, 0.36]], 0.12, 0.05, F);
  lock(H.softPink, [[0.10, 1.72, -0.24], [0.36, 1.80, -0.28], [0.58, 1.74, -0.26], [0.68, 1.62, -0.22], [0.64, 1.52, -0.16]], 0.13, 0.05, F);
  // down the neck, each side, ending in curls that flip outward
  const side = [['lilac', 0.30, 0.0], ['yellow', 0.24, 0.06], ['blue', 0.14, 0.12], ['pink', 0.04, 0.17]];
  for (const s of [1, -1]) side.forEach(([c, zz, dx], i) => {
    const z = zz * s, x0 = 0.24 - dx, out = 0.1 * s;
    lock(H[c], [[x0 + 0.08, 1.82, z * 0.4], [x0 - 0.04, 1.66, z * 0.85], [x0 - 0.12, 1.40, z], [x0 - 0.16, 1.14, z + out * 0.4], [x0 - 0.08, 0.98, z + out], [x0 + 0.02, 1.02, z + out * 1.3]], 0.15, 0.07, { flat: 0.6, bulge: 0.4 });
  });
  // a ridge of locks along the crest so the back view is covered
  for (let i = 0; i < 5; i++) { const z = [0, 0.09, -0.09, 0.05, -0.05][i], d = [0, 0.03, 0.03, 0.1, 0.1][i];
    lock([H.pink, H.softPink, H.pink, H.lilac, H.softPink][i], [[0.30 - d, 1.86 - d * 0.5, z * 0.5], [0.06 - d, 1.72 - d, z], [-0.10 - d * 0.5, 1.44 - d, z * 1.1], [-0.12 - d * 0.5, 1.12 - d, z * 1.2], [-0.04, 0.98 - d, z * 1.3]], 0.17, 0.09, { bulge: 0.3, flat: 0.7 }); }

  // ---------- tail: thick locks that arc out from the rump, fall and curl under
  const tail = new THREE.Group(); tail.position.set(-0.46, 0.86, 0); body.add(tail);
  const tl = (mat, pts, r0, r1) => tail.add(tube(pts.map(a => V(...a)), r0, r1, mat, { bulge: 0.4 }));
  [['pink', 0.0, 0], ['lilac', -0.1, 1], ['yellow', 0.1, 2], ['blue', -0.04, 3], ['softPink', 0.06, 4]].forEach(([c, z, i]) => {
    const k = i * 0.03;
    tl(H[c], [[0.04, 0, z * 0.5], [-0.18, 0.12 - k, z], [-0.38, 0.02 - k, z * 1.2], [-0.44, -0.24 - k, z * 1.3], [-0.34, -0.46 - k * 0.5, z * 1.2], [-0.20, -0.50, z], [-0.18, -0.40, z * 0.8]], 0.17 - i * 0.012, 0.08);
  });

  return { rig, body, head, legs, tail, materials: M };
}

// pose: { run 0/1, ph phase, tuck 0/1 }
export function pose(u, o) {
  const run = o.run || 0, ph = o.ph || 0, tuck = o.tuck || 0, s = Math.sin(ph), sw = 0.6 * run;
  u.legs.F1.rotation.z = sw * s + tuck * 1.0;
  u.legs.F2.rotation.z = sw * Math.sin(ph + 0.45) + tuck * 0.85;
  u.legs.B1.rotation.z = -sw * Math.sin(ph + 0.25) - tuck * 1.0;
  u.legs.B2.rotation.z = -sw * Math.sin(ph + 0.7) - tuck * 0.85;
  // legs swing about the hip, so lift the body a little when they spread to keep a hoof on the ground
  const spread = Math.max(...Object.values(u.legs).map(g => Math.abs(g.rotation.z)));
  const hop = run * 0.08 * Math.abs(s) + (1 - Math.cos(spread)) * 0.56 * (1 - tuck);
  u.rig.position.y = hop;
  const pitch = run * 0.07 * Math.sin(ph + 1.2) - tuck * 0.1;
  // rotate a group by angle a about the point (cx, cy) of its parent
  const about = (g, a, cx, cy) => { g.rotation.z = a; g.position.set(cx - (cx * Math.cos(a) - cy * Math.sin(a)), cy - (cx * Math.sin(a) + cy * Math.cos(a)), 0); };
  about(u.body, pitch, 0, 0.7);                                                          // the body pitches about its middle
  about(u.head, run * 0.05 * Math.sin(ph * 2 + 0.8) + tuck * 0.1, 0.30, 1.12);         // the head nods about the top of the neck
  u.tail.rotation.z = run * 0.12 * Math.sin(ph - 0.6) + tuck * 0.35;
  u.tail.rotation.x = run * 0.08 * Math.sin(ph * 0.5);
}

export function makeRenderer(size) {
  const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true, premultipliedAlpha: false });
  r.setPixelRatio(1); r.setSize(size, size, false); r.setClearColor(0x000000, 0);
  r.outputColorSpace = THREE.SRGBColorSpace; r.toneMapping = THREE.NeutralToneMapping; r.toneMappingExposure = 1.0;
  return r;
}
export function makeScene(renderer) {
  const scene = new THREE.Scene();
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.75;
  // lights are symmetric left to right, so any frame can be mirrored for the other side
  const key = new THREE.DirectionalLight('#fff3ea', 1.6); key.position.set(0, 6, 4); scene.add(key);
  const rim = new THREE.DirectionalLight('#f0ecff', 0.8); rim.position.set(0, 3, -5); scene.add(rim);
  scene.add(new THREE.HemisphereLight('#ffffff', '#e8d6e8', 0.7));
  return scene;
}
// the site's camera: 0.40 rad above the horizon, five units out, the same lens as the old renderer
export function makeCamera() {
  const cam = new THREE.PerspectiveCamera(2 * Math.atan(1 / 3.25) * 180 / Math.PI, 1, 0.1, 50);
  const ta = V(0, 1.0), el = 0.40;
  cam.position.set(0, ta.y + 5 * Math.sin(el), 5 * Math.cos(el)); cam.lookAt(ta);
  return cam;
}
export { THREE };
