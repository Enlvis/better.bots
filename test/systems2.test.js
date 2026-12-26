import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Bot, Store } from '../src/index.js';
import { duration, giveaway, levels, moderation, roles, verify } from '../src/systems.js';

const quiet = { info() {}, warn() {}, error() {} };
const directory = mkdtempSync(join(tmpdir(), 'bb-sys-'));
test.after(() => rmSync(directory, { recursive: true, force: true }));

function fakeBot(answers = {}) {
    const calls = [];
    const record = method => async (path, body) => {
        calls.push({ method, path, body });
        for (const [prefix, value] of Object.entries(answers)) if (`${method} ${path}`.startsWith(prefix)) return value;
        return { id: 'm1' };
    };
    const rest = { get: record('GET'), post: record('POST'), put: record('PUT'), patch: record('PATCH'), delete: record('DELETE') };
    const bot = new Bot({ token: 't', rest, logger: quiet, footer: false });
    bot.user = { id: '99' };
    return { calls, bot };
}
const member = (id, permissions = '0', roleIds = []) => ({ user: { id, username: `u${id}` }, permissions, roles: roleIds });
const slash = (data, who = member('3', '8')) => ({ id: '1', token: 'x', application_id: '2', type: 2, guild_id: '5', channel_id: '6', member: who, data });
const click = (custom_id, who, extra = {}) => ({ id: '1', token: 'x', application_id: '2', type: 3, guild_id: '5', channel_id: '6', member: who, data: { custom_id, component_type: 2, ...extra } });
const content = body => (body.data ?? body).components[0].components?.[0]?.content ?? (body.data ?? body).components[0].content;
const userOption = (name, id) => ({ options: [{ name, type: 6, value: id }], resolved: { users: { [id]: { id } } } });

test('duration understands minutes, hours and days', () => {
    assert.deepEqual(['30s', '10', '2h', '1d', '1,5h'].map(duration), [30_000, 600_000, 7_200_000, 86_400_000, 5_400_000]);
    assert.throws(() => duration('jutro'), /30m/);
});

test('moderation checks permissions, protects the user, acts and logs', async () => {
    const { bot, calls } = fakeBot({ 'GET /channels/6/messages': [{ id: 'a', timestamp: new Date().toISOString() }, { id: 'b', timestamp: new Date().toISOString() }, { id: 'old', timestamp: '2020-01-01T00:00:00Z' }] });
    moderation({ logChannel: '777' });
    await bot.start(); bot.stop();
    const ban = { name: 'ban', ...userOption('osoba', '9') };
    ban.options.push({ name: 'powod', type: 3, value: 'spam' });
    await bot.dispatch('INTERACTION_CREATE', slash(ban, member('3', '0')));
    assert.match(content(calls.at(-1).body), /uprawnień/);
    calls.length = 0;
    await bot.dispatch('INTERACTION_CREATE', slash(ban, member('3', String(1 << 2))));
    assert.deepEqual(calls.map(c => `${c.method} ${c.path}`), ['POST /users/@me/channels', 'POST /channels/m1/messages', 'PUT /guilds/5/bans/9', 'POST /channels/777/messages', 'POST /interactions/1/x/callback']);
    assert.match(content(calls.at(-1).body), /zbanowany. Powód: spam/);
    await bot.dispatch('INTERACTION_CREATE', slash({ name: 'kick', ...userOption('osoba', '3') }));
    assert.match(content(calls.at(-1).body), /na sobie/);
    calls.length = 0;
    await bot.dispatch('INTERACTION_CREATE', slash({ name: 'clear', options: [{ name: 'ile', type: 4, value: 3 }] }));
    assert.deepEqual(calls.find(c => c.path.endsWith('bulk-delete')).body, { messages: ['a', 'b'] });
});

test('levels give XP, level up, add the reward role and show a card', async () => {
    const { bot, calls } = fakeBot();
    levels({ xp: [60, 60], cooldown: 0, roles: { 1: '444' }, store: new Store(join(directory, 'lv.json')) });
    await bot.start(); bot.stop();
    assert.ok(bot.intents & (1 << 9));
    calls.length = 0;
    await bot.dispatch('MESSAGE_CREATE', { guild_id: '5', channel_id: '6', author: { id: '9', username: 'ola' }, content: 'hej' });
    assert.equal(calls.length, 0);
    await bot.dispatch('MESSAGE_CREATE', { guild_id: '5', channel_id: '6', author: { id: '9', username: 'ola' }, content: 'hej' });
    assert.deepEqual(calls.map(c => `${c.method} ${c.path}`), ['PUT /guilds/5/members/9/roles/444', 'POST /channels/6/messages']);
    assert.equal(content(calls[1].body), 'GG <@9>! Masz teraz poziom **1**.');
    await bot.dispatch('INTERACTION_CREATE', slash({ name: 'poziom', options: [{ type: 1, name: 'ranking' }] }));
    assert.match(calls.at(-1).body.data.components[0].components[1].content, /<@9> — poziom 1/);
});

test('roles panel toggles roles and ignores foreign role ids', async () => {
    const { bot, calls } = fakeBot();
    roles({ '🎮 Gracz': '111111111111111111', '🎨 Artysta': '222222222222222222' });
    await bot.start(); bot.stop();
    await bot.dispatch('INTERACTION_CREATE', slash({ name: 'role' }));
    const panelMessage = calls.find(c => c.path === '/channels/6/messages').body;
    const ids = panelMessage.components[0].components[2].components.map(b => b.custom_id);
    assert.deepEqual(ids, ['roles-role:111111111111111111', 'roles-role:222222222222222222']);
    calls.length = 0;
    await bot.dispatch('INTERACTION_CREATE', click(ids[0], member('9')));
    await bot.dispatch('INTERACTION_CREATE', click(ids[0], member('9', '0', ['111111111111111111'])));
    await bot.dispatch('INTERACTION_CREATE', click('roles-role:333333333333333333', member('9')));
    assert.deepEqual(calls.filter(c => c.path.includes('/roles/')).map(c => c.method), ['PUT', 'DELETE']);
    assert.equal(content(calls.at(-1).body), 'Bez zmian.');
});

test('giveaway: start, join, leave, automatic draw', async () => {
    const { bot, calls } = fakeBot({ 'POST /channels/6/messages': { id: 'msg1' } });
    const store = new Store(join(directory, 'gw.json'));
    giveaway({ store });
    await bot.start(); bot.stop();
    await bot.dispatch('INTERACTION_CREATE', slash({ name: 'giveaway', options: [{ type: 1, name: 'start', options: [{ name: 'nagroda', type: 3, value: 'Nitro' }, { name: 'czas', type: 3, value: '1h' }] }] }));
    const [key] = store.keys('g:');
    const joinId = `giveaway:join:${key.slice(2)}`;
    await bot.dispatch('INTERACTION_CREATE', click(joinId, member('7')));
    await bot.dispatch('INTERACTION_CREATE', click(joinId, member('8')));
    await bot.dispatch('INTERACTION_CREATE', click(joinId, member('8')));
    assert.deepEqual(store.get(key).entrants, ['7']);
    store.set(key, { ...store.get(key), end: Date.now() - 1 });
    calls.length = 0;
    await bot.dispatch('READY', { user: { id: '99', username: 'bot' }, application: { id: '2' } });
    await new Promise(resolve => setTimeout(resolve, 10_100));
    bot.stop();
    assert.deepEqual(store.get(key).result, ['7']);
    assert.match(content(calls.find(c => c.method === 'POST' && c.path === '/channels/6/messages').body), /Gratulacje <@7>! Wygrywacie \*\*Nitro\*\*/);
});

test('verify with captcha gives the role only for the right answer', async () => {
    const { bot, calls } = fakeBot();
    verify('555555555555555555', { captcha: true });
    await bot.start(); bot.stop();
    await bot.dispatch('INTERACTION_CREATE', click('verify-weryfikacja', member('9')));
    const modal = calls.at(-1).body.data;
    const [a, b] = modal.components[0].label.match(/\d+/g).map(Number);
    const submit = answer => ({ id: '1', token: 'x', application_id: '2', type: 5, guild_id: '5', channel_id: '6', member: member('9'), data: { custom_id: 'verify-weryfikacja-check', components: [{ type: 18, component: { type: 4, custom_id: 'answer', value: String(answer) } }] } });
    await bot.dispatch('INTERACTION_CREATE', submit(a + b + 1));
    assert.match(content(calls.at(-1).body), /Zła odpowiedź/);
    await bot.dispatch('INTERACTION_CREATE', click('verify-weryfikacja', member('9')));
    const [c, d] = calls.at(-1).body.data.components[0].label.match(/\d+/g).map(Number);
    await bot.dispatch('INTERACTION_CREATE', submit(c + d));
    assert.ok(calls.some(x => x.method === 'PUT' && x.path === '/guilds/5/members/9/roles/555555555555555555'));
    assert.match(content(calls.at(-1).body), /Zweryfikowano/);
});
