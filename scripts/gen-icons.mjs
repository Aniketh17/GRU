// Generates GRU's PNG app icons (no image libraries): green tile with the harbour-hill mark,
// matching public/icons/favicon.svg. Run: node scripts/gen-icons.mjs
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const TOP = [0x3a, 0x5a, 0x48];
const BOTTOM = [0x23, 0x3a, 0x2d];
const MARK = [0xf3, 0xea, 0xd8];
// The mark in 34-unit space: a hill (two curves) over a waterline, drawn with a round 2.6-unit stroke.
const curve = (p0, p1, p2, p3) => Array.from({ length: 25 }, (_, i) => { const t = i / 24, m = 1 - t; return [0, 1].map((k) => m * m * m * p0[k] + 3 * m * m * t * p1[k] + 3 * m * t * t * p2[k] + t * t * t * p3[k]); });
const LINES = [[...curve([3, 23.5], [8, 23.5], [10, 13.5], [17, 13.5]), ...curve([17, 13.5], [24, 13.5], [26, 23.5], [31, 23.5])], [[7, 28.5], [27, 28.5]]];
function distance(x, y) {
  let best = Infinity;
  for (const l of LINES) for (let i = 1; i < l.length; i++) {
    const [ax, ay] = l[i - 1], [bx, by] = l[i], dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return best;
}

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function png(size, pixel) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x, y);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

/** Sample the icon at unit coords (0..64 space). Returns [r,g,b,a] or null for transparent. */
function sample(u, v, { rounded, scale }) {
  const c = 32;
  // Background tile
  if (rounded) {
    const r = 15, dx = Math.max(Math.abs(u - c) - (c - r), 0), dy = Math.max(Math.abs(v - c) - (c - r), 0);
    if (dx * dx + dy * dy > r * r) return null;
  }
  // 34-unit mark, centred and drawn at 1.3x on the 64-unit tile.
  const x = (u - c) / (1.3 * scale) + 17, y = (v - c) / (1.3 * scale) + 21;
  if (distance(x, y) <= 1.3) return MARK;
  const t = v / 64;
  return TOP.map((n, k) => n + (BOTTOM[k] - n) * t);
}

function render(size, opts) {
  const SS = 4;
  return png(size, (px, py) => {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        const u = ((px + (sx + 0.5) / SS) / size) * 64, v = ((py + (sy + 0.5) / SS) / size) * 64;
        const col = sample(u, v, opts);
        if (col) { r += col[0]; g += col[1]; b += col[2]; a += 255; }
      }
    }
    const n = SS * SS;
    return a === 0 ? [0, 0, 0, 0] : [Math.round(r / (a / 255)), Math.round(g / (a / 255)), Math.round(b / (a / 255)), Math.round(a / n)];
  });
}

const out = new URL("../apps/web/public/icons/", import.meta.url);
writeFileSync(new URL("icon-192.png", out), render(192, { rounded: true, scale: 1 }));
writeFileSync(new URL("icon-512.png", out), render(512, { rounded: true, scale: 1 }));
writeFileSync(new URL("apple-touch-icon.png", out), render(180, { rounded: false, scale: 1 }));
writeFileSync(new URL("icon-maskable-512.png", out), render(512, { rounded: false, scale: 0.78 }));
console.log("icons written");
