// 本地密钥保护：AES-256-GCM 加密配置中的敏感项，密钥文件仅当前用户可读。
// 目的：避免 token/secret 明文落库或从 API 直接读出；tamper 会导致 GCM 校验失败。
import { join } from "@std/path";
import { cfg } from "./db.ts";

const KEY_FILE = ".secret.key";
let cachedKey: CryptoKey | null = null;

async function loadKey(): Promise<CryptoKey> {
  if (cachedKey) return cachedKey;
  const path = join(cfg().dataDir, KEY_FILE);
  let raw: Uint8Array;
  try {
    const bytes = await Deno.readFile(path);
    raw = bytes.subarray(0, 32);
    if (raw.length < 32) throw new Error("bad key length");
  } catch {
    raw = crypto.getRandomValues(new Uint8Array(32));
    await Deno.writeFile(path, raw, { mode: 0o600 });
  }
  const keyBytes = new Uint8Array(raw);
  cachedKey = await crypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  return cachedKey;
}

function toB64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function fromB64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** 加密任意字符串，输出 base64(iv|tag|ciphertext) */
export async function seal(value: string): Promise<string> {
  if (!value) return "";
  const key = await loadKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const enc = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(value));
  const bytes = new Uint8Array(enc);
  const tag = bytes.subarray(bytes.length - 16);
  const ct = bytes.subarray(0, bytes.length - 16);
  const out = new Uint8Array(iv.length + tag.length + ct.length);
  out.set(iv, 0);
  out.set(tag, iv.length);
  out.set(ct, iv.length + tag.length);
  return toB64(out);
}

export async function unseal(payload: string): Promise<string> {
  if (!payload) return "";
  try {
    const key = await loadKey();
    const all = fromB64(payload);
    const iv = all.subarray(0, 12);
    const tag = all.subarray(12, 28);
    const ct = all.subarray(28);
    const combined = new Uint8Array(ct.length + tag.length);
    combined.set(ct, 0);
    combined.set(tag, ct.length);
    const dec = await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(iv) }, key, combined);
    return new TextDecoder().decode(dec);
  } catch {
    return ""; // 被篡改或密钥丢失 → 不泄露原文
  }
}

export const MASK = "••••••••";
