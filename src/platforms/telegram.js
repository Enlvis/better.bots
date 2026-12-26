import { createHash } from 'node:crypto';
import { Bot } from '../bot.js';
import { Poll, splitEmoji } from '../components.js';
import { UsageError, toMessage, userValues } from '../context.js';
import { applyDeclarations } from '../registry.js';
import { parseMessage, plain, toTelegramHtml } from './format.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const escapeHtml = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const EVENTS = new Set(['ready', 'message', 'join', 'leave']);
const COMMAND_NAME = /^[a-z0-9_]{1,32}$/;
const EMPTY = '\u2063'; // Telegram needs some text next to buttons

const toUser = from => ({
    id: String(from.id),
    username: from.username ?? from.first_name,
    global_name: [from.first_name, from.last_name].filter(Boolean).join(' ') || from.username,
    bot: from.is_bot,
});

/** One update from a Telegram user: a command, a button click or a form answer. */
export class TelegramContext {
    deferred = false;
    replied = false;
    answered = false;
    params = [];
    placeholders = {};
    options = {};
    values = [];
    selected = [];
    fields = {};

    constructor(bot, { chat, from, message, callback, args }) {
        this.bot = bot;
        this.chat = chat;
        this.callback = callback;
        this.raw = callback ?? message;
        this.message = callback?.message ?? message;
        this.user = toUser(from);
        this.guildId = chat.type === 'private' ? undefined : String(chat.id);
        this.channelId = String(chat.id);
        this.args = args;
    }

    #defaults() {
        return { user: this.user, values: this.placeholders, dynamic: true };
    }

    /** Replies in the chat. A short private answer to a button is shown as a pop-up. */
    async reply(input, { ephemeral = false } = {}) {
        if (ephemeral && this.callback && !this.answered && typeof input === 'string') {
            const { body } = toMessage(input, { ...this.bot.messageDefaults, user: this.user, values: this.placeholders });
            const text = plain(body.components[0].content);
            if (text.length <= 200) {
                this.answered = true;
                this.replied = true;
                return this.bot.api('answerCallbackQuery', { callback_query_id: this.callback.id, text, show_alert: true });
            }
        }
        const sent = await this.bot.deliver(this.channelId, input, this.#defaults());
        this.sent = sent?.id;
        this.replied = true;
        return sent;
    }

    async defer() {
        this.deferred = true;
        await this.bot.api('sendChatAction', { chat_id: this.channelId, action: 'typing' }).catch(() => {});
    }

    async deferUpdate() {
        this.deferred = true;
        await this.finish();
    }

    /** Replaces the message with the clicked button. */
    async update(input) {
        if (!this.message?.message_id || !this.callback) return this.reply(input);
        this.replied = true;
        return this.bot.deliver(this.channelId, input, { ...this.#defaults(), editId: this.message.message_id, editable: this.message });
    }

    async edit(input) {
        if (!this.sent) return this.reply(input);
        return this.bot.deliver(this.channelId, input, { ...this.#defaults(), editId: this.sent });
    }

    async deleteReply() {
        if (this.sent) await this.bot.api('deleteMessage', { chat_id: this.channelId, message_id: this.sent });
    }

    showModal() { throw new UsageError('Formularze otwierają się przez odpowiedź form().'); }

    async suggest() {}

    async launchActivity() { throw new UsageError('Aktywności działają tylko na Discordzie.'); }

    /** Stops the loading circle on a clicked button. */
    async finish() {
        if (!this.callback || this.answered) return;
        this.answered = true;
        await this.bot.api('answerCallbackQuery', { callback_query_id: this.callback.id }).catch(() => {});
    }
}

/** A better.bots bot on Telegram. Uses the same commands, panels and forms as Discord. */
export class TelegramBot extends Bot {
    platform = 'telegram';
    #listeners = new Map();
    #tokens = new Map();
    #sessions = new Map();
    #admins = new Map();
    #warned = new Set();

    constructor({ token, logger, fetch: fetchImpl = globalThis.fetch } = {}) {
        super({ token, logger, rest: {}, footer: false });
        this.base = `https://api.telegram.org/bot${token}`;
        this.fetch = fetchImpl;
        this.offset = 0;
    }

    get messageDefaults() {
        return { footerDefault: false, strictEmojis: false };
    }

    #warnOnce(text) {
        if (this.#warned.has(text)) return;
        this.#warned.add(text);
        this.logger.warn(`[Telegram] ${text}`);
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
            this.#warnOnce(`Event "${event}" is not available on Telegram.`);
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
                this.logger.error(`[Telegram] Error in ${event} listener`, error);
            }
        }
    }

    /** Calls a Telegram Bot API method. files: [{ field, name, data }]. */
    async api(method, params = {}, files = [], { signal, timeout = 20_000 } = {}) {
        for (let attempt = 0; ; attempt++) {
            let body;
            const headers = {};
            if (files.length) {
                body = new FormData();
                for (const [key, value] of Object.entries(params)) {
                    if (value !== undefined) body.append(key, typeof value === 'object' ? JSON.stringify(value) : String(value));
                }
                for (const file of files) body.append(file.field, new Blob([file.data]), file.name);
            } else {
                headers['Content-Type'] = 'application/json';
                body = JSON.stringify(params);
            }
            const response = await this.fetch(`${this.base}/${method}`, { method: 'POST', headers, body, signal: signal ?? AbortSignal.timeout(timeout) });
            const data = await response.json().catch(() => ({ ok: false, description: `HTTP ${response.status}` }));
            if (data.ok) return data.result;
            if (data.error_code === 429 && attempt < 3) {
                await sleep((data.parameters?.retry_after ?? 1) * 1000);
                continue;
            }
            const error = new Error(`Telegram ${method}: ${data.description}`);
            error.status = data.error_code;
            throw error;
        }
    }

    // ----- Buttons: Telegram allows only 64 bytes of data per button -----

    #encode(id, value) {
        const data = value === undefined ? id : `${id}#${value}`;
        if (Buffer.byteLength(data) <= 64) return data;
        const token = `~${createHash('sha256').update(data).digest('base64url').slice(0, 20)}`;
        this.#tokens.set(token, { id, value });
        if (this.#tokens.size > 20_000) this.#tokens.delete(this.#tokens.keys().next().value);
        return token;
    }

    #decode(data) {
        if (this.#tokens.has(data)) return this.#tokens.get(data);
        const hash = data.lastIndexOf('#');
        return hash === -1 ? { id: data } : { id: data.slice(0, hash), value: data.slice(hash + 1) };
    }

    #nameOf = id => {
        const user = this.users.get(String(id));
        return user?.global_name ?? user?.username ?? 'użytkownik';
    };

    /** Draws a message for Telegram: text in HTML, buttons below, photos and files. */
    #render(message, options = {}) {
        this.adopt(message, options.dynamic ?? false);
        const { body, files } = toMessage(message, { ...this.messageDefaults, ...options });
        const { blocks, warnings, spoiler } = parseMessage(body, files);
        warnings.forEach(text => this.#warnOnce(text));
        const html = [];
        const photos = [];
        const documents = [];
        const keyboard = [];
        const buttonOf = item => {
            if (item.url) return { text: item.label, url: item.url };
            if (item.style === 'premium' || item.disabled || !item.id) return null;
            return { text: item.label, callback_data: this.#encode(item.id) };
        };
        const format = text => toTelegramHtml(text, this.#nameOf);

        for (const block of blocks) {
            switch (block.kind) {
                case 'text':
                    if (block.style === 'header') html.push(`<b>${format(block.text)}</b>`);
                    else if (block.style === 'small') html.push(`<i>${format(block.text)}</i>`);
                    else html.push(format(block.text));
                    break;
                case 'section':
                    html.push(format(block.text));
                    if (block.image?.file) photos.push(block.image);
                    if (block.button) {
                        const button = buttonOf(block.button);
                        if (button) keyboard.push([button]);
                    }
                    break;
                case 'image':
                    photos.push(block);
                    break;
                case 'file':
                    documents.push(block.file);
                    break;
                case 'divider':
                    html.push('');
                    break;
                case 'buttons': {
                    const row = block.items.map(buttonOf).filter(Boolean);
                    if (row.length) keyboard.push(row);
                    break;
                }
                case 'more':
                    for (const item of block.items) {
                        keyboard.push([item.url ? { text: item.label, url: item.url } : { text: item.label, callback_data: this.#encode(item.id) }]);
                    }
                    break;
                case 'select':
                    if (block.type !== 'string') {
                        this.#warnOnce('User, role and channel menus work only on Discord and Slack.');
                        break;
                    }
                    // A Telegram "menu" is a set of buttons, two per row.
                    for (let i = 0; i < block.options.length; i += 2) {
                        keyboard.push(block.options.slice(i, i + 2).map(option => ({
                            text: option.label,
                            callback_data: this.#encode(block.id, option.value),
                        })));
                    }
                    break;
                case 'collapse':
                    for (const item of block.items) {
                        html.push(`<b>${escapeHtml(item.label)}</b>\n<blockquote expandable>${format(item.text)}</blockquote>`);
                    }
                    break;
                default:
            }
        }
        let text = html.join('\n').replace(/\n{3,}/g, '\n\n').trim();
        if (spoiler && text) text = `<tg-spoiler>${text}</tg-spoiler>`;
        return { text: text.slice(0, 4096), photos, documents, keyboard };
    }

    /** Sends (or with editId replaces) a message and returns { id }. */
    async deliver(chatId, message, options = {}) {
        if (message instanceof Poll) return this.#sendPoll(chatId, message);
        const { text, photos, documents, keyboard } = this.#render(message, options);
        const markup = keyboard.length ? { inline_keyboard: keyboard } : undefined;
        const chat = { chat_id: chatId };

        if (options.editId) {
            if (!photos.length && !documents.length) {
                try {
                    await this.api('editMessageText', { ...chat, message_id: options.editId, text: text || EMPTY, parse_mode: 'HTML', reply_markup: markup ?? { inline_keyboard: [] } });
                    return { id: options.editId };
                } catch (error) {
                    if (/not modified/.test(error.message)) return { id: options.editId };
                }
            }
            // A photo message cannot become a text message, so it is sent again.
            await this.api('deleteMessage', { ...chat, message_id: options.editId }).catch(() => {});
        }

        let last;
        const caption = text && text.length <= 1024;
        if (photos.length === 1) {
            const [photo] = photos;
            last = await this.api('sendPhoto', {
                ...chat,
                caption: caption ? text : undefined,
                parse_mode: 'HTML',
                has_spoiler: photo.spoiler || undefined,
                reply_markup: caption ? markup : undefined,
            }, [{ field: 'photo', name: photo.file.name, data: photo.file.data }]);
        } else if (photos.length > 1) {
            const group = photos.slice(0, 10);
            await this.api('sendMediaGroup', {
                ...chat,
                media: group.map((photo, i) => ({ type: 'photo', media: `attach://p${i}`, has_spoiler: photo.spoiler || undefined })),
            }, group.map((photo, i) => ({ field: `p${i}`, name: photo.file.name, data: photo.file.data })));
        }
        if ((text || markup) && !(photos.length === 1 && caption)) {
            last = await this.api('sendMessage', { ...chat, text: text || EMPTY, parse_mode: 'HTML', reply_markup: markup, link_preview_options: { is_disabled: true } });
        }
        for (const file of documents) {
            const sent = await this.api('sendDocument', chat, [{ field: 'document', name: file.name, data: file.data }]);
            last ??= sent;
        }
        return last ? { id: last.message_id } : null;
    }

    async #sendPoll(chatId, poll) {
        const sent = await this.api('sendPoll', {
            chat_id: chatId,
            question: poll.question,
            options: poll.answers.map(answer => ({ text: String(answer).slice(0, 100) })),
            is_anonymous: false,
            allows_multiple_answers: poll.multi,
        });
        return { id: sent.message_id };
    }

    send(chatId, message, options) { return this.deliver(chatId, message, options); }

    edit(chatId, messageId, message, options) { return this.deliver(chatId, message, { ...options, editId: messageId }); }

    delete(chatId, messageId) { return this.api('deleteMessage', { chat_id: chatId, message_id: messageId }); }

    /** Works only if the user has started a chat with the bot. */
    dm(userId, message, options) { return this.deliver(userId, message, options); }

    react(chatId, messageId, emoji) {
        return this.api('setMessageReaction', { chat_id: chatId, message_id: messageId, reaction: [{ type: 'emoji', emoji }] });
    }

    poll(chatId, question, answers, options) { return this.#sendPoll(chatId, new Poll(question, answers, options)); }

    typing(chatId) { return this.api('sendChatAction', { chat_id: chatId, action: 'typing' }); }

    async launch() { throw new UsageError('Aktywności działają tylko na Discordzie.'); }

    /** Admin commands: group administrators (cached for a minute). */
    async allowed(context) {
        if (!context.guildId) return false;
        const key = `${context.channelId}:${context.user.id}`;
        const cached = this.#admins.get(key);
        if (cached && cached.until > Date.now()) return cached.admin;
        const member = await this.api('getChatMember', { chat_id: context.channelId, user_id: Number(context.user.id) }).catch(() => null);
        const admin = ['administrator', 'creator'].includes(member?.status);
        this.#admins.set(key, { admin, until: Date.now() + 60_000 });
        return admin;
    }

    // ----- Forms: Telegram has no pop-ups, so the bot asks one question after another -----

    async openForm(ctx, form) {
        const key = `${ctx.channelId}:${ctx.user.id}`;
        const session = { form, index: -1, values: {}, picked: new Set(), submit: this.formSubmit(form), chat: ctx.chat, from: ctx.callback?.from ?? ctx.raw?.from };
        this.#sessions.set(key, session);
        await ctx.finish?.();
        await this.#ask(key, session);
    }

    async #ask(key, session) {
        session.index += 1;
        session.picked = new Set();
        session.expires = Date.now() + 10 * 60_000;
        const { form } = session;
        const field = form.fields[session.index];
        if (!field) return this.#finishForm(key, session);
        const chat = { chat_id: session.chat.id };
        if (field.type === 'info') {
            await this.api('sendMessage', { ...chat, text: toTelegramHtml(field.text ?? field.label), parse_mode: 'HTML' });
            return this.#ask(key, session);
        }
        const count = form.fields.filter(item => item.type !== 'info').length;
        const number = form.fields.slice(0, session.index + 1).filter(item => item.type !== 'info').length;
        const lines = [`<b>${escapeHtml(form.title)}</b> (${number}/${count})`, escapeHtml(field.label)];
        if (field.description) lines.push(`<i>${escapeHtml(field.description)}</i>`);
        if (field.type === 'file') lines.push('<i>Wyślij zdjęcie lub plik.</i>');
        lines.push(`<i>${field.required ? '' : '/pomin pomija, '}/anuluj przerywa</i>`);
        await this.api('sendMessage', { ...chat, text: lines.join('\n'), parse_mode: 'HTML', reply_markup: this.#fieldKeyboard(field, session) });
    }

    #choices(field) {
        return (field.options ?? []).map(option => {
            const item = typeof option === 'string' ? { label: option } : option;
            const { rest } = splitEmoji(item.label);
            return { label: item.label, value: item.value ?? (field.type === 'select' ? rest : item.label) };
        });
    }

    #fieldKeyboard(field, session) {
        if (field.type === 'checkbox') return { inline_keyboard: [[{ text: 'Tak', callback_data: 'bbf:yes' }, { text: 'Nie', callback_data: 'bbf:no' }]] };
        if (['select', 'radio', 'checkboxes'].includes(field.type)) {
            const multi = field.type === 'checkboxes';
            const rows = this.#choices(field).map((choice, i) => [{
                text: `${multi && session.picked.has(i) ? '✓ ' : ''}${choice.label}`,
                callback_data: `bbf:${i}`,
            }]);
            if (multi) rows.push([{ text: 'Gotowe', callback_data: 'bbf:done' }]);
            return { inline_keyboard: rows };
        }
        return { force_reply: true, selective: true };
    }

    async #formText(key, session, message) {
        const field = session.form.fields[session.index];
        const text = (message.text ?? message.caption ?? '').trim();
        const chat = { chat_id: session.chat.id };
        const again = hint => this.api('sendMessage', { ...chat, text: hint });
        if (text === '/anuluj') {
            this.#sessions.delete(key);
            return again('Przerwano formularz.');
        }
        if (text === '/pomin') {
            if (field.required) return again('To pole jest wymagane.');
            return this.#ask(key, session);
        }
        const id = field.id ?? `f${session.index}`;
        let value;
        switch (field.type) {
            case 'file': {
                const photo = message.photo?.at(-1);
                const document = message.document;
                if (!photo && !document) return again('Wyślij zdjęcie lub plik.');
                value = [{ id: (document ?? photo).file_id, filename: document?.file_name ?? 'photo.jpg', size: (document ?? photo).file_size }];
                break;
            }
            case 'color': {
                const hex = text.match(/^#?([0-9a-f]{6})$/i);
                if (!hex) return again('Podaj kolor jak #ff8800.');
                value = parseInt(hex[1], 16);
                break;
            }
            case 'text':
            case 'long':
                if (!text) return again('Napisz odpowiedź tekstem.');
                if (field.min && text.length < field.min) return again(`Minimum ${field.min} znaków.`);
                if (field.max && text.length > field.max) return again(`Maksimum ${field.max} znaków.`);
                value = text;
                break;
            case 'select':
            case 'radio':
            case 'checkbox':
            case 'checkboxes':
                return again('Wybierz przyciskiem powyżej.');
            default:
                if (!text) return again('Napisz odpowiedź.');
                value = [text]; // user, role, channel: Telegram has no pickers
        }
        session.values[id] = value;
        return this.#ask(key, session);
    }

    async #formClick(key, session, callback, data) {
        const field = session.form.fields[session.index];
        const id = field.id ?? `f${session.index}`;
        await this.api('answerCallbackQuery', { callback_query_id: callback.id }).catch(() => {});
        const choice = data.slice(4);
        if (field.type === 'checkbox') {
            session.values[id] = choice === 'yes';
        } else if (field.type === 'checkboxes') {
            if (choice !== 'done') {
                const index = Number(choice);
                if (session.picked.has(index)) session.picked.delete(index);
                else session.picked.add(index);
                await this.api('editMessageReplyMarkup', {
                    chat_id: session.chat.id, message_id: callback.message.message_id, reply_markup: this.#fieldKeyboard(field, session),
                }).catch(() => {});
                return;
            }
            const choices = this.#choices(field);
            if (field.required && !session.picked.size) return;
            session.values[id] = [...session.picked].map(index => choices[index].value);
        } else if (['select', 'radio'].includes(field.type)) {
            const picked = this.#choices(field)[Number(choice)];
            if (!picked) return;
            session.values[id] = field.type === 'select' ? [picked.value] : picked.value;
        } else {
            return;
        }
        await this.#ask(key, session);
    }

    async #finishForm(key, session) {
        this.#sessions.delete(key);
        const ctx = new TelegramContext(this, { chat: session.chat, from: session.from });
        ctx.fields = session.values;
        await this.safely(ctx, () => session.submit(ctx));
    }

    #session(chat, from) {
        const key = `${chat.id}:${from.id}`;
        const session = this.#sessions.get(key);
        if (session && session.expires < Date.now()) {
            this.#sessions.delete(key);
            return [key, null];
        }
        return [key, session];
    }

    // ----- Receiving updates -----

    #rememberChat(chat) {
        if (chat.type === 'private') return;
        const known = this.guilds.get(String(chat.id));
        this.guilds.set(String(chat.id), { ...known, id: String(chat.id), name: chat.title });
    }

    async handleUpdate(update) {
        if (update.callback_query) {
            const callback = update.callback_query;
            if (!callback.message) return;
            const user = toUser(callback.from);
            this.users.set(user.id, user);
            if (callback.data?.startsWith('bbf:')) {
                const [key, session] = this.#session(callback.message.chat, callback.from);
                if (session) return this.#formClick(key, session, callback, callback.data);
                return this.api('answerCallbackQuery', { callback_query_id: callback.id, text: 'Ten formularz wygasł.' }).catch(() => {});
            }
            const ctx = new TelegramContext(this, { chat: callback.message.chat, from: callback.from, callback });
            const { id, value } = this.#decode(callback.data ?? '');
            if (value !== undefined) {
                ctx.values = [value];
                ctx.selected = [value];
            }
            await this.runComponent(ctx, id);
            await ctx.finish();
            return;
        }

        const message = update.message;
        if (!message?.from || message.from.is_bot) return;
        const user = toUser(message.from);
        this.users.set(user.id, user);
        this.#rememberChat(message.chat);
        const chatId = String(message.chat.id);

        if (message.new_chat_members || message.left_chat_member) {
            const guild = this.guilds.get(chatId);
            if (guild) guild.member_count = await this.api('getChatMemberCount', { chat_id: chatId }).catch(() => guild.member_count);
            for (const member of message.new_chat_members ?? []) {
                if (member.is_bot) continue;
                const joined = toUser(member);
                this.users.set(joined.id, joined);
                await this.#emit('join', { user: joined, guild_id: chatId, channel_id: chatId });
            }
            if (message.left_chat_member && !message.left_chat_member.is_bot) {
                const left = toUser(message.left_chat_member);
                this.users.set(left.id, left);
                await this.#emit('leave', { user: left, guild_id: chatId, channel_id: chatId });
            }
            return;
        }

        const [key, session] = this.#session(message.chat, message.from);
        const typed = (message.text ?? '').trim();
        if (session && (!typed.startsWith('/') || typed === '/anuluj' || typed === '/pomin')) return this.#formText(key, session, message);
        // Another command ends an unfinished form.
        if (session) this.#sessions.delete(key);

        const text = message.text ?? '';
        if (text.startsWith('/')) {
            const [first, ...rest] = text.slice(1).trim().split(/\s+/);
            const [name, target] = first.split('@');
            // In groups, "/hej@InnyBot" is meant for another bot.
            if (target && this.user && target.toLowerCase() !== this.user.username?.toLowerCase()) return;
            const [command, args] = this.findCommand([name.toLowerCase(), ...rest]);
            const ctx = new TelegramContext(this, { chat: message.chat, from: message.from, message, args });
            if (command) return this.runCommand(ctx, command);
            if (name === 'start' || name === 'help') return ctx.reply(this.#help());
            return;
        }
        await this.#emit('message', {
            id: String(message.message_id),
            content: text || message.caption || '',
            channel_id: chatId,
            guild_id: message.chat.type === 'private' ? undefined : chatId,
            author: user,
        });
    }

    #help() {
        const names = [...new Set([...this.commands.values()].map(command => command.name.split(' ')[0]))];
        return names.length ? `Cześć {name}! Komendy: ${names.map(name => `/${name}`).join(', ')}` : 'Cześć {name}!';
    }

    async registerCommands() {
        const roots = new Map();
        for (const command of this.commands.values()) {
            const [root, ...sub] = command.name.split(' ');
            if (!COMMAND_NAME.test(root)) {
                this.#warnOnce(`/${root} still works, but Telegram lists only a-z, 0-9 and _ names.`);
                continue;
            }
            if (!roots.has(root)) roots.set(root, sub.length ? root : command.description);
        }
        const list = [...roots].slice(0, 100).map(([command, description]) => ({ command, description: description.slice(0, 256) }));
        await this.api('setMyCommands', { commands: list });
        this.logger.info(`[Telegram] Registered ${list.length} commands.`);
    }

    async start() {
        await applyDeclarations(this);
        this.stopped = false;
        this.abort = new AbortController();
        const me = await this.api('getMe');
        this.user = toUser(me);
        this.logger.info(`[Telegram] Logged in as @${me.username}.`);
        await this.registerCommands().catch(error => this.logger.warn(`[Telegram] Could not register commands: ${error.message}`));
        await this.#emit('ready', { user: this.user });
        this.polling = this.#poll();
    }

    async #poll() {
        while (!this.stopped) {
            try {
                const updates = await this.api('getUpdates', { offset: this.offset, timeout: 25, allowed_updates: ['message', 'callback_query'] },
                    [], { signal: this.abort.signal });
                for (const update of updates) {
                    this.offset = update.update_id + 1;
                    this.handleUpdate(update).catch(error => this.logger.error('[Telegram] Update failed', error));
                }
            } catch (error) {
                if (this.stopped) break;
                if (error.status === 401) {
                    this.logger.error('[Telegram] The token is invalid. Check TELEGRAM_TOKEN.');
                    break;
                }
                this.logger.warn(`[Telegram] Connection problem (${error.message}), retrying in 3 s.`);
                await sleep(3000);
            }
        }
    }

    stop() {
        this.stopped = true;
        this.abort?.abort();
        super.stop();
    }
}

export { userValues };
