// 全部 GLB/WebP 资产以 base64 内嵌（由 scripts/embed-assets.mjs 生成，勿手改）。
// 运行时解码为 ArrayBuffer / Blob URL，资产不走网络请求，
// 源码快照推送到 GitHub 后 Pages 构建即可完整运行。
import { carConcept } from './assets/carConcept';
import { carLod } from './assets/carLod';
import { character } from './assets/character';
import { exteriorAirconUnit } from './assets/exteriorAirconUnit';
import { fireHydrant } from './assets/fireHydrant';
import { metalTrashCan } from './assets/metalTrashCan';
import { outdoorTableChairSet01 } from './assets/outdoorTableChairSet01';
import { paintedWoodenBench } from './assets/paintedWoodenBench';
import { planterBox01 } from './assets/planterBox01';
import { streetLamp01 } from './assets/streetLamp01';
import { tree } from './assets/tree';
import { asphaltDiff } from './assets/asphaltDiff';
import { asphaltNor } from './assets/asphaltNor';
import { asphaltRough } from './assets/asphaltRough';
import { brickDiff } from './assets/brickDiff';
import { brickNor } from './assets/brickNor';
import { leavesDiff } from './assets/leavesDiff';
import { pavementDiff } from './assets/pavementDiff';
import { pavementNor } from './assets/pavementNor';
import { pavementRough } from './assets/pavementRough';
import { plasterDiff } from './assets/plasterDiff';
import { plasterNor } from './assets/plasterNor';

export const MODEL_DATA: Record<string, string> = {
  'car-concept.glb': carConcept,
  'car-lod.glb': carLod,
  'character.glb': character,
  'exterior_aircon_unit.glb': exteriorAirconUnit,
  'fire_hydrant.glb': fireHydrant,
  'metal_trash_can.glb': metalTrashCan,
  'outdoor_table_chair_set_01.glb': outdoorTableChairSet01,
  'painted_wooden_bench.glb': paintedWoodenBench,
  'planter_box_01.glb': planterBox01,
  'street_lamp_01.glb': streetLamp01,
  'tree.glb': tree,
};

export const TEXTURE_DATA: Record<string, string> = {
  'asphalt_diff.webp': asphaltDiff,
  'asphalt_nor.webp': asphaltNor,
  'asphalt_rough.webp': asphaltRough,
  'brick_diff.webp': brickDiff,
  'brick_nor.webp': brickNor,
  'leaves_diff.webp': leavesDiff,
  'pavement_diff.webp': pavementDiff,
  'pavement_nor.webp': pavementNor,
  'pavement_rough.webp': pavementRough,
  'plaster_diff.webp': plasterDiff,
  'plaster_nor.webp': plasterNor,
};

const bufferCache = new Map<string, ArrayBuffer>();
const urlCache = new Map<string, string>();

export function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

export function modelBuffer(name: string): ArrayBuffer {
  let buf = bufferCache.get(name);
  if (!buf) {
    const data = MODEL_DATA[name];
    if (!data) throw new Error(`内嵌模型不存在: ${name}`);
    buf = base64ToArrayBuffer(data);
    bufferCache.set(name, buf);
  }
  // GLTFLoader.parse 可能转移/修改 buffer，每次给副本
  return buf.slice(0);
}

export function textureUrl(name: string): string {
  let url = urlCache.get(name);
  if (!url) {
    const data = TEXTURE_DATA[name];
    if (!data) throw new Error(`内嵌贴图不存在: ${name}`);
    url = URL.createObjectURL(
      new Blob([base64ToArrayBuffer(data)], { type: 'image/webp' }),
    );
    urlCache.set(name, url);
  }
  return url;
}
