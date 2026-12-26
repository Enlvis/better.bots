import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { declare } from '../registry.js';

const TYPES = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
    '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

// Loaded by the page: import { discord } from '/better.js'
const CLIENT = `import { DiscordSDK } from './sdk.js';

const base = location.hostname.endsWith('discordsays.com') ? '/.proxy' : '';

/**
 * Connects the page to Discord. Returns { sdk, user, guildId, channelId }.
 * user is filled when DISCORD_CLIENT_SECRET is set on the bot; otherwise it is null.
 */
export async function discord({ scope = ['identify'] } = {}) {
    const { clientId, login } = await (await fetch(base + '/api/config')).json();
    const sdk = new DiscordSDK(clientId);
    await sdk.ready();
    if (!login) return { sdk, user: null, guildId: sdk.guildId, channelId: sdk.channelId };
    const { code } = await sdk.commands.authorize({ client_id: clientId, response_type: 'code', state: '', prompt: 'none', scope });
    const response = await fetch(base + '/api/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
    });
    if (!response.ok) throw new Error('Sign-in failed. Check DISCORD_CLIENT_SECRET in .env.');
    const { access_token } = await response.json();
    const auth = await sdk.commands.authenticate({ access_token });
    return { sdk, user: auth.user, guildId: sdk.guildId, channelId: sdk.channelId };
}
`;

/** activity('./strona') serves that folder as an Activity; activity() only opens one hosted elsewhere. */
export class Activity {
    constructor(folder, { port = 3000, tunnel = false } = {}) {
        this.folder = folder ? resolve(folder) : undefined;
        this.port = port;
        this.tunnel = tunnel;
        if (this.folder) declare(bot => bot.useActivity(this));
    }

    /** Starts the web server. getConfig returns { clientId, clientSecret }. */
    serve(getConfig, logger) {
        if (this.server) return this.server;
        const root = this.folder;
        const sdkFile = new URL('./discord-sdk.js', import.meta.url);
        const send = (response, status, body, type = 'text/plain; charset=utf-8') => {
            response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
            response.end(body);
        };

        this.server = createServer(async (request, response) => {
            try {
                // Inside Discord requests may arrive under /.proxy/.
                const url = new URL(request.url, 'http://localhost');
                const path = decodeURIComponent(url.pathname.replace(/^\/\.proxy(?=\/)/, ''));
                const { clientId, clientSecret } = getConfig();

                if (path === '/api/config') return send(response, 200, JSON.stringify({ clientId, login: Boolean(clientSecret) }), TYPES['.json']);
                if (path === '/api/token' && request.method === 'POST') {
                    if (!clientId || !clientSecret) return send(response, 503, 'Set DISCORD_CLIENT_SECRET in .env and start the bot.');
                    let raw = '';
                    for await (const chunk of request) {
                        raw += chunk;
                        if (raw.length > 4096) return send(response, 413, 'Too large');
                    }
                    const { code } = JSON.parse(raw || '{}');
                    if (typeof code !== 'string' || !code) return send(response, 400, 'Missing code');
                    const exchanged = await fetch('https://discord.com/api/v10/oauth2/token', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                        body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: 'authorization_code', code }),
                        signal: AbortSignal.timeout(10_000),
                    });
                    const data = await exchanged.json().catch(() => ({}));
                    if (!exchanged.ok) return send(response, 400, JSON.stringify({ error: data.error ?? 'oauth_failed' }), TYPES['.json']);
                    return send(response, 200, JSON.stringify({ access_token: data.access_token }), TYPES['.json']);
                }
                if (path === '/better.js') return send(response, 200, CLIENT, TYPES['.js']);
                if (path === '/sdk.js') return send(response, 200, await readFile(sdkFile), TYPES['.js']);

                // Static files; nothing outside the folder can be read.
                let file = resolve(join(root, path));
                if (file !== root && !file.startsWith(root + sep)) return send(response, 403, 'Forbidden');
                let info = await stat(file).catch(() => null);
                if (info?.isDirectory()) {
                    file = join(file, 'index.html');
                    info = await stat(file).catch(() => null);
                }
                if (!info?.isFile()) return send(response, 404, 'Not found');
                response.writeHead(200, { 'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream' });
                createReadStream(file).pipe(response);
            } catch (error) {
                logger?.error('Activity server error', error);
                if (!response.headersSent) send(response, 500, 'Server error');
                else response.end();
            }
        });
        this.server.listen(this.port, () => logger?.info(`Activity page on http://localhost:${this.port}`));
        this.server.on('error', error => logger?.error(`Activity server could not start on port ${this.port}`, error));
        return this.server;
    }

    /**
     * Starts a free Cloudflare quick tunnel (downloads cloudflared through npx on first use)
     * and resolves with the public address, e.g. abc-def.trycloudflare.com.
     */
    openTunnel(logger) {
        return new Promise(resolvePromise => {
            const windows = process.platform === 'win32';
            const child = spawn(windows ? 'npx.cmd' : 'npx', ['--yes', 'cloudflared', 'tunnel', '--url', `http://localhost:${this.port}`],
                { stdio: ['ignore', 'pipe', 'pipe'], shell: windows });
            this.tunnelProcess = child;
            let done = false;
            const finish = value => {
                if (done) return;
                done = true;
                resolvePromise(value);
            };
            const read = chunk => {
                const found = String(chunk).match(/https:\/\/([a-z0-9-]+\.trycloudflare\.com)/);
                if (found) finish(found[1]);
            };
            child.stdout.on('data', read);
            child.stderr.on('data', read);
            child.on('error', error => {
                logger?.warn(`Could not start the tunnel: ${error.message}`);
                finish(null);
            });
            child.on('exit', () => finish(null));
            setTimeout(() => finish(null), 60_000).unref();
        });
    }

    close() {
        this.server?.close();
        this.server = null;
        this.tunnelProcess?.kill();
        this.tunnelProcess = null;
    }
}

export const activity = (folder, options) => new Activity(folder, options);
