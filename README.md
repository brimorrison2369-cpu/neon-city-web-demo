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

## 风格化赛博/雨夜霓虹（模块一：光照与材质管线）

美术路线已定为风格化赛博/雨夜霓虹（暗色湿滑地面、雾、辉光、强对比霓虹），
单次只改一个模块。模块一完成：

- 程序 PBR 管线（`src/textures.ts`）：路面/人行道/街区地面/建筑立面（石材/
  玻璃幕墙/砖）/裙楼/斑马线均由 Canvas 同步生成 Albedo + Normal（高度图
  Sobel 求导）+ Roughness（湿滑区域遮罩：水渍低粗糙度镜面、干区粗糙，
  雨天标量整体再降）+ Emissive（亮窗/招牌/橱窗）。斑马线为 alpha 磨损
  剥落露出沥青 + 轮胎污渍带，不再整块发灰。样板街外部 PBR 表面叠加程序
  湿滑粗糙度遮罩。
- 视觉锚点：招牌辉光片 + 湿地面纵向倒影条（模拟 Bloom，零后处理）、
  街角霓虹图腾、主路口护栏/信号灯辉光、交通锥/油桶/木箱；样板街融入
  欧式街道元素（原创组合，不照抄参考图）：深色斜雨棚、咖啡外摆桌椅、
  木花箱锥形绿植、防撞柱、复古双球路灯、立面壁灯、餐车、水果摊/报刊亭、
  自行车，玻璃反射加强。白天石材/玻璃/绿植，夜晚霓虹雨夜。
- 资产接入：`src/assets-pool.ts` 统一 glTF/GLB 加载器 + 缓存池，预留
  `registerGlbSource(name, url)` 外部资产注册；多处摆放走
  `addInstancedProp` 实例化（同材质合并 → 每材质一个 InstancedMesh），
  禁止逐个 clone 增加 Draw Calls。外部资产只用免费授权清晰的并记入本文件。
- UI：按钮文字 flex 居中、长标签换行、提示条限宽，修复「跑」按钮与
  文字重叠（验收脚本量矩形两两不交叠）。

### 性能止血 + 店面/树冠/破重复 + 资产管线实接入（2027-01-01）

- 性能：阴影贴图按需更新（太阳/玩家吸附格变化才重绘，1024/1536 受控）、
  逐像素点光源 6→3 盏霓虹 + 室内光远离关闭 + 白天关光源、透明辉光/倒影层
  白天整层隐藏、每帧分配复用、DPR 自适应（已有）。无头 SwiftShader 帧率
  不代表真机（真机此前 61fps）；同机位 draws/tris 见验收截图 HUD。
- 夜景白块根因：样板街路灯辉光 Points 缺柔光贴图成纯白方块，已修复；
  招牌/橱窗 emissive 克制、深色室内橱窗、夜空深蓝紫 + 指数雾。
- 一楼店面三模块交替：A 卷帘门（闭/半开/大半开）/ B 内凹玻璃深色橱窗 /
  C 实墙管道海报 + 凸出灯箱，统一进深边框 + 斜遮阳棚两色错开。
- 树冠：多片交叉 Alpha 镂空叶片卡（alphaTest 0.42）+ 枝干，8 三角/棵。
- 楼体破重复：竖向横幅招牌（实例色）+ 墙面空调补密 + 排水管/阳台（已有）。
- 新外部资产实接入：outdoor_table_chair_set_01（户外桌椅套装，Poly Haven
  https://polyhaven.com/a/outdoor_table_chair_set_01，CC0）9,828→4,998 三角、
  贴图 1k→512 WebP、meshopt，base64 内嵌，2 套 InstancedMesh 放置样板街。
- 后处理：UnrealBloom 半分辨率、阈值 0.9、强度 0.38，默认关（辉光片模拟），
  帧率充足自动开、掉帧/省电自动关，`__NEON__.setBloom(bool|null)` 可强制；
  ACES Filmic + FogExp2 指数雾 + 湿滑地面反射（粗糙度遮罩）。

### 窗格去重复 + 人物表面材质（2027-01-01 云端阶段）
- 建筑立面 emissive 恒画亮窗，`patchFacade` shader 按窗格哈希逐窗决定亮灭（石材 55% / 玻璃幕墙 62% / 砖楼 45%）、亮度与冷暖色温；白天逐格 ±4% 色调。横向平铺按当前面真实宽度取整，窄面窗不再挤压、转角不再切半窗；远处按像素足迹混合回平均亮窗率防摩尔纹。零新增 Draw Call/三角面/贴图采样，远景天际线同享随机亮窗，不再是纯蓝方块。
- 骨骼人物新增 `aSurface` 顶点属性，同一网格内皮肤/布料/头发/鞋革分别使用 0.48/0.88/0.62/0.38 粗糙度，金属度归零，减少塑料感；不新增网格或 Draw Call。
- 环境反射强度随昼夜与湿地面动态调整（夜里压低、雨天略升），真实光照层次更稳定。
- 验收截图：`screenshots/stage-facade-day.png`、`screenshots/stage-facade-night-rain.png`、`screenshots/stage-character.png`（无头 SwiftShader，帧率不代表真机）。
