import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync, crc32 } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const GREEN = [0x34, 0x5a, 0x48];
const WHITE = [255, 255, 255];
const SIZES = [16, 32, 48, 128];

const left = [[5.35, 4.35], [2.85, 8], [5.35, 11.65]];
const slash = [[7.25, 11.75], [8.75, 4.25]];
const right = [[10.65, 4.35], [13.15, 8], [10.65, 11.65]];
const strokes = [left, right, slash];

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([length, body, crc]);
}

function png(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const rows = [];
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(1 + width * 4);
    rgba.copy(row, 1, y * width * 4, (y + 1) * width * 4);
    rows.push(row);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function roundedRectSdf(x, y, size, radius) {
  const half = size / 2;
  const qx = Math.abs(x - half) - (half - radius);
  const qy = Math.abs(y - half) - (half - radius);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
}

function segmentDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function strokeDistance(px, py, size) {
  const scale = size / 16;
  let best = Infinity;
  for (const path of strokes) {
    for (let i = 0; i < path.length - 1; i += 1) {
      const [ax, ay] = path[i];
      const [bx, by] = path[i + 1];
      best = Math.min(best, segmentDistance(px, py, ax * scale, ay * scale, bx * scale, by * scale));
    }
  }
  return best;
}

function render(size) {
  const samples = 8;
  const radius = size * 0.22;
  const strokeRadius = (size * 1.7) / 16 / 2;
  const rgba = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let green = 0;
      let white = 0;
      const count = samples * samples;
      for (let sy = 0; sy < samples; sy += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const px = x + (sx + 0.5) / samples;
          const py = y + (sy + 0.5) / samples;
          if (roundedRectSdf(px, py, size, radius) > 0) continue;
          if (strokeDistance(px, py, size) <= strokeRadius) white += 1;
          else green += 1;
        }
      }
      const offset = (y * size + x) * 4;
      const covered = green + white;
      if (covered === 0) continue;
      const wr = white / covered;
      rgba[offset] = Math.round(WHITE[0] * wr + GREEN[0] * (1 - wr));
      rgba[offset + 1] = Math.round(WHITE[1] * wr + GREEN[1] * (1 - wr));
      rgba[offset + 2] = Math.round(WHITE[2] * wr + GREEN[2] * (1 - wr));
      rgba[offset + 3] = Math.round((covered / count) * 255);
    }
  }
  return png(size, size, rgba);
}

const icons = join(dirname(fileURLToPath(import.meta.url)), "icons");
mkdirSync(icons, { recursive: true });
for (const size of SIZES) {
  const file = join(icons, `icon${size}.png`);
  writeFileSync(file, render(size));
  console.log(file);
}
