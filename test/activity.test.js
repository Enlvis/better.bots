import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Bot, activity, panel } from '../src/index.js';

const quiet = { info() {}, warn() {}, error() {} };

test('activity server serves the page, the SDK and blocks other folders', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'bb-act-'));
    writeFileSync(join(directory, 'index.html'), '<h1>Gra</h1>');
    writeFileSync(join(tmpdir(), 'bb-secret.txt'), 'secret');
    const page = activity(directory, { port: 0 });
    const server = page.serve(() => ({ clientId: '123', clientSecret: undefined }), quiet);
    await once(server, 'listening');
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
        assert.equal(await (await fetch(`${base}/`)).text(), '<h1>Gra</h1>');
        assert.equal(await (await fetch(`${base}/.proxy/index.html`)).text(), '<h1>Gra</h1>');
        assert.deepEqual(await (await fetch(`${base}/api/config`)).json(), { clientId: '123', login: false });
        assert.match(await (await fetch(`${base}/better.js`)).text(), /export async function discord/);
        assert.match(await (await fetch(`${base}/sdk.js`)).text(), /DiscordSDK/);
        assert.equal((await fetch(`${base}/..%2Fbb-secret.txt`)).status, 403);
        assert.equal((await fetch(`${base}/api/token`, { method: 'POST', body: '{"code":"x"}' })).status, 503);
    } finally {
        page.close();
        rmSync(directory, { recursive: true, force: true });
        rmSync(join(tmpdir(), 'bb-secret.txt'), { force: true });
    }
});

test('a button opens the activity and bulk updates keep the Entry Point command', async () => {
    const calls = [];
    const rest = {
        get: async path => (path.endsWith('/commands') ? [{ id: '55', type: 4, name: 'launch', description: '', handler: 2 }] : {}),
        post: async (path, body) => calls.push({ path, body }),
        put: async (path, body) => calls.push({ path, body }),
    };
    const bot = new Bot({ token: 't', rest, logger: quiet, footer: false });
    bot.command('gra', panel().button('Zagraj', activity()));
    await bot.registerCommands('2');
    assert.deepEqual(calls[0].body.map(c => c.type), [1, 4]);
    assert.equal(calls[0].body[1].id, '55');
    await bot.dispatch('INTERACTION_CREATE', { id: '1', token: 'x', application_id: '2', type: 2, user: { id: '3' }, data: { name: 'gra' } });
    const id = calls[1].body.data.components[0].components[0].components[0].custom_id;
    await bot.dispatch('INTERACTION_CREATE', { id: '1', token: 'x', application_id: '2', type: 3, user: { id: '3' }, data: { custom_id: id, component_type: 2 } });
    assert.equal(calls[2].body.type, 12);
});

test('the bot explains what is missing in the Developer Portal', async () => {
    const logs = [];
    const rest = {
        get: async path => (path.endsWith('/commands') ? [] : path === '/gateway/bot' ? { shards: 1 } : { id: '42', redirect_uris: [] }),
        post: async () => ({}), put: async () => ({}), patch: async () => ({}),
    };
    class Socket extends EventTarget { readyState = 0; close() {} send() {} }
    const bot = new Bot({ token: 't', rest, footer: false, WebSocket: Socket, logger: { info: m => logs.push(m), warn: m => logs.push(m), error() {} } });
    const page = activity(undefined);
    page.folder = mkdtempSync(join(tmpdir(), 'bb-act-'));
    page.port = 0;
    bot.useActivity(page);
    await bot.start();
    await new Promise(resolve => setTimeout(resolve, 50));
    bot.stop();
    const text = logs.join('\n');
    assert.match(text, /applications\/42\/embedded\/url-mappings/);
    assert.match(text, /Enable Activities/);
    assert.match(text, /DISCORD_CLIENT_SECRET/);
    rmSync(page.folder, { recursive: true, force: true });
});
