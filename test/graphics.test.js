import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { createBanner, createFooter } from '../src/index.js';

test('graphics are decodable PNGs with the documented dimensions', async () => {
    const banner = await createBanner({ title: 'Welcome', subtitle: 'Components V2' });
    const footer = await createFooter();
    for (const [buffer, width, height] of [[banner, 1200, 400], [footer, 1200, 128]]) {
        assert.ok(Buffer.isBuffer(buffer));
        assert.equal(buffer.subarray(1, 4).toString(), 'PNG');
        const decoded = await loadImage(buffer);
        assert.equal(decoded.width, width);
        assert.equal(decoded.height, height);
    }
});

test('local artwork is cropped and outputPath creates directories and writes PNG', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'better-bots-'));
    try {
        const artwork = createCanvas(80, 200);
        const ctx = artwork.getContext('2d');
        ctx.fillStyle = '#ff0000';
        ctx.fillRect(0, 0, 80, 200);
        const source = await artwork.encode('png');
        const imagePath = join(directory, 'input.png');
        await writeFile(imagePath, source);
        const outputPath = join(directory, 'nested', 'banner.png');
        const banner = await createBanner({ title: 'Test', image: imagePath, outputPath });
        assert.deepEqual(await readFile(outputPath), banner);
        const decoded = await loadImage(banner);
        const rendered = createCanvas(1200, 400);
        rendered.getContext('2d').drawImage(decoded, 0, 0);
        const pixel = rendered.getContext('2d').getImageData(1190, 200, 1, 1).data;
        assert.ok(pixel[0] > 240 && pixel[1] < 15 && pixel[2] < 15, 'right side must contain the supplied artwork');
        const footer = await loadImage(await createFooter({ image: source }));
        assert.equal(footer.height, 128);
    } finally {
        // Only the directory returned by mkdtemp is removed.
        await rm(directory, { recursive: true, force: true });
    }
});

test('graphics reject malformed values, missing artwork and remote URLs', async () => {
    await assert.rejects(createBanner(), /title/);
    await assert.rejects(createBanner({ title: 'X', accentColor: 'red' }), /hex/);
    await assert.rejects(createFooter({ text: '' }), /text/);
    await assert.rejects(createFooter({ image: 'https://example.com/a.png' }), /local/);
    await assert.rejects(createBanner({ title: 'X', image: './file-that-does-not-exist.png' }), /ENOENT/);
});
