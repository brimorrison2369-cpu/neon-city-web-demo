// 可进入室内建筑：样板街四家店（云端咖啡 / 星野酒店 / 霓虹酒吧 / 夜市大排档）
// 房间在立面面板之后（x 从 11.25 向内 8.6m），城市楼体在 city.ts 对应区域退到 20.7m 让出空间。
// 家具程序化建模按材质合并（每间约 8 个网格），远处/驾驶时裁剪陈设守性能。
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Aabb } from './city';
import { makePerson, type Person } from './characters';
import { signTexture } from './textures';

export interface InteriorDef {
  id: string;
  name: string;
  side: 1 | -1; // +1 东侧（x>0），-1 西侧
  zc: number; // 样板街面板中心 z（与 sample.ts 的 zc=-79+i*14 对齐）
  doorV: number; // 门在面板内的 z 偏移
  color: string;
  item: string;
  price: number;
  actionLabel: string;
  greet: string;
  thanks: string;
  staffShirt: number;
  staffPants: number;
  customerShirt: number;
}

export const INTERIOR_DEFS: InteriorDef[] = [
  {
    id: 'cafe', name: '云端咖啡', side: 1, zc: -37, doorV: 0, color: '#22d3ee',
    item: '拿铁咖啡', price: 25, actionLabel: '买咖啡 $25',
    greet: '欢迎光临云端咖啡！', thanks: '您的拿铁，慢用～',
    staffShirt: 0x0e7490, staffPants: 0x292524, customerShirt: 0xf59e0b,
  },
  {
    id: 'hotel', name: '星野酒店', side: 1, zc: -23, doorV: 3, color: '#fbbf24',
    item: '休息一晚', price: 80, actionLabel: '入住 $80',
    greet: '星野酒店，晚上好。', thanks: '房间开好了，晚安。',
    staffShirt: 0x1e3a5f, staffPants: 0x111827, customerShirt: 0xec4899,
  },
  {
    id: 'bar', name: '霓虹酒吧', side: -1, zc: -51, doorV: 0, color: '#e879f9',
    item: '霓虹特调', price: 40, actionLabel: '点酒 $40',
    greet: '进来坐，今晚有特调。', thanks: '霓虹特调，请慢用。',
    staffShirt: 0x581c87, staffPants: 0x18181b, customerShirt: 0x14b8a6,
  },
  {
    id: 'market', name: '夜市大排档', side: -1, zc: -37, doorV: 0, color: '#fb7185',
    item: '烤串套餐', price: 30, actionLabel: '点餐 $30',
    greet: '大排档，烤串现烤！', thanks: '烤串好了，小心烫！',
    staffShirt: 0xb91c1c, staffPants: 0x3f3f46, customerShirt: 0x65a30d,
  },
];

export const ROOM_DEPTH = 8.6; // 立面内侧向内深度
export const ROOM_HALF_W = 6.4; // 房间半宽（z 方向）
export const FLOOR_Y = 0.24;

export interface StaffNpc {
  group: THREE.Group;
  pos: THREE.Vector3;
  bubbleCd: number;
  phase: number;
}

export interface InteriorRoom {
  def: InteriorDef;
  group: THREE.Group;
  detail: THREE.Group;
  light: THREE.PointLight;
  staff: StaffNpc;
  customer: StaffNpc;
  doorPos: THREE.Vector3;
  interactPos: THREE.Vector3;
  center: THREE.Vector3;
  doorOpen: boolean;
  doorAngle: number;
  doorPivot: THREE.Group;
  doorCollider: Aabb; // 关门挡路 / 开门移走（对象引用被主循环碰撞表共享）
  lightOn: boolean;
  switchPos: THREE.Vector3;
}

/** 可坐/可躺点位（世界坐标）：椅子/沙发/吧凳/塑料凳/长椅/沙发床。 */
export interface Seat {
  pos: THREE.Vector3; // 座面中心（y=座面高）
  faceYaw: number; // 坐下后人物朝向（模型面朝 +Z，yaw=atan2(fx,fz)）
  kind: 'sit' | 'lie';
  label: string;
}

export interface Interiors {
  group: THREE.Group;
  rooms: InteriorRoom[];
  seats: Seat[];
  wallColliders: Aabb[];
  furnitureColliders: Aabb[];
  doorBlockers: Aabb[]; // 只挡汽车（车不能挤进店里）
  doorColliders: Aabb[]; // 关门时挡人，开门移走
  roomAt: (x: number, z: number) => InteriorRoom | null;
  toggleDoor: (room: InteriorRoom) => boolean;
  update: (dt: number, playerPos: THREE.Vector3, driving: boolean, elapsed: number) => void;
}

// ---------- 几何合并小工具（顶点色） ----------
function colored(geo: THREE.BufferGeometry, color: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  g.applyMatrix4(new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy, sz),
  ));
  return g;
}

const matteMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.04 });
const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true });
const glassMat = new THREE.MeshPhysicalMaterial({
  color: 0x9fc8dd, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.32, envMapIntensity: 1.6,
});

/** 房间局部坐标：u 向内深度（0=立面内侧），v 沿街（z 偏移），y 世界高度。 */
class RoomBuilder {
  matte: THREE.BufferGeometry[] = [];
  glow: THREE.BufferGeometry[] = [];
  glass: THREE.BufferGeometry[] = [];
  constructor(private side: number) {}
  private X(u: number): number { return this.side * u; }
  box(list: 'matte' | 'glow' | 'glass', u: number, y: number, v: number, du: number, dy: number, dv: number, color: number): void {
    this[list].push(colored(new THREE.BoxGeometry(du, dy, dv), color, this.X(u), y, v));
  }
  cyl(list: 'matte' | 'glow', u: number, y: number, v: number, rTop: number, rBot: number, h: number, color: number, seg = 12): void {
    this[list].push(colored(new THREE.CylinderGeometry(rTop, rBot, h, seg), color, this.X(u), y, v));
  }
  sphere(list: 'matte' | 'glow', u: number, y: number, v: number, r: number, color: number, sy = 1): void {
    this[list].push(colored(new THREE.SphereGeometry(r, 12, 9), color, this.X(u), y, v, 0, 0, 0, 1, sy, 1));
  }
  build(list: 'matte' | 'glow' | 'glass', mat: THREE.Material, shadow: boolean): THREE.Mesh | null {
    if (!this[list].length) return null;
    const m = new THREE.Mesh(mergeGeometries(this[list])!, mat);
    m.castShadow = shadow;
    m.receiveShadow = true;
    return m;
  }
}

function floorTexture(kind: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  if (kind === 'hotel') { // 大理石瓷砖
    g.fillStyle = '#cfd4d8'; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 700; i++) {
      g.fillStyle = `rgba(${140 + Math.random() * 60},${150 + Math.random() * 50},${160 + Math.random() * 50},0.25)`;
      g.fillRect(Math.random() * 256, Math.random() * 256, 14, 2);
    }
    g.strokeStyle = '#8b939c'; g.lineWidth = 3;
    for (let i = 0; i <= 256; i += 128) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(256, i); g.stroke(); }
  } else if (kind === 'market') { // 棋盘格地砖
    for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) {
      g.fillStyle = (x + y) % 2 ? '#3f4a52' : '#d8d2c4';
      g.fillRect(x * 64, y * 64, 64, 64);
    }
    g.fillStyle = 'rgba(0,0,0,0.12)';
    for (let i = 0; i < 500; i++) g.fillRect(Math.random() * 256, Math.random() * 256, 3, 3);
  } else { // 木地板（咖啡/酒吧，酒吧更深）
    const base = kind === 'bar' ? '#4a3220' : '#8a5f3a';
    g.fillStyle = base; g.fillRect(0, 0, 256, 256);
    for (let p = 0; p < 6; p++) {
      g.fillStyle = `rgba(${kind === 'bar' ? '30,18,10' : '110,72,40'},${0.25 + (p % 3) * 0.14})`;
      g.fillRect(0, p * 43, 256, 41);
      g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(0, p * 43 + 41, 256, 2);
      g.fillRect(((p * 97) % 256), p * 43, 2, 41);
      for (let i = 0; i < 26; i++) {
        g.strokeStyle = 'rgba(60,36,18,0.35)';
        const y = p * 43 + Math.random() * 40;
        g.beginPath(); g.moveTo(0, y); g.bezierCurveTo(80, y + 3, 170, y - 3, 256, y); g.stroke();
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 4.5);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function menuTexture(title: string, lines: string[], accent: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 320;
  const g = c.getContext('2d')!;
  g.fillStyle = '#171a20'; g.fillRect(0, 0, 512, 320);
  g.strokeStyle = accent; g.lineWidth = 6; g.strokeRect(14, 14, 484, 292);
  g.fillStyle = '#ffffff'; g.textAlign = 'center';
  g.font = '900 54px system-ui, "PingFang SC", sans-serif';
  g.fillText(title, 256, 78);
  g.font = '600 36px system-ui, "PingFang SC", sans-serif';
  g.fillStyle = '#e7e5e4';
  lines.forEach((l, i) => g.fillText(l, 256, 148 + i * 52));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 把程序化人物烘焙成单个网格（店员/顾客站立，省 Draw Calls）。 */
function bakePerson(person: Person, shirt: number, pants: number, seed: number): StaffNpc {
  void shirt; void pants;
  person.armL.rotation.x = 0.25;
  person.armR.rotation.x = -0.18;
  person.group.updateMatrixWorld(true);
  const geos: THREE.BufferGeometry[] = [];
  person.group.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      const geo = o.geometry.clone();
      geo.applyMatrix4(o.matrixWorld);
      geos.push(geo.index ? geo.toNonIndexed() : geo);
    }
  });
  const mesh = new THREE.Mesh(mergeGeometries(geos)!, matteMat);
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  const group = new THREE.Group();
  group.add(mesh);
  return { group, pos: new THREE.Vector3(), bubbleCd: 0, phase: seed * 1.7 };
}

// ---------- 家具小件（写入 builder，坐标 u/v） ----------
function chair(b: RoomBuilder, u: number, v: number, faceU: number, color: number): void {
  // faceU: +1 面朝室内深处，-1 面朝门口
  b.box('matte', u, 0.7, v, 0.44, 0.07, 0.44, color);
  b.box('matte', u - faceU * 0.2, 1.02, v, 0.07, 0.62, 0.44, color);
  for (const du of [-0.18, 0.18]) for (const dv of [-0.18, 0.18]) {
    b.cyl('matte', u + du, 0.47, v + dv, 0.025, 0.025, 0.46, 0x2c2f36, 6);
  }
}
function roundTable(b: RoomBuilder, u: number, v: number, topColor: number): void {
  b.cyl('matte', u, 0.98, v, 0.58, 0.58, 0.06, topColor, 18);
  b.cyl('matte', u, 0.6, v, 0.05, 0.05, 0.72, 0x2c2f36, 8);
  b.cyl('matte', u, 0.27, v, 0.3, 0.34, 0.05, 0x2c2f36, 14);
}
function sofa(b: RoomBuilder, u: number, v: number, len: number, color: number, alongV = true): void {
  const du = alongV ? 0.95 : len, dv = alongV ? len : 0.95;
  b.box('matte', u, 0.55, v, du, 0.5, dv, color);
  b.box('matte', u + (alongV ? 0.42 : 0), 0.95, v + (alongV ? 0 : 0.42), alongV ? 0.22 : len, 0.85, alongV ? len : 0.22, color);
  for (const s of [-1, 1]) {
    b.box('matte', u + (alongV ? 0 : s * (len / 2 - 0.12)), 0.78, v + (alongV ? s * (len / 2 - 0.12) : 0),
      alongV ? 0.95 : 0.24, 0.62, alongV ? 0.24 : 0.95, color);
  }
  const cush = new THREE.Color(color).offsetHSL(0, 0, 0.07).getHex();
  for (let i = 0; i < Math.floor(len / 0.95); i++) {
    const off = -len / 2 + 0.55 + i * 0.95;
    b.box('matte', u - (alongV ? 0.08 : 0) + (alongV ? 0 : off), 0.83, v + (alongV ? off : -0.08),
      alongV ? 0.72 : 0.88, 0.14, alongV ? 0.88 : 0.72, cush);
  }
}
function plant(b: RoomBuilder, u: number, v: number, s = 1): void {
  b.cyl('matte', u, FLOOR_Y + 0.26 * s, v, 0.3 * s, 0.23 * s, 0.52 * s, 0x9a4a2e, 12);
  b.cyl('matte', u, FLOOR_Y + 0.75 * s, v, 0.035, 0.05, 0.55 * s, 0x4a3826, 6);
  b.sphere('matte', u, FLOOR_Y + 1.25 * s, v, 0.46 * s, 0x3e7d3a, 0.9);
  b.sphere('matte', u + 0.28 * s, FLOOR_Y + 1.02 * s, v + 0.2 * s, 0.32 * s, 0x4c9142, 0.9);
  b.sphere('matte', u - 0.26 * s, FLOOR_Y + 1.05 * s, v - 0.22 * s, 0.3 * s, 0x356e33, 0.9);
}
function pendant(b: RoomBuilder, u: number, v: number, shadeColor: number): void {
  b.cyl('matte', u, 3.28, v, 0.018, 0.018, 0.64, 0x1c1e24, 6);
  b.cyl('matte', u, 2.88, v, 0.09, 0.3, 0.26, shadeColor, 14);
  b.sphere('glow', u, 2.74, v, 0.09, 0xffe2b0);
}
function counter(b: RoomBuilder, u: number, v0: number, v1: number, body: number, top: number, h = 1.32): void {
  const len = v1 - v0, vc = (v0 + v1) / 2;
  b.box('matte', u, FLOOR_Y + (h - FLOOR_Y) / 2, vc, 0.85, h - FLOOR_Y, len, body);
  b.box('matte', u, h + 0.04, vc, 1.05, 0.08, len + 0.15, top);
  // 正面竖条纹饰面
  for (let v = v0 + 0.35; v < v1 - 0.2; v += 0.55) {
    b.box('matte', u - 0.44, FLOOR_Y + (h - FLOOR_Y) / 2, v, 0.03, h - FLOOR_Y - 0.18, 0.09,
      new THREE.Color(body).offsetHSL(0, 0, 0.09).getHex());
  }
}

const PALETTES: Record<string, { wall: number; accent: number; ceil: number; trim: number }> = {
  cafe: { wall: 0xe8dcc8, accent: 0x2f6f6a, ceil: 0xf3ead9, trim: 0x6b4a2f },
  hotel: { wall: 0xd9d2c4, accent: 0x33415e, ceil: 0xefe9dc, trim: 0x8a6d3b },
  bar: { wall: 0x352b42, accent: 0x1d1626, ceil: 0x241c30, trim: 0x7c3aed },
  market: { wall: 0xf0e2cc, accent: 0xb91c1c, ceil: 0xf7efdd, trim: 0x92400e },
};

export function buildInteriors(): Interiors {
  const group = new THREE.Group();
  const rooms: InteriorRoom[] = [];
  const seats: Seat[] = [];
  const wallColliders: Aabb[] = [];
  const furnitureColliders: Aabb[] = [];
  const doorBlockers: Aabb[] = [];
  const doorColliders: Aabb[] = [];

  const toAabb = (def: InteriorDef, u0: number, u1: number, v0: number, v1: number): Aabb => {
    const xa = def.side * (11.25 + u0), xb = def.side * (11.25 + u1);
    return {
      minX: Math.min(xa, xb), maxX: Math.max(xa, xb),
      minZ: def.zc + Math.min(v0, v1), maxZ: def.zc + Math.max(v0, v1),
    };
  };

  for (const def of INTERIOR_DEFS) {
    const pal = PALETTES[def.id];
    const roomGroup = new THREE.Group();
    roomGroup.position.set(def.side * 11.25, 0, def.zc);
    const shell = new RoomBuilder(def.side);
    const furn = new RoomBuilder(def.side);

    // ---- 外壳：地板/墙/天花 ----
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(ROOM_DEPTH + 0.3, ROOM_HALF_W * 2 + 0.3),
      new THREE.MeshStandardMaterial({ map: floorTexture(def.id), roughness: def.id === 'hotel' ? 0.32 : 0.72, metalness: 0.03, envMapIntensity: 0.7 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(def.side * (ROOM_DEPTH / 2), FLOOR_Y, 0);
    floor.receiveShadow = true;
    roomGroup.add(floor);
    // 门口踏步 + 地垫
    shell.box('matte', -0.55, 0.14, def.doorV, 1.1, 0.12, 2.9, 0x8f979f);
    shell.box('matte', 0.75, FLOOR_Y + 0.015, def.doorV, 1.5, 0.03, 2.2, new THREE.Color(def.color).multiplyScalar(0.32).getHex());
    // 后墙 + 侧墙 + 天花（盒体，内表面即墙面）
    shell.box('matte', ROOM_DEPTH + 0.14, 1.9, 0, 0.28, 3.8, ROOM_HALF_W * 2 + 0.6, pal.accent);
    for (const s of [-1, 1]) {
      shell.box('matte', ROOM_DEPTH / 2, 1.9, s * (ROOM_HALF_W + 0.14), ROOM_DEPTH + 0.6, 3.8, 0.28, pal.wall);
      // 墙裙
      shell.box('matte', ROOM_DEPTH / 2, 0.62, s * (ROOM_HALF_W - 0.03), ROOM_DEPTH, 0.76, 0.06, pal.trim);
    }
    shell.box('matte', ROOM_DEPTH - 0.03, 0.62, 0, 0.06, 0.76, ROOM_HALF_W * 2, pal.trim);
    shell.box('matte', ROOM_DEPTH / 2, 3.68, 0, ROOM_DEPTH + 0.6, 0.16, ROOM_HALF_W * 2 + 0.6, pal.ceil);
    for (const u of [1.6, 4.3, 7.0]) { // 天花横梁
      shell.box('matte', u, 3.52, 0, 0.24, 0.18, ROOM_HALF_W * 2, pal.trim);
    }
    // 踢脚线光带（霓虹色，夜里氛围）
    shell.box('glow', ROOM_DEPTH - 0.06, 3.34, 0, 0.05, 0.07, ROOM_HALF_W * 2 - 0.4, new THREE.Color(def.color).getHex());
    wallColliders.push(
      toAabb(def, ROOM_DEPTH, ROOM_DEPTH + 0.3, -ROOM_HALF_W - 0.3, ROOM_HALF_W + 0.3),
      toAabb(def, -0.3, ROOM_DEPTH + 0.3, ROOM_HALF_W, ROOM_HALF_W + 0.3),
      toAabb(def, -0.3, ROOM_DEPTH + 0.3, -ROOM_HALF_W - 0.3, -ROOM_HALF_W),
    );
    doorBlockers.push(toAabb(def, -0.45, 0.45, def.doorV - 1.25, def.doorV + 1.25));

    // 门口「营业中」小招牌（朝街）
    const openSign = new THREE.Mesh(
      new THREE.PlaneGeometry(1.25, 0.42),
      new THREE.MeshStandardMaterial({
        map: signTexture('营业中', def.color, 'OPEN'), emissiveMap: signTexture('营业中', def.color, 'OPEN'),
        emissive: 0xffffff, emissiveIntensity: 0.9, roughness: 0.6,
      }),
    );
    openSign.position.set(-def.side * 0.1, 2.35, def.doorV + 1.85);
    openSign.rotation.y = def.side > 0 ? -Math.PI / 2 : Math.PI / 2;
    roomGroup.add(openSign);

    // ---- 各店陈设 ----
    const addFurnCollider = (u0: number, u1: number, v0: number, v1: number) =>
      furnitureColliders.push(toAabb(def, u0, u1, v0, v1));
    // 座位注册：u/v 局部坐标 + 朝向（fu/fv 为面朝方向分量）→ 世界坐标座位
    const addSeat = (u: number, v: number, seatY: number, fu: number, fv: number, kind: 'sit' | 'lie' = 'sit', label = '坐下') => {
      seats.push({
        pos: new THREE.Vector3(def.side * (11.25 + u), seatY, def.zc + v),
        faceYaw: Math.atan2(def.side * fu, fv), kind, label,
      });
    };
    let staffU = 7.9, staffV = 0, custU = 3.4, custV = 2.6, custFace = 1;
    let interactU = 6.1, interactV = 0;

    if (def.id === 'cafe') {
      counter(furn, 7.15, -3.2, 1.6, 0x2f6f6a, 0xd9c7a7);
      addFurnCollider(6.6, 7.7, -3.3, 1.7);
      // 甜品玻璃柜
      furn.box('matte', 7.05, 1.42, -2.1, 0.7, 0.1, 1.7, 0x3f3a33);
      furn.glass.push(colored(new THREE.BoxGeometry(0.66, 0.52, 1.64), 0xffffff, def.side * 7.05, 1.72, -2.1));
      for (let i = 0; i < 6; i++) {
        furn.sphere('matte', 7.05, 1.58, -2.72 + i * 0.26, 0.09, [0xf2c14e, 0xe879a0, 0x8a5a33][i % 3], 0.75);
      }
      // 意式咖啡机
      furn.box('matte', 7.35, 1.72, 0.75, 0.62, 0.72, 1.05, 0xb9bec6);
      furn.box('matte', 7.02, 1.52, 0.75, 0.1, 0.3, 0.8, 0x2c2f36);
      for (const dv of [-0.24, 0.24]) furn.cyl('matte', 6.95, 1.34, 0.75 + dv, 0.055, 0.045, 0.1, 0xf5f0e6, 10);
      furn.box('glow', 7.02, 1.98, 0.75, 0.04, 0.07, 0.7, 0x22d3ee);
      // 菜单牌（后墙）
      const menu = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 2.1),
        new THREE.MeshStandardMaterial({ map: menuTexture('云端咖啡', ['拿铁 $25', '美式 $18', '可颂 $15'], def.color), emissiveMap: menuTexture('云端咖啡', ['拿铁 $25', '美式 $18', '可颂 $15'], def.color), emissive: 0xffffff, emissiveIntensity: 0.55, roughness: 0.7 }));
      menu.position.set(def.side * (ROOM_DEPTH - 0.05), 2.35, -0.8);
      menu.rotation.y = def.side > 0 ? -Math.PI / 2 : Math.PI / 2;
      roomGroup.add(menu);
      for (const [u, v] of [[2.3, -3.9], [2.3, 2.1], [4.4, -1.7], [4.4, 3.4]] as Array<[number, number]>) {
        roundTable(furn, u, v, 0xe8dcc4);
        chair(furn, u - 0.95, v, 1, 0x7a5230);
        chair(furn, u + 0.95, v, -1, 0x7a5230);
        furn.cyl('matte', u, 1.06, v + 0.18, 0.055, 0.045, 0.1, 0xffffff, 10);
        furnitureColliders.push(toAabb(def, u - 0.62, u + 0.62, v - 0.62, v + 0.62));
      }
      sofa(furn, 3.4, 5.72, 3.6, 0x2f6f6a);
      addFurnCollider(2.85, 3.95, 3.85, 7.0 - 0.4);
      for (const [u, v] of [[2.3, -3.9], [2.3, 2.1], [4.4, -1.7], [4.4, 3.4]] as Array<[number, number]>) {
        addSeat(u - 0.95, v, 0.74, 1, 0); // 桌边椅（面朝桌子/室内）
      }
      addSeat(3.32, 5.0, 0.9, -1, 0, 'sit', '坐沙发');
      plant(furn, 1.0, -5.7); plant(furn, 7.9, 5.6, 1.15);
      pendant(furn, 2.3, -1.6, 0x2f6f6a); pendant(furn, 4.4, 0.9, 0x2f6f6a); pendant(furn, 7.0, -0.8, 0x1f4d4a);
      staffU = 8.0; staffV = -0.6; custU = 3.35; custV = 2.1; custFace = -1;
      interactU = 6.15; interactV = -0.6;
    } else if (def.id === 'hotel') {
      counter(furn, 7.3, -3.4, 3.4, 0x33415e, 0xe8e2d2, 1.42);
      addFurnCollider(6.75, 7.85, -3.5, 3.5);
      // 前台背景墙金色竖条 + LOGO
      for (let v = -3.2; v <= 3.2; v += 0.8) furn.box('glow', ROOM_DEPTH - 0.08, 2.2, v, 0.04, 2.3, 0.07, 0xd9a441);
      const logo = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 1.15),
        new THREE.MeshStandardMaterial({ map: signTexture('星野酒店', def.color, 'STAR HOTEL'), emissiveMap: signTexture('星野酒店', def.color, 'STAR HOTEL'), emissive: 0xffffff, emissiveIntensity: 0.8, roughness: 0.6 }));
      logo.position.set(def.side * (ROOM_DEPTH - 0.07), 2.85, 0);
      logo.rotation.y = def.side > 0 ? -Math.PI / 2 : Math.PI / 2;
      roomGroup.add(logo);
      // 地毯 + 沙发区
      furn.box('matte', 3.1, FLOOR_Y + 0.02, -3.4, 3.6, 0.04, 4.4, 0x5b2333);
      sofa(furn, 4.3, -3.4, 3.4, 0x44557a, false);
      addFurnCollider(2.6, 4.85, -4.05, -2.75);
      for (const v of [-5.15, -1.65]) { // 单人扶手椅面朝沙发
        furn.box('matte', 1.9, 0.58, v, 0.85, 0.55, 0.9, 0x8a6d3b);
        furn.box('matte', 1.52, 0.98, v, 0.2, 0.85, 0.9, 0x8a6d3b);
        furnitureColliders.push(toAabb(def, 1.4, 2.4, v - 0.5, v + 0.5));
      }
      furn.box('matte', 3.1, 0.62, -3.4, 1.5, 0.09, 0.8, 0x2c2f36);
      furn.box('matte', 3.1, 0.42, -3.4, 1.3, 0.32, 0.6, 0x3a3f47);
      // 立柱 + 落地灯 + 行李车
      for (const v of [-4.6, 4.6]) {
        furn.cyl('matte', 4.6, 1.9, v, 0.3, 0.34, 3.45, 0xd9d2c4, 16);
        furn.cyl('matte', 4.6, 3.42, v, 0.42, 0.36, 0.22, 0x8a6d3b, 16);
        furnitureColliders.push(toAabb(def, 4.25, 4.95, v - 0.35, v + 0.35));
      }
      furn.cyl('matte', 1.2, 1.0, -5.7, 0.04, 0.16, 1.55, 0x8a6d3b, 10);
      furn.cyl('glow', 1.2, 1.92, -5.7, 0.24, 0.34, 0.42, 0xffe2b0, 14);
      furn.box('matte', 1.6, 0.5, 5.3, 0.9, 0.08, 1.5, 0xb9bec6);
      for (const dv of [-0.65, 0.65]) furn.cyl('matte', 1.6, 1.35, 5.3 + dv, 0.035, 0.035, 1.75, 0xd9a441, 8);
      furn.box('matte', 1.6, 2.24, 5.3, 0.08, 0.08, 1.4, 0xd9a441);
      furn.box('matte', 1.6, 0.95, 5.15, 0.62, 0.8, 0.45, 0x7c2d12);
      furn.box('matte', 1.6, 0.82, 5.75, 0.55, 0.55, 0.4, 0x1e40af);
      addFurnCollider(1.1, 2.1, 4.45, 6.15);
      // 沙发床（可躺下）：床架/床垫/枕头/毯子，靠南墙
      furn.box('matte', 4.8, 0.42, 5.2, 1.05, 0.36, 2.2, 0x33415e);
      furn.box('matte', 4.8, 0.66, 5.2, 0.98, 0.16, 2.1, 0xe8e2d2);
      furn.box('matte', 4.8, 0.78, 4.42, 0.7, 0.14, 0.42, 0xffffff); // 枕头（北端）
      furn.box('matte', 4.8, 0.72, 5.62, 1.0, 0.09, 1.25, 0x7c2d3e); // 毯子
      furn.box('matte', 4.8, 0.85, 4.12, 1.05, 0.85, 0.1, 0x8a6d3b); // 床头板
      addFurnCollider(4.2, 5.4, 4.05, 6.35);
      addSeat(4.8, 5.25, 0.74, 0, -1, 'lie', '躺下'); // 头朝北（-v）
      addSeat(1.95, -5.15, 0.86, 1, 0, 'sit', '坐扶手椅');
      addSeat(1.95, -1.65, 0.86, 1, 0, 'sit', '坐扶手椅');
      addSeat(3.75, -3.5, 0.9, 0, -1, 'sit', '坐沙发');
      addSeat(4.7, -3.5, 0.9, 0, -1, 'sit', '坐沙发');
      plant(furn, 7.9, -5.6, 1.25); plant(furn, 7.9, 5.6, 1.25);
      pendant(furn, 3.1, -3.4, 0x8a6d3b); pendant(furn, 6.2, 0, 0x8a6d3b);
      staffU = 8.05; staffV = 0.4; custU = 3.1; custV = -0.9; custFace = 1;
      interactU = 6.3; interactV = 0.4;
    } else if (def.id === 'bar') {
      counter(furn, 7.35, -4.4, 2.2, 0x241c30, 0x4a3220, 1.42);
      addFurnCollider(6.8, 7.9, -4.5, 2.3);
      furn.box('glow', 6.86, 1.28, -1.1, 0.04, 0.06, 6.4, 0xe879f9); // 吧台霓虹光带
      // 背后酒架 + 酒瓶
      for (const y of [1.75, 2.3, 2.85]) {
        furn.box('matte', 8.32, y, -1.1, 0.34, 0.06, 6.2, 0x3a2c20);
        for (let i = 0; i < 15; i++) {
          const v = -3.95 + i * 0.41;
          const col = [0x22d3ee, 0xe879f9, 0xfbbf24, 0x4ade80, 0xfb7185][(i * 7 + Math.round(y * 10)) % 5];
          furn.cyl('glow', 8.32, y + 0.22, v, 0.055, 0.07, 0.38, new THREE.Color(col).multiplyScalar(0.75).getHex(), 8);
          furn.cyl('matte', 8.32, y + 0.46, v, 0.02, 0.035, 0.12, 0xd8d2c4, 6);
        }
      }
      const neon = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 1.1),
        new THREE.MeshStandardMaterial({ map: signTexture('霓虹酒吧', def.color, 'NEON BAR'), emissiveMap: signTexture('霓虹酒吧', def.color, 'NEON BAR'), emissive: 0xffffff, emissiveIntensity: 1.1, roughness: 0.6 }));
      neon.position.set(def.side * (ROOM_DEPTH - 0.07), 3.25, -1.1);
      neon.rotation.y = def.side > 0 ? -Math.PI / 2 : Math.PI / 2;
      roomGroup.add(neon);
      for (let v = -3.9; v <= 1.8; v += 1.14) { // 吧凳
        furn.cyl('matte', 6.25, 1.06, v, 0.3, 0.3, 0.1, 0x7c2d4e, 14);
        furn.cyl('matte', 6.25, 0.62, v, 0.04, 0.04, 0.8, 0xb9bec6, 8);
        furn.cyl('matte', 6.25, 0.27, v, 0.24, 0.27, 0.05, 0x2c2f36, 12);
      }
      for (const [u, v] of [[2.6, -4.2], [2.6, 2.2], [4.6, -2.0]] as Array<[number, number]>) {
        roundTable(furn, u, v, 0x2c2438);
        chair(furn, u - 0.95, v, 1, 0x352b42);
        chair(furn, u + 0.95, v, -1, 0x352b42);
        furn.cyl('glow', u, 1.1, v + 0.15, 0.05, 0.06, 0.16, 0xe879f9, 8);
        furnitureColliders.push(toAabb(def, u - 0.62, u + 0.62, v - 0.62, v + 0.62));
      }
      sofa(furn, 3.2, 5.72, 3.8, 0x4a2545);
      addFurnCollider(2.65, 3.75, 3.85, 6.6);
      for (let v = -3.9; v <= 1.8; v += 1.14) addSeat(6.25, v, 1.11, 1, 0, 'sit', '坐吧凳');
      addSeat(3.12, 4.9, 0.9, -1, 0, 'sit', '坐沙发');
      plant(furn, 1.0, -5.7, 0.9);
      pendant(furn, 2.6, -2.0, 0x581c87); pendant(furn, 4.6, 1.6, 0x581c87); pendant(furn, 6.9, -1.1, 0x3b1259);
      staffU = 8.05; staffV = -1.1; custU = 5.35; custV = -2.76; custFace = 1;
      interactU = 5.9; interactV = -1.1;
    } else { // market 夜市大排档：货架 + 冰柜 + 餐桌
      for (const u of [3.1, 5.1]) { // 两排货架（沿 v）
        furn.box('matte', u, 1.05, -2.75, 0.72, 1.62, 4.7, 0x475569);
        for (const y of [0.55, 1.05, 1.55]) {
          furn.box('matte', u, y, -2.75, 0.92, 0.05, 4.8, 0x94a3b8);
          for (let i = 0; i < 11; i++) {
            const v = -4.85 + i * 0.42;
            const col = [0xef4444, 0xf59e0b, 0x22c55e, 0x3b82f6, 0xec4899, 0xfacc15][(i * 5 + Math.round(u * 3) + Math.round(y * 7)) % 6];
            furn.box('matte', u - 0.42, y + 0.17, v, 0.16, 0.3, 0.34, col);
            furn.box('matte', u + 0.42, y + 0.17, v + 0.12, 0.16, 0.3, 0.34, new THREE.Color(col).offsetHSL(0.08, 0, 0).getHex());
          }
        }
        addFurnCollider(u - 0.5, u + 0.5, -5.2, -0.3);
      }
      // 冰柜（侧墙）
      furn.box('matte', 3.6, 1.05, -5.95, 4.6, 1.62, 0.8, 0xe2e8f0);
      furn.glass.push(colored(new THREE.BoxGeometry(4.3, 1.3, 0.06), 0xffffff, def.side * 3.6, 1.12, -5.5));
      for (let i = 0; i < 9; i++) furn.cyl('glow', 1.8 + i * 0.45, 0.85, -5.62, 0.07, 0.07, 0.42,
        [0x38bdf8, 0xfb7185, 0xfacc15][i % 3], 8);
      addFurnCollider(1.25, 5.95, -6.4, -5.45);
      counter(furn, 7.25, 1.8, 5.2, 0xb91c1c, 0xf0e2cc, 1.3);
      addFurnCollider(6.7, 7.8, 1.7, 5.3);
      // 烤架 + 串
      furn.box('matte', 7.3, 1.5, 4.4, 0.7, 0.12, 1.5, 0x2c2f36);
      for (let i = 0; i < 6; i++) {
        furn.cyl('glow', 7.3, 1.62, 3.85 + i * 0.22, 0.035, 0.035, 0.5, 0xf97316, 6);
      }
      const menu = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 2.0),
        new THREE.MeshStandardMaterial({ map: menuTexture('夜市大排档', ['烤串套餐 $30', '炒粉 $22', '冰饮 $10'], def.color), emissiveMap: menuTexture('夜市大排档', ['烤串套餐 $30', '炒粉 $22', '冰饮 $10'], def.color), emissive: 0xffffff, emissiveIntensity: 0.55, roughness: 0.7 }));
      menu.position.set(def.side * (ROOM_DEPTH - 0.05), 2.4, 3.4);
      menu.rotation.y = def.side > 0 ? -Math.PI / 2 : Math.PI / 2;
      roomGroup.add(menu);
      for (const [u, v] of [[1.9, 3.2], [1.9, 5.3], [4.3, 4.2]] as Array<[number, number]>) {
        furn.box('matte', u, 0.92, v, 1.15, 0.07, 1.15, 0xe8dcc4);
        furn.box('matte', u, 0.55, v, 0.14, 0.68, 0.14, 0x475569);
        for (const [du, dv] of [[-0.85, 0], [0.85, 0], [0, -0.85], [0, 0.85]] as Array<[number, number]>) {
          furn.cyl('matte', u + du, 0.52, v + dv, 0.21, 0.21, 0.09, 0x2563eb, 12);
          furn.cyl('matte', u + du, 0.36, v + dv, 0.16, 0.19, 0.26, 0x1d4ed8, 10);
        }
        furnitureColliders.push(toAabb(def, u - 0.62, u + 0.62, v - 0.62, v + 0.62));
      }
      addSeat(1.05, 3.2, 0.57, 1, 0, 'sit', '坐塑料凳');
      addSeat(2.75, 3.2, 0.57, -1, 0, 'sit', '坐塑料凳');
      addSeat(3.45, 4.2, 0.57, 1, 0, 'sit', '坐塑料凳');
      for (let i = 0; i < 5; i++) { // 红灯笼串
        const u = 1.6 + i * 1.5;
        furn.cyl('matte', u, 3.3, 2.6, 0.015, 0.015, 0.55, 0x1c1e24, 5);
        furn.sphere('glow', u, 2.88, 2.6, 0.27, 0xef4444, 0.82);
        furn.cyl('glow', u, 2.62, 2.6, 0.05, 0.05, 0.16, 0xfbbf24, 8);
      }
      plant(furn, 7.9, -5.6, 0.9);
      staffU = 8.0; staffV = 3.4; custU = 4.1; custV = 1.6; custFace = 1;
      interactU = 6.25; interactV = 3.4;
    }

    // ---- 玻璃门（铰链旋转开/关，默认关）+ 门边灯开关 ----
    const doorPivot = new THREE.Group();
    doorPivot.position.set(0, FLOOR_Y, def.doorV - 1.18);
    const doorFrameMat = new THREE.MeshStandardMaterial({ color: pal.trim, roughness: 0.55, metalness: 0.25 });
    const doorPanel = new THREE.Mesh(new THREE.BoxGeometry(0.07, 3.0, 2.36), doorFrameMat);
    doorPanel.position.set(0, 1.5, 1.18);
    doorPanel.castShadow = true;
    const doorGlass = new THREE.Mesh(new THREE.BoxGeometry(0.045, 1.85, 1.95), glassMat);
    doorGlass.position.set(0, 1.92, 1.18);
    const doorKick = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.5, 2.3),
      new THREE.MeshStandardMaterial({ color: 0x9aa1a9, roughness: 0.4, metalness: 0.6 }));
    doorKick.position.set(0, 0.28, 1.18);
    const handleMat = new THREE.MeshStandardMaterial({ color: 0xd9a441, roughness: 0.3, metalness: 0.8 });
    for (const hx of [-0.1, 0.1]) { // 双面拉手
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.62, 8), handleMat);
      handle.position.set(hx, 1.25, 2.14);
      doorPivot.add(handle);
    }
    doorPivot.add(doorPanel, doorGlass, doorKick);
    roomGroup.add(doorPivot);
    const doorCollider = toAabb(def, -0.2, 0.2, def.doorV - 1.2, def.doorV + 1.2);
    doorColliders.push(doorCollider);
    // 灯开关（门内侧墙边小面板 + 指示灯）
    furn.box('matte', 0.1, 1.35, def.doorV + 1.62, 0.06, 0.22, 0.16, 0xe8e2d2);
    furn.box('glow', 0.14, 1.35, def.doorV + 1.62, 0.03, 0.07, 0.07, new THREE.Color(def.color).getHex());
    const switchPos = new THREE.Vector3(def.side * (11.25 + 0.4), 1.35, def.zc + def.doorV + 1.62);

    // ---- 组装 ----
    const detail = new THREE.Group();
    const shellMatte = shell.build('matte', matteMat, true);
    const shellGlow = shell.build('glow', glowMat, false);
    if (shellMatte) roomGroup.add(shellMatte);
    if (shellGlow) roomGroup.add(shellGlow);
    const furnMatte = furn.build('matte', matteMat, false);
    const furnGlow = furn.build('glow', glowMat, false);
    const furnGlass = furn.build('glass', glassMat, false);
    if (furnMatte) detail.add(furnMatte);
    if (furnGlow) detail.add(furnGlow);
    if (furnGlass) detail.add(furnGlass);
    roomGroup.add(detail);

    const light = new THREE.PointLight(0xffd9a8, 0, 19, 1.8);
    light.position.set(def.side * 4.3, 3.05, 0);
    roomGroup.add(light);

    const staff = bakePerson(makePerson(def.staffShirt, def.staffPants, 10 + rooms.length * 10), def.staffShirt, def.staffPants, rooms.length * 3 + 1);
    staff.pos.set(def.side * (11.25 + staffU), FLOOR_Y, def.zc + staffV);
    staff.group.position.copy(staff.pos);
    staff.group.rotation.y = -def.side * Math.PI / 2; // 面朝门口
    detail.add(staff.group);
    // detail 子组坐标与 roomGroup 相同原点，人物用世界坐标需换算：改为挂到 group 下
    detail.remove(staff.group);
    group.add(staff.group);

    const customer = bakePerson(makePerson(def.customerShirt, 0x374151, 13 + rooms.length * 10), def.customerShirt, 0x374151, rooms.length * 5 + 2);
    customer.pos.set(def.side * (11.25 + custU), FLOOR_Y, def.zc + custV);
    customer.group.position.copy(customer.pos);
    customer.group.rotation.y = custFace > 0 ? def.side * Math.PI / 2 : -def.side * Math.PI / 2;
    group.add(customer.group);

    group.add(roomGroup);
    rooms.push({
      def, group: roomGroup, detail, light, staff, customer,
      doorPos: new THREE.Vector3(def.side * 11.25, FLOOR_Y, def.zc + def.doorV),
      interactPos: new THREE.Vector3(def.side * (11.25 + interactU), FLOOR_Y, def.zc + interactV),
      center: new THREE.Vector3(def.side * (11.25 + ROOM_DEPTH / 2), 1.8, def.zc),
      doorOpen: false, doorAngle: 0, doorPivot, doorCollider,
      lightOn: true, switchPos,
    });
  }

  seats.push(
    { pos: new THREE.Vector3(9.9, 0.68, -10), faceYaw: Math.atan2(-1, 0), kind: 'sit', label: '坐长椅' },
    { pos: new THREE.Vector3(-9.9, 0.68, -48), faceYaw: Math.atan2(1, 0), kind: 'sit', label: '坐长椅' },
  );

  const toggleDoor = (room: InteriorRoom): boolean => {
    room.doorOpen = !room.doorOpen;
    if (room.doorOpen) { // 碰撞移走，门洞通行
      room.doorCollider.minX = room.doorCollider.maxX = 9999;
      room.doorCollider.minZ = room.doorCollider.maxZ = 9999;
    } else { // 关门恢复挡路
      const c = toAabb(room.def, -0.2, 0.2, room.def.doorV - 1.2, room.def.doorV + 1.2);
      Object.assign(room.doorCollider, c);
    }
    return room.doorOpen;
  };

  const roomAt = (x: number, z: number): InteriorRoom | null => {
    for (const r of rooms) {
      const u = r.def.side * x - 11.25;
      if (u > -0.4 && u < ROOM_DEPTH && Math.abs(z - r.def.zc) < ROOM_HALF_W) return r;
    }
    return null;
  };

  const update = (dt: number, playerPos: THREE.Vector3, driving: boolean, elapsed: number): void => {
    const inside = roomAt(playerPos.x, playerPos.z);
    // 街上只渲染最近一家店的陈设（透过玻璃看），其余只留外壳，守三角面预算
    let nearest: InteriorRoom | null = null;
    let nearestD = Infinity;
    for (const r of rooms) {
      const d = Math.hypot(playerPos.x - r.doorPos.x, playerPos.z - r.doorPos.z);
      if (d < nearestD) { nearestD = d; nearest = r; }
    }
    for (const r of rooms) {
      const distDoor = Math.hypot(playerPos.x - r.doorPos.x, playerPos.z - r.doorPos.z);
      const isInside = inside === r;
      // 外壳：70m 内可见；陈设：进店或步行靠近最近店门才渲染；人物更近才渲染
      r.group.visible = isInside || distDoor < 70;
      const detailOn = isInside || (!driving && !inside && r === nearest && distDoor < 12);
      r.detail.visible = detailOn;
      const peopleOn = isInside || (detailOn && distDoor < 5.5);
      r.staff.group.visible = peopleOn;
      r.customer.group.visible = peopleOn;
      const target = (isInside ? 60 : distDoor < 12 ? 34 : 0) * (r.lightOn ? 1 : 0.05);
      r.light.intensity += (target - r.light.intensity) * Math.min(1, dt * 5);
      // 门扇铰链动画：向室内开 106°
      const doorTarget = r.doorOpen ? r.def.side * 1.85 : 0;
      r.doorAngle += (doorTarget - r.doorAngle) * Math.min(1, dt * 6);
      r.doorPivot.rotation.y = r.doorAngle;
      if (detailOn) {
        r.staff.group.position.y = FLOOR_Y + Math.sin(elapsed * 1.8 + r.staff.phase) * 0.018;
        r.staff.group.rotation.y = -r.def.side * Math.PI / 2 + Math.sin(elapsed * 0.6 + r.staff.phase) * 0.16;
        r.customer.group.position.y = FLOOR_Y + Math.sin(elapsed * 1.5 + r.customer.phase) * 0.015;
      }
    }
  };

  return { group, rooms, seats, wallColliders, furnitureColliders, doorBlockers, doorColliders, roomAt, toggleDoor, update };
}
