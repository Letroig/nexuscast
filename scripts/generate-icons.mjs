/**
 * Pure Node.js icon generator for NexusCast (zero native dependencies).
 * Generates sleek gradient PNG icons (192x192, 256x256, 512x512) and Windows .ico
 * for both the Mobile PWA and Electron Windows Desktop app.
 */
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function createPngBuffer(size, drawPixel) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = drawPixel(x / size, y / size);
      const p = rowStart + 1 + x * 4;
      raw[p] = Math.max(0, Math.min(255, Math.round(r)));
      raw[p + 1] = Math.max(0, Math.min(255, Math.round(g)));
      raw[p + 2] = Math.max(0, Math.min(255, Math.round(b)));
      raw[p + 3] = Math.max(0, Math.min(255, Math.round(a)));
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 9 });
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function inRoundedRect(u, v, x0, y0, w, h, r) {
  const x1 = x0 + w;
  const y1 = y0 + h;
  if (u < x0 || u > x1 || v < y0 || v > y1) return false;
  const cx = Math.max(x0 + r, Math.min(u, x1 - r));
  const cy = Math.max(y0 + r, Math.min(v, y1 - r));
  const dx = u - cx;
  const dy = v - cy;
  return dx * dx + dy * dy <= r * r;
}

function drawNexusIcon(u, v) {
  // Rounded app badge
  if (!inRoundedRect(u, v, 0.02, 0.02, 0.96, 0.96, 0.22)) {
    return [0, 0, 0, 0];
  }

  // Blurple -> Purple -> Pink gradient background
  const t = (u * 0.65 + v * 0.35);
  let r = 88 + (236 - 88) * Math.pow(t, 1.35);
  let g = 101 + (72 - 101) * t;
  let b = 242 + (153 - 242) * Math.pow(t, 1.5);

  // Outer monitor bezel (white)
  if (inRoundedRect(u, v, 0.16, 0.22, 0.68, 0.44, 0.065)) {
    r = 245; g = 247; b = 255;
  }

  // Inner dark screen
  if (inRoundedRect(u, v, 0.215, 0.275, 0.57, 0.33, 0.035)) {
    r = 30; g = 31; b = 34;

    // Play/Stream triangle inside screen
    const px = u - 0.44;
    const py = v - 0.44;
    if (px >= 0 && px <= 0.15 && Math.abs(py) <= (0.15 - px) * 0.56) {
      r = 88; g = 101; b = 242;
    }

    // Green live status dot inside top-right of screen
    const dx = u - 0.71;
    const dy = v - 0.34;
    if (dx * dx + dy * dy <= 0.028 * 0.028) {
      r = 35; g = 165; b = 90;
    }
  }

  // Monitor stand neck
  if (inRoundedRect(u, v, 0.38, 0.695, 0.24, 0.045, 0.02)) {
    r = 240; g = 242; b = 255;
  }
  // Monitor base
  if (inRoundedRect(u, v, 0.30, 0.755, 0.40, 0.045, 0.022)) {
    r = 225; g = 230; b = 250;
  }

  return [r, g, b, 255];
}

// Wrap a 256x256 PNG into a valid Windows .ICO container
function createIcoFromPng(pngBuf) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type 1 = ICO
  header.writeUInt16LE(1, 4); // 1 image

  const dir = Buffer.alloc(16);
  dir[0] = 0; // 0 means 256px width
  dir[1] = 0; // 0 means 256px height
  dir[2] = 0; // palette
  dir[3] = 0; // reserved
  dir.writeUInt16LE(1, 4); // color planes
  dir.writeUInt16LE(32, 6); // bpp
  dir.writeUInt32LE(pngBuf.length, 8); // size
  dir.writeUInt32LE(22, 12); // offset (6 + 16)

  return Buffer.concat([header, dir, pngBuf]);
}

const png192 = createPngBuffer(192, drawNexusIcon);
const png256 = createPngBuffer(256, drawNexusIcon);
const png512 = createPngBuffer(512, drawNexusIcon);
const ico256 = createIcoFromPng(png256);

fs.writeFileSync(path.join(ROOT, 'client', 'public', 'icon-192.png'), png192);
fs.writeFileSync(path.join(ROOT, 'client', 'public', 'icon-512.png'), png512);
fs.writeFileSync(path.join(ROOT, 'desktop', 'build', 'icon.png'), png256);
fs.writeFileSync(path.join(ROOT, 'desktop', 'build', 'icon.ico'), ico256);

console.log('Icones gerados com sucesso: icon-192.png, icon-512.png, icon.png e icon.ico!');
