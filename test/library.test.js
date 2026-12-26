import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Bot, REST, Store, banner, button, command, component, env, footer, modal, panel, progressCard } from '../src/index.js';

const quiet = { info() {}, warn() {}, error() {} };
function fakeBot(options) {
    const calls = [];
    const record = method => async (path, body, files) => { calls.push({ method, path, body, files }); };
    const rest = { post: record('POST'), put: record('PUT'), patch: record('PATCH') };
    return { calls, bot: new Bot({ token: 't', rest, logger: quiet, ...options }) };
}
const slash = (name, extra = {}) => ({ id: '1', token: 'x', application_id: '2', type: 2, user: { id: '3' }, data: { name }, ...extra });

test('panel builds a V2 payload with attachments', () => {
    const message = panel().title('A').image(Buffer.from('x')).image(Buffer.from('y'))
        .buttons(button('B', { id: 'b' })).build({ ephemeral: true });
    assert.equal(message.flags, (1 << 15) | (1 << 6));
    assert.equal(new Set(message.files.map(f => f.name)).size, 2);
    assert.throws(() => panel().buttons(button('A', { id: 'a' }), button('B', { id: 'a' })).build(), /Duplicate/);
    assert.throws(() => panel().text('x'.repeat(4001)).build(), /4000/);
    assert.throws(() => modal('m', 'T', []), /1-5/);
});

test('slash command, cooldown and hidden internal errors', async () => {
    const { bot, calls } = fakeBot();
    bot.command({ name: 'ping', description: 'd', cooldown: 60, run: ctx => ctx.reply('pong') });
    bot.command({ name: 'boom', description: 'd', run: () => { throw new Error('secret detail'); } });
    for (const name of ['ping', 'ping', 'boom']) await bot.dispatch('INTERACTION_CREATE', slash(name));
    const texts = calls.map(c => c.body.data.components[0].content);
    assert.equal(texts[0], 'pong');
    assert.match(texts[1], /Poczekaj/);
    assert.doesNotMatch(texts[2], /secret/);
});

test('prefix arguments and component routing', async () => {
    const { bot } = fakeBot({ prefix: '!' });
    let seen;
    bot.command({
        name: 'say', description: 'd', run: ctx => { seen = ctx.options; },
        options: [{ name: 'count', type: 'integer', required: true }, { name: 'text', type: 'string' }],
    });
    await bot.dispatch('MESSAGE_CREATE', { author: { id: '3' }, content: '!say 2 hello there', channel_id: '4' });
    assert.deepEqual(seen, { count: 2, text: 'hello there' });
    bot.component('ticket:close', ctx => { seen = ctx.params; });
    await bot.dispatch('INTERACTION_CREATE', slash('', { type: 3, data: { custom_id: 'ticket:close:42' } }));
    assert.deepEqual(seen, ['42']);
});

test('slash registration puts required options first', async () => {
    const { bot, calls } = fakeBot({ guildId: '9' });
    bot.command({ name: 'a', description: 'd', run() {}, options: [{ name: 'o', type: 'string' }, { name: 'r', type: 'user', required: true }] });
    await bot.registerCommands('2');
    assert.equal(calls[0].path, '/applications/2/guilds/9/commands');
    assert.deepEqual(calls[0].body[0].options.map(o => o.name), ['r', 'o']);
});

test('REST waits on 429 and keeps tokens out of errors', async () => {
    const waits = [];
    const replies = [new Response('{"retry_after":2}', { status: 429 }), new Response('{"ok":1}'), new Response('{"message":"Bad"}', { status: 400 })];
    const rest = new REST('t', { fetch: async () => replies.shift(), wait: async ms => waits.push(ms) });
    assert.deepEqual(await rest.get('/x'), { ok: 1 });
    assert.deepEqual(waits, [2000]);
    await assert.rejects(rest.post('/interactions/123/SECRET/callback', {}), e => !e.message.includes('SECRET'));
});

test('store persists values and refuses damaged files', () => {
    const directory = mkdtempSync(join(tmpdir(), 'bb-'));
    const path = join(directory, 'db.json');
    const first = new Store(path);
    first.update('n', n => n + 1, 0);
    first.update('n', n => n + 1, 0);
    assert.equal(new Store(path).get('n'), undefined); // saved together a moment later
    first.flush();
    assert.equal(new Store(path).get('n'), 2);
    new Store(path, { delay: 0 }).set('n', 3);
    assert.equal(new Store(path).get('n'), 3);
    writeFileSync(path, '{broken');
    assert.throws(() => new Store(path), /Cannot read/);
    rmSync(directory, { recursive: true, force: true });
});

test('SVG graphics render to PNG and escape markup', () => {
    for (const png of [banner({ title: '<script> & "x"' }), footer(), progressCard({ title: 'A', value: 5, max: 10 })]) {
        assert.equal(png.subarray(1, 4).toString(), 'PNG');
    }
    assert.throws(() => banner({ title: 'A', accent: 'red' }), /hex/);
});

test('footer asset is generated, attached and keeps hand-made files', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'bb-'));
    const { bot, calls } = fakeBot({ footer: { directory, label: 'My bot' } });
    await bot.send('1', panel().title('A'));
    await bot.send('1', panel().title('A').footer(false));
    assert.deepEqual(calls[0].files.map(f => f.name), ['footer.png']);
    assert.equal(calls[1].files.length, 0);
    writeFileSync(join(directory, 'footer.png'), 'custom');
    fakeBot({ footer: { directory, label: 'Other' } });
    assert.equal(readFileSync(join(directory, 'footer.png'), 'utf8'), 'custom');
    rmSync(directory, { recursive: true, force: true });
});

test('short command form replies with the built panel', async () => {
    const { bot, calls } = fakeBot({ footer: false });
    bot.command('panel', 'd', panel().title('Hi').buttons(button('B', { id: 'b' })));
    await bot.dispatch('INTERACTION_CREATE', slash('panel'));
    assert.equal(calls[0].body.data.components[0].components[0].content, '## Hi');
});

test('global settings apply to every panel and a panel can override them', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'bb-'));
    const { bot, calls } = fakeBot({ footer: { directory } });
    bot.global().name('Server').footer(false);
    await bot.send('1', panel().title('A'));
    await bot.send('1', panel().title('A').footer(true));
    assert.deepEqual(calls.map(c => c.files.length), [0, 1]);
    rmSync(directory, { recursive: true, force: true });
});

test('standalone declarations are applied on start', async () => {
    command('solo', 'd', panel().title('Solo'));
    component('solo:click', () => {});
    class Socket extends EventTarget { close() {} }
    const { bot } = fakeBot({ footer: false, WebSocket: Socket });
    await bot.start();
    bot.stop();
    assert.ok(bot.commands.has('solo') && bot.components.has('solo:click'));
});

test('env reads a variable and explains a missing one', () => {
    process.env.BB_TEST = ' abc ';
    assert.equal(env('BB_TEST'), 'abc');
    assert.throws(() => env('BB_MISSING'), /BB_MISSING/);
});

test('shortest form: text command, function command and buttons with answers', async () => {
    const { bot, calls } = fakeBot({ footer: false });
    bot.command('hej', 'Hello');
    bot.command('kto', ctx => ctx.user.id);
    bot.command('menu', panel().title('A').button('X', 'from X').button('Y', () => 'from Y'));
    for (const name of ['hej', 'kto', 'menu']) await bot.dispatch('INTERACTION_CREATE', slash(name));
    const row = calls[2].body.data.components[0].components[1].components;
    assert.equal(row.length, 2);
    for (const { custom_id } of row) await bot.dispatch('INTERACTION_CREATE', slash('', { type: 3, data: { custom_id } }));
    const text = i => calls[i].body.data.components[0].content;
    assert.deepEqual([text(0), text(1), text(3), text(4)], ['Hello', '3', 'from X', 'from Y']);
});

test('placeholders are filled per user and the panel stays unchanged', async () => {
    const { bot, calls } = fakeBot({ footer: false });
    bot.command('me', panel().title('Hi {name}').text('{userid} {discordid} {other}'));
    for (const [id, username] of [['1', 'ala_x'], ['2', 'ola']]) {
        await bot.dispatch('INTERACTION_CREATE', slash('me', { user: { id, username } }));
    }
    const texts = calls.map(c => c.body.data.components[0].components.map(t => t.content));
    assert.deepEqual(texts, [['## Hi ala\\_x', '1 1 {other}'], ['## Hi ola', '2 2 {other}']]);
});

test('global prefix: slash by default, prefix on demand, admin stays slash-only', async () => {
    const { bot, calls } = fakeBot({ footer: false });
    const send = content => bot.dispatch('MESSAGE_CREATE', { id: '1', author: { id: '3' }, content, channel_id: '4' });
    bot.command('hej', 'Hello').command({ name: 'secret', description: 'd', admin: true, run: ctx => ctx.reply('leak') });
    for (const value of ['', '/', undefined]) {
        bot.global().prefix(value);
        await send('/hej');
    }
    assert.equal(calls.length, 0);
    bot.global().prefix('!');
    await send('!hej');
    await send('!secret');
    assert.equal(calls[0].body.components[0].content, 'Hello');
    assert.match(calls[1].body.components[0].content, /Użyj \/secret/);
});

test('prefix turns on Message Content Intent once and keeps other flags', async () => {
    const patches = [];
    let flags = 1 << 13;
    const rest = { get: async () => ({ flags }), patch: async (path, body) => { patches.push(body.flags); flags = body.flags; } };
    const bot = new Bot({ token: 't', rest, logger: quiet, prefix: '!' });
    await bot.enableIntents();
    await bot.enableIntents();
    assert.deepEqual(patches, [(1 << 13) | (1 << 19)]);
    await new Bot({ token: 't', rest: {}, logger: quiet }).enableIntents(); // nothing needed, no requests
});

test('menu answers by choice and per-user handlers are never shared', async () => {
    const { bot, calls } = fakeBot({ footer: false });
    bot.command('menu', panel().menu({ '\u{1F4B0} A': 'first', '<:bb:123456789012345678> B': ctx => `id ${ctx.user.id}` }));
    bot.command('my', ctx => panel().button('Show', () => `data of ${ctx.user.id}`));
    bot.command('shop', ctx => panel().menu({ '\u{1F464} Mine': () => `menu of ${ctx.user.id}` }));
    const last = () => calls.at(-1).body.data.components[0];
    const idOf = () => last().components[0].components[0].custom_id;
    const open = async (name, user) => {
        await bot.dispatch('INTERACTION_CREATE', slash(name, { user: { id: user } }));
        return idOf();
    };
    const use = async (custom_id, values) => {
        await bot.dispatch('INTERACTION_CREATE', slash('', { type: 3, user: { id: '9' }, data: { custom_id, values } }));
        return last().content;
    };
    const menu = await open('menu', '1');
    assert.equal(await use(menu, ['0']), 'first');
    assert.equal(await use(menu, ['1']), 'id 9');
    for (const name of ['my', 'shop']) {
        const [first, second] = [await open(name, '1'), await open(name, '2')];
        assert.notEqual(first, second);
        assert.match(await use(second, ['0']), / of 2$/);
        assert.match(await use(first, ['0']), / of 1$/);
    }
});

test('select options require an emoji and get the × prefix', () => {
    const [option] = panel().menu({ '\u{1F4B0} Cennik': 'x' }).build().components[0].components[0].components[0].options;
    assert.deepEqual([option.label, option.emoji.name], ['× Cennik', '\u{1F4B0}']);
    assert.throws(() => panel().menu({ Cennik: 'x' }), /needs an emoji/);
});

test('application emojis are loaded and used as :name:', async () => {
    const sent = [];
    const rest = {
        get: async path => (path === '/applications/@me' ? { id: '5' } : { items: [{ id: '123456789012345678', name: 'shop' }] }),
        post: async (path, body) => sent.push(body),
    };
    const bot = new Bot({ token: 't', rest, logger: quiet, footer: false });
    await bot.loadEmojis();
    const view = panel().title(':shop: A <:shop:999999999999999999>').menu({ ':shop: Buy': 'ok' })
        .buttons(button(':shop: Go', { id: 'go' }));
    await bot.send('1', view);
    const [title, menu, row] = sent[0].components[0].components;
    assert.equal(title.content, '## <:shop:123456789012345678> A <:shop:999999999999999999>');
    assert.equal(menu.components[0].options[0].emoji.id, '123456789012345678');
    assert.deepEqual([row.components[0].label, row.components[0].emoji.id], ['Go', '123456789012345678']);
    await assert.rejects(async () => bot.send('1', panel().menu({ ':nope: X': 'y' })), /not added/);
});

test('a rules panel: header, list, button, image and one text footer', () => {
    const message = panel({ lines: true }).header('A', 'B').list(':a:', 'one', 'two')
        .button('Read', 'text').image(Buffer.from('x')).footer('end').build({ footerImage: 'unused' });
    const children = message.components[0].components;
    assert.deepEqual(children.map(c => c.type), [10, 14, 10, 14, 1, 14, 12, 14, 10]);
    assert.equal(children[2].content, '> :a: one\n> :a: two');
    assert.equal(message.files.length, 1);
});
