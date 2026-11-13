import "server-only";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { generateImage, type ImageModel } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { createGoogle } from "@ai-sdk/google";
import { createXai } from "@ai-sdk/xai";
import { createTogetherAI } from "@ai-sdk/togetherai";
import { createFireworks } from "@ai-sdk/fireworks";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { DATA_DIR } from "@/db";
import type { StoredImage } from "@/db/schema";
import { getProvider } from "@/lib/providers";
import { describeError } from "./call-model";
import { providerKey } from "./env";

export const IMAGES_DIR = path.join(DATA_DIR, "images");

/* ---------------------------------------------------------------- */
/* Files                                                             */
/* ---------------------------------------------------------------- */

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };
export const MEDIA_TYPE: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };

/** Image files are named by content hash, so this is the only shape a valid name can take. */
export const IMAGE_NAME = /^[a-f0-9]{24}\.(png|jpg|webp|gif)$/;

export function imagePath(file: string): string {
  if (!IMAGE_NAME.test(file)) throw new Error("Bad image name");
  return path.join(IMAGES_DIR, file);
}

export function readImage(img: Pick<StoredImage, "file">): Buffer {
  return fs.readFileSync(imagePath(img.file));
}

/** Save bytes under their hash. Saving the same image twice is free. */
export function saveImage(bytes: Uint8Array, mediaType?: string): StoredImage {
  const buf = Buffer.from(bytes);
  const type = sniffType(buf) ?? mediaType ?? "image/png";
  const ext = EXT[type] ?? "png";
  const file = `${crypto.createHash("sha256").update(buf).digest("hex").slice(0, 24)}.${ext}`;
  fs.mkdirSync(IMAGES_DIR, { recursive: true });
  const p = path.join(IMAGES_DIR, file);
  if (!fs.existsSync(p)) fs.writeFileSync(p, buf);
  const size = imageSize(buf);
  return { file, mediaType: type, width: size?.width ?? null, height: size?.height ?? null, bytes: buf.length };
}

function sniffType(b: Buffer): string | null {
  if (b.length > 8 && b.readUInt32BE(0) === 0x89504e47) return "image/png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b.length > 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (b.length > 6 && b.toString("ascii", 0, 3) === "GIF") return "image/gif";
  return null;
}

/** Width and height from the file header, for PNG, JPEG, WebP and GIF. */
export function imageSize(b: Buffer): { width: number; height: number } | null {
  try {
    const type = sniffType(b);
    if (type === "image/png") return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
    if (type === "image/gif") return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
    if (type === "image/webp") {
      const chunk = b.toString("ascii", 12, 16);
      if (chunk === "VP8X") return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
      if (chunk === "VP8 ") return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
      if (chunk === "VP8L") {
        const bits = b.readUInt32LE(21);
        return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
      }
    }
    if (type === "image/jpeg") {
      let i = 2;
      while (i < b.length) {
        if (b[i] !== 0xff) return null;
        const marker = b[i + 1];
        const len = b.readUInt16BE(i + 2);
        // Start-of-frame markers carry the size (C4, C8 and CC are something else).
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
        i += 2 + len;
      }
    }
  } catch {
    /* fall through */
  }
  return null;
}

/** tEXt chunks from a PNG. The mock painter uses these to say what it drew. */
export function pngText(b: Buffer): Record<string, string> {
  const out: Record<string, string> = {};
  if (sniffType(b) !== "image/png") return out;
  let i = 8;
  while (i + 8 < b.length) {
    const len = b.readUInt32BE(i);
    const type = b.toString("ascii", i + 4, i + 8);
    if (type === "tEXt") {
      const data = b.subarray(i + 8, i + 8 + len);
      const nul = data.indexOf(0);
      if (nul > 0) out[data.toString("latin1", 0, nul)] = data.toString("latin1", nul + 1);
    }
    if (type === "IEND") break;
    i += 12 + len;
  }
  return out;
}

/* ---------------------------------------------------------------- */
/* Calling image models                                              */
/* ---------------------------------------------------------------- */

export function imageModel(providerId: string, modelId: string): ImageModel {
  const p = getProvider(providerId);
  if (!p) throw new Error(`Unknown provider "${providerId}"`);
  const apiKey = providerKey(p);
  if (p.keyEnv && !apiKey) throw new Error(`${p.name} has no API key. Set ${p.keyEnv} in .env.local.`);
  switch (p.id) {
    case "openai":
      return createOpenAI({ apiKey }).image(modelId);
    case "google":
      return createGoogle({ apiKey }).image(modelId);
    case "xai":
      return createXai({ apiKey }).image(modelId);
    case "together":
      return createTogetherAI({ apiKey }).image(modelId);
    case "fireworks":
      return createFireworks({ apiKey }).image(modelId);
    case "openrouter":
      return createOpenRouter({ apiKey }).imageModel(modelId);
    default:
      throw new Error(`${p.name} image models aren't supported yet.`);
  }
}

export interface ImageRequest {
  providerId: string;
  modelId: string;
  prompt: string;
  /** Input images, for edits. */
  inputImages?: Buffer[];
  size?: string;
  aspectRatio?: string;
  seed?: number;
  signal?: AbortSignal;
}

export interface ImageResult {
  images: StoredImage[];
  inputTokens: number | null;
  outputTokens: number | null;
  latencyMs: number;
}

export async function callImageModel(req: ImageRequest): Promise<ImageResult> {
  const started = performance.now();
  if (req.providerId === "mock") {
    const r = await mockPaint(req);
    return { ...r, latencyMs: Math.round(performance.now() - started) };
  }
  try {
    const r = await generateImage({
      model: imageModel(req.providerId, req.modelId),
      prompt: req.inputImages?.length ? { text: req.prompt, images: req.inputImages } : req.prompt,
      n: 1,
      size: req.size as `${number}x${number}` | undefined,
      aspectRatio: req.aspectRatio as `${number}:${number}` | undefined,
      seed: req.seed,
      maxRetries: 3,
      abortSignal: req.signal,
    });
    const images = r.images.map((f) => saveImage(f.uint8Array, f.mediaType));
    if (!images.length) throw new Error("The model returned no image.");
    return { images, inputTokens: r.usage?.inputTokens ?? null, outputTokens: r.usage?.outputTokens ?? null, latencyMs: Math.round(performance.now() - started) };
  } catch (err) {
    throw new Error(describeError(err));
  }
}

/* ---------------------------------------------------------------- */
/* Mock painter: draws a small PNG so image suites run without keys  */
/* ---------------------------------------------------------------- */

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      reject(new Error("Aborted"));
    });
  });

function dims(size?: string, aspect?: string, square = false): [number, number] {
  if (square) return [512, 512];
  const s = size?.match(/^(\d+)x(\d+)$/);
  if (s) {
    const w = +s[1];
    const h = +s[2];
    const k = 640 / Math.max(w, h);
    return [Math.round(w * k), Math.round(h * k)];
  }
  const a = aspect?.match(/^(\d+):(\d+)$/);
  if (a) {
    const r = +a[1] / +a[2];
    return r >= 1 ? [640, Math.round(640 / r)] : [Math.round(640 * r), 640];
  }
  return [512, 512];
}

/** Text the prompt asks to appear in the image: anything in quotes. */
export function quotedText(prompt: string): string | null {
  const parts = [...prompt.matchAll(/[“"]([^”"]{1,40})[”"]/g)].map((m) => m[1]).slice(0, 4);
  return parts.length ? parts.join(" ") : null;
}

async function mockPaint(req: ImageRequest): Promise<Omit<ImageResult, "latencyMs">> {
  const sloppy = req.modelId === "smudge";
  await sleep((sloppy ? 300 : 700) + Math.random() * 400, req.signal);
  const [w, h] = dims(req.size, req.aspectRatio, sloppy);
  const seed = crypto.createHash("md5").update(req.modelId + req.prompt).digest();
  let text = quotedText(req.prompt);
  // Smudge garbles text the way older image models do.
  if (text && sloppy) text = text.replace(/[AEIOU]/i, (c) => (c === c.toUpperCase() ? "Q" : "q")).replace(/(\w)(\w)$/, "$2$1");
  const png = drawPng(w, h, seed, text?.toUpperCase() ?? null, sloppy, {
    "evalbench:text": text ?? "",
    "evalbench:quality": sloppy ? "4" : "8",
    "evalbench:prompt": req.prompt.slice(0, 300),
  });
  return { images: [saveImage(png, "image/png")], inputTokens: Math.ceil(req.prompt.length / 4), outputTokens: null };
}

// 5×7 bitmap font: each glyph is 7 rows of 5 bits.
const FONT: Record<string, number[]> = (() => {
  const src: Record<string, string> = {
    A: "0e11111f111111", B: "1e11111e11111e", C: "0e11101010110e", D: "1e11111111111e", E: "1f10101e10101f", F: "1f10101e101010", G: "0e11101711110f",
    H: "1111111f111111", I: "0e04040404040e", J: "0702020202120c", K: "11121418141211", L: "1010101010101f", M: "111b1515111111", N: "11111915131111",
    O: "0e11111111110e", P: "1e11111e101010", Q: "0e111111151209", R: "1e11111e141211", S: "0f10100e01011e", T: "1f040404040404", U: "1111111111110e",
    V: "11111111110a04", W: "11111115151b11", X: "11110a040a1111", Y: "11110a04040404", Z: "1f01020408101f", "0": "0e11131519110e", "1": "040c040404040e",
    "2": "0e11010204081f", "3": "1f02040201110e", "4": "02060a121f0202", "5": "1f101e0101110e", "6": "0608101e11110e", "7": "1f010204080808", "8": "0e11110e11110e",
    "9": "0e11110f01020c", "!": "04040404040004", "?": "0e110102040004", ".": "0000000000000c", ",": "00000000000408", "'": "04040800000000", "-": "0000001f000000",
    ":": "000c0c000c0c00", "&": "0c12140812150d", "$": "040f140e051e04", "%": "18190204081303", "/": "00010204081000", "#": "0a0a1f0a1f0a0a", " ": "00000000000000",
  };
  return Object.fromEntries(Object.entries(src).map(([k, v]) => [k, Array.from({ length: 7 }, (_, i) => parseInt(v.slice(i * 2, i * 2 + 2), 16))]));
})();

function drawPng(w: number, h: number, seed: Buffer, text: string | null, sloppy: boolean, meta: Record<string, string>): Buffer {
  const px = Buffer.alloc(w * h * 3);
  const hue = (seed[0] / 255) * 360;
  const c1 = hsl(hue, 0.55, 0.62);
  const c2 = hsl((hue + 40) % 360, 0.6, 0.28);
  const set = (x: number, y: number, c: number[]) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const i = (y * w + x) * 3;
    px[i] = c[0];
    px[i + 1] = c[1];
    px[i + 2] = c[2];
  };
  // Sky-to-ground gradient.
  for (let y = 0; y < h; y++) {
    const t = y / h;
    const c = c1.map((v, k) => Math.round(v + (c2[k] - v) * t));
    for (let x = 0; x < w; x++) set(x, y, c);
  }
  // A sun and some hills.
  const sun = hsl((hue + 180) % 360, 0.8, 0.7);
  const sx = Math.round(w * (0.2 + (seed[1] / 255) * 0.6));
  const sy = Math.round(h * 0.28);
  const r = Math.round(Math.min(w, h) * 0.1);
  for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r) set(sx + x, sy + y, sun);
  for (let k = 0; k < 3; k++) {
    const hill = hsl((hue + 90 + k * 25) % 360, 0.45, 0.32 - k * 0.06);
    const base = h * (0.62 + k * 0.1);
    const amp = h * 0.08;
    const freq = (1 + seed[2 + k] / 128) / w;
    for (let x = 0; x < w; x++) {
      const top = Math.round(base - amp * Math.sin(x * freq * Math.PI * 2 + seed[5 + k]));
      for (let y = top; y < h; y++) set(x, y, hill);
    }
  }
  // A sign with the requested text.
  if (text) {
    const scale = Math.max(2, Math.floor(Math.min((w * 0.8) / (text.length * 6), h / 14)));
    const tw = text.length * 6 * scale;
    const th = 7 * scale;
    const x0 = Math.round((w - tw) / 2);
    const y0 = Math.round(h * 0.45 - th / 2);
    const pad = scale * 2;
    for (let y = y0 - pad; y < y0 + th + pad; y++) for (let x = x0 - pad; x < x0 + tw + pad; x++) set(x, y, [245, 240, 228]);
    const ink = [40, 32, 30];
    [...text].forEach((ch, i) => {
      const g = FONT[ch] ?? FONT["?"];
      for (let row = 0; row < 7; row++)
        for (let col = 0; col < 5; col++)
          if (g[row] & (1 << (4 - col)))
            for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) set(x0 + (i * 6 + col) * scale + dx, y0 + row * scale + dy + (sloppy && i % 2 ? scale : 0), ink);
    });
  }
  // Smudge leaves noise everywhere.
  if (sloppy) for (let i = 0; i < w * h * 0.04; i++) set(Math.floor(Math.random() * w), Math.floor(Math.random() * h), [128, 128, 128]);
  return encodePng(w, h, px, meta);
}

function hsl(h: number, s: number, l: number): number[] {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

export function encodePng(w: number, h: number, rgb: Buffer, meta: Record<string, string> = {}): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  const texts = Object.entries(meta).map(([k, v]) => chunk("tEXt", Buffer.from(`${k}\0${v}`, "latin1")));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), ...texts, chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
