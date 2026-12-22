import { createCanvas, loadImage } from '@napi-rs/canvas';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

function requireText(value, label, maxLength) {
    if (typeof value !== 'string' || !value.trim() || value.length > maxLength) {
        throw new TypeError(`${label} must contain 1–${maxLength} characters.`);
    }
    return value.replace(/\s+/gu, ' ').trim();
}

function requireColor(color) {
    if (typeof color !== 'string' || !/^#[\da-f]{6}$/iu.test(color)) {
        throw new TypeError('accentColor must be a hex color such as #8b5cf6.');
    }
}

async function localImage(source) {
    if (source === undefined) return undefined;
    if (Buffer.isBuffer(source)) return loadImage(source);
    if (typeof source !== 'string' || !source || /^[a-z][a-z\d+.-]*:\/\//iu.test(source)) {
        throw new TypeError('image must be a local file path or a Buffer.');
    }
    return loadImage(await readFile(source));
}

function cover(ctx, image, x, y, width, height) {
    const scale = Math.max(width / image.width, height / image.height);
    const drawnWidth = image.width * scale;
    const drawnHeight = image.height * scale;
    ctx.drawImage(image, x + (width - drawnWidth) / 2, y + (height - drawnHeight) / 2, drawnWidth, drawnHeight);
}

function text(ctx, value, x, y, maxWidth, size, weight = 600) {
    let fontSize = size;
    do {
        ctx.font = `${weight} ${fontSize}px sans-serif`;
        if (ctx.measureText(value).width <= maxWidth) break;
        fontSize -= 1;
    } while (fontSize > 12);

    // Ellipsize exceptionally long strings instead of drawing outside the canvas.
    if (ctx.measureText(value).width > maxWidth) {
        const characters = Array.from(value);
        while (characters.length && ctx.measureText(`${characters.join('')}…`).width > maxWidth) {
            characters.pop();
        }
        value = `${characters.join('')}…`;
    }
    ctx.fillText(value, x, y);
}

async function png(canvas, outputPath) {
    const buffer = await canvas.encode('png');
    if (outputPath !== undefined) {
        if (typeof outputPath !== 'string' || !outputPath) {
            throw new TypeError('outputPath must be a non-empty local file path.');
        }
        await mkdir(dirname(outputPath), { recursive: true });
        await writeFile(outputPath, buffer);
    }
    return buffer;
}

/** Generate a 1200×400 PNG; optionally crop a local image into its right side. */
export async function createBanner({ title, subtitle = '', image, accentColor = '#8b5cf6', outputPath } = {}) {
    title = requireText(title, 'title', 120);
    if (typeof subtitle !== 'string' || subtitle.length > 200) {
        throw new TypeError('subtitle must be a string of up to 200 characters.');
    }
    requireColor(accentColor);
    const artwork = await localImage(image);
    const canvas = createCanvas(1200, 400);
    const ctx = canvas.getContext('2d');
    const gradient = ctx.createLinearGradient(0, 0, 1200, 400);
    gradient.addColorStop(0, '#111827');
    gradient.addColorStop(1, accentColor);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 1200, 400);

    if (artwork) {
        cover(ctx, artwork, 720, 0, 480, 400);
        const shade = ctx.createLinearGradient(680, 0, 1000, 0);
        shade.addColorStop(0, '#111827');
        shade.addColorStop(1, '#11182700');
        ctx.fillStyle = shade;
        ctx.fillRect(680, 0, 520, 400);
    } else {
        ctx.strokeStyle = '#ffffff22';
        ctx.lineWidth = 2;
        for (const radius of [100, 160, 220]) {
            ctx.beginPath();
            ctx.arc(1060, 200, radius, 0, Math.PI * 2);
            ctx.stroke();
        }
    }

    ctx.fillStyle = accentColor;
    ctx.fillRect(64, 86, 56, 6);
    ctx.fillStyle = '#ffffff';
    text(ctx, title, 64, 205, artwork ? 620 : 880, 64, 800);
    ctx.fillStyle = '#e5e7eb';
    text(ctx, subtitle.replace(/\s+/gu, ' '), 64, 270, artwork ? 620 : 880, 28, 400);
    return png(canvas, outputPath);
}

/** Generate a 1200×128 PNG footer with an optional circular image. */
export async function createFooter({ text: label = 'Made with better.bots', image, accentColor = '#8b5cf6', outputPath } = {}) {
    label = requireText(label, 'text', 200);
    requireColor(accentColor);
    const artwork = await localImage(image);
    const canvas = createCanvas(1200, 128);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#111827';
    ctx.fillRect(0, 0, 1200, 128);
    ctx.fillStyle = accentColor;
    ctx.fillRect(0, 0, 6, 128);
    ctx.beginPath();
    ctx.arc(76, 64, 36, 0, Math.PI * 2);
    if (artwork) {
        ctx.save();
        ctx.clip();
        cover(ctx, artwork, 40, 28, 72, 72);
        ctx.restore();
    } else {
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        text(ctx, 'B', 76, 77, 50, 36, 800);
        ctx.textAlign = 'left';
    }
    ctx.fillStyle = '#e5e7eb';
    text(ctx, label, 140, 76, 1000, 30, 500);
    return png(canvas, outputPath);
}
