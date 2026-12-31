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
  upper: THREE.Mesh;
  armL: THREE.Group; armR: THREE.Group;
  legL: THREE.Group; legR: THREE.Group;
  phase: number;
}

const SKIN = [0xf0bc92, 0xd69a6b, 0xa06a42, 0xf6d2ac];
const HAIR = [0x1c1a18, 0x3a2a1a, 0x111111, 0x5a4632, 0x2b2b33];

function limb(color: number, len: number, r: number, endColor?: number, shoe = false): THREE.Group {
  const pivot = new THREE.Group();
  const parts = [colored(new THREE.CapsuleGeometry(r, len, 3, 8), color, 0, -(len / 2 + r * 0.4))];
  if (endColor !== undefined) parts.push(colored(new THREE.SphereGeometry(r * 0.92, 10, 8), endColor, 0, -(len + r * 1.15)));
  if (shoe) parts.push(colored(new THREE.BoxGeometry(0.11, 0.07, 0.27), 0xe8e6df, 0, -(len + r * 1.55), 0.055)); // 浅色运动鞋
  const m = new THREE.Mesh(mergeGeometries(parts)!, vertexMat); // 单网格/肢体，压 Draw Calls
  pivot.add(m);
  return pivot;
}

/** 第三人称人物：躯干+头+发合并为一个网格，四肢以肩髋为轴摆动。 */
export function makePerson(shirt: number, pants: number, seed: number, castShadow = false): Person {
  const g = new THREE.Group();
  const skin = SKIN[seed % SKIN.length];
  const hair = HAIR[(seed * 7) % HAIR.length];
  const parts = [
    colored(new THREE.CapsuleGeometry(0.195, 0.46, 4, 12), shirt, 0, 1.13, 0, 0, 1.18, 1, 0.76), // 躯干
    colored(new THREE.CylinderGeometry(0.055, 0.065, 0.12, 8), skin, 0, 1.52, 0), // 脖子
    colored(new THREE.SphereGeometry(0.138, 18, 14), skin, 0, 1.68, 0, 0, 0.92, 1.08, 0.98), // 头（真实比例）
    colored(new THREE.SphereGeometry(0.145, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.52), hair, 0, 1.705, -0.008),
    colored(new THREE.CylinderGeometry(0.19, 0.205, 0.1, 12), pants, 0, 0.9, 0, 0, 1.14, 1, 0.78), // 裤腰
    colored(new THREE.BoxGeometry(0.045, 0.46, 0.02), 0x111827, 0, 1.16, 0.152), // 拉链
    // 简单五官（小几何合并进躯干网格，不加 Draw Call）：双眼/眉毛/嘴，脸朝 +Z
    colored(new THREE.SphereGeometry(0.016, 8, 6), 0x14100d, -0.048, 1.7, 0.128),
    colored(new THREE.SphereGeometry(0.016, 8, 6), 0x14100d, 0.048, 1.7, 0.128),
    colored(new THREE.BoxGeometry(0.045, 0.01, 0.012), hair, -0.048, 1.74, 0.128, 0, 1, 1, 1, 0, 0.12),
    colored(new THREE.BoxGeometry(0.045, 0.01, 0.012), hair, 0.048, 1.74, 0.128, 0, 1, 1, 1, 0, -0.12),
    colored(new THREE.BoxGeometry(0.04, 0.011, 0.012), 0x9c4a3c, 0, 1.615, 0.132),
    colored(new THREE.SphereGeometry(0.02, 8, 6), skin, 0, 1.66, 0.14), // 鼻尖
  ];
  if (seed % 3 === 0) { // 棒球帽
    parts.push(colored(new THREE.CylinderGeometry(0.148, 0.152, 0.07, 14), pants, 0, 1.76, 0));
    parts.push(colored(new THREE.BoxGeometry(0.16, 0.02, 0.14), pants, 0, 1.735, 0.16));
  }
  if (seed % 4 === 1) { // 双肩包
    parts.push(colored(new THREE.BoxGeometry(0.34, 0.44, 0.17), 0x334155, 0, 1.16, -0.24));
    parts.push(colored(new THREE.BoxGeometry(0.26, 0.2, 0.05), 0x475569, 0, 1.02, -0.34));
  }
  if (seed % 5 === 2) { // 长裙轮廓
    parts.push(colored(new THREE.CylinderGeometry(0.2, 0.34, 0.52, 14, 1, true), shirt, 0, 0.68, 0));
  }
  const upper = mergeGeometries(parts)!;
  const torso = new THREE.Mesh(upper, vertexMat);
  torso.castShadow = castShadow;
  g.add(torso);
  const armL = limb(shirt, 0.5, 0.056, skin); armL.position.set(-0.275, 1.42, 0);
  const armR = limb(shirt, 0.5, 0.056, skin); armR.position.set(0.275, 1.42, 0);
  const legL = limb(pants, 0.62, 0.078, undefined, true); legL.position.set(-0.11, 0.88, 0);
  const legR = limb(pants, 0.62, 0.078, undefined, true); legR.position.set(0.11, 0.88, 0);
  g.add(armL, armR, legL, legR);
  g.traverse((o) => { if (o instanceof THREE.Mesh) o.castShadow = castShadow; });
  return { group: g, upper: torso, armL, armR, legL, legR, phase: seed * 1.7 };
}

/** 摆动四肢；speedFactor 0=站立，1=走，~1.9=跑。 */
export function animatePerson(p: Person, dt: number, speedFactor: number): void {
  if (speedFactor > 0.02) p.phase += dt * (4.2 + speedFactor * 4.6);
  const amp = Math.min(1, speedFactor) * (speedFactor > 1.2 ? 0.95 : 0.62);
  const s = Math.sin(p.phase) * amp;
  p.armL.rotation.x = s; p.armR.rotation.x = -s;
  p.legL.rotation.x = -s * 0.9; p.legR.rotation.x = s * 0.9;
  const bob = Math.abs(Math.sin(p.phase)) * 0.035 * Math.min(1.6, speedFactor);
  p.upper.position.y = bob;
  p.upper.rotation.x = speedFactor > 1.2 ? 0.13 : speedFactor > 0.1 ? 0.045 : 0; // 跑动前倾
  p.armL.rotation.z = 0.07; p.armR.rotation.z = -0.07; // 手臂自然外张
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
