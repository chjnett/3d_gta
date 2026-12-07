// The Pacific (and the river, which shares sea level): one plane that follows the camera, swell in the vertex
// stage, a planar mirror of the city broken into streaks by ripples, depth colour from a baked seabed map,
// soft shorelines, breaking foam that rolls in toward the beach, and the sun's glitter path.
import * as THREE from 'three/webgpu';
import {
  Fn, vec2, vec3, float, texture, positionWorld, positionLocal, cameraPosition, normalize, dot, mix, smoothstep, pow,
  max, reflect, reflector, screenUV, exp, time, sin, cos, clamp,
} from 'three/tsl';
import { LAYER } from '../lib/globals.js';
import { MAP, SEA } from '../world/gen.js';
import { city } from './ground.js';

export function createOcean({ atmosphere, textures, scene, camera, mapHeights, mirror = true }) {
  const u = atmosphere.uniforms;
  // seabed heights as a float texture over the map extent
  const depthTex = new THREE.DataTexture(mapHeights, MAP.size, MAP.size, THREE.RedFormat, THREE.FloatType);
  depthTex.magFilter = depthTex.minFilter = THREE.LinearFilter;
  depthTex.needsUpdate = true;
  const bedAt = (xz) => texture(depthTex, xz.add(MAP.extent).div(MAP.extent * 2)).level(0).r;

  const size = 7000, segments = 220;
  const geometry = new THREE.PlaneGeometry(size, size, segments, segments);
  geometry.rotateX(-Math.PI / 2);
  const spacing = size / segments;

  let mirrorNode = null;
  if (mirror) {
    mirrorNode = reflector({ resolutionScale: 0.4 });
    mirrorNode.target.rotateX(-Math.PI / 2);
    mirrorNode.target.position.y = SEA;
    scene.add(mirrorNode.target);
    mirrorNode.reflector.getVirtualCamera(camera).layers.disable(LAYER.NO_REFLECT);
  }

  const noise = texture(textures.normal);
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: true });
  const depthAt = (xz) => max(float(SEA).sub(bedAt(xz)), 0);

  // a river's slow ripple: two long, low waves, damped in the shallows so the beach line stays put
  material.positionNode = Fn(() => {
    const p = positionLocal.toVar();
    const w = positionWorld.xz;
    const deep = smoothstep(0.5, 6, depthAt(w));
    const a = sin(w.x.mul(0.045).add(w.y.mul(0.03)).sub(time.mul(0.9))).mul(0.07);
    const b = sin(w.x.mul(-0.02).add(w.y.mul(0.07)).sub(time.mul(1.25))).mul(0.045);
    p.y.addAssign(a.add(b).mul(deep).mul(city.wetness.mul(0.8).add(1)));
    return p;
  })();

  const slope = Fn(() => {
    const xz = positionWorld.xz;
    const a = noise.sample(xz.div(11).add(vec2(time.mul(0.013), time.mul(0.008)))).xy.sub(0.5);
    const b = noise.sample(xz.div(37).sub(vec2(time.mul(0.007), time.mul(-0.011)))).xy.sub(0.5);
    const c = noise.sample(xz.div(3.1).add(vec2(time.mul(-0.03), time.mul(0.021)))).xy.sub(0.5);
    return a.mul(0.6).add(b).add(c.mul(0.35)).mul(city.wetness.mul(0.6).add(0.11));
  });

  material.colorNode = Fn(() => {
    const xz = positionWorld.xz;
    const depth = depthAt(xz).toVar();
    const s = slope().toVar();
    const N = normalize(vec3(s.x, 1, s.y)).toVar();
    const V = normalize(cameraPosition.sub(positionWorld)).toVar();
    const cosI = max(dot(N, V), 0.0);
    const fresnel = float(0.02).add(float(0.98).mul(pow(float(1).sub(cosI), 5))).toVar();
    const R = reflect(V.negate(), N).toVar();
    R.y.assign(max(R.y, 0.002));
    const sky = atmosphere.skyReflect(R).toVar();
    const mirrored = sky.toVar();
    if (mirrorNode) {
      const uvR = vec2(float(1).sub(screenUV.x).add(s.x.mul(0.06)), screenUV.y.add(s.y.mul(0.3))).clamp(0.002, 0.998);
      const sampled = mirrorNode.sample(uvR).toVar();
      mirrored.assign(mix(sky, sampled.rgb, sampled.a));
    }
    // body: murky green-grey, a little lighter in the shallows
    const shallow = exp(depth.mul(-0.22));
    const lightIn = u.sunColor.mul(u.sunIntensity).mul(0.05).add(u.mid.mul(0.45)).add(u.zenith.mul(0.25));
    const body = mix(vec3(0.018, 0.04, 0.036), vec3(0.07, 0.13, 0.1), shallow).mul(lightIn);   // the Han: green-grey
    const col = mix(body, mirrored, fresnel.mul(0.9)).toVar();
    // breaking waves: bands of foam rolling toward the beach, and a wash line at the edge
    const band = sin(depth.mul(2.4).sub(time.mul(1.4)).add(noise.sample(xz.div(23)).x.mul(6))).mul(0.5).add(0.5);
    const foamMask = smoothstep(2.8, 0.4, depth).mul(smoothstep(0.72, 0.95, band)).mul(0.15).add(smoothstep(0.35, 0.05, depth).mul(0.3));
    const froth = noise.sample(xz.div(1.7).add(time.mul(0.05))).z;
    const foam = foamMask.mul(smoothstep(0.3, 0.6, froth)).clamp(0, 1);
    const lit = u.sunColor.mul(u.sunIntensity).mul(0.16).add(u.mid.mul(0.6)).add(u.zenith.mul(0.2));
    col.assign(mix(col, lit, foam.mul(0.85)));
    // sun glitter
    const H = normalize(V.add(u.sunDir));
    const spec = pow(max(dot(N, H), 0), 700).mul(70).add(pow(max(dot(N, H), 0), 90).mul(1.4));
    col.addAssign(u.sunColor.mul(spec).mul(u.sunVisible).mul(float(1).sub(foam)));
    return col;
  })();
  material.opacityNode = smoothstep(0.0, 0.5, depthAt(positionWorld.xz)).max(0.0);

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'ocean';
  mesh.layers.set(LAYER.NO_REFLECT);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  mesh.position.y = SEA;

  return {
    mesh,
    update(cam) {
      // follow the camera on the vertex grid so the swell never swims
      mesh.position.x = Math.round(cam.position.x / spacing) * spacing;
      mesh.position.z = Math.round(cam.position.z / spacing) * spacing;
    },
  };
}
