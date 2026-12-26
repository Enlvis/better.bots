import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Bot } from '../bot.js';
import { Poll, button, panel, splitEmoji } from '../components.js';
import { UsageError, toMessage } from '../context.js';
import { applyDeclarations } from '../registry.js';
import { parseMessage, plain, toSlackMrkdwn } from './format.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const EVENTS = new Set(['ready', 'message', 'join', 'leave']);
const COMMAND_NAME = /^[a-z0-9_-]{1,32}$/;
const hash = value => createHash('sha256').update(value).digest('hex').slice(0, 12);
const text = (value, max = 75) => ({ type: 'plain_text', text: String(value).slice(0, max) || ' ', emoji: true });
const mention = (id, sign = '@') => Object.defineProperty({ id }, 'toString', { value: () => `<${sign}${id}>`, enumerable: false });

/** One action from a Slack user: a slash command, a click or a form. */
export class SlackContext {
    deferred = false;
    replied = false;
    params = [];
    placeholders = {};
    options = {};
    values = [];
    selected = [];
    fields = {};

    constructor(bot, { channel, user, responseUrl, triggerId, messageTs, args, source }) {
        this.bot = bot;
        this.channelId = channel;
        this.guildId = channel;
        this.user = user;
        this.responseUrl = responseUrl;
        this.triggerId = triggerId;
        this.messageTs = messageTs;
        this.args = args;
        this.source = source;
    }

    #defaults() {
        return { user: this.user, values: this.placeholders, dynamic: true };
    }

    /** Replies; { ephemeral: true } is visible only to this person. */
    async reply(input, { ephemeral = false } = {}) {
        this.replied = true;
        const message = await this.bot.render(input, this.#defaults());
        if (this.responseUrl) {
            await this.bot.respond(this.responseUrl, { ...message, response_type: ephemeral ? 'ephemeral' : 'in_channel', replace_original: false });
            await this.bot.shareFiles(this.channelId, message.files);
            return null;
        }
        if (ephemeral) {
            await this.bot.api('chat.postEphemeral', { channel: this.channelId, user: this.user.id, text: message.text, blocks: message.blocks, attachments: message.attachments });
            return null;
        }
        const sent = await this.bot.post(this.channelId, message);
        this.sent = sent.id;
        return sent;
    }

    async defer() { this.deferred = true; }

    async deferUpdate() { this.deferred = true; }

    /** Replaces the message with the clicked button. */
    async update(input) {
        this.replied = true;
        const message = await this.bot.render(input, this.#defaults());
        if (this.responseUrl) return this.bot.respond(this.responseUrl, { ...message, replace_original: true });
        if (this.messageTs) return this.bot.api('chat.update', { channel: this.channelId, ts: this.messageTs, text: message.text, blocks: message.blocks, attachments: message.attachments });
        return this.reply(input);
    }

    async edit(input) {
        if (!this.sent) return this.reply(input);
        const message = await this.bot.render(input, this.#defaults());
        return this.bot.api('chat.update', { channel: this.channelId, ts: this.sent, text: message.text, blocks: message.blocks, attachments: message.attachments });
    }

    async deleteReply() {
        if (this.sent) await this.bot.api('chat.delete', { channel: this.channelId, ts: this.sent });
        else if (this.responseUrl) await this.bot.respond(this.responseUrl, { delete_original: true });
    }

    showModal() { throw new UsageError('Formularze otwierają się przez odpowiedź form().'); }

    async suggest() {}

    async launchActivity() { throw new UsageError('Aktywności działają tylko na Discordzie.'); }
}

/** A better.bots bot on Slack (Socket Mode: no public server needed). */
export class SlackBot extends Bot {
    platform = 'slack';
    #listeners = new Map();
    #warned = new Set();
    #uploads = new Map();
    #people = new Map();
    #polls = new Map();

    constructor({ token, appToken, logger, fetch: fetchImpl = globalThis.fetch, WebSocket = globalThis.WebSocket, settingsDir = 'setting' } = {}) {
        super({ token, logger, rest: {}, footer: false });
        if (!appToken) throw new TypeError('Slack needs SLACK_APP_TOKEN (xapp-...) for Socket Mode.');
        this.token = token;
        this.appToken = appToken;
        this.fetch = fetchImpl;
        this.WebSocketImpl = WebSocket;
        this.settingsDir = settingsDir;
        this.components.set('bbpoll', ctx => this.#vote(ctx));
    }

    get messageDefaults() {
        return { footerDefault: false, strictEmojis: false };
    }

    #warnOnce(message) {
        if (this.#warned.has(message)) return;
        this.#warned.add(message);
        this.logger.warn(`[Slack] ${message}`);
    }

    global() {
        const settings = {};
        for (const key of ['prefix', 'name', 'footer', 'status']) settings[key] = () => settings;
        return settings;
    }

    status() { return this; }

    useActivity() {
        this.#warnOnce('Activities work only on Discord.');
        return this;
    }

    command(definition, ...rest) {
        if (definition?.kind === 'user' || definition?.kind === 'message') {
            this.#warnOnce(`Right-click commands work only on Discord (${definition.name}).`);
            return this;
        }
        return super.command(definition, ...rest);
    }

    on(event, listener) {
        if (!EVENTS.has(event)) {
            this.#warnOnce(`Event "${event}" is not available on Slack.`);
            return this;
        }
        this.#listeners.set(event, [...(this.#listeners.get(event) ?? []), listener]);
        return this;
    }

    async #emit(event, data) {
        for (const listener of this.#listeners.get(event) ?? []) {
            try {
                await listener(data, this);
            } catch (error) {
                this.logger.error(`[Slack] Error in ${event} listener`, error);
            }
        }
    }

    /** Calls a Slack Web API method. form: true sends form fields instead of JSON. */
    async api(method, params = {}, { token = this.token, form = false } = {}) {
        for (let attempt = 0; ; attempt++) {
            const clean = Object.fromEntries(Object.entries(params).filter(([, value]) => value !== undefined));
            const response = await this.fetch(`https://slack.com/api/${method}`, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${token}`,
                    'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json; charset=utf-8',
                },
                body: form
                    ? new URLSearchParams(Object.entries(clean).map(([key, value]) => [key, typeof value === 'object' ? JSON.stringify(value) : String(value)]))
                    : JSON.stringify(clean),
                signal: AbortSignal.timeout(20_000),
            });
            if (response.status === 429 && attempt < 3) {
                await sleep(Number(response.headers.get('retry-after') ?? 1) * 1000);
                continue;
            }
            const data = await response.json().catch(() => ({ ok: false, error: `http_${response.status}` }));
            if (data.ok) return data;
            const error = new Error(`Slack ${method}: ${data.error}`);
            error.status = ['not_in_channel', 'missing_scope', 'restricted_action', 'cant_kick_self'].includes(data.error) ? 403 : 400;
            throw error;
        }
    }

    respond(url, body) {
        return this.fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
    }

    /** Uploads a picture once and returns its Slack file id (for image blocks). */
    async #upload(file, channel) {
        const key = channel ? undefined : createHash('sha256').update(file.data).digest('hex');
        if (key && this.#uploads.has(key)) return this.#uploads.get(key);
        const { upload_url: url, file_id: id } = await this.api('files.getUploadURLExternal', { filename: file.name, length: file.data.length }, { form: true });
        const body = new FormData();
        body.append('file', new Blob([file.data]), file.name);
        await this.fetch(url, { method: 'POST', body, signal: AbortSignal.timeout(30_000) });
        await this.api('files.completeUploadExternal', { files: [{ id, title: file.name }], channel_id: channel }, { form: true });
        if (key) this.#uploads.set(key, id);
        return id;
    }

    /** Files (not pictures) are posted to the channel as separate messages. */
    async shareFiles(channel, files = []) {
        for (const file of files) await this.#upload(file, channel).catch(error => this.#warnOnce(`Could not upload ${file.name}: ${error.message}`));
    }

    async #lookup(id) {
        if (this.#people.has(id)) return this.#people.get(id);
        const { user } = await this.api('users.info', { user: id }, { form: true }).catch(() => ({ user: { id, name: id } }));
        const person = {
            id,
            username: user.name ?? id,
            global_name: user.profile?.display_name || user.real_name || user.name || id,
            admin: Boolean(user.is_admin || user.is_owner),
        };
        this.#people.set(id, person);
        this.users.set(id, person);
        return person;
    }

    person(id) { return this.#lookup(id); }

    /** Draws a message as Slack Block Kit. Returns { text, blocks or attachments, files }. */
    async render(message, options = {}) {
        if (message instanceof Poll) message = this.#pollPanel(this.#createPoll(message));
        this.adopt(message, options.dynamic ?? false);
        const { body, files } = toMessage(message, { ...this.messageDefaults, ...options });
        const { accent, blocks: parts, warnings } = parseMessage(body, files);
        warnings.forEach(warning => this.#warnOnce(warning));
        const blocks = [];
        const shared = [];
        const fallback = [];
        const element = item => {
            if (item.url) return { type: 'button', text: text(item.label), url: item.url, action_id: `link-${hash(item.url + item.label)}` };
            if (item.style === 'premium' || item.disabled || !item.id) return null;
            const style = { primary: 'primary', success: 'primary', danger: 'danger' }[item.style];
            return { type: 'button', text: text(item.label), action_id: item.id, ...(style && { style }) };
        };
        for (const part of parts) {
            switch (part.kind) {
                case 'text':
                    fallback.push(plain(part.text));
                    if (part.style === 'header') blocks.push({ type: 'header', text: text(plain(part.text), 150) });
                    else if (part.style === 'small') blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: toSlackMrkdwn(part.text).slice(0, 3000) }] });
                    else if (part.text.trim()) {
                        const converted = toSlackMrkdwn(part.text);
                        for (let i = 0; i < converted.length; i += 3000) blocks.push({ type: 'section', text: { type: 'mrkdwn', text: converted.slice(i, i + 3000) } });
                    }
                    break;
                case 'section': {
                    fallback.push(plain(part.text));
                    let accessory;
                    if (part.button) accessory = element(part.button) ?? undefined;
                    if (part.image?.file) accessory = { type: 'image', slack_file: { id: await this.#upload(part.image.file) }, alt_text: part.image.alt || 'obraz' };
                    blocks.push({ type: 'section', text: { type: 'mrkdwn', text: toSlackMrkdwn(part.text).slice(0, 3000) || ' ' }, ...(accessory && { accessory }) });
                    break;
                }
                case 'image':
                    blocks.push({ type: 'image', slack_file: { id: await this.#upload(part.file) }, alt_text: part.alt || 'obraz' });
                    break;
                case 'file':
                    shared.push(part.file);
                    break;
                case 'divider':
                    if (part.line) blocks.push({ type: 'divider' });
                    break;
                case 'buttons': {
                    const elements = part.items.map(element).filter(Boolean);
                    if (elements.length) blocks.push({ type: 'actions', elements: elements.slice(0, 25) });
                    break;
                }
                case 'select': {
                    const multi = part.max > 1;
                    let select;
                    if (part.type === 'string') {
                        select = {
                            type: multi ? 'multi_static_select' : 'static_select',
                            options: part.options.slice(0, 100).map(option => ({ text: text(option.label), value: String(option.value).slice(0, 150) })),
                        };
                    } else if (part.type === 'user' || part.type === 'mentionable') {
                        select = { type: multi ? 'multi_users_select' : 'users_select' };
                    } else if (part.type === 'channel') {
                        select = { type: multi ? 'multi_conversations_select' : 'conversations_select' };
                    } else {
                        this.#warnOnce('Role menus work only on Discord.');
                        break;
                    }
                    if (multi) select.max_selected_items = part.max;
                    blocks.push({ type: 'actions', elements: [{ ...select, action_id: part.id, placeholder: text(part.placeholder || 'Wybierz', 150) }] });
                    break;
                }
                case 'more':
                    blocks.push({
                        type: 'actions',
                        elements: [{
                            type: 'overflow',
                            action_id: `more-${hash(part.items.map(item => item.id ?? item.url).join())}`,
                            options: part.items.slice(0, 5).map(item => ({ text: text(item.label), value: (item.id ?? 'link').slice(0, 150), ...(item.url && { url: item.url }) })),
                        }],
                    });
                    break;
                case 'collapse':
                    for (const item of part.items) {
                        blocks.push({ type: 'section', text: { type: 'mrkdwn', text: `*${plain(item.label)}*\n${toSlackMrkdwn(item.text)}`.slice(0, 3000) } });
                    }
                    break;
                default:
            }
        }
        const fallbackText = fallback.join(' ').slice(0, 300) || 'Wiadomość';
        const list = blocks.slice(0, 50);
        // A panel color becomes the colored line on the left, like on Discord.
        if (accent !== undefined) {
            return { text: fallbackText, attachments: [{ color: `#${accent.toString(16).padStart(6, '0')}`, blocks: list }], files: shared };
        }
        return { text: fallbackText, blocks: list, files: shared };
    }

    async post(channel, message) {
        const result = await this.api('chat.postMessage', { channel, text: message.text, blocks: message.blocks, attachments: message.attachments, unfurl_links: false });
        await this.shareFiles(channel, message.files);
        return { id: result.ts, channel: result.channel };
    }

    async send(channel, message, options) {
        return this.post(channel, await this.render(message, options));
    }

    async edit(channel, ts, message, options) {
        const rendered = await this.render(message, options);
        await this.api('chat.update', { channel, ts, text: rendered.text, blocks: rendered.blocks, attachments: rendered.attachments });
        return { id: ts };
    }

    delete(channel, ts) { return this.api('chat.delete', { channel, ts }); }

    async dm(userId, message, options) {
        const { channel } = await this.api('conversations.open', { users: userId });
        return this.send(channel.id, message, options);
    }

    react(channel, ts, emoji) {
        const name = String(emoji).match(/^:?([\w+-]+):?$/)?.[1];
        if (!name) throw new TypeError('On Slack use an emoji name, e.g. ":thumbsup:".');
        return this.api('reactions.add', { channel, timestamp: ts, name });
    }

    /** Slack has no polls, so better.bots draws one with buttons. Votes live in memory. */
    poll(channel, question, answers, options) { return this.send(channel, new Poll(question, answers, options)); }

    #createPoll(poll) {
        const id = randomBytes(5).toString('hex');
        this.#polls.set(id, { poll, votes: new Map() });
        if (this.#polls.size > 500) this.#polls.delete(this.#polls.keys().next().value);
        return id;
    }

    #pollPanel(id) {
        const { poll, votes } = this.#polls.get(id);
        const counts = poll.answers.map((_, i) => [...votes.values()].filter(picked => picked.has(i)).length);
        const view = panel().title(poll.question);
        for (let i = 0; i < poll.answers.length; i += 5) {
            view.buttons(...poll.answers.slice(i, i + 5).map((answer, j) => button(`${answer} (${counts[i + j]})`, { id: `bbpoll:${id}:${i + j}`, style: 'secondary' })));
        }
        return view.footer(poll.multi ? 'Możesz wybrać kilka odpowiedzi.' : 'Jedna odpowiedź na osobę.');
    }

    async #vote(ctx) {
        const [id, index] = ctx.params;
        const state = this.#polls.get(id);
        if (!state) throw new UsageError('Ta ankieta już nie działa.');
        const picked = state.votes.get(ctx.user.id) ?? new Set();
        const answer = Number(index);
        if (picked.has(answer)) picked.delete(answer);
        else {
            if (!state.poll.multi) picked.clear();
            picked.add(answer);
        }
        state.votes.set(ctx.user.id, picked);
        await ctx.update(this.#pollPanel(id));
    }

    async launch() { throw new UsageError('Aktywności działają tylko na Discordzie.'); }

    /** Admin commands: workspace admins and owners. */
    async allowed(context) {
        return (await this.#lookup(context.user.id)).admin;
    }

    // ----- Forms: real Slack pop-ups -----

    async openForm(ctx, form) {
        if (!ctx.triggerId) throw new UsageError('Formularz można otworzyć tylko komendą lub przyciskiem.');
        const id = typeof form.answer === 'string' ? `form-${hash(form.signature())}` : `form-${randomBytes(8).toString('hex')}`;
        const submit = this.formSubmit(form);
        if (typeof form.answer === 'string') {
            if (!this.components.has(id)) this.components.set(id, submit);
        } else {
            this.remember(id, submit);
        }
        this.#forms.set(id, form);
        await this.api('views.open', {
            trigger_id: ctx.triggerId,
            view: {
                type: 'modal',
                callback_id: id,
                title: text(form.title, 24),
                submit: text('Wyślij'),
                close: text('Anuluj'),
                private_metadata: JSON.stringify({ channel: ctx.channelId }),
                blocks: form.fields.map((field, i) => this.#fieldBlock(field, field.id ?? `f${i}`)),
            },
        });
    }

    #forms = new Map();

    #options(field) {
        return (field.options ?? []).slice(0, 100).map(option => {
            const item = typeof option === 'string' ? { label: option } : option;
            const value = item.value ?? (field.type === 'select' ? splitEmoji(item.label).rest : item.label);
            return { text: text(item.label), value: String(value).slice(0, 150) };
        });
    }

    #fieldBlock(field, id) {
        if (field.type === 'info') return { type: 'section', text: { type: 'mrkdwn', text: toSlackMrkdwn(field.text ?? field.label) } };
        const multi = (field.max ?? 1) > 1;
        let element;
        switch (field.type) {
            case 'text':
            case 'long':
            case 'role':
                element = { type: 'plain_text_input', multiline: field.type === 'long', min_length: field.min, max_length: field.max, initial_value: field.value };
                break;
            case 'color':
                element = { type: 'plain_text_input', placeholder: text('#ff8800') };
                break;
            case 'select':
                element = { type: multi ? 'multi_static_select' : 'static_select', options: this.#options(field) };
                break;
            case 'user':
            case 'mentionable':
                element = { type: multi ? 'multi_users_select' : 'users_select' };
                break;
            case 'channel':
                element = { type: multi ? 'multi_conversations_select' : 'conversations_select' };
                break;
            case 'file':
                element = { type: 'file_input', max_files: field.max ?? 1, filetypes: field.types?.map(type => type.replace(/^\./, '')) };
                break;
            case 'radio':
                element = { type: 'radio_buttons', options: this.#options(field) };
                break;
            case 'checkboxes':
                element = { type: 'checkboxes', options: this.#options(field) };
                break;
            case 'checkbox':
                element = { type: 'checkboxes', options: [{ text: text('Tak'), value: 'yes' }] };
                break;
            default:
                throw new TypeError(`Unknown form field type: ${field.type}`);
        }
        if (field.placeholder && element.type.includes('input')) element.placeholder = text(field.placeholder, 150);
        return {
            type: 'input',
            block_id: id,
            label: text(field.label, 2000),
            optional: !field.required || field.type === 'checkbox',
            ...(field.description && { hint: text(field.description, 2000) }),
            element: { ...element, action_id: 'v' },
        };
    }

    #readForm(form, state) {
        const fields = {};
        form.fields.forEach((field, i) => {
            if (field.type === 'info') return;
            const id = field.id ?? `f${i}`;
            const input = state?.[id]?.v;
            if (!input) return;
            switch (field.type) {
                case 'select':
                    fields[id] = input.selected_options ? input.selected_options.map(option => option.value) : input.selected_option ? [input.selected_option.value] : [];
                    break;
                case 'user':
                case 'mentionable':
                    fields[id] = (input.selected_users ?? (input.selected_user ? [input.selected_user] : [])).map(user => mention(user));
                    break;
                case 'channel':
                    fields[id] = (input.selected_conversations ?? (input.selected_conversation ? [input.selected_conversation] : [])).map(channel => mention(channel, '#'));
                    break;
                case 'file':
                    fields[id] = (input.files ?? []).map(file => ({ id: file.id, filename: file.name, url: file.url_private, size: file.size }));
                    break;
                case 'radio':
                    fields[id] = input.selected_option?.value;
                    break;
                case 'checkboxes':
                    fields[id] = (input.selected_options ?? []).map(option => option.value);
                    break;
                case 'checkbox':
                    fields[id] = (input.selected_options ?? []).length > 0;
                    break;
                case 'color': {
                    const hex = String(input.value ?? '').match(/^#?([0-9a-f]{6})$/i);
                    if (hex) fields[id] = parseInt(hex[1], 16);
                    break;
                }
                default:
                    if (input.value !== null && input.value !== undefined) fields[id] = input.value;
            }
        });
        return fields;
    }

    // ----- Socket Mode -----

    /** Handles one Socket Mode envelope (exposed for tests). */
    async handleEnvelope(envelope) {
        const { type, payload } = envelope;
        if (type === 'slash_commands') {
            const user = await this.#lookup(payload.user_id);
            const name = payload.command.replace(/^\//, '').toLowerCase();
            const words = String(payload.text ?? '').trim().split(/\s+/).filter(Boolean);
            const [command, args] = this.findCommand([name, ...words]);
            const ctx = new SlackContext(this, {
                channel: payload.channel_id, user, responseUrl: payload.response_url, triggerId: payload.trigger_id, args, source: 'command',
            });
            if (command) return this.runCommand(ctx, command);
            return ctx.reply(`Nie znam komendy /${name}.`, { ephemeral: true });
        }
        if (type === 'interactive' && payload.type === 'block_actions') {
            const action = payload.actions?.[0];
            if (!action || action.action_id.startsWith('link-')) return;
            const user = await this.#lookup(payload.user.id);
            const ctx = new SlackContext(this, {
                channel: payload.channel?.id ?? payload.container?.channel_id,
                user,
                responseUrl: payload.response_url,
                triggerId: payload.trigger_id,
                messageTs: payload.container?.message_ts,
                source: 'component',
            });
            let id = action.action_id;
            if (action.type === 'overflow') {
                if (action.selected_option?.value === 'link') return;
                id = action.selected_option.value;
            } else if (action.selected_option) {
                ctx.values = [action.selected_option.value];
            } else if (action.selected_options) {
                ctx.values = action.selected_options.map(option => option.value);
            } else if (action.selected_user || action.selected_users) {
                ctx.values = action.selected_users ?? [action.selected_user];
                ctx.selected = ctx.values.map(value => mention(value));
            } else if (action.selected_conversation || action.selected_conversations) {
                ctx.values = action.selected_conversations ?? [action.selected_conversation];
                ctx.selected = ctx.values.map(value => mention(value, '#'));
            }
            if (!ctx.selected.length) ctx.selected = ctx.values;
            if (action.selected_user || action.selected_users || action.selected_conversation || action.selected_conversations) {
                ctx.placeholders.selected = ctx.selected.map(String).join(', ');
            }
            return this.runComponent(ctx, id);
        }
        if (type === 'interactive' && payload.type === 'view_submission') {
            const view = payload.view;
            const form = this.#forms.get(view.callback_id);
            const { channel } = JSON.parse(view.private_metadata || '{}');
            const user = await this.#lookup(payload.user.id);
            const ctx = new SlackContext(this, { channel, user, source: 'form' });
            ctx.fields = form ? this.#readForm(form, view.state?.values) : {};
            return this.runComponent(ctx, view.callback_id);
        }
        if (type === 'events_api') {
            const event = payload.event ?? {};
            if (event.type === 'message' && !event.subtype && !event.bot_id && event.user) {
                const author = await this.#lookup(event.user);
                return this.#emit('message', { id: event.ts, content: event.text ?? '', channel_id: event.channel, guild_id: event.team, author });
            }
            if (event.type === 'member_joined_channel' || event.type === 'member_left_channel') {
                const user = await this.#lookup(event.user);
                return this.#emit(event.type === 'member_joined_channel' ? 'join' : 'leave', { user, channel_id: event.channel, guild_id: event.channel });
            }
        }
        return undefined;
    }

    async #connect() {
        const { url } = await this.api('apps.connections.open', {}, { token: this.appToken });
        const socket = new this.WebSocketImpl(url);
        this.socket = socket;
        socket.addEventListener('message', event => {
            let envelope;
            try {
                envelope = JSON.parse(event.data);
            } catch {
                return;
            }
            // Slack needs an answer within 3 seconds; the work continues after it.
            if (envelope.envelope_id) socket.send(JSON.stringify({ envelope_id: envelope.envelope_id }));
            if (envelope.type === 'disconnect') return this.#reconnect(socket);
            if (envelope.type === 'hello') return;
            this.handleEnvelope(envelope).catch(error => this.logger.error('[Slack] Event failed', error));
        });
        socket.addEventListener('close', () => this.#reconnect(socket));
    }

    async #reconnect(socket) {
        if (this.stopped || socket !== this.socket) return;
        this.socket = null;
        socket.close?.();
        for (let attempt = 0; !this.stopped; attempt++) {
            try {
                await this.#connect();
                return;
            } catch (error) {
                this.logger.warn(`[Slack] Reconnecting (${error.message}).`);
                await sleep(Math.min(30_000, 1000 * 2 ** attempt));
            }
        }
    }

    /**
     * Slack does not let a bot add slash commands itself, so better.bots writes the whole app
     * configuration to setting/slack-manifest.json, ready to paste in the Slack app settings.
     */
    async registerCommands() {
        const roots = new Map();
        for (const command of this.commands.values()) {
            const [root, ...sub] = command.name.split(' ');
            if (!COMMAND_NAME.test(root)) {
                this.#warnOnce(`/${root} cannot be a Slack command (use a-z, 0-9, - and _).`);
                continue;
            }
            if (!roots.has(root)) roots.set(root, { description: sub.length ? root : command.description, usage: [] });
            if (sub.length) roots.get(root).usage.push(sub.join(' '));
        }
        const name = (this.user?.username ?? 'better.bots').slice(0, 35);
        const manifest = {
            display_information: { name },
            features: {
                bot_user: { display_name: name, always_online: true },
                slash_commands: [...roots].map(([command, info]) => ({
                    command: `/${command}`,
                    description: info.description.slice(0, 100),
                    ...(info.usage.length && { usage_hint: info.usage.join(' | ').slice(0, 100) }),
                    should_escape: false,
                })),
            },
            oauth_config: {
                scopes: {
                    bot: ['commands', 'chat:write', 'chat:write.public', 'files:write', 'users:read', 'reactions:write',
                        'im:write', 'channels:history', 'groups:history', 'im:history', 'channels:read'],
                },
            },
            settings: {
                event_subscriptions: { bot_events: ['message.channels', 'message.groups', 'message.im', 'member_joined_channel', 'member_left_channel'] },
                interactivity: { is_enabled: true },
                socket_mode_enabled: true,
                org_deploy_enabled: false,
                token_rotation_enabled: false,
            },
        };
        const path = join(this.settingsDir, 'slack-manifest.json');
        const content = `${JSON.stringify(manifest, null, 2)}\n`;
        let previous = '';
        try {
            previous = readFileSync(path, 'utf8');
        } catch { /* first run */ }
        if (previous !== content) {
            mkdirSync(this.settingsDir, { recursive: true });
            writeFileSync(path, content);
            this.logger.info(`[Slack] Commands changed. Paste ${path} in api.slack.com/apps > your app > App Manifest, then reinstall the app.`);
        }
        return manifest;
    }

    async start() {
        await applyDeclarations(this);
        this.stopped = false;
        const auth = await this.api('auth.test');
        this.user = { id: auth.user_id, username: auth.user };
        this.logger.info(`[Slack] Logged in as ${auth.user} in ${auth.team}.`);
        await this.registerCommands();
        await this.#connect();
        await this.#emit('ready', { user: this.user });
    }

    stop() {
        this.stopped = true;
        this.socket?.close?.();
        this.socket = null;
        super.stop();
    }
}


