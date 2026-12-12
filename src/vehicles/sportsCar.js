// The red mid-engine berlinetta modelled in Blender (tools/blender/car.py -> public/models/sportscar.glb), as a
// car the player can drive. The glb keeps GTA-style parts (chassis, doors, bonnet, boot, bumpers, glass, lamps,
// wheel_lf/rf/lr/rr with their origins on the axles). Here the body parts are merged per material into a few
// meshes, the four wheels become spinning groups, and the paint, glass and lamps get the game's own shading (sky
// reflections, see-through glass from the driver's seat, lamps that light at night and brake lights).
import * as THREE from 'three/webgpu';
import { vec3, float } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { skyReflection, glassMaterial } from './carModel.js';

/** Physics and layout, in the same form as CAR_SPECS (body origin on the ground, +z forward). */
export const SPORTS_SPEC = {
  name: 'Rosso V8', mass: 1420, half: [0.95, 0.29, 2.2], cy: 0.52, wheelZ: 1.35, track: 0.83, radius: 0.34,
  engine: 15500, brake: 95, grip: 3.6, top: 92, steer: 0.48,
};
const WHEELS = ['wheel_lf', 'wheel_rf', 'wheel_lr', 'wheel_rr'];   // physics wheel order: +x front, -x front, +x rear, -x rear
const DOORS = ['door_dside_f', 'door_pside_f'];                        // driver's (+x) and passenger's; origins on the hinges
const MOVING = [...WHEELS, ...DOORS, 'steeringw'];                      // parts that keep their own pivot
const EYE = { x: 0.37, y: 1.0, z: -0.18 };
const COLUMN = new THREE.Vector3(0, -Math.sin(0.384), Math.cos(0.384));   // steering column: forward and down 22°
const DOOR_SWING = 1.1;                                                  // radians, fully open

let ASSET = null;

/** Load the glb once (before the car is spawned). Resolves false if it is missing. */
export async function loadSportsCar(url) {
  try {
    const gltf = await new GLTFLoader().loadAsync(url);
    gltf.scene.updateMatrixWorld(true);
    const body = new Map();                         // material name -> geometries in car space
    const parts = Object.fromEntries(MOVING.map((n) => [n, { at: null, geo: new Map() }]));   // about their own pivots
    const mats = new Map();
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      let n = o;
      while (n && !MOVING.includes(n.name)) n = n.parent;
      const w = n ? 0 : -1;
      const g = o.geometry.clone();
      for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]);
      if (w >= 0) g.applyMatrix4(new THREE.Matrix4().copy(n.matrixWorld).invert().multiply(o.matrixWorld));
      else g.applyMatrix4(o.matrixWorld);
      const name = o.material.name || 'trim_black';
      mats.set(name, o.material);
      if (n && !parts[n.name].at) parts[n.name].at = new THREE.Vector3().setFromMatrixPosition(n.matrixWorld);
      const bucket = n ? parts[n.name].geo : body;
      if (!bucket.has(name)) bucket.set(name, []);
      bucket.get(name).push(g);
    });
    const merge = (m) => new Map([...m].map(([k, list]) => [k, mergeGeometries(list)]));
    for (const p of Object.values(parts)) p.geo = merge(p.geo);
    ASSET = { body: merge(body), parts, mats };
    return true;
  } catch (e) {
    console.warn('sports car glb not loaded:', e);
    return false;
  }
}
export const sportsCarReady = () => !!ASSET;

function makeMaterials(atmosphere, brake) {
  const u = atmosphere.uniforms;
  const night = float(1).sub(u.lamps.mul(0.75));
  const { refl, fres } = skyReflection(u);
  const out = new Map();
  for (const [name, src] of ASSET.mats) {
    if (name === 'glass') { out.set(name, glassMaterial(atmosphere)); continue; }
    const m = new THREE.MeshPhysicalNodeMaterial({ side: src.side });
    m.color.copy(src.color);
    m.roughness = src.roughness ?? 0.5;
    m.metalness = src.metalness ?? 0;
    m.map = src.map;
    m.normalMap = src.normalMap;
    m.roughnessMap = src.roughnessMap;
    m.metalnessMap = src.metalnessMap;
    if (src.emissive && src.emissiveIntensity > 0) {
      m.emissive.copy(src.emissive);
      m.emissiveIntensity = src.emissiveIntensity;
    }
    if (name === 'paint') {
      m.roughness = 0.2;
      m.metalness = 0.4;
      m.clearcoat = 1;
      m.clearcoatRoughness = 0.08;
      m.emissiveNode = refl.mul(fres.mul(0.75).add(0.07)).mul(night).mul(0.85);       // clear coat
    } else if (name === 'chrome' || name === 'rim' || name === 'lens') {
      m.emissiveNode = refl.mul(fres.mul(0.5).add(0.25)).mul(night).mul(0.6);
    } else if (name === 'lamp_white') {
      m.emissiveNode = vec3(1, 0.95, 0.85).mul(u.lamps.mul(8).add(0.35));
    } else if (name === 'lamp_red') {
      m.colorNode = vec3(0.42, 0.02, 0.02);
      m.emissiveNode = vec3(1, 0.015, 0.01).mul(u.lamps.mul(1.1).add(brake.mul(1.8)).add(0.25));
    }
    out.set(name, m);
  }
  return out;
}

const NO_SHADOW = new Set(['glass', 'cabin_liner', 'lamp_white', 'lamp_red']);

/** A visual with the same shape as createCarVisual's: { group, wheels[], body, spec, steering, eye, setLod }. */
export function createSportsCarVisual(atmosphere, { brake }) {
  const mats = makeMaterials(atmosphere, brake);
  const group = new THREE.Group();
  group.name = 'sports-car';
  let body = null;
  for (const [name, g] of ASSET.body) {
    const mesh = new THREE.Mesh(g, mats.get(name));
    mesh.name = `sports-${name}`;
    mesh.castShadow = !NO_SHADOW.has(name);
    mesh.receiveShadow = true;
    if (name === 'glass') mesh.renderOrder = 2;
    if (name === 'paint') body = mesh;
    group.add(mesh);
  }
  const spec = SPORTS_SPEC;
  const meshes = (geo, shadow = true) => [...geo].map(([name, g]) => {
    const m = new THREE.Mesh(g, mats.get(name));
    m.castShadow = shadow && !NO_SHADOW.has(name);
    m.receiveShadow = true;
    if (name === 'glass') m.renderOrder = 2;
    return m;
  });
  const wheels = WHEELS.map((wn, i) => {
    const parts = ASSET.parts[wn].geo;
    const x = i % 2 === 0 ? spec.track : -spec.track, z = i < 2 ? spec.wheelZ : -spec.wheelZ;
    const pivot = new THREE.Group();
    pivot.position.set(x, spec.radius, z);
    const spin = new THREE.Group();
    for (const [name, g] of parts) {
      const mesh = new THREE.Mesh(g, mats.get(name));
      mesh.castShadow = true;
      mesh.name = 'car-wheel';
      spin.add(mesh);
    }
    pivot.add(spin);
    group.add(pivot);
    return { pivot, spin, mesh: spin.children[0], x, z };
  });
  // doors swing on their hinges (outward: the driver's, on +x, turns clockwise seen from above)
  const doors = DOORS.map((dn, i) => {
    const d = ASSET.parts[dn];
    const pivot = new THREE.Group();
    pivot.position.copy(d.at);
    for (const m of meshes(d.geo)) pivot.add(m);
    group.add(pivot);
    return { pivot, sign: i === 0 ? -1 : 1 };
  });
  // the steering wheel turns about its column: the holder's z is the column, so steering.rotation.z spins it
  const sw = ASSET.parts.steeringw;
  const holder = new THREE.Group();
  holder.position.copy(sw.at);
  holder.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), COLUMN);
  const steering = new THREE.Group();
  const undo = holder.quaternion.clone().invert();
  for (const m of meshes(sw.geo, false)) { m.quaternion.copy(undo); steering.add(m); }
  holder.add(steering);
  group.add(holder);
  // A small canvas display keeps the cockpit readable, with real vehicle speed rather than baked numbers.
  const display = document.createElement('canvas');
  display.width = 256; display.height = 128;
  const pen = display.getContext('2d');
  const texture = new THREE.CanvasTexture(display);
  texture.colorSpace = THREE.SRGBColorSpace;
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.072),
    new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }));
  screen.position.set(-0.03, 0.71, 0.295);
  screen.rotation.y = Math.PI;
  group.add(screen);
  let lastReading = '',navigationSource=null;
  function updateInstruments(speed) {
    const kmh = Math.round(Math.abs(speed) * 3.6);
    const gear = speed < -0.5 ? 'R' : kmh < 2 ? 'N' : String(Math.min(6, 1 + Math.floor(kmh / 42)));
    const reading = `${kmh}:${gear}`;
    if (lastReading === reading) return;
    lastReading = reading;
    pen.fillStyle = '#071219'; pen.fillRect(0, 0, 256, 128);
    pen.fillStyle = '#9cb8c5'; pen.font = '14px sans-serif'; pen.fillText('ROSSO V8', 14, 23);
    pen.fillStyle = '#effaff'; pen.font = 'bold 56px monospace'; pen.fillText(String(kmh).padStart(3, '0'), 12, 84);
    pen.font = '14px sans-serif'; pen.fillText('KM/H', 122, 82);
    pen.fillStyle = '#efb453'; pen.font = 'bold 29px monospace';
    pen.fillText(gear, 207, 80);
    pen.fillStyle = '#c43529'; pen.fillRect(14, 101, Math.min(228, kmh / 320 * 228), 4);
    if(navigationSource){
      pen.fillStyle='#071219';pen.fillRect(0,0,256,128);
      pen.fillStyle='#aac7cf';pen.font='12px sans-serif';pen.fillText('ROSSO / SEOUL',10,17);
      pen.fillStyle='#effaff';pen.font='bold 36px monospace';pen.fillText(String(kmh).padStart(2,'0'),9,66);
      pen.font='12px sans-serif';pen.fillText('KM/H',12,85);
      pen.fillStyle='#efb453';pen.font='20px monospace';pen.fillText(gear,20,112);
      pen.drawImage(navigationSource,118,23,128,96);
    }
    texture.needsUpdate = true;
  }
  updateInstruments(0);
  return {
    group, wheels, body, material: body?.material, spec, steering, eye: EYE, setLod() {}, updateInstruments,
    setNavigationMap(canvas){navigationSource=canvas;lastReading='';},
    /** open: 0 shut .. 1 wide, per door (0 driver's, 1 passenger's). */
    setDoor(i, open) { doors[i].pivot.rotation.y = doors[i].sign * DOOR_SWING * open; },
  };
}
