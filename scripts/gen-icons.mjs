// Renders the app icons (PNG) from the SVG brand mark with the pre-installed
// Chromium. Run after changing public/icons/icon.svg: `npm run icons`.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

// Playwright is pre-installed globally (not a project dependency); require() resolves it via NODE_PATH.
const { chromium } = createRequire(import.meta.url)('playwright');

const out = join(process.cwd(), 'public/icons');
mkdirSync(out, { recursive: true });

const MARK = '<path d="M32 9 53 22v21L32 56 11 43V22z" fill="#2ee6a6"/><path d="M23 21v22M41 21v22M23 32h18" stroke="#0a0d13" stroke-width="6.5" stroke-linecap="round" fill="none"/>';
// rounded: standard icon with its own corners. square: full-bleed tile (iOS masks it).
// maskable: full bleed with the mark inside the central 80% safe zone.
const svg = {
  rounded: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="15" fill="#0f1620"/>${MARK}</svg>`,
  square: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#0f1620"/><g transform="translate(4 4) scale(0.875)">${MARK}</g></svg>`,
  maskable: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#0f1620"/><g transform="translate(9.6 9.6) scale(0.7)">${MARK}</g></svg>`,
};

const targets = [
  ['apple-touch-icon.png', 180, 'square'],
  ['icon-192.png', 192, 'rounded'],
  ['icon-512.png', 512, 'rounded'],
  ['maskable-512.png', 512, 'maskable'],
];

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const [name, size, kind] of targets) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg[kind].replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
  await page.locator('svg').screenshot({ path: join(out, name), omitBackground: true });
  console.log('wrote', name);
}
await browser.close();
