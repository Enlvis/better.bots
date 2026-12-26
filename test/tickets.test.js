import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Bot, Store } from '../src/index.js';
import { setupTickets } from '../src/tickets.js';

test('ticket is opened privately, limited to one, and closed with a transcript', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'bb-'));
    const calls = [];
    const record = method => async (path, body, files) => {
        calls.push({ method, path, body, files });
        if (method === 'POST' && path === '/guilds/10/channels') return { id: '555' };
        if (method === 'GET' && path.includes('/messages')) {
            return [{ id: '1', timestamp: 'now', author: { username: 'ala' }, content: 'hello' }];
        }
        return {};
    };
    const rest = { get: record('GET'), post: record('POST'), patch: record('PATCH'), delete: record('DELETE') };
    const errors = [];
    const bot = new Bot({ token: 't', rest, footer: false, logger: { info() {}, warn() {}, error: (...a) => errors.push(a) } });
    bot.user = { id: '99' };
    const store = new Store(join(directory, 't.json'));
    setupTickets(bot, { staffRole: '77', logChannel: '88', store });

    const click = (custom_id, user, extra = {}, channel = '555') => bot.dispatch('INTERACTION_CREATE', {
        id: '1', token: 'x', application_id: '2', type: 3, guild_id: '10', channel_id: channel,
        member: { user: { id: user, username: 'ala' }, roles: [], permissions: '0' }, data: { custom_id, ...extra },
    });
    const form = { components: [{ component: { custom_id: 'problem', value: 'help me' } }] };

    await click('ticket:form:0', '3', form);
    const created = calls.find(c => c.path === '/guilds/10/channels').body;
    assert.equal(created.permission_overwrites[0].deny, '1024');
    await click('ticket:form:0', '3', form);
    assert.equal(calls.filter(c => c.path === '/guilds/10/channels').length, 1);

    await click('ticket:confirm', '4'); // a stranger cannot close it
    assert.equal(calls.some(c => c.method === 'DELETE'), false);
    await click('ticket:confirm', '3');
    const log = calls.find(c => c.path === '/channels/88/messages');
    assert.match(String(log.files.at(-1).data), /ala: hello/);
    assert.ok(calls.indexOf(log) < calls.findIndex(c => c.method === 'DELETE'));
    assert.equal(store.get('open:10:3'), undefined);
    assert.equal(errors.length, 0);
    rmSync(directory, { recursive: true, force: true });
});
