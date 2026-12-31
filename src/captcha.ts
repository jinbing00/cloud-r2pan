/**
 * 简易图形验证码 —— 分享页前置验证门禁。
 *
 * 流程：
 *   GET  /s/:token/captcha          生成 4 位图形验证码（SVG），存 D1，5 分钟有效
 *   POST /s/:token/captcha/verify   校验 { id, code }，通过后返回签名凭证 pass
 *   pass 有效期 24h，绑定分享 token，作为后续下载/密码解锁/预览的门禁参数
 */
import type { Env } from "./types";
import { hmacHex, safeEqual, randomHex } from "./crypto";

const CAPTCHA_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CAPTCHA_TTL_MS = 5 * 60_000; // 图形验证码 5 分钟有效
const PASS_TTL_MS = 24 * 3600_000; // 通过凭证 24 小时有效

function genCode(len = 4): string {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  let out = "";
  for (let i = 0; i < len; i++) out += CAPTCHA_CHARS[bytes[i] % CAPTCHA_CHARS.length];
  return out;
}

/** 生成 4 位字符的 SVG 图形验证码（干扰线 + 噪点 + 轻微旋转） */
export function buildCaptchaSvg(code: string): string {
  const W = 148, H = 52;
  const rndBytes = crypto.getRandomValues(new Uint8Array(256));
  let p = 0;
  const rnd = (n: number) => rndBytes[p++ % rndBytes.length] % n;
  const colors = ["#ffffff", "#dbeafe", "#e0f2fe", "#bfdbfe", "#fde68a"];
  const parts: string[] = [];

  // 背景干扰线
  for (let i = 0; i < 5; i++) {
    const x1 = rnd(W), y1 = rnd(H), x2 = rnd(W), y2 = rnd(H);
    parts.push(
      `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="rgba(255,255,255,${(0.18 + rnd(20) / 100).toFixed(2)})" stroke-width="${1 + rnd(2)}"/>`
    );
  }
  // 噪点
  for (let i = 0; i < 22; i++) {
    parts.push(`<circle cx="${rnd(W)}" cy="${rnd(H)}" r="${1 + rnd(2)}" fill="rgba(255,255,255,${(0.2 + rnd(35) / 100).toFixed(2)})"/>`);
  }
  // 字符
  const step = Math.floor((W - 20) / code.length);
  for (let i = 0; i < code.length; i++) {
    const x = 18 + i * step + rnd(4);
    const y = 34 + rnd(7) - 3;
    const rot = rnd(31) - 15;
    const color = colors[rnd(colors.length)];
    parts.push(
      `<text x="${x}" y="${y}" font-family="ui-monospace,Menlo,Consolas,monospace" font-size="27" font-weight="700" fill="${color}" text-anchor="middle" transform="rotate(${rot} ${x} ${y})">${code[i]}</text>`
    );
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="captcha">${parts.join("")}</svg>`;
}

/** 生成并保存一张验证码（返回 id 与 SVG） */
export async function createCaptcha(env: Env): Promise<{ id: string; svg: string; expiresInSec: number }> {
  const id = randomHex(12);
  const code = genCode(4);
  const now = Date.now();
  const expiresAt = now + CAPTCHA_TTL_MS;
  // 顺手清理过期记录（写入量很低，可接受）
  await env.db.prepare("DELETE FROM captcha_challenges WHERE expires_at < ?1").bind(now).run().catch(() => {});
  await env.db
    .prepare("INSERT INTO captcha_challenges(id, code, expires_at, used, created_at) VALUES(?1, ?2, ?3, 0, ?4)")
    .bind(id, code, expiresAt, now)
    .run();
  return { id, svg: buildCaptchaSvg(code), expiresInSec: Math.floor(CAPTCHA_TTL_MS / 1000) };
}

/** 校验图形验证码（成功一次即作废） */
export async function verifyCaptchaCode(
  env: Env,
  id: string,
  code: string
): Promise<{ ok: true } | { ok: false; error: "captcha_expired" | "captcha_invalid" }> {
  if (!id || !code) return { ok: false, error: "captcha_invalid" };
  const row = await env.db
    .prepare("SELECT code, expires_at, used FROM captcha_challenges WHERE id = ?1")
    .bind(id)
    .first<{ code: string; expires_at: number; used: number }>();
  if (!row || row.used || row.expires_at < Date.now()) return { ok: false, error: "captcha_expired" };
  if (!safeEqual(String(row.code).toUpperCase(), String(code).trim().toUpperCase())) {
    return { ok: false, error: "captcha_invalid" };
  }
  const r = await env.db
    .prepare("UPDATE captcha_challenges SET used = 1 WHERE id = ?1 AND used = 0")
    .bind(id)
    .run();
  if ((r.meta.changes ?? 0) === 0) return { ok: false, error: "captcha_expired" };
  return { ok: true };
}

/** 颁发通过凭证：`${过期时间戳}.${HMAC}`，绑定分享 token */
export async function issueCaptchaPass(env: Env, token: string): Promise<string> {
  const exp = Date.now() + PASS_TTL_MS;
  const sig = await hmacHex(env.admin, `cap:${token}:${exp}`);
  return `${exp}.${sig}`;
}

/** 校验通过凭证（URL 参数 v 或请求头 x-captcha-pass） */
export async function verifyCaptchaPass(env: Env, token: string, pass: string | null | undefined): Promise<boolean> {
  if (!pass) return false;
  const i = pass.indexOf(".");
  if (i < 0) return false;
  const exp = Number(pass.slice(0, i));
  if (!Number.isFinite(exp) || exp < Date.now()) return false;
  const want = await hmacHex(env.admin, `cap:${token}:${exp}`);
  return safeEqual(pass.slice(i + 1), want);
}
