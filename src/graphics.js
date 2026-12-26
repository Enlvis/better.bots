import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

// A bundled font makes rendering about 10x faster than scanning all system fonts.
const FONTS = ['DejaVuSans.ttf', 'DejaVuSans-Bold.ttf'].map(name => fileURLToPath(new URL(`./fonts/${name}`, import.meta.url)));
const BUNDLED = { loadSystemFonts: false, fontFiles: FONTS, defaultFontFamily: 'DejaVu Sans' };
// Characters the bundled font covers (Latin, Greek, Cyrillic, common symbols); others use system fonts.
const COVERED = /^[\u0000-\u024f\u0370-\u04ff\u1e00-\u1eff\u2000-\u27bf]*$/u;

/** Font settings for one SVG: fast bundled font, or system fonts for emoji and other scripts. */
function fontsFor(svg) {
    const text = svg.replace(/<[^>]*>/g, '');
    return COVERED.test(text) ? BUNDLED : { loadSystemFonts: true, fontFiles: FONTS, defaultFontFamily: 'DejaVu Sans' };
}

const cache = new Map();

const BACKGROUND = '#111827';
const escape = value => String(value).replace(/[\u0000-\u001f]/g, ' ')
    .replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);

function color(value) {
    if (!/^#[\da-f]{6}$/i.test(value)) throw new TypeError('accent must be a hex color such as #8b5cf6.');
    return value;
}

/** Shrinks, then shortens text. Width is estimated from the character count. */
function text(value, { x, y, width, size, weight = 400, fill = '#ffffff', anchor = 'start' }) {
    if (typeof value !== 'string' || !value.trim()) throw new TypeError('Graphic text must be a non-empty string.');
    let characters = Array.from(value.trim());
    const ratio = 0.62;
    const fitted = Math.max(Math.min(size, Math.floor(width / (characters.length * ratio))), Math.ceil(size / 2));
    const limit = Math.floor(width / (fitted * ratio));
    if (characters.length > limit) characters = [...characters.slice(0, limit - 1), '…'];
    return `<text x="${x}" y="${y}" font-family="DejaVu Sans, Segoe UI, Arial, sans-serif" font-size="${fitted}" `
        + `font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${escape(characters.join(''))}</text>`;
}

function embed(source) {
    const data = Buffer.isBuffer(source) ? source : readFileSync(source);
    const type = data[0] === 0x89 ? 'png' : data[0] === 0xff ? 'jpeg' : null;
    if (!type) throw new TypeError('Artwork must be a PNG or JPEG file.');
    return `data:image/${type};base64,${data.toString('base64')}`;
}

/** Renders any SVG string to a PNG buffer (Discord does not preview SVG files). */
export function renderSVG(svg) {
    // The same picture is rendered once; up to 100 recent pictures are kept.
    const hit = cache.get(svg);
    if (hit) return hit;
    const png = new Resvg(svg, { font: fontsFor(svg) }).render().asPng();
    cache.set(svg, png);
    if (cache.size > 100) cache.delete(cache.keys().next().value);
    return png;
}

const document = (width, height, body) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${body}</svg>`;

export function banner({ title, subtitle, image, accent = '#8b5cf6' } = {}) {
    color(accent);
    const width = image ? 620 : 880;
    const art = image
        ? `<image href="${embed(image)}" x="720" width="480" height="400" preserveAspectRatio="xMidYMid slice"/>`
          + `<rect x="719" width="300" height="400" fill="url(#shade)"/>`
        : [100, 160, 220].map(r => `<circle cx="1060" cy="200" r="${r}" fill="none" stroke="#fff" stroke-opacity=".14" stroke-width="2"/>`).join('');
    return renderSVG(document(1200, 400,
        `<defs><linearGradient id="bg" x2="1" y2="1"><stop stop-color="${BACKGROUND}"/><stop offset="1" stop-color="${accent}"/></linearGradient>`
        + `<linearGradient id="shade"><stop stop-color="${BACKGROUND}"/><stop offset="1" stop-color="${BACKGROUND}" stop-opacity="0"/></linearGradient></defs>`
        + `<rect width="1200" height="400" fill="url(#bg)"/>${art}<rect x="64" y="86" width="56" height="6" fill="${accent}"/>`
        + text(title, { x: 64, y: 205, width, size: 64, weight: 700 })
        + (subtitle ? text(subtitle, { x: 64, y: 270, width, size: 28, fill: '#e5e7eb' }) : '')));
}

/** Transparent 1000x150 footer with a centered "{logo} × {name}". */
export function footer({ label = 'better.bots', accent = '#8b5cf6', image } = {}) {
    color(accent);
    if (typeof label !== 'string' || !label.trim()) throw new TypeError('label must be a non-empty string.');
    const logo = 80;
    const gap = 26;
    const style = 'font-family="DejaVu Sans, Segoe UI, Arial, sans-serif" font-weight="700" fill="#ffffff" '
        + 'stroke="#111827" stroke-width="5" stroke-linejoin="round" paint-order="stroke"';
    const measure = (value, size) => new Resvg(document(4000, 200,
        `<text x="0" y="120" font-size="${size}" ${style}>${escape(value)}</text>`),
    { font: fontsFor(value) }).getBBox()?.width ?? 0;

    const sign = measure('×', 48);
    const room = 1000 - 40 - logo - sign - gap * 2;
    let characters = Array.from(label.trim());
    let size = 52;
    let name = characters.join('');
    let width = measure(name, size);
    while (width > room && size > 30) width = measure(name, --size);
    while (width > room && characters.length > 1) {
        characters = characters.slice(0, -1);
        name = `${characters.join('')}…`;
        width = measure(name, size);
    }

    const left = (1000 - (logo + gap + sign + gap + width)) / 2;
    const center = left + logo / 2;
    const mark = image
        ? `<defs><clipPath id="logo"><circle cx="${center}" cy="75" r="40"/></clipPath></defs>`
          + `<image href="${embed(image)}" x="${left}" y="35" width="80" height="80" preserveAspectRatio="xMidYMid slice" clip-path="url(#logo)"/>`
        : `<circle cx="${center}" cy="75" r="40" fill="${accent}"/>`
          + `<text x="${center}" y="89" font-size="40" text-anchor="middle" ${style}>${escape(characters[0].toUpperCase())}</text>`;
    return renderSVG(document(1000, 150, mark
        + `<text x="${left + logo + gap}" y="91" font-size="48" ${style}>×</text>`
        + `<text x="${left + logo + gap * 2 + sign}" y="93" font-size="${size}" ${style}>${escape(name)}</text>`));
}

/** Card with a progress bar, e.g. levels, goals or statistics. */
export function progressCard({ title, value, max, accent = '#8b5cf6' } = {}) {
    color(accent);
    if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) {
        throw new TypeError('progressCard needs numeric value and max > 0.');
    }
    const fill = Math.round(1072 * Math.min(1, Math.max(0, value / max)));
    return renderSVG(document(1200, 240,
        `<rect width="1200" height="240" rx="24" fill="${BACKGROUND}"/>`
        + text(title, { x: 64, y: 98, width: 760, size: 46, weight: 700 })
        + text(`${value} / ${max}`, { x: 1136, y: 98, width: 280, size: 34, fill: '#9ca3af', anchor: 'end' })
        + `<rect x="64" y="142" width="1072" height="34" rx="17" fill="#374151"/>`
        + (fill ? `<rect x="64" y="142" width="${Math.max(34, fill)}" height="34" rx="17" fill="${accent}"/>` : '')));
}
