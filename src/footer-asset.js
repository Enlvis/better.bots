import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { footer } from './graphics.js';

const hash = data => createHash('sha256').update(data).digest('hex');

/**
 * Keeps <directory>/footer.png up to date and returns its path.
 * A footer.png that was added or edited by hand is never overwritten.
 */
export function footerAsset({ directory = 'assets', label, accent, image } = {}) {
    const path = join(directory, 'footer.png');
    const record = join(directory, '.footer.sha256');
    if (existsSync(path)) {
        const generated = existsSync(record) && readFileSync(record, 'utf8') === hash(readFileSync(path));
        if (!generated) return path;
    }
    const png = footer({ label, accent, image });
    mkdirSync(directory, { recursive: true });
    writeFileSync(path, png);
    writeFileSync(record, hash(png));
    return path;
}
