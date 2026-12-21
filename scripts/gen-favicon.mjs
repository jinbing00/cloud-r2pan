/**
 * 生成 public/favicon.ico（蓝色云朵，多尺寸 ICO）
 * 源图：src/assets/favicon.png（白底居中的云朵）
 * 依赖 sharp（项目已有）。运行：node scripts/gen-favicon.mjs
 */
import sharp from "sharp";
import { writeFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(join(root, "src", "assets", "favicon.png"));

const sizes = [16, 24, 32, 48, 64];
const images = [];
for (const size of sizes) {
  const png = await sharp(src).resize(size, size).png().toBuffer();
  images.push({ size, png });
}

// ICO 容器：6 字节头 + N×16 字节目录项 + 各 PNG 数据
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(images.length, 4);

let offset = 6 + 16 * images.length;
const entries = [];
for (const { size, png } of images) {
  const e = Buffer.alloc(16);
  e[0] = size === 256 ? 0 : size;
  e[1] = size === 256 ? 0 : size;
  e.writeUInt16LE(1, 4);
  e.writeUInt16LE(32, 6);
  e.writeUInt32LE(png.length, 8);
  e.writeUInt32LE(offset, 12);
  offset += png.length;
  entries.push(e);
}

const ico = Buffer.concat([header, ...entries, ...images.map((i) => i.png)]);
const out = join(root, "public", "favicon.ico");
writeFileSync(out, ico);
console.log(`已生成 ${out}（${ico.length} 字节，尺寸 ${sizes.join("/")}）`);
