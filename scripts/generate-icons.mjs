import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const iconsDir = path.resolve(__dirname, '..', 'public', 'icons');
fs.mkdirSync(iconsDir, { recursive: true });

// Precompute CRC32 table for PNG chunks.
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    c = crcTable[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

// Exact geometry matching assets/icon.svg (128x128 viewBox):
// 4-point concave Gemini sparkle centered at (64, 64), radius R = 55 (~7% optical margin),
// circular arc radius r = 68.2 (1.24 * R), circle centers at (64 ± 55*a, 64 ± 55*a).
const CANVAS_REF = 128;
const STAR_RADIUS = 55;
const ARC_RATIO = 1.18;
const ARC_CENTER_A = (1 + Math.sqrt(1 + 2 * (ARC_RATIO * ARC_RATIO - 1))) / 2;
const ARC_R_SQ = ARC_RATIO * ARC_RATIO;

function isInsideSparkle(x128, y128) {
  const u = Math.abs(x128 - 64) / STAR_RADIUS;
  const v = Math.abs(y128 - 64) / STAR_RADIUS;
  if (u > 1 || v > 1) return false;
  const du = u - ARC_CENTER_A;
  const dv = v - ARC_CENTER_A;
  return du * du + dv * dv >= ARC_R_SQ;
}

// Exact radial gradient stack matching assets/icon.svg (evaluated in sRGB to match SVG/browser compositing).
const RADIAL_LAYERS = [
  { cx: 64, cy: 14, r: 56, rgb: [0xea, 0x43, 0x35], midStop: 0.56, midAlpha: 0.88 }, // Top: Coral Red
  { cx: 64, cy: 114, r: 56, rgb: [0x34, 0xa8, 0x53], midStop: 0.56, midAlpha: 0.88 }, // Bottom: Emerald Green
  { cx: 14, cy: 64, r: 56, rgb: [0xfb, 0xbc, 0x04], midStop: 0.56, midAlpha: 0.88 }, // Left: Warm Gold/Yellow
  { cx: 104, cy: 64, r: 64, rgb: [0x42, 0x85, 0xf4], midStop: 0.52, midAlpha: 0.82 }, // Right: Bright Google Blue
];

function evalRadialAlpha(t, midStop, midAlpha) {
  if (t <= 0) return 1;
  if (t >= 1) return 0;
  if (t <= midStop) {
    return 1 + (midAlpha - 1) * (t / midStop);
  }
  return midAlpha * (1 - (t - midStop) / (1 - midStop));
}

function sampleSparkleRgb(x128, y128) {
  // Base Google Blue (#4285F4)
  let r = 0x42;
  let g = 0x85;
  let b = 0xf4;

  for (const layer of RADIAL_LAYERS) {
    const dx = x128 - layer.cx;
    const dy = y128 - layer.cy;
    const t = Math.sqrt(dx * dx + dy * dy) / layer.r;
    if (t >= 1) continue;
    const a = evalRadialAlpha(t, layer.midStop, layer.midAlpha);
    const inv = 1 - a;
    r = layer.rgb[0] * a + r * inv;
    g = layer.rgb[1] * a + g * inv;
    b = layer.rgb[2] * a + b * inv;
  }

  return [r, g, b];
}

function renderIconPng(size) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  // High-DPI supersampling: 16x16 (256 samples/pixel) for small sizes, 8x8 (64 samples/pixel) for 128px.
  const samples = size <= 48 ? 16 : 8;
  const totalSamples = samples * samples;
  const scale = CANVAS_REF / size;

  const raw = Buffer.alloc(size * (1 + size * 4));

  for (let y = 0; y < size; y++) {
    const rowStart = y * (1 + size * 4);
    raw[rowStart] = 0; // filter: None

    for (let x = 0; x < size; x++) {
      const px = rowStart + 1 + x * 4;
      let insideCount = 0;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;

      for (let sy = 0; sy < samples; sy++) {
        const y128 = (y + (sy + 0.5) / samples) * scale;
        for (let sx = 0; sx < samples; sx++) {
          const x128 = (x + (sx + 0.5) / samples) * scale;
          if (!isInsideSparkle(x128, y128)) continue;
          const [r, g, b] = sampleSparkleRgb(x128, y128);
          insideCount += 1;
          sumR += r;
          sumG += g;
          sumB += b;
        }
      }

      if (insideCount === 0) {
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
        continue;
      }

      // Straight (un-premultiplied) alpha from inside samples ONLY -> zero dark fringe on light or dark toolbars!
      raw[px] = Math.round(sumR / insideCount);
      raw[px + 1] = Math.round(sumG / insideCount);
      raw[px + 2] = Math.round(sumB / insideCount);
      raw[px + 3] = Math.round((insideCount / totalSamples) * 255);
    }
  }

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const size of [16, 32, 48, 128]) {
  const outPath = path.join(iconsDir, `icon${size}.png`);
  fs.writeFileSync(outPath, renderIconPng(size));
  console.log(`Generated ${outPath}`);
}
