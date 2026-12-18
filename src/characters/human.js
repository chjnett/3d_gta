// A person: one skinned mesh of rounded parts bound rigidly to a 17-bone skeleton, shaded with vertex colours
// (skin, shirt, trousers, shoes, hair). One draw per person. Animated procedurally: the gait cycle advances with
// distance travelled, so planted feet don't slide; arms counter-swing; runs lean and pump; jumps tuck.
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { attribute, texture, uv } from 'three/tsl';
import { loadM01, hasM01, attachM01 } from './m01.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Rng } from '../lib/core.js';

const SKIN = [0xf1c7a5, 0xd9a47c, 0xb57a55, 0x8d5a3b, 0x5e3a25, 0xe8b590, 0xc99a6e, 0x70462c];
const SHIRT = [0xe9e6df, 0x2a2d33, 0x9b2b2b, 0x2c4f7c, 0x3d6b45, 0xd6a640, 0x6b4c8a, 0xd86f3c, 0x8fb7c9, 0xf0f0ea,
  0xe58fae, 0x4fa3a0, 0xf2d24b, 0x7c8a3a, 0xa33a5c, 0x1f5f8b, 0xcfc4b0, 0x58595e];
const PANTS = [0x2b3442, 0x1d1f23, 0x5a5048, 0x3e4b5c, 0x7a6b55, 0x23314a, 0xb8ad94, 0x6c7f95, 0x8a8f78, 0xd8d2c2];
const HAIR = [0x1b1410, 0x3a2716, 0x6b4a2a, 0x9a7a4a, 0x2a2a2a, 0xb9b2a5, 0xc9a35e, 0x7a2e1c, 0x101010];
const SHOES = [0x1a1a1a, 0xf0f0f0, 0x5a3a22, 0x2c3e66, 0xb23a2e, 0x8c8c8c];
const SUIT = [0x1c1e24, 0x2c3340, 0x3a3a3e, 0x4a4136, 0x1f2a3d];
const ACCENT = [0xe0408a, 0xf08a24, 0x3b5bb8, 0xffffff, 0x1d1d1d, 0xd2352b, 0x41b36b, 0xf2d24b];

const BONES = ['root', 'hips', 'spine', 'chest', 'neck', 'head', 'shoulderL', 'armL', 'foreL', 'handL', 'shoulderR', 'armR', 'foreR', 'handR', 'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR'];
const B = Object.fromEntries(BONES.map((n, i) => [n, i]));

function part(geometry, bone, hex, rough = 0.78, metal = 0) {
  geometry = geometry.index ? geometry.toNonIndexed() : geometry;
  geometry.deleteAttribute('uv');
  const n = geometry.attributes.position.count;
  const c = new THREE.Color(hex);
  const col = new Float32Array(n * 3), si = new Uint16Array(n * 4), sw = new Float32Array(n * 4), surf = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { col.set([c.r, c.g, c.b], i * 3); si[i * 4] = bone; sw[i * 4] = 1; surf[i * 2] = rough; surf[i * 2 + 1] = metal; }
  geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geometry.setAttribute('aSurf', new THREE.BufferAttribute(surf, 2));
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  return geometry;
}
const capsule = (r, len, at, rx = 0) => {
  const g = new THREE.CapsuleGeometry(r, Math.max(0.001, len - 2 * r), 4, 10);
  if (rx) g.rotateX(rx);
  g.translate(at[0], at[1], at[2]);
  return g;
};
const rbox = (w, h, d, at) => {
  const g = new THREE.CapsuleGeometry(Math.min(w, d) / 2, Math.max(0.001, h - Math.min(w, d)), 4, 10);
  g.scale(w / Math.min(w, d), 1, d / Math.min(w, d));
  g.translate(at[0], at[1], at[2]);
  return g;
};

let sharedMaterial = null;
function material() {
  if (!sharedMaterial) {
    // roughness and metalness per vertex: matte cotton and denim, glossy leather, gold and zips
    sharedMaterial = new THREE.MeshStandardNodeMaterial({ vertexColors: true });
    const surf = attribute('aSurf', 'vec2');
    sharedMaterial.roughnessNode = surf.x;
    sharedMaterial.metalnessNode = surf.y;
  }
  return sharedMaterial;
}

// ------------------------------------------------------------------------------------------------ the Blender hero
// The protagonist can come from tools/blender/hero.py (a GLB in the bind pose). Its objects are named
// "<group>__<part>"; the group says which bones may move a vertex, and the weights come from the distance to
// each bone's segment, so joints bend smoothly on this file's own skeleton and its procedural animation.
const JOINTS = {
  hips: [0, 0.96, 0], spine: [0, 1.08, 0], chest: [0, 1.3, 0], neck: [0, 1.5, 0], head: [0, 1.6, 0],
  shoulderL: [0.19, 1.45, 0], armL: [0.21, 1.44, 0], foreL: [0.23, 1.15, 0], handL: [0.24, 0.89, 0],
  shoulderR: [-0.19, 1.45, 0], armR: [-0.21, 1.44, 0], foreR: [-0.23, 1.15, 0], handR: [-0.24, 0.89, 0],
  thighL: [0.1, 0.93, 0], shinL: [0.1, 0.5, 0], footL: [0.1, 0.08, 0],
  thighR: [-0.1, 0.93, 0], shinR: [-0.1, 0.5, 0], footR: [-0.1, 0.08, 0],
};
const TAIL = {
  hips: JOINTS.spine, spine: JOINTS.chest, chest: JOINTS.neck, neck: JOINTS.head, head: [0, 1.82, 0],
  shoulderL: JOINTS.armL, armL: JOINTS.foreL, foreL: JOINTS.handL, handL: [0.245, 0.76, 0.01],
  shoulderR: JOINTS.armR, armR: JOINTS.foreR, foreR: JOINTS.handR, handR: [-0.245, 0.76, 0.01],
  thighL: JOINTS.shinL, shinL: JOINTS.footL, footL: [0.1, 0.03, 0.17],
  thighR: JOINTS.shinR, shinR: JOINTS.footR, footR: [-0.1, 0.03, 0.17],
};
const GROUP_BONES = {
  head: ['head', 'neck'], neck: ['neck', 'head', 'chest'],
  torso: ['hips', 'spine', 'chest', 'neck', 'shoulderL', 'shoulderR'],
  armL: ['chest', 'armL', 'foreL', 'handL'], armR: ['chest', 'armR', 'foreR', 'handR'],
  handL: ['foreL', 'handL'], handR: ['foreR', 'handR'],
  legs: ['hips', 'thighL', 'thighR', 'shinL', 'shinR'], legsL: ['hips', 'thighL', 'shinL', 'footL'], legsR: ['hips', 'thighR', 'shinR', 'footR'],
  feetL: ['shinL', 'footL'], feetR: ['shinR', 'footR'],
};
const segDist = (p, a, b) => {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby + (p[2] - a[2]) * abz) / (abx * abx + aby * aby + abz * abz)));
  return Math.hypot(p[0] - a[0] - abx * t, p[1] - a[1] - aby * t, p[2] - a[2] - abz * t);
};
function skinByDistance(g, group) {
  const names = GROUP_BONES[group] ?? GROUP_BONES.torso;
  const pos = g.attributes.position, n = pos.count;
  const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4), p = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    p[0] = pos.getX(i); p[1] = pos.getY(i); p[2] = pos.getZ(i);
    const cand = [];
    for (const name of names) {
      if (name.endsWith('L') && p[0] < -0.03) continue;
      if (name.endsWith('R') && p[0] > 0.03) continue;
      const d = segDist(p, JOINTS[name], TAIL[name]);
      cand.push([B[name], 1 / (d * d + 2e-4) ** 2]);
    }
    cand.sort((a, b) => b[1] - a[1]);
    const top = cand.slice(0, 4), sum = top.reduce((a, c) => a + c[1], 0);
    top.forEach(([b, w], k) => { si[i * 4 + k] = b; sw[i * 4 + k] = w / sum; });
  }
  g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
}

// Garments the game recolours per person. tools/blender/people.py names a material after its class ("top",
// "outer", ...) or "<class>_dark" for a darker part of the same garment; those take the person's colour, scaled
// by how far the part was from the class colour, so seams and pockets stay darker. Everything else keeps its own.
const TINT = {
  top: [0xe9e6df, 0x2a2d33, 0x9b2b2b, 0x2c4f7c, 0x3d6b45, 0xd6a640, 0x8fb7c9, 0xe58fae, 0x58595e, 0xcfc4b0],
  outer: [0x1d1d21, 0x3a3a3e, 0x2c3a52, 0x5a4a3a, 0x7a2a22, 0x2f4a3a, 0xa88a64, 0x2c4f7c, 0x6b6e73, 0xe2ddd2],
  bottom: [0x2b3442, 0x1d1f23, 0x5a5048, 0x3e4b5c, 0xb8ad94, 0x6c7f95, 0x23314a, 0x7a6b55],
  shoes: [0x1a1a1a, 0xf0f0f0, 0x5a3a22, 0x2c3e66, 0x8c8c8c, 0xb23a2e],
  bag: [0x1d1d1d, 0x2c4f7c, 0x9b2b2b, 0x5a3a22, 0x3d6b45, 0xe8d9a8],
  hat: [0x1d1d1d, 0xb23a2e, 0x2c4f7c, 0xf0f0ea, 0x3d6b45],
  accent: [0x7a1c22, 0x1f2a4a, 0x2a2a2a, 0x6b5a2a, 0x3b5bb8],
};
const TINT_NAMES = Object.keys(TINT);

/** A Blender character as one geometry in the bind pose, skinned to this file's skeleton, coloured per vertex. */
function parseCharacter(gltf, printPart = null) {
  gltf.scene.updateMatrixWorld(true);
  const body = [], print = [], refs = {};
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    const name = o.name.includes('__') ? o.name : o.parent?.name ?? '';
    const group = name.split('__')[0];
    const isTee = printPart && name.endsWith(printPart);
    const g = o.geometry.clone().applyMatrix4(o.matrixWorld);
    const vc = g.attributes.color; // COLOR_0 from Blender (linear, rgb or rgba): feathered fade/beard edges
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', ...(isTee ? ['uv'] : [])].includes(k)) g.deleteAttribute(k);
    const m = o.material, n = g.attributes.position.count;
    const [cls, shade] = (m.name ?? '').split('_');
    const ci = shade === undefined || shade === 'dark' ? TINT_NAMES.indexOf(cls) + 1 : 0;
    if (ci && shade === undefined) refs[ci] = m.color.clone();
    const col = new Float32Array(n * 3), surf = new Float32Array(n * 2), tint = new Float32Array(n).fill(ci);
    for (let i = 0; i < n; i++) {
      const f = vc ? [vc.getX(i), vc.getY(i), vc.getZ(i)] : [1, 1, 1];
      col.set([m.color.r * f[0], m.color.g * f[1], m.color.b * f[2]], i * 3); surf.set([m.roughness ?? 0.8, m.metalness ?? 0], i * 2); }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSurf', new THREE.BufferAttribute(surf, 2));
    if (!isTee) g.setAttribute('aTint', new THREE.BufferAttribute(tint, 1));
    skinByDistance(g, group);
    (isTee ? print : body).push(g);
  });
  const merge = (list) => {
    const indexed = list.map((g) => (g.index ? g : g.setIndex([...Array(g.attributes.position.count).keys()])));
    const out = mergeGeometries(indexed);
    out.computeBoundingSphere();
    out.boundingSphere.radius = 1.4;
    return out;
  };
  const merged = merge(body);
  const tint = merged.attributes.aTint.array;
  merged.deleteAttribute('aTint');
  return { body: merged, print: print.length ? merge(print) : null, tint, refs };
}

let HERO_ASSET = null;
/**
 * Load the Blender heroes (once, before the player is made): PLAYER_M01 (player_m01.glb, next to `url`) is the
 * player; the older bomber hero at `url` stays as its fallback and is used with ?hero=bomber. If both fail the
 * built-in hero is used.
 */
export async function loadHeroModel(url) {
  const m01 = url.replace(/[^/]*$/, 'player_m01.glb');
  await Promise.all([
    hasM01() ? null : loadM01(m01),
    (async () => {
      try {
        HERO_ASSET = parseCharacter(await new GLTFLoader().loadAsync(url), '__tee');
      } catch (e) {
        console.warn('hero model not loaded, using the built-in one', e);
      }
    })(),
  ]);
  return HERO_ASSET;
}
const heroParam = () => (typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('hero'));

// ------------------------------------------------------------------------------------------------ Blender people
// Police officers and passers-by from tools/blender/people.py. Each outfit comes in a few colourways, built once
// and shared by everyone who wears it (their geometry is never freed). The district tilts who is about.
const PEOPLE = {};
const PEOPLE_SCALE = { woman_coat: 0.95, woman_casual: 0.94, elder: 0.97 };
const PEOPLE_MIX = {
  //            office student elder woman_coat woman_casual
  default:     [16, 20, 12, 18, 22],
  downtown:    [36, 14, 6, 24, 20],
  midtown:     [24, 20, 10, 20, 26],
  residential: [8, 20, 22, 16, 26],
  beach:       [4, 26, 10, 12, 40],
  industrial:  [20, 18, 24, 14, 14],
  oldtown:     [12, 16, 26, 22, 18],
};
const PEOPLE_NAMES = ['office', 'student', 'elder', 'woman_coat', 'woman_casual'];
const COLOURWAYS = 8;

/** Load the people (once, before anyone is made). Those that fail fall back to the built-in passers-by. */
export async function loadPeopleModels(dir) {
  const loader = new GLTFLoader();
  await Promise.all(['police', ...PEOPLE_NAMES].map(async (name) => {
    try {
      PEOPLE[name] = { name, ...parseCharacter(await loader.loadAsync(`${dir}${name}.glb`)), outfits: new Map(), scale: PEOPLE_SCALE[name] ?? 1 };
    } catch (e) {
      console.warn(`person model ${name} not loaded`, e);
    }
  }));
  return Object.keys(PEOPLE);
}

/** One colourway of a person's outfit: the shared geometry with its own vertex colours. Colourway 0 is as modelled. */
function outfit(person, k) {
  let g = person.outfits.get(k);
  if (g) return g;
  const base = person.body;
  g = new THREE.BufferGeometry();
  for (const [key, attr] of Object.entries(base.attributes)) g.setAttribute(key, attr);
  g.setIndex(base.index);
  g.boundingSphere = base.boundingSphere;
  if (k > 0) {
    const rng = new Rng(k * 7477 + person.name.length * 131);
    const scale = TINT_NAMES.map((name, i) => {
      const ref = person.refs[i + 1];
      if (!ref) return null;
      const c = new THREE.Color(rng.pick(TINT[name]));
      return [c.r / Math.max(ref.r, 1e-3), c.g / Math.max(ref.g, 1e-3), c.b / Math.max(ref.b, 1e-3)];
    });
    const col = base.attributes.color.array.slice();
    for (let i = 0; i < person.tint.length; i++) {
      const s = person.tint[i] && scale[person.tint[i] - 1];
      if (!s) continue;
      for (let j = 0; j < 3; j++) col[i * 3 + j] = Math.min(1, col[i * 3 + j] * s[j]);
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  g.dispose = () => {};   // shared by everyone in this outfit: a person leaving the street must not free it
  person.outfits.set(k, g);
  return g;
}

/** The Blender person for a passer-by in this district (or an officer), or null for the built-in one. */
function pickPerson(rng, district, kind) {
  if (kind === 'police') return PEOPLE.police ? { person: PEOPLE.police, geometry: outfit(PEOPLE.police, 0) } : null;
  const w = PEOPLE_MIX[district] ?? PEOPLE_MIX.default;
  const avail = PEOPLE_NAMES.map((n, i) => (PEOPLE[n] ? w[i] : 0));
  if (!avail.some((x) => x > 0)) return null;
  const person = PEOPLE[PEOPLE_NAMES[weighted(rng, avail)]];
  return { person, geometry: outfit(person, rng.int(0, COLOURWAYS - 1)) };
}

let printMaterial = null;
/** The tee's front print: a title, a crest and "CITY OF OUTLAWS", on white. */
function teeMaterial() {
  if (printMaterial) return printMaterial;
  const c = document.createElement('canvas');
  c.width = 512; c.height = 512;
  const x = c.getContext('2d');
  x.fillStyle = '#f2f1ec'; x.fillRect(0, 0, 512, 512);
  const font = "'Arial Black', 'Helvetica Neue', Arial, sans-serif";
  const grad = x.createLinearGradient(0, 30, 0, 120);
  grad.addColorStop(0, '#ff3d8b'); grad.addColorStop(1, '#ff9a1f');
  x.fillStyle = grad; x.font = `900 86px ${font}`; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText('SEOUL', 256, 78);
  // the crest: a blue shield, a red-orange beast curled inside, palm leaves behind
  x.fillStyle = '#2f5fbf';
  x.beginPath(); x.moveTo(150, 140); x.lineTo(362, 140); x.lineTo(350, 300); x.quadraticCurveTo(256, 380, 162, 300); x.closePath(); x.fill();
  x.fillStyle = '#1f8a6a';
  for (let k = 0; k < 6; k++) { x.save(); x.translate(256, 250); x.rotate(-1.2 + k * 0.48); x.beginPath(); x.ellipse(0, -70, 16, 62, 0, 0, Math.PI * 2); x.fill(); x.restore(); }
  x.fillStyle = '#e0342f';
  x.beginPath(); x.ellipse(256, 240, 62, 50, 0, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#ff8a1f';
  for (const s of [-1, 1]) { x.beginPath(); x.ellipse(256 + s * 70, 200, 26, 14, s * 0.7, 0, Math.PI * 2); x.fill(); x.beginPath(); x.moveTo(256 + s * 40, 268); x.lineTo(256 + s * 96, 300); x.lineTo(256 + s * 52, 282); x.fill(); }
  x.fillStyle = '#ffd34a'; x.beginPath(); x.arc(256, 232, 18, 0, Math.PI * 2); x.fill();
  x.fillStyle = '#1b1b1b'; x.font = `900 40px ${font}`;
  x.fillText('CITY OF', 256, 376);
  const g2 = x.createLinearGradient(0, 400, 0, 470);
  g2.addColorStop(0, '#ffb21f'); g2.addColorStop(1, '#e8462a');
  x.fillStyle = g2; x.font = `900 70px ${font}`;
  x.fillText('OUTLAWS', 256, 432);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = false;
  t.anisotropy = 4;
  printMaterial = new THREE.MeshStandardNodeMaterial();
  printMaterial.colorNode = texture(t, uv()).rgb;
  printMaterial.roughnessNode = attribute('aSurf', 'vec2').x;
  return printMaterial;
}

/**
 * Build a person. The seed picks who and their colours; `hero: true` is the protagonist from the character sheet,
 * `kind: 'police'` an officer. Returns { mesh, bones, animate(dt, state), dressed } — dressed when the person came
 * from Blender with their own outfit (an officer's uniform included).
 */
export function createHuman(seed = 1, { scale = 1, hero = false, district = null, kind = null } = {}) {
  const rng = new Rng(seed * 7919 + 13);

  // bind-pose joint positions (metres, feet at 0, facing +z, arms hanging)
  const J = {
    root: [0, 0, 0], hips: [0, 0.96, 0], spine: [0, 1.08, 0], chest: [0, 1.3, 0], neck: [0, 1.5, 0], head: [0, 1.6, 0],
    shoulderL: [0.19, 1.45, 0], armL: [0.21, 1.44, 0], foreL: [0.23, 1.15, 0], handL: [0.24, 0.89, 0],
    shoulderR: [-0.19, 1.45, 0], armR: [-0.21, 1.44, 0], foreR: [-0.23, 1.15, 0], handR: [-0.24, 0.89, 0],
    thighL: [0.1, 0.93, 0], shinL: [0.1, 0.5, 0], footL: [0.1, 0.08, 0],
    thighR: [-0.1, 0.93, 0], shinR: [-0.1, 0.5, 0], footR: [-0.1, 0.08, 0],
  };
  const parent = {
    hips: 'root', spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck',
    shoulderL: 'chest', armL: 'shoulderL', foreL: 'armL', handL: 'foreL',
    shoulderR: 'chest', armR: 'shoulderR', foreR: 'armR', handR: 'foreR',
    thighL: 'hips', shinL: 'thighL', footL: 'shinL', thighR: 'hips', shinR: 'thighR', footR: 'shinR',
  };
  const bones = {};
  for (const name of BONES) {
    const b = new THREE.Bone();
    b.name = name;
    const p = J[name], q = parent[name] ? J[parent[name]] : [0, 0, 0];
    b.position.set(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    bones[name] = b;
    if (parent[name]) bones[parent[name]].add(b);
  }

  const useM01 = hero && hasM01() && heroParam() !== 'bomber';
  const blender = hero && !useM01 && HERO_ASSET;
  const picked = !hero && pickPerson(rng, district, kind);
  let geometry;
  if (useM01) geometry = null;
  else if (blender) geometry = HERO_ASSET.body;
  else if (picked) geometry = picked.geometry;
  else {
    geometry = mergeGeometries(hero ? heroParts() : pedParts(rng, district));
    geometry.computeBoundingSphere();
    geometry.boundingSphere.radius = 1.4;
  }
  // PLAYER_M01 brings its own textured, skinned meshes: the game skeleton then lives in a plain group that
  // the game moves, and M01's skeleton follows it (characters/m01.js)
  const mesh = useM01 ? new THREE.Group() : new THREE.SkinnedMesh(geometry, material());
  mesh.add(bones.root);
  mesh.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(BONES.map((n) => bones[n]));
  if (!useM01) mesh.bind(skeleton);
  if (blender && HERO_ASSET.print) {
    const tee = new THREE.SkinnedMesh(HERO_ASSET.print, teeMaterial());
    tee.name = 'hero-tee';
    tee.castShadow = true;
    mesh.add(tee);
    tee.updateMatrixWorld(true);
    tee.bind(skeleton, mesh.bindMatrix);
  }
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = true;
  mesh.scale.setScalar(scale * (useM01 ? 1 : hero ? 1.02 : (picked ? picked.person.scale : 1) * (0.94 + rng.next() * 0.12)));

  const st = { phase: rng.next() * 6.28, blendRun: 0, air: 0, sit: 0, t: 0 };
  /**
   * @param speed   ground speed (m/s)
   * @param grounded on the ground
   * @param sit     0..1 seated (driving)
   */
  function animate(dt, { speed = 0, grounded = true, sit = 0, wave = 0 } = {}) {
    st.t += dt;
    const run = THREE.MathUtils.clamp((speed - 2.2) / 3.5, 0, 1);
    st.blendRun += (run - st.blendRun) * Math.min(1, dt * 6);
    st.air += ((grounded ? 0 : 1) - st.air) * Math.min(1, dt * 10);
    st.sit += (sit - st.sit) * Math.min(1, dt * 8);
    const r = st.blendRun;
    const A = 0.42 + r * 0.42;                            // thigh swing
    const stride = 1.45 + r * 1.15;                       // metres per full cycle (two steps)
    if (speed > 0.05) st.phase += (speed / stride) * Math.PI * 2 * dt;
    const moving = THREE.MathUtils.clamp(speed / 1.2, 0, 1);
    const ph = st.phase;
    const s = Math.sin(ph), c = Math.cos(ph);
    const idle = (1 - moving);
    const breathe = Math.sin(st.t * 1.6) * 0.012;

    const b = bones;
    b.thighL.rotation.x = -A * s * moving;
    b.thighR.rotation.x = A * s * moving;
    b.shinL.rotation.x = (0.15 + (0.55 + r * 0.9) * Math.max(0, c)) * moving;
    b.shinR.rotation.x = (0.15 + (0.55 + r * 0.9) * Math.max(0, -c)) * moving;
    b.footL.rotation.x = -b.shinL.rotation.x * 0.35 + b.thighL.rotation.x * -0.3;
    b.footR.rotation.x = -b.shinR.rotation.x * 0.35 + b.thighR.rotation.x * -0.3;
    const armA = (0.32 + r * 0.55) * moving;
    b.armL.rotation.x = armA * s;
    b.armR.rotation.x = -armA * s;
    b.armL.rotation.z = 0.08 + r * 0.1;
    b.armR.rotation.z = -0.08 - r * 0.1;
    b.foreL.rotation.x = -(0.18 + r * 1.2) * moving - idle * 0.08;
    b.foreR.rotation.x = -(0.18 + r * 1.2) * moving - idle * 0.08;
    b.spine.rotation.x = r * 0.22 * moving;
    b.chest.rotation.y = 0.12 * s * moving;
    b.hips.rotation.y = -0.08 * s * moving;
    b.chest.scale.setScalar(1 + breathe * idle);
    b.hips.position.y = 0.96 - (0.035 + r * 0.04) * Math.abs(c) * moving + 0.02 * moving;
    b.head.rotation.x = -r * 0.12;

    // in the air: knees up, arms out
    if (st.air > 0.01) {
      const a = st.air;
      b.thighL.rotation.x = THREE.MathUtils.lerp(b.thighL.rotation.x, -0.7, a);
      b.thighR.rotation.x = THREE.MathUtils.lerp(b.thighR.rotation.x, -0.2, a);
      b.shinL.rotation.x = THREE.MathUtils.lerp(b.shinL.rotation.x, 1.1, a);
      b.shinR.rotation.x = THREE.MathUtils.lerp(b.shinR.rotation.x, 0.6, a);
      b.armL.rotation.z = THREE.MathUtils.lerp(b.armL.rotation.z, 0.6, a);
      b.armR.rotation.z = THREE.MathUtils.lerp(b.armR.rotation.z, -0.6, a);
    }
    // seated
    if (st.sit > 0.01) {
      const a = st.sit;
      for (const n of ['thighL', 'thighR']) b[n].rotation.x = THREE.MathUtils.lerp(b[n].rotation.x, -1.45, a);
      for (const n of ['shinL', 'shinR']) b[n].rotation.x = THREE.MathUtils.lerp(b[n].rotation.x, 1.35, a);
      for (const n of ['armL', 'armR']) b[n].rotation.x = THREE.MathUtils.lerp(b[n].rotation.x, -0.9, a);
      b.hips.position.y = THREE.MathUtils.lerp(b.hips.position.y, 0.55, a);
    }
    if (wave) b.armR.rotation.z = -2.6;
  }
  animate(0, {});
  if (useM01) {
    const m01 = attachM01(mesh, bones, J);
    // sync() again after anything that poses the game bones after animate() (aiming, the gun pose)
    return { mesh, bones, animate: (dt, s) => { animate(dt, s); m01.update(); }, sync: m01.update, dressed: true, m01: true };
  }
  return { mesh, bones, animate, dressed: !!(blender || picked) };
}

// ------------------------------------------------------------------------------------------------ passers-by
// Built the way the protagonist is (smooth torsos, a real face) but drawn from a wardrobe: men and women, slim
// to heavy; tees, shirts, hoodies, open jackets, suits, tank tops, dresses; jeans, chinos, shorts, skirts;
// sneakers, boots, sandals; nine hair styles, beards, caps and sun hats, sunglasses, backpacks and shoulder bags.
// The district tilts the wardrobe: suits downtown, swimwear-ish at the beach, work wear by the docks.
const sphereG = (r, at, sc = [1, 1, 1], seg = [12, 8]) => new THREE.SphereGeometry(r, seg[0], seg[1]).scale(...sc).translate(...at);
const boxG = (w, h, d, at, rz = 0, rx = 0) => { const g = new THREE.BoxGeometry(w, h, d); if (rx) g.rotateX(rx); if (rz) g.rotateZ(rz); g.translate(...at); return g; };
const tubeG = (r0, r1, y0, y1, dz, z = 0, seg = 18) => { const g = new THREE.CylinderGeometry(r1, r0, y1 - y0, seg, 2); g.scale(1, 1, dz); g.translate(0, (y0 + y1) / 2, z); return g; };
const stripG = (wTop, wBot, yTop, yBot, zTop, zBot) => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-wTop / 2, yTop, zTop, wTop / 2, yTop, zTop, wBot / 2, yBot, zBot, -wBot / 2, yBot, zBot], 3));
  g.setIndex([0, 2, 1, 0, 3, 2]);
  g.computeVertexNormals();
  return g;
};

const WARDROBE = {
  //            tee long hoodie jacket suit tank dress polo
  default:     [26, 12, 12, 10, 6, 8, 10, 12],
  downtown:    [14, 14, 6, 12, 28, 4, 10, 12],
  midtown:     [24, 14, 12, 12, 8, 8, 10, 12],
  residential: [26, 10, 16, 8, 3, 14, 12, 12],
  beach:       [28, 4, 4, 4, 1, 34, 16, 9],
  industrial:  [24, 18, 18, 18, 2, 10, 2, 8],
  oldtown:     [22, 14, 10, 14, 8, 8, 14, 10],
};
const TOPS = ['tee', 'long', 'hoodie', 'jacket', 'suit', 'tank', 'dress', 'polo'];
const weighted = (rng, w) => { let t = rng.next() * w.reduce((a, b) => a + b, 0); for (let i = 0; i < w.length; i++) if ((t -= w[i]) <= 0) return i; return 0; };

function pedParts(rng, district) {
  const P = [];
  const add = (g, bone, hex, rough = 0.8, metal = 0) => P.push(part(g, bone, hex, rough, metal));
  const fem = rng.chance(0.5);
  const heavy = rng.chance(0.16), slim = !heavy && rng.chance(0.3);
  const w = (heavy ? 1.14 : slim ? 0.9 : 1) * (0.96 + rng.next() * 0.08);
  const skin = rng.pick(SKIN), hairCol = rng.chance(0.12) ? 0xb9b2a5 : rng.pick(HAIR);
  let top = TOPS[weighted(rng, WARDROBE[district] ?? WARDROBE.default)];
  if (top === 'dress' && !fem) top = 'tee';
  const shirt = rng.pick(SHIRT), accent = rng.pick(ACCENT);
  const suitCol = rng.pick(SUIT);
  const beach = district === 'beach';
  let bottom = top === 'suit' ? 'trousers' : top === 'dress' ? 'none'
    : rng.chance(beach ? 0.6 : 0.2) ? 'shorts' : fem && rng.chance(0.22) ? 'skirt' : rng.chance(0.5) ? 'jeans' : 'trousers';
  const pants = bottom === 'jeans' ? rng.pick([0x3e4b5c, 0x2b3442, 0x23314a, 0x6c7f95, 0x1d1f23]) : top === 'suit' ? suitCol : rng.pick(PANTS);
  const shoeKind = top === 'suit' ? 'dress' : beach && rng.chance(0.5) ? 'sandal' : rng.chance(0.2) ? 'boot' : 'sneaker';
  const shoeCol = shoeKind === 'dress' ? rng.pick([0x1a1a1a, 0x3a2416]) : rng.pick(SHOES);
  const S = (n) => B[n];

  // ---- torso: chest and waist tubes, hips; women narrower at the shoulders and waist, men broader
  const sh = (fem ? 0.165 : 0.19) * w, waist = (fem ? 0.135 : 0.158) * w, hip = (fem ? 0.172 : 0.158) * w;
  const upper = top === 'suit' || top === 'jacket' ? (top === 'suit' ? suitCol : rng.pick([0x1d1d21, 0x3b2a20, 0x2c3a52, 0x5a5a4a, 0x7a2a22])) : shirt;
  const inner = top === 'suit' ? rng.pick([0xf2f0ea, 0xcfe0f0, 0xf0e2e8]) : rng.pick([0xf0efea, 0x1d1d1d, 0x9b2b2b, 0x8fb7c9]);
  const torsoCol = top === 'jacket' || top === 'suit' ? upper : shirt;
  const r = top === 'hoodie' || top === 'jacket' || top === 'suit' ? 0.012 : 0;   // outer layers stand off the body
  add(tubeG(waist + 0.01 + r, sh + r, 1.24, 1.47, 0.62), S('chest'), torsoCol, top === 'jacket' ? 0.35 : 0.85, top === 'jacket' ? 0.06 : 0);
  add(tubeG(hip - 0.005 + r, waist + 0.01 + r, 1.0, 1.25, 0.64), S('spine'), top === 'dress' ? shirt : torsoCol, top === 'jacket' ? 0.35 : 0.85);
  add(sphereG(sh + 0.01 + r, [0, 1.462, 0], [1, 0.26, 0.62], [18, 6]), S('chest'), torsoCol, 0.85);   // shoulder line
  if (fem) add(sphereG(0.1 * w, [0, 1.37, sh * 0.62 - 0.06], [1.15, 0.62, 0.55], [16, 8]), S('chest'), torsoCol, 0.85);
  if (heavy) add(sphereG(0.14 * w, [0, 1.14, 0.02], [1.0, 0.9, 0.62], [16, 10]), S('spine'), torsoCol, 0.85);
  if (top === 'jacket' || top === 'suit') {
    // open front: the shirt shows down the middle, lapels either side; a tie with the suit
    add(stripG(0.14 * w, 0.08, 1.47, 1.245, sh * 0.62 + 0.012, waist * 0.64 + 0.016), S('chest'), inner, 0.85);
    add(stripG(0.08, 0.06, 1.25, 1.02, waist * 0.64 + 0.016, hip * 0.64 + 0.008), S('spine'), inner, 0.85);
    for (const sx of [-1, 1]) add(boxG(0.055, 0.19, 0.012, [sx * 0.078, 1.385, sh * 0.62 + 0.012], sx * 0.3, 0.05), S('chest'), upper, 0.5);
    if (top === 'suit' && rng.chance(0.7)) {
      const tie = rng.pick([0x7a1c22, 0x1f2a4a, 0x2a2a2a, 0x6b5a2a]);
      add(boxG(0.03, 0.03, 0.012, [0, 1.455, sh * 0.62 + 0.02]), S('chest'), tie, 0.6);
      add(boxG(0.036, 0.36, 0.008, [0, 1.27, sh * 0.6 + 0.018], 0, 0.04), S('chest'), tie, 0.6);
    }
    add(boxG(0.16, 0.05, 0.04, [0, 1.505, -0.07], 0, -0.3), S('chest'), upper, 0.6);   // collar
  }
  if (top === 'polo' || top === 'long' && rng.chance(0.5)) {   // a collar and a button placket
    for (const sx of [-1, 1]) add(boxG(0.07, 0.025, 0.05, [sx * 0.045, 1.5, 0.07], sx * 0.35, -0.5), S('chest'), top === 'polo' ? shirt : inner, 0.85);
    add(boxG(0.022, 0.1, 0.006, [0, 1.42, sh * 0.62 + 0.003]), S('chest'), shirt, 0.85);
  }
  if (top === 'hoodie') {
    add(new THREE.TorusGeometry(0.085, 0.04, 6, 16).scale(1.1, 1, 0.8).rotateX(Math.PI / 2 - 0.25).translate(0, 1.49, -0.06), S('chest'), shirt, 0.9);   // hood down
    add(boxG(0.2, 0.11, 0.02, [0, 1.13, waist * 0.64 + 0.012]), S('spine'), shirt, 0.9);                                                                  // kangaroo pocket
    for (const sx of [-1, 1]) add(boxG(0.008, 0.11, 0.008, [sx * 0.035, 1.4, sh * 0.62 + 0.014]), S('chest'), 0xf0f0ea, 0.8);                           // drawstrings
  }
  if ((top === 'tee' || top === 'tank') && rng.chance(0.55)) {   // a print
    add(boxG(0.09 + rng.next() * 0.05, 0.05 + rng.next() * 0.05, 0.004, [0, 1.36, sh * 0.62 + 0.002]), S('chest'), accent, 0.8);
  }
  if (top === 'tank') {   // the neckline and shoulders are skin
    add(stripG(0.12, 0.08, 1.475, 1.4, sh * 0.62 - 0.01, sh * 0.62 + 0.003), S('chest'), skin, 0.62);
  }
  if (top === 'dress') {   // a flared skirt from the waist
    const len = rng.chance(0.5) ? 0.42 : 0.62;
    add(tubeG(0.25 * w, hip + 0.01, 1.0 - len, 1.02, 0.8, 0, 20), S('hips'), shirt, 0.85);
    add(tubeG(hip + 0.012, hip + 0.012, 0.99, 1.02, 0.66), S('spine'), accent, 0.7);   // belt
  }
  // hips: trousers seat, or a skirt
  if (bottom === 'skirt') add(tubeG(0.21 * w, hip + 0.01, 0.62, 1.02, 0.78, 0, 18), S('hips'), pants, 0.85);
  else if (bottom !== 'none') add(rbox(0.31 * w * (fem ? 1.06 : 1), 0.2, 0.2 * w, [0, 0.95, 0]), S('hips'), pants, 0.88);
  else add(rbox(0.3 * w, 0.18, 0.19 * w, [0, 0.95, 0]), S('hips'), shirt, 0.88);
  if (bottom === 'jeans' || bottom === 'trousers') add(boxG(0.32 * w, 0.03, 0.205 * w, [0, 1.035, 0]), S('hips'), rng.pick([0x2a1c12, 0x111111, 0x5a3a22]), 0.4);   // belt

  // ---- head: skull, jaw, face
  add(sphereG(0.098, [0, 1.688, 0.006], [fem ? 0.86 : 0.9, 1.1, 0.98], [18, 12]), S('head'), skin, 0.62);
  const beard = !fem && rng.chance(0.3);
  add(rbox(fem ? 0.126 : 0.144, 0.078, 0.12, [0, 1.607, 0.02]), S('head'), beard ? hairCol : skin, beard ? 0.95 : 0.62);
  if (!fem && rng.chance(0.2)) add(boxG(0.06, 0.011, 0.016, [0, 1.628, 0.104]), S('head'), hairCol, 0.95);   // moustache
  add(boxG(0.036, 0.008, 0.008, [0, 1.612, 0.106]), S('head'), fem && rng.chance(0.5) ? 0xa83a4a : 0x8a5040, 0.5);
  add(rbox(0.026, 0.048, 0.034, [0, 1.662, 0.1]), S('head'), skin, 0.62);   // nose
  const shades = rng.chance(beach ? 0.45 : 0.18);
  for (const sx of [-1, 1]) {
    add(sphereG(0.021, [sx * 0.086, 1.674, 0], [0.42, 1, 0.72], [8, 6]), S('head'), skin, 0.62);
    if (!shades) {
      add(sphereG(0.011, [sx * 0.033, 1.693, 0.088], [1.35, 0.7, 0.5], [8, 6]), S('head'), 0xeee9e0, 0.3);
      add(sphereG(0.0062, [sx * 0.033, 1.693, 0.0935], [1, 1, 1], [6, 4]), S('head'), rng.chance(0.2) ? 0x3a6a8a : 0x1a110c, 0.2);
    } else add(boxG(0.045, 0.026, 0.012, [sx * 0.034, 1.693, 0.097]), S('head'), 0x0c0c0e, 0.1, 0.4);
    add(boxG(0.036, 0.006, 0.01, [sx * 0.035, 1.712, 0.094], sx * -0.12), S('head'), hairCol, 0.9);
  }
  if (shades) add(boxG(0.13, 0.008, 0.006, [0, 1.702, 0.098]), S('head'), 0x0c0c0e, 0.2, 0.6);

  // ---- hair
  const styles = fem ? ['long', 'long', 'ponytail', 'bun', 'bob', 'curly', 'short'] : ['short', 'short', 'buzz', 'swept', 'curly', 'bald', 'long'];
  const hair = rng.pick(styles);
  const cap = (open = 0.5, sc = [0.97, 1.1, 1.06]) => add(new THREE.SphereGeometry(0.104, 16, 8, 0, Math.PI * 2, 0, Math.PI * open).rotateX(-0.18).scale(...sc).translate(0, 1.7, -0.004), S('head'), hairCol, 0.85);
  if (hair === 'short') cap(0.52);
  if (hair === 'buzz') add(new THREE.SphereGeometry(0.1, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.47).rotateX(-0.2).scale(0.93, 1.06, 1.02).translate(0, 1.7, -0.004), S('head'), hairCol, 0.95);
  if (hair === 'swept') { cap(0.5); add(sphereG(0.084, [0, 1.772, -0.005], [0.88, 0.55, 1.14]), S('head'), hairCol, 0.75); add(sphereG(0.044, [0, 1.79, 0.05], [1.3, 0.6, 0.95]), S('head'), hairCol, 0.75); }
  if (hair === 'curly') { cap(0.55, [1.04, 1.14, 1.1]); for (let k = 0; k < 9; k++) { const a = (k / 9) * Math.PI * 2; add(sphereG(0.04, [Math.sin(a) * 0.075, 1.76 + (k % 2) * 0.02, Math.cos(a) * 0.07 - 0.01], [1, 1, 1], [8, 6]), S('head'), hairCol, 0.95); } }
  if (hair === 'long' || hair === 'bob') {
    cap(0.55, [1.0, 1.12, 1.08]);
    const len = hair === 'bob' ? 0.13 : fem ? 0.3 : 0.2;
    add(rbox(0.2, len, 0.07, [0, 1.7 - len / 2, -0.07]), S('head'), hairCol, 0.8);               // down the back
    for (const sx of [-1, 1]) add(rbox(0.04, len * 0.8, 0.09, [sx * 0.09, 1.7 - len * 0.38, -0.02]), S('head'), hairCol, 0.8);   // framing the face
  }
  if (hair === 'ponytail') { cap(0.55, [1.0, 1.12, 1.08]); add(sphereG(0.035, [0, 1.73, -0.1]), S('head'), hairCol, 0.8); add(capsule(0.03, 0.2, [0, 1.62, -0.125], 0.25), S('head'), hairCol, 0.8); }
  if (hair === 'bun') { cap(0.55, [1.0, 1.12, 1.08]); add(sphereG(0.048, [0, 1.8, -0.06]), S('head'), hairCol, 0.8); }
  // hats
  const hat = rng.chance(beach ? 0.4 : 0.18) ? (fem && rng.chance(0.5) ? 'sun' : 'cap') : null;
  if (hat === 'cap') {
    const c = rng.pick([0x1d1d1d, 0xb23a2e, 0x2c4f7c, 0xf0f0ea, 0x3d6b45, 0xd6a640]);
    add(new THREE.SphereGeometry(0.108, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.42).scale(0.98, 0.9, 1.06).translate(0, 1.725, -0.005), S('head'), c, 0.85);
    add(boxG(0.15, 0.01, 0.09, [0, 1.735, 0.12], 0, 0.12), S('head'), c, 0.85);
  }
  if (hat === 'sun') {
    const c = rng.pick([0xe8d9a8, 0xf0efea, 0x2a2a2a, 0xc9a37a]);
    add(new THREE.CylinderGeometry(0.2, 0.2, 0.012, 20).translate(0, 1.755, 0), S('head'), c, 0.9);
    add(new THREE.CylinderGeometry(0.085, 0.1, 0.09, 16).translate(0, 1.8, -0.005), S('head'), c, 0.9);
    add(new THREE.CylinderGeometry(0.101, 0.101, 0.02, 16).translate(0, 1.768, -0.005), S('head'), accent, 0.8);
  }
  // neck
  add(capsule(fem ? 0.048 : 0.056, 0.15, [0, 1.52, -0.005]), S('neck'), skin, 0.62);

  // ---- arms and legs
  const sleeve = top === 'tank' ? 'none' : top === 'tee' || top === 'polo' || top === 'dress' && rng.chance(0.6) ? 'short' : 'long';
  const sleeveCol = top === 'jacket' || top === 'suit' ? upper : shirt;
  for (const [s, side] of [['L', 1], ['R', -1]]) {
    add(sphereG(0.057 * w + r, [0.195 * side * (fem ? 0.93 : 1), 1.43, 0], [1.05, 0.9, 0.95]), S(`shoulder${s}`), sleeve === 'none' ? skin : sleeveCol, 0.85);
    const ax = 0.215 * side * (fem ? 0.94 : 1);
    if (sleeve !== 'short') add(capsule(0.05 * w + r, 0.32, [ax, 1.29, 0]), S(`arm${s}`), sleeve === 'none' ? skin : sleeveCol, 0.85);
    if (sleeve === 'short') add(capsule(0.056 * w + r, 0.14, [ax, 1.38, 0]), S(`arm${s}`), sleeveCol, 0.85);
    if (sleeve === 'short') add(capsule(0.049 * w, 0.28, [ax, 1.27, 0]), S(`arm${s}`), skin, 0.62);
    add(capsule(0.043 * w + (sleeve === 'long' ? r : 0), 0.29, [ax + 0.016 * side, 1.02, 0]), S(`fore${s}`), sleeve === 'long' ? sleeveCol : skin, 0.8);
    add(rbox(0.062, 0.078, 0.032, [ax + 0.023 * side, 0.845, 0]), S(`hand${s}`), skin, 0.62);
    add(rbox(0.058, 0.058, 0.026, [ax + 0.026 * side, 0.79, 0.006]), S(`hand${s}`), skin, 0.62);
    const lx = 0.097 * side * (fem ? 0.95 : 1);
    const legTop = bottom === 'none' || bottom === 'skirt' ? skin : pants;
    add(capsule(0.079 * w, 0.48, [lx, 0.72, 0]), S(`thigh${s}`), legTop, 0.88);
    if (bottom === 'shorts') add(capsule(0.083 * w, 0.26, [lx, 0.82, 0]), S(`thigh${s}`), pants, 0.88);
    const shinCol = bottom === 'jeans' || bottom === 'trousers' ? pants : skin;
    add(capsule(0.062 * w, 0.46, [lx, 0.3, 0]), S(`shin${s}`), shinCol, shinCol === skin ? 0.62 : 0.88);
    if (bottom === 'jeans' && rng.chance(0.3)) add(capsule(0.066 * w, 0.06, [lx, 0.14, 0]), S(`shin${s}`), pants, 0.9);   // turn-up
    // shoes
    if (shoeKind === 'sneaker') {
      add(rbox(0.1, 0.08, 0.26, [lx, 0.05, 0.045]), S(`foot${s}`), shoeCol, 0.7);
      add(rbox(0.108, 0.03, 0.272, [lx, 0.015, 0.046]), S(`foot${s}`), 0xf2f2f0, 0.8);
      add(boxG(0.03, 0.006, 0.07, [lx, 0.092, 0.09], 0, 0.4), S(`foot${s}`), 0xf2f2f0, 0.8);
    } else if (shoeKind === 'boot') {
      add(capsule(0.06, 0.17, [lx, 0.13, 0]), S(`foot${s}`), shoeCol, 0.5);
      add(rbox(0.105, 0.09, 0.26, [lx, 0.055, 0.045]), S(`foot${s}`), shoeCol, 0.5);
      add(rbox(0.112, 0.025, 0.27, [lx, 0.012, 0.046]), S(`foot${s}`), 0x2e2e30, 0.9);
    } else if (shoeKind === 'dress') {
      add(rbox(0.092, 0.07, 0.26, [lx, 0.04, 0.045]), S(`foot${s}`), shoeCol, 0.25);
    } else {
      add(rbox(0.088, 0.06, 0.24, [lx, 0.04, 0.045]), S(`foot${s}`), skin, 0.62);
      add(rbox(0.1, 0.018, 0.26, [lx, 0.008, 0.045]), S(`foot${s}`), shoeCol, 0.8);
      add(boxG(0.09, 0.012, 0.025, [lx, 0.07, 0.09]), S(`foot${s}`), shoeCol, 0.8);
    }
  }
  // ---- things people carry
  if (rng.chance(0.14) && top !== 'suit') {   // backpack
    const c = rng.pick([0x1d1d1d, 0x2c4f7c, 0x9b2b2b, 0x3d6b45, 0x5a5048]);
    add(rbox(0.28 * w, 0.36, 0.13, [0, 1.25, -0.17 * w]), S('chest'), c, 0.85);
    add(rbox(0.2 * w, 0.14, 0.05, [0, 1.16, -0.25 * w]), S('chest'), c, 0.85);
    for (const sx of [-1, 1]) add(boxG(0.035, 0.3, 0.012, [sx * 0.1, 1.32, sh * 0.6 + 0.01], 0, 0.08), S('chest'), c, 0.85);
  } else if (fem && rng.chance(0.3)) {   // shoulder bag at the hip, its strap across the chest
    const c = rng.pick([0x5a3a22, 0x1d1d1d, 0xb23a2e, 0xe8d9a8, 0x7a6b55]);
    add(rbox(0.06, 0.18, 0.24, [-0.2 * w, 1.0, 0]), S('chest'), c, 0.45);
    add(boxG(0.025, 0.56, 0.01, [0, 1.25, sh * 0.62 + 0.01], -0.62), S('chest'), c, 0.45);
  }
  if (rng.chance(0.25)) {   // a watch or a bracelet
    const g = new THREE.TorusGeometry(0.044, 0.009, 5, 14); g.rotateX(Math.PI / 2); g.translate(0.234 * (fem ? 0.94 : 1) + 0.016, 0.905, 0);
    add(g, S('foreL'), rng.pick([0xd9ab3e, 0xc4c8cf, 0x1d1d1d]), 0.25, 0.9);
  }
  return P;
}

// ------------------------------------------------------------------------------------------------ protagonist
// From the turnaround sheet: short undercut with a faded back and sides and a swept top; a trimmed beard and
// goatee; a gold chain; an open black leather biker jacket (lapels with studs, asymmetric zip, zipped chest and
// side pockets, epaulettes, a belted hem) over a white graphic tee; a gold watch; dark charcoal jeans with back
// pockets; black lace-up boots.
const HERO = {
  skin: 0xc28c60, beard: 0x4a3526, goatee: 0x24190f, hairTop: 0x17110d, fade: 0x4a382c, brow: 0x2a1c12,
  leather: 0x1d1d21, leatherDark: 0x111114, zip: 0xc4c8cf, gold: 0xd9ab3e,
  tee: 0xf0efea, jeans: 0x464a52, jeansDark: 0x34373d, boot: 0x17171a, sole: 0x2e2e30,
};
function heroParts() {
  const H = HERO, P = [];
  const add = (g, bone, hex, rough = 0.78, metal = 0) => P.push(part(g, bone, hex, rough, metal));
  const sphere = (r, at, sc = [1, 1, 1], seg = [14, 10]) => new THREE.SphereGeometry(r, seg[0], seg[1]).scale(...sc).translate(...at);
  const box = (w, h, d, at, rz = 0, rx = 0) => { const g = new THREE.BoxGeometry(w, h, d); if (rx) g.rotateX(rx); if (rz) g.rotateZ(rz); g.translate(...at); return g; };
  const leather = (g, bone) => add(g, bone, H.leather, 0.3, 0.08);
  const zip = (g, bone) => add(g, bone, H.zip, 0.25, 1);
  /** An elliptical tube from y0 (radius r0) to y1 (radius r1), depth `dz` of its width: a smooth torso. */
  const tube = (r0, r1, y0, y1, dz, z = 0, seg = 22) => {
    const g = new THREE.CylinderGeometry(r1, r0, y1 - y0, seg, 3);
    g.scale(1, 1, dz); g.translate(0, (y0 + y1) / 2, z);
    return g;
  };
  /** A flat quad strip on the front of the torso, between two widths, slightly ahead of the surface. */
  const strip = (wTop, wBot, yTop, yBot, zTop, zBot) => {
    const g = new THREE.BufferGeometry();
    const v = [-wTop / 2, yTop, zTop, wTop / 2, yTop, zTop, wBot / 2, yBot, zBot, -wBot / 2, yBot, zBot];
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    g.setIndex([0, 2, 1, 0, 3, 2]);
    g.computeVertexNormals();
    return g;
  };

  // ---- head: skull and jaw in skin, a beard along the jawline with a goatee, moustache, nose, ears, eyes
  add(sphere(0.098, [0, 1.688, 0.006], [0.9, 1.1, 0.98], [22, 16]), B.head, H.skin, 0.62);
  add(rbox(0.146, 0.08, 0.125, [0, 1.606, 0.02]), B.head, H.beard, 0.95);                    // the jaw, under a short beard
  add(sphere(0.03, [0, 1.588, 0.092], [1.05, 0.95, 0.7]), B.head, H.goatee, 0.95);           // goatee
  add(box(0.06, 0.011, 0.016, [0, 1.628, 0.104]), B.head, H.goatee, 0.95);                    // moustache
  add(box(0.038, 0.007, 0.008, [0, 1.612, 0.108]), B.head, 0x7a4636, 0.6);                    // mouth
  add(rbox(0.028, 0.05, 0.036, [0, 1.662, 0.1]), B.head, H.skin, 0.62);                       // nose
  for (const sx of [-1, 1]) {
    add(sphere(0.022, [sx * 0.088, 1.674, 0.0], [0.42, 1, 0.72]), B.head, H.skin, 0.62);      // ear
    add(sphere(0.011, [sx * 0.033, 1.693, 0.088], [1.35, 0.7, 0.5]), B.head, 0xeee9e0, 0.3);  // eye white
    add(sphere(0.0062, [sx * 0.033, 1.693, 0.0935]), B.head, 0x1a110c, 0.2);                   // iris
    add(box(0.038, 0.007, 0.01, [sx * 0.035, 1.711, 0.094], sx * -0.14), B.head, H.brow, 0.9);    // brow
  }
  // hair: tight fade on the back and sides, a swept-back top with lift at the front
  // the fade cap is tilted back so the hairline sits high on the forehead and low at the nape
  add(new THREE.SphereGeometry(0.1, 22, 12, 0, Math.PI * 2, 0, Math.PI * 0.45).rotateX(-0.22).scale(0.93, 1.06, 1.02).translate(0, 1.7, -0.004), B.head, H.fade, 0.95);
  add(sphere(0.086, [0, 1.772, -0.01], [0.86, 0.52, 1.14], [18, 10]), B.head, H.hairTop, 0.7);
  add(sphere(0.044, [0, 1.79, 0.05], [1.3, 0.62, 0.95]), B.head, H.hairTop, 0.7);

  // ---- neck and gold chain
  add(capsule(0.057, 0.15, [0, 1.52, -0.005]), B.neck, H.skin, 0.62);
  const chain = new THREE.TorusGeometry(0.072, 0.005, 6, 30);
  chain.rotateX(Math.PI / 2 + 0.6); chain.scale(1, 1, 1.2); chain.translate(0, 1.448, 0.045);
  add(chain, B.chest, H.gold, 0.25, 1);

  // ---- jacket: one smooth torso, open down the front over the tee, a belted hem, lapels, zips, epaulettes
  leather(tube(0.17, 0.2, 1.24, 1.47, 0.62), B.chest);
  leather(tube(0.165, 0.17, 1.02, 1.25, 0.64), B.spine);
  leather(tube(0.172, 0.172, 1.0, 1.055, 0.66), B.spine);                                       // hem belt
  leather(sphere(0.2, [0, 1.462, 0], [1, 0.28, 0.62], [22, 8]), B.chest);                         // shoulder yoke
  // the open front: tee showing between the panels, wider at the chest
  add(strip(0.15, 0.085, 1.47, 1.245, 0.125, 0.112), B.chest, H.tee, 0.9);
  add(strip(0.085, 0.07, 1.25, 1.0, 0.112, 0.115), B.spine, H.tee, 0.9);
  // the print: a pink title, a crest, an orange slogan
  add(box(0.08, 0.035, 0.004, [0, 1.395, 0.124]), B.chest, 0xe0408a, 0.8);
  add(box(0.065, 0.06, 0.004, [0, 1.335, 0.121]), B.chest, 0x3b5bb8, 0.8);
  add(box(0.034, 0.034, 0.005, [0.003, 1.338, 0.123]), B.chest, 0xd2352b, 0.8);
  add(box(0.068, 0.022, 0.004, [0, 1.235, 0.115]), B.spine, 0xf08a24, 0.8);
  for (const sx of [-1, 1]) {
    add(box(0.06, 0.2, 0.014, [sx * 0.085, 1.39, 0.122], sx * 0.3, 0.05), B.chest, H.leatherDark, 0.32, 0.08);   // lapel
    zip(sphere(0.007, [sx * 0.112, 1.31, 0.122]), B.chest);                                     // lapel stud
    leather(box(0.11, 0.013, 0.04, [sx * 0.16, 1.49, 0]), B.chest);                            // epaulette
    zip(sphere(0.0065, [sx * 0.115, 1.497, 0.0]), B.chest);
    zip(box(0.004, 0.08, 0.004, [sx * 0.135, 1.12, 0.108]), B.spine);                          // side pocket zip
    leather(sphere(0.07, [sx * 0.19, 1.42, 0], [1, 1, 0.95]), sx > 0 ? B.shoulderL : B.shoulderR);
  }
  zip(box(0.004, 0.44, 0.004, [0.046, 1.24, 0.118], 0.02), B.chest);                            // asymmetric main zip
  zip(box(0.004, 0.085, 0.004, [0.12, 1.36, 0.118], 0.42), B.chest);                            // chest pocket zip
  zip(box(0.026, 0.018, 0.01, [0.16, 1.028, 0.085]), B.spine);                                  // belt buckle
  leather(box(0.17, 0.055, 0.045, [0, 1.505, -0.075], 0, -0.3), B.chest);                     // collar

  for (const [s, side] of [['L', 1], ['R', -1]]) {
    // leather sleeves, a little tapered, zipped cuffs
    leather(capsule(0.056, 0.33, [0.215 * side, 1.29, 0]), B[`arm${s}`]);
    leather(capsule(0.047, 0.3, [0.232 * side, 1.02, 0]), B[`fore${s}`]);
    zip(box(0.004, 0.05, 0.004, [0.232 * side + side * 0.02, 0.92, -0.035]), B[`fore${s}`]);
    // hands
    add(rbox(0.066, 0.08, 0.034, [0.238 * side, 0.845, 0]), B[`hand${s}`], H.skin, 0.62);
    add(rbox(0.062, 0.06, 0.028, [0.241 * side, 0.788, 0.006]), B[`hand${s}`], H.skin, 0.62);
    add(capsule(0.013, 0.055, [0.221 * side, 0.836, 0.028], 0.5), B[`hand${s}`], H.skin, 0.62);
    // jeans: straight legs
    add(capsule(0.08, 0.48, [0.095 * side, 0.72, 0]), B[`thigh${s}`], H.jeans, 0.9);
    add(capsule(0.064, 0.46, [0.098 * side, 0.3, 0]), B[`shin${s}`], H.jeans, 0.9);
    add(box(0.08, 0.095, 0.008, [0.072 * side, 0.9, -0.104]), B.hips, H.jeansDark, 0.9);       // back pocket
    // boots
    add(capsule(0.062, 0.17, [0.098 * side, 0.13, 0]), B[`foot${s}`], H.boot, 0.45);
    add(rbox(0.108, 0.092, 0.265, [0.098 * side, 0.058, 0.045]), B[`foot${s}`], H.boot, 0.42);
    add(rbox(0.116, 0.026, 0.278, [0.098 * side, 0.013, 0.046]), B[`foot${s}`], H.sole, 0.9);
    add(box(0.036, 0.007, 0.07, [0.098 * side, 0.106, 0.098], 0, 0.45), B[`foot${s}`], 0x2c2c2e, 0.8);
  }
  // jeans seat and fly, a strip of tee under the jacket's hem
  add(rbox(0.31, 0.2, 0.2, [0, 0.95, 0]), B.hips, H.jeans, 0.9);
  add(strip(0.075, 0.07, 1.0, 0.975, 0.116, 0.116), B.hips, H.tee, 0.9);
  // gold watch on the left wrist
  const watch = new THREE.TorusGeometry(0.044, 0.011, 6, 18);
  watch.rotateX(Math.PI / 2); watch.translate(0.234, 0.905, 0);
  add(watch, B.foreL, H.gold, 0.22, 1);
  add(new THREE.CylinderGeometry(0.017, 0.017, 0.01, 12).rotateZ(Math.PI / 2).translate(0.281, 0.905, 0), B.foreL, H.gold, 0.2, 1);
  return P;
}
