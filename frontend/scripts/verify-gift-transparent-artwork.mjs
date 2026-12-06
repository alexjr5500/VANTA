// Release gate for the replacement gift artwork, not the legacy reference crops.
// Usage: node scripts/verify-gift-transparent-artwork.mjs <artwork-directory>
// --partial is for local authoring checks only; a release must contain all 70.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = await fs.readFile(path.join(root, 'src/components/gifts/giftArtworkAssets.ts'), 'utf8');
const match = manifest.match(/REFERENCE_GIFT_SLUGS\s*=\s*(\[[^\]]+\])\s*as const/);
if (!match) throw Error('Missing canonical gift manifest');
const expected = new Set(JSON.parse(match[1]));
if (expected.size !== 70) throw Error('Expected 70 canonical gifts');

const args = process.argv.slice(2);
const partial = args.includes('--partial');
const directory = args.find(arg => !arg.startsWith('--'));
if (!directory || args.some(arg => arg.startsWith('--') && arg !== '--partial')) {
  throw Error('Usage: verify-gift-transparent-artwork.mjs <artwork-directory> [--partial]');
}
const entries = await fs.readdir(directory, { withFileTypes: true });
const names = entries.map(entry => entry.name);
if (entries.some(entry => !entry.isFile() || !entry.name.endsWith('.webp') || !expected.has(entry.name.slice(0, -5)))) {
  throw Error('Unexpected file, directory or gift slug in artwork directory');
}
if (!entries.length || (!partial && entries.length !== expected.size)) {
  throw Error('Incomplete gift artwork: ' + entries.length + '/70');
}

const SIZE = 384;
const PADDING = 12;
const hashes = new Set();
for (const name of names.sort()) {
  const bytes = await fs.readFile(path.join(directory, name));
  if (!bytes.length || bytes.length > 256 * 1024) throw Error(name + ': file size outside release budget');
  const hash = createHash('sha256').update(bytes).digest('hex');
  if (hashes.has(hash)) throw Error(name + ': duplicate artwork bytes');
  hashes.add(hash);
  const image = sharp(bytes, { limitInputPixels: SIZE * SIZE, failOn: 'error' });
  const metadata = await image.metadata();
  if (metadata.format !== 'webp' || metadata.width !== SIZE || metadata.height !== SIZE || !metadata.hasAlpha || (metadata.pages || 1) !== 1) {
    throw Error(name + ': expected a static 384x384 RGBA WebP');
  }
  const { data, info } = await image.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.channels !== 4) throw Error(name + ': invalid RGBA output');
  let clear = 0, opaque = 0;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const alpha = data[(y * SIZE + x) * 4 + 3];
      if (alpha === 0) clear++;
      if (alpha >= 200) opaque++;
      if ((x < PADDING || y < PADDING || x >= SIZE - PADDING || y >= SIZE - PADDING) && alpha !== 0) {
        throw Error(name + ': nontransparent pixels in required outer padding');
      }
    }
  }
  if (clear < SIZE * SIZE * 0.15 || opaque < SIZE * SIZE * 0.03) {
    throw Error(name + ': insufficient clear background or visible subject');
  }
  console.log(name + ': transparent padding, RGBA and size verified (' + bytes.length + ' bytes)');
}
console.log((partial ? 'AUTHORING CHECK ONLY: ' : 'COMPLETE ARTWORK CHECK: ') + entries.length + '/70 files passed; visual inspection still required.');
