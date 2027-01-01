import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import './style.css';
import { buildCity, resolveCollisions, resolvePropCollisions, ROAD_LINES, BLOCK_CENTERS, WORLD_R, type City } from './city';
import { animatePerson, makeCar, makePerson, sharedHeadlightMat, sharedTaillightMat, spinWheels, type Car, type Person } from './characters';
import { glowTexture, seededRng } from './textures';
import { AnimatedCharacter, buildSampleStreet, loadAssets, makeRealCar, type SampleStreet } from './sample';
import { textureUrl } from './assets-data';
import { Action, Condition, Selector, Sequence, describeTree, type BtNode } from './ai';
import { buildInteriors, FLOOR_Y, type InteriorRoom, type Seat } from './interiors';

const $ = (id: string) => document.getElementById(id)!;
const bootStatus = $('boot-status');
const bootFill = $('boot-fill') as HTMLDivElement;

function boot(msg: string, pct: number): void {
  bootStatus.textContent = msg;
  bootFill.style.width = `${pct}%`;
}

interface Waypoint { pos: THREE.Vector3; crossNs?: boolean } // crossNs: 到下一路点要横穿南北向道路（等东西向绿灯）
interface Npc {
  person: Person; waypoints: Waypoint[]; wp: number; speed: number; pos: THREE.Vector3;
  state: string; stateT: number; idleT: number; reactCd: number; bubbleCd: number;
  heading: number; vel: THREE.Vector3; speedF: number; lineIdx: number; tickSkip: number;
}
interface Traffic { car: Car; axis: 'x' | 'z'; lane: number; dir: 1 | -1; cruise: number; state: string; desired: number }

declare global {
  interface Window { __NEON__?: Record<string, unknown> }
}

async function init(): Promise<void> {
  boot('正在检查 WebGL2…', 18);
  const probe = document.createElement('canvas');
  if (!probe.getContext('webgl2')) {
    boot('此浏览器不支持 WebGL2，无法运行 NEON CITY。请用较新的 Chrome / Edge / Safari 打开。', 100);
    return;
  }

  const canvas = $('game') as HTMLCanvasElement;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  const isSmallScreen = Math.min(window.innerWidth, window.innerHeight) < 760;
  let pixelRatioCap = 1; // 默认 DPR 1.0，自动档按帧率动态升降（上限 1.5）
  renderer.setPixelRatio(pixelRatioCap);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.info.autoReset = false; // Bloom 多 pass 时累计真实 draws/tris
  renderer.shadowMap.autoUpdate = false; // 按需更新：太阳/玩家吸附格变化才重绘，省每帧全城 shadow pass
  renderer.shadowMap.needsUpdate = true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf2a56b);
  scene.fog = new THREE.FogExp2(0xf2a56b, 0.0016); // 指数雾：远景体积感，密度随夜/雨动态
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  (scene as unknown as { environmentIntensity: number }).environmentIntensity = 0.45;

  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.3, 1100); // 近平面 0.3 减轻贴花闪烁

  // 后处理 Bloom（移动端可控）：半分辨率 + 高阈值只辉光霓虹/灯，自动降级可关。
  // 默认关（辉光片/倒影条模拟）；画质·高 或帧率充足的夜晚自动开，掉帧自动关。
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(Math.max(2, window.innerWidth / 2), Math.max(2, window.innerHeight / 2)),
    0.38, 0.4, 0.9, // strength / radius / threshold（只让霓虹招牌/灯辉光，防白块）
  );
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());
  let bloomOn = false;
  let bloomForced: boolean | null = null; // 验收/用户强制开关
  const setBloom = (on: boolean) => { bloomOn = on; };

  // 天空渐变穹顶（地平线暖色 -> 天顶深蓝，随昼夜更新 uniform）
  const skyUniforms = {
    topColor: { value: new THREE.Color(0x3a5a80) },
    horizonColor: { value: new THREE.Color(0xf2a56b) },
  };
  const skyDome = new THREE.Mesh(
    new THREE.SphereGeometry(840, 24, 12),
    new THREE.ShaderMaterial({
      uniforms: skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `uniform vec3 topColor; uniform vec3 horizonColor; varying vec3 vP;
        void main(){ float h = clamp(normalize(vP).y, 0.0, 1.0);
          vec3 c = mix(horizonColor, topColor, pow(h, 0.62));
          gl_FragColor = vec4(c, 1.0); }`,
    }),
  );
  skyDome.frustumCulled = false;
  scene.add(skyDome);

  // ---------- 灯光 ----------
  const hemi = new THREE.HemisphereLight(0xbfd6ff, 0x4a4038, 0.75);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffe3b3, 2.4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(isSmallScreen ? 1024 : 1536, isSmallScreen ? 1024 : 1536); // 阴影贴图分辨率受控
  sun.shadow.camera.left = -55; sun.shadow.camera.right = 55;
  sun.shadow.camera.top = 55; sun.shadow.camera.bottom = -55;
  sun.shadow.camera.near = 10; sun.shadow.camera.far = 340;
  sun.shadow.bias = -0.0006;
  scene.add(sun, sun.target);

  boot('正在生成城市街区…', 42);
  await new Promise((r) => setTimeout(r, 30)); // 让加载画面先画出来
  const city: City = buildCity();
  scene.add(city.group);
  console.info('[NEON CITY] city stats', city.stats);

  const neonLights = city.neonSpots.slice(0, 3).map((s) => { // 逐像素点光源只留 3 盏关键霓虹，其余靠 emissive/辉光片
    const l = new THREE.PointLight(s.color, 0, 26, 2);
    l.position.copy(s.pos);
    scene.add(l);
    return l;
  });

  // 星空（夜里显现）
  const starGeo = new THREE.BufferGeometry();
  {
    const rng = seededRng(777);
    const pts: number[] = [];
    for (let i = 0; i < 900; i++) {
      const a = rng() * Math.PI * 2, e = Math.asin(rng() * 0.98);
      pts.push(Math.cos(a) * Math.cos(e) * 760, Math.sin(e) * 760 + 10, Math.sin(a) * Math.cos(e) * 760);
    }
    starGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  }
  const starMat = new THREE.PointsMaterial({ color: 0xdbeafe, size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false });
  const stars = new THREE.Points(starGeo, starMat);
  stars.frustumCulled = false;
  scene.add(stars);

  // ---------- 雨 ----------
  const RAIN_N = 2600;
  const rainPos = new Float32Array(RAIN_N * 3);
  const rainRng = seededRng(4242);
  for (let i = 0; i < RAIN_N; i++) {
    rainPos[i * 3] = (rainRng() - 0.5) * 80;
    rainPos[i * 3 + 1] = rainRng() * 42;
    rainPos[i * 3 + 2] = (rainRng() - 0.5) * 80;
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
  const rain = new THREE.Points(rainGeo, new THREE.PointsMaterial({
    map: glowTexture(), // 柔边雨点，避免方块雨丝
    color: 0xbdd5f2, size: 0.19, transparent: true, opacity: 0.6, depthWrite: false,
  }));
  rain.visible = false;
  rain.frustumCulled = false;
  scene.add(rain);

  // ---------- 人物 / 汽车 / NPC / 交通 ----------
  boot('正在放置人物与车辆…', 66);
  const rng = seededRng(9911);
  const player: Person = makePerson(0x2f7df6, 0x334155, 3, true);
  const playerPos = new THREE.Vector3(9.0, 0.2, -26);
  player.group.position.copy(playerPos);
  player.group.rotation.y = 0; // 出生面朝样板街北端（+Z）
  scene.add(player.group);

  const playerCar = makeCar(0xd92323, true, true);
  playerCar.group.position.set(5.6, 0.06, -30);
  playerCar.heading = Math.PI;
  playerCar.group.rotation.y = Math.PI;
  scene.add(playerCar.group);

  const parked: Car[] = [playerCar];
  const parkedDefs: Array<[number, number, number, number]> = [
    [0x334155, -6.1, -44, 0], [0xe2e8f0, 6.1, -16, Math.PI], [0x0f766e, -6.1, -8, 0],
    [0xf59e0b, 6.1, 14, Math.PI], [0x6d28d9, -65.6, -18, 0],
    // 新区停放车（扩图）
    [0x0ea5e9, 246.1, -210, Math.PI], [0xdc2626, -246.1, 150, 0], [0x65a30d, 210, 246.1, -Math.PI / 2],
    [0xf8fafc, -150, -246.1, Math.PI / 2], [0x7c3aed, 126.1, 270, Math.PI], [0xea580c, -270, 126.1, -Math.PI / 2],
  ];
  for (const [color, x, z, h] of parkedDefs) {
    const c = makeCar(color, rng() < 0.3);
    c.group.position.set(x, Math.abs(x) < 8 && z > -86 && z < -2 ? 0.06 : 0.03, z);
    c.heading = h;
    c.group.rotation.y = h;
    scene.add(c.group);
    parked.push(c);
  }

  const traffic: Traffic[] = [];
  const trafficColors = [0x64748b, 0x1e40af, 0x7f1d1d, 0x365314, 0x78350f, 0x155e75, 0x4a044e, 0x27272a, 0xb45309];
  for (let i = 0; i < 11; i++) { // 扩图后交通车 7→11，路线覆盖新区
    const car = makeCar(trafficColors[i % trafficColors.length], i % 4 === 0);
    const axis: 'x' | 'z' = i % 2 === 0 ? 'z' : 'x';
    const line = ROAD_LINES[Math.floor(rng() * ROAD_LINES.length)];
    const dir: 1 | -1 = rng() < 0.5 ? 1 : -1;
    const lane = line + dir * -3.6; // 靠右行驶
    const along = -300 + rng() * 600;
    if (axis === 'z') car.group.position.set(lane, 0.03, along);
    else car.group.position.set(along, 0.03, lane);
    car.heading = axis === 'z' ? (dir > 0 ? Math.PI : 0) : (dir > 0 ? -Math.PI / 2 : Math.PI / 2);
    car.group.rotation.y = car.heading;
    car.speed = 8 + rng() * 5;
    scene.add(car.group);
    traffic.push({ car, axis, lane, dir, cruise: car.speed, state: 'cruise', desired: car.speed });
  }

  const npcs: Npc[] = [];
  const npcColors: Array<[number, number]> = [
    [0xe63946, 0x374151], [0xf4a261, 0x1e3a8a], [0x2a9d8f, 0x1f2937], [0xef6fb0, 0x4c1d95],
    [0x38bdf8, 0x78350f], [0xf8fafc, 0x0f172a], [0xa3e635, 0x3f3f46], [0xfacc15, 0x7c2d12],
    [0x2563eb, 0xe2e8f0], [0x16a34a, 0x292524], [0x9333ea, 0x111827], [0xea580c, 0x1e3a8a],
    [0x0d9488, 0xf5f0e6], [0xbe185d, 0x27272a], [0x65a30d, 0x44403c], [0x7c2d12, 0x334155],
  ]; // 16 套配色 × 发型/配饰 seed 变体，不复制粘贴感
  const blockCenters = BLOCK_CENTERS;
  const makeNpc = (i: number, waypoints: Waypoint[], wp: number, pos: THREE.Vector3): void => {
    const [shirt, pants] = npcColors[i % npcColors.length];
    const person = makePerson(shirt, pants, i + 11);
    person.group.position.copy(pos);
    person.group.scale.setScalar(0.93 + rng() * 0.13); // NPC 身高差异
    scene.add(person.group);
    npcs.push({
      person, waypoints, wp, speed: 1.15 + rng() * 0.65, pos,
      state: 'patrol', stateT: 0, idleT: 0, reactCd: 0, bubbleCd: rng() * 4,
      heading: 0, vel: new THREE.Vector3(), speedF: 0, lineIdx: i, tickSkip: 0,
    });
  };
  // 样板街行人（6 人）：沿两侧人行道巡逻，在斑马线横穿大道（行为树等灯过街）
  for (let i = 0; i < 6; i++) {
    const route: Waypoint[] = [
      { pos: new THREE.Vector3(9.7, 0.2, -69.6) },
      { pos: new THREE.Vector3(9.7, 0.2, -9.6), crossNs: true },
      { pos: new THREE.Vector3(-9.7, 0.2, -9.6) },
      { pos: new THREE.Vector3(-9.7, 0.2, -69.6), crossNs: true },
    ];
    if (i % 2 === 1) route.reverse();
    const wp = i % 4;
    const pos = route[wp].pos.clone().lerp(route[(wp + 1) % 4].pos, 0.15 + rng() * 0.7);
    makeNpc(i, route, (wp + 1) % 4, pos);
  }
  // 样板街程序化行人（12 人）：同路线错峰分布，两侧人行道都有人
  for (let i = 0; i < 12; i++) {
    const route: Waypoint[] = [
      { pos: new THREE.Vector3(9.7, 0.2, -69.6) },
      { pos: new THREE.Vector3(9.7, 0.2, -9.6), crossNs: true },
      { pos: new THREE.Vector3(-9.7, 0.2, -9.6) },
      { pos: new THREE.Vector3(-9.7, 0.2, -69.6), crossNs: true },
    ];
    if (i % 2 === 1) route.reverse();
    const wp = i % 4;
    const pos = route[wp].pos.clone().lerp(route[(wp + 1) % 4].pos, ((i * 37) % 10) / 10 * 0.85 + 0.07);
    makeNpc(i + 6, route, (wp + 1) % 4, pos);
  }
  // 店门口/公交站/长椅附近徘徊者（6 人）：短路线慢速，营造生活气
  const hangouts: Array<[number, number]> = [
    [9.8, -34.5], [9.8, -17.5], [-9.8, -48.5], [-9.8, -34.5], [9.9, -55.5], [-9.9, -13.5],
  ];
  hangouts.forEach(([hx, hz], i) => {
    const route: Waypoint[] = [
      { pos: new THREE.Vector3(hx, 0.2, hz - 3.2) },
      { pos: new THREE.Vector3(hx, 0.2, hz + 3.2) },
    ];
    const pos = route[0].pos.clone().lerp(route[1].pos, 0.2 + (i % 4) * 0.2);
    makeNpc(i + 18, route, 1, pos);
    npcs[npcs.length - 1].speed = 0.55 + (i % 3) * 0.18; // 徘徊慢速
  });
  // 街区/主路行人（24 人）：绕街区人行道 + 主路沿街巡逻，含新区
  for (let i = 0; i < 24; i++) {
    if (i >= 16) { // 主路沿街：x=±60/±120 道路两侧人行道长距离巡逻
      const line = [-120, -60, 60, 120][i % 4];
      const sideX = line + (i % 2 === 0 ? 9.7 : -9.7);
      const route: Waypoint[] = [
        { pos: new THREE.Vector3(sideX, 0.18, -150) },
        { pos: new THREE.Vector3(sideX, 0.18, 150) },
      ];
      if (i % 2 === 1) route.reverse();
      const pos = route[0].pos.clone().lerp(route[1].pos, ((i * 53) % 10) / 10);
      makeNpc(i + 24, route, 1, pos);
      continue;
    }
    const bx = i < 4 ? 30 : blockCenters[Math.floor(rng() * blockCenters.length)];
    const bz = i < 4 ? 30 : blockCenters[Math.floor(rng() * blockCenters.length)];
    const r = 20.2;
    const corners: Waypoint[] = [
      { pos: new THREE.Vector3(bx - r, 0.18, bz - r) }, { pos: new THREE.Vector3(bx + r, 0.18, bz - r) },
      { pos: new THREE.Vector3(bx + r, 0.18, bz + r) }, { pos: new THREE.Vector3(bx - r, 0.18, bz + r) },
    ];
    if (rng() < 0.5) corners.reverse();
    const wp = Math.floor(rng() * 4);
    const pos = corners[wp].pos.clone().lerp(corners[(wp + 1) % 4].pos, rng());
    makeNpc(i + 24, corners, (wp + 1) % 4, pos);
  }

  // ---------- 样板街区 + GLB 素材（CC0，失败回退程序化） ----------
  const assets = await loadAssets(boot);
  const sample: SampleStreet = buildSampleStreet(city, assets);
  scene.add(sample.group);
  // 可进入室内建筑（样板街四家店：咖啡/酒店/酒吧/大排档）
  const interiors = buildInteriors();
  scene.add(interiors.group);
  const playerColliders = [...city.colliders, ...interiors.wallColliders, ...interiors.furnitureColliders, ...interiors.doorColliders];
  const carColliders = [...city.colliders, ...interiors.wallColliders, ...interiors.doorBlockers];
  const camColliders = [...city.colliders, ...interiors.wallColliders, ...interiors.doorColliders];
  // 树冠换真实叶片贴图（Poly Haven jacaranda leaves, CC0）
  {
    const leafTex = new THREE.TextureLoader().load(textureUrl('leaves_diff.webp'));
    leafTex.wrapS = leafTex.wrapT = THREE.RepeatWrapping;
    leafTex.repeat.set(3, 2);
    leafTex.colorSpace = THREE.SRGBColorSpace;
    city.crownMat.map = leafTex;
    city.crownMat.emissiveMap = leafTex; // 叶片透光：背光面也带绿色
    city.crownMat.color.set(0xffffff); // 贴图×实例色已提亮，材质色不再压暗
    city.crownMat.needsUpdate = true;
  }
  let playerAnim: AnimatedCharacter | null = null;
  const npcAnims = new Map<number, AnimatedCharacter>();
  if (assets) {
    // 玩家：骨骼动画人物
    playerAnim = new AnimatedCharacter(assets.character, 0x2f7df6, 0x3b4a63, true, 44); // 玩家：深色寸头+眼镜，脸部干净
    for (const child of [...player.group.children]) child.visible = false;
    player.group.add(playerAnim.group);
    // NPC：同骨骼不同配色（前 10 个，远处停更动画做 LOD）
    const npcPalette: Array<[number, number]> = [
      [0xe63946, 0x334155], [0x65a30d, 0x44403c], [0xf59e0b, 0x2563eb], [0xa855f7, 0x1f2937],
      [0x14b8a6, 0x3f3f46], [0xf97316, 0x292524], [0x3b82f6, 0x27272a], [0xec4899, 0x334155],
    ];
    npcs.slice(0, 6).forEach((npc, i) => {
      const [main, joint] = npcPalette[i % npcPalette.length];
      const anim = new AnimatedCharacter(assets.character, main, joint, false, i + 1); // seed 决定发型/肤色/发色
      for (const child of [...npc.person.group.children]) child.visible = false;
      npc.person.group.add(anim.group);
      npcAnims.set(i, anim);
    });
    // 汽车：玩家车用写实 GLB 高模版，停放/交通车用减面版变色（Kenney 已退役）
    const parkedTints = [undefined, 0x334155, 0x93a3b5, 0x0f766e, 0xf59e0b, 0x6d28d9];
    parked.forEach((car, i) => {
      const visual = i === 0
        ? makeRealCar(assets.cars.real, 0xb30d1e)
        : makeRealCar(assets.cars.lod, parkedTints[i % parkedTints.length], false, true);
      for (const child of [...car.group.children]) child.visible = false;
      car.group.add(visual.group);
      car.wheelSpins = visual.wheelSpins;
      car.frontWheels = visual.frontWheels;
    });
    traffic.forEach((t, i) => {
      const visual = makeRealCar(assets.cars.lod, trafficColors[i % trafficColors.length], false, true);
      for (const child of [...t.car.group.children]) child.visible = false;
      t.car.group.add(visual.group);
      t.car.wheelSpins = visual.wheelSpins;
      t.car.frontWheels = visual.frontWheels;
    });
    console.info('[NEON CITY] sample street assets loaded');
  }

  // 车头灯（跟随当前驾驶车辆）
  const headlight = new THREE.SpotLight(0xffeec2, 0, 55, 0.62, 0.55, 1.4);
  scene.add(headlight, headlight.target);
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xffe9b8, transparent: true, opacity: 0, depthWrite: false,
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
  });
  const headBeam = new THREE.Mesh(new THREE.ConeGeometry(3.4, 17, 20, 1, true), beamMat);
  headBeam.visible = false;
  scene.add(headBeam);

  // ---------- 任务标记 ----------
  const marker = new THREE.Group();
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(2.2, 2.2, 26, 24, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  beam.position.y = 13;
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(2.4, 0.14, 10, 36),
    new THREE.MeshStandardMaterial({ color: 0xfacc15, emissive: 0xfacc15, emissiveIntensity: 1.6 }),
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.25;
  marker.add(beam, ring);
  scene.add(marker);

  // ---------- 游戏状态 ----------
  let mode: 'foot' | 'drive' = 'foot';
  let currentCar: Car = playerCar;
  let money = 500;
  let vy = 0;
  let grounded = true;
  let runToggle = false;
  let camYaw = Math.PI + 0.35;
  let camPitch = 0.32;
  let camDist = 8;
  let lastDragAt = -10;
  let timeH = 17.6;
  let raining = false;
  let wet = 0;
  let weatherTimer = 80 + rng() * 60;
  let quality: 'auto' | 'high' | 'eco' = 'auto';
  let missionPos = new THREE.Vector3(-3.6, 0, 26);
  let missionReward = 200;
  let missionCount = 0;
  const keys = new Set<string>();
  const joy = { x: 0, y: 0, active: false };
  const pedals = { gas: false, brake: false };

  let insideRoom: InteriorRoom | null = null;
  let pose: 'stand' | 'sit' | 'lie' = 'stand'; // 坐下/躺下姿态
  let currentSeat: Seat | null = null;
  let coffeeBoostT = 0;
  let interactCd = 0;
  let lastDoorHint = '';
  const groundY = (x: number, z: number): number => {
    if (interiors.roomAt(x, z)) return FLOOR_Y; // 室内地板
    // 样板街：路面 0.06 / 人行道 0.2（脚不陷进路面）
    if (z > -86 && z < -2 && Math.abs(x) < 11.4) return Math.abs(x) < 8.1 ? 0.06 : 0.2;
    const bx = Math.round((x - 30) / 60) * 60 + 30;
    const bz = Math.round((z - 30) / 60) * 60 + 30;
    return Math.abs(x - bx) < 22.5 && Math.abs(z - bz) < 22.5 ? 0.18 : 0;
  };

  let toastTimer = 0;
  function toast(text: string): void {
    const el = $('toast');
    el.textContent = text;
    el.classList.remove('hidden');
    toastTimer = 2.6;
  }

  function nextMission(): void {
    const lineX = ROAD_LINES[Math.floor(rng() * ROAD_LINES.length)]; // 任务点分布到新区
    const lineZ = ROAD_LINES[Math.floor(rng() * ROAD_LINES.length)];
    missionPos.set(lineX + (rng() - 0.5) * 6, 0, lineZ + (rng() - 0.5) * 6);
    const d = missionPos.distanceTo(playerPos);
    missionReward = Math.round(120 + d * 1.1);
    marker.position.copy(missionPos);
  }
  marker.position.copy(missionPos);

  function setModeUI(): void {
    const driving = mode === 'drive';
    $('btn-gas').classList.toggle('hidden', !driving);
    $('btn-brake').classList.toggle('hidden', !driving);
    $('speedo').classList.toggle('hidden', !driving);
    $('btn-jump').classList.toggle('hidden', driving);
    $('btn-run').classList.toggle('hidden', driving);
    $('btn-action').textContent = driving ? '下车' : '上车';
    $('app').classList.toggle('driving', driving); // 驾驶时下车按钮避开油门/刹车
    $('hint').textContent = driving
      ? '摇杆转向 · 油门/刹车 · 拖动屏幕转视角'
      : '左摇杆移动 · 拖动右侧转视角 · 靠近门/椅子/柜台/汽车点右下按钮交互';
  }

  // 车身碰撞：沿车长三圆近似 OBB（圆心 -1.5/0/+1.5m、半径 1.05m，覆盖侧面与车头车尾）
  const CAR_CIRCLE_R = 1.05;
  function carCircleCenters(car: Car): Array<{ x: number; z: number }> {
    const fx = -Math.sin(car.heading), fz = -Math.cos(car.heading);
    const p = car.group.position;
    return [-1.5, 0, 1.5].map((o) => ({ x: p.x + fx * o, z: p.z + fz * o }));
  }
  /** 把点推出某辆车的两圆车身，返回是否推出。 */
  function pushOutOfCar(pos: THREE.Vector3, radius: number, car: Car): boolean {
    let hit = false;
    for (let iter = 0; iter < 3; iter++) for (const c of carCircleCenters(car)) {
      const dx = pos.x - c.x, dz = pos.z - c.z;
      const rr = radius + CAR_CIRCLE_R;
      const d2 = dx * dx + dz * dz;
      if (d2 >= rr * rr) continue;
      hit = true;
      if (d2 > 1e-6) { const d = Math.sqrt(d2); pos.x = c.x + (dx / d) * rr; pos.z = c.z + (dz / d) * rr; }
      else pos.x = c.x + rr;
    }
    return hit;
  }
  /** 驾驶车整体推出楼宇/道具/其他车辆（逐圆求解后平移整车），返回是否撞上。 */
  function resolveCarCollisions(car: Car): boolean {
    let hit = false;
    for (let iter = 0; iter < 2; iter++) {
      for (const c of carCircleCenters(car)) {
        const probe = new THREE.Vector3(c.x, 0, c.z);
        resolveCollisions(probe, CAR_CIRCLE_R, carColliders); // 含室内墙/门洞挡车
        const propHit = resolvePropCollisions(probe, CAR_CIRCLE_R, city.props);
        let dx = probe.x - c.x, dz = probe.z - c.z;
        if (dx !== 0 || dz !== 0 || propHit) hit = true;
        car.group.position.x += dx; car.group.position.z += dz;
      }
      for (const other of [...parked, ...traffic.map((t) => t.car)]) {
        if (other === car) continue;
        if (Math.abs(other.group.position.x - car.group.position.x) > 7 || Math.abs(other.group.position.z - car.group.position.z) > 7) continue;
        for (const c of carCircleCenters(car)) {
          const probe = new THREE.Vector3(c.x, 0, c.z);
          if (pushOutOfCar(probe, CAR_CIRCLE_R, other)) {
            hit = true;
            car.group.position.x += probe.x - c.x;
            car.group.position.z += probe.z - c.z;
          }
        }
      }
    }
    return hit;
  }

  function nearestCar(): Car | null {
    let best: Car | null = null;
    let bestD = 4.2;
    for (const c of parked) {
      const d = c.group.position.distanceTo(playerPos);
      if (d < bestD) { bestD = d; best = c; }
    }
    return best;
  }

  function toggleCar(): void {
    if (mode === 'foot') {
      const c = nearestCar();
      if (!c) { toast('附近没有可上的车，靠近一辆停着的车再试'); return; }
      currentCar = c;
      mode = 'drive';
      player.group.visible = false;
      toast('已上车：油门出发！');
    } else {
      const p = currentCar.group.position;
      const side = new THREE.Vector3(Math.cos(currentCar.heading), 0, -Math.sin(currentCar.heading));
      playerPos.copy(p).addScaledVector(side, -2.1);
      playerPos.y = groundY(playerPos.x, playerPos.z);
      resolveCollisions(playerPos, 0.45, playerColliders); // 含室内墙/家具
      resolvePropCollisions(playerPos, 0.45, city.props);
      currentCar.speed = 0;
      mode = 'foot';
      player.group.visible = true;
      toast('已下车');
    }
    setModeUI();
  }

  // ---------- 室内互动（柜台消费，用现有金钱系统） ----------
  function nearestInteract(): InteriorRoom | null {
    if (mode !== 'foot') return null;
    let best: InteriorRoom | null = null;
    let bestD = 2.4;
    for (const r of interiors.rooms) {
      const d = Math.hypot(playerPos.x - r.interactPos.x, playerPos.z - r.interactPos.z);
      if (d < bestD) { bestD = d; best = r; }
    }
    return best;
  }
  function doInteract(): boolean {
    const room = nearestInteract();
    if (!room || interactCd > 0) return false;
    const { def } = room;
    if (money < def.price) {
      toast(`钱不够：${def.item}要 $${def.price}，先去做任务赚钱`);
      interactCd = 1.2;
      return true;
    }
    money -= def.price;
    $('money').textContent = `$ ${money}`;
    interactCd = 1.6;
    room.staff.bubbleCd = 0;
    say(room.staff, def.thanks);
    if (def.id === 'cafe') {
      coffeeBoostT = 25;
      toast(`买了${def.item} -$${def.price}，提神！移速提升 25 秒`);
    } else if (def.id === 'hotel') {
      toast(`入住${def.name} -$${def.price}，休息好了`);
    } else {
      toast(`买了${def.item} -$${def.price}`);
    }
    return true;
  }
  // ---------- 统一交互：坐下/躺下/开门/开关灯/柜台消费/上车（右下按钮，取最近） ----------
  function setPose(next: 'stand' | 'sit' | 'lie', seat: Seat | null): void {
    pose = next;
    currentSeat = seat;
    if (seat) {
      playerPos.set(seat.pos.x, next === 'lie' ? seat.pos.y : seat.pos.y - 0.88, seat.pos.z);
      // 躺姿模型头朝本地 -Z，faceYaw 为头方向时需转 PI 对齐枕头端
      player.group.rotation.y = next === 'lie' ? seat.faceYaw - Math.PI : seat.faceYaw;
      player.group.position.copy(playerPos);
    } else {
      playerPos.y = groundY(playerPos.x, playerPos.z);
      player.group.position.copy(playerPos);
    }
    if (playerAnim) playerAnim.setPose(next, player.group.rotation.y);
    else { // 程序化回退人物：肢体摆姿
      player.legL.rotation.x = player.legR.rotation.x = next === 'sit' ? -1.42 : 0;
      player.armL.rotation.x = player.armR.rotation.x = next === 'sit' ? -0.55 : 0;
      player.group.rotation.x = next === 'lie' ? -Math.PI / 2 : 0;
    }
  }
  interface ActionCand { label: string; dist: number; run: () => void }
  function nearestAction(): ActionCand | null {
    if (mode !== 'foot') return null;
    if (pose !== 'stand') {
      return { label: pose === 'lie' ? '起来' : '站起', dist: 0, run: () => { setPose('stand', null); toast('站起来了'); } };
    }
    const cands: ActionCand[] = [];
    const room = nearestInteract();
    if (room) cands.push({
      label: room.def.actionLabel,
      dist: Math.hypot(playerPos.x - room.interactPos.x, playerPos.z - room.interactPos.z) * 0.8,
      run: () => { doInteract(); },
    });
    for (const seat of interiors.seats) {
      const d = Math.hypot(playerPos.x - seat.pos.x, playerPos.z - seat.pos.z);
      if (d < 1.7) cands.push({
        label: seat.label, dist: d,
        run: () => { setPose(seat.kind, seat); toast(seat.kind === 'lie' ? '躺下了，点「起来」起身' : '坐下了，移动或点「站起」起身'); },
      });
    }
    for (const r of interiors.rooms) {
      const dDoor = Math.hypot(playerPos.x - r.doorPos.x, playerPos.z - r.doorPos.z);
      if (dDoor < 2.7) cands.push({
        label: r.doorOpen ? '关门' : '开门', dist: dDoor * 0.85,
        run: () => { const open = interiors.toggleDoor(r); toast(open ? `打开${r.def.name}的门` : `关上${r.def.name}的门`); },
      });
      const dSwitch = Math.hypot(playerPos.x - r.switchPos.x, playerPos.z - r.switchPos.z);
      if (insideRoom === r && dSwitch < 1.9) cands.push({
        label: r.lightOn ? '关灯' : '开灯', dist: dSwitch * 0.55, // 开关小件优先，避免被旁边椅子抢
        run: () => { r.lightOn = !r.lightOn; toast(r.lightOn ? `${r.def.name}开灯` : `${r.def.name}关灯`); },
      });
    }
    const car = nearestCar();
    if (car) cands.push({ label: '上车', dist: car.group.position.distanceTo(playerPos) + 0.6, run: () => toggleCar() });
    cands.sort((a, b) => a.dist - b.dist);
    return cands[0] ?? null;
  }
  function actionButton(): void {
    if (mode === 'drive') { toggleCar(); return; }
    const act = nearestAction();
    if (act) act.run();
    else toast('附近没有可交互的东西：靠近店铺门/椅子/柜台/汽车试试');
  }

  // ---------- 输入：键盘 ----------
  window.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    keys.add(k);
    if (k === 'f') actionButton();
    if (k === 't') cycleTime();
    if (k === 'r') toggleRain();
    if (k === ' ') e.preventDefault();
  });
  window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));

  // ---------- 输入：虚拟摇杆 ----------
  const joyEl = $('joystick');
  const stickEl = $('stick');
  let joyPointer: number | null = null;
  function joyMove(e: PointerEvent): void {
    const r = joyEl.getBoundingClientRect();
    let dx = e.clientX - (r.left + r.width / 2);
    let dy = e.clientY - (r.top + r.height / 2);
    const len = Math.hypot(dx, dy);
    const max = r.width / 2 - 8;
    if (len > max) { dx = (dx / len) * max; dy = (dy / len) * max; }
    stickEl.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    joy.x = dx / max;
    joy.y = -dy / max;
    if (Math.hypot(joy.x, joy.y) < 0.12) { joy.x = 0; joy.y = 0; }
  }
  joyEl.addEventListener('pointerdown', (e) => { joyPointer = e.pointerId; joy.active = true; try { joyEl.setPointerCapture(e.pointerId); } catch { /* 合成事件无捕获 */ } joyMove(e); e.preventDefault(); });
  joyEl.addEventListener('pointermove', (e) => { if (e.pointerId === joyPointer) joyMove(e); });
  const joyEnd = (e: PointerEvent): void => {
    if (e.pointerId !== joyPointer) return;
    joyPointer = null; joy.active = false; joy.x = 0; joy.y = 0;
    stickEl.style.transform = 'translate(-50%,-50%)';
  };
  joyEl.addEventListener('pointerup', joyEnd);
  joyEl.addEventListener('pointercancel', joyEnd);

  // ---------- 输入：拖动转视角（画布任意位置，按钮/摇杆在其上层不冲突） ----------
  let camPointer: number | null = null;
  let camLast = { x: 0, y: 0 };
  canvas.addEventListener('pointerdown', (e) => {
    camPointer = e.pointerId;
    camLast = { x: e.clientX, y: e.clientY };
    try { canvas.setPointerCapture(e.pointerId); } catch { /* 合成事件无捕获 */ }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== camPointer) return;
    const dx = e.clientX - camLast.x;
    const dy = e.clientY - camLast.y;
    camLast = { x: e.clientX, y: e.clientY };
    camYaw -= dx * 0.0052;
    camPitch = Math.max(0.06, Math.min(1.15, camPitch + dy * 0.0042));
    lastDragAt = performance.now() / 1000;
  });
  const camEnd = (e: PointerEvent): void => { if (e.pointerId === camPointer) camPointer = null; };
  canvas.addEventListener('pointerup', camEnd);
  canvas.addEventListener('pointercancel', camEnd);
  canvas.addEventListener('wheel', (e) => {
    camDist = Math.max(4.5, Math.min(16, camDist + Math.sign(e.deltaY) * 1.2));
  }, { passive: true });

  // ---------- 输入：按钮 ----------
  function holdButton(id: string, on: (down: boolean) => void): void {
    const el = $(id);
    el.addEventListener('pointerdown', (e) => { on(true); e.preventDefault(); });
    el.addEventListener('pointerup', () => on(false));
    el.addEventListener('pointercancel', () => on(false));
    el.addEventListener('pointerleave', () => on(false));
  }
  let jumpQueued = false;
  holdButton('btn-jump', (d) => { if (d) jumpQueued = true; });
  holdButton('btn-gas', (d) => { pedals.gas = d; });
  holdButton('btn-brake', (d) => { pedals.brake = d; });
  $('btn-action').addEventListener('click', actionButton);
  $('btn-run').addEventListener('click', () => {
    runToggle = !runToggle;
    $('btn-run').classList.toggle('on', runToggle);
  });

  const timePresets = [10.5, 17.6, 21.8, 6.4];
  let timePresetIdx = 1;
  function timeLabel(): string {
    if (timeH >= 5 && timeH < 8) return '🌅 清晨';
    if (timeH >= 8 && timeH < 16.5) return '☀️ 白天';
    if (timeH >= 16.5 && timeH < 19.5) return '🌇 黄昏';
    return '🌙 夜晚';
  }
  function cycleTime(): void {
    timePresetIdx = (timePresetIdx + 1) % timePresets.length;
    timeH = timePresets[timePresetIdx];
    $('btn-time').textContent = timeLabel();
  }
  $('btn-time').addEventListener('click', cycleTime);

  function toggleRain(): void {
    raining = !raining;
    weatherTimer = 90 + rng() * 60;
    $('btn-rain').classList.toggle('on', raining);
    toast(raining ? '下雨了，路面变滑、反光增强' : '雨停了');
  }
  $('btn-rain').addEventListener('click', toggleRain);

  $('btn-quality').addEventListener('click', () => {
    quality = quality === 'auto' ? 'high' : quality === 'high' ? 'eco' : 'auto';
    $('btn-quality').textContent = quality === 'auto' ? '画质·自动' : quality === 'high' ? '画质·高' : '画质·省电';
    if (quality === 'high') { pixelRatioCap = Math.min(window.devicePixelRatio || 1, 1.75); sun.castShadow = true; }
    if (quality === 'eco') { pixelRatioCap = 1; sun.castShadow = false; setBloom(false); }
    renderer.setPixelRatio(pixelRatioCap);
  });

  function onResize(): void {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.fov = camera.aspect < 0.8 ? 72 : 60; // 竖屏加宽视野，绝不空白
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    composer.setSize(window.innerWidth, window.innerHeight);
    $('rotate-tip').classList.toggle('hidden', window.innerWidth >= window.innerHeight);
  }
  window.addEventListener('resize', onResize);
  onResize();

  // ---------- 昼夜 / 天气 ----------
  const skyDay = new THREE.Color(0x8fc3e8);
  const skySunset = new THREE.Color(0xf2a56b);
  const skyNight = new THREE.Color(0x0e1630); // 夜空深蓝紫，不纯黑
  const skyTmp = new THREE.Color();
  const focus = new THREE.Vector3();
  const tmpColorA = new THREE.Color(), tmpColorB = new THREE.Color(), tmpSunDir = new THREE.Vector3();
  let lastShadowKey = '';

  function updateEnvironment(dt: number): void {
    timeH = (timeH + dt / 75) % 24; // 75 秒走 1 小时，自动昼夜循环
    weatherTimer -= dt;
    if (weatherTimer <= 0) { // 动态天气：随机下雨/放晴
      raining = rng() < 0.42;
      weatherTimer = 80 + rng() * 70;
      $('btn-rain').classList.toggle('on', raining);
      toast(raining ? '天气变化：开始下雨' : '天气变化：雨停放晴');
    }
    wet += ((raining ? 1 : 0) - wet) * Math.min(1, dt * 0.5);

    const sunAngle = ((timeH - 6) / 12) * Math.PI;
    const elev = Math.sin(sunAngle); // -1..1
    const dayF = THREE.MathUtils.smoothstep(elev, -0.08, 0.35);
    const sunsetF = Math.max(0, 1 - Math.abs(elev) * 3.2) * (elev > -0.25 ? 1 : 0);
    const nightF = 1 - dayF;

    skyTmp.copy(skyNight).lerp(skyDay, dayF).lerp(skySunset, sunsetF * 0.55);
    if (raining) skyTmp.lerp(tmpColorA.set(0x5b6b7d), 0.45 * dayF + 0.15);
    (scene.background as THREE.Color).copy(skyTmp);
    skyUniforms.horizonColor.value.copy(skyTmp);
    skyUniforms.topColor.value.copy(skyTmp).lerp(tmpColorA.set(0x24365e), 0.3 + dayF * 0.45); // 夜空顶不纯黑，修黑洞
    skyDome.position.copy(camera.position);
    (scene.fog as THREE.FogExp2).color.copy(skyTmp).lerp(tmpColorA.set(0x2a1e4a), nightF * 0.38); // 夜雾带紫，霓虹更跳
    (scene.fog as THREE.FogExp2).density = THREE.MathUtils.lerp(0.0015, 0.0046, Math.max(wet, nightF * 0.5)); // 雨夜指数雾体积感

    focus.copy(mode === 'drive' ? currentCar.group.position : playerPos);
    const sunDir = tmpSunDir.set(Math.cos(sunAngle), Math.max(elev, -0.4), 0.45).normalize();
    // 阴影相机跟随玩家（吸附到 4m 网格减少抖动），范围受控
    const snapX = Math.round(focus.x / 4) * 4;
    const snapZ = Math.round(focus.z / 4) * 4;
    sun.position.set(snapX + sunDir.x * 170, Math.max(26, sunDir.y * 170), snapZ + sunDir.z * 170);
    sun.target.position.set(snapX, 0, snapZ);
    const shadowKey = `${snapX},${snapZ},${Math.round(timeH * 4)},${sun.castShadow}`;
    if (shadowKey !== lastShadowKey) { lastShadowKey = shadowKey; renderer.shadowMap.needsUpdate = true; }
    sun.intensity = 2.6 * dayF * (1 - wet * 0.45) + nightF * 0.22; // 夜里留一层冷月光勾轮廓
    if (nightF > 0.6) sun.color.set(0x8fb4e8); else sun.color.setHSL(0.1, 0.75 * sunsetF + 0.12, 0.72);
    hemi.intensity = (0.24 + 0.6 * dayF) * (1 - wet * 0.22); // 夜里环境光托底，远景楼不纯黑
    hemi.color.copy(skyTmp).lerp(tmpColorB.set(0xffffff), 0.35);
    hemi.groundColor.set(0x241e3d).lerp(tmpColorA.set(0x4a4038), dayF); // 夜里地面反紫蓝霓虹
    renderer.toneMappingExposure = 1.04 + dayF * 0.06 + nightF * wet * 0.05;
    // 环境反射随昼夜/湿地面变化：夜里压低室内感反射，雨天湿表面略增强
    (scene as unknown as { environmentIntensity: number }).environmentIntensity = 0.26 + dayF * 0.3 + wet * 0.1;

    for (const m of city.facadeMats) m.emissiveIntensity = 0.04 + nightF * 1.2;
    city.skylineMat.emissiveIntensity = 0.03 + nightF * 0.95;
    city.skylineMat.color.setScalar(0.34 + dayF * 0.34).lerp(tmpColorA.set(0x8fa3b8), 0.35);
    for (const m of city.signMats) m.emissiveIntensity = 0.38 + nightF * 1.25; // 克制：招牌文字/底色可读，不纯白死块
    city.shopMat.emissiveIntensity = 0.16 + nightF * 0.5; // 深色橱窗夜里微亮
    city.lampHeadMat.emissiveIntensity = 0.06 + nightF * 2.6;
    city.lampGlowMat.opacity = nightF * (0.55 + wet * 0.2);
    city.signGlowMat.opacity = 0.03 + nightF * (0.13 + wet * 0.09); // 辉光片模拟 Bloom（克制防白方块）
    city.neonTubeMat.color.setScalar(0.32 + nightF * 1.5);
    city.streakMat.opacity = Math.min(1, nightF * (0.42 + wet * 0.75) + wet * 0.1); // 湿地面霓虹倒影
    for (const l of neonLights) { l.visible = nightF > 0.04; l.intensity = nightF * (95 + wet * 70); } // 白天关逐像素光源
    starMat.opacity = nightF * 0.9;
    // 透明 overdraw 止血：白天整层隐藏辉光/倒影/星空，不参与绘制
    const glowOn = nightF > 0.04 || wet > 0.25;
    city.signGlowMat.visible = glowOn; city.streakMat.visible = glowOn;
    city.lampGlowMat.visible = nightF > 0.04;
    sample.signGlowMat.visible = glowOn; sample.streakMat.visible = glowOn;
    sample.lampGlowMat.visible = nightF > 0.04;
    sample.shopGlowMat.emissiveIntensity = 0.14 + nightF * 0.42;
    sharedHeadlightMat.emissiveIntensity = 0.25 + nightF * 2.6;
    sharedTaillightMat.emissiveIntensity = 0.35 + nightF * 1.6;
    headlight.intensity = (nightF > 0.25 || raining) && mode === 'drive' ? 260 : 0;
    beamMat.opacity = mode === 'drive' ? Math.max(0, nightF - 0.15) * 0.16 + wet * 0.04 : 0;
    headBeam.visible = beamMat.opacity > 0.01;

    // 湿地面 PBR：粗糙度遮罩图（水渍低值）× 标量随雨整体下降 + 环境反射增强
    city.roadMat.roughness = THREE.MathUtils.lerp(1, 0.42, wet);
    city.roadMat.envMapIntensity = THREE.MathUtils.lerp(0.85, 2.3, wet);
    city.sidewalkMat.roughness = THREE.MathUtils.lerp(1, 0.55, wet);
    city.sidewalkMat.envMapIntensity = THREE.MathUtils.lerp(0.5, 1.5, wet);
    city.zebraMat.roughness = THREE.MathUtils.lerp(1, 0.5, wet);
    city.zebraMat.envMapIntensity = THREE.MathUtils.lerp(0.8, 1.9, wet);
    city.groundMat.roughness = THREE.MathUtils.lerp(1, 0.55, wet);
    city.puddleMat.opacity = 0.05 + wet * 0.6; // 晴天微残留、雨天连片镜面
    sample.glassMat.emissiveIntensity = 0.04 + nightF * 0.95;
    sample.lampGlowMat.opacity = nightF * (0.55 + wet * 0.18);
    sample.signGlowMat.opacity = 0.04 + nightF * (0.16 + wet * 0.1);
    sample.streakMat.opacity = Math.min(1, nightF * (0.48 + wet * 0.8) + wet * 0.1);
    sample.neonTubeMat.color.setScalar(0.32 + nightF * 1.6);
    sample.globeMat.emissiveIntensity = 0.3 + nightF * 2.3; // 复古球灯/壁灯夜里亮起
    sample.roadMat.roughness = THREE.MathUtils.lerp(1, 0.4, wet);
    sample.roadMat.envMapIntensity = THREE.MathUtils.lerp(0.85, 2.4, wet);
    sample.paveMat.roughness = THREE.MathUtils.lerp(1, 0.58, wet);
    sample.paveMat.envMapIntensity = THREE.MathUtils.lerp(0.5, 1.6, wet);

    // 信号灯：12 秒周期，南北/东西交替（黄灯过渡）
    const phase = elapsed % 12;
    const setLights = (mats: THREE.MeshStandardMaterial[], state: number) => {
      mats.forEach((m, i) => { m.emissiveIntensity = i === state ? 2.8 : 0.08; });
    };

    if (phase < 5) { setLights(city.trafficMats.ns, 2); setLights(city.trafficMats.ew, 0); city.setTrafficGlow(2, 0, nightF * (0.6 + wet * 0.4)); }
    else if (phase < 6) { setLights(city.trafficMats.ns, 1); setLights(city.trafficMats.ew, 0); city.setTrafficGlow(1, 0, nightF * (0.6 + wet * 0.4)); }
    else if (phase < 11) { setLights(city.trafficMats.ns, 0); setLights(city.trafficMats.ew, 2); city.setTrafficGlow(0, 2, nightF * (0.6 + wet * 0.4)); }
    else { setLights(city.trafficMats.ns, 0); setLights(city.trafficMats.ew, 1); city.setTrafficGlow(0, 1, nightF * (0.6 + wet * 0.4)); }

    for (const r of interiors.rooms) r.light.visible = !!insideRoom || playerPos.distanceTo(r.doorPos) < 26;
    rain.visible = raining && !insideRoom; // 室内不下雨
    if (raining) {
      rain.position.set(camera.position.x, 0, camera.position.z);
      const arr = rainGeo.attributes.position.array as Float32Array;
      for (let i = 0; i < RAIN_N; i++) {
        arr[i * 3 + 1] -= dt * 26;
        arr[i * 3] += dt * 3.2;
        if (arr[i * 3 + 1] < 0) { arr[i * 3 + 1] = 42; arr[i * 3] = (rainRng() - 0.5) * 80; arr[i * 3 + 2] = (rainRng() - 0.5) * 80; }
      }
      rainGeo.attributes.position.needsUpdate = true;
    }
  }

  // ---------- 小地图 ----------
  const mini = ($('minimap') as HTMLCanvasElement).getContext('2d')!;
  function drawMinimap(t: number): void {
    const S = 132, scale = S / 620; // 扩图：小地图视野 430→620m 仍可读
    const px = (x: number) => S / 2 + (x - focus.x) * scale;
    const pz = (z: number) => S / 2 + (z - focus.z) * scale;
    mini.clearRect(0, 0, S, S);
    mini.fillStyle = 'rgba(16,22,36,0.9)';
    mini.fillRect(0, 0, S, S);
    mini.strokeStyle = 'rgba(148,163,184,0.75)';
    mini.lineWidth = 3;
    for (const l of ROAD_LINES) {
      mini.beginPath(); mini.moveTo(px(l), 0); mini.lineTo(px(l), S); mini.stroke();
      mini.beginPath(); mini.moveTo(0, pz(l)); mini.lineTo(S, pz(l)); mini.stroke();
    }
    mini.fillStyle = '#f8fafc';
    for (const c of parked) { mini.beginPath(); mini.arc(px(c.group.position.x), pz(c.group.position.z), 2.4, 0, 7); mini.fill(); }
    for (const r of interiors.rooms) { // 可进入店铺标记
      mini.fillStyle = r.def.color;
      mini.beginPath(); mini.arc(px(r.doorPos.x), pz(r.doorPos.z), 3.4, 0, 7); mini.fill();
    }
    if (Math.floor(t * 2) % 2 === 0) {
      mini.fillStyle = '#facc15';
      mini.beginPath(); mini.arc(px(missionPos.x), pz(missionPos.z), 5, 0, 7); mini.fill();
    }
    // 玩家箭头
    mini.save();
    mini.translate(S / 2, S / 2);
    mini.rotate(-camYaw + Math.PI);
    mini.fillStyle = '#38bdf8';
    mini.beginPath(); mini.moveTo(0, -8); mini.lineTo(5.5, 6); mini.lineTo(-5.5, 6); mini.closePath(); mini.fill();
    mini.restore();
  }

  // ---------- NPC 行为树（本地行为 AI，无大模型） ----------
  // 信号灯状态与 updateEnvironment 同步：12 秒周期，南北绿 0-5 / 黄 5-6 / 东西绿 6-11 / 黄 11-12
  const lightState = (axis: 'ns' | 'ew'): 'green' | 'yellow' | 'red' => {
    const phase = elapsed % 12;
    if (axis === 'ns') return phase < 5 ? 'green' : phase < 6 ? 'yellow' : 'red';
    return phase >= 6 && phase < 11 ? 'green' : phase >= 11 ? 'yellow' : 'red';
  };

  // 头顶气泡池（HTML 投影，最多同时 3 个，不遮挡控件）
  interface Bubble { el: HTMLDivElement; npc: { pos: THREE.Vector3; bubbleCd: number } | null; until: number }
  const bubbles: Bubble[] = [];
  for (let i = 0; i < 3; i++) {
    const el = document.createElement('div');
    el.className = 'npc-bubble hidden';
    $('app').appendChild(el);
    bubbles.push({ el, npc: null, until: 0 });
  }
  function say(npc: { pos: THREE.Vector3; bubbleCd: number }, text: string): void {
    if (npc.bubbleCd > 0) return;
    const b = bubbles.find((x) => !x.npc) ?? bubbles[0];
    b.npc = npc;
    b.until = elapsed + 2.4;
    b.el.textContent = text;
    b.el.classList.remove('hidden');
    npc.bubbleCd = 7 + rng() * 5; // 防刷屏
  }
  const REACT_LINES = ['哇，车不错！', '你好呀！', '小心点！', '这条街真热闹', '借过借过～'];
  const FLEE_LINES = ['小心点！', '哎哎哎！', '看路啊！'];

  interface NpcCtx { npc: Npc; threat: Car | null; playerDist: number }
  const carForward = (car: Car): THREE.Vector3 => new THREE.Vector3(-Math.sin(car.heading), 0, -Math.cos(car.heading));
  function findThreat(npc: Npc): Car | null {
    const cars: Car[] = traffic.map((t) => t.car);
    if (mode === 'drive') cars.push(currentCar);
    for (const car of cars) {
      if (Math.abs(car.speed) < 5) continue;
      const to = npc.pos.clone().sub(car.group.position); to.y = 0;
      const dist = to.length();
      if (dist > 12 || dist < 0.01) continue;
      const fwd = carForward(car).multiplyScalar(Math.sign(car.speed));
      const along = fwd.dot(to) ;
      const lat = Math.abs(fwd.x * to.z - fwd.z * to.x);
      if (along > 1 && along < 12 && lat < 2.3) return car; // 车正朝 NPC 开来
    }
    return null;
  }
  const atCrossing = (npc: Npc): boolean => {
    const cur = npc.waypoints[(npc.wp + npc.waypoints.length - 1) % npc.waypoints.length];
    return !!cur.crossNs && npc.pos.distanceTo(cur.pos) < 1.1;
  };
  // 行人行为树：躲车 > 过街等灯 > 避让 > 巡逻/闲逛 > 反应气泡
  const npcTree: BtNode<NpcCtx> = new Selector('行人', [
    new Sequence('躲车', [
      new Condition('车辆快速接近', (c) => !!c.threat),
      new Action('横向跑开', (c) => {
        const car = c.threat!;
        const fwd = carForward(car);
        const side = new THREE.Vector3(fwd.z, 0, -fwd.x);
        const rel = c.npc.pos.clone().sub(car.group.position);
        if (side.dot(rel) < 0) side.negate();
        c.npc.vel.copy(side).multiplyScalar(3.4);
        c.npc.state = 'flee'; c.npc.speedF = 1.9;
        say(c.npc, FLEE_LINES[c.npc.lineIdx % FLEE_LINES.length]);
        return 'running';
      }),
    ]),
    new Sequence('过街等灯', [
      new Condition('在斑马线且南北向车流未停', (c) => atCrossing(c.npc) && lightState('ns') !== 'red'),
      new Action('路边等待', (c) => {
        c.npc.vel.set(0, 0, 0);
        c.npc.state = 'wait-cross'; c.npc.speedF = 0;
        c.npc.heading = Math.atan2(-Math.sign(c.npc.pos.x), 0); // 面朝马路
        if (rng() < 0.01) say(c.npc, '等绿灯…');
        return 'running';
      }),
    ]),
    new Sequence('避让', [
      new Condition('身边拥挤', (c) => c.playerDist < 1.5 || (c.playerDist < 45 && npcs.some((o) => o !== c.npc && o.pos.distanceTo(c.npc.pos) < 1.1))),
      new Action('侧步让开', (c) => {
        const away = c.npc.pos.clone().sub(playerPos); away.y = 0;
        if (away.lengthSq() < 0.01) away.set(1, 0, 0);
        away.normalize();
        c.npc.vel.copy(away).multiplyScalar(1.7);
        c.npc.state = 'avoid'; c.npc.speedF = 1.2;
        return 'running';
      }),
    ]),
    new Sequence('巡逻闲逛', [
      new Condition('玩家不在近处', (c) => c.playerDist >= 2.4 || c.npc.reactCd > 0),
      new Action('巡逻/停留', (c, dt) => {
        const npc = c.npc;
        if (npc.idleT > 0) { // 闲逛停留：站着东张西望
          npc.idleT -= dt;
          npc.vel.set(0, 0, 0);
          npc.state = 'idle'; npc.speedF = 0;
          npc.heading += Math.sin(elapsed * 0.7 + npc.lineIdx) * dt * 0.35;
          return 'running';
        }
        const target = npc.waypoints[npc.wp].pos;
        const to = target.clone().sub(npc.pos); to.y = 0;
        const d = to.length();
        if (d < 0.7) {
          npc.wp = (npc.wp + 1) % npc.waypoints.length;
          if (rng() < 0.22) npc.idleT = 1.5 + rng() * 2.5;
          npc.vel.set(0, 0, 0); npc.speedF = 0; npc.state = 'patrol';
          return 'running';
        }
        to.normalize();
        npc.vel.copy(to).multiplyScalar(npc.speed);
        npc.state = atCrossing(npc) ? 'crossing' : 'patrol';
        npc.speedF = 0.95;
        return 'running';
      }),
    ]),
    new Sequence('反应气泡', [
      new Condition('玩家靠近', (c) => c.playerDist < 2.4 && c.npc.reactCd <= 0),
      new Action('停下打招呼', (c) => {
        const npc = c.npc;
        npc.vel.set(0, 0, 0);
        npc.state = 'react'; npc.speedF = 0;
        npc.heading = Math.atan2(playerPos.x - npc.pos.x, playerPos.z - npc.pos.z);
        say(npc, REACT_LINES[npc.lineIdx++ % REACT_LINES.length]);
        npc.reactCd = 9;
        return 'running';
      }),
    ]),
  ]);

  interface TrafficCtx { t: Traffic; leaderGap: number; leaderSpeed: number; redDist: number; obstacleGap: number }
  const trafficCtx = (t: Traffic): TrafficCtx => {
    const p = t.car.group.position;
    const alongOf = (x: number, z: number) => (t.axis === 'z' ? (z - p.z) * t.dir : (x - p.x) * t.dir);
    const latOf = (x: number, z: number) => (t.axis === 'z' ? Math.abs(x - p.x) : Math.abs(z - p.z));
    let leaderGap = Infinity, leaderSpeed = Infinity;
    for (const o of traffic) {
      if (o === t || o.axis !== t.axis || o.dir !== t.dir || Math.abs(o.lane - t.lane) > 1) continue;
      const gap = alongOf(o.car.group.position.x, o.car.group.position.z);
      if (gap > 0 && gap < leaderGap) { leaderGap = gap; leaderSpeed = o.car.speed; }
    }
    // 红灯：中央 3x3 路口，停车线在路口前 10.5m
    let redDist = Infinity;
    const light = lightState(t.axis === 'z' ? 'ns' : 'ew');
    if (light !== 'green') {
      for (const line of [-60, 0, 60]) {
        const stopAlong = t.axis === 'z' ? (line - t.dir * 10.5 - p.z) * t.dir : (line - t.dir * 10.5 - p.x) * t.dir;
        if (stopAlong > 0.3 && stopAlong < redDist) redDist = stopAlong;
      }
    }
    // 障碍：玩家（步行/驾驶）或行人在车道前方
    let obstacleGap = Infinity;
    const obs: Array<{ x: number; z: number }> = [{ x: playerPos.x, z: playerPos.z }];
    for (const n of npcs) if (n.pos.distanceTo(p) < 20) obs.push({ x: n.pos.x, z: n.pos.z });
    for (const o of obs) {
      const gap = alongOf(o.x, o.z);
      if (gap > 0 && gap < obstacleGap && latOf(o.x, o.z) < 2.5) obstacleGap = gap;
    }
    return { t, leaderGap, leaderSpeed, redDist, obstacleGap };
  };
  const followDesired = (c: TrafficCtx): number =>
    c.leaderGap === Infinity ? Infinity : Math.min(c.t.cruise, c.leaderSpeed * THREE.MathUtils.clamp((c.leaderGap - 6.5) / 7, 0, 1));
  // 交通车行为树：红灯停 > 跟车 > 避让 > 巡航
  const trafficTree: BtNode<TrafficCtx> = new Selector('交通车', [
    new Sequence('红灯停', [
      new Condition('前方红/黄灯', (c) => c.redDist < 20),
      new Action('减速停到线前', (c) => {
        c.t.desired = Math.min(c.t.cruise * THREE.MathUtils.clamp((c.redDist - 0.8) / 13, 0, 1), followDesired(c));
        c.t.state = 'red-light';
        return 'running';
      }),
    ]),
    new Sequence('跟车', [
      new Condition('前车接近', (c) => c.leaderGap < 16),
      new Action('保持车距', (c) => { c.t.desired = followDesired(c); c.t.state = 'follow'; return 'running'; }),
    ]),
    new Sequence('避让', [
      new Condition('前方有人/玩家车', (c) => c.obstacleGap < 14),
      new Action('减速避让', (c) => {
        c.t.desired = c.t.cruise * THREE.MathUtils.clamp((c.obstacleGap - 4.5) / 9, 0, 1);
        c.t.state = 'avoid';
        return 'running';
      }),
    ]),
    new Action('巡航', (c) => { c.t.desired = c.t.cruise; c.t.state = 'cruise'; return 'running'; }),
  ]);

  // ---------- 主循环 ----------
  const clock = new THREE.Clock();
  let elapsed = 0;
  let fpsEma = 60;
  let adaptTimer = 0;
  let hudTimer = 0;
  let firstFrame = true;
  let frameCount = 0;
  const tmpV = new THREE.Vector3();

  let lastMissionDist = 0;
  function update(dt: number): void {
    elapsed += dt;

    // 自适应降分辨率/关阴影（仅自动画质）
    adaptTimer += dt;
    if (quality === 'auto' && adaptTimer > 2.5 && elapsed > 4) {
      adaptTimer = 0;
      if (fpsEma < 40 && pixelRatioCap > 1.01) {
        pixelRatioCap = Math.max(1, pixelRatioCap - 0.25);
        renderer.setPixelRatio(pixelRatioCap);
        console.info('[NEON CITY] adaptive pixelRatio ->', pixelRatioCap.toFixed(2), 'fps', fpsEma.toFixed(0));
      } else if (fpsEma > 57 && pixelRatioCap < Math.min(window.devicePixelRatio || 1, 1.5)) {
        pixelRatioCap = Math.min(1.5, pixelRatioCap + 0.25);
        renderer.setPixelRatio(pixelRatioCap);
        console.info('[NEON CITY] adaptive pixelRatio ->', pixelRatioCap.toFixed(2), 'fps', fpsEma.toFixed(0));
      } else if (fpsEma < 28 && sun.castShadow) {
        sun.castShadow = false;
        console.info('[NEON CITY] adaptive: shadows off, fps', fpsEma.toFixed(0));
      }
      // Bloom 自动降级：帧率不足关、充足且夜晚开（强制开关优先）
      if (bloomForced === null) {
        if (bloomOn && fpsEma < 42) { setBloom(false); console.info('[NEON CITY] bloom auto off, fps', fpsEma.toFixed(0)); }
        else if (!bloomOn && fpsEma > 55) setBloom(true);
      }
    }

    // 输入向量（键盘 + 摇杆）
    let ix = joy.x, iy = joy.y;
    if (keys.has('a') || keys.has('arrowleft')) ix -= 1;
    if (keys.has('d') || keys.has('arrowright')) ix += 1;
    if (keys.has('w') || keys.has('arrowup')) iy += 1;
    if (keys.has('s') || keys.has('arrowdown')) iy -= 1;
    const inputLen = Math.min(1, Math.hypot(ix, iy));
    if (inputLen > 0.01) { const n = Math.hypot(ix, iy); ix = (ix / n) * inputLen; iy = (iy / n) * inputLen; }

    const running = runToggle || keys.has('shift');
    const fwd = tmpV.set(-Math.sin(camYaw), 0, -Math.cos(camYaw)).clone();
    const right = new THREE.Vector3(Math.cos(camYaw), 0, -Math.sin(camYaw));

    interactCd = Math.max(0, interactCd - dt);
    coffeeBoostT = Math.max(0, coffeeBoostT - dt);
    if (mode === 'foot') {
      if (pose !== 'stand' && inputLen > 0.25) setPose('stand', null); // 移动输入自动站起
      const speed = pose !== 'stand' ? 0 : (running ? 7.4 : 4.1) * (coffeeBoostT > 0 ? 1.35 : 1) * inputLen;
      const move = fwd.multiplyScalar(iy).addScaledVector(right, ix);
      if (move.lengthSq() > 0.0001) {
        move.normalize();
        playerPos.addScaledVector(move, speed * dt);
        const targetYaw = Math.atan2(move.x, move.z);
        let dy = targetYaw - player.group.rotation.y;
        while (dy > Math.PI) dy -= Math.PI * 2;
        while (dy < -Math.PI) dy += Math.PI * 2;
        player.group.rotation.y += dy * Math.min(1, dt * 12);
      }
      if (pose === 'stand') {
        resolveCollisions(playerPos, 0.45, playerColliders); // 含室内墙/家具/关着的门
        resolvePropCollisions(playerPos, 0.45, city.props); // 不穿树/路灯/长椅/消防栓等
        for (const c of [...parked, ...traffic.map((t) => t.car)]) pushOutOfCar(playerPos, 0.38, c);
      }
      const gy = groundY(playerPos.x, playerPos.z);
      if (pose !== 'stand') { vy = 0; grounded = true; jumpQueued = false; }
      else {
        if ((jumpQueued || keys.has(' ')) && grounded) { vy = 5.6; grounded = false; }
        jumpQueued = false;
        vy -= 15.5 * dt;
        playerPos.y += vy * dt;
        if (playerPos.y <= gy) { playerPos.y = gy; vy = 0; grounded = true; }
      }
      player.group.position.copy(playerPos);
      if (playerAnim) playerAnim.update(dt, inputLen * (running ? 1.9 : 1), grounded);
      else animatePerson(player, dt, inputLen * (running ? 1.9 : 1));
      if (running) camDist += (9 - camDist) * Math.min(1, dt * 2); // 步行不抢用户/截图设定的机位距离
    } else {
      // ---- 驾驶 ----
      const car = currentCar;
      const throttle = (pedals.gas || keys.has('w') ? 1 : 0) + Math.max(0, joy.y);
      const brake = (pedals.brake || keys.has('s') ? 1 : 0) + Math.max(0, -joy.y);
      const steerIn = THREE.MathUtils.clamp((keys.has('a') ? -1 : 0) + (keys.has('d') ? 1 : 0) + joy.x, -1, 1);
      car.steer += (steerIn - car.steer) * Math.min(1, dt * 7);
      const grip = 1 - wet * 0.35;
      if (throttle > 0) car.speed += 13.5 * throttle * grip * dt * (car.speed < 0 ? 2.2 : 1);
      if (brake > 0) car.speed -= (car.speed > 0.6 ? 24 : 8.5) * brake * grip * dt;
      car.speed -= car.speed * 0.55 * dt; // 滚动阻力/风阻
      if (keys.has(' ')) car.speed -= car.speed * 3.2 * dt; // 手刹
      car.speed = THREE.MathUtils.clamp(car.speed, -11, 41);
      if (Math.abs(car.speed) < 0.04 && throttle === 0 && brake === 0) car.speed = 0;
      const turnRate = car.steer * 1.55 * grip * THREE.MathUtils.clamp(car.speed / 9, -1, 1);
      car.heading -= turnRate * dt;
      const f = new THREE.Vector3(-Math.sin(car.heading), 0, -Math.cos(car.heading));
      const before = car.group.position.clone();
      car.group.position.addScaledVector(f, car.speed * dt);
      const crashed = resolveCarCollisions(car); // 楼宇/道具/停放与交通车，两圆车身
      if (crashed && Math.abs(car.speed) > 3
        && car.group.position.distanceTo(before) < Math.abs(car.speed * dt) * 0.6) {
        car.speed *= 0.35; // 撞上减速
        toast('撞上了！');
      }
      // 车身贴合地面高度（人行道/样板街路面不陷轮）
      const carGroundY = groundY(car.group.position.x, car.group.position.z);
      car.group.position.y += (carGroundY - car.group.position.y) * Math.min(1, dt * 8);
      car.group.rotation.y = car.heading;
      // 悬挂反馈：加速抬头/刹车点头/转弯侧倾
      const accel = dt > 0 ? (car.speed - car.prevSpeed) / dt : 0;
      car.prevSpeed = car.speed;
      const targetPitch = THREE.MathUtils.clamp(accel * 0.0055, -0.055, 0.06);
      const targetRoll = THREE.MathUtils.clamp(car.steer * car.speed * 0.0021, -0.06, 0.06);
      car.pitch += (targetPitch - car.pitch) * Math.min(1, dt * 6);
      car.roll += (targetRoll - car.roll) * Math.min(1, dt * 6);
      car.group.rotation.x = car.pitch;
      car.group.rotation.z = car.roll;
      spinWheels(car, dt);
      car.taillightMat.emissiveIntensity = brake > 0 ? 3.2 : 0.35 + (1 - THREE.MathUtils.smoothstep(Math.sin(((timeH - 6) / 12) * Math.PI), -0.08, 0.35)) * 1.6;
      playerPos.copy(car.group.position);
      $('speed').textContent = String(Math.round(Math.abs(car.speed) * 3.6));
      camDist += (11.5 - camDist) * Math.min(1, dt * 2);
      // 车头灯跟随
      headlight.position.copy(car.group.position).addScaledVector(f, 2.2).setY(0.85);
      headlight.target.position.copy(car.group.position).addScaledVector(f, 30).setY(0.2);
      headBeam.position.copy(car.group.position).addScaledVector(f, 10.2).setY(0.72);
      headBeam.rotation.set(0, car.heading, 0);
      headBeam.rotateX(-Math.PI / 2 + 0.045);
      // 行驶时镜头缓慢回正到车后（拖动后 2.5 秒内不抢）
      if (Math.abs(car.speed) > 6 && performance.now() / 1000 - lastDragAt > 2.5) {
        let dy = car.heading - camYaw;
        while (dy > Math.PI) dy -= Math.PI * 2;
        while (dy < -Math.PI) dy += Math.PI * 2;
        camYaw += dy * Math.min(1, dt * 1.6);
      }
    }

    // 车辆距离裁剪（LOD）：远车不渲染，压三角面/Draw Calls
    for (const c of parked) {
      if (c !== currentCar) c.group.visible = c.group.position.distanceTo(camera.position) < 52; // 停放车 LOD 收紧守预算
    }

    // ---- NPC 行人（行为树） ----
    for (let npcIdx = 0; npcIdx < npcs.length; npcIdx++) {
      const npc = npcs[npcIdx];
      const distCam = npc.pos.distanceTo(camera.position);
      npc.person.group.visible = distCam < 34; // LOD：远处 NPC 不渲染（48 人守性能）
      if (distCam > 130) continue; // 距离裁剪更新
      // 远处降频更新（行为树每 3 帧 tick 一次，dt 放大补偿），近处每帧
      let stepDt = dt;
      if (distCam > 60) {
        npc.tickSkip++;
        if (npc.tickSkip % 3 !== 0) continue;
        stepDt = dt * 3;
      }
      npc.reactCd = Math.max(0, npc.reactCd - stepDt);
      npc.bubbleCd = Math.max(0, npc.bubbleCd - stepDt);
      npc.stateT += stepDt;
      const ctx: NpcCtx = { npc, threat: findThreat(npc), playerDist: npc.pos.distanceTo(playerPos) };
      npcTree.tick(ctx, stepDt);
      npc.pos.addScaledVector(npc.vel, stepDt);
      resolveCollisions(npc.pos, 0.4, camColliders); // NPC 不穿楼/室内墙
      resolvePropCollisions(npc.pos, 0.4, city.props); // NPC 不穿树/路灯/垃圾桶等
      for (const c of parked) pushOutOfCar(npc.pos, 0.38, c);
      npc.pos.y = groundY(npc.pos.x, npc.pos.z);
      npc.person.group.position.copy(npc.pos);
      if (npc.vel.lengthSq() > 0.01) {
        const targetYaw = Math.atan2(npc.vel.x, npc.vel.z);
        let dy = targetYaw - npc.heading;
        while (dy > Math.PI) dy -= Math.PI * 2;
        while (dy < -Math.PI) dy += Math.PI * 2;
        npc.heading += dy * Math.min(1, stepDt * 8);
      }
      npc.person.group.rotation.y = npc.heading;
      const npcAnim = npcAnims.get(npcIdx);
      if (npcAnim) { if (distCam < 60) npcAnim.update(stepDt, npc.speedF); } // LOD：远处停更骨骼动画
      else {
        const detailed = distCam < 24; // 程序化 NPC 远处只留躯干+头，省 Draw Calls/三角面
        npc.person.armL.visible = npc.person.armR.visible = detailed;
        npc.person.legL.visible = npc.person.legR.visible = detailed;
        if (distCam < 38) animatePerson(npc.person, stepDt, npc.speedF);
      }
    }
    // 气泡投影到 NPC 头顶
    for (const b of bubbles) {
      if (!b.npc) continue;
      if (elapsed > b.until) { b.npc = null; b.el.classList.add('hidden'); continue; }
      const v = tmpV.copy(b.npc.pos); v.y += 2.15; v.project(camera);
      if (v.z > 1 || v.x < -1.05 || v.x > 1.05 || v.y < -1.05 || v.y > 1.05) { b.el.classList.add('hidden'); continue; }
      b.el.classList.remove('hidden');
      b.el.style.left = `${(v.x * 0.5 + 0.5) * window.innerWidth}px`;
      b.el.style.top = `${(-v.y * 0.5 + 0.5) * window.innerHeight}px`;
    }

    // ---- 交通车（行为树：红灯停 > 跟车 > 避让 > 巡航） ----
    for (const t of traffic) {
      const p = t.car.group.position;
      trafficTree.tick(trafficCtx(t), dt);
      // 加速度受限地趋近目标速度（刹车比加速快）
      const dv = t.desired - t.car.speed;
      t.car.speed += THREE.MathUtils.clamp(dv, -9 * dt, 4.5 * dt);
      if (t.car.speed < 0.02 && t.desired < 0.02) t.car.speed = 0;
      if (t.axis === 'z') p.z += t.dir * t.car.speed * dt;
      else p.x += t.dir * t.car.speed * dt;
      p.y = groundY(p.x, p.z);
      if (Math.abs(t.axis === 'z' ? p.z : p.x) > WORLD_R + 12) {
        if (t.axis === 'z') p.z = -(WORLD_R + 12) * t.dir; else p.x = -(WORLD_R + 12) * t.dir;
      }
      t.car.group.visible = p.distanceTo(camera.position) < 50; // 距离裁剪
      t.car.detail.visible = p.distanceTo(camera.position) < 50;
      spinWheels(t.car, dt);
    }

    // ---- 任务 ----
    ring.rotation.z += dt * 1.4;
    marker.position.y = Math.sin(elapsed * 2.2) * 0.18;
    const missionDist = Math.hypot(missionPos.x - playerPos.x, missionPos.z - playerPos.z);
    lastMissionDist = missionDist;
    if (missionDist < (mode === 'drive' ? 4.2 : 2.8)) {
      money += missionReward;
      missionCount++;
      toast(`任务完成 +$${missionReward}（已完成 ${missionCount} 个）`);
      $('money').textContent = `$ ${money}`;
      nextMission();
    }

    // ---- 室内状态：进出提示 / 店员招呼 / 门口提示 ----
    const nowRoom = mode === 'foot' ? interiors.roomAt(playerPos.x, playerPos.z) : null;
    if (nowRoom !== insideRoom) {
      if (nowRoom) toast(`进入${nowRoom.def.name}，到柜台点「${nowRoom.def.actionLabel}」`);
      else if (insideRoom) toast(`离开${insideRoom.def.name}`);
      insideRoom = nowRoom;
    }
    if (insideRoom) {
      const dStaff = Math.hypot(playerPos.x - insideRoom.staff.pos.x, playerPos.z - insideRoom.staff.pos.z);
      if (dStaff < 4.2) say(insideRoom.staff, insideRoom.def.greet);
      camDist += (Math.min(camDist, 5.0) - camDist) * Math.min(1, dt * 3); // 室内收近镜头防穿墙
      camPitch = Math.min(camPitch, 0.62);
    } else if (mode === 'foot') {
      for (const r of interiors.rooms) {
        const d = Math.hypot(playerPos.x - r.doorPos.x, playerPos.z - r.doorPos.z);
        if (d < 3.6 && lastDoorHint !== r.def.id) {
          lastDoorHint = r.def.id;
          toast(r.doorOpen ? `${r.def.name} · 营业中，走进去看看` : `${r.def.name} · 营业中，点「开门」进去`);
        } else if (d > 7 && lastDoorHint === r.def.id) lastDoorHint = '';
      }
    }
    interiors.update(dt, playerPos, mode === 'drive', elapsed);

    updateEnvironment(dt);

    // ---- 相机 ----
    focus.copy(mode === 'drive' ? currentCar.group.position : playerPos);
    const target = focus.clone().add(new THREE.Vector3(0, mode === 'drive' ? 1.7 : pose === 'lie' ? 0.35 : pose === 'sit' ? 1.25 : 1.55, 0)); // 坐/躺镜头焦点下移
    const camPos = new THREE.Vector3(
      target.x + Math.sin(camYaw) * Math.cos(camPitch) * camDist,
      target.y + Math.sin(camPitch) * camDist,
      target.z + Math.cos(camYaw) * Math.cos(camPitch) * camDist,
    );
    camPos.y = Math.max(camPos.y, 0.85);
    // 相机防穿楼：24 步密采样 + 0.55m 球体半径，撞楼把相机拉到墙前
    const camInside = (x: number, y: number, z: number): boolean => y <= 32
      && (city.colliders.some((b) => x > b.minX - 0.55 && x < b.maxX + 0.55 && z > b.minZ - 0.55 && z < b.maxZ + 0.55)
        // 室内墙扩张小一点：玩家贴墙时镜头不被误判拉到脸前
        || interiors.wallColliders.some((b) => x > b.minX - 0.18 && x < b.maxX + 0.18 && z > b.minZ - 0.18 && z < b.maxZ + 0.18));
    for (let i = 1; i <= 24; i++) {
      const t = i / 24;
      const sx = target.x + (camPos.x - target.x) * t;
      const sz = target.z + (camPos.z - target.z) * t;
      const sy = target.y + (camPos.y - target.y) * t;
      if (camInside(sx, sy, sz)) {
        const pull = Math.max(0.16, (i - 1) / 24);
        camPos.lerpVectors(target, camPos, pull);
        camPos.y = Math.max(camPos.y, 0.95);
        break;
      }
    }
    camera.position.lerp(camPos, firstFrame ? 1 : Math.min(1, dt * 7));
    // 平滑滞后复检：最终相机位若仍在楼内，沿视线拉回墙外（不穿墙看室内）
    if (camInside(camera.position.x, camera.position.y, camera.position.z)) {
      for (let i = 24; i >= 4; i--) {
        const t = i / 24;
        const px = target.x + (camera.position.x - target.x) * t;
        const py = target.y + (camera.position.y - target.y) * t;
        const pz = target.z + (camera.position.z - target.z) * t;
        if (!camInside(px, py, pz)) { camera.position.set(px, Math.max(py, 0.95), pz); break; }
      }
    }
    camera.position.y = Math.max(camera.position.y, 0.8); // 不穿地
    camera.lookAt(target);
    if (window.innerWidth < 760) camera.setViewOffset(window.innerWidth, window.innerHeight, -window.innerWidth * 0.06, 0, window.innerWidth, window.innerHeight);
    else camera.clearViewOffset(); // 主体左移避开右侧跑/跳/上车按钮组
    stars.position.copy(camera.position);

    // HUD 低频刷新
    hudTimer += dt;
    if (hudTimer > 0.16) {
      hudTimer = 0;
      $('mission').textContent = `任务：前往标记点 ${Math.round(lastMissionDist)}m · 奖励 $${missionReward}`;
      const act = nearestAction();
      const actionBtn = $('btn-action');
      const label = mode === 'drive' ? '下车' : act ? act.label : '上车';
      if (actionBtn.textContent !== label) {
        actionBtn.textContent = label;
        actionBtn.style.fontSize = label.length > 3 ? '13px' : '';
      }
      $('btn-time').textContent = timeLabel();
      const info = renderer.info.render;
      $('perf').textContent = `${Math.round(fpsEma)} fps · ${info.calls} draws · ${Math.round(info.triangles / 1000)}k tris · DPR ${pixelRatioCap.toFixed(2)}`;
      drawMinimap(elapsed);
      if (toastTimer > 0) {
        toastTimer -= 0.16;
        if (toastTimer <= 0) $('toast').classList.add('hidden');
      }
    }
  }

  function step(): void {
    requestAnimationFrame(step);
    const rawDt = clock.getDelta();
    const dt = Math.min(rawDt, 0.05);
    if (rawDt > 0) fpsEma = fpsEma * 0.95 + Math.min(120, 1 / rawDt) * 0.05;
    update(dt);
    renderer.info.reset();
    if (bloomOn) composer.render(); else renderer.render(scene, camera);
    frameCount++;

    if (firstFrame) {
      firstFrame = false;
      boot('进入 NEON CITY', 100);
      $('boot').classList.add('hidden');
      for (const id of ['hud-tl', 'hud-tr', 'hint', 'joystick', 'btn-action', 'btn-jump', 'btn-run']) $(id).classList.remove('hidden');
      setModeUI();
      onResize();
      toast('欢迎来到 NEON CITY：去黄色标记点赚钱');
      console.info('[NEON CITY] first frame rendered, drawCalls=', renderer.info.render.calls, 'triangles=', renderer.info.render.triangles);
    }

  }

  // 供自动化冒烟测试读取真实状态（不影响玩法）
  window.__NEON__ = {
    ready: () => !firstFrame,
    state: () => ({
      mode, money, missionCount, timeH, raining, inside: insideRoom?.def.id ?? null, coffeeBoostT, pose, actionLabel: nearestAction()?.label ?? null,
      player: { x: playerPos.x, y: playerPos.y, z: playerPos.z },
      carSpeed: currentCar.speed,
      fps: fpsEma, keys: [...keys], camera: camera.position.toArray(), camYaw, camPitch, camDist, frameCount,
    }),
    info: () => ({
      calls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      pixelRatio: pixelRatioCap,
      city: city.stats,
    }),
    toggleCar, cycleTime, toggleRain,
    interact: () => doInteract(),
    action: () => { actionButton(); return nearestAction()?.label ?? null; },
    seats: () => interiors.seats.map((s) => ({ x: s.pos.x, y: s.pos.y, z: s.pos.z, kind: s.kind, label: s.label })),
    poseDebug: () => ({
      pose,
      head: playerAnim?.boneWorld('Head') ?? null,
      pelvis: playerAnim?.boneWorld('pelvis') ?? null,
      footL: playerAnim?.boneWorld('foot_l') ?? null,
      thighL: playerAnim?.boneWorld('thigh_l') ?? null,
    }),
    interiors: () => interiors.rooms.map((r) => ({
      id: r.def.id, name: r.def.name,
      door: { x: r.doorPos.x, z: r.doorPos.z },
      interact: { x: r.interactPos.x, z: r.interactPos.z },
      price: r.def.price, detailVisible: r.detail.visible, light: +r.light.intensity.toFixed(1), doorOpen: r.doorOpen, doorAngle: +r.doorAngle.toFixed(2), lightOn: r.lightOn, switch: { x: r.switchPos.x, z: r.switchPos.z },
    })),
    setShadows: (b: boolean) => { sun.castShadow = b; },
    highlightPlayer: () => { playerAnim?.group.traverse((o) => { if (o instanceof THREE.Mesh) { const m = (Array.isArray(o.material) ? o.material[0] : o.material) as THREE.MeshStandardMaterial; m.emissive.set(0xff0000); m.emissiveIntensity = 2; } }); },
    setTime: (h: number) => { timeH = h; },
    setRain: (b: boolean) => { raining = b; weatherTimer = 9999; $('btn-rain').classList.toggle('on', b); },
    setBloom: (b: boolean | null) => { bloomForced = b; if (b !== null) setBloom(b); return bloomOn; },
    bloomState: () => ({ bloomOn, bloomForced }),
    setView: (yaw: number, pitch: number, dist: number) => { camYaw = yaw; camPitch = pitch; camDist = dist; lastDragAt = performance.now() / 1000; },
    // 无头软件渲染帧率极低时，用固定步长推进逻辑做确定性测试（不渲染）
    simulate: (seconds: number) => { const n = Math.round(seconds * 60); for (let i = 0; i < n; i++) update(1 / 60); },
    teleport: (x: number, z: number) => { playerPos.set(x, groundY(x, z), z); player.group.position.copy(playerPos); },
    // NPC 行为树验证钩子（状态/气泡/交通车/灯态 + 确定性摆场）
    aiDebug: () => ({
      lightNs: lightState('ns'), lightEw: lightState('ew'), phase: elapsed % 12,
      npcTotal: npcs.length, npcNear: npcs.filter((n) => n.pos.distanceTo(playerPos) < 46).length, npcs: npcs.map((n) => ({ state: n.state, x: +n.pos.x.toFixed(2), z: +n.pos.z.toFixed(2), speedF: n.speedF })),
      traffic: traffic.map((t) => ({ state: t.state, axis: t.axis, dir: t.dir, speed: +t.car.speed.toFixed(2), desired: +t.desired.toFixed(2), x: +t.car.group.position.x.toFixed(1), z: +t.car.group.position.z.toFixed(1) })),
      bubbles: bubbles.filter((b) => b.npc).map((b) => b.el.textContent),
      npcTree: describeTree(npcTree), trafficTree: describeTree(trafficTree),
    }),
    stageFlee: () => { // 摆场：玩家车高速朝 NPC[0] 开去，验证躲车分支
      const npc = npcs[0];
      npc.pos.set(3.6, 0.06, -40); npc.person.group.position.copy(npc.pos); npc.bubbleCd = 0; npc.reactCd = 0;
      currentCar = playerCar;
      playerCar.group.position.set(3.6, 0.06, -54);
      playerCar.heading = Math.PI; playerCar.group.rotation.y = Math.PI;
      playerCar.speed = 15; playerCar.steer = 0;
      mode = 'drive'; player.group.visible = false; setModeUI();
      playerPos.copy(playerCar.group.position);
    },
    stageFollow: () => { // 摆场：两辆同车道交通车，前车慢、后车快，验证跟车分支
      const [a, b] = traffic;
      for (const [t, z, speed] of [[a, -95, 3], [b, -109, 11]] as Array<[Traffic, number, number]>) {
        t.axis = 'z'; t.dir = 1; t.lane = 3.6; t.cruise = speed;
        t.car.group.position.set(3.6, 0.06, z);
        t.car.heading = Math.PI; t.car.group.rotation.y = Math.PI;
        t.car.speed = speed;
      }
      a.cruise = 3;
    },
    stageReact: () => { // 摆场：玩家站到 NPC[1] 面前，验证反应气泡
      const npc = npcs[1];
      npc.pos.set(9.7, 0.2, -30); npc.person.group.position.copy(npc.pos);
      npc.bubbleCd = 0; npc.reactCd = 0; npc.idleT = 0;
      if (mode === 'drive') { mode = 'foot'; player.group.visible = true; setModeUI(); }
      playerPos.set(9.7, 0.2, -28.2); player.group.position.copy(playerPos);
    },
    audit: () => {
      let meshes = 0, skinned = 0, visibleMeshes = 0, instanced = 0;
      scene.traverse((o) => {
        if (o instanceof THREE.SkinnedMesh) skinned++;
        if (o instanceof THREE.InstancedMesh) instanced++;
        if (o instanceof THREE.Mesh) { meshes++; if (o.visible) visibleMeshes++; }
      });
      return {
        assetsLoaded: !!assets, playerAnimated: !!playerAnim, npcAnimated: npcAnims.size,
        meshes, visibleMeshes, skinnedMeshes: skinned, instancedMeshes: instanced,
        playerCarChildren: playerCar.group.children.map((c) => ({ type: c.type, visible: c.visible, children: c.children.length })),
        playerChildren: player.group.children.map((c) => ({ type: c.type, visible: c.visible })),
        playerBox: (() => { const b = new THREE.Box3().setFromObject(player.group); return { min: b.min.toArray(), max: b.max.toArray() }; })(),
        cameraPos: camera.position.toArray(),
        carBox: (() => { const b = new THREE.Box3().setFromObject(playerCar.group); return { min: b.min.toArray(), max: b.max.toArray() }; })(),
        wheels: playerCar.wheelSpins.map((s) => { const b = new THREE.Box3().setFromObject(s); return { spinX: s.rotation.x, min: b.min.toArray(), max: b.max.toArray() }; }),
        frontSteer: playerCar.frontWheels.map((f) => f.rotation.y),
        signPlanes: (() => { const out: unknown[] = []; const m = new THREE.Matrix4(); const p = new THREE.Vector3(); scene.traverse((o) => { if (o instanceof THREE.InstancedMesh) { const gp = (o.geometry as THREE.PlaneGeometry).parameters; if (gp && gp.width >= 7 && gp.width <= 7.6 && gp.height < 3) { for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, m); p.setFromMatrixPosition(m); if (Math.abs(p.x) < 16 && p.z > -60 && p.z < 16) out.push({ w: gp.width, h: gp.height, pos: p.toArray().map((v) => Math.round(v * 100) / 100) }); } } } }); return out; })(),
        nearBuildings: (() => { const out: unknown[] = []; const m = new THREE.Matrix4(); const p = new THREE.Vector3(); const q = new THREE.Quaternion(); const sc = new THREE.Vector3(); scene.traverse((o) => { if (o instanceof THREE.InstancedMesh && o.geometry.type === 'BoxGeometry') { for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, m); m.decompose(p, q, sc); if (sc.y > 8 && p.x > 0 && p.x < 45 && p.z > -60 && p.z < 16) out.push({ pos: p.toArray().map((v) => Math.round(v * 10) / 10), scale: sc.toArray().map((v) => Math.round(v * 10) / 10) }); } } }); return out; })(),
        animBox: (() => { if (!playerAnim) return null; const b = new THREE.Box3().setFromObject(playerAnim.group); return { min: b.min.toArray(), max: b.max.toArray(), scale: playerAnim.group.scale.toArray(), pos: playerAnim.group.position.toArray() }; })(),
        skinned: (() => { const out: unknown[] = []; playerAnim?.group.traverse((o) => { if (o instanceof THREE.SkinnedMesh) { o.computeBoundingBox(); out.push({ name: o.name, visible: o.visible, bones: o.skeleton.bones.length, skinBox: o.boundingBox ? { min: o.boundingBox.min.toArray(), max: o.boundingBox.max.toArray() } : null, rootBone: o.skeleton.bones[0]?.getWorldPosition(new THREE.Vector3()).toArray(), headBone: o.skeleton.bones.find((b) => /head/i.test(b.name))?.getWorldPosition(new THREE.Vector3()).toArray() }); } }); return out; })(),
      };
    },
    breakdown: () => {
      const rows: Array<{ name: string; mat: string; tris: number; inst: number; shadow: boolean }> = [];
      scene.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        let vis = true; let cur: THREE.Object3D | null = o;
        while (cur) { if (!cur.visible) { vis = false; break; } cur = cur.parent; }
        if (!vis) return;
        const g = o.geometry;
        const base = (g.index ? g.index.count : g.attributes.position.count) / 3;
        const inst = o instanceof THREE.InstancedMesh ? o.count : 1;
        const mat = Array.isArray(o.material) ? o.material[0] : o.material;
        rows.push({ name: o.name || o.type, mat: (mat as THREE.Material).name || (mat as THREE.Material).type, tris: Math.round(base * inst), inst, shadow: o.castShadow });
      });
      rows.sort((a, b) => b.tris - a.tris);
      const byMat = new Map<string, { meshes: number; tris: number }>();
      for (const r of rows) { const e = byMat.get(r.mat) ?? { meshes: 0, tris: 0 }; e.meshes++; e.tris += r.tris; byMat.set(r.mat, e); }
      return { byMat: [...byMat.entries()].sort((a, b) => b[1].meshes - a[1].meshes).slice(0, 20), meshCount: rows.length, totalTris: rows.reduce((a, r) => a + r.tris, 0), shadowTris: rows.filter((r) => r.shadow).reduce((a, r) => a + r.tris, 0), shadowMeshes: rows.filter((r) => r.shadow).length, top: rows.slice(0, 35) };
    },
  };

  boot('正在点亮霓虹…', 88);
  step();
}

init().catch((err: unknown) => {
  console.error('[NEON CITY] init failed', err);
  boot(`启动失败：${err instanceof Error ? err.message : String(err)}。请刷新重试，或换 Chrome 打开。`, 100);
});
