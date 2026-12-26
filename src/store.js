import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const open = new Set();
// Pending writes are saved when the process exits, also after Ctrl+C or a crash.
process.on('exit', () => { for (const store of open) store.flush(); });

/**
 * Small JSON key-value store with atomic writes. One process per file.
 * Changes are saved together a moment later (delay in ms, 0 = at once), so busy bots do not write on every message.
 */
export class Store {
    #data = new Map();
    #timer = null;

    constructor(path = 'data/store.json', { delay = 250 } = {}) {
        this.path = path;
        this.delay = delay;
        try {
            this.#data = new Map(Object.entries(JSON.parse(readFileSync(path, 'utf8'))));
        } catch (error) {
            // A damaged file must stop the bot instead of being overwritten.
            if (error.code !== 'ENOENT') throw new Error(`Cannot read ${path}: ${error.message}`);
        }
    }

    get(key, fallback) {
        return this.#data.has(key) ? structuredClone(this.#data.get(key)) : fallback;
    }

    has(key) { return this.#data.has(key); }

    keys(prefix = '') { return [...this.#data.keys()].filter(key => key.startsWith(prefix)); }

    set(key, value) {
        if (value === undefined) throw new TypeError('Use delete() to remove a value.');
        this.#data.set(key, structuredClone(value));
        this.#save();
        return value;
    }

    update(key, change, fallback) { return this.set(key, change(this.get(key, fallback))); }

    delete(key) {
        const removed = this.#data.delete(key);
        if (removed) this.#save();
        return removed;
    }

    #save() {
        if (!this.delay) return this.flush();
        if (this.#timer) return;
        open.add(this);
        this.#timer = setTimeout(() => this.flush(), this.delay);
        this.#timer.unref?.();
    }

    /** Writes pending changes to the file now. */
    flush() {
        clearTimeout(this.#timer);
        this.#timer = null;
        open.delete(this);
        mkdirSync(dirname(this.path), { recursive: true });
        const temporary = `${this.path}.tmp`;
        writeFileSync(temporary, JSON.stringify(Object.fromEntries(this.#data), null, 2));
        renameSync(temporary, this.path);
    }
}
