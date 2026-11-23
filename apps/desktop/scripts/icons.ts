/**
 * The app's icons, from the logo, for the three systems: `build/icon.icns` (macOS), `build/icon.ico` (Windows, PNGs
 * inside) and `build/icon.png` (Linux's window). They are committed, and `pack.ts` takes them as they are on any system;
 * this runs again on a Mac when the logo changes (it draws with macOS's own tools).
 *
 *   node apps/desktop/scripts/icons.ts
 */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'darwin') throw new Error('The icons are drawn on a Mac (qlmanage, sips, iconutil); the other systems take build/ as it is.');
const root = fileURLToPath(new URL('../../../', import.meta.url)), build = join(root, 'apps/desktop/build'), tmp = mkdtempSync(join(tmpdir(), 'laru-icons-'));
const sh = (cmd: string, args: string[]) => execFileSync(cmd, args, { stdio: ['ignore', 'ignore', 'inherit'] });

// the art at 80 % of the canvas, as macOS draws an app's icon
const logo = readFileSync(join(root, 'docs/assets/logo.svg'), 'utf8').replace(/^<svg[^>]*>|<\/svg>\s*$/g, '');
writeFileSync(join(tmp, 'icon.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024"><g transform="translate(100 100) scale(12.875)">${logo}</g></svg>`);
sh('qlmanage', ['-t', '-s', '1024', '-o', tmp, join(tmp, 'icon.svg')]);
const set = join(tmp, 'Laru.iconset'), png = (s: number) => join(set, `icon_${s}.png`);
mkdirSync(set);
for (const s of [16, 32, 64, 128, 256, 512, 1024]) sh('sips', ['-z', String(s), String(s), join(tmp, 'icon.svg.png'), '--out', png(s)]);
// iconutil's names: each size, and its double for Retina
for (const s of [16, 32, 128, 256, 512]) { cpSync(png(s), join(set, `icon_${s}x${s}.png`)); cpSync(png(s * 2), join(set, `icon_${s}x${s}@2x.png`)); }
mkdirSync(build, { recursive: true });
for (const s of [16, 32, 64, 128, 256, 512, 1024]) rmSync(png(s));
sh('iconutil', ['-c', 'icns', set, '-o', join(build, 'icon.icns')]);
cpSync(join(set, 'icon_512x512@2x.png'), join(build, 'icon.png'));

// Windows': an .ico holding PNGs (Vista on), one per size Explorer asks for
const sizes: Array<[number, string]> = [[16, 'icon_16x16.png'], [32, 'icon_32x32.png'], [64, 'icon_32x32@2x.png'], [128, 'icon_128x128.png'], [256, 'icon_256x256.png']];
const pngs = sizes.map(([s, f]) => [s, readFileSync(join(set, f))] as const);
const head = Buffer.alloc(6 + 16 * pngs.length);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(pngs.length, 4);
let at = head.length;
pngs.forEach(([s, data], i) => {
  const e = 6 + 16 * i;
  head.writeUInt8(s % 256, e); // 0 is 256
  head.writeUInt8(s % 256, e + 1);
  head.writeUInt16LE(1, e + 4);
  head.writeUInt16LE(32, e + 6);
  head.writeUInt32LE(data.length, e + 8);
  head.writeUInt32LE(at, e + 12);
  at += data.length;
});
writeFileSync(join(build, 'icon.ico'), Buffer.concat([head, ...pngs.map(([, d]) => d)]));
rmSync(tmp, { recursive: true, force: true });
console.log(['icon.icns', 'icon.ico', 'icon.png'].map((f) => join(build, f)).join('\n'));
