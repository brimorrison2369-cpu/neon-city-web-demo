// glTF/GLB 资产接入层（代码搭框架 + 外部资产）：统一加载器 + 缓存池 + 实例化约定。
//
// 接入新外部模型（建筑/车辆/路灯/树木等低多边形或风格化 GLB）的流程：
// 1. 资产来源只用免费且授权清晰的（CC0/CC BY），来源与授权记入 README。
// 2. 二进制资产经 scripts/embed-assets.mjs base64 内嵌到 src/assets/*.ts
//    （连接器推送只接受文本），运行时 modelBuffer(name) 解码，不走网络；
//    未来若改走 CDN/同源文件，用 registerGlbSource(name, url) 注册即可，
//    调用方 loadGlb(name) 不变。
// 3. 同一模型多处摆放必须走实例化：sample.ts 的 addInstancedProp()
//    （同材质子网格合并 → 每材质一个 InstancedMesh），禁止逐个 clone
//    线性增加 Draw Calls；骨骼动画人物走 SkeletonUtils.clone（数量受控）。
// 4. 模型先离线减面/压缩（gltf-transform + meshopt），三角面预算
//    全场景 ≤250k、Draw Calls ≤200，接入后跑冒烟核对 HUD 指标。
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { modelBuffer } from './assets-data';

const loader = new GLTFLoader(new THREE.LoadingManager());
loader.setMeshoptDecoder(MeshoptDecoder);

/** 外部 URL 资产注册表（预留：同源文件/CDN 直链，授权须清晰）。 */
const urlSources = new Map<string, string>();
export function registerGlbSource(name: string, url: string): void {
  urlSources.set(name, url);
  cache.delete(name);
}

/** 缓存池：同一资产只解析一次，重复请求共享同一 Promise/GLTF。 */
const cache = new Map<string, Promise<GLTF>>();
export function loadGlb(name: string): Promise<GLTF> {
  let hit = cache.get(name);
  if (!hit) {
    const url = urlSources.get(name);
    hit = url ? loader.loadAsync(url) : loader.parseAsync(modelBuffer(name), '');
    // 失败不缓存坏结果，允许后续重试/回退
    hit.catch(() => cache.delete(name));
    cache.set(name, hit);
  }
  return hit;
}

export function assetPoolStats(): { cached: string[]; urlSources: string[] } {
  return { cached: [...cache.keys()], urlSources: [...urlSources.keys()] };
}
