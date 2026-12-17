/**
 * 构建时生成版本信息 -> src/version.ts
 * 触发方式（二选一）：
 *   1) 本地：package.json 的 predev / predeploy 钩子
 *   2) Cloudflare Workers Builds：控制台 Build command 填 `node scripts/gen-version.mjs`
 *      （Workers Builds 不读 npm 钩子，也不读 wrangler 的 build.command）
 *
 * Workers Builds 会自动注入 WORKERS_CI_COMMIT_SHA，优先使用它；不依赖 .git 是否存在。
 * 部署产物无 .git，因此必须在构建阶段把 hash 固化进 bundle。
 */
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function resolveHash() {
  // 1) Cloudflare Workers Builds 自动注入（最可靠，与本地/CI 无关）
  const cf = process.env.WORKERS_CI_COMMIT_SHA || process.env.CF_PAGES_COMMIT_SHA;
  if (cf) return cf.trim().slice(0, 7);

  // 2) 本地 git
  try {
    return execSync('git rev-parse --short HEAD', { cwd: root, encoding: 'utf8' }).trim();
  } catch {
    // 3) 兜底：手动指定
    return (process.env.COMMIT_HASH || 'unknown').trim().slice(0, 7);
  }
}

const hash = resolveHash();
const content = `// 自动生成，请勿手动修改（由 scripts/gen-version.mjs 生成）
export const COMMIT_HASH = ${JSON.stringify(hash)};
`;

writeFileSync(join(root, 'src', 'version.ts'), content, 'utf8');
console.log(`[gen-version] COMMIT_HASH = ${hash}`);
