// 离线资产减面管线（免费工具：@gltf-transform + meshoptimizer simplify）
// 用法：node scripts/optimize-assets.mjs
// 对 public/assets/models 下指定 GLB 做 simplify + prune + meshopt 压缩，
// 输出到同目录（.opt.glb 先写临时文件，成功后替换/生成目标名），并打印减面前后三角数。
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, simplify, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import fs from 'node:fs';
import path from 'node:path';

const DIR = 'public/assets/models';
// [源文件, 输出文件, simplify ratio, error]
const JOBS = [
  ['car-concept.glb', 'car-concept.glb', 0.11, 0.01],       // 玩家车 185k -> ~26k
  ['car-concept.glb', 'car-lod.glb', 0.03, 0.08],           // 停放/交通车 -> ~8k（从已减面版再减，见下方顺序处理）
  ['fire_hydrant.glb', 'fire_hydrant.glb', 0.025, 0.06],
  ['exterior_aircon_unit.glb', 'exterior_aircon_unit.glb', 0.045, 0.05],
  ['street_lamp_01.glb', 'street_lamp_01.glb', 0.06, 0.03],
  ['metal_trash_can.glb', 'metal_trash_can.glb', 0.08, 0.04],
  ['planter_box_01.glb', 'planter_box_01.glb', 0.16, 0.008],
  ['painted_wooden_bench.glb', 'painted_wooden_bench.glb', 0.7, 0.004],
  ['character.glb', 'character.glb', 0.55, 0.002],
];

await MeshoptDecoder.ready;
await MeshoptEncoder.ready;
await MeshoptSimplifier.ready;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });

function stats(doc) {
  let tris = 0, meshes = 0;
  for (const m of doc.getRoot().listMeshes()) {
    meshes++;
    for (const p of m.listPrimitives()) {
      const idx = p.getIndices();
      tris += (idx ? idx.getCount() : p.getAttribute('POSITION').getCount()) / 3;
    }
  }
  return { meshes, tris: Math.round(tris) };
}

const results = [];
// car-lod 必须从原始 car-concept 生成：先把原文件备份到 /tmp
const carSrc = path.join(DIR, 'car-concept.glb');
const carBackup = '/tmp/neon-car-concept-original.glb';
if (!fs.existsSync(carBackup)) fs.copyFileSync(carSrc, carBackup);

for (const [srcName, outName, ratio, error] of JOBS) {
  const srcPath = srcName === 'car-concept.glb' ? carBackup : path.join(DIR, srcName);
  const outPath = path.join(DIR, outName);
  const doc = await io.read(srcPath);
  const before = stats(doc);
  const beforeBytes = fs.statSync(srcPath).size;
  await doc.transform(
    weld(),
    simplify({ simplifier: MeshoptSimplifier, ratio, error, lockBorder: !srcName.startsWith('car-') }),
    dedup(),
    prune(),
  );
  const after = stats(doc);
  const tmp = outPath + '.tmp.glb';
  await io.write(tmp, doc);
  fs.renameSync(tmp, outPath);
  const afterBytes = fs.statSync(outPath).size;
  results.push({ file: outName, before, after, beforeBytes, afterBytes });
  console.log(`${outName}: tris ${before.tris} -> ${after.tris}, meshes ${before.meshes} -> ${after.meshes}, bytes ${beforeBytes} -> ${afterBytes}`);
}
fs.writeFileSync('screenshots/optimize-report.json', JSON.stringify(results, null, 2));
console.log('report -> screenshots/optimize-report.json');
