import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readPlatforms } from '../src/start.js';
import { moderation, welcome, when } from '../src/systems.js';
import { TelegramBot } from '../src/platforms/telegram.js';

const directory = mkdtempSync(join(tmpdir(), 'bb-plat-'));
test.after(() => rmSync(directory, { recursive: true, force: true }));
const write = (name, content) => {
    const folder = join(directory, name);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'platform.json'), typeof content === 'string' ? content : JSON.stringify(content));
    return folder;
};

test('platform.json picks one, two or all platforms', () => {
    assert.deepEqual(readPlatforms(join(directory, 'missing')), { discord: true });
    assert.deepEqual(readPlatforms(write('a', { discord: true, telegram: false, slack: true })), { discord: true, slack: true });
    assert.deepEqual(readPlatforms(write('b', { platforms: ['telegram'] })), { telegram: true });
    assert.deepEqual(readPlatforms(write('c', { platforms: 'all' })), { discord: true, telegram: true, slack: true });
    assert.throws(() => readPlatforms(write('d', { platforms: ['whatsapp'] })), /unknown platform "whatsapp"/);
    assert.throws(() => readPlatforms(write('e', { discord: false })), /at least one/);
    assert.throws(() => readPlatforms(write('f', '{ discord: true }')), /not valid JSON/);
});

test('Discord-only systems are skipped on Telegram; welcome and when work there', async () => {
    const calls = [];
    const fetch = async (url, init) => {
        const method = url.split('/').pop();
        calls.push({ method, params: JSON.parse(init.body) });
        const result = method === 'getMe' ? { id: 1, username: 'testbot', is_bot: true } : method === 'getUpdates' ? new Promise(() => {}) : method.startsWith('send') ? { message_id: 1 } : true;
        return new Response(JSON.stringify({ ok: true, result: await result }));
    };
    const logs = [];
    const bot = new TelegramBot({ token: 'T', fetch, logger: { info: m => logs.push(m), warn: m => logs.push(m), error() {} } });
    moderation();
    welcome({ discord: '123', telegram: '-555' }, 'Witaj {name}!');
    when('cześć', 'Hej {name}!');
    const started = bot.start();
    await new Promise(resolve => setTimeout(resolve, 20));
    bot.stop();
    await started.catch(() => {});
    assert.ok(logs.some(line => /moderation\(\) works only on Discord/.test(line)));
    assert.equal(bot.commands.has('ban'), false);
    const from = { id: 7, first_name: 'Ala' };
    await bot.handleUpdate({ update_id: 1, message: { message_id: 1, from, chat: { id: -100, type: 'group', title: 'G' }, new_chat_members: [{ id: 8, first_name: 'Ola' }] } });
    await bot.handleUpdate({ update_id: 2, message: { message_id: 2, from, chat: { id: -100, type: 'group', title: 'G' }, text: 'No cześć' } });
    const sent = calls.filter(call => call.method === 'sendMessage').map(call => [call.params.chat_id, call.params.text]);
    assert.deepEqual(sent, [['-555', 'Witaj Ola!'], ['-100', 'Hej Ala!']]);
});
