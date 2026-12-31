# NEON CITY — 现代都市开放世界（Web Demo）

一款原创的现代都市开放世界 3D 小游戏，参考 GTA 类城市探索体验，但人物、地图、汽车、招牌与全部资产均为原创/程序化生成，不使用任何 GTA 或第三方游戏资源。

- 技术：Three.js + TypeScript + Vite + WebGL2
- 平台：手机浏览器优先（触屏），桌面键盘鼠标亦可
- 部署：GitHub Pages（`vite.config.ts` 已设 `base: './'`，含官方 Pages 部署 workflow）

## 本地运行

```bash
npm install
npm run dev        # 开发服务器
npm run build      # tsc 类型检查 + 生产构建到 dist/
npm run preview    # 预览构建产物（默认 http://localhost:4173/）
```

## 冒烟测试（无头浏览器）

```bash
npm run build
npm run preview -- --port 4173   # 另一个终端
npm run smoke                    # 检查首帧/控制台报错/触屏控件/摇杆移动/WASD/上车驾驶/昼夜雨天，并截图到 screenshots/
```

无头 Chrome 探测顺序：`CHROME_PATH` 环境变量 → 项目内 `chrome-headless-shell/`（可用 `npx @puppeteer/browsers install chrome-headless-shell@stable` 免费安装）→ 系统 chromium。注意：无头环境为 SwiftShader 软件渲染，帧率不代表真机。

## 发布到 GitHub Pages

1. 把本仓库推到 GitHub（仓库名建议 `neon-city-web-demo`）。
2. 仓库 Settings → Pages → Build and deployment → Source 选 **GitHub Actions**。
3. 推送到 `main` 分支后，`.github/workflows/deploy.yml` 会自动 `npm ci && npm run build` 并部署 `dist/`。
4. 试玩链接形如 `https://<用户名>.github.io/neon-city-web-demo/`。

## 操作说明

| 操作 | 手机 | 桌面 |
|---|---|---|
| 移动 | 左下虚拟摇杆 | WASD / 方向键 |
| 转视角 | 拖动屏幕 | 鼠标拖动（滚轮调距离） |
| 奔跑 | 「跑」按钮切换 | Shift |
| 跳跃 | 「跳」按钮 | 空格 |
| 上车 / 下车 | 靠近停着的车点「上车」/「下车」 | F |
| 驾驶 | 摇杆转向 + 油门/刹车踏板 | W/S 油门刹车，A/D 转向，空格手刹 |
| 昼夜切换 | 右上按钮（清晨/白天/黄昏/夜晚，另有自动循环） | T |
| 雨天开关 | 右上按钮（另有动态天气随机切换） | R |
| 画质 | 右上按钮：自动（自适应分辨率/阴影）/ 高 / 省电 | 同左 |

玩法：跟着黄色光柱标记点跑任务赚钱，HUD 显示金钱、任务距离与奖励；左上小地图显示道路、车辆与任务点；右下时速表（驾驶时）。

## 已实现（第一阶段 + 写实化升级中）

- 现代都市街区：道路网格、斑马线、程序化楼宇立面（窗框/窗棂/百叶/窗台/亮窗、三种年代风格）、屋顶设备、霓虹招牌（原创店名，正反面不镜像）、底层店面橱窗、路灯、行道树、远景天际线
- 第三人称人物：移动/奔跑/跳跃、四肢摆动动画、拖动旋转跟随摄像机（防穿楼拉近）
- 汽车：多辆停放车可上车驾驶（油门/刹车/倒车/转向/手刹/时速表/刹车灯/夜晚车头灯）、交通车沿车道行驶并避让、碰撞不穿楼
- NPC 行人：沿人行道绕街区行走、简单避让玩家/车辆、外观配色与步速各异
- 昼夜自动循环 + 手动切换；动态天气雨天（雨粒子、雾、湿地面反光、霓虹倒影条）
- 任务系统：连续标记点任务、奖励随距离、HUD 金钱/任务、小地图
- 手机触屏：虚拟摇杆、动作按钮分散四角、横屏优先且竖屏可玩、首帧加载状态不白屏
- 性能：限制 pixelRatio 并自适应升降、InstancedMesh（楼宇/路灯/树/招牌/斑马线等）、简单 LOD（远处 NPC 停动画、交通车藏细节）、阴影范围跟随玩家受控、HUD 实时显示 fps/draw calls/三角面

## 样板街区（方向 C 写实化，审计 I 方案已执行）

中央大道南段为高品质样板街并向南相邻街区推广：Poly Haven PBR 沥青/人行道/
砖墙/抹灰立面、玻璃窗（反射环境+半透+商铺暖光内景）/阳台/入口/雨棚/中文
霓虹招牌（单面朝街、不镜像）、Poly Haven 路灯/消防栓/空调外机/垃圾桶/花箱/
长椅 GLB（全部减面+InstancedMesh 实例化）；行道树为 Poly Haven island_tree_02
离线减面 GLB（2,879 三角/棵，alpha 叶卡）；玩家车为 Khronos CarConcept 减面
写实 GLB（185,516→19,094 三角），停放/交通车为同一模型 LOD 减面版变色
（7,603 三角，Kenney 卡通车已退役删除）；玩家与前 3 个 NPC 为 Quaternius
骨骼动画 GLB（13,744→约4,810 三角，加载失败自动回退程序化模型）。
**技术审计见 [AUDIT.md](AUDIT.md)**（审计基准与修复前证据）。
当前未部署 GitHub Pages，无手机试玩链接；截图均为本地无头浏览器。

资产内嵌说明：全部 GLB/WebP 已转 base64 内嵌到 `src/assets/*.ts`
（`scripts/embed-assets.mjs` 从本地 `public/assets/` 生成，运行时解码为
ArrayBuffer/Blob URL，不走网络请求）。`public/assets/` 二进制仅本地留档、
已被 `.gitignore` 排除，不再是运行必需；资产更新后重跑生成脚本即可。
下方素材清单与授权不变。

## 尚未完成 / 受限

- 写实程度距 GTA 级别仍有明显差距：全城建筑仍为程序化盒体+立面贴图，
  远景树仍为程序化树冠（样板街行道树为 GLB），人物为 mannequin 素模重着色
  （无真实服装/面部纹理）
- 性能实测（无头 SwiftShader，DPR 1.0）：人物近景机位约 154 Draw Calls /
  17.1 万三角面（目标 ≤200/≤25 万内）；出生点全场景机位仍高于目标，
  瓶颈为全城实例化建筑/树木/车辆总量，见最终报告实测数
- 无枪械/通缉/剧情系统；NPC 无对话与室内场景；建筑不可进入
- 真机帧率未实测（开发环境只有云端 VM + 无头软件渲染，无头 fps 不代表真机）

## 素材清单与授权

| 素材 | 来源 | 授权 |
|---|---|---|
| character.glb（人物骨骼动画，7 动画，meshopt 减面 13,744→约4,810 三角） | Quaternius Universal Animation Library 1，https://quaternius.itch.io/universal-animation-library | CC0 1.0（ZIP 内 License.txt） |
| car-concept.glb（玩家车，剪内饰+减面 185,516→19,094 三角）/ car-lod.glb（停放/交通车 LOD 7,603 三角，同源变色） | Khronos glTF Sample Assets / CarConcept，https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept ；模型与贴图 © 2024 Darmstadt Graphics Group GmbH，Eric Chadwick | **CC BY 4.0**（https://creativecommons.org/licenses/by/4.0/ ，本行即署名） |
| street_lamp_01（30,610→958 三角）/ fire_hydrant（86,316→2,424）/ exterior_aircon_unit（18,986→3,406）/ metal_trash_can（13,960→1,114）/ planter_box_01（8,094→1,294）/ painted_wooden_bench（630→440）GLB，meshopt 减面 | Poly Haven，https://polyhaven.com/models | CC0 |
| tree.glb（行道树 2,879 三角：减面树干/枝条+alpha 叶卡，512 贴图） | Poly Haven island_tree_02，作者 Rob Tuytel / Rico Cilliers，https://polyhaven.com/a/island_tree_02 | CC0 1.0 |
| asphalt_02 / concrete_pavement_02 / brick_wall_001 / plastered_wall_02 / jacaranda_tree 叶片贴图（WebP） | Poly Haven，https://polyhaven.com/textures | CC0 |
| 楼宇立面/沥青/人行道/店面/招牌/斑马线等贴图 | `src/textures.ts` Canvas 程序化绘制（256–512px） | 本项目原创 |
| 城市/远景树木/其余 NPC 模型 | `src/city.ts`、`src/characters.ts` 程序化建模 | 本项目原创 |
| Three.js / Vite / TypeScript | npm 依赖 | MIT |
| puppeteer-core（仅冒烟/审计测试） | npm devDependency | Apache-2.0 |
| @gltf-transform/* + meshoptimizer（离线减面管线 scripts/optimize-assets.mjs） | npm devDependency | MIT |

<!-- manual test deploy trigger 2026-12-31 -->
