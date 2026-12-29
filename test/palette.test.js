import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { ASSETS_DIR } from './helpers.js';

const MAIN_DIR = new URL('../app/src/main/', import.meta.url);
const css = readFileSync(new URL('style.css', ASSETS_DIR), 'utf8');

const PALETTE = {
  '--accent': '#BEFC38',
  '--on-accent': '#08090B',
  '--bg': '#08090B',
  '--surface': '#17191D',
  '--text': '#F5F5F5',
  '--text-muted': '#9CA3AF',
  '--alert': '#FF4757',
  '--record': '#FF7A30',
};

const OLD_PALETTE = [
  'f3f6f8', '1b2732', '657482', '17324d', '2d6a8a', 'e2e8ed', 'eaf2f7', 'eaf3ed', '142b40',
  '245574', '2f7a4a', 'fdf3e3', '8a5a14', 'a8322d', 'fbeceb', 'cfe3d6', 'f0c9c6', '10283a',
];

const TEXT_PAIRS = [
  ['--text', '--bg'],
  ['--text', '--surface'],
  ['--text-muted', '--bg'],
  ['--text-muted', '--surface'],
  ['--accent', '--bg'],
  ['--accent', '--surface'],
  ['--on-accent', '--accent'],
  ['--on-accent', '--alert'],
  ['--alert', '--bg'],
  ['--alert', '--surface'],
];

const toRgb = (hex) => [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));

function luminance(hex) {
  const [r, g, b] = toRgb(hex).map((channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(first, second) {
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

function filesUnder(dirUrl) {
  return readdirSync(dirUrl, { recursive: true })
    .map((name) => new URL(name, dirUrl))
    .filter((url) => statSync(url).isFile() && /\.(css|html|js|xml|kt)$/.test(url.pathname));
}

test(':root define exatamente a paleta KongLift', () => {
  const root = /:root\s*{([^}]*)}/.exec(css)[1];
  for (const [token, value] of Object.entries(PALETTE)) {
    assert.match(root, new RegExp(`${token}:\\s*${value};`), token);
  }
});

test('--record é definido e não é usado', () => {
  const sources = filesUnder(ASSETS_DIR).map((url) => readFileSync(url, 'utf8')).join('\n');
  assert.doesNotMatch(sources, /var\(--record\)/);
});

test('style.css só usa cores da paleta, com variação apenas de transparência', () => {
  const allowed = new Set(Object.values(PALETTE).map((hex) => toRgb(hex).join(',')));
  const hexes = css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
  for (const hex of hexes) assert.ok(Object.values(PALETTE).includes(hex), `cor fora da paleta: ${hex}`);
  for (const [, r, g, b] of css.matchAll(/rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/g)) {
    assert.ok(allowed.has(`${r},${g},${b}`), `cor fora da paleta: rgb(${r} ${g} ${b})`);
  }
  assert.doesNotMatch(css, /\b(hsla?|hwb|lab|lch|oklab|oklch)\(/);
  assert.doesNotMatch(css, /:\s*(white|black)\b|#fff\b/i);
});

test('scripts não definem cores próprias', () => {
  for (const url of filesUnder(ASSETS_DIR).filter((url) => url.pathname.endsWith('.js'))) {
    assert.doesNotMatch(readFileSync(url, 'utf8'), /#[0-9a-fA-F]{6}\b|rgba?\(/, url.pathname);
  }
});

test('nenhuma cor da paleta antiga sobrou em assets, recursos ou código nativo', () => {
  const pattern = new RegExp(OLD_PALETTE.join('|'), 'i');
  const offenders = filesUnder(MAIN_DIR).filter((url) => pattern.test(readFileSync(url, 'utf8')));
  assert.deepEqual(offenders.map((url) => url.pathname), []);
});

test('textos têm contraste mínimo de 4.5:1', () => {
  for (const [foreground, background] of TEXT_PAIRS) {
    const ratio = contrast(PALETTE[foreground], PALETTE[background]);
    assert.ok(ratio >= 4.5, `${foreground} sobre ${background}: ${ratio.toFixed(2)}:1`);
  }
});

test('fundo nativo e theme-color coincidem com --bg', () => {
  const colors = readFileSync(new URL('res/values/colors.xml', MAIN_DIR), 'utf8');
  const html = readFileSync(new URL('index.html', ASSETS_DIR), 'utf8');
  assert.match(colors, /<color name="background">#FF08090B<\/color>/);
  assert.match(html, /<meta name="theme-color" content="#08090B">/);
});
