/**
 * Makes the browser icons in public/ from the small logo: `npm run icons`. Run it again and commit
 * the result when the logo changes. Icons cannot follow the theme chosen in the app, so they have
 * the default colours (the fallbacks in the logo file).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { Resvg } from '@resvg/resvg-js';

const file = (path) => new URL(`../${path}`, import.meta.url);

const logo = readFileSync(file('src/assets/brand/cyou-logo-small.svg'), 'utf8')
  .replace(/<metadata>[\s\S]*?<\/metadata>/, '')
  .replace(/ xmlns:c2pa="[^"]*"/, '');
const [, viewBox] = /viewBox="([^"]+)"/.exec(logo);
const shapes = logo.slice(logo.indexOf('>') + 1, logo.lastIndexOf('</svg>')).replace(/^\s*\n/gm, '').trimEnd();

/** "--logo-ring-start" and its default colour, for each of the five. */
const colours = new Map([...shapes.matchAll(/var\(--logo-([\w-]+), (#\w{6})\)/g)].map(([, name, hex]) => [name, hex]));
// The first purple is lost on a dark tab bar: the same as --logo-ring-start of the dark theme.
const DARK = { 'ring-start': '#9448D6' };

const plain = shapes.replace(/var\(--logo-[\w-]+, (#\w{6})\)/g, '$1');

// Favicon: a class for each colour, so that a dark browser can get another one.
const classed = shapes.replace(/style="(fill|stroke|stop-color):var\(--logo-([\w-]+), #\w{6}\)"/g, 'class="$1-$2"');
const uses = [...new Set([...classed.matchAll(/class="((?:fill|stroke|stop-color)-[\w-]+)"/g)].map(([, name]) => name))];
const rule = (name, pick) => {
  const [, property, colour] = /^(fill|stroke|stop-color)-(.+)$/.exec(name);
  return pick(colour) ? `.${name}{${property}:${pick(colour)}}` : '';
};
const style =
  uses.map((name) => rule(name, (colour) => colours.get(colour))).join('') +
  `@media (prefers-color-scheme:dark){${uses.map((name) => rule(name, (colour) => DARK[colour])).join('')}}`;
writeFileSync(
  file('public/favicon.svg'),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">\n  <style>${style}</style>\n${classed}\n</svg>\n`,
);

/** @param {number} padding share of the side left free on each edge */
function png(name, size, { background, padding = 0 } = {}) {
  const [x, y, side] = viewBox.split(' ').map(Number);
  const outer = side / (1 - 2 * padding);
  const edge = (outer - side) / 2;
  const box = [x - edge, y - edge, outer, outer];
  const back = background
    ? `<rect x="${box[0]}" y="${box[1]}" width="${outer}" height="${outer}" fill="${background}"/>`
    : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.join(' ')}">${back}${plain}</svg>`;
  writeFileSync(file(`public/${name}`), new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng());
}

png('favicon-32.png', 32);
// iOS shows transparent parts as black and rounds the corners itself.
png('apple-touch-icon.png', 180, { background: '#ffffff', padding: 0.1 });
// PWA install icons.
png('icons/icon-192.png', 192, { background: '#ffffff', padding: 0.1 });
png('icons/icon-512.png', 512, { background: '#ffffff', padding: 0.1 });
// Maskable icon keeps extra safe-zone padding so Android masks never clip the ring.
png('icons/icon-maskable-512.png', 512, { background: '#ffffff', padding: 0.2 });
