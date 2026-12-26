import { readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Panel, panel } from './components.js';
import { Intents, OptionTypes } from './constants.js';
import { footerAsset } from './footer-asset.js';
import { InteractionContext, MessageContext, UsageError, parseArgs, toMessage } from './context.js';
import { Gateway } from './gateway.js';
import { createLogger } from './logger.js';
import { applyDeclarations } from './registry.js';
import { REST } from './rest.js';

export class Bot {
    commands = new Map();
    components = new Map();
    #listeners = new Map();
    #cooldowns = new Map();
    #footerDefault = true;
    #temporary = new Set();
    emojis = new Map();

    constructor({ token, prefix, intents = 0, guildId, logger = createLogger(), rest, WebSocket, footer = {} } = {}) {
        if (!token) throw new TypeError('A bot token is required.');
        this.prefix = prefix;
        this.guildId = guildId;
        this.logger = logger;
        this.footer = footer;
        // With a fixed label the asset exists right away; otherwise it waits for the bot name.
        if (footer?.label) this.footerImage = footerAsset(footer);
        this.rest = rest ?? new REST(token);
        let flags = Intents.Guilds | intents;
        if (prefix) flags |= Intents.GuildMessages | Intents.MessageContent;
        this.gateway = new Gateway({
            token, intents: flags, logger, WebSocket,
            onDispatch: (event, data) => this.dispatch(event, data),
            onFatal: error => {
                this.logger.error(error.message);
                process.exitCode = 1;
                this.stop();
            },
        });
    }

    /** command({ name, description, run }) or command(name, description, panel, extra). panel may also be (view, ctx) => ... */
    /** Settings for every panel: global().name('My server').footer(false). A panel's own .footer() wins. */
    global() {
        const settings = {
            // '' or '/' means slash commands only (the default).
            prefix: value => {
                if (value !== undefined && (typeof value !== 'string' || /\s/.test(value))) {
                    throw new TypeError('prefix must be a text without spaces.');
                }
                this.prefix = value && value !== '/' ? value : undefined;
                if (this.prefix) this.gateway.intents |= Intents.GuildMessages | Intents.MessageContent;
                return settings;
            },
            name: label => {
                if (typeof label !== 'string' || !label.trim()) throw new TypeError('name must be a non-empty string.');
                if (this.footer === false) this.footer = {};
                this.footer = { ...this.footer, label };
                this.footerImage = footerAsset(this.footer);
                return settings;
            },
            footer: enabled => {
                if (typeof enabled !== 'boolean') throw new TypeError('footer must be true or false.');
                this.#footerDefault = enabled;
                return settings;
            },
        };
        return settings;
    }

    get messageDefaults() {
        return { footerImage: this.footerImage, footerDefault: this.#footerDefault, emojis: this.emojis };
    }

    /**
     * Registers the handlers of a panel's .button() and .menu() calls, including nested panels.
     * A dynamic panel (built for one request) gets its own ids for answers that are not plain text.
     */
    adopt(view, dynamic = false) {
        if (!(view instanceof Panel) || view.adopted) return view;
        view.adopted = true;
        for (const [original, answer] of [...view.actions]) {
            let id = original;
            if (dynamic && typeof answer !== 'string' && answer.key === undefined) {
                id = view.isolate(original);
                this.#temporary.add(id);
                // Keep memory bounded: the oldest per-request handlers are dropped.
                if (this.#temporary.size > 5000) {
                    const [oldest] = this.#temporary;
                    this.#temporary.delete(oldest);
                    this.components.delete(oldest);
                }
            }
            if (!this.components.has(id)) this.components.set(id, ctx => this.#answer(ctx, answer, { ephemeral: true }));
            this.adopt(answer, dynamic);
            for (const [, choice] of answer.choices ?? []) this.adopt(choice, dynamic);
        }
        return view;
    }

    async #answer(ctx, answer, options) {
        const result = typeof answer === 'function' ? await answer(ctx) : answer;
        // A function may also reply on its own and return nothing.
        if (typeof result === 'string' || result instanceof Panel) await ctx.reply(this.adopt(result, true), options);
    }

    command(command, summary, build, extra = {}) {
        if (typeof command === 'string') {
            // Short form: command(name, answer)
            if (build === undefined) {
                const answer = summary;
                summary = command;
                build = typeof answer === 'string' || answer instanceof Panel
                    ? answer
                    : answer;
                if (typeof answer === 'function') {
                    this.command({ name: command, description: command, run: ctx => this.#answer(ctx, answer) });
                    return this;
                }
            }
            const fixed = build instanceof Panel || typeof build === 'string';
            if (!fixed && typeof build !== 'function') throw new TypeError(`${command}: a panel is required.`);
            command = {
                ...extra,
                name: command,
                description: summary,
                run: async ctx => {
                    const view = fixed ? build : panel();
                    if (!fixed) await build(view, ctx);
                    if (!ctx.replied) await ctx.reply(this.adopt(view, !fixed));
                },
            };
            this.adopt(build);
        }
        const { name, description, run, options = [] } = command ?? {};
        if (!/^[-_\p{Ll}\p{N}]{1,32}$/u.test(name ?? '')) throw new TypeError(`Invalid command name: ${name}`);
        if (!description || description.length > 100) throw new TypeError(`${name}: description must contain 1-100 characters.`);
        if (typeof run !== 'function') throw new TypeError(`${name}: run must be a function.`);
        for (const option of options) {
            if (!OptionTypes[option.type]) throw new TypeError(`${name}: unknown option type ${option.type}`);
        }
        if (this.commands.has(name)) throw new Error(`Duplicate command: ${name}`);
        this.commands.set(name, command);
        return this;
    }

    /** Handles buttons, selects and modals. "ticket:close:42" matches "ticket:close" with params ['42']. */
    component(id, run) {
        if (this.components.has(id)) throw new Error(`Duplicate component handler: ${id}`);
        this.components.set(id, run);
        return this;
    }

    on(event, listener) {
        this.#listeners.set(event, [...(this.#listeners.get(event) ?? []), listener]);
        return this;
    }

    /** Imports every .js file in a directory (recursively). Default export: a command or a function(bot). */
    async load(directory) {
        const entries = await readdir(directory, { withFileTypes: true });
        for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
            const path = join(directory, entry.name);
            if (entry.isDirectory()) await this.load(path);
            else if (/\.m?js$/.test(entry.name)) {
                const { default: exported } = await import(pathToFileURL(resolve(path)).href);
                // Files may also just call command() and export nothing.
                if (typeof exported === 'function') await exported(this);
                else if (exported) this.command(exported);
            }
        }
        return this;
    }

    async registerCommands(applicationId) {
        const body = [...this.commands.values()].map(({ name, description, options = [], admin }) => ({
            name,
            ...(admin && { default_member_permissions: '8' }),
            description,
            // Discord requires mandatory options first.
            options: [...options]
                .sort((a, b) => Number(!!b.required) - Number(!!a.required))
                .map(o => ({ name: o.name, description: o.description ?? o.name, type: OptionTypes[o.type], required: !!o.required })),
        }));
        const scope = this.guildId ? `/guilds/${this.guildId}` : '';
        await this.rest.put(`/applications/${applicationId}${scope}/commands`, body);
        this.logger.info(`Registered ${body.length} slash commands.`);
    }

    send(channelId, message) {
        const { body, files } = toMessage(this.adopt(message), this.messageDefaults);
        return this.rest.post(`/channels/${channelId}/messages`, body, files);
    }

    async start() {
        if (!this.declared) await applyDeclarations(this);
        this.declared = true;
        this.process = {
            unhandledRejection: error => this.logger.error('Unhandled rejection', error),
            SIGINT: () => this.stop(),
            SIGTERM: () => this.stop(),
        };
        for (const [event, handler] of Object.entries(this.process)) process.on(event, handler);
        await this.enableIntents();
        await this.loadEmojis();
        this.gateway.connect();
    }

    /** Downloads the emojis added to the application, so they can be used as :name:. */
    async loadEmojis() {
        try {
            const { id } = await this.rest.get('/applications/@me');
            const { items = [] } = await this.rest.get(`/applications/${id}/emojis`);
            this.emojis = new Map(items.map(emoji => [emoji.name, emoji]));
            this.logger.info(`Loaded ${items.length} emojis: ${items.map(emoji => `:${emoji.name}:`).join(' ')}`);
        } catch (error) {
            this.logger.warn(`Could not load application emojis: ${error.message}`);
        }
    }

    /** Turns on the privileged intents this bot needs (works for bots Discord has not required to be reviewed). */
    async enableIntents() {
        // [gateway intent, application flag when approved, application flag for small bots, name]
        const needed = [
            [Intents.MessageContent, 1 << 18, 1 << 19, 'Message Content Intent'],
            [Intents.GuildMembers, 1 << 14, 1 << 15, 'Server Members Intent'],
        ].filter(([intent]) => this.gateway.intents & intent);
        if (!needed.length) return;
        try {
            const { flags = 0 } = await this.rest.get('/applications/@me');
            const missing = needed.filter(([, full, limited]) => !(flags & (full | limited)));
            if (!missing.length) return;
            // Only the three "limited" intent flags can be edited; keep the ones already set.
            let next = flags & (1 << 13 | 1 << 15 | 1 << 19);
            for (const [, , limited] of missing) next |= limited;
            await this.rest.patch('/applications/@me', { flags: next });
            this.logger.info(`Enabled: ${missing.map(item => item[3]).join(', ')}.`);
        } catch (error) {
            this.logger.warn(`Could not enable intents (${error.message}). Turn them on in the Developer Portal, tab "Bot".`);
        }
    }

    stop() {
        this.gateway.destroy();
        for (const [event, handler] of Object.entries(this.process ?? {})) process.off(event, handler);
        this.process = null;
    }

    async #createFooter(user) {
        if (!this.footer || this.footer.image && this.footer.label) return;
        let image = this.footer.image;
        if (!image && user.avatar) {
            try {
                const response = await fetch(`https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128`,
                    { signal: AbortSignal.timeout(5000) });
                if (response.ok) image = Buffer.from(await response.arrayBuffer());
            } catch {
                this.logger.warn('Could not download the avatar, using a letter in the footer.');
            }
        }
        try {
            this.footerImage = footerAsset({ ...this.footer, label: this.footer.label ?? user.username, image });
        } catch (error) {
            this.logger.error('Could not generate the footer', error);
        }
    }

    async dispatch(event, data) {
        try {
            if (event === 'READY') {
                this.user = data.user;
                this.logger.info(`Logged in as ${data.user.username}.`);
                await this.#createFooter(data.user);
                if (!this.registered) await this.registerCommands(data.application.id);
                this.registered = true;
            } else if (event === 'INTERACTION_CREATE') {
                await this.#interaction(data);
            } else if (event === 'MESSAGE_CREATE') {
                await this.#message(data);
            }
            for (const listener of this.#listeners.get(event) ?? []) await listener(data, this);
        } catch (error) {
            this.logger.error(`Error while handling ${event}`, error);
        }
    }

    async #interaction(data) {
        const context = new InteractionContext(this, data);
        if (data.type === 2) {
            const command = this.commands.get(data.data.name);
            if (command) await this.#run(context, command);
            return;
        }
        if (data.type !== 3 && data.type !== 5) return;
        const parts = data.data.custom_id.split(':');
        for (let i = parts.length; i > 0; i--) {
            const handler = this.components.get(parts.slice(0, i).join(':'));
            if (!handler) continue;
            context.params = parts.slice(i);
            await this.#safely(context, () => handler(context));
            return;
        }
    }

    async #message(message) {
        if (!this.prefix || message.author.bot || !message.content?.startsWith(this.prefix)) return;
        const [name, ...args] = message.content.slice(this.prefix.length).trim().split(/\s+/);
        const command = this.commands.get(name.toLowerCase());
        if (command) await this.#run(new MessageContext(this, message, args), command);
    }

    async #run(context, command) {
        const key = `${command.name}:${context.user.id}`;
        const now = Date.now();
        const until = this.#cooldowns.get(key) ?? 0;
        await this.#safely(context, async () => {
            if (until > now) throw new UsageError(`Wait ${Math.ceil((until - now) / 1000)} s before using this again.`);
            // A prefix message carries no permissions, so admin commands stay slash-only.
            if (command.admin && context instanceof MessageContext) throw new UsageError(`Use /${command.name} instead.`);
            if (context instanceof MessageContext) context.options = parseArgs(command.options, context.args);
            if (command.cooldown) {
                this.#cooldowns.set(key, now + command.cooldown * 1000);
                setTimeout(() => this.#cooldowns.delete(key), command.cooldown * 1000).unref();
            }
            await command.run(context);
        });
    }

    async #safely(context, action) {
        try {
            await action();
        } catch (error) {
            const expected = error instanceof UsageError;
            if (!expected) this.logger.error('Command failed', error);
            await context.reply(expected ? error.message : 'Something went wrong. Please try again later.', { ephemeral: true })
                .catch(replyError => this.logger.error('Could not send the error reply', replyError));
        }
    }
}
