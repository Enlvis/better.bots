import test from 'node:test';
import assert from 'node:assert/strict';
import { form, panel, poll } from '../src/index.js';
import { TelegramBot } from '../src/platforms/telegram.js';

const quiet = { info() {}, warn() {}, error() {} };
function fakeTelegram(answers = {}) {
    const calls = [];
    let id = 100;
    const fetch = async (url, init) => {
        const method = url.split('/').pop();
        let params;
        if (init.body instanceof FormData) {
            params = { files: [] };
            for (const [key, value] of init.body.entries()) {
                if (typeof value === 'string') params[key] = /^[[{]/.test(value) ? JSON.parse(value) : value;
                else params.files.push(key);
            }
        } else params = JSON.parse(init.body);
        calls.push({ method, params });
        const result = answers[method] ?? (method.startsWith('send') ? { message_id: ++id } : true);
        return new Response(JSON.stringify({ ok: true, result }));
    };
    const bot = new TelegramBot({ token: 'T', fetch, logger: quiet });
    bot.user = { id: '1', username: 'testbot' };
    return { bot, calls };
}
const from = { id: 7, first_name: 'Ala', username: 'ala' };
const group = { id: -100, type: 'supergroup', title: 'Grupa' };
const message = (text, chat = group) => ({ update_id: 1, message: { message_id: 5, from, chat, text } });
const click = (data, messageId = 50) => ({ update_id: 2, callback_query: { id: 'cb', from, data, message: { message_id: messageId, chat: group, text: 'x' } } });

test('a text command answers in the chat with HTML', async () => {
    const { bot, calls } = fakeTelegram();
    bot.command('hej', 'Cześć **{name}**!');
    await bot.handleUpdate(message('/hej@testbot'));
    await bot.handleUpdate(message('/hej@innybot'));
    assert.equal(calls.length, 1);
    assert.deepEqual([calls[0].method, calls[0].params.text, calls[0].params.parse_mode], ['sendMessage', 'Cześć <b>Ala</b>!', 'HTML']);
});

test('panel buttons and menus become a keyboard; short private answers are pop-ups', async () => {
    const { bot, calls } = fakeTelegram();
    bot.command('menu', panel().title('Sklep').button('Regulamin', 'Nie spamuj.').button('Strona', 'https://example.com').menu({ '💰 Cennik': 'Logo: 50 zł', '👤 Ja': 'Jesteś {name}' }));
    await bot.handleUpdate(message('/menu'));
    const { text, reply_markup: { inline_keyboard: rows } } = calls[0].params;
    assert.equal(text, '<b>Sklep</b>');
    assert.deepEqual(rows.map(row => row.map(button => button.text)), [['Regulamin', 'Strona'], ['💰 × Cennik', '👤 × Ja']]);
    assert.equal(rows[0][1].url, 'https://example.com');
    await bot.handleUpdate(click(rows[0][0].callback_data));
    assert.deepEqual(calls.at(-1), { method: 'answerCallbackQuery', params: { callback_query_id: 'cb', text: 'Nie spamuj.', show_alert: true } });
    await bot.handleUpdate(click(rows[1][1].callback_data));
    assert.equal(calls.at(-1).params.text, 'Jesteś Ala');
});

test('a form is asked step by step and answered with the values', async () => {
    const { bot, calls } = fakeTelegram();
    bot.command('opinia', form('Opinia', { Nick: 'text', Ocena: ['⭐ 5', '⭐ 4'], Zgoda: 'checkbox' }, 'Dzięki {Nick}, ocena {Ocena}, zgoda {Zgoda}'));
    await bot.handleUpdate(message('/opinia'));
    assert.match(calls.at(-1).params.text, /Opinia<\/b> \(1\/3\)\nNick/);
    await bot.handleUpdate(message('Ala123'));
    assert.deepEqual(calls.at(-1).params.reply_markup.inline_keyboard.map(row => row[0].text), ['⭐ 5', '⭐ 4']);
    await bot.handleUpdate(click('bbf:0'));
    await bot.handleUpdate(click('bbf:yes'));
    assert.equal(calls.at(-1).params.text, 'Dzięki Ala123, ocena 5, zgoda tak');
    bot.command('hej', 'Hej!');
    await bot.handleUpdate(message('/opinia'));
    await bot.handleUpdate(message('/hej'));
    assert.equal(calls.at(-1).params.text, 'Hej!'); // another command ends the unfinished form
    await bot.handleUpdate(message('zwykła wiadomość'));
    assert.equal(calls.at(-1).params.text, 'Hej!');
});

test('welcome mentions the new member; photos are sent with a caption; polls are native', async () => {
    const { bot, calls } = fakeTelegram({ getChatMemberCount: 12 });
    bot.on('join', (member, self) => self.send(member.channel_id, 'Witaj {mention}!', { user: member.user, ping: true }));
    await bot.handleUpdate({ update_id: 3, message: { message_id: 9, from, chat: group, new_chat_members: [{ id: 8, first_name: 'Ola' }] } });
    assert.equal(calls.at(-1).params.text, 'Witaj <a href="tg://user?id=8">Ola</a>!');
    assert.equal(bot.guilds.get('-100').member_count, 12);
    await bot.send('-100', panel().title('Zdjęcie').image(Buffer.from('png'), { name: 'a.png' }));
    assert.deepEqual([calls.at(-1).method, calls.at(-1).params.caption, calls.at(-1).params.files], ['sendPhoto', '<b>Zdjęcie</b>', ['photo']]);
    bot.command('ankieta', poll('Pizza?', ['🍕 Tak', 'Nie']));
    await bot.handleUpdate(message('/ankieta'));
    assert.deepEqual(calls.at(-1).params.options, [{ text: '🍕 Tak' }, { text: 'Nie' }]);
});

test('admin commands check group administrators', async () => {
    const { bot, calls } = fakeTelegram({ getChatMember: { status: 'member' } });
    bot.command('tajne', 'Tylko admin', 'OK', { admin: true });
    await bot.handleUpdate(message('/tajne'));
    assert.match(calls.at(-1).params.text, /uprawnień/);
});
