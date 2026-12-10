/**
 * The browser tab has to carry the FSP mark, not Next.js's default Vercel
 * triangle. These are file checks rather than render checks: Next serves
 * src/app/icon.png, src/app/apple-icon.png and src/app/favicon.ico by file
 * convention, so their presence and their contents are the whole contract.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const app = path.join(__dirname, '..', 'src', 'app');
const read = (name) => fs.readFileSync(path.join(app, name));

/** The navy the sign-in badge uses, as three bytes. */
const NAVY = Buffer.from([0x1d, 0x3a, 0x8f]);

test('the tab icon exists', () => {
  const png = read('icon.png');
  assert.ok(png.length > 1000, 'icon.png is too small to be a real icon');
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
});

test('the iOS home-screen icon exists', () => {
  const png = read('apple-icon.png');
  assert.ok(png.length > 500);
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
});

test('favicon.ico is no longer the Next.js default', () => {
  const ico = read('favicon.ico');
  /* The default favicon.ico Next.js scaffolds is ~25 KB of Vercel triangle.
     Ours is a single 32x32 PNG, an order of magnitude smaller. */
  assert.ok(ico.length < 10000, 'favicon.ico looks like the scaffolded default');
  assert.equal(ico.readUInt16LE(0), 0, 'ICO reserved field');
  assert.equal(ico.readUInt16LE(2), 1, 'ICO type should be icon');
  assert.equal(ico.readUInt16LE(4), 1, 'one image expected');
  assert.equal(ico.readUInt8(0 + 6), 32, 'icon should be 32px wide');
});

test('favicon.ico carries a readable PNG payload', () => {
  const ico = read('favicon.ico');
  const length = ico.readUInt32LE(6 + 8);
  const offset = ico.readUInt32LE(6 + 12);
  assert.equal(offset, 22, 'the image should start right after the directory');
  assert.equal(offset + length, ico.length, 'declared length should match the file');
  assert.equal(ico.subarray(offset + 1, offset + 4).toString(), 'PNG');
});

test('the icons are built on the brand navy', async () => {
  const sharp = require('sharp');
  for (const name of ['icon.png', 'apple-icon.png']) {
    const { data, info } = await sharp(read(name))
      .raw()
      .toBuffer({ resolveWithObject: true });
    /* Sample the middle of the left edge: inside the rounded corner, clear of
       the mark, so it is background and nothing else. */
    const row = Math.floor(info.height / 2);
    const at = (row * info.width + 2) * info.channels;
    assert.deepEqual(
      Buffer.from([data[at], data[at + 1], data[at + 2]]),
      NAVY,
      `${name} should sit on --brand-navy`,
    );
  }
});

test('the generator that builds them is committed', () => {
  const script = fs.readFileSync(
    path.join(__dirname, '..', 'scripts', 'generate-icons.mjs'),
    'utf8',
  );
  assert.match(script, /fsp-logo\.png/, 'the icons should derive from the official logo');
  assert.match(script, /favicon\.ico/);
});
