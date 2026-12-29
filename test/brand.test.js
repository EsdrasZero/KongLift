import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

const MAIN_DIR = new URL('../app/src/main/', import.meta.url);
const BRAND_DIR = new URL('../marca/', import.meta.url);
const FOREGROUND = new URL('res/drawable-xxxhdpi/ic_launcher_foreground.png', MAIN_DIR);
const SAFE_ZONE_RADIUS = (66 / 108) * (432 / 2);

function decodeRgbaPng(buffer) {
  assert.equal(buffer.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'assinatura PNG');
  let offset = 8;
  let header = null;
  const data = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const chunk = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      header = { width: chunk.readUInt32BE(0), height: chunk.readUInt32BE(4), depth: chunk[8], color: chunk[9], interlace: chunk[12] };
    } else if (type === 'IDAT') {
      data.push(chunk);
    }
    offset += 12 + length;
  }
  assert.deepEqual([header.depth, header.color, header.interlace], [8, 6, 0], 'esperado RGBA de 8 bits sem entrelaçamento');
  const raw = inflateSync(Buffer.concat(data));
  const stride = header.width * 4;
  const pixels = Buffer.alloc(stride * header.height);
  for (let y = 0; y < header.height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const value = raw[y * (stride + 1) + 1 + x];
      const left = x >= 4 ? pixels[y * stride + x - 4] : 0;
      const up = y > 0 ? pixels[(y - 1) * stride + x] : 0;
      const upLeft = x >= 4 && y > 0 ? pixels[(y - 1) * stride + x - 4] : 0;
      let predictor = 0;
      if (filter === 1) predictor = left;
      else if (filter === 2) predictor = up;
      else if (filter === 3) predictor = (left + up) >> 1;
      else if (filter === 4) {
        const estimate = left + up - upLeft;
        const [a, b, c] = [Math.abs(estimate - left), Math.abs(estimate - up), Math.abs(estimate - upLeft)];
        predictor = a <= b && a <= c ? left : b <= c ? up : upLeft;
      }
      pixels[y * stride + x] = (value + predictor) & 0xff;
    }
  }
  return { ...header, pixels };
}

test('foreground do ícone é a cópia exata do arquivo da marca', () => {
  assert.ok(readFileSync(FOREGROUND).equals(readFileSync(new URL('konglift_icone_foreground_432.png', BRAND_DIR))));
});

test('desenho do foreground cabe na zona segura de 66 dp', () => {
  const { width, height, pixels } = decodeRgbaPng(readFileSync(FOREGROUND));
  assert.deepEqual([width, height], [432, 432]);
  let maxRadius = 0;
  let opaque = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (pixels[(y * width + x) * 4 + 3] === 0) continue;
      opaque++;
      maxRadius = Math.max(maxRadius, Math.hypot(x + 0.5 - width / 2, y + 0.5 - height / 2));
    }
  }
  assert.ok(opaque > 0, 'foreground sem conteúdo');
  assert.ok(maxRadius < SAFE_ZONE_RADIUS, `raio máximo ${maxRadius.toFixed(1)} px, limite ${SAFE_ZONE_RADIUS} px`);
});

test('logo dos assets é a cópia exata do arquivo da marca', () => {
  const logo = readFileSync(new URL('assets/konglift_logo.png', MAIN_DIR));
  assert.ok(logo.equals(readFileSync(new URL('konglift_logo_512.png', BRAND_DIR))));
});
