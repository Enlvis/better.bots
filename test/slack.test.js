import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { form, panel, poll } from '../src/index.js';
import { SlackBot } from '../src/platforms/slack.js';

const quiet = { info() {}, warn() {}, error() {} };
const directory = mkdtempSync(join(tmpdir(), 'bb-slack-'));
test.after(() => rmSync(directory, { recursive: true, force: true }));

function fakeSlack() {
    const calls = [];
    const fetch = async (url, init) => {
        const body = init.body instanceof URLSearchParams ? Object.fromEntries(init.body) : init.body instanceof FormData ? {} : JSON.parse(init.body);
        const method = url.startsWith('https://slack.com/api/') ? url.slice(22) : url;
        calls.push({ method, body });
        const results = {
            'users.info': { user: { id: body.user, name: 'ala', real_name: 'Ala Nowak', is_admin: false } },
            'chat.postMessage': { ts: '111.222', channel: 'C1' },
            'auth.test': { user_id: 'B1', user: 'betterbot', team: 'Team' },
            'files.getUploadURLExternal': { upload_url: 'https://files.slack.test/up', file_id: 'F1' },
        };
        return new Response(JSON.stringify({ ok: true, ...(results[method] ?? {}) }));
    };
    const bot = new SlackBot({ token: 'xoxb', appToken: 'xapp', fetch, logger: quiet, settingsDir: directory });
    return { bot, calls };
}
const slash = (command, text = '') => ({ type: 'slash_commands', payload: { command, text, user_id: 'U1', channel_id: 'C1', response_url: 'https://hooks.slack.test/r', trigger_id: 'T1' } });
const action = (actionId, extra = {}) => ({ type: 'interactive', payload: { type: 'block_actions', user: { id: 'U1' }, channel: { id: 'C1' }, container: { message_ts: '1.2' }, response_url: 'https://hooks.slack.test/a', trigger_id: 'T2', actions: [{ action_id: actionId, type: 'button', ...extra }] } });

test('a slash command answers through the response URL with mrkdwn', async () => {
    const { bot, calls } = fakeSlack();
    bot.command('hej', 'Cześć **{name}**!');
    await bot.handleEnvelope(slash('/hej'));
    const reply = calls.find(call => call.method === 'https://hooks.slack.test/r').body;
    assert.deepEqual([reply.response_type, reply.blocks[0].text.text], ['in_channel', 'Cześć *Ala Nowak*!']);
});

test('panels become Block Kit with a colored line; buttons and menus route back', async () => {
    const { bot, calls } = fakeSlack();
    bot.command('menu', panel({ accent: 0xff8800 }).title('Sklep').text('Witaj').button('Regulamin', 'Nie spamuj.').menu({ '💰 Cennik': 'Logo: 50 zł' }).footer('stopka'));
    await bot.handleEnvelope(slash('/menu'));
    const { attachments: [attachment] } = calls.at(-1).body;
    assert.equal(attachment.color, '#ff8800');
    assert.deepEqual(attachment.blocks.map(block => block.type), ['header', 'section', 'actions', 'actions', 'divider', 'context']);
    const buttonId = attachment.blocks[2].elements[0].action_id;
    const menu = attachment.blocks[3].elements[0];
    await bot.handleEnvelope(action(buttonId));
    assert.deepEqual([calls.at(-1).body.response_type, calls.at(-1).body.blocks[0].text.text], ['ephemeral', 'Nie spamuj.']);
    await bot.handleEnvelope(action(menu.action_id, { type: 'static_select', selected_option: { value: menu.options[0].value } }));
    assert.equal(calls.at(-1).body.blocks[0].text.text, 'Logo: 50 zł');
});

test('a form opens a real Slack modal and the answer uses the values', async () => {
    const { bot, calls } = fakeSlack();
    bot.command('opinia', form('Opinia o naszym serwerze', { Nick: 'text', Ocena: ['⭐ 5', '⭐ 4'], Zgoda: 'checkbox' }, 'Dzięki {Nick}, ocena {Ocena}, zgoda {Zgoda}'));
    await bot.handleEnvelope(slash('/opinia'));
    const { view } = calls.find(call => call.method === 'views.open').body;
    assert.equal(view.title.text, 'Opinia o naszym serwerze'); // 24 characters, Slack's limit
    assert.deepEqual(view.blocks.map(block => block.element.type), ['plain_text_input', 'static_select', 'checkboxes']);
    await bot.handleEnvelope({ type: 'interactive', payload: { type: 'view_submission', user: { id: 'U1' }, view: {
        callback_id: view.callback_id, private_metadata: view.private_metadata,
        state: { values: { f0: { v: { value: 'ala' } }, f1: { v: { selected_option: { value: '5' } } }, f2: { v: { selected_options: [{ value: 'yes' }] } } } },
    } } });
    const answer = calls.find(call => call.method === 'chat.postEphemeral').body;
    assert.deepEqual([answer.channel, answer.user, answer.blocks[0].text.text], ['C1', 'U1', 'Dzięki ala, ocena 5, zgoda tak']);
});

test('polls are drawn with buttons and count votes', async () => {
    const { bot, calls } = fakeSlack();
    bot.command('ankieta', poll('Pizza?', ['🍕 Tak', 'Nie']));
    await bot.handleEnvelope(slash('/ankieta'));
    const vote = calls.at(-1).body.attachments[0].blocks[1].elements[0].action_id;
    await bot.handleEnvelope(action(vote));
    const updated = calls.at(-1).body;
    assert.equal(updated.replace_original, true);
    assert.equal(updated.attachments[0].blocks[1].elements[0].text.text, '🍕 Tak (1)');
});

test('the manifest lists commands, and messages and joins reach listeners', async () => {
    const { bot } = fakeSlack();
    bot.command('punkty dodaj', 'Dodaje', 'ok');
    bot.command('hej', 'Wita', 'ok');
    const seen = [];
    bot.on('message', message => seen.push(`${message.author.global_name}: ${message.content}`));
    bot.on('join', member => seen.push(`join ${member.user.id}`));
    await bot.registerCommands();
    const manifest = JSON.parse(readFileSync(join(directory, 'slack-manifest.json'), 'utf8'));
    assert.deepEqual(manifest.features.slash_commands.map(c => [c.command, c.usage_hint]), [['/punkty', 'dodaj'], ['/hej', undefined]]);
    assert.equal(manifest.settings.socket_mode_enabled, true);
    await bot.handleEnvelope({ type: 'events_api', payload: { event: { type: 'message', user: 'U1', text: 'cześć', channel: 'C1', ts: '1' } } });
    await bot.handleEnvelope({ type: 'events_api', payload: { event: { type: 'message', bot_id: 'B', text: 'echo', channel: 'C1', ts: '2' } } });
    await bot.handleEnvelope({ type: 'events_api', payload: { event: { type: 'member_joined_channel', user: 'U2', channel: 'C1' } } });
    assert.deepEqual(seen, ['Ala Nowak: cześć', 'join U2']);
});
