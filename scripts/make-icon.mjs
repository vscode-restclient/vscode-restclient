// Generates images/icon.png (256x256) and images/icon.svg with no dependency.
//
// Design: the braces of the REST Client family around two opposite arrows,
// the request going out and the response coming back, on an indigo tile. It
// was chosen in discussion #63, so that it is told apart from the original
// (white letters on a teal disc) and from rest-client-next (braces on a blue
// disc), which both stay next to it in the Marketplace. No asset of the
// original project is inherited: its icon is theirs, MIT code or not.
//
// The two paths below are the drawing. The SVG is written with them as they
// are, and the PNG is rasterised from the same text, so the two cannot differ.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_PNG = path.join(ROOT, 'images', 'icon.png');
const OUT_SVG = path.join(ROOT, 'images', 'icon.svg');

const SIZE = 256;
const UNIT = 128;
const K = SIZE / UNIT;
const SS = 4;
const RADIUS = 25;
const STROKE = 10;

const TILE = '#5146D8';
// Drawn in this order: the arrows go on top, though the two never touch.
const MARKS = [
  { // The braces.
    color: '#FFF2B8',
    d: 'M33 25C23 25 23 32 23 40V48C23 59 21 64 14 64C21 64 23 69 23 80V88C23 96 23 103 33 103'
      + 'M95 103C105 103 105 96 105 88V80C105 69 107 64 114 64C107 64 105 59 105 48V40C105 32 105 25 95 25',
  },
  { // Outbound arrow (top, pointing right) and return arrow (bottom, pointing left).
    color: '#FFC857',
    d: 'M48 40H80M68 28L80 40L68 52M80 88H48M60 76L48 88L60 100',
  },
];

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/**
 * The segments of a path written with absolute M, L, H, V and C only, which
 * is all the drawing uses. Curves are cut into short straight pieces. Anything
 * else (a closed path, a relative command, `.5`, a command short of numbers)
 * stops the script: drawn wrong in the PNG and right in the SVG, the two
 * would differ without anyone noticing.
 */
const CURVE_PIECES = 24;
function segmentsOf(d) {
  const tokens = d.match(/[MLHVC]|-?\d+(?:\.\d+)?/g) ?? [];
  if (tokens.length === 0 || tokens.join('') !== d.replace(/[\s,]+/g, '')) {
    throw new Error(`make-icon: this script does not draw the path "${d}"`);
  }
  const segments = [];
  let at = [0, 0];
  let i = 0;
  const number = () => {
    const value = Number(tokens[i++]);
    if (!Number.isFinite(value)) {
      throw new Error(`make-icon: a number is missing in the path "${d}"`);
    }
    return value;
  };
  const lineTo = (to) => { segments.push([at, to]); at = to; };
  while (i < tokens.length) {
    const command = tokens[i++];
    if (command === 'M') {
      at = [number(), number()];
    } else if (command === 'L') {
      lineTo([number(), number()]);
    } else if (command === 'H') {
      lineTo([number(), at[1]]);
    } else if (command === 'V') {
      lineTo([at[0], number()]);
    } else if (command === 'C') {
      const p0 = at, p1 = [number(), number()], p2 = [number(), number()], p3 = [number(), number()];
      for (let n = 1; n <= CURVE_PIECES; n++) {
        const t = n / CURVE_PIECES, u = 1 - t;
        lineTo([0, 1].map((c) => u * u * u * p0[c] + 3 * u * u * t * p1[c] + 3 * u * t * t * p2[c] + t * t * t * p3[c]));
      }
    } else {
      throw new Error(`make-icon: "${command}" is not a path command this script draws`);
    }
  }
  return segments;
}

const sdRoundRect = (x, y, w, h, r) => {
  const qx = Math.abs(x - w / 2) - (w / 2 - r);
  const qy = Math.abs(y - h / 2) - (h / 2 - r);
  return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - r;
};
const sdSegment = (px, py, [[ax, ay], [bx, by]]) => {
  const vx = bx - ax, vy = by - ay, wx = px - ax, wy = py - ay;
  const length2 = vx * vx + vy * vy;
  const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, (wx * vx + wy * vy) / length2));
  return Math.hypot(wx - t * vx, wy - t * vy);
};

// A stroke with round caps and round joins is every point closer to the path
// than half its width, which is what the SVG asks for.
const tile = rgb(TILE);
const marks = MARKS.map((mark) => ({ color: rgb(mark.color), segments: segmentsOf(mark.d) }));

const W = SIZE * SS;
const rgba = new Uint8ClampedArray(W * W * 4);
for (let j = 0; j < W; j++) {
  for (let i = 0; i < W; i++) {
    const x = (i + 0.5) / SS / K, y = (j + 0.5) / SS / K;
    let r = 0, g = 0, b = 0, a = 0;
    if (sdRoundRect(x, y, UNIT, UNIT, RADIUS) <= 0) {
      [r, g, b] = tile; a = 255;
      for (const mark of marks) {
        if (mark.segments.some((segment) => sdSegment(x, y, segment) <= STROKE / 2)) {
          [r, g, b] = mark.color;
        }
      }
    }
    const o = (j * W + i) * 4;
    rgba[o] = r; rgba[o + 1] = g; rgba[o + 2] = b; rgba[o + 3] = a;
  }
}

const px = new Uint8Array(SIZE * SIZE * 4);
for (let j = 0; j < SIZE; j++) {
  for (let i = 0; i < SIZE; i++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sj = 0; sj < SS; sj++) for (let si = 0; si < SS; si++) {
      const o = ((j * SS + sj) * W + (i * SS + si)) * 4;
      const al = rgba[o + 3] / 255;
      r += rgba[o] * al; g += rgba[o + 1] * al; b += rgba[o + 2] * al; a += al;
    }
    const n = SS * SS;
    const o = (j * SIZE + i) * 4;
    if (a > 0) { px[o] = Math.round(r / a); px[o + 1] = Math.round(g / a); px[o + 2] = Math.round(b / a); }
    px[o + 3] = Math.round((a / n) * 255);
  }
}

const crcTable = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0); ihdr.writeUInt32BE(SIZE, 4); ihdr[8] = 8; ihdr[9] = 6;
const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
for (let j = 0; j < SIZE; j++) {
  raw[j * (SIZE * 4 + 1)] = 0;
  Buffer.from(px.buffer, j * SIZE * 4, SIZE * 4).copy(raw, j * (SIZE * 4 + 1) + 1);
}
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))
]);
fs.mkdirSync(path.dirname(OUT_PNG), { recursive: true });
fs.writeFileSync(OUT_PNG, png);

fs.writeFileSync(OUT_SVG, [
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${UNIT} ${UNIT}" width="${SIZE}" height="${SIZE}">`,
  `  <rect width="${UNIT}" height="${UNIT}" rx="${RADIUS}" fill="${TILE}"/>`,
  ...MARKS.map((mark) => `  <path d="${mark.d}" fill="none" stroke="${mark.color}" stroke-width="${STROKE}" stroke-linecap="round" stroke-linejoin="round"/>`),
  '</svg>', ''
].join('\n'));
console.log(`icon written: ${OUT_PNG} (${png.length} bytes)`);
