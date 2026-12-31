// NEON CITY 城市生成：道路网格 + InstancedMesh 楼宇/路灯/树/招牌，控制 Draw Calls。
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { facadeTextures, glowTexture, groundTexture, roadTexture, seededRng, sidewalkTexture, signTexture, storefrontTexture, zebraTexture, grassTexture, podiumTexture } from './textures';
import { INTERIOR_DEFS } from './interiors';

export const ROAD_LINES = [-300, -240, -180, -120, -60, 0, 60, 120, 180, 240, 300]; // 扩图：±180→±300
export const BLOCK_CENTERS = [-270, -210, -150, -90, -30, 30, 90, 150, 210, 270]; // 10x10=100 街区（原 6x6=36）
export const ROAD_W = 16;
export const WORLD_R = 316; // 可活动半径（方形边界）

export interface Aabb { minX: number; maxX: number; minZ: number; maxZ: number }
/** 道具圆形碰撞体（树干/路灯/消防栓/长椅等），人物/汽车/NPC 共用推出。 */
export interface CircleCollider { x: number; z: number; r: number }

export interface City {
  shopMat: THREE.MeshStandardMaterial;
  trafficMats: { ns: THREE.MeshStandardMaterial[]; ew: THREE.MeshStandardMaterial[] };
  puddleMat: THREE.MeshStandardMaterial;
  crownMat: THREE.MeshStandardMaterial;
  group: THREE.Group;
  colliders: Aabb[];
  props: CircleCollider[];
  facadeMats: THREE.MeshStandardMaterial[];
  signMats: THREE.MeshStandardMaterial[];
  lampHeadMat: THREE.MeshStandardMaterial;
  lampGlowMat: THREE.PointsMaterial;
  streakMat: THREE.MeshBasicMaterial;
  roadMat: THREE.MeshStandardMaterial;
  groundMat: THREE.MeshStandardMaterial;
  neonSpots: Array<{ pos: THREE.Vector3; color: number }>;
  stats: { buildings: number; lamps: number; trees: number; signs: number };
}

const dummy = new THREE.Object3D();

function instanced(geo: THREE.BufferGeometry, material: THREE.Material, mats: THREE.Matrix4[], shadows = false): THREE.InstancedMesh {
  const im = new THREE.InstancedMesh(geo, material, Math.max(1, mats.length));
  mats.forEach((m, i) => im.setMatrixAt(i, m));
  im.count = mats.length;
  im.instanceMatrix.needsUpdate = true;
  im.castShadow = shadows;
  im.receiveShadow = true;
  im.frustumCulled = false; // 实例遍布全城，包围球裁剪无意义
  return im;
}

function mat4(x: number, y: number, z: number, ry: number, sx: number, sy: number, sz: number): THREE.Matrix4 {
  dummy.position.set(x, y, z);
  dummy.rotation.set(0, ry, 0);
  dummy.scale.set(sx, sy, sz);
  dummy.updateMatrix();
  return dummy.matrix.clone();
}

/** 让楼宇贴图按楼体真实尺寸平铺（窗户不被拉长），三套立面共用此补丁。 */
function patchFacade(material: THREE.MeshStandardMaterial): void {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <uv_vertex>',
      `#include <uv_vertex>
      #ifdef USE_INSTANCING
        vec3 iScale = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
        vec2 facadeRepeat = vec2(max(iScale.x, iScale.z) / 4.0, iScale.y / 4.0);
        vMapUv *= facadeRepeat;
        #ifdef USE_EMISSIVEMAP
          vEmissiveMapUv *= facadeRepeat;
        #endif
        #ifdef USE_BUMPMAP
          vBumpMapUv *= facadeRepeat;
        #endif
      #endif`,
    );
  };
  material.customProgramCacheKey = () => 'neon-facade';
}

export function buildCity(): City {
  const rng = seededRng(20261231);
  const group = new THREE.Group();
  const colliders: Aabb[] = [];
  const props: CircleCollider[] = [];

  // ---------- 地面 ----------
  const groundTex = groundTexture(); groundTex.repeat.set(104, 104);
  const groundMat = new THREE.MeshStandardMaterial({ map: groundTex, roughness: 0.92, metalness: 0.02 });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(880, 880), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  group.add(ground);

  // ---------- 道路（InstancedMesh 长条，一次绘制全部 14 条） ----------
  const roadTex = roadTexture(); roadTex.repeat.set(1, 41);
  const roadMat = new THREE.MeshStandardMaterial({ map: roadTex, roughness: 0.62, metalness: 0.08, envMapIntensity: 0.7, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  const roadMats: THREE.Matrix4[] = [];
  for (const x of ROAD_LINES) roadMats.push(mat4(x, 0.03, 0, 0, 1, 1, 1));
  for (const z of ROAD_LINES) roadMats.push(mat4(0, 0.015, z, Math.PI / 2, 1, 1, 1));
  const roadGeo = new THREE.PlaneGeometry(ROAD_W, 656);
  roadGeo.rotateX(-Math.PI / 2);
  const roads = instanced(roadGeo, roadMat, roadMats);
  roads.castShadow = false;
  group.add(roads);

  // 斑马线（交叉口四边，实例化白条）
  const zebraMats: THREE.Matrix4[] = [];
  for (const x of ROAD_LINES) for (const z of ROAD_LINES) {
    if (Math.max(Math.abs(x), Math.abs(z)) > 180 && (x % 120 !== 0 || z % 120 !== 0)) continue; // 新区斑马线 LOD
    for (let i = -2; i <= 2; i++) {
      zebraMats.push(mat4(x + i * 2.6, 0.05, z - ROAD_W / 2 - 1.6, 0, 1, 1, 1));
      zebraMats.push(mat4(x + i * 2.6, 0.05, z + ROAD_W / 2 + 1.6, 0, 1, 1, 1));
      zebraMats.push(mat4(x - ROAD_W / 2 - 1.6, 0.05, z + i * 2.6, Math.PI / 2, 1, 1, 1));
      zebraMats.push(mat4(x + ROAD_W / 2 + 1.6, 0.05, z + i * 2.6, Math.PI / 2, 1, 1, 1));
    }
  }
  const zebraGeo = new THREE.PlaneGeometry(1.4, 3.2); zebraGeo.rotateX(-Math.PI / 2);
  const zebras = instanced(zebraGeo, new THREE.MeshStandardMaterial({ map: zebraTexture(), roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), zebraMats);
  zebras.castShadow = false;
  group.add(zebras);

  // ---------- 街区：人行道板 + 楼宇 ----------
  const sideTex = sidewalkTexture(); sideTex.repeat.set(10, 10);
  const sidewalkMat = new THREE.MeshStandardMaterial({ map: sideTex, roughness: 0.88 });
  const slabMats: THREE.Matrix4[] = [];

  const facadeDefs = [
    { base: '#7d7468', trim: '#5d554b', lit: 0.55, style: 'stone' as const },  // 暖灰石材（老城）
    { base: '#5b6672', trim: '#414a55', lit: 0.62, style: 'glass' as const },  // 玻璃幕墙（现代）
    { base: '#8a6a58', trim: '#6b4f3f', lit: 0.45, style: 'brick' as const },  // 砖红（住宅）
  ];
  const facadeMats = facadeDefs.map((d, i) => {
    const f = facadeTextures(d.base, d.trim, 1000 + i * 37, d.lit, d.style);
    const m = new THREE.MeshStandardMaterial({
      map: f.map, emissiveMap: f.emissive, bumpMap: f.map, bumpScale: 0.6, emissive: 0xffd9a0, emissiveIntensity: 0.0,
      roughness: 0.55, metalness: 0.12, envMapIntensity: 0.6,
    });
    patchFacade(m);
    return m;
  });
  const buildingMats: THREE.Matrix4[][] = [[], [], []];
  const roofMats: THREE.Matrix4[] = [];
  const acMats: THREE.Matrix4[] = [];
  const signSpots: Array<{ x: number; y: number; z: number; ry: number; s?: number }> = [];
  const balconyMats: THREE.Matrix4[] = [];
  const podiumMats: THREE.Matrix4[] = [];
  const aoMats: THREE.Matrix4[] = [];
  const wallAcMats: THREE.Matrix4[] = [];
  const pipeMats: THREE.Matrix4[] = [];
  let buildingCount = 0;

  const blockCenters = BLOCK_CENTERS;
  for (const bx of blockCenters) {
    for (const bz of blockCenters) {
      slabMats.push(mat4(bx, 0.09, bz, 0, 1, 1, 1));
      const distC = Math.hypot(bx, bz);
      const outer = Math.max(Math.abs(bx), Math.abs(bz)) > 150; // 新区 LOD：省阳台/墙面空调/排水管，守三角面
      const pattern = rng();
      const plots: Array<{ x: number; z: number; w: number; d: number; h: number }> = [];
      if (pattern < 0.34) {
        const h = distC < 95 ? 46 + rng() * 44 : 26 + rng() * 30;
        plots.push({ x: bx, z: bz, w: 25 + rng() * 5, d: 25 + rng() * 5, h });
      } else if (pattern < 0.72) {
        for (const ox of [-11.5, 11.5]) for (const oz of [-11.5, 11.5]) {
          plots.push({ x: bx + ox, z: bz + oz, w: 17 + rng() * 3, d: 17 + rng() * 3, h: 13 + rng() * (distC < 95 ? 30 : 18) });
        }
      } else {
        plots.push({ x: bx - 11, z: bz, w: 18, d: 34, h: 18 + rng() * 26 });
        plots.push({ x: bx + 12, z: bz, w: 16, d: 30, h: 12 + rng() * 20 });
      }
      for (const p of plots) {
        // 样板街走廊避让：城市楼体原会 protrude 到 x=8.55，吞掉样板招牌/橱窗/窗格；
        // 与走廊相交的楼体把临街面退到 |x|=15.5（裙楼面 12.5，仍在样板面板 11.85 之后）
        // 可进入室内建筑所在区段退到 20.7，给房间（深 8.6m）让出空间且不带裙楼侵入
        const interiorZone = INTERIOR_DEFS.some((d) => Math.sign(p.x) === d.side
          && p.z + p.d / 2 > d.zc - 7.2 && p.z - p.d / 2 < d.zc + 7.2);
        if (p.z + p.d / 2 > -92 && p.z - p.d / 2 < 16) {
          const retreat = interiorZone ? 20.7 : 15.5;
          if (p.x > 0 && p.x - p.w / 2 < retreat) { const far = p.x + p.w / 2; p.w = far - retreat; p.x = retreat + p.w / 2; }
          else if (p.x < 0 && p.x + p.w / 2 > -retreat) { const far = p.x - p.w / 2; p.w = -retreat - far; p.x = -retreat - p.w / 2; }
          if (p.w < 6) continue;
        }
        const variant = Math.floor(rng() * 3);
        const podium = !interiorZone && p.h > 30 && p.w >= 22 && p.d >= 22 && rng() < 0.5;
        const faceOut = podium ? 3 : 0;
        if (podium) { // 裙楼：宽底座 + 塔楼分层
          podiumMats.push(mat4(p.x, 0.18 + 2.3, p.z, 0, p.w + 6, 4.6, p.d + 6));
          roofMats.push(mat4(p.x, 0.18 + 4.75, p.z, 0, p.w + 6.4, 0.3, p.d + 6.4));
        }
        buildingMats[variant].push(mat4(p.x, 0.18 + p.h / 2, p.z, 0, p.w, p.h, p.d));
        let topY = 0.18 + p.h;
        if (p.h > 38 && rng() < 0.6) { // 退台收分
          const th = 9 + rng() * 15;
          buildingMats[variant].push(mat4(p.x, topY + th / 2, p.z, 0, p.w * 0.66, th, p.d * 0.66));
          roofMats.push(mat4(p.x, topY + th + 0.18, p.z, 0, p.w * 0.66 + 0.5, 0.36, p.d * 0.66 + 0.5));
          topY += th;
        } else {
          roofMats.push(mat4(p.x, topY + 0.18, p.z, 0, p.w + 0.5, 0.36, p.d + 0.5));
        }
        if (rng() < 0.85) acMats.push(mat4(p.x + (rng() - 0.5) * p.w * 0.5, topY + 0.85, p.z + (rng() - 0.5) * p.d * 0.5, rng() * 3, 1, 1, 1));
        if (!outer && rng() < 0.5) acMats.push(mat4(p.x + (rng() - 0.5) * p.w * 0.6, topY + 0.7, p.z + (rng() - 0.5) * p.d * 0.6, rng() * 3, 0.7, 0.8, 0.7));
        const cw = p.w / 2 + faceOut, cd = p.d / 2 + faceOut;
        colliders.push({ minX: p.x - cw, maxX: p.x + cw, minZ: p.z - cd, maxZ: p.z + cd });
        buildingCount++;
        aoMats.push(mat4(p.x, 0.2, p.z, 0, p.w + faceOut * 2 + 5, 1, p.d + faceOut * 2 + 5));
        // 排水管（两角竖管，新区简化跳过）
        if (!outer && rng() < 0.6) for (const [px, pz] of [[p.x - p.w / 2 - 0.14, p.z - p.d / 2 + 0.6], [p.x + p.w / 2 + 0.14, p.z + p.d / 2 - 0.6]] as Array<[number, number]>) {
          pipeMats.push(mat4(px, 0.18 + p.h / 2, pz, 0, 1, p.h, 1));
        }
        // 阳台 + 墙面空调外机（住宅/石材楼，朝随机一面）
        if (!outer && variant !== 1 && p.h > 14 && rng() < 0.45) { // 阳台密度下调守三角面（人物细节/数量增加后）
          const side = Math.floor(rng() * 4);
          const ry = [Math.PI, 0, -Math.PI / 2, Math.PI / 2][side];
          const fx = Math.sin(ry), fz = Math.cos(ry);
          const faceDist = (side < 2 ? p.d : p.w) / 2;
          const faceWidth = side < 2 ? p.w : p.d;
          for (let fy = 9; fy < p.h - 3; fy += 10) {
            for (const off of [-faceWidth * 0.24, faceWidth * 0.24]) {
              const bx2 = p.x + fx * (faceDist + 0.62) + fz * off;
              const bz2 = p.z + fz * (faceDist + 0.62) - fx * off;
              balconyMats.push(mat4(bx2, fy, bz2, ry, 1, 1, 1));
              if (rng() < 0.4) {
                wallAcMats.push(mat4(bx2 + fz * 2.1, fy - 1.7, bz2 - fx * 2.1, ry, 1, 1, 1));
              }
            }
          }
        }
        // 屋顶广告牌（高楼）
        if (p.h > 34 && rng() < 0.3) {
          const side = Math.floor(rng() * 4);
          const ry = [Math.PI, 0, -Math.PI / 2, Math.PI / 2][side];
          const fx = Math.sin(ry), fz = Math.cos(ry);
          const faceDist = (side < 2 ? p.d : p.w) / 2;
          signSpots.push({ x: p.x + fx * (faceDist + 0.35), y: topY + 2.6, z: p.z + fz * (faceDist + 0.35), ry, s: 1.45 }); // 立面外侧，不穿退台/女儿墙
        }
        // 朝向最近道路的底层招牌位（室内区段朝样板街一面不放：招牌/雨棚会侵入房间）
        if (rng() < 0.75) {
          let side = Math.floor(rng() * 4);
          if (interiorZone && ((p.x > 0 && side === 2) || (p.x < 0 && side === 3))) side = (side + 1) % 4;
          const y = 4.55; // 招牌底 3.4：高于雨棚顶 3.25/橱窗顶 3.0，不被雨棚穿面
          if (side === 0) signSpots.push({ x: p.x, y, z: p.z - p.d / 2 - faceOut - 0.32, ry: Math.PI });
          else if (side === 1) signSpots.push({ x: p.x, y, z: p.z + p.d / 2 + faceOut + 0.32, ry: 0 });
          else if (side === 2) signSpots.push({ x: p.x - p.w / 2 - faceOut - 0.32, y, z: p.z, ry: -Math.PI / 2 });
          else signSpots.push({ x: p.x + p.w / 2 + faceOut + 0.32, y, z: p.z, ry: Math.PI / 2 });
        }
      }
    }
  }

  const slabGeo = new THREE.BoxGeometry(45, 0.18, 45);
  const slabs = instanced(slabGeo, sidewalkMat, slabMats);
  slabs.castShadow = false;
  group.add(slabs);

  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  facadeMats.forEach((m, i) => {
    const im = instanced(boxGeo, m, buildingMats[i], true);
    // 每栋楼实例色微色调变化（亮度/冷暖 ±10%），同贴图不再整片同色重复
    const c = new THREE.Color();
    buildingMats[i].forEach((_, j) => {
      const v = 0.84 + rng() * 0.28;
      c.setRGB(v * (0.95 + rng() * 0.1), v, v * (0.95 + rng() * 0.1));
      im.setColorAt(j, c);
    });
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    group.add(im);
  });
  const podiumTex = podiumTexture();
  const podiumMat = new THREE.MeshStandardMaterial({ map: podiumTex, bumpMap: podiumTex, bumpScale: 0.4, roughness: 0.7, metalness: 0.08, envMapIntensity: 0.5 });
  patchFacade(podiumMat);
  group.add(instanced(boxGeo, podiumMat, podiumMats, true));
  group.add(instanced(boxGeo, new THREE.MeshStandardMaterial({ color: 0x2e3238, roughness: 0.95 }), roofMats));
  group.add(instanced(new THREE.BoxGeometry(2.6, 1.1, 1.8), new THREE.MeshStandardMaterial({ color: 0x9aa1a9, roughness: 0.7, metalness: 0.4 }), acMats));

  // 远景天际线剪影（雾中若隐若现，扩展城市感）
  const skylineMats: THREE.Matrix4[] = [];
  for (let i = 0; i < 90; i++) {
    const a = (i / 90) * Math.PI * 2 + rng() * 0.05;
    const r = 470 + rng() * 170;
    const h = 40 + rng() * 110;
    skylineMats.push(mat4(Math.cos(a) * r, h / 2, Math.sin(a) * r, rng() * 3, 26 + rng() * 30, h, 26 + rng() * 30));
  }
  const skyline = instanced(boxGeo, facadeMats[1], skylineMats); // 远景用玻璃幕墙立面，不再纯蓝方块
  skyline.castShadow = false; skyline.receiveShadow = false;
  group.add(skyline);

  // ---------- 路灯（灯杆+灯头实例化，辉光用 Points） ----------
  const poleMats: THREE.Matrix4[] = [];
  const headMats: THREE.Matrix4[] = [];
  const glowPos: number[] = [];
  for (const x of ROAD_LINES) {
    for (let z = -315; z <= 315; z += 30) {
      if (ROAD_LINES.some((l) => Math.abs(z - l) < 12)) continue;
      if ((Math.abs(x) > 180 || Math.abs(z) > 195) && ((z + 315) / 30) % 2 === 1) continue; // 新区路灯间距 60m
      const side = ((z / 30) % 2 === 0) ? 1 : -1;
      const lx = x + side * (ROAD_W / 2 + 1.1);
      poleMats.push(mat4(lx, 2.9, z, 0, 1, 1, 1));
      props.push({ x: lx, z, r: 0.24 });
      headMats.push(mat4(lx - side * 1.15, 5.85, z, side > 0 ? 0 : Math.PI, 1, 1, 1));
      glowPos.push(lx - side * 1.15, 5.8, z);
    }
  }
  for (const z of ROAD_LINES) {
    for (let x = -315; x <= 315; x += 30) {
      if (ROAD_LINES.some((l) => Math.abs(x - l) < 12)) continue;
      if ((Math.abs(z) > 180 || Math.abs(x) > 195) && ((x + 315) / 30) % 2 === 1) continue;
      const side = ((x / 30) % 2 === 0) ? 1 : -1;
      const lz = z + side * (ROAD_W / 2 + 1.1);
      poleMats.push(mat4(x, 2.9, lz, 0, 1, 1, 1));
      props.push({ x, z: lz, r: 0.24 });
      headMats.push(mat4(x, 5.85, lz - side * 1.15, -side * Math.PI / 2, 1, 1, 1));
      glowPos.push(x, 5.8, lz - side * 1.15);
    }
  }
  group.add(instanced(new THREE.CylinderGeometry(0.07, 0.1, 5.8, 6),
    new THREE.MeshStandardMaterial({ color: 0x3a4048, roughness: 0.5, metalness: 0.7 }), poleMats));
  const lampHeadMat = new THREE.MeshStandardMaterial({ color: 0x22262c, emissive: 0xffd9a0, emissiveIntensity: 0.06, roughness: 0.5 });
  // 灯臂+灯头合并几何：灯臂沿本地 +X 伸回灯杆，实例旋转已对齐方向
  const armGeo = new THREE.BoxGeometry(1.25, 0.08, 0.09); armGeo.translate(0.55, 0.06, 0);
  const headGeo = new THREE.BoxGeometry(0.62, 0.14, 0.36); headGeo.translate(-0.08, 0, 0);
  group.add(instanced(mergeGeometries([armGeo, headGeo])!, lampHeadMat, headMats));

  const glowGeo = new THREE.BufferGeometry();
  glowGeo.setAttribute('position', new THREE.Float32BufferAttribute(glowPos, 3));
  const lampGlowMat = new THREE.PointsMaterial({
    map: glowTexture(), color: 0xffc98a, size: 4.6, sizeAttenuation: true,
    transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const lampGlow = new THREE.Points(glowGeo, lampGlowMat);
  lampGlow.frustumCulled = false;
  group.add(lampGlow);

  // ---------- 树（树干+树冠实例化，树冠逐实例变色） ----------
  const trunkMats: THREE.Matrix4[] = [];
  const trunkOuterMats: THREE.Matrix4[] = [];
  const crownMats: THREE.Matrix4[] = [];
  const crownColors: THREE.Color[] = [];
  const crownOuterMats: THREE.Matrix4[] = []; // 新区树冠低模 LOD（detail0）
  const crownOuterColors: THREE.Color[] = [];
  for (const bx of blockCenters) {
    for (const bz of blockCenters) {
      for (let i = -1; i <= 1; i++) {
        for (const [tx, tz] of [
          [bx + i * 15, bz - 21.4], [bx + i * 15, bz + 21.4],
          [bx - 21.4, bz + i * 15], [bx + 21.4, bz + i * 15],
        ] as Array<[number, number]>) {
          if (Math.abs(tx) < 12 && tz > -92 && tz < 16) continue; // 样板街走廊已有行道树，避免树冠盖招牌
          const outerTree = Math.max(Math.abs(bx), Math.abs(bz)) > 150;
          if (rng() < (outerTree ? 0.8 : 0.65)) continue; // 新区树密度 LOD
          const s = 0.85 + rng() * 0.5;
          (outerTree ? trunkOuterMats : trunkMats).push(mat4(tx, 1.1 * s, tz, 0, s, s, s));
          props.push({ x: tx, z: tz, r: 0.34 * s });
          const crownMat4 = mat4(tx, (2.2 + 1.15) * s, tz, rng() * 3, s, s * (0.9 + rng() * 0.35), s);
          const crownColor = new THREE.Color().setHSL(0.27 + rng() * 0.07, 0.32, 0.62 + rng() * 0.16);
          if (Math.max(Math.abs(bx), Math.abs(bz)) > 150) { crownOuterMats.push(crownMat4); crownOuterColors.push(crownColor); }
          else { crownMats.push(crownMat4); crownColors.push(crownColor); }
        }
      }
    }
  }
  const trunkGeo = (() => {
    const parts: THREE.BufferGeometry[] = [];
    const main = new THREE.CylinderGeometry(0.09, 0.17, 2.3, 5); main.translate(0, 0.05, 0);
    parts.push(main);
    for (const [rx, rz, len] of [[0.7, 0.2, 1.15], [-0.55, 0.65, 1.0], [0.15, -0.8, 1.05]] as Array<[number, number, number]>) {
      const br = new THREE.CylinderGeometry(0.035, 0.07, len, 4);
      br.translate(0, len / 2, 0);
      br.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, 0, rz)));
      br.translate(0, 0.95, 0);
      parts.push(br);
    }
    return mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)))!;
  })();
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x453322, roughness: 0.97 });
  group.add(instanced(trunkGeo, trunkMat, trunkMats));
  const trunkOuterGeo = new THREE.CylinderGeometry(0.1, 0.18, 2.3, 5); trunkOuterGeo.translate(0, 0.05, 0);
  group.add(instanced(trunkOuterGeo, trunkMat, trunkOuterMats)); // 新区树干无分叉 LOD
  // 树冠：两团错位球体 + 顶点扰动，避免面片/棒棒糖感
  const makeCrownGeo = (detail: number) => (() => {
    const rngC = seededRng(31337);
    const parts: THREE.BufferGeometry[] = [];
    const blobs: Array<[number, number, number, number]> = [[0, 0.25, 0, 1.45], [0.72, -0.32, 0.42, 0.98]]; // 两团 detail1 控制三角面
    for (const [ox, oy, oz, r] of blobs) {
      // detail=1 + 索引几何扰动后算法线：平滑法线告别黑色尖刺/伞状切面
      const g = mergeVertices(new THREE.IcosahedronGeometry(r, detail)); // 焊接重复顶点后算法线=平滑
      const pos = g.attributes.position as THREE.BufferAttribute;
      const v = new THREE.Vector3();
      const seen = new Map<string, number>();
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        const key = `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`;
        if (!seen.has(key)) seen.set(key, 1 + (rngC() - 0.5) * 0.3);
        const n = seen.get(key)!;
        pos.setXYZ(i, v.x * n + ox, v.y * n * 0.88 + oy, v.z * n + oz);
      }
      g.computeVertexNormals();
      parts.push(g.index ? g.toNonIndexed() : g);
    }
    return mergeGeometries(parts)!;
  })();
  const crownMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94, flatShading: false, emissive: 0x3a5c22, emissiveIntensity: 1.15 }); // 微自发光模拟叶片透光，背光面不死黑
  const crowns = instanced(makeCrownGeo(0), crownMat, crownMats, false); // 树冠 detail0+平滑法线+叶片贴图，省 18k tris 给行人
  crownColors.forEach((c, i) => crowns.setColorAt(i, c));
  if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
  group.add(crowns);
  const crownsOuter = instanced(makeCrownGeo(0), crownMat, crownOuterMats, false); // 新区树冠 LOD：40 三角/棵
  crownOuterColors.forEach((c, i) => crownsOuter.setColorAt(i, c));
  if (crownsOuter.instanceColor) crownsOuter.instanceColor.needsUpdate = true;
  group.add(crownsOuter);

  // ---------- 霓虹招牌（6 种原创店名，各一个 InstancedMesh）+ 地面倒影条 ----------
  const signDefs = [
    { text: '霓虹酒吧', sub: 'NEON BAR', color: '#e879f9' },
    { text: '云端咖啡', sub: 'CLOUD CAFE', color: '#22d3ee' },
    { text: '星野酒店', sub: 'STAR HOTEL', color: '#fbbf24' },
    { text: '夜市大排档', sub: 'NIGHT MARKET', color: '#fb7185' },
    { text: '极速改装', sub: 'TURBO AUTO', color: '#4ade80' },
    { text: '24H 便利店', sub: 'OPEN 24H', color: '#60a5fa' },
  ];
  const signMats: THREE.MeshStandardMaterial[] = [];
  const shopMatRef: { current: THREE.MeshStandardMaterial | null } = { current: null };
  const signBuckets: THREE.Matrix4[][] = signDefs.map(() => []);
  const streakMats: THREE.Matrix4[] = [];
  const streakColors: THREE.Color[] = [];
  const neonSpots: City['neonSpots'] = [];
  // 路口斜招牌内移+缩小：原 (±9.9,±9.9) 宽 7.4 端部伸到 12.5 穿进样板街立面/招牌；
  // 现中心 (±8.6,±8.6) 缩 0.68，端部最大坐标 10.38 < 立面 11.25，信号灯杆在其后不穿面
  for (const [sx, sz] of [[8.6, -8.6], [-8.6, -8.6], [-8.6, 8.6], [8.6, 8.6]] as Array<[number, number]>) {
    signSpots.push({ x: sx, y: 4.7, z: sz, ry: Math.atan2(-sx, -sz), s: 0.68 });
  }
  signSpots.forEach((s, i) => {
    const k = i % signDefs.length;
    // 正反两面各一张面片：背面看文字不镜像；沿法线错开 0.04 防共面闪烁
    const sc = s.s ?? 1;
    const nx = Math.sin(s.ry), nz = Math.cos(s.ry);
    signBuckets[k].push(mat4(s.x + nx * 0.02, s.y, s.z + nz * 0.02, s.ry, sc, sc, sc));
    signBuckets[k].push(mat4(s.x - nx * 0.02, s.y, s.z - nz * 0.02, s.ry + Math.PI, sc, sc, sc));
    // 招牌前方地面上的彩色倒影条（湿地面/夜晚更明显）
    const fx = Math.sin(s.ry), fz = Math.cos(s.ry);
    streakMats.push(mat4(s.x + fx * 4.4, 0.045, s.z + fz * 4.4, s.ry, 1, 1, 1));
    streakColors.push(new THREE.Color(signDefs[k].color));
    if (neonSpots.length < 6 && Math.hypot(s.x, s.z) < 95) {
      neonSpots.push({ pos: new THREE.Vector3(s.x + fx * 2.5, 3.4, s.z + fz * 2.5), color: new THREE.Color(signDefs[k].color).getHex() });
    }
  });
  const signPoleMats = [[8.6, -8.6], [-8.6, -8.6], [-8.6, 8.6], [8.6, 8.6]].map(([x, z]) => mat4(x, 2.0, z, 0, 1, 1.05, 1));
  for (const [x, z] of [[8.6, -8.6], [-8.6, -8.6], [-8.6, 8.6], [8.6, 8.6]]) props.push({ x, z, r: 0.26 });
  group.add(instanced(new THREE.CylinderGeometry(0.09, 0.12, 3.8, 8),
    new THREE.MeshStandardMaterial({ color: 0x2c313a, roughness: 0.45, metalness: 0.7 }), signPoleMats));
  signDefs.forEach((d, k) => {
    const tex = signTexture(d.text, d.color, d.sub);
    const m = new THREE.MeshStandardMaterial({
      map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.35, roughness: 0.6,
    });
    signMats.push(m);
    const im = instanced(new THREE.PlaneGeometry(7.4, 2.3), m, signBuckets[k]);
    im.castShadow = false; im.receiveShadow = false;
    group.add(im);
  });
  const streakGeo = new THREE.PlaneGeometry(5.6, 8.5); streakGeo.rotateX(-Math.PI / 2);
  const streakMat = new THREE.MeshBasicMaterial({
    map: glowTexture(), transparent: true, opacity: 0.0, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
  });
  const streaks = instanced(streakGeo, streakMat, streakMats);
  streakColors.forEach((c, i) => streaks.setColorAt(i, c));
  if (streaks.instanceColor) streaks.instanceColor.needsUpdate = true;
  streaks.castShadow = false; streaks.receiveShadow = false;
  group.add(streaks);

  // 底层店面橱窗（招牌下方，暖光玻璃；路口招牌柱不带店面）
  const shopTex = storefrontTexture();
  const shopMat = new THREE.MeshStandardMaterial({
    map: shopTex, emissiveMap: shopTex, emissive: 0xffffff, emissiveIntensity: 0.35, roughness: 0.25, metalness: 0.1, envMapIntensity: 0.9,
  });
  shopMatRef.current = shopMat;
  const shopMats = signSpots
    .filter((sp) => sp.y < 10 && (Math.abs(Math.abs(sp.x) - 8.6) > 0.01 || Math.abs(Math.abs(sp.z) - 8.6) > 0.01))
    .map((sp) => {
      const fx = Math.sin(sp.ry), fz = Math.cos(sp.ry);
      return mat4(sp.x - fx * 0.06, 1.55, sp.z - fz * 0.06, sp.ry, 1, 1, 1);
    });
  const shops = instanced(new THREE.PlaneGeometry(7.6, 2.9), shopMat, shopMats);
  shops.castShadow = false;
  group.add(shops);
  // 店面雨棚
  const canopyMats = signSpots
    .filter((sp) => sp.y < 10 && (Math.abs(Math.abs(sp.x) - 8.6) > 0.01 || Math.abs(Math.abs(sp.z) - 8.6) > 0.01))
    .map((sp) => {
      const fx = Math.sin(sp.ry), fz = Math.cos(sp.ry);
      return mat4(sp.x + fx * 0.75, 3.18, sp.z + fz * 0.75, sp.ry, 1, 1, 1);
    });
  group.add(instanced(new THREE.BoxGeometry(8.2, 0.14, 1.7),
    new THREE.MeshStandardMaterial({ color: 0x232830, roughness: 0.55, metalness: 0.5 }), canopyMats));

  // ---------- 阳台 / 墙面空调 / 排水管（实例化） ----------
  const balconyGeo = (() => {
    const slab = new THREE.BoxGeometry(3.3, 0.16, 1.25);
    const railF = new THREE.BoxGeometry(3.3, 0.75, 0.06); railF.translate(0, 0.42, 0.6);
    const railL = new THREE.BoxGeometry(0.06, 0.75, 1.25); railL.translate(-1.62, 0.42, 0);
    const railR = new THREE.BoxGeometry(0.06, 0.75, 1.25); railR.translate(1.62, 0.42, 0);
    return mergeGeometries([slab, railF, railL, railR].map((g) => g.toNonIndexed()))!;
  })();
  group.add(instanced(balconyGeo, new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.8, metalness: 0.25 }), balconyMats));
  group.add(instanced(new THREE.BoxGeometry(0.85, 0.62, 0.32),
    new THREE.MeshStandardMaterial({ color: 0xb9bec6, roughness: 0.6, metalness: 0.35 }), wallAcMats));
  group.add(instanced(new THREE.CylinderGeometry(0.09, 0.09, 1, 6),
    new THREE.MeshStandardMaterial({ color: 0x3c4149, roughness: 0.55, metalness: 0.6 }), pipeMats));

  // ---------- 道路设施：路缘石/井盖/排水口/停车位 ----------
  const curbMats: THREE.Matrix4[] = [];
  for (const bx of blockCenters) for (const bz of blockCenters) {
    curbMats.push(mat4(bx, 0.11, bz - 22.65, 0, 1, 1, 1), mat4(bx, 0.11, bz + 22.65, 0, 1, 1, 1));
    curbMats.push(mat4(bx - 22.65, 0.11, bz, Math.PI / 2, 1, 1, 1), mat4(bx + 22.65, 0.11, bz, Math.PI / 2, 1, 1, 1));
  }
  group.add(instanced(new THREE.BoxGeometry(45.4, 0.22, 0.34),
    new THREE.MeshStandardMaterial({ color: 0xa7adb5, roughness: 0.85 }), curbMats));

  const manholeMats: THREE.Matrix4[] = [];
  const drainMats: THREE.Matrix4[] = [];
  const bayMats: THREE.Matrix4[] = [];
  for (const line of ROAD_LINES) {
    for (let a = -306; a <= 306; a += 31) {
      if (ROAD_LINES.some((l) => Math.abs(a - l) < 11)) continue;
      if (Math.abs(line) <= 180 && Math.abs(a) <= 195 || ((a + 306) / 31) % 2 === 0) {
        manholeMats.push(mat4(line + ((a / 31) % 2 === 0 ? 2.2 : -2.2), 0.045, a + 7, 0, 1, 1, 1));
        drainMats.push(mat4(line + ROAD_W / 2 - 0.35, 0.05, a, 0, 1, 1, 1));
        drainMats.push(mat4(a, 0.05, line - ROAD_W / 2 + 0.35, Math.PI / 2, 1, 1, 1));
      }
    }
    if (Math.abs(line) <= 240) {
      for (let a = -306; a <= 306; a += 6.2) {
        if (ROAD_LINES.some((l) => Math.abs(a - l) < 12)) continue;
        bayMats.push(mat4(line + 6.9, 0.055, a, 0, 1, 1, 1));
        bayMats.push(mat4(a, 0.055, line - 6.9, Math.PI / 2, 1, 1, 1));
      }
    }
  }
  const manholes = instanced(new THREE.CylinderGeometry(0.46, 0.46, 0.035, 14),
    new THREE.MeshStandardMaterial({ color: 0x2c2f34, roughness: 0.55, metalness: 0.65 }), manholeMats);
  manholes.castShadow = false; group.add(manholes);
  const drains = instanced(new THREE.BoxGeometry(0.7, 0.04, 1.1),
    new THREE.MeshStandardMaterial({ color: 0x17191d, roughness: 0.7, metalness: 0.4 }), drainMats);
  drains.castShadow = false; group.add(drains);
  const bayGeo = new THREE.PlaneGeometry(0.18, 5.4); bayGeo.rotateX(-Math.PI / 2);
  const bays = instanced(bayGeo, new THREE.MeshStandardMaterial({ color: 0xd7dde6, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), bayMats);
  bays.castShadow = false; group.add(bays);

  // ---------- 信号灯（中央 3x3 路口，红黄绿由主循环切换） ----------
  const trafficMats = {
    ns: [0xef4444, 0xfacc15, 0x22c55e].map((c) => new THREE.MeshStandardMaterial({ color: 0x1a1d22, emissive: c, emissiveIntensity: 0.08 })),
    ew: [0xef4444, 0xfacc15, 0x22c55e].map((c) => new THREE.MeshStandardMaterial({ color: 0x1a1d22, emissive: c, emissiveIntensity: 0.08 })),
  };
  const tlPoleMats: THREE.Matrix4[] = [];
  const tlHeadMats: THREE.Matrix4[] = [];
  const tlDiscMats: Record<'ns' | 'ew', THREE.Matrix4[][]> = { ns: [[], [], []], ew: [[], [], []] };
  for (const ix of [-240, -120, 0, 120, 240]) for (const iz of [-240, -120, 0, 120, 240]) {
    for (const [ox, oz] of [[9.6, 9.6], [-9.6, 9.6], [-9.6, -9.6], [9.6, -9.6]] as Array<[number, number]>) {
      const x = ix + ox, z = iz + oz;
      const ry = Math.atan2(-ox, -oz);
      tlPoleMats.push(mat4(x, 2.1, z, 0, 1, 1, 1));
      props.push({ x, z, r: 0.24 });
      tlHeadMats.push(mat4(x + Math.sin(ry) * 0.22, 3.55, z + Math.cos(ry) * 0.22, ry, 1, 1, 1));
      const grp: 'ns' | 'ew' = Math.abs(ox) === Math.abs(oz) && ox * oz > 0 ? 'ns' : 'ew';
      for (let i = 0; i < 3; i++) {
        tlDiscMats[grp][i].push(mat4(
          x + Math.sin(ry) * 0.42, 3.92 - i * 0.37, z + Math.cos(ry) * 0.42, ry, 1, 1, 1));
      }
    }
  }
  group.add(instanced(new THREE.CylinderGeometry(0.07, 0.1, 4.2, 7),
    new THREE.MeshStandardMaterial({ color: 0x2f353e, roughness: 0.5, metalness: 0.7 }), tlPoleMats));
  group.add(instanced(new THREE.BoxGeometry(0.42, 1.15, 0.34),
    new THREE.MeshStandardMaterial({ color: 0x14171c, roughness: 0.6 }), tlHeadMats));
  for (const grp of ['ns', 'ew'] as const) {
    for (let i = 0; i < 3; i++) {
      const discs = instanced(new THREE.CircleGeometry(0.13, 12), trafficMats[grp][i], tlDiscMats[grp][i]);
      discs.castShadow = false; discs.receiveShadow = false;
      group.add(discs);
    }
  }

  // ---------- 公交站 / 垃圾桶 / 护栏 ----------
  const busSpots: Array<[number, number, number]> = [
    [10.6, -58, -Math.PI / 2], [-10.6, 42, Math.PI / 2], [70.6, 24, -Math.PI / 2], // -58 避开云端咖啡店门（原 -38 正堵门洞）
    [-49.4, 10.6, Math.PI], [34, -70.6, 0], [-70.6, -30, Math.PI / 2],
    [250.6, -210, -Math.PI / 2], [-250.6, 180, Math.PI / 2], [210, 250.6, Math.PI], [-180, -250.6, 0],
  ];
  const busPostMats: THREE.Matrix4[] = [];
  const busRoofMats: THREE.Matrix4[] = [];
  const busBenchMats: THREE.Matrix4[] = [];
  const busGlassMats: THREE.Matrix4[] = [];
  for (const [x, z, ry] of busSpots) {
    const fx = Math.sin(ry), fz = Math.cos(ry);
    for (const off of [-2.1, 2.1]) {
      busPostMats.push(mat4(x + fz * off, 1.25, z - fx * off, 0, 1, 1, 1));
    }
    for (const off of [-2.1, 2.1]) props.push({ x: x + fz * off, z: z - fx * off, r: 0.2 });
    // 候车亭整体 AABB（ry 均为直角倍数，长边沿本地 X）
    {
      const alongX = Math.abs(Math.cos(ry)) > 0.5;
      const hw = alongX ? 2.6 : 0.95, hd = alongX ? 0.95 : 2.6;
      colliders.push({ minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd });
    }
    busRoofMats.push(mat4(x, 2.62, z, ry, 1, 1, 1));
    busBenchMats.push(mat4(x - fx * 0.45, 0.62, z - fz * 0.45, ry, 1, 1, 1));
    busGlassMats.push(mat4(x - fx * 0.85, 1.35, z - fz * 0.85, ry, 1, 1, 1));
  }
  group.add(instanced(new THREE.CylinderGeometry(0.06, 0.06, 2.5, 7),
    new THREE.MeshStandardMaterial({ color: 0x39414c, roughness: 0.45, metalness: 0.75 }), busPostMats));
  group.add(instanced(new THREE.BoxGeometry(5.2, 0.12, 1.9),
    new THREE.MeshStandardMaterial({ color: 0x1f6f6b, roughness: 0.5, metalness: 0.4 }), busRoofMats));
  group.add(instanced(new THREE.BoxGeometry(4.4, 0.1, 0.55),
    new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 0.85 }), busBenchMats));
  const busGlass = instanced(new THREE.PlaneGeometry(5, 2.1),
    new THREE.MeshStandardMaterial({ color: 0x9fc4d8, roughness: 0.08, metalness: 0.6, transparent: true, opacity: 0.32, side: THREE.DoubleSide }), busGlassMats);
  busGlass.castShadow = false; group.add(busGlass);

  const binMats: THREE.Matrix4[] = [];
  for (const bx of blockCenters) for (const bz of blockCenters) {
    if (rng() < 0.35) continue;
    binMats.push(mat4(bx - 20.6, 0.55, bz - 20.6, rng() * 3, 1, 1, 1));
    binMats.push(mat4(bx + 20.6, 0.55, bz + 20.6, rng() * 3, 1, 1, 1));
    props.push({ x: bx - 20.6, z: bz - 20.6, r: 0.42 }, { x: bx + 20.6, z: bz + 20.6, r: 0.42 });
  }
  group.add(instanced(new THREE.CylinderGeometry(0.34, 0.29, 0.95, 10),
    new THREE.MeshStandardMaterial({ color: 0x1e5c46, roughness: 0.6, metalness: 0.3 }), binMats));

  const railGeo = (() => {
    const parts: THREE.BufferGeometry[] = [];
    const top = new THREE.BoxGeometry(6, 0.09, 0.09); top.translate(0, 0.95, 0); parts.push(top);
    const mid = new THREE.BoxGeometry(6, 0.07, 0.07); mid.translate(0, 0.55, 0); parts.push(mid);
    for (const off of [-2.8, -0.95, 0.95, 2.8]) {
      const post = new THREE.CylinderGeometry(0.045, 0.045, 1, 6); post.translate(off, 0.5, 0); parts.push(post);
    }
    return mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)))!;
  })();
  const railMats: THREE.Matrix4[] = [];
  for (const ix of [-240, 0, 240]) for (const iz of [-240, 0, 240]) { // 护栏只主路口，省三角面
    railMats.push(mat4(ix + 13.5, 0.18, iz + 9.7, 0, 1, 1, 1));
    railMats.push(mat4(ix - 13.5, 0.18, iz - 9.7, 0, 1, 1, 1));
    railMats.push(mat4(ix + 9.7, 0.18, iz - 13.5, Math.PI / 2, 1, 1, 1));
    railMats.push(mat4(ix - 9.7, 0.18, iz + 13.5, Math.PI / 2, 1, 1, 1));
    colliders.push(
      { minX: ix + 10.5, maxX: ix + 16.5, minZ: iz + 9.45, maxZ: iz + 9.95 },
      { minX: ix - 16.5, maxX: ix - 10.5, minZ: iz - 9.95, maxZ: iz - 9.45 },
      { minX: ix + 9.45, maxX: ix + 9.95, minZ: iz - 16.5, maxZ: iz - 10.5 },
      { minX: ix - 9.95, maxX: ix - 9.45, minZ: iz + 10.5, maxZ: iz + 16.5 },
    );
  }
  group.add(instanced(railGeo,
    new THREE.MeshStandardMaterial({ color: 0x8b95a3, roughness: 0.4, metalness: 0.8 }), railMats));

  // ---------- 灌木 + 草坪 ----------
  const bushMats: THREE.Matrix4[] = [];
  const bushColors: THREE.Color[] = [];
  const grassMats: THREE.Matrix4[] = [];
  for (const bx of blockCenters) for (const bz of blockCenters) {
    for (let i = 0; i < 7; i++) {
      if (rng() < (Math.max(Math.abs(bx), Math.abs(bz)) > 150 ? 0.65 : 0.3)) continue;
      const edge = Math.floor(rng() * 4);
      const t = (rng() - 0.5) * 38;
      const bx2 = bx + (edge === 0 ? t : edge === 1 ? t : edge === 2 ? -20.9 : 20.9);
      const bz2 = bz + (edge === 0 ? -20.9 : edge === 1 ? 20.9 : t);
      const sc = 0.55 + rng() * 0.55;
      bushMats.push(mat4(bx2, 0.42 * sc + 0.14, bz2, rng() * 3, sc, sc * 0.78, sc));
      props.push({ x: bx2, z: bz2, r: 0.55 * sc });
      bushColors.push(new THREE.Color().setHSL(0.29 + rng() * 0.05, 0.36, 0.5 + rng() * 0.14));
    }
    if (rng() < 0.75) {
      grassMats.push(mat4(bx + (rng() - 0.5) * 22, 0.2, bz + (rng() - 0.5) * 22, rng() * 3, 1, 1, 1));
    }
  }
  const bushGeo = (() => {
    const g = mergeVertices(new THREE.IcosahedronGeometry(0.85, 0)); // 焊接+平滑法线，detail0 省三角面
    const pos = g.attributes.position as THREE.BufferAttribute;
    const rngB = seededRng(2468);
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const n = 1 + (rngB() - 0.5) * 0.4;
      pos.setXYZ(i, v.x * n, Math.max(v.y * n, -0.55), v.z * n);
    }
    g.computeVertexNormals();
    return g.index ? g.toNonIndexed() : g;
  })();
  const bushes = instanced(bushGeo,
    new THREE.MeshStandardMaterial({ color: 0xdceccf, roughness: 0.97, flatShading: false, emissive: 0x2e4d1a, emissiveIntensity: 0.9 }), bushMats, false); // 灌木不投影，省 shadow pass
  bushColors.forEach((c, i) => bushes.setColorAt(i, c));
  if (bushes.instanceColor) bushes.instanceColor.needsUpdate = true;
  group.add(bushes);
  const grassTex = grassTexture(); grassTex.repeat.set(3, 3);
  const grassGeo = new THREE.PlaneGeometry(11, 8); grassGeo.rotateX(-Math.PI / 2);
  const grass = instanced(grassGeo, new THREE.MeshStandardMaterial({ map: grassTex, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), grassMats);
  grass.castShadow = false;
  group.add(grass);


  // ---------- 建筑基座 AO（烘焙感接触阴影）+ 雨天积水 ----------
  const aoGeo = new THREE.PlaneGeometry(1, 1); aoGeo.rotateX(-Math.PI / 2);
  const ao = instanced(aoGeo, new THREE.MeshBasicMaterial({
    map: glowTexture(), color: 0x000000, transparent: true, opacity: 0.34, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  }), aoMats);
  ao.castShadow = false; ao.receiveShadow = false;
  group.add(ao);

  const puddleMats: THREE.Matrix4[] = [];
  for (let i = 0; i < 210; i++) {
    const line = ROAD_LINES[Math.floor(rng() * ROAD_LINES.length)];
    const along = -310 + rng() * 620;
    const off = (rng() - 0.5) * 11;
    const sc = 0.7 + rng() * 1.7;
    if (rng() < 0.5) puddleMats.push(mat4(line + off, 0.055, along, rng() * 3, sc, 1, sc * (0.55 + rng() * 0.5)));
    else puddleMats.push(mat4(along, 0.055, line + off, rng() * 3, sc, 1, sc * (0.55 + rng() * 0.5)));
  }
  const puddleGeo = new THREE.CircleGeometry(1.6, 20); puddleGeo.rotateX(-Math.PI / 2);
  const puddleMat = new THREE.MeshStandardMaterial({
    color: 0x2c3e50, roughness: 0.04, metalness: 0.85, envMapIntensity: 2.2,
    transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  });
  const puddles = instanced(puddleGeo, puddleMat, puddleMats);
  puddles.castShadow = false; puddles.receiveShadow = false;
  group.add(puddles);


  return {
    group, colliders, props, facadeMats, signMats, shopMat: shopMatRef.current!, lampHeadMat, lampGlowMat, streakMat,
    roadMat, groundMat, neonSpots, trafficMats, puddleMat, crownMat,
    stats: { buildings: buildingCount, lamps: poleMats.length, trees: trunkMats.length + trunkOuterMats.length, signs: signSpots.length },
  };
}

/** 圆形碰撞体推出所有楼宇 AABB（人物与汽车共用，保证不穿楼）。 */
export function resolveCollisions(pos: THREE.Vector3, radius: number, colliders: Aabb[]): void {
  for (const b of colliders) {
    const cx = Math.max(b.minX, Math.min(pos.x, b.maxX));
    const cz = Math.max(b.minZ, Math.min(pos.z, b.maxZ));
    const dx = pos.x - cx, dz = pos.z - cz;
    const d2 = dx * dx + dz * dz;
    if (d2 >= radius * radius) continue;
    if (d2 > 1e-6) {
      const d = Math.sqrt(d2);
      pos.x = cx + (dx / d) * radius;
      pos.z = cz + (dz / d) * radius;
    } else {
      // 圆心在楼内：沿最小穿透轴推出
      const left = pos.x - b.minX, right = b.maxX - pos.x, top = pos.z - b.minZ, bottom = b.maxZ - pos.z;
      const m = Math.min(left, right, top, bottom);
      if (m === left) pos.x = b.minX - radius;
      else if (m === right) pos.x = b.maxX + radius;
      else if (m === top) pos.z = b.minZ - radius;
      else pos.z = b.maxZ + radius;
    }
  }
  pos.x = Math.max(-WORLD_R, Math.min(WORLD_R, pos.x));
  pos.z = Math.max(-WORLD_R, Math.min(WORLD_R, pos.z));
}

/** 圆形碰撞体推出所有道具圆（树/路灯/长椅/消防栓等），返回是否发生推出。 */
export function resolvePropCollisions(pos: THREE.Vector3, radius: number, props: CircleCollider[]): boolean {
  let hit = false;
  for (const p of props) {
    const dx = pos.x - p.x, dz = pos.z - p.z;
    const rr = radius + p.r;
    if (Math.abs(dx) > rr || Math.abs(dz) > rr) continue;
    const d2 = dx * dx + dz * dz;
    if (d2 >= rr * rr) continue;
    hit = true;
    if (d2 > 1e-6) {
      const d = Math.sqrt(d2);
      pos.x = p.x + (dx / d) * rr;
      pos.z = p.z + (dz / d) * rr;
    } else {
      pos.x = p.x + rr;
    }
  }
  return hit;
}
