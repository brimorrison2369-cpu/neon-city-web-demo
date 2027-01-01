// 样板街区（方向 C：次世代移动端写实开放世界）
// 中央大道南段 z∈[-86,-2]：Poly Haven CC0 PBR 贴图 + Khronos CarConcept
// 写实轿车 GLB（CC BY 4.0，减面版）+ Quaternius CC0 骨骼动画人物
// + Poly Haven CC0 街景道具/行道树（减面版）。素材来源见 README。
import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { loadGlb } from './assets-pool';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { City } from './city';
import { darkInteriorTexture, glowTexture, roughNoiseTexture, signTexture, streakTexture, wetRoughnessTexture } from './textures';
import { INTERIOR_DEFS } from './interiors';
import { textureUrl } from './assets-data';

export interface Assets {
  character: GLTF;
  cars: { real: GLTF; lod: GLTF };
  props: Record<string, GLTF>;
  tree: GLTF | null;
  cafeSet: GLTF | null; // Poly Haven outdoor_table_chair_set_01 (CC0)，资产管线新接入
}

export async function loadAssets(onProgress: (msg: string, pct: number) => void): Promise<Assets | null> {
  // 统一走资产缓存池（assets-pool.ts）：内嵌资产解码 parse，重复请求共享缓存
  const load = (name: string) => loadGlb(name);
  try {
    onProgress('正在加载写实素材（人物/轿车/街景道具）…', 72);
    const [character, realCar, lodCar, lamp, hydrant, aircon, trash, planter, bench] =
      await Promise.all([
        load('character.glb'), load('car-concept.glb'), load('car-lod.glb'),
        load('street_lamp_01.glb'), load('fire_hydrant.glb'), load('exterior_aircon_unit.glb'),
        load('metal_trash_can.glb'), load('planter_box_01.glb'), load('painted_wooden_bench.glb'),
      ]);
    // 行道树单独加载：失败只缺树，不整体回退（避免一个资产拖垮全部 GLB）
    const tree = await load('tree.glb').catch((err) => {
      console.warn('[NEON CITY] 行道树 GLB 加载失败，样板街暂缺 GLB 树', err);
      return null;
    });
    // 新外部资产（资产驱动管线验证）：Poly Haven 户外桌椅套装 CC0，
    // 9,828→4,998 三角（simplify 下限，薄片椅条）+ 贴图 1k→512 WebP + meshopt，
    // base64 内嵌走 embed 流程；只放 2 套实例化守三角面。
    const cafeSet = await load('outdoor_table_chair_set_01.glb').catch((err) => {
      console.warn('[NEON CITY] 咖啡桌椅 GLB 加载失败', err);
      return null;
    });
    return {
      character,
      cars: { real: realCar, lod: lodCar },
      props: { lamp, hydrant, aircon, trash, planter, bench },
      tree, cafeSet,
    };
  } catch (err) {
    console.warn('[NEON CITY] GLB 素材加载失败，回退程序化模型', err);
    return null;
  }
}

function pbrTexture(name: string, srgb: boolean, rx: number, ry: number): THREE.Texture {
  const t = new THREE.TextureLoader().load(textureUrl(name));
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx, ry);
  t.anisotropy = 16;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export interface SampleStreet {
  group: THREE.Group;
  glassMat: THREE.MeshStandardMaterial;
  lampGlowMat: THREE.PointsMaterial;
  roadMat: THREE.MeshStandardMaterial;
  paveMat: THREE.MeshStandardMaterial;
  signGlowMat: THREE.MeshBasicMaterial;
  streakMat: THREE.MeshBasicMaterial;
  neonTubeMat: THREE.MeshBasicMaterial;
  globeMat: THREE.MeshStandardMaterial;
  shopGlowMat: THREE.MeshStandardMaterial;
}

export interface PropPlacement { targetH: number; x: number; y: number; z: number; ry: number; scaleXZ?: number }

/**
 * 把同一 GLB 道具的多个摆放合并为 InstancedMesh（每个子网格一个实例化网格），
 * 替代逐个 clone：空调/路灯等克隆不再线性增加 Draw Calls。
 */
export function addInstancedProp(group: THREE.Group, gltf: GLTF, placements: PropPlacement[]): void {
  if (!placements.length) return;
  const template = gltf.scene.clone(true);
  template.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(template);
  const size = box.getSize(new THREE.Vector3());
  const meshes: THREE.Mesh[] = [];
  template.traverse((o) => { if (o instanceof THREE.Mesh) meshes.push(o); });
  // 同材质子网格先合并（消防栓 7 子网格→2 材质），再实例化
  const byMat = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[] }>();
  for (const mesh of meshes) {
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const mat = mats[0];
    let entry = byMat.get(mat.name || mat.uuid);
    if (!entry) { entry = { mat, geos: [] }; byMat.set(mat.name || mat.uuid, entry); }
    let geo = mesh.geometry.clone();
    if (geo.index) geo = geo.toNonIndexed();
    for (const name of Object.keys(geo.attributes)) {
      if (!['position', 'normal', 'uv'].includes(name)) geo.deleteAttribute(name);
    }
    if (geo.attributes.uv) {
      const uv = geo.attributes.uv; const arr = new Float32Array(uv.count * 2);
      for (let i = 0; i < uv.count; i++) { arr[i * 2] = uv.getX(i); arr[i * 2 + 1] = uv.getY(i); }
      geo.setAttribute('uv', new THREE.BufferAttribute(arr, 2));
    } else geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
    if (!geo.attributes.normal) geo.computeVertexNormals();
    for (const attrName of ['position', 'normal']) {
      const a = geo.attributes[attrName]; const arr = new Float32Array(a.count * 3);
      for (let i = 0; i < a.count; i++) { arr[i * 3] = a.getX(i); arr[i * 3 + 1] = a.getY(i); arr[i * 3 + 2] = a.getZ(i); }
      geo.setAttribute(attrName, new THREE.BufferAttribute(arr, 3));
    }
    geo.applyMatrix4(mesh.matrixWorld);
    entry.geos.push(geo);
  }
  for (const { mat, geos } of byMat.values()) {
    const merged = mergeGeometries(geos);
    if (!merged) continue;
    const inst = new THREE.InstancedMesh(merged, mat, placements.length);
    placements.forEach((p, i) => {
      const s = p.targetH / Math.max(size.y, 0.001);
      const place = new THREE.Matrix4().compose(
        new THREE.Vector3(p.x, p.y, p.z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, p.ry, 0)),
        new THREE.Vector3(s * (p.scaleXZ ?? 1), s, s * (p.scaleXZ ?? 1)),
      );
      const ground = new THREE.Matrix4().makeTranslation(0, -box.min.y, 0);
      const m = place.multiply(ground);
      inst.setMatrixAt(i, m);
    });
    inst.castShadow = false; // 道具不投阴影，省 shadow pass 三角/调用
    inst.receiveShadow = true;
    inst.frustumCulled = false;
    group.add(inst);
  }
}

export function buildSampleStreet(city: City, assets: Assets | null): SampleStreet {
  const group = new THREE.Group();
  const Z0 = -86, Z1 = -2, LEN = Z1 - Z0, ZC = (Z0 + Z1) / 2;

  // ---------- 道路 PBR（Poly Haven asphalt_02, CC0） ----------
  const roadMat = new THREE.MeshStandardMaterial({
    map: pbrTexture('asphalt_diff.webp', true, 2, 14),
    normalMap: pbrTexture('asphalt_nor.webp', false, 2, 14),
    // 程序湿滑遮罩替代外部 roughness：干区半光、水渍/水痕低粗糙度镜面反射
    roughnessMap: (() => { const t = wetRoughnessTexture(424, 178); t.repeat.set(2, 14); return t; })(),
    roughness: 1, metalness: 0.04, envMapIntensity: 0.75,
  });
  const road = new THREE.Mesh(new THREE.PlaneGeometry(16, LEN), roadMat);
  road.rotation.x = -Math.PI / 2;
  road.position.set(0, 0.06, ZC);
  road.receiveShadow = true;
  group.add(road);

  // 车道线（真实比例：虚线 3m/间隔 4.5m）
  const lineMat = new THREE.MeshStandardMaterial({ color: 0xe8edf3, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const yellowMat = new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const dashGeo = new THREE.PlaneGeometry(0.16, 3); dashGeo.rotateX(-Math.PI / 2);
  const dashMats: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();
  for (let z = Z0 + 3; z < Z1 - 2; z += 7.5) {
    for (const x of [-3.7, 3.7]) {
      dummy.position.set(x, 0.09, z); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1);
      dummy.updateMatrix(); dashMats.push(dummy.matrix.clone());
    }
  }
  const dashes = new THREE.InstancedMesh(dashGeo, lineMat, dashMats.length);
  dashMats.forEach((m, i) => dashes.setMatrixAt(i, m));
  dashes.receiveShadow = true; dashes.frustumCulled = false;
  group.add(dashes);
  for (const x of [-0.22, 0.22]) { // 双黄线
    const l = new THREE.Mesh(new THREE.PlaneGeometry(0.15, LEN), yellowMat);
    l.rotation.x = -Math.PI / 2; l.position.set(x, 0.09, ZC); l.receiveShadow = true;
    group.add(l);
  }
  for (const x of [-7.55, 7.55]) { // 路缘边线
    const l = new THREE.Mesh(new THREE.PlaneGeometry(0.18, LEN), lineMat);
    l.rotation.x = -Math.PI / 2; l.position.set(x, 0.09, ZC); l.receiveShadow = true;
    group.add(l);
  }

  // ---------- 人行道 PBR（Poly Haven concrete_pavement_02, CC0） ----------
  const paveMat = new THREE.MeshStandardMaterial({
    map: pbrTexture('pavement_diff.webp', true, 2, 16),
    normalMap: pbrTexture('pavement_nor.webp', false, 2, 16),
    roughnessMap: (() => { const t = wetRoughnessTexture(425, 208, 78); t.repeat.set(2, 16); return t; })(),
    roughness: 1, metalness: 0.02, envMapIntensity: 0.5,
  });
  for (const side of [-1, 1]) {
    const walk = new THREE.Mesh(new THREE.PlaneGeometry(3.4, LEN), paveMat);
    walk.rotation.x = -Math.PI / 2;
    walk.position.set(side * 9.7, 0.2, ZC);
    walk.receiveShadow = true;
    group.add(walk);
    // 路缘石
    const curb = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.24, LEN),
      new THREE.MeshStandardMaterial({ color: 0x9aa1a9, roughness: 0.85 }));
    curb.position.set(side * 8.05, 0.12, ZC);
    curb.castShadow = true; curb.receiveShadow = true;
    group.add(curb);
  }

  // ---------- 精细建筑立面 ----------
  const brickMat = new THREE.MeshStandardMaterial({
    map: pbrTexture('brick_diff.webp', true, 5, 7),
    normalMap: pbrTexture('brick_nor.webp', false, 5, 7),
    roughnessMap: (() => { const t = roughNoiseTexture(426, 226); t.repeat.set(5, 7); return t; })(),
    roughness: 1, envMapIntensity: 0.4,
  });
  const plasterMat = new THREE.MeshStandardMaterial({
    map: pbrTexture('plaster_diff.webp', true, 4, 6),
    normalMap: pbrTexture('plaster_nor.webp', false, 4, 6),
    roughnessMap: (() => { const t = roughNoiseTexture(427, 214); t.repeat.set(4, 6); return t; })(),
    color: 0xd8cfc2, roughness: 1, envMapIntensity: 0.4,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x5f87a8, roughness: 0.035, metalness: 0.15, envMapIntensity: 3.1, // 参考图玻璃幕墙镜面反射
    transparent: true, opacity: 0.58, emissive: 0xffd9a0, emissiveIntensity: 0.04,
  });
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x22262d, roughness: 0.5, metalness: 0.6 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x191d24, roughness: 0.6, metalness: 0.4 });

  const winFrameMats: THREE.Matrix4[] = [];
  const winGlassMats: THREE.Matrix4[] = [];
  const balconyMats: THREE.Matrix4[] = [];
  const signDefs = [
    { text: '云端咖啡', sub: 'CLOUD CAFE', color: '#22d3ee' },
    { text: '星野酒店', sub: 'STAR HOTEL', color: '#fbbf24' },
    { text: '霓虹酒吧', sub: 'NEON BAR', color: '#e879f9' },
    { text: '夜市大排档', sub: 'NIGHT MARKET', color: '#fb7185' },
  ];
  let signIdx = 0;
  const airconPlacements: PropPlacement[] = [];
  const panelMats: THREE.Matrix4[][] = [[], []];
  const parapetMats: THREE.Matrix4[] = [], roofBoxMats: THREE.Matrix4[] = [];
  const entryMats: THREE.Matrix4[] = [], canopyMats: THREE.Matrix4[] = [];
  const signBuckets: THREE.Matrix4[][] = signDefs.map(() => []);
  const shopGlowMats: THREE.Matrix4[] = [];
  const pushMat = (arr: THREE.Matrix4[], x: number, y: number, z: number, ry = 0, sx = 1, sy = 1, sz = 1) => {
    dummy.position.set(x, y, z); dummy.rotation.set(0, ry, 0); dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix(); arr.push(dummy.matrix.clone());
  };
  const heights = [19, 26, 17, 23];
  for (const side of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const zc = -79 + i * 14;
      const h = heights[(i + (side > 0 ? 1 : 0)) % 4];
      const matIdx = (i + (side > 0 ? 1 : 0)) % 2;
      const interior = INTERIOR_DEFS.find((d) => d.side === side && d.zc === zc);
      if (interior) {
        // 可进入店铺：上部面板保留，首层开门洞（宽 2.4、高 3.1）+ 落地玻璃橱窗
        pushMat(panelMats[matIdx], side * 11.55, (3.1 + h) / 2, zc, 0, 0.6, h - 3.1, 13.6);
        const doorZ = zc + interior.doorV;
        const pillarVs = [-6.52, -3.4, interior.doorV - 1.38, interior.doorV + 1.38, 3.4, 6.52]
          .filter((v, idx, a) => Math.abs(v) <= 6.6 && a.findIndex((x) => Math.abs(x - v) < 0.7) === idx)
          .sort((a, b) => a - b);
        const ryFace = side > 0 ? -Math.PI / 2 : Math.PI / 2;
        for (const pv of pillarVs) {
          pushMat(panelMats[matIdx], side * 11.55, 1.55, zc + pv, 0, 0.6, 3.1, 0.56);
        }
        // 玻璃 pane：柱间空档（避开门洞）加深色边框 + 半透玻璃，街上能看见室内
        const gaps: Array<[number, number]> = [];
        let cursor = -6.8;
        const blockers = [...pillarVs.map((v) => [v - 0.28, v + 0.28] as [number, number]),
          [interior.doorV - 1.2, interior.doorV + 1.2] as [number, number]].sort((a, b) => a[0] - b[0]);
        for (const [b0, b1] of blockers) {
          if (b0 - cursor > 0.65) gaps.push([cursor, b0]);
          cursor = Math.max(cursor, b1);
        }
        if (6.8 - cursor > 0.65) gaps.push([cursor, 6.8]);
        for (const [g0, g1] of gaps) {
          const gw = g1 - g0, gz = zc + (g0 + g1) / 2;
          dummy.position.set(side * 11.3, 1.62, gz); dummy.rotation.set(0, ryFace, 0);
          dummy.scale.set(gw / 1.42, 2.86 / 1.82, 1); dummy.updateMatrix();
          winGlassMats.push(dummy.matrix.clone());
          pushMat(entryMats, side * 11.32, 3.08, gz, 0, 0.16, 0.14, gw + 0.1);
          pushMat(entryMats, side * 11.32, 0.18, gz, 0, 0.16, 0.36, gw + 0.1);
        }
        // 门框
        pushMat(entryMats, side * 11.32, 3.08, doorZ, 0, 0.2, 0.16, 2.75);
        for (const s of [-1, 1]) pushMat(entryMats, side * 11.32, 1.55, doorZ + s * 1.28, 0, 0.2, 3.1, 0.16);
        // 碰撞：立面两段留门洞通道
        city.colliders.push(
          { minX: Math.min(side * 11.25, side * 11.85), maxX: Math.max(side * 11.25, side * 11.85), minZ: zc - 6.8, maxZ: doorZ - 1.2 },
          { minX: Math.min(side * 11.25, side * 11.85), maxX: Math.max(side * 11.25, side * 11.85), minZ: doorZ + 1.2, maxZ: zc + 6.8 },
        );
      } else {
        pushMat(panelMats[matIdx], side * 11.55, h / 2, zc, 0, 0.6, h, 13.6);
        city.colliders.push({
          minX: Math.min(side * 11.25, side * 11.85), maxX: Math.max(side * 11.25, side * 11.85),
          minZ: zc - 6.8, maxZ: zc + 6.8,
        });
      }
      pushMat(parapetMats, side * 11.55, h + 0.3, zc, 0, 0.9, 0.7, 13.9);
      pushMat(roofBoxMats, side * 12.6, h + 0.55, zc - 3, 0, 1.6, 1.1, 2.4);
      // 窗格：5 列 × 楼层
      const ry = side > 0 ? -Math.PI / 2 : Math.PI / 2;
      const faceX = side * 11.22;
      const floors = Math.floor((h - 6.2) / 3.0);
      for (let f = 0; f < floors; f++) {
        const wy = 6.9 + f * 3.0; // 首层窗底 5.89，高于招牌顶 5.7，招牌不压窗框/阳台
        for (let c = 0; c < 5; c++) {
          const wz = zc - 5.2 + c * 2.6;
          dummy.position.set(faceX, wy, wz); dummy.rotation.set(0, ry, 0); dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          winFrameMats.push(dummy.matrix.clone());
          dummy.position.set(faceX - side * 0.045, wy, wz); dummy.updateMatrix();
          winGlassMats.push(dummy.matrix.clone());
          if ((f + c + i) % 3 === 0) {
            dummy.position.set(faceX - side * 0.55, wy - 1.05, wz); dummy.updateMatrix();
            balconyMats.push(dummy.matrix.clone());
          }
        }
      }
      // 底层门面：入口凹龛 + 雨棚 + 招牌（可进入店铺已有真门洞/玻璃，不再放假橱窗）
      if (!interior) pushMat(entryMats, side * 11.2, 1.7, zc, 0, 0.3, 3.4, 4.6);
      pushMat(canopyMats, side * 10.6, 3.55, zc, 0, 1.7, 0.14, 9.5);
      // 只放一张朝向街道的面片：背面再放一张会在对侧看到镜像文字（审计 H4）
      pushMat(signBuckets[signIdx++ % signDefs.length], side * 11.1, 4.75, zc, ry); // 立面 11.25 外 0.15 支架间距
      // 商铺内透光：橱窗后暖光内景面（店内灯光/货架剪影感），不再纯黑洞
      if (!interior) pushMat(shopGlowMats, side * 11.02, 1.62, zc, ry);
      // 空调外机 GLB（Poly Haven exterior_aircon_unit, CC0）：收集摆放，稍后实例化
      for (const [ay, az] of [[6.4, zc - 5.4]] as Array<[number, number]>) { // 避开招牌横向范围 zc±3.5
        if (ay > h - 2) continue;
        if (i === 0 && side > 0) airconPlacements.push({ targetH: 0.72, x: side * 10.95, y: ay, z: az, ry }); // 只留 1 台：GLB 空调 3.3k tris/台，守三角面预算
      }
    }
  }
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const addInst = (geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[], shadow = false) => {
    if (!mats.length) return;
    const im = new THREE.InstancedMesh(geo, mat, mats.length);
    mats.forEach((m, i) => im.setMatrixAt(i, m));
    im.castShadow = shadow; im.receiveShadow = true; im.frustumCulled = false;
    group.add(im);
  };
  addInst(unitBox, brickMat, panelMats[0], true);
  addInst(unitBox, plasterMat, panelMats[1], true);
  addInst(unitBox, darkMat, parapetMats);
  addInst(unitBox, new THREE.MeshStandardMaterial({ color: 0x8f979f, roughness: 0.65, metalness: 0.4 }), roofBoxMats);
  addInst(unitBox, darkMat, entryMats);
  // 平雨棚已由下方欧式斜雨棚替代（canopyMats 仅保留收集）
  void canopyMats;
  signDefs.forEach((sd, k) => {
    const tex = signTexture(sd.text, sd.color, sd.sub);
    const m = new THREE.MeshStandardMaterial({
      map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.55, roughness: 0.6,
    });
    city.signMats.push(m);
    addInst(new THREE.PlaneGeometry(7.0, 1.9), m, signBuckets[k]); // 高 3.8..5.7：雨棚顶 3.62 与窗底 5.89 之间
  });
  // ---------- 视觉锚点：霓虹光晕片 + 湿地面倒影条 + 霓虹灯管（模拟 Bloom，零后处理） ----------
  const signGlowMat = new THREE.MeshBasicMaterial({
    map: glowTexture(), transparent: true, opacity: 0.16, depthWrite: false,
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  const streakMat = new THREE.MeshBasicMaterial({
    map: streakTexture(), transparent: true, opacity: 0.12, depthWrite: false,
    blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  });
  {
    const haloMats: THREE.Matrix4[] = [], haloCols: THREE.Color[] = [];
    const streakMats: THREE.Matrix4[] = [], streakCols: THREE.Color[] = [];
    const pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3();
    signBuckets.forEach((bucket, k) => {
      for (const m of bucket) {
        m.decompose(pos, quat, scl);
        const side = Math.sign(pos.x) || 1;
        dummy.position.set(pos.x + side * 0.07, pos.y, pos.z); // 招牌与立面之间
        dummy.rotation.set(0, side > 0 ? -Math.PI / 2 : Math.PI / 2, 0);
        dummy.scale.set(1, 1, 1); dummy.updateMatrix();
        haloMats.push(dummy.matrix.clone());
        haloCols.push(new THREE.Color(signDefs[k].color));
        dummy.position.set(side * 6.1, 0.1, pos.z); // 倒影条伸向路心
        dummy.rotation.set(0, side > 0 ? -Math.PI / 2 : Math.PI / 2, 0);
        dummy.updateMatrix();
        streakMats.push(dummy.matrix.clone());
        streakCols.push(new THREE.Color(signDefs[k].color));
      }
    });
    const halos = new THREE.InstancedMesh(new THREE.PlaneGeometry(10.5, 3.6), signGlowMat, haloMats.length);
    haloMats.forEach((m, i) => { halos.setMatrixAt(i, m); halos.setColorAt(i, haloCols[i]); });
    halos.frustumCulled = false; halos.renderOrder = 3;
    group.add(halos);
    const streakGeo = new THREE.PlaneGeometry(4.8, 10.5); streakGeo.rotateX(-Math.PI / 2);
    const streaks = new THREE.InstancedMesh(streakGeo, streakMat, streakMats.length);
    streakMats.forEach((m, i) => { streaks.setMatrixAt(i, m); streaks.setColorAt(i, streakCols[i]); });
    streaks.frustumCulled = false; streaks.renderOrder = 2;
    group.add(streaks);
  }
  const neonTubeMat = new THREE.MeshBasicMaterial({ color: 0x888888, toneMapped: false });
  {
    const tubeMats: THREE.Matrix4[] = [], tubeCols: THREE.Color[] = [];
    const tubeColors = ['#22d3ee', '#e879f9', '#fbbf24', '#4ade80', '#fb7185', '#60a5fa'];
    let ti = 0;
    for (const side of [-1, 1]) {
      for (let i = 0; i <= 6; i++) { // 立面分段竖向灯管
        dummy.position.set(side * 11.02, 6.4, -86 + i * 14);
        dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
        tubeMats.push(dummy.matrix.clone());
        tubeCols.push(new THREE.Color(tubeColors[ti++ % tubeColors.length]));
      }
      for (let i = 0; i < 6; i++) { // 雨棚边缘横向灯带
        dummy.position.set(side * 9.6, 2.94, -79 + i * 14); // 斜雨棚外缘灯带
        dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
        tubeMats.push(dummy.matrix.clone());
        tubeCols.push(new THREE.Color(tubeColors[ti++ % tubeColors.length]));
      }
    }
    // 竖管/横带共用单位盒，靠实例缩放区分（前 14 个竖、后 12 个横）
    const tubes = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), neonTubeMat, tubeMats.length);
    tubeMats.forEach((m, i) => {
      const p = new THREE.Vector3().setFromMatrixPosition(m);
      const vertical = i % 13 < 7;
      dummy.position.copy(p);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(vertical ? 0.09 : 0.07, vertical ? 9.2 : 0.07, vertical ? 0.09 : 13.2);
      dummy.updateMatrix();
      tubes.setMatrixAt(i, dummy.matrix);
      tubes.setColorAt(i, tubeCols[i]);
    });
    tubes.frustumCulled = false;
    group.add(tubes);
  }
  const shopTex = darkInteriorTexture(5152); // 深色室内橱窗，消除夜晚纯白死块
  const shopGlowMat = new THREE.MeshStandardMaterial({
    map: shopTex, emissiveMap: shopTex, emissive: 0xffffff, emissiveIntensity: 0.22,
    roughness: 0.16, metalness: 0.12, envMapIntensity: 1.15,
  });
  addInst(new THREE.PlaneGeometry(8.6, 3.1), shopGlowMat, shopGlowMats);
  const frameGeo = new THREE.BoxGeometry(1.62, 2.02, 0.1);
  const frames = new THREE.InstancedMesh(frameGeo, frameMat, winFrameMats.length);
  winFrameMats.forEach((m, i) => frames.setMatrixAt(i, m));
  frames.frustumCulled = false;
  group.add(frames);
  const glassGeo = new THREE.PlaneGeometry(1.42, 1.82);
  const glasses = new THREE.InstancedMesh(glassGeo, glassMat, winGlassMats.length);
  winGlassMats.forEach((m, i) => glasses.setMatrixAt(i, m));
  glasses.frustumCulled = false;
  group.add(glasses);
  const balconySlab = new THREE.BoxGeometry(3.1, 0.15, 1.05);
  const balconyRail = new THREE.BoxGeometry(3.1, 0.72, 0.06); balconyRail.translate(0, 0.42, 0.5);
  const balconyGeo = mergeGeometries([balconySlab.toNonIndexed(), balconyRail.toNonIndexed()])!;
  const balconies = new THREE.InstancedMesh(balconyGeo,
    new THREE.MeshStandardMaterial({ color: 0x8f979f, roughness: 0.7, metalness: 0.35 }), balconyMats.length);
  balconyMats.forEach((m, i) => balconies.setMatrixAt(i, m));
  balconies.castShadow = false; balconies.frustumCulled = false;
  group.add(balconies);

  // ---------- 街景道具 GLB（Poly Haven, CC0，减面版 + 实例化） ----------
  const glowPos: number[] = [];
  if (assets) {
    addInstancedProp(group, assets.props.aircon, airconPlacements);
    const lampP: PropPlacement[] = [], hydrantP: PropPlacement[] = [], trashP: PropPlacement[] = [];
    const planterP: PropPlacement[] = [], benchP: PropPlacement[] = [];
    for (const side of [-1, 1]) {
      for (const z of [-72, -48, -24]) { // 路灯 GLB 942 tris/盏，减一对守预算
        lampP.push({ targetH: 6.2, x: side * 8.75, y: 0.2, z, ry: side > 0 ? Math.PI : 0 });
        glowPos.push(side * 7.6, 5.9, z);
      }
      if (side > 0) hydrantP.push({ targetH: 0.78, x: side * 9.5, y: 0.2, z: -44, ry: side }); // 消防栓 2.4k tris，只留 1 个
      trashP.push({ targetH: 0.92, x: side * 9.6, y: 0.2, z: side > 0 ? -24 : -40, ry: 0.4 });
      if (side > 0) planterP.push({ targetH: 0.62, x: side * 9.4, y: 0.2, z: -32, ry: Math.PI / 2 });
      benchP.push({ targetH: 0.95, x: side * 9.9, y: 0.2, z: side > 0 ? -10 : -48, ry: side > 0 ? -Math.PI / 2 : Math.PI / 2 });
    }
    // 道具碰撞：人物/汽车/NPC 不穿路灯/消防栓/垃圾桶/花箱/长椅/行道树
    for (const p of lampP) city.props.push({ x: p.x, z: p.z, r: 0.26 });
    for (const p of hydrantP) city.props.push({ x: p.x, z: p.z, r: 0.34 });
    for (const p of trashP) city.props.push({ x: p.x, z: p.z, r: 0.4 });
    for (const p of planterP) { // 花箱长边沿街（Z），两圆近似
      city.props.push({ x: p.x, z: p.z - 0.55, r: 0.42 }, { x: p.x, z: p.z + 0.55, r: 0.42 });
    }
    for (const p of benchP) { // 长椅长边沿街（Z），两圆近似
      city.props.push({ x: p.x, z: p.z - 0.65, r: 0.45 }, { x: p.x, z: p.z + 0.65, r: 0.45 });
    }
    addInstancedProp(group, assets.props.lamp, lampP);
    addInstancedProp(group, assets.props.hydrant, hydrantP);
    addInstancedProp(group, assets.props.trash, trashP);
    addInstancedProp(group, assets.props.planter, planterP);
    addInstancedProp(group, assets.props.bench, benchP);
    if (assets.cafeSet) { // 外部 GLB 桌椅套装 ×2（InstancedMesh 合并同材质）
      addInstancedProp(group, assets.cafeSet, [
        { targetH: 0.95, x: 10.12, y: 0.2, z: -19.5, ry: -Math.PI / 2 },
        { targetH: 0.95, x: -10.12, y: 0.2, z: -47.5, ry: Math.PI / 2 },
      ]);
      city.props.push({ x: 10.12, z: -19.5, r: 0.85 }, { x: -10.12, z: -47.5, r: 0.85 });
    }
    // 样板行道树：Poly Haven 写实树减面 GLB（CC0），实例化沿街摆放
    if (assets.tree) {
      // 叶卡材质提亮：原贴图偏暗+alphaTest 0.45 显得黑团/碎片；降 alphaTest 让冠更满，
      // 颜色提亮 + 贴图自发光模拟透光，背光面不死黑。树干/枝条同步提亮。
      assets.tree.scene.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats as THREE.MeshStandardMaterial[]) {
          if (/leaf/i.test(m.name)) {
            m.alphaTest = 0.3;
            m.color.set(0xe6ffd9);
            if (m.map) { m.emissiveMap = m.map; m.emissive.set(0xa8c97a); m.emissiveIntensity = 1.35; } // 叶贴图均值仅 RGB(87,98,26)，强透光补偿
            m.roughness = 0.85;
          } else {
            m.color.set(0xd9c4a8);
            m.roughness = 0.92;
          }
          m.needsUpdate = true;
        }
      });
      const treeP: PropPlacement[] = [];
      for (const side of [-1, 1]) {
        for (let z = -82; z <= -6; z += 28) {
          // 原树高 6.4~7.1m、冠半宽约 3.9m，x=±10.05 时冠伸到 13.9 穿进立面(11.25)，
          // 且任意 ry 让倾斜树干倒向建筑。现：高 5.0m + 水平缩 0.72（冠半宽约 2.2m）、
          // x=±9.0（冠缘约 11.2 不入立面）、ry 只取 0/π 让倾斜方向沿街道。
          treeP.push({
            targetH: 5.0 + ((z * 7) % 3) * 0.25, scaleXZ: 0.72,
            x: side * 9.0, y: 0.2, z: z + (side > 0 ? 10 : 7),
            ry: ((z / 28) % 2 === 0) ? 0 : Math.PI,
          });
        }
      }
      for (const p of treeP) city.props.push({ x: p.x, z: p.z, r: 0.38 });
      addInstancedProp(group, assets.tree, treeP);
    }
  }
  // ---------- 欧式街道元素（参考图原创组合）：斜雨棚/外摆/花箱/防撞柱/球灯/餐车/水果摊/自行车/壁灯 ----------
  // 全部静态合并为少数网格（顶点色），只加 7 个 Draw Call，守性能预算。
  const globeMat = new THREE.MeshStandardMaterial({
    color: 0xfff6e0, emissive: 0xffd9a0, emissiveIntensity: 0.35, roughness: 0.35,
  });
  {
    type Part = THREE.BufferGeometry;
    const colored: Part[] = [];   // 顶点色合并（外摆/餐车/摊位/自行车）
    const darkMetal: Part[] = []; // 深绿黑金属（防撞柱/球灯杆/壁灯架）
    const awnings: Part[] = [];   // 深青斜雨棚
    const addPart = (list: Part[], geo: THREE.BufferGeometry, color: number,
      x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
      const g = geo.index ? geo.toNonIndexed() : geo;
      for (const name of Object.keys(g.attributes)) {
        if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
      }
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      const c = new THREE.Color(color);
      const cols = new Float32Array(g.attributes.position.count * 3);
      for (let i = 0; i < g.attributes.position.count; i++) { cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b; }
      g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      g.applyMatrix4(new THREE.Matrix4().compose(
        new THREE.Vector3(x, y, z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
        new THREE.Vector3(sx, sy, sz),
      ));
      list.push(g);
    };
    const tube = (list: Part[], color: number, a: THREE.Vector3, b: THREE.Vector3, r: number) => {
      const dir = b.clone().sub(a);
      const len = dir.length();
      const geo = new THREE.CylinderGeometry(r, r, len, 6);
      const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      const g = geo.index ? geo.toNonIndexed() : geo;
      const c = new THREE.Color(color);
      const cols = new Float32Array(g.attributes.position.count * 3);
      for (let i = 0; i < g.attributes.position.count; i++) { cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b; }
      g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      g.applyMatrix4(new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), quat, new THREE.Vector3(1, 1, 1)));
      list.push(g);
    };
    const segCenters = [-79, -65, -51, -37, -23, -9];
    const shrubMats: THREE.Matrix4[] = [];
    const globeMats: THREE.Matrix4[] = [];
    const fruitSpots: Array<[number, number, number, number]> = []; // x,y,z,color

    for (const side of [-1, 1]) {
      // 深色斜雨棚（参考图布棚：外低内高 + 前沿垂边）
      for (const zc of segCenters) {
        addPart(awnings, new THREE.BoxGeometry(2.0, 0.07, 12.6), side > 0 ? 0x274b4a : 0x2e3d4d,
          side * 10.42, 3.32, zc, 0, 0, side * 0.42);
        addPart(awnings, new THREE.BoxGeometry(0.06, 0.34, 12.6), side > 0 ? 0x1f3d3c : 0x24313f,
          side * 9.52, 2.82, zc);
      }
      // 咖啡外摆：圆桌 + 藤椅 + 木花箱（锥形绿植单独实例化）
      segCenters.forEach((zc, i) => {
        const tz = zc + (i % 2 === 0 ? -3.9 : 3.9);
        const tx = side * 10.32;
        addPart(colored, new THREE.CylinderGeometry(0.44, 0.44, 0.05, 12), 0xe8e2d4, tx, 0.92, tz); // 大理石桌面
        addPart(colored, new THREE.CylinderGeometry(0.035, 0.035, 0.7, 7), 0x2b2f36, tx, 0.55, tz);
        addPart(colored, new THREE.CylinderGeometry(0.26, 0.3, 0.05, 10), 0x2b2f36, tx, 0.23, tz);
        for (const cz of [tz - 0.68, tz + 0.68]) { // 藤椅（座面+靠背+椅腿墩）
          addPart(colored, new THREE.BoxGeometry(0.46, 0.06, 0.44), 0xb08a5e, tx, 0.66, cz);
          addPart(colored, new THREE.BoxGeometry(0.46, 0.52, 0.06), 0xa37c50, tx, 0.95, cz + Math.sign(cz - tz) * 0.24, Math.sign(cz - tz) * 0.16);
          addPart(colored, new THREE.BoxGeometry(0.4, 0.44, 0.38), 0x8a6a48, tx, 0.42, cz);
        }
        const px = side * 10.78; // 木花箱靠立面
        addPart(colored, new THREE.BoxGeometry(0.52, 0.46, 1.5), 0x9a6b42, px, 0.43, tz);
        addPart(colored, new THREE.BoxGeometry(0.58, 0.07, 1.56), 0x7d5533, px, 0.68, tz);
        for (const oz of [-0.45, 0, 0.45]) {
          dummy.position.set(px, 1.12, tz + oz);
          dummy.rotation.set(0, oz * 3, 0); dummy.scale.set(0.36, 0.85, 0.36); dummy.updateMatrix();
          shrubMats.push(dummy.matrix.clone());
        }
        city.props.push({ x: tx, z: tz, r: 0.58 });
      });
      // 防撞柱（路缘一排，深绿铸铁 + 圆头）
      for (let z = -84; z <= -8; z += 7.6) {
        addPart(darkMetal, new THREE.CylinderGeometry(0.055, 0.075, 0.78, 8), 0x1e2b26, side * 8.38, 0.59, z);
        addPart(darkMetal, new THREE.SphereGeometry(0.085, 8, 6), 0x24352d, side * 8.38, 1.0, z);
        addPart(darkMetal, new THREE.CylinderGeometry(0.13, 0.16, 0.1, 8), 0x1a2620, side * 8.38, 0.25, z);
        city.props.push({ x: side * 8.38, z, r: 0.2 });
      }
      // 复古球形路灯（双球横臂，参考图欧式灯）
      for (const z of [-66, -38, -10]) {
        const lx = side * 8.62;
        addPart(darkMetal, new THREE.CylinderGeometry(0.05, 0.09, 4.3, 8), 0x232a30, lx, 2.35, z);
        addPart(darkMetal, new THREE.CylinderGeometry(0.2, 0.28, 0.5, 8), 0x1c2228, lx, 0.45, z);
        addPart(darkMetal, new THREE.BoxGeometry(0.06, 0.06, 1.15), 0x232a30, lx, 4.42, z);
        for (const oz of [-0.52, 0.52]) {
          dummy.position.set(lx, 4.62, z + oz);
          dummy.rotation.set(0, 0, 0); dummy.scale.setScalar(0.21); dummy.updateMatrix();
          globeMats.push(dummy.matrix.clone());
          glowPos.push(lx, 4.62, z + oz);
        }
        city.props.push({ x: lx, z, r: 0.24 });
      }
      // 立面壁灯（参考图石材墙面灯笼）
      for (let i = 0; i <= 6; i++) {
        const z = -86 + i * 14;
        addPart(darkMetal, new THREE.BoxGeometry(0.34, 0.05, 0.05), 0x232a30, side * 11.02, 4.06, z);
        addPart(darkMetal, new THREE.ConeGeometry(0.16, 0.14, 8), 0x2b333b, side * 10.86, 4.02, z);
        dummy.position.set(side * 10.86, 3.84, z);
        dummy.rotation.set(0, 0, 0); dummy.scale.setScalar(0.11); dummy.updateMatrix();
        globeMats.push(dummy.matrix.clone());
      }
    }

    // 餐车（东侧，参考图拖车小吃车：车身/窗口/棚顶/轮子/菜单牌）
    {
      const cx = 10.3, cz = -58;
      addPart(colored, new THREE.BoxGeometry(1.25, 1.25, 3.1), 0x4a3b30, cx, 1.05, cz);
      addPart(colored, new THREE.BoxGeometry(1.35, 0.1, 3.3), 0x2e2620, cx, 1.72, cz);
      addPart(colored, new THREE.BoxGeometry(0.08, 0.72, 2.2), 0x1c1a18, cx - 0.66, 1.28, cz); // 出餐窗口暗面
      addPart(colored, new THREE.BoxGeometry(0.5, 0.06, 2.4), 0x8a6a48, cx - 0.82, 0.98, cz); // 窗台板
      addPart(colored, new THREE.BoxGeometry(1.5, 0.07, 3.4), 0x6b2f35, cx - 0.12, 2.14, cz, 0, 0, 0.18); // 斜棚顶
      for (const oz of [-1.05, 1.05]) {
        addPart(colored, new THREE.CylinderGeometry(0.34, 0.34, 0.12, 12), 0x1a1c20, cx - 0.45, 0.54, cz + oz, 0, 0, Math.PI / 2);
        addPart(colored, new THREE.CylinderGeometry(0.15, 0.15, 0.14, 9), 0x9aa1a9, cx - 0.45, 0.54, cz + oz, 0, 0, Math.PI / 2);
      }
      for (let i = 0; i < 9; i++) { // 窗台食物/瓶罐
        fruitSpots.push([cx - 0.82, 1.1, cz - 1 + i * 0.25, [0xf59e0b, 0xdc2626, 0x65a30d, 0xfacc15][i % 4]]);
      }
      city.colliders.push({ minX: 9.55, maxX: 11.1, minZ: cz - 1.75, maxZ: cz + 1.75 });
    }
    // 水果摊/报刊亭（西侧，深绿亭 + 三层水果架，参考图）
    {
      const cx = -10.32, cz = -44;
      addPart(colored, new THREE.BoxGeometry(1.3, 2.3, 3.0), 0x2f4a38, cx, 1.35, cz);
      addPart(colored, new THREE.BoxGeometry(1.7, 0.12, 3.5), 0x243d2e, cx + 0.1, 2.62, cz, 0, 0, -0.1); // 亭顶
      addPart(colored, new THREE.BoxGeometry(0.06, 1.5, 2.4), 0x9fc4d8, cx + 0.67, 1.5, cz); // 玻璃面
      for (let tier = 0; tier < 3; tier++) { // 阶梯水果架
        const sx = cx + 0.95 + tier * 0.02, sy = 0.62 + tier * 0.52;
        addPart(colored, new THREE.BoxGeometry(0.62 - tier * 0.1, 0.07, 2.3), 0x5d7a52, sx, sy, cz);
        for (let i = 0; i < 8; i++) {
          fruitSpots.push([sx + (i % 2) * 0.16 - 0.08, sy + 0.16, cz - 0.95 + i * 0.27,
            [0xdc2626, 0xf97316, 0xfacc15, 0x84cc16][(i + tier) % 4]]);
        }
      }
      city.colliders.push({ minX: -11.1, maxX: -9.35, minZ: cz - 1.7, maxZ: cz + 1.7 });
    }
    // 自行车（靠路灯/防撞柱停放，参考图）
    const bikeSpots: Array<[number, number, number, number]> = [
      [8.58, -64.6, 0.12, 0x2563eb], [-8.58, -36.4, -0.1, 0x0f766e],
      [8.58, -18.6, 0.08, 0xb91c1c], [-8.58, -72.4, -0.14, 0x334155],
    ];
    for (const [bx, bz, lean, color] of bikeSpots) {
      const dir = Math.sign(bx);
      const w1 = new THREE.Vector3(bx, 0.54, bz - 0.52), w2 = new THREE.Vector3(bx, 0.54, bz + 0.52);
      for (const w of [w1, w2]) {
        addPart(colored, new THREE.TorusGeometry(0.34, 0.024, 6, 16), 0x1c1f24, w.x, w.y, w.z, 0, Math.PI / 2, lean);
      }
      const seat = new THREE.Vector3(bx + dir * 0.05, 1.06, bz - 0.3);
      const bar = new THREE.Vector3(bx + dir * 0.05, 1.08, bz + 0.42);
      const crank = new THREE.Vector3(bx, 0.52, bz - 0.02);
      tube(colored, color, w1, seat, 0.028);
      tube(colored, color, seat, bar, 0.028);
      tube(colored, color, bar, w2, 0.028);
      tube(colored, color, crank, seat, 0.028);
      tube(colored, color, crank, bar, 0.028);
      tube(colored, color, crank, w1, 0.022);
      addPart(colored, new THREE.BoxGeometry(0.09, 0.05, 0.3), 0x2b2118, seat.x, seat.y + 0.05, seat.z); // 车座
      addPart(colored, new THREE.BoxGeometry(0.44, 0.04, 0.05), 0x3a4048, bar.x, bar.y + 0.04, bar.z); // 车把
      city.props.push({ x: bx, z: bz, r: 0.42 });
    }

    const addMerged = (parts: Part[], mat: THREE.Material) => {
      if (!parts.length) return;
      const mesh = new THREE.Mesh(mergeGeometries(parts)!, mat);
      mesh.castShadow = false; mesh.receiveShadow = true; mesh.frustumCulled = false; // 小件不投阴影，省 shadow pass
      group.add(mesh);
    };
    addMerged(awnings, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.02, envMapIntensity: 0.35, side: THREE.DoubleSide }));
    addMerged(colored, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.18, envMapIntensity: 0.65 }));
    addMerged(darkMetal, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.72, envMapIntensity: 0.9 }));
    // 锥形绿植（花箱）
    const shrubGeo = new THREE.IcosahedronGeometry(1, 0);
    const shrubs = new THREE.InstancedMesh(shrubGeo,
      new THREE.MeshStandardMaterial({ color: 0x3f6b34, roughness: 0.95, emissive: 0x1e3a16, emissiveIntensity: 0.55 }), shrubMats.length);
    shrubMats.forEach((m, i) => shrubs.setMatrixAt(i, m));
    shrubs.frustumCulled = false; shrubs.castShadow = false;
    group.add(shrubs);
    // 球灯/壁灯发光球
    const globes = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), globeMat, globeMats.length);
    globeMats.forEach((m, i) => globes.setMatrixAt(i, m));
    globes.frustumCulled = false;
    group.add(globes);
    // 水果/食物小球（实例化变色）
    const fruits = new THREE.InstancedMesh(new THREE.SphereGeometry(0.085, 7, 6),
      new THREE.MeshStandardMaterial({ roughness: 0.45, envMapIntensity: 0.7 }), fruitSpots.length);
    fruitSpots.forEach(([x, y, z, c], i) => {
      dummy.position.set(x, y, z); dummy.rotation.set(0, 0, 0); dummy.scale.setScalar(1); dummy.updateMatrix();
      fruits.setMatrixAt(i, dummy.matrix);
      fruits.setColorAt(i, new THREE.Color(c));
    });
    fruits.frustumCulled = false;
    group.add(fruits);
    // 餐车菜单立牌
    const menuTex = signTexture('夜市小吃', '#fb7185', 'STREET FOOD');
    const menu = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.47),
      new THREE.MeshStandardMaterial({ map: menuTex, emissiveMap: menuTex, emissive: 0xffffff, emissiveIntensity: 0.5, roughness: 0.6, side: THREE.DoubleSide }));
    menu.position.set(9.55, 1.95, -58);
    menu.rotation.y = -Math.PI / 2;
    group.add(menu);
    city.signMats.push(menu.material as THREE.MeshStandardMaterial);
  }
  const glowGeo = new THREE.BufferGeometry();
  glowGeo.setAttribute('position', new THREE.Float32BufferAttribute(glowPos, 3));
  const lampGlowMat = new THREE.PointsMaterial({
    map: glowTexture(), // 必须带柔光贴图，否则 Points 是纯白方块（夜景白块根因）
    color: 0xffc98a, size: 4.2, sizeAttenuation: true, transparent: true, opacity: 0,
    depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const glow = new THREE.Points(glowGeo, lampGlowMat);
  glow.frustumCulled = false;
  group.add(glow);

  return { group, glassMat, lampGlowMat, roadMat, paveMat, signGlowMat, streakMat, neonTubeMat, globeMat, shopGlowMat };
}

export interface GlbCarVisual {
  group: THREE.Group;
  wheelSpins: THREE.Group[];
  frontWheels: THREE.Group[];
}

/** 把一组网格按材质合并（烘焙相对变换），压低 Draw Calls。 */
function mergeMeshesByMaterial(root: THREE.Object3D, meshes: THREE.Mesh[], tint?: number, castShadow = true): void {
  if (!meshes.length) return;
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const byMat = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[] }>();
  for (const mesh of meshes) {
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const mat = mats[0].clone() as THREE.MeshStandardMaterial;
    if (tint !== undefined && mat.name.startsWith('Paint')) mat.color.set(tint);
    const key = mat.name + '|' + (tint !== undefined && mat.name.startsWith('Paint') ? tint : '');
    let entry = byMat.get(key);
    if (!entry) { entry = { mat, geos: [] }; byMat.set(key, entry); }
    let geo = mesh.geometry.clone();
    if (geo.index) geo = geo.toNonIndexed();
    for (const name of Object.keys(geo.attributes)) {
      if (!['position', 'normal', 'uv'].includes(name)) geo.deleteAttribute(name);
    }
    if (geo.attributes.uv) {
      const uv = geo.attributes.uv;
      const arr = new Float32Array(uv.count * 2);
      for (let i = 0; i < uv.count; i++) { arr[i * 2] = uv.getX(i); arr[i * 2 + 1] = uv.getY(i); }
      geo.setAttribute('uv', new THREE.BufferAttribute(arr, 2));
    } else {
      const n = geo.attributes.position.count;
      geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    }
    if (!geo.attributes.normal) geo.computeVertexNormals();
    for (const attrName of ['position', 'normal']) {
      const a = geo.attributes[attrName];
      const arr = new Float32Array(a.count * 3);
      for (let i = 0; i < a.count; i++) { arr[i * 3] = a.getX(i); arr[i * 3 + 1] = a.getY(i); arr[i * 3 + 2] = a.getZ(i); }
      geo.setAttribute(attrName, new THREE.BufferAttribute(arr, 3));
    }
    geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld));
    entry.geos.push(geo);
  }
  for (const mesh of meshes) mesh.removeFromParent();
  for (const { mat, geos } of byMat.values()) {
    const merged = mergeGeometries(geos);
    if (!merged) continue;
    const m = new THREE.Mesh(merged, mat);
    m.castShadow = castShadow;
    m.receiveShadow = true;
    root.add(m);
  }
}

/** 几何五官+发型（挂 Head 骨骼，单网格）：顶点色画脸太糊，近景靠小几何分辨。 */
function buildFace(seed: number, skin: number, hair: number): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];
  const add = (geo: THREE.BufferGeometry, color: number, x = 0, y = 0, z = 0, rx = 0, sx = 1, sy = 1, sz = 1, ry = 0, rz = 0) => {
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
    parts.push(g);
  };
  const hairLight = new THREE.Color(hair).lerp(new THREE.Color(0xffffff), 0.2).getHex();
  const skinDark = new THREE.Color(skin).multiplyScalar(0.88).getHex();
  // 眼睛/眉毛/鼻子/嘴/耳朵
  for (const sx of [-0.038, 0.038]) {
    add(new THREE.SphereGeometry(0.017, 8, 6), 0xf7f4ec, sx, 0.012, 0.08, 0, 1, 1.1, 0.55);
    add(new THREE.SphereGeometry(0.009, 8, 6), 0x2a1a12, sx, 0.012, 0.092);
    add(new THREE.BoxGeometry(0.04, 0.008, 0.01), hair, sx, 0.045, 0.082, 0, 1, 1, 1, 0, sx < 0 ? 0.14 : -0.14);
    add(new THREE.SphereGeometry(0.022, 8, 6), skin, sx * 2.35, 0.0, 0.0, 0, 0.45, 1, 0.75);
  }
  add(new THREE.BoxGeometry(0.018, 0.055, 0.018), skin, 0, -0.012, 0.088, 0.18);
  add(new THREE.SphereGeometry(0.016, 10, 8), skinDark, 0, -0.04, 0.096);
  add(new THREE.BoxGeometry(0.038, 0.008, 0.01), 0xa34a3e, 0, -0.072, 0.082);
  add(new THREE.BoxGeometry(0.033, 0.009, 0.01), 0xb85c4e, 0, -0.082, 0.082);
  const hairStyle = seed % 5;
  const cap = (r: number, phi: number) =>
    add(new THREE.SphereGeometry(r, 13, 9, 0, Math.PI * 2, 0, Math.PI * phi), hair, 0, 0.03, -0.012, 0, 0.9, 1.02, 0.97);
  if (hairStyle === 0) { // 短发 + 刘海发束
    cap(0.108, 0.56);
    for (let i = 0; i < 5; i++) {
      add(new THREE.BoxGeometry(0.034, 0.055, 0.024), i % 2 ? hairLight : hair,
        (i - 2) * 0.036, 0.078, 0.078, 0.35, 1, 1, 1, 0, (i - 2) * 0.09);
    }
  } else if (hairStyle === 1) { // 长发
    cap(0.11, 0.58);
    add(new THREE.BoxGeometry(0.175, 0.44, 0.055), hair, 0, -0.17, -0.088);
    add(new THREE.CapsuleGeometry(0.026, 0.26, 2, 7), hair, -0.095, -0.13, 0.015);
    add(new THREE.CapsuleGeometry(0.026, 0.26, 2, 7), hairLight, 0.095, -0.13, 0.015);
  } else if (hairStyle === 2) { // 丸子头
    cap(0.106, 0.5);
    add(new THREE.SphereGeometry(0.047, 10, 8), hair, 0, 0.125, -0.042);
  } else if (hairStyle === 3) { // 莫西干
    cap(0.104, 0.34);
    for (let i = 0; i < 5; i++) {
      add(new THREE.BoxGeometry(0.04, 0.11 - Math.abs(i - 2) * 0.015, 0.045), i % 2 ? hairLight : hair,
        0, 0.125 - Math.abs(i - 2) * 0.01, -0.08 + i * 0.042, (i - 2) * 0.16);
    }
  } else { // 寸头薄发层
    cap(0.103, 0.52);
  }
  if (seed % 3 === 0 && hairStyle !== 1) { // 胡须（下颌）
    add(new THREE.BoxGeometry(0.125, 0.085, 0.055), hair, 0, -0.092, 0.042, 0.15);
    add(new THREE.BoxGeometry(0.038, 0.008, 0.01), 0xa34a3e, 0, -0.072, 0.082); // 嘴露在胡须上
  }
  if (seed % 4 === 0) { // 眼镜
    for (const sx of [-0.038, 0.038]) add(new THREE.TorusGeometry(0.027, 0.0042, 6, 18), 0x1f242c, sx, 0.012, 0.094);
    add(new THREE.BoxGeometry(0.03, 0.006, 0.006), 0x1f242c, 0, 0.02, 0.094);
    add(new THREE.BoxGeometry(0.006, 0.006, 0.1), 0x1f242c, -0.07, 0.02, 0.045);
    add(new THREE.BoxGeometry(0.006, 0.006, 0.1), 0x1f242c, 0.07, 0.02, 0.045);
  } else if (seed % 4 === 2) { // 墨镜
    add(new THREE.BoxGeometry(0.062, 0.038, 0.012), 0x11151c, -0.04, 0.012, 0.09, 0, 1, 1, 1, 0, 0.05);
    add(new THREE.BoxGeometry(0.062, 0.038, 0.012), 0x11151c, 0.04, 0.012, 0.09, 0, 1, 1, 1, 0, -0.05);
    add(new THREE.BoxGeometry(0.03, 0.008, 0.008), 0x11151c, 0, 0.022, 0.09);
  }
  const mesh = new THREE.Mesh(
    mergeGeometries(parts)!,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.02, envMapIntensity: 0.55 }),
  );
  mesh.frustumCulled = false;
  return mesh;
}

/** Quaternius 骨骼动画人物（CC0）：待机/走/慢跑/冲刺/跳跃混合。 */
export class AnimatedCharacter {
  group = new THREE.Group();
  private mixer: THREE.AnimationMixer;
  private actions = new Map<string, THREE.AnimationAction>();
  private current = '';
  private bones = new Map<string, THREE.Bone>();
  private pose: 'stand' | 'sit' | 'lie' = 'stand';
  private poseHeading = 0;

  constructor(gltf: GLTF, mainColor: number, jointColor: number, alwaysVisible = false, seed = 0) {
    const model = SkeletonUtils.clone(gltf.scene);
    // 按 seed 变体：肤色/发色/发型（短发/长发/丸子头/莫西干/寸头）/胡须，NPC 不再一个模子
    const skins = [0xeab086, 0xd69a6b, 0xa06a42, 0xf6d2ac, 0xc98a5e];
    const hairs = [0x2e2119, 0x111111, 0x5a4632, 0x8a6a42, 0xb8b4ac, 0x6e3b22];
    const skinC = new THREE.Color(skins[seed % skins.length]);
    const hairC = new THREE.Color(hairs[(seed * 3) % hairs.length]);
    const hairStyle = seed % 5;
    const beard = seed % 3 === 0 && hairStyle !== 1;
    model.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = alwaysVisible;
        o.frustumCulled = !alwaysVisible;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        // 按绑定姿势高度/横向位置刷顶点色：头发/皮肤/上衣/裤子/鞋分色 + 服装分层细节
        const geo = o.geometry.clone();
        o.geometry = geo;
        const pos = geo.attributes.position;
        const cols = new Float32Array(pos.count * 3);
        const surfaces = new Float32Array(pos.count); // 0 皮肤 / 1 布料 / 2 头发 / 3 鞋革，供 shader 分粗糙度
        const shirt = new THREE.Color(mainColor), pants = new THREE.Color(jointColor), shoes = new THREE.Color(0xe8e6df);
        const shirtDark = shirt.clone().multiplyScalar(0.6);
        const shirtLight = shirt.clone().lerp(new THREE.Color(0xffffff), 0.32);
        const pantsLight = pants.clone().lerp(new THREE.Color(0xffffff), 0.3);
        const pantsDark = pants.clone().multiplyScalar(0.68);
        const sole = new THREE.Color(0x2b2f36), belt = new THREE.Color(0x1f242c);
        const eye = new THREE.Color(0x241610), eyeWhite = new THREE.Color(0xf7f4ec);
        const mouth = new THREE.Color(0xa34a3e), lipLight = new THREE.Color(0xb85c4e);
        const noseShade = skinC.clone().multiplyScalar(0.9);
        const cheek = skinC.clone().lerp(new THREE.Color(0xffffff), 0.14);
        const hairLight = hairC.clone().lerp(new THREE.Color(0xffffff), 0.13);
        const gold = new THREE.Color(0xd9a441), frame = new THREE.Color(0x14181f);
        const accentC = new THREE.Color([0xe63946, 0xf59e0b, 0x2a9d8f, 0xec4899][seed % 4]);
        for (let vi = 0; vi < pos.count; vi++) {
          const vx = pos.getX(vi), vy = pos.getY(vi), vz = pos.getZ(vi);
          const t = (vy + 0.94) / 1.88; // 绑定姿势 y∈[-0.94,0.94]，归一化到身高比例
          const ax = Math.abs(vx);
          let c: THREE.Color;
          // 发型区域（脸朝 +Z，正面留脸）；发际线按 x 分束锯齿，刘海感
          const fringe = 0.9 - (Math.floor((vx + 0.12) / 0.045) % 2) * 0.012;
          const isHair =
            hairStyle === 0 ? (t > fringe + 0.002 && vz > 0.02) || t > 0.892 : // 刘海止于眉上，不遮眼
            hairStyle === 1 ? (t > 0.9 || (t > 0.76 && vz < 0.015)) : // 长发垂到肩背
            hairStyle === 2 ? (t > 0.918 || (t > 0.9 && vz < -0.02)) : // 丸子头高发际
            hairStyle === 3 ? (ax < 0.058 && t > 0.845) : // 莫西干中线（加宽，正面看得见）
            t > 0.918; // 寸头
          if (isHair) c = Math.sin(vx * 95 + vy * 22) > 0.55 ? hairLight : hairC; // 发丝条纹层次
          else if (t > 0.82) {
            c = ax > 0.16 ? shirt : skinC; // 肩部是袖子不是皮肤
            // 五官（顶点色）：眼白/虹膜/眼睑/眉/鼻/唇/耳/颊，只在正面窄带，不贴假脸
            if (vz > 0.07 && ax < 0.016 && t > 0.848 && t < 0.866) c = noseShade; // 鼻梁
            else if (vz > 0.065 && ax < 0.024 && t > 0.84 && t < 0.85) c = noseShade; // 鼻尖/鼻翼
            else if (ax > 0.088 && t > 0.848 && t < 0.882 && Math.abs(vz) < 0.035) c = noseShade; // 耳朵
            else if (seed % 6 === 0 && vx < -0.088 && t > 0.84 && t < 0.852 && Math.abs(vz) < 0.03) c = gold; // 耳环
            else if (vz > 0.045 && ax > 0.055 && ax < 0.095 && t > 0.838 && t < 0.862) c = cheek; // 脸颊
            else if (ax > 0.082 && ax < 0.1 && t > 0.845 && t < 0.9 && vz > 0.01) c = hairC; // 鬓角
          }
          else if (ax > 0.27 && t > 0.4) { // 手臂+手（手垂到髋下 t<0.5 也要皮肤色）
            if (seed % 3 === 0 && vx < 0 && t > 0.6 && t < 0.645) c = vz > 0.03 && t > 0.615 && t < 0.635 ? eyeWhite : frame; // 左腕手表+表盘
            else c = t < 0.6 ? skinC : t < 0.66 ? shirtDark : shirt;
          }
          else if (t > 0.5) {
            if (false) { // （手臂分支已上移）
              if (seed % 3 === 0 && vx < 0 && t > 0.6 && t < 0.645) c = vz > 0.03 && t > 0.615 && t < 0.635 ? eyeWhite : frame; // 左腕手表+表盘
              else c = t < 0.6 ? skinC : t < 0.66 ? shirtDark : shirt;
            }
            else if (t > 0.775 && ax < 0.17) c = shirtDark; // 衣领
            else if (seed % 5 === 0 && t > 0.766 && t <= 0.775 && vz > 0.05 && ax < 0.075) c = gold; // 项链
                        else if (ax < 0.013 && vz > 0.07) c = belt; // 拉链
            else if (ax < 0.03 && vz > 0.07 && t > 0.72 && t < 0.75) c = gold; // 拉头
            else if (vz > 0.06 && ax > 0.055 && ax < 0.145 && t > 0.6 && t < 0.665) c = (t > 0.652 || ax < 0.065 || ax > 0.135) ? shirtLight : shirtDark; // 胸前口袋+盖
            else if (t > 0.675 && t < 0.705) c = shirtLight; // 胸前横条纹
            else if (t < 0.53) c = belt; // 腰带
            else c = shirt;
          }
          else if (t > 0.06) {
            if (vz > 0.05 && ax > 0.045 && ax < 0.14 && t > 0.42 && t < 0.5) c = pantsDark; // 裤兜
            else if (vz > 0.06 && Math.abs(ax - 0.075) < 0.008) c = pantsDark; // 裤线
            else c = t < 0.105 ? pantsLight : pants; // 裤脚卷边
          }
          else if (t < 0.026) c = sole; // 鞋底
          else if (vz > 0.03 && t > 0.034 && t < 0.058 && Math.floor(t * 220) % 2 === 0) c = eyeWhite; // 鞋带横条
          else c = vz > 0.09 ? shirt : shoes; // 鞋头配色 + 鞋面
          cols[vi * 3] = c.r; cols[vi * 3 + 1] = c.g; cols[vi * 3 + 2] = c.b;
          surfaces[vi] = isHair ? 2 : t <= 0.06 ? 3 : (t > 0.82 && ax <= 0.16) || (ax > 0.27 && t < 0.6) ? 0 : 1;
        }
        geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
        geo.setAttribute('aSurface', new THREE.BufferAttribute(surfaces, 1));
        const mapped = mats.map((m) => {
          const c = (m as THREE.MeshStandardMaterial).clone();
          c.color.set(0xffffff);
          c.vertexColors = true;
          c.roughness = 0.72;
          c.envMapIntensity = 0.42;
          c.metalness = 0.0; // 原材质金属度会让头发反成灰色
          // 同一骨骼网格按顶点表面类型分粗糙度：皮肤微光泽、布料哑光、头发半光泽、鞋革较亮
          c.onBeforeCompile = (shader) => {
            shader.vertexShader = 'attribute float aSurface; varying float vSurface;\n' + shader.vertexShader.replace(
              '#include <begin_vertex>', '#include <begin_vertex>\n vSurface = aSurface;');
            shader.fragmentShader = 'varying float vSurface;\n' + shader.fragmentShader.replace(
              '#include <roughnessmap_fragment>',
              `#include <roughnessmap_fragment>
              roughnessFactor = vSurface < 0.5 ? 0.48 : vSurface < 1.5 ? 0.88 : vSurface < 2.5 ? 0.62 : 0.38;`);
          };
          c.customProgramCacheKey = () => 'neon-character-surface';
          return c;
        });
        // 单材质必须赋单个 Material：赋数组而几何无 groups 时 three.js 不绘制（人物隐形根因）
        o.material = mapped.length === 1 ? mapped[0] : mapped;
      }
    });
    const box = new THREE.Box3().setFromObject(model);
    const h = box.max.y - box.min.y;
    if (h > 0.1) model.scale.setScalar(1.78 / h);
    model.position.y = -box.min.y * (1.78 / Math.max(h, 0.1));
    this.group.add(model);
    model.traverse((o) => { if ((o as THREE.Bone).isBone) this.bones.set(o.name, o as THREE.Bone); });
    this.mixer = new THREE.AnimationMixer(model);
    for (const clip of gltf.animations) {
      const action = this.mixer.clipAction(clip);
      action.enabled = true;
      this.actions.set(clip.name, action);
    }
    this.play('Idle_Loop', 0);
    // 几何五官挂 Head 骨骼：以待机姿态校准到人物朝向（面朝 +Z、头顶 +Y）
    this.mixer.update(0.016);
    this.group.updateMatrixWorld(true);
    const headBone = this.bones.get('Head');
    if (headBone) {
      const face = buildFace(seed, skins[seed % skins.length], hairs[(seed * 3) % hairs.length]);
      const bonePos = headBone.getWorldPosition(new THREE.Vector3());
      const boneQuat = headBone.getWorldQuaternion(new THREE.Quaternion());
      const boneScale = headBone.getWorldScale(new THREE.Vector3());
      const desired = bonePos.clone().add(new THREE.Vector3(0, 0.095, 0.03)); // 头中心（略向前，五官贴脸面）
      face.position.copy(headBone.worldToLocal(desired.clone()));
      face.quaternion.copy(boneQuat.invert());
      face.scale.setScalar(1 / Math.max(boneScale.x, 0.001));
      face.castShadow = alwaysVisible;
      headBone.add(face);
    }
  }

  private play(name: string, fade = 0.18): void {
    if (this.current === name) return;
    const next = this.actions.get(name);
    if (!next) return;
    const prev = this.actions.get(this.current);
    next.reset().setEffectiveWeight(1).fadeIn(fade).play();
    if (prev && prev !== next) prev.fadeOut(fade);
    this.current = name;
  }

  /** 坐下/躺下姿态（无 Sit 动画，程序化骨骼姿态）：sit 屈髋屈膝，lie 整组放平。 */
  setPose(pose: 'stand' | 'sit' | 'lie', heading = 0): void {
    this.pose = pose;
    this.poseHeading = heading;
    if (pose === 'lie') {
      this.group.rotation.x = -Math.PI / 2; // 仰面躺平，头朝本地 -Z
      this.group.position.set(0, 0.16, 0.89); // 身体居中到玩家点位
    } else {
      this.group.rotation.x = 0;
      this.group.position.set(0, 0, 0);
    }
  }

  boneWorld(name: string): number[] | null {
    const b = this.bones.get(name);
    if (!b) return null;
    this.group.updateMatrixWorld(true);
    return b.getWorldPosition(new THREE.Vector3()).toArray();
  }

  /** 绕世界轴旋转骨骼（在 mixer 写入的待机姿态上叠加，不累积）。 */
  private rotateBoneWorld(name: string, axis: THREE.Vector3, angle: number): void {
    const bone = this.bones.get(name);
    if (!bone || !bone.parent) return;
    const pq = bone.parent.getWorldQuaternion(new THREE.Quaternion());
    const q = new THREE.Quaternion().setFromAxisAngle(axis, angle);
    bone.quaternion.copy(pq.clone().invert().multiply(q).multiply(pq).multiply(bone.quaternion));
  }

  /** speedFactor: 0 待机，1 走，~1.5 慢跑，~1.9 冲刺 */
  update(dt: number, speedFactor: number, grounded = true): void {
    if (this.pose !== 'stand') {
      this.play('Idle_Loop');
      this.mixer.update(dt);
      if (this.pose === 'sit') {
        this.group.updateMatrixWorld(true);
        const right = new THREE.Vector3(Math.cos(this.poseHeading), 0, -Math.sin(this.poseHeading));
        // 屈髋（大腿向前抬平）+ 屈膝（小腿垂下）+ 手放膝上 + 微靠背
        this.rotateBoneWorld('thigh_l', right, -1.42);
        this.rotateBoneWorld('thigh_r', right, -1.42);
        this.group.updateMatrixWorld(true);
        this.rotateBoneWorld('calf_l', right, 1.32);
        this.rotateBoneWorld('calf_r', right, 1.32);
        this.rotateBoneWorld('foot_l', right, -0.12);
        this.rotateBoneWorld('foot_r', right, -0.12);
        this.rotateBoneWorld('upperarm_l', right, -0.55);
        this.rotateBoneWorld('upperarm_r', right, -0.55);
        this.group.updateMatrixWorld(true);
        this.rotateBoneWorld('lowerarm_l', right, -0.45);
        this.rotateBoneWorld('lowerarm_r', right, -0.45);
        this.rotateBoneWorld('spine_02', right, -0.07);
      }
      return;
    }
    if (!grounded) this.play('Jump_Loop', 0.12);
    else if (speedFactor < 0.08) this.play('Idle_Loop');
    else if (speedFactor < 1.25) this.play('Walk_Loop');
    else if (speedFactor < 1.7) this.play('Jog_Fwd_Loop');
    else this.play('Sprint_Loop');
    const action = this.actions.get(this.current);
    if (action && grounded && speedFactor > 0.08) {
      action.timeScale = THREE.MathUtils.clamp(speedFactor, 0.75, 1.35);
    } else if (action) action.timeScale = 1;
    this.mixer.update(dt);
  }
}

/** Khronos CarConcept 写实轿车（CC BY 4.0）：归一化尺寸/朝向，车轮枢轴保留转向+滚动。 */
function mergeCarSimple(root: THREE.Object3D, meshes: THREE.Mesh[], tint?: number, castShadow = false, correctionYaw = 0): void {
  // LOD 车：按车漆/玻璃/灯光/其余四类合并，顶点色烘焙材质色，每辆约 4 个网格
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const cats: Record<string, THREE.BufferGeometry[]> = { body: [], glass: [], light: [] };
  for (const mesh of meshes) {
    const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
    const name = mat.name || '';
    const cat = name === 'Glass' ? 'glass' : /light/i.test(name) ? 'light' : 'body';
    let geo = mesh.geometry.clone();
    if (geo.index) geo = geo.toNonIndexed();
    for (const n of Object.keys(geo.attributes)) {
      if (!['position', 'normal', 'uv'].includes(n)) geo.deleteAttribute(n);
    }
    if (geo.attributes.uv) {
      const uv = geo.attributes.uv;
      const arr = new Float32Array(uv.count * 2);
      for (let i = 0; i < uv.count; i++) { arr[i * 2] = uv.getX(i); arr[i * 2 + 1] = uv.getY(i); }
      geo.setAttribute('uv', new THREE.BufferAttribute(arr, 2));
    } else geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
    if (!geo.attributes.normal) geo.computeVertexNormals();
    // 顶点色恢复材质信息：贴图材质（胎侧/刹车盘）mat.color 为白，必须按名给色；
    // 灯光类用 emissive 色（baseColor 近黑）；tint 只染主车漆 Paint 1，深色饰板 Paint 2 保留
    const namedColors: Record<string, number> = {
      Tireside: 0x17181a, Tiretread: 0x101112, Rim1: 0x2b2f36, Rim2: 0xaeb6c2,
      Disc: 0x878e99, Brake: 0xb01218, Mechanical: 0x22252a, Mirror: 0xd7e3ee, License: 0xdfe3e6,
    };
    let col: THREE.Color;
    if (name.startsWith('Paint 1') && tint !== undefined) col = new THREE.Color(tint).multiplyScalar(0.88);
    else if (cat === 'light' && mat.emissive) col = mat.emissive.clone();
    else if (namedColors[name] !== undefined) col = new THREE.Color(namedColors[name]);
    else if (!name) col = new THREE.Color(0x14161a); // 内饰件
    else col = new THREE.Color(mat.color ? mat.color.getHex() : 0x888888);
    const n = geo.attributes.position.count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { arr[i * 3] = col.r; arr[i * 3 + 1] = col.g; arr[i * 3 + 2] = col.b; }
    geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    for (const attrName of ['position', 'normal']) {
      const a = geo.attributes[attrName];
      const farr = new Float32Array(a.count * 3);
      for (let i = 0; i < a.count; i++) { farr[i * 3] = a.getX(i); farr[i * 3 + 1] = a.getY(i); farr[i * 3 + 2] = a.getZ(i); }
      geo.setAttribute(attrName, new THREE.BufferAttribute(farr, 3));
    }
    geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld));
    // 车轮烘焙转向校正：绕枢轴（轮心）yaw 回正，滚动轴与轮轴同为本地 X
    if (correctionYaw) geo.applyMatrix4(new THREE.Matrix4().makeRotationY(correctionYaw));
    cats[cat].push(geo);
  }
  for (const mesh of meshes) mesh.removeFromParent();
  const mats: Record<string, THREE.Material> = {
    // 降清漆/环境反射防银白车漆过曝发软；玻璃半透带反射不再纯黑；灯光靠顶点色自发光
    body: new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.05, clearcoat: 0.45, clearcoatRoughness: 0.28, envMapIntensity: 0.85 }),
    glass: new THREE.MeshPhysicalMaterial({ color: 0x39536b, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.66, envMapIntensity: 1.7 }),
    light: new THREE.MeshStandardMaterial({ vertexColors: true, emissive: 0xffffff, emissiveIntensity: 0.3, roughness: 0.3 }),
  };
  for (const [cat, geos] of Object.entries(cats)) {
    if (!geos.length) continue;
    const merged = mergeGeometries(geos);
    if (!merged) continue;
    const m = new THREE.Mesh(merged, mats[cat]);
    m.receiveShadow = true;
    m.castShadow = castShadow && cat === 'body';
    root.add(m);
  }
}

export function makeRealCar(gltf: GLTF, tint?: number, castShadow = true, simple = false): GlbCarVisual {
  const inner = gltf.scene.clone(true);
  const wrap = new THREE.Group();
  wrap.add(inner);
  inner.traverse((o) => { if (o instanceof THREE.Mesh) { o.castShadow = true; o.receiveShadow = true; } });
  const box = new THREE.Box3().setFromObject(inner);
  const size = box.getSize(new THREE.Vector3());
  const length = Math.max(size.x, size.z);
  const scale = 4.55 / Math.max(length, 0.001);
  inner.scale.setScalar(scale);
  if (size.x > size.z) inner.rotation.y = Math.PI / 2;
  wrap.updateMatrixWorld(true);
  const box2 = new THREE.Box3().setFromObject(inner);
  const center = box2.getCenter(new THREE.Vector3());
  inner.position.x -= center.x;
  inner.position.z -= center.z;
  inner.position.y -= box2.min.y;
  wrap.updateMatrixWorld(true);
  // 车头朝 -Z：前轮应在 -Z 侧，否则整体转 180°
  const frontWheel = inner.getObjectByName('WheelFrontL') || inner.getObjectByName('WheelFrontR');
  if (frontWheel) {
    const wp = new THREE.Vector3();
    frontWheel.getWorldPosition(wp);
    if (wp.z > 0) {
      const flip = new THREE.Group();
      flip.rotation.y = Math.PI;
      wrap.remove(inner);
      flip.add(inner);
      wrap.add(flip);
      wrap.updateMatrixWorld(true);
    }
  }
  const wheelSpins: THREE.Group[] = [];
  const frontWheels: THREE.Group[] = [];
  const wheelRoots = ['WheelFrontL', 'WheelFrontR', 'WheelRearL', 'WheelRearR']
    .map((n) => inner.getObjectByName(n)).filter((o): o is THREE.Object3D => !!o);
  const isInWheel = (o: THREE.Object3D): boolean => {
    let cur: THREE.Object3D | null = o;
    while (cur) { if (wheelRoots.includes(cur)) return true; cur = cur.parent; }
    return false;
  };
  const staticMeshes: THREE.Mesh[] = [];
  inner.traverse((o) => { if (o instanceof THREE.Mesh && !isInWheel(o)) staticMeshes.push(o); });
  mergeCarSimple(wrap, staticMeshes, tint, castShadow); // 玩家车也走顶点色三类合并：车身/玻璃/灯，压 Draw Calls
  for (const name of ['WheelFrontL', 'WheelFrontR', 'WheelRearL', 'WheelRearR']) {
    const wheel = inner.getObjectByName(name);
    if (!wheel) continue;
    const wp = new THREE.Vector3();
    wheel.getWorldPosition(wp);
    const steerPivot = new THREE.Group();
    steerPivot.position.copy(wrap.worldToLocal(wp.clone()));
    // 烘焙转向校正：CarConcept 前轮节点带 30° 展示转向，轮轴在车身空间为 (-0.866,0,-0.5)。
    // 上一版 alignPivot 符号反了且 attach 保世界变换使校正失效，滚动轴与轮轴差 60°，
    // 行驶滚动时轮面翻进轮拱消失。正确做法：枢轴只做转向/滚动（轴=本地 X），
    // 把回正 yaw 直接烘进合并几何，静止即回正、滚动轴与轮轴重合。
    const wheelQuat = new THREE.Quaternion();
    wheel.getWorldQuaternion(wheelQuat);
    const axle = new THREE.Vector3(1, 0, 0).applyQuaternion(wheelQuat);
    let correctionYaw = Math.atan2(axle.z, axle.x) - (axle.x >= 0 ? 0 : Math.PI);
    while (correctionYaw > Math.PI) correctionYaw -= Math.PI * 2;
    while (correctionYaw < -Math.PI) correctionYaw += Math.PI * 2;
    const spinPivot = new THREE.Group();
    steerPivot.add(spinPivot);
    wrap.add(steerPivot);
    wrap.updateMatrixWorld(true);
    spinPivot.attach(wheel);
    const wheelMeshes: THREE.Mesh[] = [];
    wheel.traverse((o) => { if (o instanceof THREE.Mesh) wheelMeshes.push(o); });
    mergeCarSimple(spinPivot, wheelMeshes, undefined, castShadow, correctionYaw);
    wheelSpins.push(spinPivot);
    if (name.includes('Front')) frontWheels.push(steerPivot);
  }
  return { group: wrap, wheelSpins, frontWheels };
}
