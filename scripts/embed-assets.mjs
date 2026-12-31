// 把 public/assets 下的 GLB/WebP 二进制转 base64 内嵌到 src/assets/*.ts。
// 原因：推送通道只接受 UTF-8 文本快照，二进制文件会被整批拒绝；
// 内嵌后源码即全部资产，GitHub Pages 构建不再依赖 public/ 二进制。
// 用法：node scripts/embed-assets.mjs（资产更新后重跑）
import { mkdirSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join, basename } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const outDir = join(root, 'src/assets');
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const ident = (name) =>
  name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9]+(.)/g, (_, c) => c.toUpperCase());

function embedGroup(subdir, recordName) {
  const dir = join(root, 'public/assets', subdir);
  const files = readdirSync(dir).filter((f) => /\.(glb|webp)$/.test(f)).sort();
  const entries = [];
  for (const file of files) {
    const b64 = readFileSync(join(dir, file)).toString('base64');
    const id = ident(file);
    // 分块拼接，避免单行超长字符串让 tsc/编辑器卡死
    const chunks = b64.match(/.{1,100000}/g) ?? [];
    const body = chunks.map((c) => `  '${c}',`).join('\n');
    writeFileSync(
      join(outDir, `${id}.ts`),
      `// ${file} 内嵌 base64（由 scripts/embed-assets.mjs 生成，勿手改）\nexport const ${id}: string = [\n${body}\n].join('');\n`,
    );
    entries.push({ file, id });
    console.log(`${file}: ${(b64.length / 1024).toFixed(0)} KiB base64`);
  }
  return entries;
}

const models = embedGroup('models');
const textures = embedGroup('textures');

const imports = [...models, ...textures]
  .map(({ id }) => `import { ${id} } from './assets/${id}';`)
  .join('\n');
const record = (name, entries) =>
  `export const ${name}: Record<string, string> = {\n` +
  entries.map(({ file, id }) => `  '${file}': ${id},`).join('\n') +
  '\n};\n';

writeFileSync(
  join(root, 'src/assets-data.ts'),
  `// 全部 GLB/WebP 资产以 base64 内嵌（由 scripts/embed-assets.mjs 生成，勿手改）。
// 运行时解码为 ArrayBuffer / Blob URL，资产不走网络请求，
// 源码快照推送到 GitHub 后 Pages 构建即可完整运行。
${imports}

${record('MODEL_DATA', models)}
${record('TEXTURE_DATA', textures)}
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
    if (!data) throw new Error(\`内嵌模型不存在: \${name}\`);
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
    if (!data) throw new Error(\`内嵌贴图不存在: \${name}\`);
    url = URL.createObjectURL(
      new Blob([base64ToArrayBuffer(data)], { type: 'image/webp' }),
    );
    urlCache.set(name, url);
  }
  return url;
}
`,
);
console.log(`done: ${models.length} models, ${textures.length} textures`);
