# NEON CITY 技术审计报告（2026-12-31）

审计方式：代码逐项核查 + 本地 `vite preview`（http://localhost:4173/）+ 无头 Chromium
（SwiftShader 软件渲染，720×360 移动端模拟）实际运行，抓 Network 与 Console 日志
（原始记录：`screenshots/audit-network.json`，脚本 `scripts/audit.mjs`）。
本地无头截图**不是**手机试玩；GitHub Pages **至今未部署**（见 G）。

项目保护：审计前已把全部未提交改动做 WIP 检查点提交 `36ebc61`
（基准提交 `143c9a8` 之上），未重置/删除/覆盖任何文件。

## A. 建筑

- 全城 96 栋楼：**程序化几何体**，不是 GLB。`src/city.ts:73 buildCity()` 用
  BoxGeometry + InstancedMesh，立面为 Canvas 程序化纹理（`src/textures.ts
  facadeTextures`，256px，含窗框/窗棂/百叶/亮窗 emissive/bump），三种风格
  （暖灰石材/玻璃幕墙/砖红）。裙楼、退台、屋顶设备、阳台、空调外机（程序化
  实例）、排水管、店面橱窗、雨棚均为程序化盒体实例化。
- 样板街区（中央大道南段 z∈[-58,-2]）：`src/sample.ts:77 buildSampleStreet()`
  两侧各 4 段精细立面，墙面用 Poly Haven PBR 贴图（brick_wall_001 /
  plastered_wall_02，CC0，WebP），窗框/玻璃/阳台为 InstancedMesh 盒体，
  入口凹龛、雨棚、原创霓虹招牌、女儿墙、屋顶设备为程序化几何；
  空调外机为真 GLB（见 E）。
- 已知问题：样板街招牌在东侧立面出现文字镜像（截图 sample-character.png
  右上「霓」字反向）——平面朝向使纹理 U 方向与观看方向相反，UV/朝向问题，
  非字体问题。窗玻璃白天呈大块纯黑，质感不足。

## B. 汽车

- 玩家车（出生点旁红色跑车）：**真 GLB 写实模型** Khronos CarConcept
  `public/assets/models/car-concept.glb`（1.98MB，60 mesh，185,516 三角面），
  `src/sample.ts makeRealCar()` 归一化到长 4.55m、车头朝 -Z，保留
  WheelFrontL/R、WheelRearL/R 枢轴做转向+滚动，驾驶逻辑不变。
  审计前一任务刚接入（内饰/发动机节点已剪枝、贴图压到 512 WebP、Meshopt）。
- 停放车 4 辆：Kenney Car Kit GLB（sedan/sedan-sports/suv/taxi，
  `makeGlbCar()` 真实比例缩放+清漆材质）。**Kenney 本身是 Low Poly 卡通风格**，
  与方向 C「次世代写实」有明确差距；且其外部贴图 `Textures/colormap.png`
  **未随模型复制**，运行时 404（见 E），车身呈白色无贴图——这是截图里
  「白车」的直接原因，属集成 bug，不是模型没加载。
- 交通车 6 辆：程序化 Extrude 车身（`src/characters.ts:148 makeCar()`，
  ExtrudeGeometry 侧面轮廓+倒角、RoundedBox 屋顶/后视镜、Capsule 部件），
  非 GLB。加载失败回退时玩家/停放车也用此程序化模型。

## C. 人物

- 玩家 + 前 10 个 NPC：**真 GLB 骨骼动画** `public/assets/models/character.glb`
  （1.62MB，1 skin，13,744 三角面，7 个动画 Idle/Walk/Jog/Sprint/Jump×3），
  `src/sample.ts:338 AnimatedCharacter`，身高归一化 1.78m，材质运行时重着色
  （M_Main 服装主色 / M_Joints 深色）。运行时审计确认 `playerAnimated: true`、
  `npcAnimated: 10`、场景 SkinnedMesh 22 个、玩家组可见。
- 但 sample-character.png 近景里**人物未出现在画面中**（机位/树冠遮挡或模型
  偏移未定位），视觉可见性本轮未证实，列入 H 待查，不得宣称已验证。
- 其余 NPC（约 14 个）与回退：程序化人物 `src/characters.ts:81 makePerson()`
  （Capsule 躯干/四肢、Sphere 头、Box 配件），程序化摆动动画。
- 人物本体是 Quaternius mannequin 素模重着色，无真实服装纹理/面部细节，
  与「写实人物」仍有差距，如实说明。

## D. 树木

- **全部程序化，无 GLB 树**。`src/city.ts:337/597` 树冠为
  IcosahedronGeometry(r,1) 多团扰动+顶点色，树干 CylinderGeometry+枝条；
  树冠材质已换 Poly Haven jacaranda_tree 叶片贴图（CC0），但截图中树冠
  呈黑色尖刺状（贴图偏暗+flat shading），是当前画面低模感的主要来源之一。
- 写实树 GLB 已查 Poly Haven（CC0）：jacaranda_tree bin 约 208MB、
  pine_tree_01 约 913MB、fir_tree_01 约 464MB、tree_small_02 bin 约 93MB、
  island_tree_01 约 63MB——均为影视级几何，无法直接上手机；需离线减面
  （如 meshoptimizer simplify 到 5k–15k 三角）+ alpha 叶片后才能用，
  本审计阶段未做（按指令不替换模型）。

## E. GLB 实际加载验证（运行时证据）

Network 实测（preview 本地服务，全部 200）：

| 资源 | 状态 | 字节 |
|---|---|---|
| character.glb | 200 | 1,653,452 |
| car-concept.glb | 200 | 1,982,624 |
| sedan.glb / sedan-sports.glb / suv.glb / taxi.glb | 200 | 172,216 / 177,676 / 207,572 / 175,608 |
| street_lamp_01.glb | 200 | 274,824 |
| fire_hydrant.glb | 200 | 551,752 |
| exterior_aircon_unit.glb | 200 | 691,548 |
| metal_trash_can.glb | 200 | 449,664 |
| planter_box_01.glb | 200 | 214,492 |
| painted_wooden_bench.glb | 200 | 121,752 |
| index JS / CSS | 200 | 731,200 / 5,184 |

PBR WebP 贴图在 dist 中存在且可访问（抽查 asphalt_diff.webp 200，
382,402 字节 image/webp）；审计脚本在首帧后即读数，WebP 请求未全部
落入日志窗口，此项为抽查证据而非全量日志。

Console 实测关键行：

- `[info] [NEON CITY] sample street assets loaded`
- `[info] [NEON CITY] first frame rendered, drawCalls=414 triangles=992526`
- `[error] THREE.GLTFLoader: Couldn't load texture Textures/colormap.png` ×4
  （Kenney 四车外部贴图缺失，模型本体加载成功、贴图失败，车身白色）
- `[warn] THREE.Material: parameter 'map' has value of undefined` ×24（同上连带）

场景统计（`__NEON__.audit()` 运行时遍历）：meshes 678、visibleMeshes 642、
skinnedMeshes 22、instancedMeshes 53、assetsLoaded true。
玩家车子节点：9 个程序化部件 visible=false + 1 个 GLB 组 visible=true
（证明 GLB 已加入场景且未被低模覆盖）；玩家同理。
截图 sample-day.png 中红色 CarConcept、白色 Kenney 车、样板立面、沥青
PBR 路面均可见；sample-character.png 中红色写实车与 Poly Haven 垃圾桶可见。

性能红旗（实测）：首帧 414 Draw Calls / 992,526 三角面；人物近景机位
508 calls / 1,482,116 三角面。主因：CarConcept 185k 三角、fire_hydrant
86k 三角×2、exterior_aircon 19k 三角×约 20 个克隆、street_lamp 31k×8。
无头 SwiftShader 下截图曾超时（Page.captureScreenshot timed out），
fpsEma 34/18 为软件渲染逻辑帧，**不等于真机帧率**；真机未测。
此三角面量级对中端 Android 不可接受，下一阶段必须减面/实例化/LOD。

回退逻辑：`src/sample.ts:22 loadAssets()` 全部 GLB 以 Promise.all 加载，
任一失败整体返回 null 并 console.warn「GLB 素材加载失败，回退程序化模型」
（sample.ts:41），`src/main.ts:207-208` 据此走程序化人物/汽车；
样板街贴图与立面不依赖 GLB 成败。注意：Kenney 贴图 404 不触发回退
（GLTFLoader 仅报错），故出现白车而非回退车。

## F. 资产授权

| 资产 | 来源 | 授权 | 核实方式 |
|---|---|---|---|
| character.glb | Quaternius Universal Animation Library 1（itch.io 免费 Standard 版），剪枝保留 7 动画+Meshopt | CC0 1.0 | 下载 ZIP 内 License.txt 明文；ZIP SHA-256 cc73fc4e…3724 |
| car-concept.glb | Khronos glTF Sample Assets / CarConcept（原模型 Unity Fan 公共领域，Eric Chadwick 优化） | **CC BY 4.0**（需署名，README 已署名） | 仓库 README Legal 段实查 |
| sedan/suv/taxi 等 | Kenney Car Kit（kenney.nl/assets/car-kit） | CC0 | ZIP 内 License.txt 明文 |
| 路灯/消防栓/空调/垃圾桶/花箱/长椅 GLB + 沥青/人行道/砖墙/抹灰/叶片贴图 | Poly Haven（polyhaven.com，API 下载） | CC0 | Poly Haven 全站 CC0 声明 |
| 建筑/树木/交通车/其余 NPC/招牌 | 本项目程序化生成 | 原创 | 代码在 src/ |

说明：Quaternius 官网新版许可页与部分包页说法曾有不一致提示；本项目以
实际下载 ZIP 内附 License.txt（CC0）为准并记录在此。未发现授权不清资产；
CC BY 的 CarConcept 署名义务已写入 README。

## G. 部署状态

- **未部署**。本地仓库无 git remote（`git remote -v` 为空），从未推送；
  GitHub 上仓库据主对话核查只有 README，Pages 未发布，手机从未访问过
  部署版，无试玩链接。所有截图均为本地无头浏览器。
- 本地提交：`143c9a8`（第一阶段）→ `36ebc61`（WIP 检查点）→ 本审计提交。
- 构建产物 dist/ 为本地 `npm run build` 生成（JS 731,200 字节，
  gzip 约 199KB；public/assets 约 7.6MB 随 dist 复制）。
- 无 Service Worker（src/index.html/vite.config 无注册代码），不存在
  SW 缓存旧版问题；「手机看到旧版」不成立，因为手机从未打开过本游戏。
- Pages 就绪配置已在仓库：vite base './'、.github/workflows/deploy.yml
  （官方 Pages 流程），推送后由主对话发布。

## H. 问题及代码位置

1. Kenney 车贴图缺失白车：`public/assets/models/*.glb` 引用外部
   `Textures/colormap.png` 未复制；修法：复制贴图或把贴图内嵌进 GLB。
2. 三角面/Draw Calls 爆炸：414 calls / 993k 三角（首帧）。
   道具克隆未实例化（`src/sample.ts:63 placeProp` 逐个 clone）、
   Poly Haven 道具未减面（hydrant 86k、lamp 31k、aircon 19k×20）、
   CarConcept 185k。修法：离线 simplify 减面 + InstancedMesh + 距离 LOD。
3. 树冠黑色尖刺：`src/city.ts:337` Icosahedron 树冠 + 叶片贴图偏暗；
   需减面版真树 GLB 或重做树冠材质/光照。
4. 样板街招牌镜像：`src/sample.ts` buildSampleStreet 招牌平面朝向，
   东侧立面文字反向；修 UV 翻转或平面旋转。
5. 人物近景未入画：sample-character.png 无人物；`AnimatedCharacter`
   模型偏移/机位遮挡未定位，需下一阶段近景复核。
6. Kenney 停放车为 Low Poly 卡通，与方向 C 差距明确；交通车程序化。
7. 建筑全程序化盒体+Canvas 纹理，样板街窗玻璃纯黑，写实度有限。
8. 五张样板截图只完成 sample-day / sample-character 两张；
   sample-car/night/rain 因无头截图超时未产出（性能问题连带）。

## I. 下一阶段推荐方案（待用户审核，不自行执行）

1. 先修集成 bug：Kenney 贴图内嵌、招牌镜像、人物近景定位。
2. 资产减面管线：对 CarConcept/道具/未来树木做 meshoptimizer simplify
   + 贴图 512/256 + Meshopt，目标全场景 ≤250k 三角、≤200 Draw Calls；
   道具改 InstancedMesh，远处 NPC/车辆 LOD。
3. 树木：Poly Haven tree_small_02 或 jacaranda 离线减面到 8k–15k 三角
   做样板街行道树（实例化），全城远景保留简化树冠但重做材质。
4. 汽车：停放车逐步换 CarConcept 减面版或同级 CC0/CC BY 写实车，
   Kenney 退役；交通车用减面 GLB 实例化。
5. 建筑：样板街立面加窗玻璃反射/窗帘变化/底层商铺内透光，
   再把样板标准推广到相邻街区。
6. 性能达标后再推送 GitHub Pages 给手机试玩链接，真机测 FPS 后迭代。

未验证项：真机帧率/触屏手感、人物近景可见性、夜晚/雨天样板截图、
WebP 全量 Network 日志。以上均未宣称完成。
