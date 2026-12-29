import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import pngToIco from 'png-to-ico';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const buildDir = path.resolve(__dirname, '../build');
fs.mkdirSync(buildDir, { recursive: true });

// Pure-Node anti-aliased SDF renderer for a crisp 256x256 obsidian glass VeilNote icon (NSIS & Win32 standard max ICO size)
const SIZE = 256;
const rgba = Buffer.alloc(SIZE * SIZE * 4);

function clamp(v, lo = 0, hi = 1) {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

// Signed distance to a rounded box centered at (0,0) with half-extents (bx, by) and corner radius r
function sdRoundedBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  return (
    Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
    Math.min(Math.max(qx, qy), 0) -
    r
  );
}

// Distance to a line segment from (ax, ay) to (bx, by)
function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = clamp((pax * bax + pay * bay) / (bax * bax + bay * bay));
  return Math.hypot(pax - bax * h, pay - bay * h);
}

for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    const nx = (x + 0.5) / SIZE - 0.5; // -0.5 .. 0.5
    const ny = (y + 0.5) / SIZE - 0.5;

    // Outer squircle card
    const dBox = sdRoundedBox(nx, ny, 0.44, 0.44, 0.115);
    const alphaBox = 1 - smoothstep(-0.004, 0.004, dBox);

    if (alphaBox <= 0.001) continue;

    // Subtle dark obsidian glass radial gradient (zero blue)
    const radialTop = Math.exp(-((nx + 0.14) ** 2 + (ny + 0.24) ** 2) * 5.2);
    const radialBot = Math.exp(-((nx - 0.18) ** 2 + (ny - 0.26) ** 2) * 6.0);
    let r = 10 + radialTop * 38 + radialBot * 12;
    let g = 10 + radialTop * 38 + radialBot * 12;
    let b = 12 + radialTop * 40 + radialBot * 13;

    // Crisp metallic white specular rim border
    const rim = 1 - smoothstep(0.0, 0.013, Math.abs(dBox + 0.012));
    const topSheen = clamp(0.45 - ny * 0.9, 0.16, 0.85);
    r = r * (1 - rim * topSheen) + 255 * (rim * topSheen);
    g = g * (1 - rim * topSheen) + 255 * (rim * topSheen);
    b = b * (1 - rim * topSheen) + 255 * (rim * topSheen);

    // Inner subtle frosted glass diamond frame
    const dInner = sdRoundedBox(nx, ny, 0.365, 0.365, 0.085);
    const innerRim = (1 - smoothstep(0.0, 0.006, Math.abs(dInner))) * 0.16;
    r = r * (1 - innerRim) + 255 * innerRim;
    g = g * (1 - innerRim) + 255 * innerRim;
    b = b * (1 - innerRim) + 255 * innerRim;

    // Geometric bold "V" emblem (two crisp thick capsules meeting cleanly at bottom apex)
    const dLeft = sdSegment(nx, ny, -0.175, -0.145, 0.0, 0.175) - 0.044;
    const dRight = sdSegment(nx, ny, 0.175, -0.145, 0.0, 0.175) - 0.044;
    const dV = Math.min(dLeft, dRight);
    const vGlow = Math.exp(-Math.max(0, dV) * 18) * 0.16;
    const vMask = 1 - smoothstep(-0.004, 0.004, dV);

    // Apply soft glow then solid crisp white-silver gradient on "V"
    r = Math.min(255, r + vGlow * 255);
    g = Math.min(255, g + vGlow * 255);
    b = Math.min(255, b + vGlow * 255);

    const vShade = 255 - clamp((ny + 0.16) * 110, 0, 38);
    r = r * (1 - vMask) + vShade * vMask;
    g = g * (1 - vMask) + vShade * vMask;
    b = b * (1 - vMask) + vShade * vMask;

    // Tiny emerald stealth indicator dot at top-right inside frame
    const dDot = Math.hypot(nx - 0.245, ny + 0.245) - 0.036;
    const dotMask = 1 - smoothstep(-0.004, 0.004, dDot);
    const dotGlow = Math.exp(-Math.max(0, dDot) * 24) * 0.35;
    r = Math.min(255, r + dotGlow * 52);
    g = Math.min(255, g + dotGlow * 211);
    b = Math.min(255, b + dotGlow * 153);
    r = r * (1 - dotMask) + 52 * dotMask;
    g = g * (1 - dotMask) + 211 * dotMask;
    b = b * (1 - dotMask) + 153 * dotMask;

    const idx = (y * SIZE + x) * 4;
    rgba[idx] = Math.round(clamp(r, 0, 255));
    rgba[idx + 1] = Math.round(clamp(g, 0, 255));
    rgba[idx + 2] = Math.round(clamp(b, 0, 255));
    rgba[idx + 3] = Math.round(alphaBox * 255);
  }
}

// Encode valid PNG cleanly
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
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

const rawRows = Buffer.alloc(SIZE * (SIZE * 4 + 1));
for (let y = 0; y < SIZE; y++) {
  const rowStart = y * (SIZE * 4 + 1);
  rawRows[rowStart] = 0; // filter None
  rgba.copy(rawRows, rowStart + 1, y * SIZE * 4, (y + 1) * SIZE * 4);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

const pngBuffer = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  pngChunk('IHDR', ihdr),
  pngChunk('IDAT', zlib.deflateSync(rawRows, { level: 9 })),
  pngChunk('IEND', Buffer.alloc(0)),
]);

const pngPath = path.join(buildDir, 'icon.png');
const icoPath = path.join(buildDir, 'icon.ico');
fs.writeFileSync(pngPath, pngBuffer);

const icoBuffer = await pngToIco([pngPath]);
fs.writeFileSync(icoPath, icoBuffer);
console.log(`Generated ${pngPath} (${pngBuffer.length} bytes) and ${icoPath} (${icoBuffer.length} bytes).`);
