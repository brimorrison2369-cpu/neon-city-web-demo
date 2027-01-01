// 程序化原创贴图：全部用 Canvas 现场生成，不使用任何第三方/GTA 资产。
import * as THREE from 'three';

/** 确定性伪随机，保证每次生成同一座城市（便于测试与截图对比）。 */
export function seededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d')!;
  draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 16; // 各向异性过滤拉满（渲染器按硬件上限钳制），路面/立面斜视角更清晰
  t.minFilter = THREE.LinearMipmapLinearFilter; // 三线性 mipmap，远处不闪烁
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 按倍率放大画布绘制（坐标仍用基准尺寸）：贴图分辨率翻倍，细节更细腻。 */
function scaled(w: number, h: number, scale: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void): THREE.CanvasTexture {
  return canvasTex(w * scale, h * scale, (g) => { g.scale(scale, scale); draw(g, w, h); });
}

/* ================= 程序 PBR 管线（风格化赛博/雨夜霓虹 · 模块一） =================
 * 每种表面由 Canvas 同步生成 Albedo + Normal（高度图 Sobel 求导）+ Roughness
 * （含湿滑区域遮罩：局部低粗糙度，晴天残留水渍反光、雨天整体再降）+ Emissive。
 * Normal/Roughness 用线性色空间（非 sRGB），尺寸为 Albedo 的一半省显存。 */
export interface PbrSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  emissiveMap?: THREE.CanvasTexture;
}

function makeCanvas(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d')!, w, h);
  return c;
}

function texFromCanvas(c: HTMLCanvasElement, srgb: boolean, clamp = false): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  t.anisotropy = 16;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 高度图（灰度）→ 切线空间法线图，环绕采样保证平铺无缝。 */
function normalFromHeight(height: HTMLCanvasElement, strength: number): THREE.CanvasTexture {
  const w = height.width, h = height.height;
  const src = height.getContext('2d')!.getImageData(0, 0, w, h).data;
  const out = makeCanvas(w, h, () => {});
  const g = out.getContext('2d')!;
  const img = g.createImageData(w, h);
  const lum = (x: number, y: number) => src[(((y + h) % h) * w + ((x + w) % w)) * 4] / 255;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = (lum(x - 1, y) - lum(x + 1, y)) * strength;
    const dy = (lum(x, y - 1) - lum(x, y + 1)) * strength;
    const inv = 1 / Math.hypot(dx, dy, 1);
    const i = (y * w + x) * 4;
    img.data[i] = (dx * inv * 0.5 + 0.5) * 255;
    img.data[i + 1] = (dy * inv * 0.5 + 0.5) * 255;
    img.data[i + 2] = (inv * 0.5 + 0.5) * 255;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return texFromCanvas(out, false);
}

function grayNoise(g: CanvasRenderingContext2D, w: number, h: number, n: number, lo: number, hi: number, rng: () => number, size = 1.6): void {
  for (let i = 0; i < n; i++) {
    const v = Math.floor(lo + rng() * (hi - lo));
    g.fillStyle = `rgb(${v},${v},${v})`;
    g.fillRect(rng() * w, rng() * h, size, size);
  }
}

/** 湿滑水渍斑（512 基准坐标）：Albedo 压暗与 Roughness 低值共用同一组位置。 */
const WET_PATCHES = (() => {
  const rng = seededRng(909);
  return Array.from({ length: 16 }, () => ({
    x: rng() * 512, y: rng() * 512, rx: 42 + rng() * 110, ry: 22 + rng() * 58, rot: rng() * Math.PI,
  }));
})();

function drawWetPatches(g: CanvasRenderingContext2D, scale: number, value: number, alpha: number): void {
  for (const p of WET_PATCHES) {
    g.save();
    g.translate(p.x * scale, p.y * scale);
    g.rotate(p.rot);
    g.scale(1, p.ry / p.rx);
    const grad = g.createRadialGradient(0, 0, 0, 0, 0, p.rx * scale);
    grad.addColorStop(0, `rgba(${value},${value},${value},${alpha})`);
    grad.addColorStop(0.7, `rgba(${value},${value},${value},${alpha * 0.55})`);
    grad.addColorStop(1, `rgba(${value},${value},${value},0)`);
    g.fillStyle = grad;
    g.beginPath(); g.arc(0, 0, p.rx * scale, 0, 7); g.fill();
    g.restore();
  }
}

/** 通用湿滑粗糙度图（样板街外部 PBR 表面叠加用）：干区 base、湿斑低值。 */
export function wetRoughnessTexture(seed: number, base: number, wetValue = 34): THREE.CanvasTexture {
  const rng = seededRng(seed);
  const c = makeCanvas(512, 512, (g, w, h) => {
    g.fillStyle = `rgb(${base},${base},${base})`; g.fillRect(0, 0, w, h);
    grayNoise(g, w, h, 9000, base - 34, base + 30, rng);
    drawWetPatches(g, 1, wetValue, 0.92);
    // 纵向水痕（沿 V 方向拖尾，雨夜拉长反光）
    for (let i = 0; i < 22; i++) {
      const x = rng() * w;
      const grad = g.createLinearGradient(x, 0, x + 14, 0);
      grad.addColorStop(0, 'rgba(40,40,40,0)');
      grad.addColorStop(0.5, `rgba(40,40,40,${0.25 + rng() * 0.4})`);
      grad.addColorStop(1, 'rgba(40,40,40,0)');
      g.fillStyle = grad;
      g.fillRect(x, rng() * h * 0.5, 14, h * (0.3 + rng() * 0.6));
    }
  });
  return texFromCanvas(c, false);
}

/** 粗糙度噪点图（砖墙/抹灰等无外部 roughness 的表面）。 */
export function roughNoiseTexture(seed: number, base: number): THREE.CanvasTexture {
  const rng = seededRng(seed);
  const c = makeCanvas(256, 256, (g, w, h) => {
    g.fillStyle = `rgb(${base},${base},${base})`; g.fillRect(0, 0, w, h);
    grayNoise(g, w, h, 7000, base - 42, base + 26, rng);
    for (let i = 0; i < 10; i++) { // 雨水冲刷的相对光滑竖痕
      g.fillStyle = `rgba(${base - 70},${base - 70},${base - 70},0.35)`;
      g.fillRect(rng() * w, 0, 3 + rng() * 9, h);
    }
  });
  return texFromCanvas(c, false);
}

function noise(g: CanvasRenderingContext2D, w: number, h: number, n: number, alpha: number, rng: () => number): void {
  for (let i = 0; i < n; i++) {
    const v = Math.floor(rng() * 255);
    g.fillStyle = `rgba(${v},${v},${v},${alpha})`;
    g.fillRect(rng() * w, rng() * h, 1.6, 1.6);
  }
}

/** 沥青路面：含车道虚线（沿 V 方向延伸），贴在长条道路面上重复。 */
export function roadTexture(): THREE.CanvasTexture {
  const rng = seededRng(101);
  return scaled(512, 512, 2, (g, w, h) => { // 1024²
    g.fillStyle = '#2b2e33'; g.fillRect(0, 0, w, h);
    noise(g, w, h, 26000, 0.13, rng); // 沥青骨料颗粒
    noise(g, w, h, 9000, 0.2, rng);
    // 轮胎磨痕带（两条车道各两道深色带）
    for (const cx of [0.27, 0.73]) for (const off of [-0.055, 0.055]) {
      const grad = g.createLinearGradient((cx + off) * w - 26, 0, (cx + off) * w + 26, 0);
      grad.addColorStop(0, 'rgba(10,11,13,0)');
      grad.addColorStop(0.5, 'rgba(10,11,13,0.34)');
      grad.addColorStop(1, 'rgba(10,11,13,0)');
      g.fillStyle = grad;
      g.fillRect((cx + off) * w - 26, 0, 52, h);
    }
    // 裂缝
    g.strokeStyle = 'rgba(8,9,11,0.5)'; g.lineWidth = 1.6;
    for (let i = 0; i < 9; i++) {
      let x = rng() * w, y = rng() * h;
      g.beginPath(); g.moveTo(x, y);
      for (let j = 0; j < 6; j++) { x += (rng() - 0.5) * 70; y += rng() * 46; g.lineTo(x, y); }
      g.stroke();
    }
    // 修补块与油渍
    for (let i = 0; i < 7; i++) {
      g.fillStyle = `rgba(12,13,16,${0.12 + rng() * 0.18})`;
      g.beginPath(); g.ellipse(rng() * w, rng() * h, 18 + rng() * 46, 10 + rng() * 26, rng() * 3, 0, 7); g.fill();
    }
    // 沥青接缝与修补矩形（降低平铺重复感）
    g.fillStyle = 'rgba(10,11,13,0.4)'; g.fillRect(0, h * 0.5 - 2, w, 4);
    for (let i = 0; i < 4; i++) {
      g.fillStyle = `rgba(16,17,20,${0.14 + rng() * 0.12})`;
      g.fillRect(rng() * w * 0.8, rng() * h, 60 + rng() * 90, 26 + rng() * 40);
    }
    // 湿滑水渍压暗（与 roughness 湿斑同位置，晴天残留、雨夜反光锚点）
    for (const p of WET_PATCHES) {
      g.save(); g.translate(p.x, p.y); g.rotate(p.rot); g.scale(1, p.ry / p.rx);
      const grad = g.createRadialGradient(0, 0, 0, 0, 0, p.rx);
      grad.addColorStop(0, 'rgba(8,12,20,0.34)');
      grad.addColorStop(1, 'rgba(8,12,20,0)');
      g.fillStyle = grad; g.beginPath(); g.arc(0, 0, p.rx, 0, 7); g.fill(); g.restore();
    }
    // 两侧实线
    g.fillStyle = 'rgba(226,232,240,0.85)';
    g.fillRect(18, 0, 9, h); g.fillRect(w - 27, 0, 9, h);
    // 中央黄色虚线
    g.fillStyle = 'rgba(250,204,21,0.92)';
    g.fillRect(w / 2 - 5, 30, 10, 170);
    // 车道白色虚线
    g.fillStyle = 'rgba(226,232,240,0.75)';
    g.fillRect(w * 0.27 - 4, 250, 8, 140);
    g.fillRect(w * 0.73 - 4, 250, 8, 140);
    noise(g, w, h, 2600, 0.2, rng); // 标线磨损
  });
}

/** 人行道混凝土板。 */
export function sidewalkTexture(): THREE.CanvasTexture {
  const rng = seededRng(202);
  return scaled(512, 512, 2, (g, w, h) => { // 1024²
    g.fillStyle = '#84898f'; g.fillRect(0, 0, w, h);
    // 每块板色差
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
      g.fillStyle = `rgba(${rng() < 0.5 ? '255,255,255' : '20,22,26'},${0.04 + rng() * 0.07})`;
      g.fillRect((w / 2) * i, (h / 2) * j, w / 2, h / 2);
    }
    noise(g, w, h, 20000, 0.1, rng);
    // 防滑刻痕细线
    g.strokeStyle = 'rgba(60,64,70,0.25)'; g.lineWidth = 1;
    for (let i = 0; i < 26; i++) { const y = rng() * h; g.beginPath(); g.moveTo(rng() * w * 0.6, y); g.lineTo(w * 0.5 + rng() * w * 0.5, y); g.stroke(); }
    for (let i = 0; i < 10; i++) { // 污渍
      g.fillStyle = `rgba(38,40,42,${0.05 + rng() * 0.1})`;
      g.beginPath(); g.ellipse(rng() * w, rng() * h, 20 + rng() * 70, 12 + rng() * 40, rng() * 3, 0, 7); g.fill();
    }
    g.strokeStyle = 'rgba(40,42,46,0.6)'; g.lineWidth = 10;
    for (let i = 0; i <= 2; i++) {
      g.beginPath(); g.moveTo((w / 2) * i, 0); g.lineTo((w / 2) * i, h); g.stroke();
      g.beginPath(); g.moveTo(0, (h / 2) * i); g.lineTo(w, (h / 2) * i); g.stroke();
    }
  });
}

/** 街区地面（楼宇之间的铺装/草坪混合底色）。 */
export function groundTexture(): THREE.CanvasTexture {
  const rng = seededRng(303);
  return scaled(256, 256, 2, (g, w, h) => {
    g.fillStyle = '#4a4d4a'; g.fillRect(0, 0, w, h);
    noise(g, w, h, 4200, 0.14, rng);
    for (let i = 0; i < 26; i++) {
      g.fillStyle = `rgba(52,84,44,${0.15 + rng() * 0.25})`;
      g.beginPath(); g.ellipse(rng() * w, rng() * h, 14 + rng() * 40, 8 + rng() * 22, rng() * 3, 0, 7); g.fill();
    }
  });
}

export interface FacadeSet { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture; normalMap: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture }

/**
 * 楼宇立面：一个 4m×4m 单元（含一扇窗），靠 shader 按楼体实际尺寸平铺，
 * 因此高楼不会把窗户拉长。emissive 图只画亮着的窗，夜里发光。
 */
export function facadeTextures(base: string, trim: string, seed: number, litRatio: number, style: 'stone' | 'glass' | 'brick' = 'stone'): FacadeSet {
  const rng = seededRng(seed);
  const lit: boolean[] = [];
  if (style === 'glass') {
    // 玻璃幕墙：整面反射玻璃 + 竖框/层间横框，夜里整块亮起
    const isLit = rng() < litRatio;
    lit.push(isLit);
    const map = scaled(256, 256, 2, (g, w, h) => { // 512²
      const grad = g.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#7e9db4'); grad.addColorStop(0.45, '#46627a'); grad.addColorStop(1, '#24384a');
      g.fillStyle = grad; g.fillRect(0, 0, w, h);
      g.fillStyle = 'rgba(255,255,255,0.20)';
      g.beginPath(); g.moveTo(0, h); g.lineTo(w * 0.55, 0); g.lineTo(w * 0.8, 0); g.lineTo(w * 0.25, h); g.fill();
      noise(g, w, h, 900, 0.05, rng);
      g.fillStyle = '#1b242e';
      g.fillRect(0, 0, 7, h); g.fillRect(w / 2 - 4, 0, 8, h); g.fillRect(w - 7, 0, 7, h);
      g.fillRect(0, h - 12, w, 12);
      g.fillStyle = 'rgba(255,255,255,0.14)'; g.fillRect(0, h - 15, w, 3);
      // 幕墙分格：横向层间框 + 室内楼板/桌椅剪影（透过玻璃的层次）
      g.fillStyle = 'rgba(20,28,38,0.65)'; g.fillRect(0, h * 0.52, w, 5);
      g.fillStyle = 'rgba(14,20,28,0.4)';
      for (let i = 0; i < 7; i++) g.fillRect(14 + rng() * (w - 50), h * 0.62 + rng() * 30, 16 + rng() * 26, 26);
    });
    const emissive = scaled(256, 256, 2, (g, w, h) => {
      g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
      if (isLit) {
        const grad = g.createLinearGradient(0, 0, 0, h);
        grad.addColorStop(0, '#ffe7bd'); grad.addColorStop(1, '#e8a95e');
        g.fillStyle = grad; g.fillRect(7, 0, w - 14, h - 12);
        g.fillStyle = 'rgba(60,36,16,0.55)';
        g.fillRect(w / 2 - 4, 0, 8, h);
        for (let y = 30; y < h - 40; y += 34) g.fillRect(7, y, w - 14, 5); // 百叶
      }
    });
    const gHeight = makeCanvas(256, 256, (g, w, h) => {
      g.fillStyle = '#7a7a7a'; g.fillRect(0, 0, w, h); // 玻璃面
      g.fillStyle = '#c8c8c8'; // 竖框/层间框凸起
      g.fillRect(0, 0, 7, h); g.fillRect(w / 2 - 4, 0, 8, h); g.fillRect(w - 7, 0, 7, h);
      g.fillRect(0, h - 12, w, 12); g.fillRect(0, h * 0.52, w, 5);
    });
    const gRough = makeCanvas(256, 256, (g, w, h) => {
      g.fillStyle = 'rgb(24,24,24)'; g.fillRect(0, 0, w, h); // 幕墙玻璃镜面
      const rng2 = seededRng(seed + 5);
      grayNoise(g, w, h, 2600, 18, 74, rng2); // 雨痕/灰尘让反射不均匀
      g.fillStyle = 'rgb(118,118,118)';
      g.fillRect(0, 0, 7, h); g.fillRect(w / 2 - 4, 0, 8, h); g.fillRect(w - 7, 0, 7, h);
      g.fillRect(0, h - 12, w, 12);
    });
    return { map, emissive, normalMap: normalFromHeight(gHeight, 2.2), roughnessMap: texFromCanvas(gRough, false) };
  }
  const map = scaled(256, 256, 2, (g, w, h) => { // 512²
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    noise(g, w, h, 5200, 0.07, rng);
    if (style === 'brick') { // 砖缝纹理
      g.strokeStyle = 'rgba(40,24,18,0.35)'; g.lineWidth = 1.4;
      for (let y = 0; y <= h; y += 13) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
      for (let y = 0, row = 0; y < h; y += 13, row++) for (let x = (row % 2) * 22; x < w; x += 44) { g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + 13); g.stroke(); }
    } else { // 石材板缝
      g.strokeStyle = 'rgba(0,0,0,0.18)'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(0, h * 0.5); g.lineTo(w, h * 0.5); g.stroke();
    }
    // 竖向板缝 + 楼层分缝 + 底部积灰
    g.fillStyle = 'rgba(0,0,0,0.16)'; g.fillRect(0, 0, 3, h); g.fillRect(w - 3, 0, 3, h);
    g.fillStyle = trim; g.fillRect(0, h - 14, w, 14);
    g.fillStyle = 'rgba(255,255,255,0.10)'; g.fillRect(0, h - 17, w, 3);
    const grime = g.createLinearGradient(0, h - 70, 0, h);
    grime.addColorStop(0, 'rgba(20,18,16,0)'); grime.addColorStop(1, 'rgba(20,18,16,0.28)');
    g.fillStyle = grime; g.fillRect(0, h - 70, w, 70);
    // 窗洞阴影 + 窗框 + 玻璃（反射天空的蓝灰渐变 + 对角高光）
    g.fillStyle = 'rgba(10,12,15,0.55)'; g.fillRect(56, 34, 144, 178);
    const grad = g.createLinearGradient(0, 40, 0, 204);
    grad.addColorStop(0, '#aec6d8'); grad.addColorStop(0.5, '#63798c'); grad.addColorStop(1, '#2f3d4b');
    g.fillStyle = 'rgba(18,20,24,0.95)'; g.fillRect(60, 36, 136, 176);
    g.fillStyle = grad; g.fillRect(68, 44, 120, 160);
    // 窗帘变体（按 seed：百叶 / 左帘 / 右帘 / 全开），降低整楼重复感
    const curtain = Math.floor(rng() * 4);
    if (curtain === 0) {
      g.fillStyle = 'rgba(240,244,248,0.16)';
      for (let y = 52; y < 120; y += 11) g.fillRect(68, y, 120, 4);
    } else if (curtain === 1 || curtain === 2) {
      g.fillStyle = 'rgba(238,230,216,0.5)';
      const cx = curtain === 1 ? 68 : 188 - 44;
      g.fillRect(cx, 44, 44, 160);
      g.fillStyle = 'rgba(120,105,85,0.35)';
      for (let x = cx + 6; x < cx + 44; x += 9) g.fillRect(x, 44, 3, 160);
    } else {
      g.fillStyle = 'rgba(30,36,44,0.45)'; // 室内暗部 + 台灯光点
      g.fillRect(68, 140, 120, 64);
      g.fillStyle = 'rgba(255,214,150,0.8)'; g.beginPath(); g.arc(160, 168, 7, 0, 7); g.fill();
    }
    g.fillStyle = 'rgba(255,255,255,0.22)';
    g.beginPath(); g.moveTo(68, 204); g.lineTo(128, 44); g.lineTo(162, 44); g.lineTo(102, 204); g.fill();
    g.fillStyle = 'rgba(18,20,24,0.9)';
    g.fillRect(124, 44, 8, 160); g.fillRect(68, 118, 120, 7); // 十字窗棂
    // 窗台 + 窗下雨水渍痕
    const drip = g.createLinearGradient(0, 224, 0, 256);
    drip.addColorStop(0, 'rgba(25,24,22,0.3)'); drip.addColorStop(1, 'rgba(25,24,22,0)');
    g.fillStyle = drip; g.fillRect(92, 224, 72, 32);
    g.fillStyle = 'rgba(235,238,242,0.35)'; g.fillRect(54, 212, 148, 7);
    g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(54, 219, 148, 5);
    lit.push(rng() < litRatio);
  });
  const emissive = scaled(256, 256, 2, (g) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, 256, 256);
    if (lit[0]) {
      const warm = rng() < 0.75;
      const grad = g.createLinearGradient(0, 44, 0, 204);
      grad.addColorStop(0, warm ? '#ffe3b0' : '#cfe9ff');
      grad.addColorStop(1, warm ? '#f5b96a' : '#8fc3e8');
      g.fillStyle = grad;
      g.fillRect(68, 44, 120, 160);
      g.fillStyle = 'rgba(0,0,0,0.5)';
      g.fillRect(124, 44, 8, 160); g.fillRect(68, 118, 120, 7);
      for (let y = 52; y < 120; y += 11) g.fillRect(68, y, 120, 4); // 百叶剪影
    }
  });
  const height = makeCanvas(256, 256, (g, w, h) => {
    g.fillStyle = '#8f8f8f'; g.fillRect(0, 0, w, h); // 墙面
    const rng2 = seededRng(seed + 7);
    grayNoise(g, w, h, 7000, 112, 176, rng2);
    if (style === 'brick') { // 砖缝凹陷
      g.strokeStyle = 'rgba(52,52,52,0.9)'; g.lineWidth = 1.6;
      for (let y = 0; y <= h; y += 13) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
      for (let y = 0, row = 0; y < h; y += 13, row++) for (let x = (row % 2) * 22; x < w; x += 44) { g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + 13); g.stroke(); }
    } else {
      g.fillStyle = 'rgba(70,70,70,0.9)'; g.fillRect(0, h * 0.5 - 1, w, 3); // 石材板缝
    }
    g.fillStyle = 'rgba(66,66,66,0.95)'; g.fillRect(56, 34, 144, 178); // 窗洞凹进
    g.fillStyle = '#5c5c5c'; g.fillRect(68, 44, 120, 160); // 玻璃面（更深）
    g.fillStyle = '#c4c4c4'; // 窗框/窗棂/窗台凸起
    g.fillRect(60, 36, 136, 8); g.fillRect(60, 204, 136, 8);
    g.fillRect(60, 36, 8, 176); g.fillRect(188, 36, 8, 176);
    g.fillRect(124, 44, 8, 160); g.fillRect(68, 118, 120, 7);
    g.fillRect(54, 212, 148, 7);
    g.fillStyle = '#a8a8a8'; g.fillRect(0, h - 14, w, 14); // 楼层分缝带
  });
  const rough = makeCanvas(256, 256, (g, w, h) => {
    g.fillStyle = style === 'brick' ? 'rgb(224,224,224)' : 'rgb(204,204,204)';
    g.fillRect(0, 0, w, h); // 墙面粗糙
    const rng2 = seededRng(seed + 9);
    grayNoise(g, w, h, 6000, 168, 242, rng2);
    for (let i = 0; i < 8; i++) { // 雨水冲刷竖痕相对光滑
      g.fillStyle = 'rgba(128,128,128,0.4)';
      g.fillRect(rng2() * w, 0, 3 + rng2() * 8, h);
    }
    g.fillStyle = 'rgb(30,30,30)'; g.fillRect(68, 44, 120, 160); // 窗玻璃镜面
    g.fillStyle = 'rgb(112,112,112)'; // 窗框金属
    g.fillRect(60, 36, 136, 8); g.fillRect(60, 204, 136, 8);
    g.fillRect(60, 36, 8, 176); g.fillRect(188, 36, 8, 176);
    g.fillRect(124, 44, 8, 160); g.fillRect(68, 118, 120, 7);
  });
  return { map, emissive, normalMap: normalFromHeight(height, 2.0), roughnessMap: texFromCanvas(rough, false) };
}

/** 霓虹招牌（原创店名）。 */
export function signTexture(text: string, color: string, sub: string): THREE.CanvasTexture {
  const t = canvasTex(1024, 320, (g, w, h) => {
    g.fillStyle = '#0a0c14'; g.fillRect(0, 0, w, h);
    g.strokeStyle = color; g.lineWidth = 10;
    g.shadowColor = color; g.shadowBlur = 44;
    g.strokeRect(20, 20, w - 40, h - 40);
    g.fillStyle = '#ffffff';
    g.font = '900 128px system-ui, "PingFang SC", "Noto Sans CJK SC", sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowBlur = 52;
    g.fillText(text, w / 2, h / 2 - 28);
    g.font = '700 60px system-ui, sans-serif';
    g.fillStyle = color;
    g.fillText(sub, w / 2, h / 2 + 88);
  });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** 柔和圆形光晕（路灯/车灯辉光点）。 */
export function glowTexture(): THREE.CanvasTexture {
  const t = canvasTex(128, 128, (g, w, h) => {
    const grad = g.createRadialGradient(64, 64, 2, 64, 64, 62);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0.45)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
  });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** 底层店面橱窗：暖光玻璃 + 门 + 内部货架剪影，夜里发光。 */
export function storefrontTexture(): THREE.CanvasTexture {
  const rng = seededRng(5150);
  const t = scaled(512, 192, 2, (g, w, h) => { // 1024×384
    g.fillStyle = '#15181e'; g.fillRect(0, 0, w, h);
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#ffe9c4'); grad.addColorStop(0.6, '#f7c98a'); grad.addColorStop(1, '#c98d54');
    g.fillStyle = grad; g.fillRect(14, 14, w - 28, h - 28);
    // 天花灯带 + 吊灯光晕（灯光层次）
    g.fillStyle = 'rgba(255,250,235,0.95)'; g.fillRect(20, 20, w - 40, 5);
    for (let x = 70; x < w - 40; x += 96) {
      const halo = g.createRadialGradient(x, 44, 2, x, 44, 44);
      halo.addColorStop(0, 'rgba(255,246,220,0.85)'); halo.addColorStop(1, 'rgba(255,246,220,0)');
      g.fillStyle = halo; g.beginPath(); g.arc(x, 44, 44, 0, 7); g.fill();
      g.fillStyle = '#fff8e6'; g.beginPath(); g.arc(x, 42, 5, 0, 7); g.fill();
    }
    // 货架三层 + 彩色商品（瓶罐盒子，大小高低错落）
    for (let x = 36; x < w - 70; x += 78) {
      g.fillStyle = 'rgba(70,44,24,0.65)';
      g.fillRect(x, 78, 58, 6); g.fillRect(x, 116, 58, 6); g.fillRect(x, 154, 58, 6);
      g.fillRect(x, 52, 4, 108); g.fillRect(x + 54, 52, 4, 108);
      for (const shelfY of [78, 116, 154]) {
        let px = x + 5;
        while (px < x + 48) {
          const pw = 6 + rng() * 8, ph = 13 + rng() * 12;
          g.fillStyle = `hsla(${Math.floor(rng() * 360)},55%,${38 + rng() * 30}%,0.9)`;
          g.fillRect(px, shelfY - ph, pw, ph);
          g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(px, shelfY - ph, pw, 3);
          px += pw + 2.5;
        }
      }
    }
    // 柜台 + 收银机剪影 + 地面反光
    g.fillStyle = 'rgba(84,52,30,0.8)'; g.fillRect(w * 0.6, 138, 120, 40);
    g.fillStyle = 'rgba(40,34,30,0.9)'; g.fillRect(w * 0.6 + 14, 118, 30, 22);
    g.fillStyle = 'rgba(190,230,255,0.75)'; g.fillRect(w * 0.6 + 17, 121, 24, 13);
    const floorRef = g.createLinearGradient(0, h - 34, 0, h - 12);
    floorRef.addColorStop(0, 'rgba(255,240,210,0)'); floorRef.addColorStop(1, 'rgba(255,240,210,0.4)');
    g.fillStyle = floorRef; g.fillRect(14, h - 34, w - 28, 22);
    g.fillStyle = 'rgba(30,26,22,0.85)';
    g.beginPath(); g.arc(w * 0.72, 92, 13, 0, 7); g.fill();
    g.fillRect(w * 0.72 - 13, 104, 26, 62);
    // 玻璃分格 + 门
    g.fillStyle = '#15181e';
    for (let x = 14; x <= w - 14; x += 82) g.fillRect(x - 4, 10, 8, h - 20);
    g.fillRect(0, 0, w, 12); g.fillRect(0, h - 12, w, 12);
    g.fillStyle = 'rgba(255,255,255,0.28)';
    g.beginPath(); g.moveTo(60, h); g.lineTo(190, 0); g.lineTo(250, 0); g.lineTo(120, h); g.fill();
  });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** 磨损的斑马线白漆。 */
export function zebraTexture(): THREE.CanvasTexture {
  const rng = seededRng(6160);
  const t = scaled(128, 256, 2, (g, w, h) => {
    g.fillStyle = '#e6ebf1'; g.fillRect(0, 0, w, h);
    noise(g, w, h, 3200, 0.34, rng);
    for (let i = 0; i < 12; i++) {
      g.fillStyle = `rgba(40,42,46,${0.15 + rng() * 0.3})`;
      g.beginPath(); g.ellipse(rng() * w, rng() * h, 8 + rng() * 30, 6 + rng() * 20, rng() * 3, 0, 7); g.fill();
    }
  });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** 草坪：细密草叶噪点 + 枯黄斑块。 */
export function grassTexture(): THREE.CanvasTexture {
  const rng = seededRng(7170);
  return scaled(256, 256, 2, (g, w, h) => {
    g.fillStyle = '#3d5c2e'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 16000; i++) {
      const x = rng() * w, y = rng() * h;
      g.strokeStyle = `rgba(${50 + rng() * 60},${95 + rng() * 70},${35 + rng() * 35},0.8)`;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rng() - 0.5) * 3, y - 3 - rng() * 4); g.stroke();
    }
    for (let i = 0; i < 8; i++) {
      g.fillStyle = `rgba(122,108,58,${0.1 + rng() * 0.16})`;
      g.beginPath(); g.ellipse(rng() * w, rng() * h, 16 + rng() * 42, 10 + rng() * 24, rng() * 3, 0, 7); g.fill();
    }
  });
}

/** 裙楼石材立面：横向分格 + 深色玻璃带（4m 平铺）。 */
export function podiumTexture(): THREE.CanvasTexture {
  const rng = seededRng(8180);
  return scaled(256, 256, 2, (g, w, h) => { // 512²
    g.fillStyle = '#6e6257'; g.fillRect(0, 0, w, h);
    noise(g, w, h, 2400, 0.08, rng);
    g.fillStyle = 'rgba(0,0,0,0.35)';
    for (let y = 0; y <= h; y += 64) g.fillRect(0, y - 2, w, 4);
    g.fillRect(0, 0, 4, h); g.fillRect(w / 2 - 2, 0, 4, h);
    const grad = g.createLinearGradient(0, 70, 0, 190);
    grad.addColorStop(0, '#5d768c'); grad.addColorStop(1, '#26333f');
    g.fillStyle = grad; g.fillRect(18, 72, w - 36, 116);
    g.fillStyle = 'rgba(255,255,255,0.18)';
    g.beginPath(); g.moveTo(18, 188); g.lineTo(110, 72); g.lineTo(150, 72); g.lineTo(58, 188); g.fill();
    g.fillStyle = '#171c22';
    g.fillRect(124, 72, 8, 116);
    g.fillStyle = 'rgba(0,0,0,0.4)'; g.fillRect(0, h - 26, w, 26);
  });
}

/* ---------- 各表面 PBR 套件（Albedo 复用既有生成器，补 Normal/Roughness） ---------- */

/** 城市道路 PBR：骨料/裂缝法线 + 湿滑遮罩粗糙度（车道漆半光、轮胎带光滑、水渍镜面）。 */
export function roadPbr(): PbrSet {
  const rngH = seededRng(111), rngR = seededRng(112);
  const height = makeCanvas(512, 512, (g, w, h) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, w, h);
    grayNoise(g, w, h, 24000, 84, 172, rngH); // 沥青骨料凹凸
    g.strokeStyle = 'rgba(30,30,30,0.85)'; g.lineWidth = 2; // 裂缝凹陷
    for (let i = 0; i < 9; i++) {
      let x = rngH() * w, y = rngH() * h;
      g.beginPath(); g.moveTo(x, y);
      for (let j = 0; j < 6; j++) { x += (rngH() - 0.5) * 70; y += rngH() * 46; g.lineTo(x, y); }
      g.stroke();
    }
    g.fillStyle = 'rgba(196,196,196,0.9)'; // 标线漆微凸
    g.fillRect(18, 0, 9, h); g.fillRect(w - 27, 0, 9, h);
    g.fillRect(w / 2 - 5, 30, 10, 170);
    g.fillRect(w * 0.27 - 4, 250, 8, 140); g.fillRect(w * 0.73 - 4, 250, 8, 140);
  });
  const rough = makeCanvas(512, 512, (g, w, h) => {
    g.fillStyle = 'rgb(198,198,198)'; g.fillRect(0, 0, w, h); // 干沥青 ~0.78
    grayNoise(g, w, h, 12000, 160, 232, rngR);
    for (const cx of [0.27, 0.73]) for (const off of [-0.055, 0.055]) { // 轮胎磨光带
      const grad = g.createLinearGradient((cx + off) * w - 26, 0, (cx + off) * w + 26, 0);
      grad.addColorStop(0, 'rgba(104,104,104,0)');
      grad.addColorStop(0.5, 'rgba(104,104,104,0.85)');
      grad.addColorStop(1, 'rgba(104,104,104,0)');
      g.fillStyle = grad; g.fillRect((cx + off) * w - 26, 0, 52, h);
    }
    drawWetPatches(g, 1, 30, 0.95); // 湿滑遮罩：水渍 ~0.12
    g.fillStyle = 'rgba(148,148,148,0.9)'; // 标线漆半光
    g.fillRect(18, 0, 9, h); g.fillRect(w - 27, 0, 9, h);
    g.fillRect(w / 2 - 5, 30, 10, 170);
  });
  return { map: roadTexture(), normalMap: normalFromHeight(height, 1.6), roughnessMap: texFromCanvas(rough, false) };
}

/** 人行道 PBR：板缝凹陷法线 + 板面湿痕粗糙度。 */
export function sidewalkPbr(): PbrSet {
  const rngH = seededRng(211), rngR = seededRng(212);
  const height = makeCanvas(512, 512, (g, w, h) => {
    g.fillStyle = '#8a8a8a'; g.fillRect(0, 0, w, h);
    grayNoise(g, w, h, 16000, 96, 168, rngH);
    g.strokeStyle = 'rgba(24,24,24,0.95)'; g.lineWidth = 7; // 板缝
    for (let i = 0; i <= 2; i++) {
      g.beginPath(); g.moveTo((w / 2) * i, 0); g.lineTo((w / 2) * i, h); g.stroke();
      g.beginPath(); g.moveTo(0, (h / 2) * i); g.lineTo(w, (h / 2) * i); g.stroke();
    }
    g.strokeStyle = 'rgba(210,210,210,0.8)'; g.lineWidth = 2; // 缝边倒角高光侧
    for (let i = 0; i <= 2; i++) {
      g.beginPath(); g.moveTo((w / 2) * i + 5, 0); g.lineTo((w / 2) * i + 5, h); g.stroke();
    }
  });
  const rough = makeCanvas(512, 512, (g, w, h) => {
    g.fillStyle = 'rgb(216,216,216)'; g.fillRect(0, 0, w, h);
    grayNoise(g, w, h, 10000, 178, 240, rngR);
    drawWetPatches(g, 1, 72, 0.8); // 人行道湿痕（不如路面镜面）
  });
  return { map: sidewalkTexture(), normalMap: normalFromHeight(height, 2.0), roughnessMap: texFromCanvas(rough, false) };
}

/** 街区地面 PBR。 */
export function groundPbr(): PbrSet {
  const rngH = seededRng(311), rngR = seededRng(312);
  const height = makeCanvas(256, 256, (g, w, h) => {
    g.fillStyle = '#7d7d7d'; g.fillRect(0, 0, w, h);
    grayNoise(g, w, h, 9000, 80, 176, rngH, 2.2);
  });
  const rough = makeCanvas(256, 256, (g, w, h) => {
    g.fillStyle = 'rgb(228,228,228)'; g.fillRect(0, 0, w, h);
    grayNoise(g, w, h, 6000, 190, 248, rngR);
    for (let i = 0; i < 12; i++) { // 泥泞湿斑
      g.fillStyle = `rgba(96,96,96,${0.4 + rngR() * 0.4})`;
      g.beginPath(); g.ellipse(rngR() * w, rngR() * h, 18 + rngR() * 46, 10 + rngR() * 26, rngR() * 3, 0, 7); g.fill();
    }
  });
  return { map: groundTexture(), normalMap: normalFromHeight(height, 1.4), roughnessMap: texFromCanvas(rough, false) };
}

/** 裙楼 PBR：石材分格法线 + 玻璃带低粗糙度。 */
export function podiumPbr(): PbrSet {
  const rngH = seededRng(811), rngR = seededRng(812);
  const height = makeCanvas(256, 256, (g, w, h) => {
    g.fillStyle = '#8c8c8c'; g.fillRect(0, 0, w, h);
    grayNoise(g, w, h, 5000, 104, 164, rngH);
    g.fillStyle = 'rgba(40,40,40,0.9)';
    for (let y = 0; y <= h; y += 64) g.fillRect(0, y - 2, w, 4);
    g.fillRect(0, 0, 4, h); g.fillRect(w / 2 - 2, 0, 4, h);
    g.fillStyle = 'rgba(58,58,58,0.95)'; g.fillRect(18, 72, w - 36, 116); // 玻璃带凹进
    g.fillStyle = 'rgba(200,200,200,0.9)'; g.fillRect(124, 72, 8, 116);
  });
  const rough = makeCanvas(256, 256, (g, w, h) => {
    g.fillStyle = 'rgb(196,196,196)'; g.fillRect(0, 0, w, h);
    grayNoise(g, w, h, 5000, 160, 228, rngR);
    g.fillStyle = 'rgb(26,26,26)'; g.fillRect(18, 72, w - 36, 116); // 玻璃镜面
    g.fillStyle = 'rgb(120,120,120)'; g.fillRect(124, 72, 8, 116);
  });
  return { map: podiumTexture(), normalMap: normalFromHeight(height, 1.8), roughnessMap: texFromCanvas(rough, false) };
}

/**
 * 斑马线 PBR：白漆边缘自然磨损（alpha 侵蚀露出沥青）+ 轮胎污渍带 +
 * 漆面微凸法线 + 湿滑低粗糙度。替代旧版整块斑驳发灰的白矩形。
 */
export function zebraPbr(): PbrSet {
  const rng = seededRng(6161);
  const mapC = makeCanvas(256, 512, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    // 漆面主体：略带暖灰的白，纵向刷痕
    g.fillStyle = '#dde3ea'; g.fillRect(10, 8, w - 20, h - 16);
    for (let i = 0; i < 260; i++) {
      g.fillStyle = `rgba(${150 + rng() * 60},${158 + rng() * 55},${168 + rng() * 50},${0.12 + rng() * 0.2})`;
      g.fillRect(10 + rng() * (w - 20), rng() * h, 2 + rng() * 5, 14 + rng() * 60);
    }
    // 轮胎碾压污渍带（两道纵向暗带，中间较干净）
    for (const cx of [0.3, 0.7]) {
      const grad = g.createLinearGradient(cx * w - 34, 0, cx * w + 34, 0);
      grad.addColorStop(0, 'rgba(52,54,58,0)');
      grad.addColorStop(0.5, 'rgba(52,54,58,0.34)');
      grad.addColorStop(1, 'rgba(52,54,58,0)');
      g.fillStyle = grad; g.fillRect(cx * w - 34, 0, 68, h);
    }
    // 边缘磨损：沿四边密集侵蚀 + 内部零星剥落（destination-out 露出沥青）
    g.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 2600; i++) {
      const edge = rng();
      let x: number, y: number;
      if (edge < 0.62) { x = rng() < 0.5 ? 10 + rng() * rng() * 30 : w - 10 - rng() * rng() * 30; y = rng() * h; }
      else if (edge < 0.86) { x = rng() * w; y = rng() < 0.5 ? 8 + rng() * rng() * 34 : h - 8 - rng() * rng() * 34; }
      else { x = 14 + rng() * (w - 28); y = rng() * h; }
      g.fillStyle = `rgba(0,0,0,${0.55 + rng() * 0.45})`;
      g.beginPath(); g.arc(x, y, 1 + rng() * rng() * 7, 0, 7); g.fill();
    }
    // 裂纹剥落线
    g.strokeStyle = 'rgba(0,0,0,0.8)'; g.lineWidth = 2.4;
    for (let i = 0; i < 7; i++) {
      let x = rng() * w, y = rng() * h;
      g.beginPath(); g.moveTo(x, y);
      for (let j = 0; j < 5; j++) { x += (rng() - 0.5) * 44; y += rng() * 52; g.lineTo(x, y); }
      g.stroke();
    }
    g.globalCompositeOperation = 'source-over';
    // 泥沙浮尘（不发灰成片，只在边缘/裂纹附近薄薄一层）
    for (let i = 0; i < 500; i++) {
      g.fillStyle = `rgba(112,100,82,${0.1 + rng() * 0.22})`;
      const x = rng() < 0.6 ? (rng() < 0.5 ? rng() * 40 : w - rng() * 40) : rng() * w;
      g.fillRect(x, rng() * h, 2.4, 2.4);
    }
  });
  const height = makeCanvas(128, 256, (g, w, h) => {
    g.fillStyle = '#6e6e6e'; g.fillRect(0, 0, w, h); // 露出沥青处低
    g.fillStyle = '#b4b4b4'; g.fillRect(5, 4, w - 10, h - 8); // 漆面微凸
    grayNoise(g, w, h, 5000, 120, 196, rng);
  });
  const rough = makeCanvas(128, 256, (g, w, h) => {
    g.fillStyle = 'rgb(150,150,150)'; g.fillRect(0, 0, w, h); // 漆面半光，雨夜反光
    grayNoise(g, w, h, 4000, 104, 196, rng);
    for (const cx of [0.3, 0.7]) { // 轮胎带磨光
      const grad = g.createLinearGradient(cx * w - 18, 0, cx * w + 18, 0);
      grad.addColorStop(0, 'rgba(66,66,66,0)');
      grad.addColorStop(0.5, 'rgba(66,66,66,0.8)');
      grad.addColorStop(1, 'rgba(66,66,66,0)');
      g.fillStyle = grad; g.fillRect(cx * w - 18, 0, 36, h);
    }
  });
  return {
    map: texFromCanvas(mapC, true, true),
    normalMap: (() => { const t = normalFromHeight(height, 1.5); t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; return t; })(),
    roughnessMap: texFromCanvas(rough, false, true),
  };
}

/** 霓虹倒影条贴图：纵向渐变拖尾（近招牌亮、远端消散），模拟湿地面拉长反射。 */
export function streakTexture(): THREE.CanvasTexture {
  const t = canvasTex(128, 256, (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, 'rgba(255,255,255,0.95)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0.42)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    // 中央亮芯 + 两侧散射，横向高斯衰减
    for (let x = 0; x < w; x++) {
      const d = Math.abs(x - w / 2) / (w / 2);
      g.globalAlpha = Math.max(0, 1 - d * d) ** 1.6;
      g.fillRect(x, 0, 1, h);
    }
    g.globalAlpha = 1;
    // 水面波纹断裂感：横向暗纹随机切断拖尾
    const rng = seededRng(777);
    g.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 90; i++) {
      g.fillStyle = `rgba(0,0,0,${0.25 + rng() * 0.55})`;
      g.fillRect(rng() * w * 0.7, rng() * h, 18 + rng() * 60, 1.6 + rng() * 3.4);
    }
    g.globalCompositeOperation = 'source-over';
  });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/* ---------- 店面模块 / 树冠 / 横幅贴图（去书架感 + 交叉叶片卡） ---------- */

/** 叶片簇 Alpha 卡：多团叶簇 + 镂空漏光，alphaTest 免排序。 */
export function leafClusterTexture(): THREE.CanvasTexture {
  const rng = seededRng(2027);
  const t = canvasTex(256, 256, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    for (let cluster = 0; cluster < 26; cluster++) {
      const cx = 28 + rng() * (w - 56), cy = 30 + rng() * (h - 60);
      const cr = 22 + rng() * 40;
      for (let i = 0; i < 90; i++) {
        const a = rng() * Math.PI * 2, d = Math.sqrt(rng()) * cr;
        const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d * 0.82;
        const hue = 82 + rng() * 38, li = 22 + rng() * 30;
        g.fillStyle = `hsla(${hue},42%,${li}%,${0.82 + rng() * 0.18})`;
        g.save(); g.translate(x, y); g.rotate(rng() * Math.PI);
        g.beginPath(); g.ellipse(0, 0, 4 + rng() * 7, 2 + rng() * 3.4, 0, 0, 7); g.fill();
        g.restore();
      }
    }
    // 枝条暗线
    g.strokeStyle = 'rgba(52,38,26,0.85)'; g.lineWidth = 3;
    for (let i = 0; i < 7; i++) {
      g.beginPath(); g.moveTo(w / 2, h);
      g.quadraticCurveTo(w / 2 + (rng() - 0.5) * 90, h * 0.55, rng() * w, rng() * h * 0.5);
      g.stroke();
    }
  });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** A 卷帘门门面：横向帘片 + 半开底部暗口 + 涂鸦色带 + 门框。 */
export function shutterTexture(seed: number): THREE.CanvasTexture {
  const rng = seededRng(seed);
  const hues = [210, 160, 24, 350];
  const hue = hues[seed % hues.length];
  const t = scaled(512, 192, 2, (g, w, h) => {
    g.fillStyle = '#20242c'; g.fillRect(0, 0, w, h);
    const openH = [0, 34, 74][seed % 3]; // 闭 / 半开 / 大半开
    for (let y = 14; y < h - 12 - openH; y += 11) {
      const grad = g.createLinearGradient(0, y, 0, y + 11);
      grad.addColorStop(0, `hsl(${hue},14%,52%)`);
      grad.addColorStop(0.55, `hsl(${hue},12%,38%)`);
      grad.addColorStop(1, `hsl(${hue},16%,24%)`);
      g.fillStyle = grad; g.fillRect(26, y, w - 52, 10);
    }
    if (openH > 0) { // 半开露出店内暗部 + 货箱剪影
      g.fillStyle = '#0c0e12'; g.fillRect(26, h - 12 - openH, w - 52, openH);
      g.fillStyle = 'rgba(120,88,52,0.8)';
      g.fillRect(70, h - 12 - openH * 0.62, 54, openH * 0.62);
      g.fillRect(330, h - 12 - openH * 0.45, 70, openH * 0.45);
      g.fillStyle = 'rgba(255,214,150,0.5)'; g.fillRect(26, h - 14 - openH, w - 52, 3);
    }
    g.fillStyle = `hsla(${(hue + 140) % 360},72%,52%,0.75)`; // 涂鸦色带
    g.beginPath();
    g.moveTo(40, h * 0.62);
    for (let x = 40; x < w - 60; x += 36) g.lineTo(x, h * 0.62 - 16 - rng() * 22);
    g.lineTo(w - 50, h * 0.68); g.lineTo(50, h * 0.72); g.closePath(); g.fill();
    noise(g, w, h, 2600, 0.16, rng);
    g.fillStyle = '#14171d';
    g.fillRect(0, 0, 22, h); g.fillRect(w - 22, 0, 22, h); g.fillRect(0, 0, w, 12); g.fillRect(0, h - 10, w, 10);
  });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** B 内凹玻璃橱窗：深色室内 + 暖光吊灯 + 桌椅/货架剪影（不发白不过曝）。 */
export function darkInteriorTexture(seed: number): THREE.CanvasTexture {
  const rng = seededRng(seed);
  const t = scaled(512, 192, 2, (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#2a2118'); grad.addColorStop(0.55, '#1d1712'); grad.addColorStop(1, '#120e0b');
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    for (let x = 64; x < w - 30; x += 104) { // 吊灯暖光晕（克制）
      const halo = g.createRadialGradient(x, 40, 2, x, 40, 52);
      halo.addColorStop(0, 'rgba(255,205,140,0.75)'); halo.addColorStop(1, 'rgba(255,205,140,0)');
      g.fillStyle = halo; g.beginPath(); g.arc(x, 40, 52, 0, 7); g.fill();
      g.fillStyle = '#ffe2b0'; g.beginPath(); g.arc(x, 38, 4.5, 0, 7); g.fill();
      g.strokeStyle = 'rgba(20,16,12,0.9)'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 34); g.stroke();
    }
    // 后墙货架（暗色块 + 少量彩色商品，不再书架式整排亮格）
    for (let x = 34; x < w - 90; x += 118) {
      g.fillStyle = 'rgba(58,40,26,0.9)';
      g.fillRect(x, 74, 88, 5); g.fillRect(x, 108, 88, 5);
      for (const sy of [74, 108]) {
        let px = x + 4;
        while (px < x + 76) {
          const pw = 7 + rng() * 9, ph = 12 + rng() * 14;
          g.fillStyle = `hsla(${Math.floor(rng() * 360)},38%,${26 + rng() * 22}%,0.92)`;
          g.fillRect(px, sy - ph, pw, ph);
          px += pw + 3;
        }
      }
    }
    // 咖啡桌椅剪影 + 地面暖反光
    for (const tx of [120, 300, 430]) {
      g.fillStyle = 'rgba(16,12,10,0.92)';
      g.beginPath(); g.ellipse(tx, 138, 30, 7, 0, 0, 7); g.fill();
      g.fillRect(tx - 3, 138, 6, 34);
      g.fillRect(tx - 52, 128, 20, 44); g.fillRect(tx + 34, 128, 20, 44);
    }
    const floor = g.createLinearGradient(0, h - 30, 0, h);
    floor.addColorStop(0, 'rgba(255,196,130,0)'); floor.addColorStop(1, 'rgba(255,196,130,0.2)');
    g.fillStyle = floor; g.fillRect(0, h - 30, w, 30);
    // 玻璃反射斜光 + 分格框（进深感）
    g.fillStyle = 'rgba(190,220,245,0.13)';
    g.beginPath(); g.moveTo(70, h); g.lineTo(210, 0); g.lineTo(268, 0); g.lineTo(128, h); g.fill();
    g.fillStyle = '#101318';
    for (let x = 0; x <= w; x += 128) g.fillRect(x - 5, 0, 10, h);
    g.fillRect(0, 0, w, 12); g.fillRect(0, h - 12, w, 12);
  });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** C 实墙门面：石材墙 + 管道 + 海报 + 小窗（配凸出灯箱）。 */
export function solidWallTexture(seed: number): THREE.CanvasTexture {
  const rng = seededRng(seed);
  const t = scaled(512, 192, 2, (g, w, h) => {
    g.fillStyle = ['#6e6257', '#5d666e', '#74655a'][seed % 3]; g.fillRect(0, 0, w, h);
    noise(g, w, h, 5200, 0.09, rng);
    g.strokeStyle = 'rgba(0,0,0,0.28)'; g.lineWidth = 2;
    for (let y = 0; y <= h; y += 48) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
    for (let x = 0; x <= w; x += 128) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
    // 小窗（深玻璃）
    g.fillStyle = '#141a22'; g.fillRect(56, 42, 92, 96);
    const grad = g.createLinearGradient(0, 42, 0, 138);
    grad.addColorStop(0, '#7e9db4'); grad.addColorStop(1, '#24384a');
    g.fillStyle = grad; g.fillRect(62, 48, 80, 84);
    g.fillStyle = '#101318'; g.fillRect(98, 48, 7, 84);
    // 海报（原创色块+圆，不抄图）
    g.fillStyle = '#e8e2d4'; g.fillRect(300, 36, 86, 118);
    g.fillStyle = `hsl(${Math.floor(rng() * 360)},62%,48%)`;
    g.beginPath(); g.arc(343, 82, 27, 0, 7); g.fill();
    g.fillStyle = '#2b2f36';
    for (let i = 0; i < 4; i++) g.fillRect(314, 122 + i * 8, 58 - i * 9, 4);
    // 竖向管道 + 阀门
    g.fillStyle = '#3c4149'; g.fillRect(448, 0, 13, h); g.fillRect(472, 0, 9, h);
    g.fillStyle = 'rgba(255,255,255,0.16)'; g.fillRect(450, 0, 3, h);
    g.fillStyle = '#8a2f2f'; g.beginPath(); g.arc(454, 118, 11, 0, 7); g.fill();
    const grime = g.createLinearGradient(0, h - 44, 0, h);
    grime.addColorStop(0, 'rgba(16,14,12,0)'); grime.addColorStop(1, 'rgba(16,14,12,0.42)');
    g.fillStyle = grime; g.fillRect(0, h - 44, w, 44);
  });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** 竖向横幅招牌（楼体破重复，白字由实例色染色）。 */
export function bannerTexture(): THREE.CanvasTexture {
  const t = canvasTex(192, 768, (g, w, h) => {
    g.fillStyle = '#10121c'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#ffffff'; g.lineWidth = 7; g.strokeRect(12, 12, w - 24, h - 24);
    g.fillStyle = '#ffffff';
    g.font = '900 104px system-ui, "PingFang SC", "Noto Sans CJK SC", sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    '霓虹都市'.split('').forEach((ch, i) => g.fillText(ch, w / 2, 118 + i * 148));
  });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}
