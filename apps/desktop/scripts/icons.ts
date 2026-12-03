/**
 * The app's icons, from the logo, for the three systems: `build/icon.icns` (macOS), `build/icon.ico` (Windows, PNGs
 * inside) and `build/icon.png` (Linux's window). They are committed, and `pack.ts` takes them as they are on any system;
 * this runs again on a Mac when the logo changes. Chrome draws the logo (through Playwright, the repo's already), on nothing:
 * QuickLook's thumbnails, which drew it before, are opaque, and their white margin was a white tile round the icon in
 * Windows' taskbar.
 *
 *   node apps/desktop/scripts/icons.ts
 */
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'darwin') throw new Error('The icons are made on a Mac (sips, iconutil); the other systems take build/ as it is.');
const root = fileURLToPath(new URL('../../../', import.meta.url)), build = join(root, 'apps/desktop/build'), tmp = mkdtempSync(join(tmpdir(), 'laru-icons-'));
const sh = (cmd: string, args: string[]) => execFileSync(cmd, args, { stdio: ['ignore', 'ignore', 'inherit'] });

// The logo's 64 × 64 art on a 1024 canvas with nothing behind it: at 80 % for macOS, as it draws an app's icon (the
// rest of its grid is air), and so for Linux, whose icons keep a margin too; filling the canvas for Windows, whose
// taskbar draws an app's icon whole
const logo = readFileSync(join(root, 'docs/assets/logo.svg'), 'utf8').replace(/^<svg[^>]*>|<\/svg>\s*$/g, '');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
const draw = async (scale: number, out: string) => {
  const pad = (1024 - 64 * scale) / 2;
  await page.setContent(`<style>html,body{margin:0;background:transparent}</style><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024"><g transform="translate(${pad} ${pad}) scale(${scale})">${logo}</g></svg>`);
  await page.screenshot({ path: out, omitBackground: true });
};
await draw(12.875, join(tmp, 'mac.png'));
await draw(16, join(tmp, 'full.png'));
await browser.close();
const set = join(tmp, 'Laru.iconset'), png = (s: number) => join(set, `icon_${s}.png`), full = (s: number) => join(tmp, `full_${s}.png`);
mkdirSync(set);
for (const s of [16, 32, 64, 128, 256, 512, 1024]) sh('sips', ['-z', String(s), String(s), join(tmp, 'mac.png'), '--out', png(s)]);
for (const s of [16, 24, 32, 48, 64, 128, 256]) sh('sips', ['-z', String(s), String(s), join(tmp, 'full.png'), '--out', full(s)]);
// iconutil's names: each size, and its double for Retina
for (const s of [16, 32, 128, 256, 512]) { cpSync(png(s), join(set, `icon_${s}x${s}.png`)); cpSync(png(s * 2), join(set, `icon_${s}x${s}@2x.png`)); }
mkdirSync(build, { recursive: true });
for (const s of [16, 32, 64, 128, 256, 512, 1024]) rmSync(png(s));
sh('iconutil', ['-c', 'icns', set, '-o', join(build, 'icon.icns')]);
cpSync(join(set, 'icon_512x512@2x.png'), join(build, 'icon.png'));

// Windows': an .ico holding PNGs (Vista on), one per size its taskbar and Explorer draw (24 and 48 at 150 % and in lists)
const pngs = [16, 24, 32, 48, 64, 128, 256].map((s) => [s, readFileSync(full(s))] as const);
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
