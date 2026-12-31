// 原创低多边形人物与汽车建模（程序化拼装，无第三方模型）。
// 静态部件用顶点色合并几何，压低 Draw Calls（人物 5 个网格/人，汽车约 8 个网格/辆）。
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/** 侧面轮廓挤出：shape X=车长方向（+X 为车头），挤出后旋转到车头朝 -Z。 */
function extrudeProfile(points: Array<[number, number]>, width: number, bevel: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) shape.lineTo(points[i][0], points[i][1]);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * 0.85,
    bevelSegments: 2, steps: 1, curveSegments: 6,
  });
  geo.translate(0, 0, -(width - bevel * 2) / 2);
  geo.rotateY(Math.PI / 2);
  return geo;
}

const matCache = new Map<string, THREE.MeshStandardMaterial>();
function mat(color: number, rough = 0.85): THREE.MeshStandardMaterial {
  const key = `${color}/${rough}`;
  let m = matCache.get(key);
  if (!m) { m = new THREE.MeshStandardMaterial({ color, roughness: rough }); matCache.set(key, m); }
  return m;
}

/** 给几何刷纯色顶点色并变换到指定位置，供合并。 */
function colored(geo: THREE.BufferGeometry, color: number, x = 0, y = 0, z = 0, rx = 0, sx = 1, sy = 1, sz = 1, ry = 0, rz = 0): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy, sz),
  );
  g.applyMatrix4(m);
  return g;
}

const vertexMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.05 });

export interface Person {
  group: THREE.Group;
  upper: THREE.Group;
  armL: THREE.Group; armR: THREE.Group;
  legL: THREE.Group; legR: THREE.Group;
  phase: number;
}

const SKIN = [0xf0bc92, 0xd69a6b, 0xa06a42, 0xf6d2ac, 0xc98a5e];
const HAIR = [0x1c1a18, 0x3a2a1a, 0x111111, 0x5a4632, 0x2b2b33, 0x8a6a42, 0xb8b4ac, 0x6e3b22];
const ACCENT = [0xe63946, 0xf59e0b, 0x2a9d8f, 0xec4899, 0x38bdf8, 0xa3e635, 0xfacc15, 0xa855f7];

// 材质区分：衣服粗糙哑光 / 皮肤头发较光滑带环境反射（两网格/躯干，合并几何不堆 Draw Call）
const clothMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.02, envMapIntensity: 0.35 });
const skinMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.0, envMapIntensity: 0.65 });

function shade(color: number, f: number): number {
  return new THREE.Color(color).multiplyScalar(f).getHex();
}
function tint(color: number, f: number): number {
  return new THREE.Color(color).lerp(new THREE.Color(0xffffff), f).getHex();
}

/** 手：掌 + 四指 + 拇指（小胶囊合并，近看有手指感）。 */
function handParts(skin: number, y: number, side: number): THREE.BufferGeometry[] {
  const parts = [colored(new THREE.SphereGeometry(0.045, 10, 8), skin, 0, y, 0, 0, 0.82, 1.25, 0.45)]; // 手掌
  for (let i = 0; i < 4; i++) {
    const fx = (i - 1.5) * 0.021;
    const fl = 0.052 - Math.abs(i - 1.5) * 0.007; // 中指最长
    parts.push(colored(new THREE.CapsuleGeometry(0.0095, fl, 2, 6), skin, fx, y - 0.055 - fl / 2, 0.004, 0.12, 1, 1, 1, 0, (i - 1.5) * 0.07));
  }
  parts.push(colored(new THREE.CapsuleGeometry(0.011, 0.04, 2, 6), skin, side * 0.042, y - 0.045, 0.018, 0.5, 1, 1, 1, 0, side * -0.7)); // 拇指
  return parts;
}

/** 肢体：袖子+袖口+前臂皮肤+手指 / 裤腿+裤脚+鞋（鞋带/鞋底/鞋跟），单网格合并。 */
function limb(color: number, len: number, r: number, skin: number, kind: 'arm' | 'leg', side: number, seed: number): THREE.Group {
  const pivot = new THREE.Group();
  const parts: THREE.BufferGeometry[] = [];
  if (kind === 'arm') {
    const shortSleeve = seed % 3 === 1; // 部分 NPC 短袖：前臂全皮肤
    const sleeveLen = shortSleeve ? len * 0.42 : len * 0.78;
    parts.push(colored(new THREE.CapsuleGeometry(r, sleeveLen, 3, 8), color, 0, -(sleeveLen / 2 + r * 0.4)));
    parts.push(colored(new THREE.CylinderGeometry(r * 1.08, r * 1.08, 0.07, 10), shade(color, 0.6), 0, -(sleeveLen + r * 0.75))); // 袖口
    const foreLen = len - sleeveLen;
    parts.push(colored(new THREE.CapsuleGeometry(r * 0.82, foreLen, 3, 8), skin, 0, -(sleeveLen + foreLen / 2 + r * 0.55))); // 前臂
    if (seed % 3 === 0 && side < 0) { // 手表（左腕）
      parts.push(colored(new THREE.TorusGeometry(r * 0.92, 0.016, 6, 14), 0x1f242c, 0, -(len + r * 0.35), 0, Math.PI / 2));
      parts.push(colored(new THREE.CylinderGeometry(0.032, 0.032, 0.018, 12), 0xd9e6f2, 0, -(len + r * 0.35), r * 0.92, Math.PI / 2));
    }
    parts.push(...handParts(skin, -(len + r * 1.15), side));
  } else {
    parts.push(colored(new THREE.CapsuleGeometry(r, len, 3, 8), color, 0, -(len / 2 + r * 0.4)));
    parts.push(colored(new THREE.BoxGeometry(0.018, len * 0.82, 0.012), shade(color, 0.72), 0, -(len / 2 + r * 0.4), r * 0.96)); // 裤线
    parts.push(colored(new THREE.CylinderGeometry(r * 1.07, r * 1.07, 0.075, 10), tint(color, 0.3), 0, -(len + r * 0.55))); // 裤脚卷边
    const shoeY = -(len + r * 1.55);
    parts.push(colored(new THREE.BoxGeometry(0.115, 0.075, 0.28), 0xe8e6df, 0, shoeY, 0.055)); // 鞋面
    parts.push(colored(new THREE.BoxGeometry(0.12, 0.032, 0.29), 0x2b2f36, 0, shoeY - 0.046, 0.055)); // 鞋底
    parts.push(colored(new THREE.BoxGeometry(0.11, 0.045, 0.06), 0x3a3f47, 0, shoeY - 0.03, -0.055)); // 鞋跟
    parts.push(colored(new THREE.BoxGeometry(0.1, 0.05, 0.07), shade(color, 0.8), 0, shoeY + 0.01, 0.17)); // 鞋头
    for (let i = 0; i < 3; i++) { // 鞋带横条
      parts.push(colored(new THREE.BoxGeometry(0.075, 0.012, 0.02), 0xf8fafc, 0, shoeY + 0.042, 0.045 + i * 0.045));
    }
  }
  const m = new THREE.Mesh(mergeGeometries(parts)!, vertexMat);
  pivot.add(m);
  return pivot;
}

/** 第三人称人物：服装网格 + 皮肤/头发网格 + 四肢。五官/发型层次/配饰按 seed 变体。 */
export function makePerson(shirt: number, pants: number, seed: number, castShadow = false): Person {
  const g = new THREE.Group();
  const skin = SKIN[seed % SKIN.length];
  const hair = HAIR[(seed * 7) % HAIR.length];
  const accent = ACCENT[(seed * 3) % ACCENT.length];
  const shirtDark = shade(shirt, 0.6), shirtLight = tint(shirt, 0.3);
  const skinDark = shade(skin, 0.88), skinLight = tint(skin, 0.18);

  // ---- 服装层（哑光）----
  const cloth: THREE.BufferGeometry[] = [
    colored(new THREE.CapsuleGeometry(0.195, 0.46, 3, 10), shirt, 0, 1.13, 0, 0, 1.18, 1, 0.76), // 躯干
    colored(new THREE.CylinderGeometry(0.215, 0.225, 0.09, 12), shirtLight, 0, 1.27, 0, 0, 1.16, 1, 0.75), // 胸前横条纹
    colored(new THREE.CylinderGeometry(0.2, 0.21, 0.07, 12), shirtDark, 0, 0.96, 0, 0, 1.16, 1, 0.76), // 衣摆
    colored(new THREE.CylinderGeometry(0.095, 0.115, 0.08, 12), shirtDark, 0, 1.475, 0), // 衣领
    colored(new THREE.BoxGeometry(0.035, 0.16, 0.018), shirtDark, -0.045, 1.42, 0.135, 0, 1, 1, 1, 0, 0.5), // V 领左
    colored(new THREE.BoxGeometry(0.035, 0.16, 0.018), shirtDark, 0.045, 1.42, 0.135, 0, 1, 1, 1, 0, -0.5), // V 领右
    colored(new THREE.CylinderGeometry(0.19, 0.205, 0.1, 12), pants, 0, 0.9, 0, 0, 1.14, 1, 0.78), // 裤腰
    colored(new THREE.CylinderGeometry(0.2, 0.205, 0.045, 12), 0x1f242c, 0, 0.935, 0, 0, 1.14, 1, 0.78), // 腰带
    colored(new THREE.BoxGeometry(0.07, 0.04, 0.02), 0xc9a227, 0, 0.935, 0.165), // 皮带扣
    colored(new THREE.BoxGeometry(0.09, 0.1, 0.018), shirtDark, -0.11, 1.3, 0.14), // 胸前口袋
    colored(new THREE.BoxGeometry(0.095, 0.028, 0.02), shirtLight, -0.11, 1.36, 0.14), // 口袋盖
    colored(new THREE.BoxGeometry(0.1, 0.09, 0.018), shade(pants, 0.75), -0.13, 0.86, 0.13, 0, 1, 1, 1, 0, 0.35), // 裤兜
    colored(new THREE.BoxGeometry(0.1, 0.09, 0.018), shade(pants, 0.75), 0.13, 0.86, 0.13, 0, 1, 1, 1, 0, -0.35),
  ];
  if (seed % 2 === 0) { // 拉链 + 拉头
    cloth.push(colored(new THREE.BoxGeometry(0.04, 0.46, 0.02), 0x111827, 0, 1.16, 0.152));
    for (let i = 0; i < 6; i++) cloth.push(colored(new THREE.BoxGeometry(0.05, 0.014, 0.012), 0x9aa1a9, 0, 0.98 + i * 0.075, 0.16));
    cloth.push(colored(new THREE.BoxGeometry(0.03, 0.055, 0.014), 0xd9a441, 0, 1.36, 0.165));
  } else { // 纽扣门襟
    cloth.push(colored(new THREE.BoxGeometry(0.055, 0.46, 0.016), shirtDark, 0, 1.16, 0.15));
    for (let i = 0; i < 4; i++) cloth.push(colored(new THREE.SphereGeometry(0.016, 8, 6), 0xf1ead8, 0, 1.02 + i * 0.11, 0.162));
  }

  // ---- 皮肤/头发层（较光滑）：头型/五官/发型层次 ----
  const head: THREE.BufferGeometry[] = [
    colored(new THREE.CylinderGeometry(0.055, 0.068, 0.13, 10), skin, 0, 1.52, 0), // 脖子
    colored(new THREE.SphereGeometry(0.138, 15, 11), skin, 0, 1.68, 0, 0, 0.92, 1.08, 0.98), // 颅骨
    colored(new THREE.SphereGeometry(0.105, 12, 9), skin, 0, 1.6, 0.022, 0, 0.86, 0.82, 0.9), // 下颌
    colored(new THREE.SphereGeometry(0.045, 10, 8), skinLight, -0.078, 1.645, 0.088), // 颧骨/脸颊
    colored(new THREE.SphereGeometry(0.045, 10, 8), skinLight, 0.078, 1.645, 0.088),
    colored(new THREE.SphereGeometry(0.032, 10, 8), skin, 0, 1.545, 0.085, 0, 1, 0.75, 0.9), // 下巴
    // 眼睛：眼白/虹膜/高光/上眼睑
    colored(new THREE.SphereGeometry(0.023, 10, 8), 0xf7f4ec, -0.049, 1.702, 0.12, 0, 1, 1.12, 0.52),
    colored(new THREE.SphereGeometry(0.023, 10, 8), 0xf7f4ec, 0.049, 1.702, 0.12, 0, 1, 1.12, 0.52),
    colored(new THREE.SphereGeometry(0.0125, 8, 6), 0x2a1a12, -0.049, 1.702, 0.135),
    colored(new THREE.SphereGeometry(0.0125, 8, 6), 0x2a1a12, 0.049, 1.702, 0.135),
    colored(new THREE.SphereGeometry(0.004, 6, 5), 0xffffff, -0.045, 1.708, 0.146),
    colored(new THREE.SphereGeometry(0.004, 6, 5), 0xffffff, 0.053, 1.708, 0.146),
    colored(new THREE.BoxGeometry(0.046, 0.009, 0.01), skinDark, -0.049, 1.726, 0.124, 0, 1, 1, 1, 0, 0.08),
    colored(new THREE.BoxGeometry(0.046, 0.009, 0.01), skinDark, 0.049, 1.726, 0.124, 0, 1, 1, 1, 0, -0.08),
    // 眉毛（带弧度两段）
    colored(new THREE.BoxGeometry(0.05, 0.011, 0.012), hair, -0.05, 1.746, 0.122, 0, 1, 1, 1, 0, 0.16),
    colored(new THREE.BoxGeometry(0.05, 0.011, 0.012), hair, 0.05, 1.746, 0.122, 0, 1, 1, 1, 0, -0.16),
    // 鼻子：鼻梁/鼻尖/鼻翼
    colored(new THREE.BoxGeometry(0.024, 0.075, 0.022), skinLight, 0, 1.688, 0.13, 0.18),
    colored(new THREE.SphereGeometry(0.021, 10, 8), skin, 0, 1.65, 0.142),
    colored(new THREE.SphereGeometry(0.011, 8, 6), skinDark, -0.02, 1.636, 0.13),
    colored(new THREE.SphereGeometry(0.011, 8, 6), skinDark, 0.02, 1.636, 0.13),
    // 嘴唇上下
    colored(new THREE.BoxGeometry(0.046, 0.009, 0.012), 0xa34a3e, 0, 1.614, 0.124),
    colored(new THREE.BoxGeometry(0.04, 0.011, 0.012), 0xb85c4e, 0, 1.601, 0.124),
    // 耳朵外耳+内耳
    colored(new THREE.SphereGeometry(0.03, 10, 8), skin, -0.128, 1.68, 0, 0, 0.48, 1, 0.78),
    colored(new THREE.SphereGeometry(0.03, 10, 8), skin, 0.128, 1.68, 0, 0, 0.48, 1, 0.78),
    colored(new THREE.SphereGeometry(0.016, 8, 6), skinDark, -0.14, 1.68, 0.004, 0, 0.4, 0.9, 0.7),
    colored(new THREE.SphereGeometry(0.016, 8, 6), skinDark, 0.14, 1.68, 0.004, 0, 0.4, 0.9, 0.7),
  ];
  // 发型层次：发顶 + 刘海发束 + 鬓角 + 后脑体积（不是头盔）
  const hairLight = tint(hair, 0.22);
  const cap = () => colored(new THREE.SphereGeometry(0.146, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.54), hair, 0, 1.71, -0.01);
  const fringe = (n: number, len: number) => {
    for (let i = 0; i < n; i++) {
      const fx = (i - (n - 1) / 2) * 0.045;
      head.push(colored(new THREE.BoxGeometry(0.042, len * (0.85 + ((i * 37 + seed) % 3) * 0.14), 0.03),
        i % 2 ? hairLight : hair, fx, 1.795 - len / 2, 0.108, 0.32, 1, 1, 1, 0, (i - (n - 1) / 2) * 0.1));
    }
  };
  const sideburns = () => {
    head.push(colored(new THREE.BoxGeometry(0.028, 0.11, 0.05), hair, -0.124, 1.685, 0.045));
    head.push(colored(new THREE.BoxGeometry(0.028, 0.11, 0.05), hair, 0.124, 1.685, 0.045));
  };
  const hairStyle = seed % 7;
  if (hairStyle === 0) { head.push(cap()); fringe(5, 0.075); sideburns(); }
  else if (hairStyle === 1) { // 长发：垂背 + 两侧发束 + 发尾
    head.push(cap()); fringe(4, 0.06);
    head.push(colored(new THREE.BoxGeometry(0.24, 0.48, 0.075), hair, 0, 1.49, -0.128));
    head.push(colored(new THREE.SphereGeometry(0.12, 12, 8), hairLight, 0, 1.27, -0.128, 0, 1, 0.55, 0.5));
    head.push(colored(new THREE.CapsuleGeometry(0.032, 0.3, 3, 8), hair, -0.128, 1.52, 0.02));
    head.push(colored(new THREE.CapsuleGeometry(0.032, 0.3, 3, 8), hairLight, 0.128, 1.52, 0.02));
  } else if (hairStyle === 2) { // 丸子头 + 碎发
    head.push(cap()); fringe(3, 0.05);
    head.push(colored(new THREE.SphereGeometry(0.064, 12, 10), hair, 0, 1.862, -0.052));
    head.push(colored(new THREE.TorusGeometry(0.045, 0.014, 6, 12), accent, 0, 1.83, -0.045, 0.7));
  } else if (hairStyle === 3) { // 莫西干：分段发脊
    for (let i = 0; i < 5; i++) {
      head.push(colored(new THREE.BoxGeometry(0.05, 0.15 - Math.abs(i - 2) * 0.02, 0.055),
        i % 2 ? hairLight : hair, 0, 1.845 - Math.abs(i - 2) * 0.012, -0.11 + i * 0.055, (i - 2) * 0.16));
    }
    head.push(colored(new THREE.SphereGeometry(0.143, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.32), shade(hair, 0.7), 0, 1.712, -0.008));
  } else if (hairStyle === 4) { // 棒球帽（帽檐/帽钮/后扣带，鬓角露出）
    head.push(cap()); sideburns();
    cloth.push(colored(new THREE.CylinderGeometry(0.15, 0.157, 0.08, 14), pants, 0, 1.772, 0));
    cloth.push(colored(new THREE.BoxGeometry(0.17, 0.018, 0.155), shade(pants, 0.78), 0, 1.742, 0.168, 0.1));
    cloth.push(colored(new THREE.SphereGeometry(0.03, 8, 6), accent, 0, 1.818, 0));
    cloth.push(colored(new THREE.BoxGeometry(0.16, 0.035, 0.02), shade(pants, 0.65), 0, 1.745, -0.145));
  } else if (hairStyle === 5) { // 侧分：斜刘海发束
    head.push(cap()); sideburns();
    for (let i = 0; i < 4; i++) {
      head.push(colored(new THREE.BoxGeometry(0.055, 0.1, 0.032), i % 2 ? hairLight : hair,
        -0.06 + i * 0.045, 1.775 - i * 0.008, 0.108, 0.3, 1, 1, 1, 0, -0.42));
    }
  } else { // 马尾：发顶 + 发圈 + 垂尾
    head.push(cap()); fringe(4, 0.06);
    head.push(colored(new THREE.SphereGeometry(0.04, 10, 8), accent, 0, 1.8, -0.135));
    head.push(colored(new THREE.CapsuleGeometry(0.045, 0.34, 3, 8), hair, 0, 1.58, -0.17, 0.22));
    head.push(colored(new THREE.SphereGeometry(0.042, 10, 8), hairLight, 0, 1.38, -0.205, 0, 0.9, 1.2, 0.9));
  }

  // ---- 配饰（seed 随机搭配，合并进服装网格）----
  if (seed % 4 === 0) { // 眼镜：镜框圈+鼻梁+镜腿
    for (const sx of [-0.049, 0.049]) cloth.push(colored(new THREE.TorusGeometry(0.034, 0.0055, 6, 18), 0x1f242c, sx, 1.702, 0.138));
    cloth.push(colored(new THREE.BoxGeometry(0.035, 0.008, 0.008), 0x1f242c, 0, 1.71, 0.138));
    cloth.push(colored(new THREE.BoxGeometry(0.008, 0.008, 0.13), 0x1f242c, -0.088, 1.712, 0.075));
    cloth.push(colored(new THREE.BoxGeometry(0.008, 0.008, 0.13), 0x1f242c, 0.088, 1.712, 0.075));
  } else if (seed % 4 === 2) { // 墨镜
    cloth.push(colored(new THREE.BoxGeometry(0.075, 0.045, 0.014), 0x11151c, -0.05, 1.702, 0.132, 0, 1, 1, 1, 0, 0.06));
    cloth.push(colored(new THREE.BoxGeometry(0.075, 0.045, 0.014), 0x11151c, 0.05, 1.702, 0.132, 0, 1, 1, 1, 0, -0.06));
    cloth.push(colored(new THREE.BoxGeometry(0.04, 0.01, 0.01), 0x11151c, 0, 1.714, 0.132));
    cloth.push(colored(new THREE.BoxGeometry(0.01, 0.01, 0.13), 0x11151c, -0.09, 1.714, 0.07));
    cloth.push(colored(new THREE.BoxGeometry(0.01, 0.01, 0.13), 0x11151c, 0.09, 1.714, 0.07));
  }
  if (seed % 5 === 0) { // 项链 + 吊坠
    cloth.push(colored(new THREE.TorusGeometry(0.085, 0.008, 6, 18), 0xd9a441, 0, 1.47, 0.02, 1.25));
    cloth.push(colored(new THREE.SphereGeometry(0.02, 8, 6), accent, 0, 1.395, 0.145));
  }
  if (seed % 6 === 0) { // 耳环
    cloth.push(colored(new THREE.TorusGeometry(0.018, 0.005, 6, 12), 0xd9a441, -0.142, 1.638, 0.004, 0, 1, 1, 1, Math.PI / 2));
  }
  if (seed % 7 === 0 && hairStyle !== 4) { // 围巾
    cloth.push(colored(new THREE.TorusGeometry(0.105, 0.042, 8, 16), accent, 0, 1.495, 0, Math.PI / 2 - 0.15));
    cloth.push(colored(new THREE.BoxGeometry(0.11, 0.3, 0.035), shade(accent, 0.85), 0.07, 1.3, 0.145, 0.08));
  }
  if (seed % 8 === 3) { // 头戴耳机
    cloth.push(colored(new THREE.TorusGeometry(0.145, 0.018, 6, 18, Math.PI), 0x1f242c, 0, 1.7, 0, 0, 1, 1, 1, 0));
    cloth.push(colored(new THREE.CylinderGeometry(0.055, 0.055, 0.04, 12), accent, -0.14, 1.68, 0, 0, 1, 1, 1, 0, Math.PI / 2));
    cloth.push(colored(new THREE.CylinderGeometry(0.055, 0.055, 0.04, 12), accent, 0.14, 1.68, 0, 0, 1, 1, 1, 0, Math.PI / 2));
  }
  if (seed % 4 === 1) { // 双肩包 + 肩带 + 拉链
    cloth.push(colored(new THREE.BoxGeometry(0.34, 0.44, 0.17), 0x334155, 0, 1.16, -0.24));
    cloth.push(colored(new THREE.BoxGeometry(0.26, 0.2, 0.05), 0x475569, 0, 1.02, -0.34));
    cloth.push(colored(new THREE.BoxGeometry(0.3, 0.025, 0.02), accent, 0, 1.32, -0.33));
    cloth.push(colored(new THREE.BoxGeometry(0.07, 0.3, 0.02), 0x1f2937, -0.12, 1.3, 0.15));
    cloth.push(colored(new THREE.BoxGeometry(0.07, 0.3, 0.02), 0x1f2937, 0.12, 1.3, 0.15));
  } else if (seed % 5 === 2) { // 托特包（侧挎）
    cloth.push(colored(new THREE.BoxGeometry(0.09, 0.34, 0.3), accent, -0.32, 0.92, 0.02));
    cloth.push(colored(new THREE.BoxGeometry(0.03, 0.42, 0.03), shade(accent, 0.7), -0.3, 1.28, 0.1, 0, 1, 1, 1, 0, 0.25));
    cloth.push(colored(new THREE.BoxGeometry(0.03, 0.42, 0.03), shade(accent, 0.7), -0.3, 1.28, -0.06, 0, 1, 1, 1, 0, 0.25));
  }
  if (seed % 5 === 2) { // 长裙 + 裙摆边
    cloth.push(colored(new THREE.CylinderGeometry(0.2, 0.34, 0.52, 14, 1, true), shirt, 0, 0.68, 0));
    cloth.push(colored(new THREE.CylinderGeometry(0.335, 0.35, 0.05, 14, 1, true), shirtDark, 0, 0.445, 0));
  }

  const upper = new THREE.Group();
  const clothMesh = new THREE.Mesh(mergeGeometries(cloth)!, clothMat);
  const headMesh = new THREE.Mesh(mergeGeometries(head)!, skinMat);
  clothMesh.castShadow = castShadow;
  headMesh.castShadow = castShadow;
  upper.add(clothMesh, headMesh);
  g.add(upper);
  const armL = limb(shirt, 0.5, 0.056, skin, 'arm', -1, seed); armL.position.set(-0.275, 1.42, 0);
  const armR = limb(shirt, 0.5, 0.056, skin, 'arm', 1, seed); armR.position.set(0.275, 1.42, 0);
  const legL = limb(pants, 0.62, 0.078, skin, 'leg', -1, seed); legL.position.set(-0.11, 0.88, 0);
  const legR = limb(pants, 0.62, 0.078, skin, 'leg', 1, seed); legR.position.set(0.11, 0.88, 0);
  g.add(armL, armR, legL, legR);
  g.traverse((o) => { if (o instanceof THREE.Mesh) o.castShadow = castShadow; });
  return { group: g, upper, armL, armR, legL, legR, phase: seed * 1.7 };
}

/** 摆动四肢；speedFactor 0=站立，1=走，~1.9=跑。摆臂/起伏/扭腰随速度自然过渡，待机呼吸。 */
export function animatePerson(p: Person, dt: number, speedFactor: number): void {
  if (speedFactor > 0.02) p.phase += dt * (4.2 + speedFactor * 4.6);
  const run = speedFactor > 1.2;
  const amp = Math.min(1, speedFactor) * (run ? 0.92 : 0.55); // 走路摆臂收敛，跑步加大
  const s = Math.sin(p.phase) * amp;
  p.armL.rotation.x = s; p.armR.rotation.x = -s;
  p.legL.rotation.x = -s * 0.88; p.legR.rotation.x = s * 0.88;
  const bob = Math.abs(Math.sin(p.phase)) * 0.032 * Math.min(1.6, speedFactor);
  const breathe = speedFactor <= 0.02 ? Math.sin(performance.now() * 0.0016 + p.phase) * 0.006 : 0;
  p.upper.position.y = bob + breathe;
  p.upper.rotation.x = run ? 0.13 : speedFactor > 0.1 ? 0.045 : 0; // 跑动前倾
  p.upper.rotation.y = Math.sin(p.phase) * 0.07 * Math.min(1, speedFactor); // 走跑扭腰
  p.armL.rotation.z = 0.07 + Math.max(0, s) * 0.05; // 手臂自然外张+随摆动微张
  p.armR.rotation.z = -0.07 - Math.max(0, -s) * 0.05;
}

export interface Car {
  group: THREE.Group;
  wheelSpins: THREE.Group[];
  frontWheels: THREE.Group[];
  headlightMat: THREE.MeshStandardMaterial;
  taillightMat: THREE.MeshStandardMaterial;
  heading: number;   // 朝向角（弧度，0 = -Z）
  speed: number;     // m/s，正为前进
  steer: number;     // -1..1
  radius: number;    // 碰撞半径
  detail: THREE.Group; // 远距离可隐藏的细节（简单 LOD）
  pitch: number; roll: number; prevSpeed: number; // 悬挂反馈
}

// 全局共享车灯材质：昼夜统一调亮度，省材质切换；玩家车单独克隆尾灯以便刹车变亮。
export const sharedHeadlightMat = new THREE.MeshStandardMaterial({ color: 0xfff6d8, emissive: 0xffeeb0, emissiveIntensity: 0.25, roughness: 0.3 });
export const sharedTaillightMat = new THREE.MeshStandardMaterial({ color: 0x7f1d1d, emissive: 0xef4444, emissiveIntensity: 0.35, roughness: 0.3 });

/** 现代轿车：清漆感车漆（低粗糙+环境反射）+ 深色玻璃 + 合并网格。 */
export function makeCar(color: number, sporty = false, ownTaillight = false): Car {
  const g = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({ color, roughness: 0.34, metalness: 0.08, clearcoat: 0.85, clearcoatRoughness: 0.16, envMapIntensity: 1.35 });
  const dark = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.07, metalness: 0.82, envMapIntensity: 1.9 });
  const beltY = sporty ? 0.8 : 0.88;
  const roofY = sporty ? 1.22 : 1.36;
  // 下车身：引擎盖/腰线/行李厢轮廓挤出 + 倒角，告别方块玩具车
  const lowerProfile: Array<[number, number]> = [
    [2.34, 0.4], [2.3, 0.6], [2.02, beltY - 0.1], [1.15, beltY - 0.02], [-0.95, beltY],
    [-1.95, beltY + 0.02], [-2.3, beltY - 0.08], [-2.34, 0.46], [-2.18, 0.3], [2.16, 0.28],
  ];
  // 玻璃座舱：挡风玻璃/车顶/后窗斜面
  const cabinProfile: Array<[number, number]> = [
    [1.08, beltY - 0.04], [0.42, roofY], [-0.58, roofY + 0.02], [-1.3, beltY + 0.02], [-1.42, beltY - 0.04],
  ];
  const paintGeo = mergeGeometries([
    colored(extrudeProfile(lowerProfile, 1.86, 0.09), 0xffffff),
    colored(new RoundedBoxGeometry(1.5, 0.09, 1.55, 2, 0.04), 0xffffff, 0, roofY + 0.045, 0.1),
    colored(new RoundedBoxGeometry(0.1, 0.13, 0.22, 2, 0.035), 0xffffff, -0.99, beltY + 0.18, -0.92),
    colored(new RoundedBoxGeometry(0.1, 0.13, 0.22, 2, 0.035), 0xffffff, 0.99, beltY + 0.18, -0.92),
  ])!;
  paint.vertexColors = true;
  const body = new THREE.Mesh(paintGeo, paint);
  body.castShadow = true;
  g.add(body);

  const darkParts = [
    colored(extrudeProfile(cabinProfile, 1.62, 0.07), 0x10161f),
    colored(new THREE.BoxGeometry(0.95, 0.2, 0.06), 0x14161a, 0, 0.5, -2.36), // 格栅
    colored(new THREE.BoxGeometry(1.88, 0.15, 4.6), 0x191c20, 0, 0.3, 0), // 下裙边
    colored(new THREE.BoxGeometry(1.66, 0.045, 0.04), 0xc7cedb, 0, beltY + 0.03, -1.06), // 窗框镀铬
  ];
  // 门线 + 门把手（两侧）
  for (const sx of [-0.945, 0.945]) {
    darkParts.push(colored(new THREE.BoxGeometry(0.015, 0.52, 0.025), 0x0c0e11, sx, 0.62, -0.12));
    darkParts.push(colored(new THREE.BoxGeometry(0.015, 0.52, 0.025), 0x0c0e11, sx, 0.62, 0.98));
    darkParts.push(colored(new THREE.BoxGeometry(0.02, 0.035, 0.2), 0xd4dae4, sx, 0.8, 0.72));
    darkParts.push(colored(new THREE.BoxGeometry(0.02, 0.035, 0.2), 0xd4dae4, sx, 0.8, -0.38));
  }
  if (sporty) {
    darkParts.push(colored(new THREE.BoxGeometry(1.78, 0.055, 0.4), 0x14161a, 0, 1.02, 2.24, -0.1));
    darkParts.push(colored(new THREE.BoxGeometry(0.08, 0.2, 0.3), 0x14161a, -0.7, 0.92, 2.22));
    darkParts.push(colored(new THREE.BoxGeometry(0.08, 0.2, 0.3), 0x14161a, 0.7, 0.92, 2.22));
  }
  const cabin = new THREE.Mesh(mergeGeometries(darkParts)!, dark);
  cabin.castShadow = true;
  g.add(cabin);

  const detail = new THREE.Group(); // LOD：远处隐藏后视镜已并入车身，这里放排气/牌照
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.14, 0.03), mat(0xe2e8f0, 0.5));
  plate.position.set(0, 0.54, 2.35);
  detail.add(plate);
  g.add(detail);

  const taillightMat = ownTaillight ? sharedTaillightMat.clone() : sharedTaillightMat;
  const hlGeo = mergeGeometries([
    colored(new THREE.BoxGeometry(0.44, 0.13, 0.07), 0xffffff, -0.6, 0.68, -2.34, 0, 1, 1, 1, 0.35),
    colored(new THREE.BoxGeometry(0.44, 0.13, 0.07), 0xffffff, 0.6, 0.68, -2.34, 0, 1, 1, 1, -0.35),
  ])!;
  const tlGeo = mergeGeometries([
    colored(new THREE.BoxGeometry(0.48, 0.12, 0.06), 0xffffff, -0.6, 0.76, 2.33),
    colored(new THREE.BoxGeometry(0.48, 0.12, 0.06), 0xffffff, 0.6, 0.76, 2.33),
  ])!;
  g.add(new THREE.Mesh(hlGeo, sharedHeadlightMat), new THREE.Mesh(tlGeo, taillightMat));

  const tyreGeo = new THREE.TorusGeometry(0.245, 0.105, 9, 20);
  tyreGeo.rotateY(Math.PI / 2); // 轴线转到 X
  const hubGeo = new THREE.CylinderGeometry(0.09, 0.09, 0.27, 10);
  hubGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.TorusGeometry(0.2, 0.028, 6, 18);
  rimGeo.rotateY(Math.PI / 2);
  const wheelGeo = mergeGeometries([
    colored(tyreGeo, 0x101114),
    colored(hubGeo, 0x9aa3b2),
    colored(rimGeo, 0x8b95a5),
    colored(new THREE.BoxGeometry(0.22, 0.38, 0.04), 0x8b95a5, 0, 0, 0, 0),
    colored(new THREE.BoxGeometry(0.22, 0.38, 0.04), 0x8b95a5, 0, 0, 0, Math.PI / 3),
    colored(new THREE.BoxGeometry(0.22, 0.38, 0.04), 0x8b95a5, 0, 0, 0, (Math.PI * 2) / 3),
  ])!;
  const wheelSpins: THREE.Group[] = [];
  const frontWheels: THREE.Group[] = [];
  const wheelPos: Array<[number, number, boolean]> = [
    [-0.86, -1.5, true], [0.86, -1.5, true], [-0.86, 1.5, false], [0.86, 1.5, false],
  ];
  for (const [x, z, front] of wheelPos) {
    const pivot = new THREE.Group();
    pivot.position.set(x, 0.34, z);
    const spin = new THREE.Group();
    const w = new THREE.Mesh(wheelGeo, vertexMat);
    w.castShadow = true;
    spin.add(w);
    pivot.add(spin);
    g.add(pivot);
    wheelSpins.push(spin);
    if (front) frontWheels.push(pivot);
  }
  g.rotation.order = 'YXZ';
  return { group: g, wheelSpins, frontWheels, headlightMat: sharedHeadlightMat, taillightMat, heading: 0, speed: 0, steer: 0, radius: 1.55, detail, pitch: 0, roll: 0, prevSpeed: 0 };
}

export function spinWheels(car: Car, dt: number): void {
  // 车头朝 -Z：前进时轮顶向 -Z 转，绕 +X 轴为负角（此前符号反了，轮子倒着滚）
  for (const s of car.wheelSpins) s.rotation.x -= (car.speed * dt) / 0.35;
  // 转向：steer>0 向右打，前轮朝 +X 偏（绕 Y 负角）；阿克曼几何内侧轮转角更大
  // frontWheels 顺序为 [左, 右]
  const base = -car.steer * 0.46;
  car.frontWheels.forEach((fw, i) => {
    const inner = (car.steer > 0 && i === 1) || (car.steer < 0 && i === 0);
    fw.rotation.y = base * (inner ? 1.14 : 0.88);
  });
}
