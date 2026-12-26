import { Flags, OptionTypes } from './constants.js';
import { Panel } from './components.js';

/** Replaces {name}, {userid} and {discordid} in every text of a message, without changing the original. */
function fill(component, user) {
    const copy = { ...component };
    if (copy.type === 10) {
        const values = { name: String(user.username ?? '').replace(/[\\*_~`|]/g, '\\$&'), userid: user.id, discordid: user.id };
        copy.content = copy.content.replace(/\{(name|userid|discordid)\}/g, (match, key) => values[key] ?? match);
    }
    if (copy.components) copy.components = copy.components.map(child => fill(child, user));
    return copy;
}

/** Accepts a string, a Panel or a raw message object and returns { body, files }. */
export function toMessage(input, { ephemeral = false, footerImage, footerDefault, user } = {}) {
    let message;
    if (input instanceof Panel) message = input.build({ footerImage, footerDefault });
    else if (typeof input === 'string') message = { components: [{ type: 10, content: input }], flags: Flags.ComponentsV2 };
    else message = input;

    const { files = [], ...body } = message;
    if (user && body.components) body.components = body.components.map(component => fill(component, user));
    body.allowed_mentions ??= { parse: [] };
    if (ephemeral) body.flags = (body.flags ?? 0) | Flags.Ephemeral;
    if (files.length) body.attachments = files.map((file, id) => ({ id, filename: file.name }));
    return { body, files };
}

export class InteractionContext {
    deferred = false;
    replied = false;

    constructor(bot, interaction) {
        this.bot = bot;
        this.raw = interaction;
        this.user = interaction.member?.user ?? interaction.user;
        this.member = interaction.member;
        this.guildId = interaction.guild_id;
        this.channelId = interaction.channel_id;
        this.options = Object.fromEntries((interaction.data?.options ?? []).map(o => [o.name, o.value]));
        this.values = interaction.data?.values ?? [];
        this.fields = {};
        for (const row of interaction.data?.components ?? []) {
            const field = row.component;
            if (field) this.fields[field.custom_id] = field.value ?? field.values;
        }
        this.params = [];
    }

    #callback(type, data, files) {
        const { id, token } = this.raw;
        return this.bot.rest.post(`/interactions/${id}/${token}/callback`, { type, data }, files);
    }

    get #webhook() {
        return `/webhooks/${this.raw.application_id}/${this.raw.token}`;
    }

    /** First call replies, later calls send follow-ups. */
    async reply(input, options) {
        this.bot.adopt(input, true);
        const { body, files } = toMessage(input, { ...options, ...this.bot.messageDefaults, user: this.user });
        if (this.replied) return this.bot.rest.post(this.#webhook, body, files);
        if (this.deferred) return this.edit(input, options);
        await this.#callback(4, body, files);
        this.replied = true;
    }

    async defer({ ephemeral = false } = {}) {
        await this.#callback(5, { flags: ephemeral ? Flags.Ephemeral : 0 });
        this.deferred = true;
    }

    async edit(input, options) {
        this.bot.adopt(input, true);
        const { body, files } = toMessage(input, { ...options, ...this.bot.messageDefaults, user: this.user });
        const result = await this.bot.rest.patch(`${this.#webhook}/messages/@original`, body, files);
        this.replied = true;
        return result;
    }

    /** Replaces the message that holds the clicked component. */
    async update(input) {
        this.bot.adopt(input, true);
        if (this.deferred || this.replied) return this.edit(input);
        const { body, files } = toMessage(input, { ...this.bot.messageDefaults, user: this.user });
        body.attachments ??= [];
        await this.#callback(7, body, files);
        this.replied = true;
    }

    async showModal(data) {
        await this.#callback(9, data);
        this.replied = true;
    }
}

export class MessageContext {
    constructor(bot, message, args) {
        this.bot = bot;
        this.raw = message;
        this.user = message.author;
        this.member = message.member;
        this.guildId = message.guild_id;
        this.channelId = message.channel_id;
        this.args = args;
        this.options = {};
    }

    reply(input) {
        this.bot.adopt(input, true);
        const { body, files } = toMessage(input, { ...this.bot.messageDefaults, user: this.user });
        body.flags &= ~Flags.Ephemeral;
        body.message_reference = { message_id: this.raw.id, fail_if_not_exists: false };
        return this.bot.rest.post(`/channels/${this.channelId}/messages`, body, files);
    }

    async defer() {
        await this.bot.rest.post(`/channels/${this.channelId}/typing`);
    }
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
        } else if (option.type === 'boolean') {
            if (!['true', 'false'].includes(raw)) throw new UsageError(`${option.name} must be true or false.`);
            value = raw === 'true';
        } else if (['user', 'channel', 'role'].includes(option.type)) {
            value = raw.match(/^(?:<(?:@[!&]?|#))?(\d{16,20})>?$/)?.[1];
            if (!value) throw new UsageError(`${option.name} must be a mention or an ID.`);
        } else if (!OptionTypes[option.type] || option.type === 'attachment') {
            throw new UsageError(`${option.name} is only available as a slash command option.`);
        }
        options[option.name] = value;
    });
    return options;
}

export class UsageError extends Error {}
