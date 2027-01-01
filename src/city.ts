// NEON CITY 城市生成：道路网格 + InstancedMesh 楼宇/路灯/树/招牌，控制 Draw Calls。
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { bannerTexture, darkInteriorTexture, facadeTextures, glowTexture, groundPbr, leafClusterTexture, podiumPbr, roadPbr, seededRng, shutterTexture, sidewalkPbr, signTexture, solidWallTexture, streakTexture, zebraPbr, grassTexture } from './textures';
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
  skylineMat: THREE.MeshStandardMaterial;
  signMats: THREE.MeshStandardMaterial[];
  lampHeadMat: THREE.MeshStandardMaterial;
  lampGlowMat: THREE.PointsMaterial;
  streakMat: THREE.MeshBasicMaterial;
  roadMat: THREE.MeshStandardMaterial;
  groundMat: THREE.MeshStandardMaterial;
  sidewalkMat: THREE.MeshStandardMaterial;
  zebraMat: THREE.MeshStandardMaterial;
  signGlowMat: THREE.MeshBasicMaterial;
  neonTubeMat: THREE.MeshBasicMaterial;
  setTrafficGlow: (nsState: number, ewState: number, opacity: number) => void;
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

/**
 * 让楼宇贴图按楼体真实尺寸平铺，并按窗格哈希随机亮灭/亮度/色温。
 * 横向重复按当前面的真实宽度取整：窄面不再挤压窗户，转角不再切出半扇窗。
 * 零新增 Draw Call/三角面/贴图采样；远处按像素足迹混合回平均亮窗率防摩尔纹。
 */
function patchFacade(material: THREE.MeshStandardMaterial, litRatio = 0, randomizeWindows = false): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFacadeLitRatio = { value: litRatio };
    shader.uniforms.uFacadeRandomize = { value: randomizeWindows ? 1 : 0 };
    shader.vertexShader = `
      varying vec2 vFacadeCellUv;
      varying vec3 vFacadeSeed;
    ` + shader.vertexShader.replace(
      '#include <uv_vertex>',
      `#include <uv_vertex>
      vFacadeCellUv = vMapUv;
      vFacadeSeed = vec3(0.0);
      #ifdef USE_INSTANCING
        vec3 iScale = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
        vec2 facadeRepeat;
        if (abs(normal.y) > 0.5) {
          facadeRepeat = vec2(max(1.0, floor(iScale.x / 4.0 + 0.5)), max(1.0, floor(iScale.z / 4.0 + 0.5)));
        } else {
          float faceWidth = abs(normal.x) > 0.5 ? iScale.z : iScale.x;
          facadeRepeat = vec2(max(1.0, floor(faceWidth / 4.0 + 0.5)), max(1.0, floor(iScale.y / 4.0 + 0.5)));
        }
        vMapUv *= facadeRepeat;
        vFacadeCellUv = vMapUv;
        float facadeFace = normal.x > 0.5 ? 1.0 : normal.x < -0.5 ? 2.0
          : normal.z > 0.5 ? 3.0 : normal.z < -0.5 ? 4.0 : 5.0;
        // 量化实例坐标作种子：同栋楼各窗不同、正反面不同、相邻楼也不同
        vFacadeSeed = vec3(floor((instanceMatrix[3].xz + vec2(720.0)) / 7.0), facadeFace);
        #ifdef USE_EMISSIVEMAP
          vEmissiveMapUv *= facadeRepeat;
        #endif
        #ifdef USE_BUMPMAP
          vBumpMapUv *= facadeRepeat;
        #endif
        #ifdef USE_NORMALMAP
          vNormalMapUv *= facadeRepeat;
        #endif
        #ifdef USE_ROUGHNESSMAP
          vRoughnessMapUv *= facadeRepeat;
        #endif
      #endif`,
    );
    shader.fragmentShader = `
      varying vec2 vFacadeCellUv;
      varying vec3 vFacadeSeed;
      uniform float uFacadeLitRatio;
      uniform float uFacadeRandomize;
      float facadeHash(vec2 p) {
        p = fract(p * vec2(123.34, 345.45));
        p += dot(p, p + 34.345);
        return fract(p.x * p.y);
      }
      vec2 facadeCellKey(float salt) {
        return floor(vFacadeCellUv) + vFacadeSeed.xy * vec2(17.0, 29.0)
          + vec2(vFacadeSeed.z * 41.0 + salt * 67.0, vFacadeSeed.z * 13.0 + salt * 31.0);
      }
    ` + shader.fragmentShader
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        if (uFacadeRandomize > 0.5) {
          // 白天也给每格 ±4% 色调，整面立面不再是同一张窗帘的点阵
          diffuseColor.rgb *= 0.96 + facadeHash(facadeCellKey(3.0)) * 0.08;
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        if (uFacadeRandomize > 0.5) {
          float litHash = facadeHash(facadeCellKey(0.0));
          float brightHash = facadeHash(facadeCellKey(1.0));
          float tempHash = facadeHash(facadeCellKey(2.0));
          float cellPixels = 1.0 / max(max(fwidth(vFacadeCellUv.x), fwidth(vFacadeCellUv.y)), 0.0001);
          float cellBlend = smoothstep(1.5, 5.0, cellPixels);
          float litGate = mix(uFacadeLitRatio, step(litHash, uFacadeLitRatio), cellBlend);
          float brightness = mix(1.0, 0.55 + brightHash * 0.6, cellBlend);
          vec3 temperature = mix(vec3(1.0), mix(vec3(1.08, 0.92, 0.74), vec3(0.78, 0.9, 1.12), tempHash), cellBlend);
          totalEmissiveRadiance *= litGate * brightness * temperature;
        }`,
      );
  };
  material.customProgramCacheKey = () => 'neon-facade-v2';
}

export function buildCity(): City {
  const rng = seededRng(20261231);
  const group = new THREE.Group();
  const colliders: Aabb[] = [];
  const props: CircleCollider[] = [];

  // ---------- 地面 ----------
  const groundSet = groundPbr();
  for (const t of [groundSet.map, groundSet.normalMap, groundSet.roughnessMap]) t.repeat.set(104, 104);
  const groundMat = new THREE.MeshStandardMaterial({
    map: groundSet.map, normalMap: groundSet.normalMap, normalScale: new THREE.Vector2(0.7, 0.7),
    roughnessMap: groundSet.roughnessMap, roughness: 1, metalness: 0.02, envMapIntensity: 0.35,
  });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(880, 880), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  group.add(ground);

  // ---------- 道路（InstancedMesh 长条，一次绘制全部 14 条） ----------
  const roadSet = roadPbr();
  for (const t of [roadSet.map, roadSet.normalMap, roadSet.roughnessMap]) t.repeat.set(1, 41);
  // roughness 由湿滑遮罩图驱动（干 0.78/水渍 0.12），标量随雨天整体再降
  const roadMat = new THREE.MeshStandardMaterial({
    map: roadSet.map, normalMap: roadSet.normalMap, normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: roadSet.roughnessMap, roughness: 1, metalness: 0.06, envMapIntensity: 0.85,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
  });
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
  const zebraSet = zebraPbr();
  const zebraMat = new THREE.MeshStandardMaterial({
    map: zebraSet.map, normalMap: zebraSet.normalMap, normalScale: new THREE.Vector2(0.6, 0.6),
    roughnessMap: zebraSet.roughnessMap, roughness: 1, metalness: 0.02, envMapIntensity: 0.8,
    transparent: true, alphaTest: 0.38, // 磨损剥落处露出沥青，不再整块发灰
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const zebras = instanced(zebraGeo, zebraMat, zebraMats);
  zebras.castShadow = false;
  group.add(zebras);

  // ---------- 街区：人行道板 + 楼宇 ----------
  const sideSet = sidewalkPbr();
  for (const t of [sideSet.map, sideSet.normalMap, sideSet.roughnessMap]) t.repeat.set(10, 10);
  const sidewalkMat = new THREE.MeshStandardMaterial({
    map: sideSet.map, normalMap: sideSet.normalMap, normalScale: new THREE.Vector2(0.9, 0.9),
    roughnessMap: sideSet.roughnessMap, roughness: 1, metalness: 0.02, envMapIntensity: 0.5,
  });
  const slabMats: THREE.Matrix4[] = [];

  const facadeDefs = [
    { base: '#7d7468', trim: '#5d554b', lit: 0.55, style: 'stone' as const },  // 暖灰石材（老城）
    { base: '#5b6672', trim: '#414a55', lit: 0.62, style: 'glass' as const },  // 玻璃幕墙（现代）
    { base: '#8a6a58', trim: '#6b4f3f', lit: 0.45, style: 'brick' as const },  // 砖红（住宅）
  ];
  const facadeMats = facadeDefs.map((d, i) => {
    const f = facadeTextures(d.base, d.trim, 1000 + i * 37, d.lit, d.style);
    const m = new THREE.MeshStandardMaterial({
      map: f.map, emissiveMap: f.emissive, emissive: 0xffd9a0, emissiveIntensity: 0.0,
      normalMap: f.normalMap, normalScale: new THREE.Vector2(0.9, 0.9),
      roughnessMap: f.roughnessMap, roughness: 1, metalness: 0.1, envMapIntensity: 0.75,
    });
    patchFacade(m, d.lit, true);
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
  const bannerSpots: Array<{ x: number; y: number; z: number; ry: number }> = [];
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
        // 竖向横幅招牌（中层楼破重复，少量随机）
        if (p.h > 16 && rng() < 0.2) {
          const side = Math.floor(rng() * 4);
          const ry = [Math.PI, 0, -Math.PI / 2, Math.PI / 2][side];
          const fx = Math.sin(ry), fz = Math.cos(ry);
          const faceDist = (side < 2 ? p.d : p.w) / 2;
          const off = (rng() - 0.5) * (side < 2 ? p.w : p.d) * 0.55;
          bannerSpots.push({
            x: p.x + fx * (faceDist + 0.3) + fz * off,
            y: Math.min(p.h - 3.2, 11 + rng() * 8),
            z: p.z + fz * (faceDist + 0.3) - fx * off, ry,
          });
        }
        // 墙面空调外机补密（玻璃幕墙/砖楼都挂，破整面重复；新区也少量）
        if (p.h > 14 && rng() < (outer ? 0.3 : 0.55)) {
          const side = Math.floor(rng() * 4);
          const ry = [Math.PI, 0, -Math.PI / 2, Math.PI / 2][side];
          const fx = Math.sin(ry), fz = Math.cos(ry);
          const faceDist = (side < 2 ? p.d : p.w) / 2;
          for (let fy = 8; fy < p.h - 2; fy += 7.5) {
            if (rng() < 0.45) continue;
            const off = (rng() - 0.5) * (side < 2 ? p.w : p.d) * 0.7;
            wallAcMats.push(mat4(p.x + fx * (faceDist + 0.24) + fz * off, fy, p.z + fz * (faceDist + 0.24) - fx * off, ry, 1, 1, 1));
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
  const podiumSet = podiumPbr();
  const podiumMat = new THREE.MeshStandardMaterial({
    map: podiumSet.map, normalMap: podiumSet.normalMap, normalScale: new THREE.Vector2(0.8, 0.8),
    roughnessMap: podiumSet.roughnessMap, roughness: 1, metalness: 0.08, envMapIntensity: 0.7,
  });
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
  const skylineMat = facadeMats[0].clone();
  skylineMat.fog = false; // 远景不被指数雾吞成色块，靠自身灰调+窗格保持城市层次
  skylineMat.color.set(0x77828d);
  patchFacade(skylineMat, 0.52, true);
  const skyline = instanced(boxGeo, skylineMat, skylineMats); // 石材立面+逐窗随机亮灭，避免雾中淡蓝剪影
  {
    const c = new THREE.Color();
    const tints = [0x9aa3ad, 0xb0a294, 0x8d99a6, 0xa89a8c, 0x7f8b96];
    skylineMats.forEach((_, j) => {
      c.set(tints[Math.floor(rng() * tints.length)]).multiplyScalar(0.82 + rng() * 0.3);
      skyline.setColorAt(j, c);
    });
    if (skyline.instanceColor) skyline.instanceColor.needsUpdate = true;
  }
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
          const crownColor = new THREE.Color().setHSL(0.27 + rng() * 0.07, 0.3, 0.82 + rng() * 0.18);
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
  // 树冠：多片交叉 Alpha 镂空叶片卡（cross-quad cluster）+ alphaTest 免排序，
  // 阳光漏缝、边缘不规则；每棵 8 三角（原团块 40），性能与观感双赢。
  const makeCrownGeo = () => {
    const parts: THREE.BufferGeometry[] = [];
    const planes: Array<[number, number, number, number, number]> = [
      // ry, y, w, h, tiltZ
      [0, 0.35, 3.6, 2.9, 0.06], [Math.PI / 3, 0.3, 3.4, 2.8, -0.08],
      [(2 * Math.PI) / 3, 0.42, 3.5, 2.7, 0.1], [Math.PI / 6, 1.15, 2.5, 2.0, -0.14],
    ];
    for (const [ry, y, w, h, tilt] of planes) {
      const g = new THREE.PlaneGeometry(w, h);
      g.applyMatrix4(new THREE.Matrix4().compose(
        new THREE.Vector3(0, y, 0),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, tilt)),
        new THREE.Vector3(1, 1, 1),
      ));
      parts.push(g.index ? g.toNonIndexed() : g);
    }
    return mergeGeometries(parts)!;
  };
  const crownMat = new THREE.MeshStandardMaterial({
    map: leafClusterTexture(), alphaTest: 0.42, side: THREE.DoubleSide,
    roughness: 0.95, metalness: 0, envMapIntensity: 0.25,
    emissive: 0x2e4d1a, emissiveIntensity: 0.5, // 微透光，背光不死黑
  });
  const crowns = instanced(makeCrownGeo(), crownMat, crownMats, false);
  crownColors.forEach((c, i) => crowns.setColorAt(i, c));
  if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
  group.add(crowns);
  const crownsOuter = instanced(makeCrownGeo(), crownMat, crownOuterMats, false);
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
  // 街角霓虹图腾：主路口（±60/±120）各一根，斜对路口，补齐街角锚点
  const totemPoles: Array<[number, number]> = [];
  for (const ix of [-120, -60, 0, 60, 120]) for (const iz of [-120, -60, 0, 60, 120]) {
    if (ix === 0 && iz === 0) continue; // 中央路口已有四根斜招牌
    const cx = ((ix + iz) / 60) % 2 === 0 ? 9.7 : -9.7;
    const cz = ((ix - iz) / 60) % 2 === 0 ? 9.7 : -9.7;
    const sx = ix + cx, sz = iz + cz;
    signSpots.push({ x: sx, y: 4.5, z: sz, ry: Math.atan2(-cx, -cz), s: 0.48 });
    totemPoles.push([sx, sz]);
    props.push({ x: sx, z: sz, r: 0.26 });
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
  const signPoleMats = [...[[8.6, -8.6], [-8.6, -8.6], [-8.6, 8.6], [8.6, 8.6]] as Array<[number, number]>, ...totemPoles]
    .map(([x, z]) => mat4(x, 2.0, z, 0, 1, 1.05, 1));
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
  { // 竖向横幅（单贴图 + 实例色染色，1 draw）
    const bTex = bannerTexture();
    const bMat = new THREE.MeshStandardMaterial({
      map: bTex, emissiveMap: bTex, emissive: 0xffffff, emissiveIntensity: 0.4, roughness: 0.6, side: THREE.DoubleSide,
    });
    signMats.push(bMat);
    const banners = instanced(new THREE.PlaneGeometry(1.15, 4.6), bMat,
      bannerSpots.map((b) => mat4(b.x, b.y, b.z, b.ry, 1, 1, 1)));
    bannerSpots.forEach((_, i) => banners.setColorAt(i, new THREE.Color(signDefs[i % signDefs.length].color)));
    if (banners.instanceColor) banners.instanceColor.needsUpdate = true;
    banners.castShadow = false; banners.receiveShadow = false;
    group.add(banners);
  }
  const streakGeo = new THREE.PlaneGeometry(5.4, 11); streakGeo.rotateX(-Math.PI / 2);
  const streakMat = new THREE.MeshBasicMaterial({
    map: streakTexture(), transparent: true, opacity: 0.0, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
  });
  const streaks = instanced(streakGeo, streakMat, streakMats);
  streakColors.forEach((c, i) => streaks.setColorAt(i, c));
  if (streaks.instanceColor) streaks.instanceColor.needsUpdate = true;
  streaks.castShadow = false; streaks.receiveShadow = false;
  group.add(streaks);

  // 招牌辉光片（模拟 Bloom：招牌后大号柔光，夜晚/雨天增强，零后处理）
  const signGlowMat = new THREE.MeshBasicMaterial({
    map: glowTexture(), transparent: true, opacity: 0.1, depthWrite: false,
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  {
    const haloMats: THREE.Matrix4[] = [], haloCols: THREE.Color[] = [];
    const pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3();
    signBuckets.forEach((bucket, k) => {
      for (const m of bucket) {
        m.decompose(pos, quat, scl);
        const nx = m.elements[8], nz = m.elements[10]; // 面片法线（本地 +Z 旋转后）
        dummy.position.set(pos.x - nx * 0.06, pos.y, pos.z - nz * 0.06);
        dummy.quaternion.copy(quat);
        dummy.scale.copy(scl);
        dummy.updateMatrix();
        haloMats.push(dummy.matrix.clone());
        haloCols.push(new THREE.Color(signDefs[k].color));
      }
    });
    dummy.rotation.set(0, 0, 0); dummy.quaternion.identity();
    const halos = instanced(new THREE.PlaneGeometry(11, 3.9), signGlowMat, haloMats);
    haloCols.forEach((c, i) => halos.setColorAt(i, c));
    if (halos.instanceColor) halos.instanceColor.needsUpdate = true;
    halos.castShadow = false; halos.receiveShadow = false; halos.renderOrder = 3;
    group.add(halos);
  }
  // 图腾杆竖向霓虹灯管
  const neonTubeMat = new THREE.MeshBasicMaterial({ color: 0x888888, toneMapped: false });
  {
    const tubeColors = [0x22d3ee, 0xe879f9, 0xfbbf24, 0x4ade80, 0xfb7185, 0x60a5fa];
    const tubeMats = totemPoles.map(([x, z]) => mat4(x, 2.3, z, 0, 1, 1, 1));
    const tubes = instanced(new THREE.BoxGeometry(0.07, 4.4, 0.07), neonTubeMat, tubeMats);
    tubeMats.forEach((_, i) => tubes.setColorAt(i, new THREE.Color(tubeColors[i % tubeColors.length])));
    if (tubes.instanceColor) tubes.instanceColor.needsUpdate = true;
    tubes.castShadow = false; tubes.receiveShadow = false;
    group.add(tubes);
  }

  // 底层店面模块化（去书架感）：A 卷帘门 / B 内凹深色橱窗 / C 实墙+凸出灯箱，三套交替
  const shopSpots = signSpots.filter((sp) => sp.y < 10 && (Math.abs(Math.abs(sp.x) - 8.6) > 0.01 || Math.abs(Math.abs(sp.z) - 8.6) > 0.01));
  const moduleMats: THREE.Matrix4[][] = [[], [], []];
  const frameMats: THREE.Matrix4[] = [];   // 门面进深凹槽边框（凸出墙面）
  const lightboxMats: THREE.Matrix4[] = []; // C 型凸出灯箱
  const lightboxCols: THREE.Color[] = [];
  shopSpots.forEach((sp, i) => {
    const fx = Math.sin(sp.ry), fz = Math.cos(sp.ry);
    const kind = i % 3;
    // B 内凹更深（-0.34），A/C 贴墙（-0.1）：进深层次
    const depth = kind === 1 ? -0.34 : -0.1;
    moduleMats[kind].push(mat4(sp.x + fx * depth, 1.55, sp.z + fz * depth, sp.ry, 1, 1, 1));
    frameMats.push(mat4(sp.x + fx * 0.02, 1.58, sp.z + fz * 0.02, sp.ry, 1, 1, 1));
    if (kind === 2) { // 凸出灯箱：垂直墙面伸出，支架感
      const tx = fz, tz = -fx; // 沿墙切线
      lightboxMats.push(mat4(sp.x + fx * 0.55 + tx * 3.1, 2.5, sp.z + fz * 0.55 + tz * 3.1, sp.ry, 1, 1, 1));
      lightboxCols.push(new THREE.Color(signDefs[i % signDefs.length].color));
    }
  });
  const shopTexB = darkInteriorTexture(5151);
  const shopMat = new THREE.MeshStandardMaterial({
    map: shopTexB, emissiveMap: shopTexB, emissive: 0xffffff, emissiveIntensity: 0.3,
    roughness: 0.18, metalness: 0.12, envMapIntensity: 1.1, // 玻璃反射但室内深色不过曝
  });
  shopMatRef.current = shopMat;
  const moduleTex = [shutterTexture(6101), null, solidWallTexture(6103)] as const;
  const moduleMaterials = [
    new THREE.MeshStandardMaterial({ map: moduleTex[0], roughness: 0.52, metalness: 0.45, envMapIntensity: 0.7 }),
    shopMat,
    new THREE.MeshStandardMaterial({ map: moduleTex[2], roughness: 0.85, metalness: 0.04, envMapIntensity: 0.4 }),
  ];
  moduleMaterials.forEach((m, k) => {
    const im = instanced(new THREE.PlaneGeometry(7.6, 2.9), m, moduleMats[k]);
    im.castShadow = false;
    group.add(im);
  });
  { // 进深边框：上下左右四条深色框合并几何
    const parts: THREE.BufferGeometry[] = [];
    const top = new THREE.BoxGeometry(7.9, 0.22, 0.42); top.translate(0, 1.56, 0); parts.push(top);
    const bot = new THREE.BoxGeometry(7.9, 0.18, 0.42); bot.translate(0, -1.52, 0); parts.push(bot);
    const l = new THREE.BoxGeometry(0.24, 3.2, 0.42); l.translate(-3.86, 0, 0); parts.push(l);
    const r = new THREE.BoxGeometry(0.24, 3.2, 0.42); r.translate(3.86, 0, 0); parts.push(r);
    const frames = instanced(mergeGeometries(parts.map((g) => g.toNonIndexed()))!,
      new THREE.MeshStandardMaterial({ color: 0x1d2129, roughness: 0.5, metalness: 0.55 }), frameMats);
    frames.castShadow = false;
    group.add(frames);
  }
  { // 凸出灯箱（发光盒体，实例色）
    const boxes = instanced(new THREE.BoxGeometry(0.22, 1.7, 0.95),
      new THREE.MeshStandardMaterial({ color: 0x14161e, emissive: 0xffffff, emissiveIntensity: 0.55, roughness: 0.4 }), lightboxMats);
    lightboxCols.forEach((c, i) => boxes.setColorAt(i, c));
    if (boxes.instanceColor) boxes.instanceColor.needsUpdate = true;
    boxes.castShadow = false;
    group.add(boxes);
    signMats.push(boxes.material as THREE.MeshStandardMaterial); // 夜里随招牌一起亮（强度已克制）
  }
  // 店面斜遮阳棚（替代平雨棚，深青/深蓝两色错开）
  const canopyMats = shopSpots.map((sp) => {
    const fx = Math.sin(sp.ry), fz = Math.cos(sp.ry);
    return mat4(sp.x + fx * 0.8, 3.22, sp.z + fz * 0.8, sp.ry, 1, 1, 1);
  });
  const canopyGeo = new THREE.BoxGeometry(8.2, 0.12, 1.8);
  canopyGeo.rotateX(0.4); // 本地斜面：外缘下垂
  const canopies = instanced(canopyGeo,
    new THREE.MeshStandardMaterial({ roughness: 0.88, metalness: 0.02, envMapIntensity: 0.35 }), canopyMats);
  canopyMats.forEach((_, i) => canopies.setColorAt(i, new THREE.Color(i % 2 ? 0x274b4a : 0x2e3d4d)));
  if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;
  canopies.castShadow = false;
  group.add(canopies);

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
  // 信号灯辉光：南北/东西各一个 Points（顶点色区分红黄绿，亮灯色亮、灭灯黑色在加色混合下不可见）
  const trafficGlowUpdaters: Record<'ns' | 'ew', (state: number, opacity: number) => void> = { ns: () => {}, ew: () => {} };
  for (const grp of ['ns', 'ew'] as const) {
    const posArr: number[] = [], colArr: number[] = [], stateOf: number[] = [];
    for (let i = 0; i < 3; i++) {
      const discs = instanced(new THREE.CircleGeometry(0.13, 12), trafficMats[grp][i], tlDiscMats[grp][i]);
      discs.castShadow = false; discs.receiveShadow = false;
      group.add(discs);
      for (const m of tlDiscMats[grp][i]) {
        posArr.push(m.elements[12], m.elements[13], m.elements[14]);
        colArr.push(0, 0, 0);
        stateOf.push(i);
      }
    }
    const gGeo = new THREE.BufferGeometry();
    gGeo.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
    gGeo.setAttribute('color', new THREE.Float32BufferAttribute(colArr, 3));
    const gMat = new THREE.PointsMaterial({
      map: glowTexture(), vertexColors: true, size: 1.9, sizeAttenuation: true,
      transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const pts = new THREE.Points(gGeo, gMat);
    pts.frustumCulled = false;
    group.add(pts);
    const palette = [new THREE.Color(0xef4444), new THREE.Color(0xfacc15), new THREE.Color(0x22c55e)];
    trafficGlowUpdaters[grp] = (state, opacity) => {
      gMat.opacity = opacity;
      const attr = gGeo.attributes.color as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      for (let i = 0; i < stateOf.length; i++) {
        const c = stateOf[i] === state ? palette[state] : null;
        arr[i * 3] = c ? c.r : 0; arr[i * 3 + 1] = c ? c.g : 0; arr[i * 3 + 2] = c ? c.b : 0;
      }
      attr.needsUpdate = true;
    };
  }
  const setTrafficGlow = (nsState: number, ewState: number, opacity: number) => {
    trafficGlowUpdaters.ns(nsState, opacity);
    trafficGlowUpdaters.ew(ewState, opacity);
  };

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
  for (const ix of [-120, -60, 0, 60, 120]) for (const iz of [-120, -60, 0, 60, 120]) { // 护栏：主路口全覆盖（视觉锚点），守三角面不铺新区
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

  // ---------- 路边杂物：交通锥 / 油桶 / 木箱（街角生活气息，实例化） ----------
  {
    const coneMats: THREE.Matrix4[] = [], coneCols: THREE.Color[] = [];
    for (const side of [-1, 1]) for (let z = -78; z <= -12; z += 16.5) {
      coneMats.push(mat4(side * 7.85, 0.32, z + (side > 0 ? 4 : 0), rng() * 3, 1, 1, 1));
      coneCols.push(new THREE.Color(rng() < 0.75 ? 0xf97316 : 0xe2e8f0));
      props.push({ x: side * 7.85, z: z + (side > 0 ? 4 : 0), r: 0.24 });
    }
    for (const ix of [-120, -60, 60, 120]) for (const iz of [-60, 0, 60]) {
      coneMats.push(mat4(ix + 9.1, 0.32, iz - 9.1, rng() * 3, 1, 1, 1));
      coneCols.push(new THREE.Color(0xf97316));
      props.push({ x: ix + 9.1, z: iz - 9.1, r: 0.24 });
    }
    const coneGeo = mergeGeometries([
      new THREE.ConeGeometry(0.21, 0.58, 9).translate(0, 0.05, 0).toNonIndexed(),
      new THREE.BoxGeometry(0.44, 0.05, 0.44).translate(0, -0.27, 0).toNonIndexed(),
    ])!;
    const cones = instanced(coneGeo, new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.02, envMapIntensity: 0.6 }), coneMats);
    coneCols.forEach((c, i) => cones.setColorAt(i, c));
    if (cones.instanceColor) cones.instanceColor.needsUpdate = true;
    cones.castShadow = false;
    group.add(cones);

    const barrelMats: THREE.Matrix4[] = [], barrelCols: THREE.Color[] = [];
    for (const bx of blockCenters) for (const bz of blockCenters) {
      if (rng() < 0.45) continue;
      const x = bx + (rng() < 0.5 ? -20.9 : 20.9), z = bz + (rng() - 0.5) * 30;
      barrelMats.push(mat4(x, 0.63, z, rng() * 3, 1, 1, 1));
      barrelCols.push(new THREE.Color([0x2563eb, 0xdc2626, 0x475569, 0x0f766e][Math.floor(rng() * 4)]));
      props.push({ x, z, r: 0.38 });
    }
    const barrels = instanced(new THREE.CylinderGeometry(0.31, 0.31, 0.92, 11),
      new THREE.MeshStandardMaterial({ roughness: 0.42, metalness: 0.55, envMapIntensity: 0.8 }), barrelMats);
    barrelCols.forEach((c, i) => barrels.setColorAt(i, c));
    if (barrels.instanceColor) barrels.instanceColor.needsUpdate = true;
    group.add(barrels);

    const crateMats: THREE.Matrix4[] = [];
    for (const side of [-1, 1]) for (const z of [-70, -58, -30, -14]) {
      crateMats.push(mat4(side * 10.55, 0.51, z, rng() * 0.6, 1, 1, 1));
      if (rng() < 0.6) crateMats.push(mat4(side * 10.55, 1.13, z + 0.08, rng() * 0.6, 0.82, 0.82, 0.82));
      props.push({ x: side * 10.55, z, r: 0.48 });
    }
    const crates = instanced(new THREE.BoxGeometry(0.64, 0.62, 0.64),
      new THREE.MeshStandardMaterial({ color: 0x8a6a48, roughness: 0.88, metalness: 0.02 }), crateMats);
    group.add(crates);
  }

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
  const puddleGeo = new THREE.CircleGeometry(1.6, 12); puddleGeo.rotateX(-Math.PI / 2);
  const puddleMat = new THREE.MeshStandardMaterial({
    color: 0x41597a, roughness: 0.03, metalness: 0.85, envMapIntensity: 2.2,
    transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  });
  const puddles = instanced(puddleGeo, puddleMat, puddleMats);
  puddles.castShadow = false; puddles.receiveShadow = false;
  group.add(puddles);


  return {
    group, colliders, props, facadeMats, skylineMat, signMats, shopMat: shopMatRef.current!, lampHeadMat, lampGlowMat, streakMat,
    roadMat, groundMat, sidewalkMat, zebraMat, signGlowMat, neonTubeMat, setTrafficGlow,
    neonSpots, trafficMats, puddleMat, crownMat,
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
