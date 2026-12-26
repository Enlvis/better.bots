import test from 'node:test';
import assert from 'node:assert/strict';
import { Bot, Form, button, form, panel, webhook } from '../src/index.js';
import { commandsJson, normalizeCommand } from '../src/commands.js';

const quiet = { info() {}, warn() {}, error() {} };
function fakeBot(options = {}) {
    const calls = [];
    const record = method => async (path, body, files) => {
        calls.push({ method, path, body, files });
        if (path === '/users/@me/channels') return { id: '77' };
        if (path === '/gateway/bot') return { shards: 3, session_start_limit: { max_concurrency: 1 } };
        return { id: 'm1' };
    };
    const rest = { get: record('GET'), post: record('POST'), put: record('PUT'), patch: record('PATCH'), delete: record('DELETE') };
    return { calls, bot: new Bot({ token: 't', rest, logger: quiet, footer: false, ...options }) };
}
const interaction = (type, data, extra = {}) => ({
    id: '1', token: 'tok', application_id: '2', type, guild_id: '10', channel_id: '20',
    member: { user: { id: '3', username: 'ala' }, permissions: '0' }, data, ...extra,
});
const lastText = calls => {
    const data = calls.at(-1).body.data ?? calls.at(-1).body;
    return data.components[0].components?.[0]?.content ?? data.components[0].content;
};

test('subcommands, groups, choices, min/max and placement build the right JSON', () => {
    const list = [
        { name: 'ticket otworz', description: 'Open', options: { powod: 'string?', ile: { type: 'integer', min: 1, max: 5 } }, run() {} },
        { name: 'ticket admin usun', description: 'Delete', admin: true, run() {} },
        { name: 'kolor', description: 'Pick', options: { kolor: ['Czerwony', 'Niebieski'] }, dm: true, run() {} },
        { kind: 'user', name: 'Pokaż profil', everywhere: true, run() {} },
    ].map(normalizeCommand);
    const [ticket, kolor, profile] = commandsJson(list);
    assert.deepEqual(ticket.options.map(o => [o.name, o.type]), [['otworz', 1], ['admin', 2]]);
    assert.deepEqual(ticket.options[0].options.map(o => [o.name, o.required, o.min_value]), [['ile', true, 1], ['powod', false, undefined]]);
    assert.equal(ticket.options[1].options[0].name, 'usun');
    assert.equal(ticket.default_member_permissions, undefined);
    assert.deepEqual(kolor.options[0].choices, [{ name: 'Czerwony', value: 'Czerwony' }, { name: 'Niebieski', value: 'Niebieski' }]);
    assert.deepEqual(kolor.contexts, [0, 1]);
    assert.deepEqual([profile.type, profile.integration_types, profile.description], [2, [0, 1], undefined]);
    assert.throws(() => commandsJson([...list, normalizeCommand({ name: 'ticket', description: 'x', run() {} })]), /subcommands/);
});

test('subcommand runs with full option objects and admin is checked at run time', async () => {
    const { bot, calls } = fakeBot();
    let seen;
    bot.command({ name: 'daj rola', description: 'd', options: { osoba: 'user' }, run: ctx => { seen = `${ctx.options.osoba} ${ctx.options.osoba.username}`; } });
    bot.command({ name: 'ban', description: 'd', admin: true, run: ctx => ctx.reply('done') });
    await bot.dispatch('INTERACTION_CREATE', interaction(2, {
        name: 'daj', options: [{ type: 1, name: 'rola', options: [{ name: 'osoba', type: 6, value: '9' }] }],
        resolved: { users: { 9: { id: '9', username: 'ola' } } },
    }));
    assert.equal(seen, '<@9> ola');
    await bot.dispatch('INTERACTION_CREATE', interaction(2, { name: 'ban' }));
    assert.match(lastText(calls), /administracji/);
});

test('autocomplete filters a list or calls a function', async () => {
    const { bot, calls } = fakeBot();
    bot.command({ name: 'gra', description: 'd', options: { tytul: { type: 'string', autocomplete: ['Minecraft', 'Fortnite', 'Mine Blocks'] } }, run() {} });
    await bot.dispatch('INTERACTION_CREATE', interaction(4, { name: 'gra', options: [{ name: 'tytul', type: 3, value: 'mine', focused: true }] }));
    assert.deepEqual(calls[0].body, { type: 8, data: { choices: [{ name: 'Minecraft', value: 'Minecraft' }, { name: 'Mine Blocks', value: 'Mine Blocks' }] } });
});

test('right-click user command answers with {target}', async () => {
    const { bot, calls } = fakeBot();
    bot.userCommand('Przywitaj', 'Cześć {target}!');
    await bot.dispatch('INTERACTION_CREATE', interaction(2, { type: 2, name: 'Przywitaj', target_id: '9', resolved: { users: { 9: { id: '9' } } } }));
    assert.equal(lastText(calls), 'Cześć <@9>!');
    assert.equal(calls[0].body.data.flags & 64, 64);
});

test('a button opens a form and the answer gets the field values', async () => {
    const { bot, calls } = fakeBot();
    bot.command('opinia', panel().button('Napisz', form('Opinia', { Nick: 'text', Ocena: ['⭐ 5', '⭐ 4'], Zgoda: 'checkbox' }, 'Dzięki {Nick}, ocena {Ocena}, zgoda {Zgoda}')));
    await bot.dispatch('INTERACTION_CREATE', interaction(2, { name: 'opinia' }));
    const buttonId = calls[0].body.data.components[0].components[0].components[0].custom_id;
    await bot.dispatch('INTERACTION_CREATE', interaction(3, { custom_id: buttonId, component_type: 2 }));
    const modal = calls[1].body;
    assert.equal(modal.type, 9);
    assert.deepEqual(modal.data.components.map(c => [c.type, c.component.type]), [[18, 4], [18, 3], [18, 23]]);
    assert.equal(modal.data.components[1].component.options[0].label, '× 5');
    await bot.dispatch('INTERACTION_CREATE', interaction(5, {
        custom_id: modal.data.custom_id,
        components: [
            { type: 18, component: { type: 4, custom_id: 'f0', value: 'ala' } },
            { type: 18, component: { type: 3, custom_id: 'f1', values: ['5'] } },
            { type: 18, component: { type: 23, custom_id: 'f2', value: true } },
        ],
    }));
    assert.equal(lastText(calls), 'Dzięki ala, ocena 5, zgoda tak');
});

test('all Components V2 parts are built correctly', () => {
    const inner = panel().text('Odpowiedź').image(Buffer.from('i'), { name: 'faq.png' });
    const message = panel({ spoiler: true })
        .section(['Tytuł', 'Opis'], Buffer.from('t'), { alt: 'logo' })
        .gallery(Buffer.from('a'), Buffer.from('b'))
        .file(Buffer.from('pdf'), { name: 'regulamin.pdf' })
        .divider({ big: true }).space()
        .collapse('Pytanie 1', inner).collapse('Pytanie 2', 'Tekst', { open: true })
        .button('Strona', 'https://example.com').more({ ':edit: Edytuj': 'ok', 'Usuń!': 'usunięto' }).premium('123456789012345678')
        .pick('user', 'Wybrałeś {selected}', { max: 3 })
        .build();
    const [section, gallery, file, big, space, collapse, row, pick] = message.components[0].components;
    assert.equal(message.components[0].spoiler, true);
    assert.deepEqual([section.type, section.accessory.type, section.components.length], [9, 11, 2]);
    assert.equal(gallery.items.length, 2);
    assert.equal(file.file.url, 'attachment://regulamin.pdf');
    assert.deepEqual([big.spacing, space.divider], [2, false]);
    assert.deepEqual([collapse.type, collapse.items.length, collapse.items[1].expanded], [24, 2, true]);
    assert.deepEqual(row.components.map(c => [c.type, c.style]), [[2, 5], [25, undefined], [2, 6]]);
    assert.deepEqual(row.components[1].groups[0].components.map(c => c.style), [1, 2]);
    assert.deepEqual([pick.components[0].type, pick.components[0].max_values], [5, 3]);
    assert.ok(message.files.some(f => f.name === 'faq.png'));
});

test('a user menu fills {selected} with mentions', async () => {
    const { bot, calls } = fakeBot();
    bot.command('wybierz', panel().pick('role', 'Role: {selected}', { max: 2 }));
    await bot.dispatch('INTERACTION_CREATE', interaction(2, { name: 'wybierz' }));
    const id = calls[0].body.data.components[0].components[0].components[0].custom_id;
    await bot.dispatch('INTERACTION_CREATE', interaction(3, { custom_id: id, component_type: 6, values: ['5', '6'] }));
    assert.equal(lastText(calls), 'Role: <@&5>, <@&6>');
});

test('message helpers: edit, delete, dm, react, poll and deferUpdate', async () => {
    const { bot, calls } = fakeBot();
    bot.emojis.set('ok', { id: '123456789012345678', name: 'ok' });
    await bot.edit('1', '2', 'nowy');
    await bot.delete('1', '2');
    await bot.dm('9', 'hej');
    await bot.react('1', '2', ':ok:');
    await bot.poll('1', 'Pizza?', ['🍕 Tak', 'Nie'], { hours: 2 });
    assert.deepEqual(calls.map(c => `${c.method} ${c.path}`), [
        'PATCH /channels/1/messages/2', 'DELETE /channels/1/messages/2', 'POST /users/@me/channels',
        'POST /channels/77/messages', 'PUT /channels/1/messages/2/reactions/ok%3A123456789012345678/@me', 'POST /channels/1/messages',
    ]);
    assert.deepEqual(calls.at(-1).body.poll.answers[0], { poll_media: { text: 'Tak', emoji: { id: undefined, name: '🍕' } } });
    bot.component('cisza', async ctx => { await ctx.deferUpdate(); await ctx.update('zmienione'); });
    await bot.dispatch('INTERACTION_CREATE', interaction(3, { custom_id: 'cisza', component_type: 2 }));
    assert.deepEqual(calls.slice(-2).map(c => c.body.type ?? c.method), [6, 'PATCH']);
});

test('status, shards, cache and friendly events', async () => {
    const sockets = [];
    class Socket extends EventTarget { readyState = 1; sent = []; constructor() { super(); sockets.push(this); } send(d) { this.sent.push(JSON.parse(d)); } close() {} }
    const { bot } = fakeBot({ WebSocket: Socket });
    let joined;
    bot.on('join', member => { joined = member.user.id; });
    assert.ok(bot.intents & 2);
    bot.global().status('Pomagam', 'custom', 'dnd');
    await bot.start();
    bot.status('Minecraft', 'playing');
    bot.stop();
    assert.equal(sockets.length, 1); // other shards wait 5 s and were cancelled by stop()
    assert.deepEqual(sockets[0].sent.at(-1), { op: 3, d: { since: null, activities: [{ type: 0, name: 'Minecraft' }], status: 'online', afk: false } });
    await bot.dispatch('GUILD_CREATE', { id: '10', name: 'S', channels: [{ id: '20', name: 'ogólny' }], members: [] });
    await bot.dispatch('GUILD_MEMBER_ADD', { guild_id: '10', user: { id: '9', username: 'ola' } });
    assert.deepEqual([bot.guilds.get('10').name, bot.channels.get('20').guild_id, bot.users.get('9').username, joined], ['S', '10', 'ola', '9']);
});

test('webhook URLs are validated', () => {
    assert.throws(() => webhook('https://example.com/x'), /webhook URL/);
    assert.equal(typeof webhook('https://discord.com/api/webhooks/123/abc-DEF').send, 'function');
    assert.ok(form('A', { B: 'long?' }) instanceof Form);
    assert.throws(() => form('A', { B: 'zly' }), /Unknown form field/);
    assert.equal(button(':go: Go', { id: 'g' }).emoji.pending, true);
});
