const API = 'https://discord.com/api/v10';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export class DiscordAPIError extends Error {
    constructor(status, body, route) {
        const details = body?.errors ? ` ${JSON.stringify(body.errors)}` : '';
        super(`${route} failed with ${status}: ${body?.message ?? 'Unknown error'}${details}`);
        this.name = 'DiscordAPIError';
        this.status = status;
        this.code = body?.code;
    }
}

/** Minimal REST client: per-route queue, rate limit waits and retries. */
export class REST {
    #token;
    #queues = new Map();
    #globalUntil = 0;
    #until = new Map(); // route -> time when its rate limit resets

    constructor(token, { fetch: fetchImpl = globalThis.fetch, wait = sleep, retries = 3 } = {}) {
        this.#token = token;
        this.fetch = fetchImpl;
        this.wait = wait;
        this.retries = retries;
    }

    get(path) { return this.request('GET', path); }
    post(path, body, files) { return this.request('POST', path, body, files); }
    put(path, body) { return this.request('PUT', path, body); }
    patch(path, body, files) { return this.request('PATCH', path, body, files); }
    delete(path) { return this.request('DELETE', path); }

    request(method, path, body, files) {
        // Requests sharing a route run one after another.
        const key = `${method} ${path.replace(/(?<!\/(?:channels|guilds|webhooks))\/\d{16,20}/g, '/:id')}`;
        const previous = this.#queues.get(key) ?? Promise.resolve();
        const run = previous.catch(() => {}).then(() => this.#send(method, path, body, files, key));
        this.#queues.set(key, run);
        const cleanup = () => { if (this.#queues.get(key) === run) this.#queues.delete(key); };
        run.then(cleanup, cleanup);
        return run;
    }

    async #send(method, path, body, files = [], key = '') {
        // Interaction and webhook tokens must never end up in logs.
        const route = `${method} ${path.replace(/\/(interactions|webhooks)\/(\d+)\/[^/]+/, '/$1/$2/:token')}`;
        for (let attempt = 0; ; attempt++) {
            // Wait only when this route (or everything) is out of requests.
            const pause = Math.max(this.#globalUntil, this.#until.get(key) ?? 0) - Date.now();
            if (pause > 0) await this.wait(pause);
            this.#until.delete(key);

            const headers = { Authorization: `Bot ${this.#token}`, 'User-Agent': 'DiscordBot (better.bots, 0.5)' };
            let payload;
            if (files.length) {
                payload = new FormData();
                payload.append('payload_json', JSON.stringify(body ?? {}));
                files.forEach((file, i) => payload.append(`files[${i}]`, new Blob([file.data]), file.name));
            } else if (body !== undefined) {
                headers['Content-Type'] = 'application/json';
                payload = JSON.stringify(body);
            }

            const response = await this.fetch(`${API}${path}`, {
                method, headers, body: payload, signal: AbortSignal.timeout(15_000),
            });
            const data = response.status === 204 ? null : await response.json().catch(() => null);

            if (response.status === 429 && attempt < this.retries) {
                const ms = (data?.retry_after ?? 1) * 1000;
                if (data?.global) this.#globalUntil = Date.now() + ms;
                await this.wait(ms);
                continue;
            }
            // Only retry server errors for methods that are safe to repeat.
            if (response.status >= 500 && method !== 'POST' && attempt < this.retries) {
                await this.wait(500 * 2 ** attempt);
                continue;
            }
            if (!response.ok) throw new DiscordAPIError(response.status, data, route);

            // The result is returned at once; the next request on this route waits if needed.
            if (response.headers.get('x-ratelimit-remaining') === '0') {
                this.#until.set(key, Date.now() + Number(response.headers.get('x-ratelimit-reset-after') ?? 0) * 1000);
            }
            return data;
        }
    }
}
