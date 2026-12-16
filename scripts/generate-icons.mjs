#!/usr/bin/env node
/**
 * Builds the browser tab icons from the official FSP logo.
 *
 * Next.js ships a default favicon.ico that shows Vercel's triangle. The tab of
 * a live FSP deployment should carry the FSP mark instead, so this script takes
 * the figure out of public/fsp-logo.png, sets it on the brand navy rounded
 * square the sign-in card uses, and writes the three files Next serves from
 * src/app:
 *
 *   icon.png        512x512, the modern favicon
 *   apple-icon.png  180x180, the iOS home-screen icon
 *   favicon.ico     32x32, for anything that asks for /favicon.ico by name
 *
 * Run it only when the logo changes:  node scripts/generate-icons.mjs
 * The generated files are committed, so a normal build never needs this.
 */
import { Buffer } from 'node:buffer';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'public', 'fsp-logo.png');
const appDir = path.join(root, 'src', 'app');

/* The logo file is a lockup: the FSP mark on top, the "Catalyst" wordmark
   underneath. At favicon size that second line is an unreadable smudge, so only
   the top band is taken; trim() then finds the mark's real edges inside it.
   These bounds come from the 1285x852 source. */
const MARK = { left: 0, top: 0, width: 1285, height: 545 };

/* --brand-navy in src/app/globals.css. The sign-in card's badge is this colour,
   so the tab icon matches what a member sees on the page. */
const NAVY = { r: 0x1d, g: 0x3a, b: 0x8f, alpha: 1 };

/** The mark, trimmed of its transparent margin, as a square PNG with padding. */
async function markOn(size) {
  /* The mark is wide, so it is fitted to 84% of the tile: enough margin to keep
     it off the rounded corners, no more. */
  const inner = Math.round(size * 0.84);
  /* extract and trim have to be separate pipelines: libvips refuses to plan
     both in one pass, because trim's own crop is not known until it has run. */
  const cropped = await sharp(source).extract(MARK).png().toBuffer();
  const mark = await sharp(cropped).trim().resize(inner, inner, {
    fit: 'contain',
    background: { r: 0, g: 0, b: 0, alpha: 0 },
  }).png().toBuffer();

  /* Rounded corners at the same 22% radius as the rounded-xl badge. */
  const radius = Math.round(size * 0.22);
  const mask = Buffer.from(
    `<svg width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${radius}" ry="${radius}" fill="#fff"/></svg>`,
  );

  return sharp({ create: { width: size, height: size, channels: 4, background: NAVY } })
    .composite([
      { input: mark, gravity: 'centre' },
      { input: mask, blend: 'dest-in' },
    ])
    .png()
    .toBuffer();
}

/** Wraps a PNG in an ICO container. Every browser since IE11 reads PNG icons. */
function ico(png, size) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(1, 4); // one image

  const entry = Buffer.alloc(16);
  entry.writeUInt8(size >= 256 ? 0 : size, 0); // width, 0 means 256
  entry.writeUInt8(size >= 256 ? 0 : size, 1); // height
  entry.writeUInt8(0, 2); // palette colours
  entry.writeUInt8(0, 3); // reserved
  entry.writeUInt16LE(1, 4); // colour planes
  entry.writeUInt16LE(32, 6); // bits per pixel
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(header.length + entry.length, 12); // offset of the data

  return Buffer.concat([header, entry, png]);
}

const [icon, apple, small] = await Promise.all([markOn(512), markOn(180), markOn(32)]);

await Promise.all([
  writeFile(path.join(appDir, 'icon.png'), icon),
  writeFile(path.join(appDir, 'apple-icon.png'), apple),
  writeFile(path.join(appDir, 'favicon.ico'), ico(small, 32)),
  /* The same tile the tab shows, for the badge in the sidebar and on the
     sign-in card. Square, so it can be drawn at any size without the lockup
     being squeezed, and the mark is legible on it because the navy is part
     of the file - the logo's own FSP letters are white. */
  writeFile(path.join(root, 'public', 'fsp-icon.png'), icon),
]);

console.log('Wrote src/app/icon.png, src/app/apple-icon.png, src/app/favicon.ico and public/fsp-icon.png');
