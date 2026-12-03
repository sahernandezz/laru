/**
 * Visual regression of a story: each step's screenshot against the one its approved run left. Screenshots are PNGs
 * of 8-bit RGB or RGBA, not interlaced (what Chromium, ffmpeg and the phones write), read and written here with zlib;
 * two compare by the share of their pixels where a channel moved more than a tolerance. Pure: the caller reads and
 * writes the files.
 */
import { crc32, deflateSync, inflateSync } from 'node:zlib';

/** Pixels as RGBA, 4 bytes each, row after row. */
export interface Image {
  width: number;
  height: number;
  data: Uint8Array;
  /**
   * Boxes (`[x, y, width, height]`, in pixels) of what Laru drew over the page as it was shot (the caption, the cursor,
   * a click's ring): the screen is shot as the video shows it, and a comparison leaves these out. Kept in the PNG, in a
   * `ks-drawn` text chunk, so every copy of the screenshot carries them.
   */
  drawn?: number[][];
}

/** How far a channel may move (of 255) and still be the same pixel: antialiasing and a video's compression, not a change. */
export const VISUAL_TOLERANCE = 16;
const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const DRAWN = 'ks-drawn\0';
/** A `ks-drawn` chunk's boxes: only four finite numbers each, whatever else the text says. */
const boxesOf = (text: string): number[][] => {
  try { const v: unknown = JSON.parse(text); return Array.isArray(v) ? v.filter((b): b is number[] => Array.isArray(b) && b.length === 4 && b.every(Number.isFinite)) : []; } catch { return []; }
};

const paeth = (a: number, b: number, c: number) => {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

export function decodePng(buf: Buffer): Image {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(SIG)) throw new Error('not a PNG');
  let width = 0, height = 0, depth = 0, type = -1, interlace = 0, drawn: number[][] = [];
  const idat: Buffer[] = [];
  for (let at = 8; at + 8 <= buf.length;) {
    const len = buf.readUInt32BE(at), kind = buf.toString('latin1', at + 4, at + 8), body = buf.subarray(at + 8, at + 8 + len);
    if (kind === 'IHDR') { width = body.readUInt32BE(0); height = body.readUInt32BE(4); depth = body[8]; type = body[9]; interlace = body[12]; }
    else if (kind === 'IDAT') idat.push(body);
    else if (kind === 'tEXt' && body.toString('latin1', 0, DRAWN.length) === DRAWN) drawn = boxesOf(body.toString('latin1', DRAWN.length));
    else if (kind === 'IEND') break;
    at += 12 + len;
  }
  const ch = type === 2 ? 3 : type === 6 ? 4 : 0;
  if (depth !== 8 || !ch || interlace) throw new Error(`a PNG of bit depth ${depth}, color type ${type}${interlace ? ', interlaced' : ''}: only 8-bit RGB and RGBA are compared`);
  const raw = inflateSync(Buffer.concat(idat)), stride = width * ch;
  if (raw.length < (stride + 1) * height) throw new Error('a PNG cut short');
  const data = new Uint8Array(width * height * 4);
  let prev = new Uint8Array(stride), row = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const o = y * (stride + 1), f = raw[o];
    if (f > 4) throw new Error(`a PNG row with filter ${f}`);
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? row[x - ch] : 0, b = prev[x], c = x >= ch ? prev[x - ch] : 0;
      row[x] = (raw[o + 1 + x] + (f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? paeth(a, b, c) : 0)) & 255;
    }
    for (let x = 0, d = y * width * 4; x < width; x++, d += 4) {
      const s = x * ch;
      data[d] = row[s]; data[d + 1] = row[s + 1]; data[d + 2] = row[s + 2]; data[d + 3] = ch === 4 ? row[s + 3] : 255;
    }
    [prev, row] = [row, prev];
  }
  return { width, height, data, ...(drawn.length ? { drawn } : {}) };
}

const chunk = (kind: string, body: Buffer) => {
  const head = Buffer.alloc(8), tail = Buffer.alloc(4);
  head.writeUInt32BE(body.length, 0);
  head.write(kind, 4, 'latin1');
  tail.writeUInt32BE(crc32(body, crc32(head.subarray(4))), 0);
  return Buffer.concat([head, body, tail]);
};

/** An RGBA PNG, every row unfiltered, with its drawn boxes when it has them. */
export function encodePng(img: Image): Buffer {
  const stride = img.width * 4, raw = Buffer.alloc((stride + 1) * img.height);
  for (let y = 0; y < img.height; y++) raw.set(img.data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.width, 0);
  ihdr.writeUInt32BE(img.height, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const drawn = img.drawn?.length ? [chunk('tEXt', Buffer.from(DRAWN + JSON.stringify(img.drawn), 'latin1'))] : [];
  return Buffer.concat([SIG, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), ...drawn, chunk('IEND', Buffer.alloc(0))]);
}

/**
 * How a screenshot differs from its baseline: the share (0 to 1) of the pixels it compares where a channel moved more
 * than `tolerance`, and the newer one faded with those pixels in red. What Laru drew over either (`drawn`) is not
 * compared. Screens of another size are wholly different, with no image.
 */
export function diffImages(was: Image, now: Image, tolerance = VISUAL_TOLERANCE): { share: number; pixels: number; diff?: Image } {
  if (was.width !== now.width || was.height !== now.height) return { share: 1, pixels: now.width * now.height };
  const a = was.data, b = now.data, out = new Uint8Array(b.length), w = now.width, skip = new Uint8Array(w * now.height);
  for (const [x, y, bw, bh] of [...(was.drawn ?? []), ...(now.drawn ?? [])]) {
    const x0 = Math.max(0, Math.floor(x)), x1 = Math.min(w, Math.ceil(x + bw));
    if (x1 > x0) for (let r = Math.max(0, Math.floor(y)); r < Math.min(now.height, Math.ceil(y + bh)); r++) skip.fill(1, r * w + x0, r * w + x1);
  }
  const compared = skip.length - skip.reduce((n, v) => n + v, 0);
  let pixels = 0;
  for (let i = 0; i < b.length; i += 4) {
    out[i + 3] = 255;
    if (!skip[i >> 2] && (Math.abs(a[i] - b[i]) > tolerance || Math.abs(a[i + 1] - b[i + 1]) > tolerance || Math.abs(a[i + 2] - b[i + 2]) > tolerance || Math.abs(a[i + 3] - b[i + 3]) > tolerance)) {
      pixels++;
      out[i] = 230; out[i + 1] = 30; out[i + 2] = 50;
    } else {
      // its gray at a quarter, toward white: the page is still recognised around what changed
      const v = 255 - ((255 - ((b[i] * 77 + b[i + 1] * 150 + b[i + 2] * 29) >> 8)) >> 2);
      out[i] = out[i + 1] = out[i + 2] = v;
    }
  }
  return { share: compared ? pixels / compared : 0, pixels, diff: { width: now.width, height: now.height, data: out } };
}
