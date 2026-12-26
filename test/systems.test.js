import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Bot, Store, poll } from '../src/index.js';
import { goodbye, points, welcome, when } from '../src/systems.js';

const quiet = { info() {}, warn() {}, error() {} };
function fakeBot() {
    const calls = [];
    const record = method => async (path, body) => { calls.push({ method, path, body }); return {}; };
    const rest = { get: record('GET'), post: record('POST'), put: record('PUT'), patch: record('PATCH'), delete: record('DELETE') };
    return { calls, bot: new Bot({ token: 't', rest, logger: quiet, footer: false }) };
}
const text = call => (call.body.data ?? call.body).components[0].components?.[0]?.content ?? (call.body.data ?? call.body).components[0].content;
const slash = (data, permissions = '8') => ({ id: '1', token: 'x', application_id: '2', type: 2, guild_id: '5', channel_id: '6', member: { user: { id: '3', username: 'ala' }, permissions }, data });

test('welcome, goodbye and when need no functions', async () => {
    const { bot, calls } = fakeBot();
    welcome('100', 'Witaj {mention} na {server}! Jest nas {count}.');
    goodbye('100', '{name} wyszedł.');
    when('cześć', 'Hej {name}!');
    await bot.start();
    bot.stop();
    await bot.dispatch('GUILD_CREATE', { id: '5', name: 'Serwer', member_count: 9 });
    await bot.dispatch('GUILD_MEMBER_ADD', { guild_id: '5', user: { id: '7', username: 'ola' } });
    await bot.dispatch('GUILD_MEMBER_REMOVE', { guild_id: '5', user: { id: '7', username: 'ola' } });
    await bot.dispatch('MESSAGE_CREATE', { id: '1', channel_id: '6', content: 'No CZEŚĆ wszystkim', author: { id: '8', username: 'ewa' } });
    await bot.dispatch('MESSAGE_CREATE', { id: '2', channel_id: '6', content: 'nic', author: { id: '8', username: 'ewa' } });
    const sent = calls.filter(c => c.method === 'POST');
    assert.deepEqual(sent.map(text), ['Witaj <@7> na Serwer! Jest nas 10.', 'ola wyszedł.', 'Hej ewa!']);
    assert.deepEqual(sent[0].body.allowed_mentions, { parse: ['users', 'roles'] });
    assert.ok(bot.intents & (1 << 1) && bot.intents & (1 << 15));
});

test('points system: add, check, ranking and admin only for changes', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'bb-pts-'));
    const { bot, calls } = fakeBot();
    points('punkty', { goal: 100, store: new Store(join(directory, 'p.json')) });
    await bot.start();
    bot.stop();
    const add = { name: 'punkty', options: [{ type: 1, name: 'dodaj', options: [{ name: 'osoba', type: 6, value: '9' }, { name: 'ile', type: 4, value: 40 }] }], resolved: { users: { 9: { id: '9' } } } };
    await bot.dispatch('INTERACTION_CREATE', slash(add));
    await bot.dispatch('INTERACTION_CREATE', slash(add, '0'));
    await bot.dispatch('INTERACTION_CREATE', slash({ name: 'punkty', options: [{ type: 1, name: 'sprawdz', options: [{ name: 'osoba', type: 6, value: '9' }] }] }));
    await bot.dispatch('INTERACTION_CREATE', slash({ name: 'punkty', options: [{ type: 1, name: 'ranking' }] }));
    const replies = calls.filter(c => c.method === 'POST');
    assert.equal(text(replies[0]), '<@9>: 40 punkty.');
    assert.match(text(replies[1]), /administracji/);
    assert.match(replies[2].body.data.components[0].components[2].content, /40 \/ 100/);
    assert.match(replies[3].body.data.components[0].components[1].content, /1\.\*\* <@9> — 40/);
    rmSync(directory, { recursive: true, force: true });
});

test('a poll is an answer and {servers} updates the status', async () => {
    const { bot, calls } = fakeBot();
    bot.command('ankieta', poll('Pizza?', ['🍕 Tak', 'Nie'], { hours: 2 }));
    await bot.dispatch('INTERACTION_CREATE', slash({ name: 'ankieta' }));
    assert.equal(calls[0].body.data.poll.duration, 2);
    bot.status('Na {servers} serwerach');
    assert.equal(bot.presence.activities[0].state, 'Na 0 serwerach');
});
