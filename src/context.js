import { Flags, OptionTypes } from './constants.js';
import { Panel, Poll } from './components.js';

const escape = value => String(value ?? '').replace(/[\\*_~`|]/g, '\\$&');

/** Fills placeholders and application emojis without changing the original message. */
function fill(component, values, emojis, strict = true) {
    const copy = { ...component };
    if (copy.type === 10) {
        copy.content = copy.content.replace(/\{([^{}\n]{1,45})\}/g, (match, key) => (key in values ? values[key] : match));
        // Full <:name:id> mentions are matched first, so they stay untouched.
        copy.content = copy.content.replace(/<a?:\w+:\d+>|:(\w{2,32}):/g, (match, name) => {
            const emoji = name && emojis?.get(name);
            return emoji ? `<${emoji.animated ? 'a' : ''}:${emoji.name}:${emoji.id}>` : match;
        });
    }
    if (copy.emoji?.pending) {
        const emoji = emojis?.get(copy.emoji.name);
        // Other platforms keep the :name: text instead of failing.
        if (!emoji && strict) throw new Error(`Emoji :${copy.emoji.name}: is not added to this application.`);
        copy.emoji = emoji ? { id: emoji.id, name: emoji.name, animated: emoji.animated } : { name: `:${copy.emoji.name}:`, shortcode: true };
    }
    for (const key of ['components', 'options', 'items', 'groups']) {
        if (copy[key]) copy[key] = copy[key].map(child => fill(child, values, emojis, strict));
    }
    if (copy.accessory) copy.accessory = fill(copy.accessory, values, emojis, strict);
    return copy;
}

/** Placeholder values for one user: {name}, {userid}, {discordid}, {mention}, {server}. */
export function userValues(user, extra = {}) {
    if (!user) return { ...extra };
    return {
        name: escape(user.global_name ?? user.username),
        username: escape(user.username),
        userid: user.id,
        discordid: user.id,
        mention: `<@${user.id}>`,
        ...extra,
    };
}

/** Accepts a string, a Panel or a raw message object and returns { body, files }. */
export function toMessage(input, { ephemeral = false, footerImage, footerDefault, user, values, emojis, ping = false, strictEmojis = true } = {}) {
    let message;
    if (input instanceof Poll) return { body: { ...input.body(emojis), flags: ephemeral ? Flags.Ephemeral : undefined }, files: [] };
    if (input instanceof Panel) message = input.build({ footerImage, footerDefault });
    else if (typeof input === 'string') message = { components: [{ type: 10, content: input }], flags: Flags.ComponentsV2 };
    else message = { ...input };

    const { files = [], ...body } = message;
    const placeholders = userValues(user, values);
    if (body.components) body.components = body.components.map(component => fill(component, placeholders, emojis, strictEmojis));
    body.allowed_mentions ??= ping ? { parse: ['users', 'roles'] } : { parse: [] };
    if (ephemeral) body.flags = (body.flags ?? 0) | Flags.Ephemeral;
    if (files.length) body.attachments = files.map((file, id) => ({ id, filename: file.name }));
    return { body, files };
}

/** Makes an id usable as text: `${user}` gives a mention. */
function entity(base, mention) {
    return Object.defineProperty({ ...base }, 'toString', { value: () => mention, enumerable: false });
}

/** Turns option values of type user, role, channel, mentionable and attachment into full objects. */
export function resolveValue(type, value, resolved = {}) {
    const user = resolved.users?.[value];
    const role = resolved.roles?.[value];
    if (type === OptionTypes.user || (type === OptionTypes.mentionable && user)) {
        return entity({ id: value, ...user, member: resolved.members?.[value] }, `<@${value}>`);
    }
    if (type === OptionTypes.role || (type === OptionTypes.mentionable && role)) return entity({ id: value, ...role }, `<@&${value}>`);
    if (type === OptionTypes.mentionable) return entity({ id: value }, `<@${value}>`);
    if (type === OptionTypes.channel) return entity({ id: value, ...resolved.channels?.[value] }, `<#${value}>`);
    if (type === OptionTypes.attachment) {
        const file = resolved.attachments?.[value] ?? { id: value };
        return entity(file, file.url ?? value);
    }
    return value;
}

/** Walks subcommand groups and returns ["group sub", options]. */
export function commandPath(data) {
    const path = [data.name];
    let options = data.options ?? [];
    while (options[0] && (options[0].type === 1 || options[0].type === 2)) {
        path.push(options[0].name);
        options = options[0].options ?? [];
    }
    return [path.join(' '), options];
}

const SELECT_TYPES = { 5: 'user', 6: 'role', 7: 'mentionable', 8: 'channel' };

export class InteractionContext {
    deferred = false;
    replied = false;
    params = [];
    placeholders = {};

    constructor(bot, interaction) {
        this.bot = bot;
        this.raw = interaction;
        this.user = interaction.member?.user ?? interaction.user;
        this.member = interaction.member;
        this.guildId = interaction.guild_id;
        this.channelId = interaction.channel_id;
        this.message = interaction.message; // the message holding the clicked component
        const data = interaction.data ?? {};
        const resolved = data.resolved ?? {};
        this.resolved = resolved;

        this.options = {};
        if (interaction.type === 2 || interaction.type === 4) {
            const [path, options] = commandPath(data);
            this.command = path;
            for (const option of options) {
                this.options[option.name] = resolveValue(option.type, option.value, resolved);
                if (option.focused) this.focused = option;
            }
            // Right-click commands: the user or message that was clicked.
            if (data.target_id) {
                this.target = data.type === 3
                    ? resolved.messages?.[data.target_id]
                    : resolveValue(OptionTypes.user, data.target_id, resolved);
            }
        }

        this.values = data.values ?? [];
        const kind = SELECT_TYPES[data.component_type];
        if (kind) {
            const type = { user: OptionTypes.user, role: OptionTypes.role, channel: OptionTypes.channel, mentionable: OptionTypes.mentionable }[kind];
            this.selected = this.values.map(value => resolveValue(type, value, resolved));
        } else {
            this.selected = this.values;
        }

        this.fields = {};
        const read = component => {
            if (!component) return;
            if (component.component) return read(component.component); // Label
            if (component.components) return component.components.forEach(read); // Action Row
            if (!component.custom_id) return;
            let value = component.value !== undefined ? component.value : component.values;
            if (component.type === 19) value = (value ?? []).map(id => resolveValue(OptionTypes.attachment, id, resolved));
            else if (SELECT_TYPES[component.type]) {
                value = (value ?? []).map(id => resolveValue(OptionTypes[SELECT_TYPES[component.type]], id, resolved));
            }
            this.fields[component.custom_id] = value;
        };
        (data.components ?? []).forEach(read);

        if (this.selected.length && kind) this.placeholders.selected = this.selected.map(String).join(', ');
    }

    #callback(type, data, files) {
        const { id, token } = this.raw;
        return this.bot.rest.post(`/interactions/${id}/${token}/callback`, { type, data }, files);
    }

    get #webhook() {
        return `/webhooks/${this.raw.application_id}/${this.raw.token}`;
    }

    #message(input, options) {
        this.bot.adopt(input, true);
        return toMessage(input, { ...options, ...this.bot.messageDefaults, user: this.user, values: this.placeholders });
    }

    /** First call replies, later calls send follow-ups (and return them, so they can be edited). */
    async reply(input, options) {
        if (this.deferred && !this.replied && !this.updating) return this.edit(input, options);
        const { body, files } = this.#message(input, options);
        if (this.replied || this.updating) return this.bot.rest.post(`${this.#webhook}?wait=true`, body, files);
        await this.#callback(4, body, files);
        this.replied = true;
    }

    /** "Thinking..." while you work longer than 3 seconds. */
    async defer({ ephemeral = false } = {}) {
        await this.#callback(5, { flags: ephemeral ? Flags.Ephemeral : 0 });
        this.deferred = true;
    }

    /** Accepts a click silently; edit the message later with ctx.update(). */
    async deferUpdate() {
        await this.#callback(6);
        this.deferred = true;
        this.updating = true;
    }

    /** Edits your reply, or a follow-up when its id is given. */
    async edit(input, options, messageId = '@original') {
        const { body, files } = this.#message(input, options);
        body.attachments ??= [];
        const result = await this.bot.rest.patch(`${this.#webhook}/messages/${messageId}`, body, files);
        this.replied = true;
        return result;
    }

    /** Deletes your reply, or a follow-up when its id is given. */
    async deleteReply(messageId = '@original') {
        await this.bot.rest.delete(`${this.#webhook}/messages/${messageId}`);
    }

    /** Replaces the message that holds the clicked button or menu. */
    async update(input) {
        if (this.deferred || this.replied) {
            const { body, files } = this.#message(input);
            body.attachments ??= [];
            this.replied = true;
            return this.bot.rest.patch(`${this.#webhook}/messages/@original`, body, files);
        }
        const { body, files } = this.#message(input);
        body.attachments ??= [];
        await this.#callback(7, body, files);
        this.replied = true;
    }

    async showModal(data) {
        await this.#callback(9, data);
        this.replied = true;
    }

    /** Opens the app's Activity (only for apps with Activities enabled). */
    async launchActivity() {
        await this.#callback(12);
        this.replied = true;
    }

    /** Sends autocomplete suggestions (max 25). */
    async suggest(choices) {
        await this.#callback(8, { choices: choices.slice(0, 25) });
        this.replied = true;
    }
}

export class MessageContext {
    placeholders = {};
    permissionless = true;

    constructor(bot, message, args) {
        this.bot = bot;
        this.raw = message;
        this.message = message;
        this.user = message.author;
        this.member = message.member;
        this.guildId = message.guild_id;
        this.channelId = message.channel_id;
        this.args = args;
        this.options = {};
        this.values = [];
        this.selected = [];
        this.fields = {};
    }

    reply(input) {
        this.bot.adopt(input, true);
        const { body, files } = toMessage(input, { ...this.bot.messageDefaults, user: this.user, values: this.placeholders });
        body.flags &= ~Flags.Ephemeral;
        body.message_reference = { message_id: this.raw.id, fail_if_not_exists: false };
        return this.bot.rest.post(`/channels/${this.channelId}/messages`, body, files);
    }

    async defer() {
        await this.bot.rest.post(`/channels/${this.channelId}/typing`);
    }

    edit(input) { return this.reply(input); }

    deferUpdate() { return Promise.resolve(); }

    showModal() { throw new UsageError('Forms work only with / commands and buttons.'); }
}

/** Maps prefix arguments onto the declared options; the last string takes the rest. */
export function parseArgs(definitions = [], args) {
    const options = {};
    definitions.forEach((option, index) => {
        const last = index === definitions.length - 1;
        const raw = last && option.type === 'string' ? args.slice(index).join(' ') : args[index];
        if (!raw) {
            if (option.required) throw new UsageError(`Missing argument: ${option.name}`);
            return;
        }
        let value = raw;
        if (option.type === 'integer' || option.type === 'number') {
            value = Number(raw);
            if (!Number.isFinite(value) || (option.type === 'integer' && !Number.isInteger(value))) {
                throw new UsageError(`${option.name} must be a ${option.type}.`);
            }
            if (option.min !== undefined && value < option.min) throw new UsageError(`${option.name} must be at least ${option.min}.`);
            if (option.max !== undefined && value > option.max) throw new UsageError(`${option.name} must be at most ${option.max}.`);
        } else if (option.type === 'boolean') {
            if (!['true', 'false', 'tak', 'nie'].includes(raw)) throw new UsageError(`${option.name} must be true or false.`);
            value = raw === 'true' || raw === 'tak';
        } else if (['user', 'channel', 'role', 'mentionable'].includes(option.type)) {
            const id = raw.match(/^(?:<(?:@[!&]?|#))?(\d{16,20})>?$/)?.[1];
            if (!id) throw new UsageError(`${option.name} must be a mention or an ID.`);
            const type = option.type === 'mentionable' ? (raw.startsWith('<@&') ? 'role' : 'user') : option.type;
            value = resolveValue(OptionTypes[type], id);
        } else if (option.type === 'string') {
            if (option.choices && !option.choices.some(choice => choice.value === raw || choice.name === raw)) {
                throw new UsageError(`${option.name} must be one of: ${option.choices.map(choice => choice.name).join(', ')}.`);
            }
            if (option.min !== undefined && raw.length < option.min) throw new UsageError(`${option.name} is too short.`);
            if (option.max !== undefined && raw.length > option.max) throw new UsageError(`${option.name} is too long.`);
            value = option.choices?.find(choice => choice.name === raw)?.value ?? raw;
        } else {
            throw new UsageError(`${option.name} is only available as a slash command option.`);
        }
        options[option.name] = value;
    });
    return options;
}

export class UsageError extends Error {}
