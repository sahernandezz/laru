/** Screenshots as pixels: PNGs read and written with zlib, and two compared by the share of pixels that moved. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { decodePng, diffImages, encodePng, type Image } from '../src/visual.ts';

const pixel = (x: number, y: number) => [(x * 29 + y * 7) & 255, (x * x * 3 + y * 41) & 255, (x * y * 13 + 100) & 255, (x * 31 + y * 17) & 255];
const image = (w: number, h: number, f: (x: number, y: number) => number[] = pixel): Image => {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(f(x, y), (y * w + x) * 4);
  return { width: w, height: h, data };
};

/** A PNG as another encoder writes it: each row with its own filter, 3 or 4 channels. */
function filtered(img: Image, ch: 3 | 4): Buffer {
  const stride = img.width * ch, rows: number[] = [];
  const px = (x: number, y: number) => (y < 0 || x < 0 ? 0 : img.data[(y * img.width + Math.floor(x / ch)) * 4 + (x % ch)]);
  for (let y = 0; y < img.height; y++) {
    const f = y % 5;
    rows.push(f);
    for (let x = 0; x < stride; x++) {
      const a = px(x - ch, y), b = px(x, y - 1), c = px(x - ch, y - 1), p = a + b - c;
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      rows.push((px(x, y) - [0, a, b, (a + b) >> 1, paeth][f] + 256) & 255);
    }
  }
  const chunk = (kind: string, body: Buffer) => { const k = Buffer.from(kind, 'latin1'), n = Buffer.alloc(4), crc = Buffer.alloc(4); n.writeUInt32BE(body.length); crc.writeUInt32BE(crc32(body, crc32(k))); return Buffer.concat([n, k, body, crc]); };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.width, 0); ihdr.writeUInt32BE(img.height, 4); ihdr[8] = 8; ihdr[9] = ch === 4 ? 6 : 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('tEXt', Buffer.from('Software\0test')), chunk('IDAT', deflateSync(Buffer.from(rows))), chunk('IEND', Buffer.alloc(0))]);
}

test('a PNG written is read back pixel for pixel', () => {
  const img = image(23, 11);
  const back = decodePng(encodePng(img));
  assert.deepEqual([back.width, back.height], [23, 11]);
  assert.ok(Buffer.from(back.data).equals(Buffer.from(img.data)));
});

test('the boxes of what Laru drew over a screen travel in its PNG; a chunk that says something else is read as none', () => {
  const back = decodePng(encodePng({ ...image(4, 4), drawn: [[1, 2, 3, 4], [0, 0, 1.5, 2]] }));
  assert.deepEqual(back.drawn, [[1, 2, 3, 4], [0, 0, 1.5, 2]]);
  assert.equal(decodePng(encodePng(image(4, 4))).drawn, undefined);
  const odd = encodePng({ ...image(4, 4), drawn: [[1, 2, 3]] });
  assert.equal(decodePng(odd).drawn, undefined, 'a box of three numbers is no box');
});

test('RGB and RGBA PNGs with every row filter are read as RGBA, an opaque alpha for RGB', () => {
  const img = image(9, 10);
  assert.ok(Buffer.from(decodePng(filtered(img, 4)).data).equals(Buffer.from(img.data)), 'RGBA with filters none, sub, up, average and paeth');
  const rgb = decodePng(filtered(img, 3));
  assert.ok(Buffer.from(rgb.data).equals(Buffer.from(image(9, 10, (x, y) => [...pixel(x, y).slice(0, 3), 255]).data)));
  // the same pixels as ffmpeg writes them (rgb24, -pred mixed)
  const ffmpeg = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAkAAAAGCAIAAACepSOSAAAACXBIWXMAAAAAAAAAAQCEeRdzAAAAa0lEQVR4nGXJMQoCQRAF0S8rFBs0E03STQcTNRNsNhfYC3gKA+9/AjURUSgqeRfpnptyVzZlV4ZyKEt56MoUm7EbzehGGMMoY9rHnOZ0J5zhlDP924peRDFuVHHUjy1iMRbz3b+dzJN6/fEE1P8NRp8OZjAAAAAASUVORK5CYII=', 'base64');
  assert.ok(Buffer.from(decodePng(ffmpeg).data).equals(Buffer.from(image(9, 6, (x, y) => [...pixel(x, y).slice(0, 3), 255]).data)));
});

test('what is not an 8-bit RGB or RGBA PNG is refused, not misread', () => {
  assert.throws(() => decodePng(Buffer.from('GIF89a')), /not a PNG/);
  const gray = encodePng(image(2, 2));
  gray[25] = 0; // color type 0: grayscale
  assert.throws(() => decodePng(gray), /color type 0/);
});

test('two screenshots compare by the share of pixels a channel moved more than the tolerance in, the diff marks them', () => {
  const was = image(100, 50, () => [240, 240, 240, 255]);
  assert.deepEqual(diffImages(was, was).share, 0);
  // a nudge of antialiasing is the same pixel; a button that turned red is not
  const now = image(100, 50, (x, y) => (x < 10 && y < 5 ? [200, 20, 20, 255] : [250, 236, 240, 255]));
  const d = diffImages(was, now);
  assert.equal(d.pixels, 50);
  assert.equal(d.share, 0.01);
  assert.deepEqual([...d.diff!.data.subarray(0, 4)], [230, 30, 50, 255], 'a pixel that changed, in red');
  assert.ok(d.diff!.data[(20 * 100 + 50) * 4] > 240, 'the rest, faded toward white');
  assert.equal(diffImages(was, now, 255).share, 0, 'a tolerance of the whole range sees nothing');
  // another screen size is another screen
  assert.deepEqual(diffImages(was, image(100, 60)), { share: 1, pixels: 6000 });
});

test('what Laru drew over either screen (its cursor where it was then and where it is now) is not compared', () => {
  const gray = () => [240, 240, 240, 255];
  const cursorAt = (cx: number) => (x: number, y: number) => (x >= cx && x < cx + 10 && y < 10 ? [10, 10, 10, 255] : gray());
  const was = { ...image(100, 50, cursorAt(0)), drawn: [[0, 0, 10, 10]] }, now = { ...image(100, 50, cursorAt(50)), drawn: [[50, 0, 10, 10]] };
  assert.equal(diffImages(was, now).share, 0);
  assert.equal(diffImages({ ...was, drawn: undefined }, { ...now, drawn: undefined }).pixels, 200, 'without its boxes, the cursor that moved is a change');
  // a change beside them counts over the pixels compared: 50 of the 4800 left
  const red = { ...image(100, 50, (x, y) => (x >= 80 && x < 90 && y < 5 ? [220, 20, 20, 255] : cursorAt(50)(x, y))), drawn: now.drawn };
  const d = diffImages(was, red);
  assert.equal(d.pixels, 50);
  assert.equal(d.share, 50 / 4800);
  assert.ok(diffImages(was, { ...now, drawn: [[-5, -5, 500, 500]] }).share === 0, 'a box past the edges is cut to the screen');
});
