// The ground of Seoul: the kit's broken-up natural ground (turf, soil, rock, wet) plus the city drawn per
// pixel: asphalt with lane markings, crosswalks and stop lines, concrete sidewalks with curbs and slab joints,
// paved lots, irrigated lawns, beach sand, wet puddles in the rain, and sodium pools under every street lamp at
// night. Streets come from a tiny node texture (one texel per intersection), so edges stay sharp at any distance
// and on any LOD.
import * as THREE from 'three/webgpu';
import {
  Fn, vec2, vec3, float, attribute, positionWorld, positionView, cameraPosition, normalGeometry, texture,
  mix, smoothstep, max, min, dot, pow, normalize, transformNormalToView, vertexColor, diffuseColor, abs, floor, round,
  fract, exp, clamp, step, uniform, If, Discard, sin, fwidth, select,
} from 'three/tsl';
import { SunlitGroundMaterial } from '../lib/groundlight.js';
import { g } from '../lib/globals.js';
import { BLOCK, ROAD, CURB, GRID, LAMP_OFF } from '../world/gen.js';

export function createNodeTexture(gen) {
  const data = new Uint8Array(GRID * GRID * 4);
  for (let k = 0; k < GRID * GRID; k++) data[k * 4] = gen.nodes[k] * 255;
  const tex = new THREE.DataTexture(data, GRID, GRID, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.magFilter = tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/** Shared city uniforms (weather writes wetness, the hour writes lamps through the atmosphere). */
export const city = {
  wetness: g(0),
  cutCenter: g(new THREE.Vector2(0, 0)),
  cutHalf: g(0),
};

/** Street layout at a world xz: { street, asphalt, a (|dx|,|dz| to the nearest grid lines), d (signed), eX, eZ, nC }. */
export function streetNodes(nodeTex) {
  const node = (i, j) => texture(nodeTex, vec2(i.add(GRID / 2 + 0.5), j.add(GRID / 2 + 0.5)).div(GRID)).level(0).r;
  return (xz) => {
    const ij = round(xz.div(BLOCK));
    const f0 = floor(xz.div(BLOCK));
    const d = xz.sub(ij.mul(BLOCK));
    const a = abs(d);
    const nC = node(ij.x, ij.y);
    const eZ = node(ij.x, f0.y).mul(node(ij.x, f0.y.add(1)));   // street along z through column i
    const eX = node(f0.x, ij.y).mul(node(f0.x.add(1), ij.y));   // street along x through row j
    return { ij, f0, d, a, nC, eZ, eX };
  };
}

export function createGroundMaterial({ textures, atmosphere, nodeTex, cut = false }) {
  const u = atmosphere.uniforms;
  const material = new SunlitGroundMaterial({ roughness: 1, metalness: 0 });
  const weights = attribute('aWeights', 'vec4');
  const urban = attribute('aUrban', 'vec4');
  const noise = texture(textures.noise);
  const slopes = texture(textures.normal);
  const xz = positionWorld.xz;
  const sunFlat = vec3(u.sunFlat.x, 0, u.sunFlat.y);
  const streets = streetNodes(nodeTex);

  // ---------------------------------------------------------------- natural ground (from the kit)
  const natural = Fn(() => {
    const grass = weights.x, soil = weights.y, rock = weights.z, wet = weights.w;
    const c = vertexColor().rgb.toVar();
    const n2 = noise.sample(xz.div(2));
    const n8 = noise.sample(xz.div(8));
    const n32 = noise.sample(xz.div(32));
    const n256 = noise.sample(xz.div(256));
    const turnedA = noise.sample(vec2(xz.x.add(xz.y.mul(2)), xz.x.mul(2).sub(xz.y)).div(512));
    const turnedB = noise.sample(vec2(xz.x.mul(3).sub(xz.y), xz.x.add(xz.y.mul(3))).div(256));
    c.mulAssign(n256.r.sub(0.5).mul(0.42).add(1));
    c.mulAssign(n32.g.sub(0.5).mul(0.22).add(1));
    c.mulAssign(turnedB.g.sub(0.5).mul(0.3).add(1));
    const tuft = n8.g.sub(0.5).mul(0.75).add(n2.b.sub(0.5).mul(0.8));
    c.mulAssign(float(1).add(tuft.mul(grass)));
    const strawed = turnedB.r.mul(0.62).add(turnedA.g.mul(0.38));
    c.assign(mix(c, c.mul(vec3(1.34, 1.16, 0.68)), smoothstep(0.5, 0.72, strawed).mul(grass).mul(0.6).mul(urban.z.oneMinus())));
    const tussock = noise.sample(vec2(xz.x.add(xz.y), xz.y.sub(xz.x)).div(64)).b;
    const thin = noise.sample(vec2(xz.x.mul(2).add(xz.y), xz.y.mul(2).sub(xz.x)).div(128)).g;
    c.mulAssign(float(1).add(tussock.sub(0.5).mul(grass).mul(0.55)));
    c.assign(mix(c, c.mul(vec3(0.68, 0.66, 0.55)), smoothstep(0.58, 0.74, thin).mul(grass).mul(0.6)));
    const steep = smoothstep(0.03, 0.16, float(1).sub(normalGeometry.y)).mul(min(grass.add(soil), 1)).toVar();
    const scrub = smoothstep(0.55, 0.68, thin.mul(0.5).add(n32.g.mul(0.5)));
    c.assign(mix(c, vec3(0.05, 0.055, 0.02).mul(n8.b.mul(1.4).add(0.35)), scrub.mul(steep).mul(0.8)));
    const outcrop = smoothstep(0.62, 0.76, turnedA.g.mul(0.6).add(turnedB.r.mul(0.4)));
    c.assign(mix(c, vec3(0.22, 0.2, 0.17).mul(n8.a.mul(1.1).add(0.35)), outcrop.mul(steep).mul(0.8)));
    const pebble = noise.sample(xz.div(4)).a;
    c.mulAssign(mix(float(1), pebble.mul(0.6).add(0.75), soil));
    const bed = noise.sample(vec2(xz.x.add(xz.y).div(64), positionWorld.y.div(8))).g;
    c.assign(mix(c, c.mul(bed.mul(1.5).add(0.25)), rock));
    const under = grass.mul(smoothstep(75, 24, positionView.z.negate()));
    c.mulAssign(mix(vec3(1), vec3(0.62, 0.64, 0.52), under));
    // beach sand: wind ripples and darker wet sand at the waterline
    const ripple = sin(xz.x.mul(1.7).add(xz.y.mul(0.6)).add(n8.r.mul(6))).mul(0.5).add(0.5);
    c.assign(mix(c, c.mul(ripple.mul(0.12).add(0.94)).mul(n2.g.sub(0.5).mul(0.15).add(1)), urban.y));
    c.mulAssign(float(1).sub(wet.mul(0.42)));
    return c;
  });

  // ---------------------------------------------------------------- city layers
  // Plain node expressions (no assignments), built once and shared by colour, roughness, normal and emissive.
  const surface = (() => {
    const s = streets(xz);
    const a = s.a, d = s.d;
    const aa = max(fwidth(xz.x), 0.015).mul(1.2);
    const inZ = s.eZ.mul(smoothstep(CURB + 0.02, CURB - 0.02, a.x));
    const inX = s.eX.mul(smoothstep(CURB + 0.02, CURB - 0.02, a.y));
    const inC = s.nC.mul(step(a.x, CURB)).mul(step(a.y, CURB));
    const street = max(max(inZ, inX), inC);
    const asZ = s.eZ.mul(step(a.x, ROAD));
    const asX = s.eX.mul(step(a.y, ROAD));
    const asC = s.nC.mul(step(a.x, ROAD)).mul(step(a.y, ROAD));
    const asphalt = max(max(asZ, asX), asC);
    const sidewalk = street.sub(asphalt).max(0);

    const n1 = noise.sample(xz.div(3.1));
    const n6 = noise.sample(xz.div(11));
    const n40 = noise.sample(xz.div(47));
    // asphalt: patched, darker oil down the lane centres
    const along = select(asZ.greaterThan(asX), a.x, a.y);
    const oil = exp(along.sub(1.9).div(0.45).pow(2).negate()).add(exp(along.sub(5.3).div(0.45).pow(2).negate()));
    const tar = vec3(0.052, 0.052, 0.054).mul(n40.r.sub(0.5).mul(0.5).add(1)).mul(n1.g.sub(0.5).mul(0.35).add(1))
      .mul(mix(float(1), float(0.82), smoothstep(0.6, 0.75, n6.b))).mul(float(1).sub(oil.mul(0.18)));

    // Seoul road wear and furniture, per street segment (Z streets: column ij.x, segment f0.y; X streets: row ij.y):
    //   median bus lanes (중앙버스전용차로) on every third street, blue solid lines fencing off the inner lanes;
    //   school zones (어린이보호구역) on a few approaches, red pavement with zigzag lane lines before the crossing;
    //   cast-iron manholes in the lanes, rectangular utility-cut patches, and black sealed cracks.
    const h21 = (p) => fract(sin(dot(p, vec2(12.9898, 78.233))).mul(43758.5453));
    const segZ = vec2(s.ij.x, s.f0.y), segX = vec2(s.f0.x.add(0.37), s.ij.y.add(0.61));
    const busZ = step(fract(s.ij.x.div(3)).add(0.01), 0.1), busX = step(fract(s.ij.y.div(3)).add(0.01), 0.1);
    const schoolZ = step(h21(segZ), 0.13), schoolX = step(h21(segX), 0.13);
    const zoneZ = schoolZ.mul(smoothstep(ROAD + 4.6, ROAD + 5.2, a.y)).mul(smoothstep(ROAD + 34, ROAD + 32, a.y));
    const zoneX = schoolX.mul(smoothstep(ROAD + 4.6, ROAD + 5.2, a.x)).mul(smoothstep(ROAD + 34, ROAD + 32, a.x));
    const wear = (across, along, seg) => {
      // manhole: one per 19 m cell, half the cells, in a lane centre
      const cell = floor(along.div(19));
      const hm = h21(seg.add(vec2(cell.mul(0.173), 3.1)));
      const mc = vec2(select(fract(hm.mul(7.3)).greaterThan(0.5), float(1.9), float(5.3)).mul(select(fract(hm.mul(13.7)).greaterThan(0.5), float(1), float(-1))), cell.add(0.3 + 0).add(fract(hm.mul(29.1)).mul(0.4)).mul(19));
      const md = vec2(across, along).sub(mc).length();
      const iron = smoothstep(0.37, 0.35, md).mul(step(hm, 0.5));
      const ironRing = smoothstep(0.37, 0.35, md).mul(smoothstep(0.27, 0.29, md)).mul(step(hm, 0.5));
      const grid = step(0.5, fract(across.add(along).mul(6))).mul(iron).mul(ironRing.oneMinus());
      // utility-cut patch: one per 13 m cell, a third of them
      const pc = floor(along.div(13));
      const hp = h21(seg.add(vec2(pc.mul(0.311), 7.7)));
      const pAlong = pc.add(0.5).mul(13), pAcross = fract(hp.mul(17.3)).sub(0.5).mul(11);
      const hl = fract(hp.mul(5.1)).mul(1.4).add(0.5), hw = fract(hp.mul(9.7)).mul(1.0).add(0.4);
      const ex = abs(along.sub(pAlong)).sub(hl), ey = abs(across.sub(pAcross)).sub(hw);
      const inPatch = step(max(ex, ey), 0).mul(step(hp, 0.34));
      const seal = smoothstep(-0.09, -0.02, max(ex, ey)).mul(inPatch);
      return { iron, ironRing, grid, inPatch, seal, fresh: step(fract(hp.mul(3.3)), 0.5) };
    };
    const wZ = wear(d.x, xz.y, segZ), wX = wear(d.y, xz.x, segX);
    const onZ = asZ.greaterThan(asX);
    const pick = (k) => select(onZ, wZ[k], wX[k]);
    const markOn = select(onZ, s.eZ.mul(smoothstep(CURB + 4.5, CURB + 5.0, a.y)), s.eX.mul(smoothstep(CURB + 4.5, CURB + 5.0, a.x)));
    const crackN = noise.sample(xz.div(5.3)).r;
    const crack = smoothstep(max(fwidth(crackN).mul(1.2), 0.004), 0.0, abs(crackN.sub(0.5))).mul(smoothstep(0.6, 0.7, n40.b)).mul(markOn);
    const schoolOn = select(onZ, zoneZ, zoneX).mul(markOn);
    const tarW = tar
      .mul(mix(float(1), select(pick('fresh').greaterThan(0.5), float(0.72), float(1.35)), pick('inPatch').mul(markOn)))
      .mul(float(1).sub(pick('seal').mul(markOn).mul(0.35)))
      .mul(float(1).sub(crack.mul(0.4)));
    const redTar = mix(tarW, vec3(0.115, 0.03, 0.024).mul(n1.g.sub(0.5).mul(0.4).add(1)).mul(n40.r.sub(0.5).mul(0.3).add(1)), schoolOn.mul(0.85));
    const manhole = pick('iron').mul(markOn);
    const tarM = mix(redTar, vec3(0.06, 0.058, 0.055).mul(float(1).add(pick('grid').mul(0.6))).mul(float(1).sub(pick('ironRing').mul(0.4))), manhole);

    // lane markings on straight streets, kept out of the intersections
    const lineCol = vec3(0.62, 0.6, 0.55).mul(n1.r.mul(0.35).add(0.75));
    const yellow = vec3(0.62, 0.42, 0.06).mul(n1.r.mul(0.35).add(0.75));
    const band = (v, lo, hi) => smoothstep(lo - 0.02, lo, v).mul(smoothstep(hi + 0.02, hi, v));
    const markZ = s.eZ.mul(smoothstep(CURB + 4.5, CURB + 5.0, a.y));
    const markX = s.eX.mul(smoothstep(CURB + 4.5, CURB + 5.0, a.x));
    const center = max(band(a.x, 0.1, 0.24).mul(markZ), band(a.y, 0.1, 0.24).mul(markX));
    // the lane line: dashed white; zigzag in a school zone; a solid blue bus-lane line on bus streets
    const zig = (along) => abs(fract(along.div(3)).sub(0.5)).mul(4).sub(1).mul(0.55);
    const dashZ = mix(band(abs(a.x.sub(3.5)), -1, 0.075).mul(step(fract(xz.y.div(9)), 0.45)), band(abs(a.x.sub(3.5).sub(zig(xz.y))), -1, 0.08), zoneZ).mul(markZ).mul(busZ.oneMinus());
    const dashX = mix(band(abs(a.y.sub(3.5)), -1, 0.075).mul(step(fract(xz.x.div(9)), 0.45)), band(abs(a.y.sub(3.5).sub(zig(xz.x))), -1, 0.08), zoneX).mul(markX).mul(busX.oneMinus());
    const blueZ = max(band(abs(a.x.sub(3.38)), -1, 0.07), band(abs(a.x.sub(3.62)), -1, 0.07)).mul(markZ).mul(busZ);
    const blueX = max(band(abs(a.y.sub(3.38)), -1, 0.07), band(abs(a.y.sub(3.62)), -1, 0.07)).mul(markX).mul(busX);
    const blue = max(blueZ, blueX).mul(n6.g.mul(0.5).add(0.6).min(1));
    const blueCol = vec3(0.03, 0.12, 0.48).mul(n1.r.mul(0.35).add(0.75));
    const edgeZ = band(abs(a.x.sub(6.55)), -1, 0.09).mul(markZ), edgeXl = band(abs(a.y.sub(6.55)), -1, 0.09).mul(markX);
    // zebra crossings on every arm of an intersection, stop lines on the approach lanes
    const zebraZ = s.eZ.mul(band(a.y, ROAD + 0.8, ROAD + 3.9)).mul(step(a.x, ROAD - 0.4)).mul(step(fract(a.x.div(1.15)), 0.55));
    const zebraX = s.eX.mul(band(a.x, ROAD + 0.8, ROAD + 3.9)).mul(step(a.y, ROAD - 0.4)).mul(step(fract(a.y.div(1.15)), 0.55));
    const stopZ = s.eZ.mul(band(a.y, ROAD + 4.3, ROAD + 4.75)).mul(step(a.x, ROAD - 0.4)).mul(step(0, d.x.mul(d.y)));
    const stopX = s.eX.mul(band(a.x, ROAD + 4.3, ROAD + 4.75)).mul(step(a.y, ROAD - 0.4)).mul(step(d.x.mul(d.y), 0));
    const white = max(max(max(dashZ, dashX), max(edgeZ, edgeXl)), max(max(zebraZ, zebraX), max(stopZ, stopX))).mul(n6.g.mul(0.5).add(0.6).min(1)).clamp(0, 1);
    const curbDist = select(inZ.greaterThan(inX), a.x, a.y);
    const road = mix(mix(mix(tarM, lineCol, white), blueCol, blue), yellow, center.mul(n6.g.mul(0.4).add(0.65).min(1)))
      .mul(float(1).sub(smoothstep(ROAD - 0.45, ROAD, curbDist).mul(0.35)));   // gutter

    // sidewalk: concrete slabs with joints, a pale curb
    const jx = fract(xz.x.div(1.6)), jz = fract(xz.y.div(1.6));
    const joint = max(smoothstep(0.035, 0.0, min(jx, jx.oneMinus())), smoothstep(0.035, 0.0, min(jz, jz.oneMinus())));
    const curb = smoothstep(ROAD, ROAD + 0.06, curbDist).mul(smoothstep(ROAD + 0.34, ROAD + 0.28, curbDist));
    const slab = mix(vec3(0.3, 0.29, 0.27).mul(n40.g.sub(0.5).mul(0.3).add(1)).mul(n1.b.sub(0.5).mul(0.18).add(1)).mul(float(1).sub(joint.mul(0.3))),
      vec3(0.42, 0.41, 0.38), curb).mul(float(1).sub(smoothstep(CURB - 0.4, CURB, curbDist).mul(0.2)));
    const col = mix(road, slab, sidewalk.div(max(street, 1e-3)));
    return { street, asphalt, sidewalk, col, s };
  })();

  const albedo = Fn(() => {
    const c = natural().toVar();
    // paved lots: big concrete panels, stains
    const n6 = noise.sample(xz.div(9)), n40 = noise.sample(xz.div(60));
    const lot = vec3(0.24, 0.235, 0.22).mul(n40.r.sub(0.5).mul(0.45).add(1)).mul(n6.g.sub(0.5).mul(0.25).add(1)).toVar();
    const px = fract(xz.x.div(4.8)), pz = fract(xz.y.div(4.8));
    lot.mulAssign(float(1).sub(max(smoothstep(0.02, 0, min(px, px.oneMinus())), smoothstep(0.02, 0, min(pz, pz.oneMinus()))).mul(0.25)));
    c.assign(mix(c, lot, urban.x));
    // irrigated lawn: mown stripes
    const stripe = sin(xz.x.add(xz.y).mul(0.55)).mul(0.5).add(0.5);
    c.mulAssign(mix(float(1), stripe.mul(0.14).add(0.93), urban.z));
    c.assign(mix(c, surface.col, surface.street));
    return c;
  })();
  material.colorNode = albedo;

  // Wet streets and puddles in the rain; dry asphalt stays matte.
  const puddle = Fn(() => {
    const n = noise.sample(xz.div(14)).r.mul(0.7).add(noise.sample(xz.div(3.7)).g.mul(0.3));
    return smoothstep(float(0.62).sub(city.wetness.mul(0.2)), float(0.7).sub(city.wetness.mul(0.2)), n).mul(city.wetness);
  });
  const st = surface;
  const pud = puddle().mul(max(st.street, urban.x)).toVar();
  material.roughnessNode = mix(float(1).sub(weights.w.mul(0.5)), float(0.55), st.street.mul(city.wetness)).mul(float(1).sub(pud.mul(0.92)));
  material.colorNode = albedo.mul(float(1).sub(pud.mul(0.45)).mul(float(1).sub(city.wetness.mul(st.street).mul(0.25))));

  material.normalNode = Fn(() => {
    const near = smoothstep(320, 30, positionView.z.negate());
    const a = slopes.sample(xz.div(8)).xy.sub(0.5);
    const b = slopes.sample(xz.div(64)).xy.sub(0.5);
    const rough = float(0.55).add(weights.z.mul(1.4)).mul(float(1).sub(st.street.mul(0.8))).mul(float(1).sub(pud));
    const n = normalGeometry.toVar();
    n.addAssign(vec3(a.x, 0, a.y).mul(near).mul(rough).add(vec3(b.x, 0, b.y).mul(rough).mul(0.55)));
    n.addAssign(sunFlat.mul(weights.x.mul(0.33).mul(float(1).sub(st.street))));
    return transformNormalToView(normalize(n));
  })();

  material.sunlit.lift = mix(float(0.13), float(0.36), weights.x).mul(float(1).sub(weights.z)).mul(float(1).sub(max(st.street, urban.x).mul(0.8)));
  material.sunlit.specular = mix(mix(float(0.07), float(0.5), max(st.street, urban.x)), float(1), max(weights.w, pud));
  const toEye = normalize(cameraPosition.sub(positionWorld));
  const into = pow(max(dot(toEye.negate(), u.sunDir), 0), 5);
  material.sunlit.glow = diffuseColor.rgb.mul(into.mul(weights.x.mul(0.6)).mul(0.11)).mul(u.sunVisible);

  // Street lamps light the road at night: analytic pools at the same spots the lamp meshes stand.
  const pools = Fn(() => {
    const s = st.s;
    const head = LAMP_OFF - 2.2;
    const sigma2 = 2 * 5.5 * 5.5;
    const pool = (alongAxis, acrossAxis, origin) => {
      // side +1 lamps at 16, 48, 80 m; side -1 at 32, 64 m from the segment start
      const sl = alongAxis.sub(origin);
      const k1 = clamp(round(sl.sub(16).div(32)), 0, 2).mul(32).add(16);
      const k2 = clamp(round(sl.sub(32).div(32)), 0, 1).mul(32).add(32);
      const p1 = exp(sl.sub(k1).pow(2).add(acrossAxis.sub(head).pow(2)).div(-sigma2));
      const p2 = exp(sl.sub(k2).pow(2).add(acrossAxis.add(head).pow(2)).div(-sigma2));
      return p1.add(p2);
    };
    const onZ = pool(xz.y, s.d.x, s.f0.y.mul(BLOCK)).mul(s.eZ).mul(step(s.a.x, 22));
    const onX = pool(xz.x, s.d.y, s.f0.x.mul(BLOCK)).mul(s.eX).mul(step(s.a.y, 22));
    return onZ.add(onX);
  });
  const lampLight = vec3(1.0, 0.66, 0.36).mul(pools()).mul(u.lamps).mul(2.6);
  material.emissiveNode = albedo.mul(u.bounce.mul(0.75).add(lampLight.mul(float(1).add(pud.mul(3))))).add(lampLight.mul(pud).mul(0.05));
  material.aoNode = u.groundFill;

  if (cut) {
    // The far horizon mesh hides itself where the streamed chunks are.
    const base = material.colorNode;
    material.colorNode = Fn(() => {
      const dx = abs(positionWorld.x.sub(city.cutCenter.x)), dz = abs(positionWorld.z.sub(city.cutCenter.y));
      If(max(dx, dz).lessThan(city.cutHalf), () => { Discard(); });
      return base;
    })();
  }
  return material;
}
