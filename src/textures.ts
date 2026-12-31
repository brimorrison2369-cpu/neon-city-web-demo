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

export interface FacadeSet { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture }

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
    return { map, emissive };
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
  return { map, emissive };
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
