// Shop signs in Hangul: a wide panel over each shopfront and tall vertical panels up the walls, the way Seoul's
// streets are layered with them. The labels are generic businesses (no brands), drawn once into two canvas
// atlases; each instance picks its cell. Backlit at night.
import * as THREE from 'three/webgpu';
import { attribute, texture, uv, vec2, float, floor } from 'three/tsl';
import { SIGN_H, SIGN_V } from '../world/gen.js';

const H_LABELS = [
  '편의점', '카페', '치킨', '노래방', '약국', 'PC방', '김밥천국', '떡볶이', '삼겹살', '고깃집', '호프', '포장마차',
  '내과의원', '치과', '안경원', '수학학원', '미용실', '부동산', '은행', '베이커리', '꽃집', '분식', '국밥', '냉면',
  '커피', '마트', '휴대폰', '모텔', '찜질방', '당구장', '헬스클럽', '세탁소', '왕갈비', '순대국', '칼국수', '족발보쌈',
  '닭갈비', '감자탕', '라멘', '마라탕', '네일샵', '한의원', '영어학원', '태권도', '코인노래방', '만두', '곱창', '인형뽑기',
];
const V_LABELS = [
  '약국', '치과', '학원', '노래방', '당구장', '헬스', '모텔', '병원', '안과', '한의원', '피아노', '태권도',
  '미용실', '호프', '소주', '고기', '치킨', '카페', '네일', '찜질방', '사우나', '부동산', '세탁', '만화방',
  '오락실', '볼링', '수학', '영어', '미술', '안경', '국밥', '횟집',
];
const SCHEMES = [
  ['#d32f2f', '#ffffff'], ['#1565c0', '#ffffff'], ['#ffd600', '#b71c1c'], ['#2e7d32', '#ffffff'], ['#ffffff', '#d32f2f'],
  ['#212121', '#ffeb3b'], ['#ef6c00', '#ffffff'], ['#6a1b9a', '#ffffff'], ['#00838f', '#ffffff'], ['#ffffff', '#1565c0'],
  ['#c2185b', '#ffffff'], ['#111111', '#ffffff'], ['#fff3c4', '#3e2723'], ['#004d40', '#ffeb3b'],
];
const FONT = "'Apple SD Gothic Neo', 'Noto Sans KR', 'Malgun Gothic', 'Nanum Gothic', sans-serif";

function atlas(labels, cols, rows, cw, ch, vertical) {
  const c = document.createElement('canvas');
  c.width = cols * cw; c.height = rows * ch;
  const x = c.getContext('2d');
  labels.forEach((text, i) => {
    const col = i % cols, row = Math.floor(i / cols);
    const ox = col * cw, oy = row * ch;
    const [bg, fg] = SCHEMES[(i * 7 + (vertical ? 3 : 0)) % SCHEMES.length];
    x.fillStyle = bg; x.fillRect(ox, oy, cw, ch);
    x.strokeStyle = 'rgba(0,0,0,0.35)'; x.lineWidth = 6; x.strokeRect(ox + 3, oy + 3, cw - 6, ch - 6);
    x.fillStyle = fg; x.textAlign = 'center'; x.textBaseline = 'middle';
    if (!vertical) {
      let size = 88;
      x.font = `800 ${size}px ${FONT}`;
      const w = x.measureText(text).width;
      if (w > cw * 0.88) { size *= (cw * 0.88) / w; x.font = `800 ${size}px ${FONT}`; }
      x.fillText(text, ox + cw / 2, oy + ch / 2 + 4);
    } else {
      const chars = [...text];
      const step = Math.min(110, (ch * 0.9) / chars.length);
      x.font = `800 ${Math.min(96, step * 0.92)}px ${FONT}`;
      chars.forEach((ch1, k) => x.fillText(ch1, ox + cw / 2, oy + ch / 2 + (k - (chars.length - 1) / 2) * step + 4));
    }
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  return t;
}

function signMaterial(tex, cols, rows, atmosphere) {
  const u = atmosphere.uniforms;
  const label = attribute('aLabel', 'float');
  const col = label.mod(cols), row = floor(label.div(cols));
  const st = uv().add(vec2(col, float(rows - 1).sub(row))).div(vec2(cols, rows));
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.45, metalness: 0 });
  const c = texture(tex, st).rgb;
  m.colorNode = c;
  m.emissiveNode = c.mul(u.lamps.mul(1.8).add(0.06));
  return m;
}

export function createSignKit({ atmosphere }) {
  if (H_LABELS.length !== SIGN_H || V_LABELS.length !== SIGN_V) console.warn('sign label counts out of step with gen.js');
  const hTex = atlas(H_LABELS, 4, 12, 512, 128, false);
  const vTex = atlas(V_LABELS, 16, 2, 128, 512, true);
  const hMat = signMaterial(hTex, 4, 12, atmosphere);
  const vMat = signMaterial(vTex, 16, 2, atmosphere);
  const plane = new THREE.PlaneGeometry(1, 1);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);

  /** Signs for one chunk from packed records [x, y, z, w, h, yaw, label, vertical] → up to two meshes. */
  function build(arr) {
    const out = [];
    const n = arr.length / 8;
    for (const vertical of [0, 1]) {
      const list = [];
      for (let i = 0; i < n; i++) if (arr[i * 8 + 7] === vertical) list.push(i);
      if (!list.length) continue;
      const g = plane.clone();
      const labels = new Float32Array(list.length);
      const mesh = new THREE.InstancedMesh(g, vertical ? vMat : hMat, list.length);
      list.forEach((i, k) => {
        const o = i * 8;
        q.setFromAxisAngle(up, arr[o + 5]);
        m4.compose(p.set(arr[o], arr[o + 1], arr[o + 2]), q, s.set(arr[o + 3], arr[o + 4], 1));
        mesh.setMatrixAt(k, m4);
        labels[k] = arr[o + 6];
      });
      g.setAttribute('aLabel', new THREE.InstancedBufferAttribute(labels, 1));
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      mesh.name = vertical ? 'signs-vertical' : 'signs';
      out.push(mesh);
    }
    return out;
  }
  return { build };
}
