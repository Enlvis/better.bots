import { createHash, randomBytes } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Activity } from './activity/index.js';
import { commandsJson, normalizeCommand } from './commands.js';
import { Form, Panel, Poll, panel, splitEmoji } from './components.js';
import { Intents } from './constants.js';
import { footerAsset } from './footer-asset.js';
import { InteractionContext, MessageContext, UsageError, parseArgs, toMessage } from './context.js';
import { Gateway } from './gateway.js';
import { createLogger } from './logger.js';
import { applyDeclarations } from './registry.js';
import { REST } from './rest.js';

const ADMINISTRATOR = 1n << 3n;

/** Friendly event names: on('join', member => ...). Each turns on the intents it needs. */
const EVENTS = {
    ready: ['READY', 0],
    message: ['MESSAGE_CREATE', Intents.GuildMessages | Intents.DirectMessages | Intents.MessageContent],
    edit: ['MESSAGE_UPDATE', Intents.GuildMessages | Intents.MessageContent],
    delete: ['MESSAGE_DELETE', Intents.GuildMessages],
    join: ['GUILD_MEMBER_ADD', Intents.GuildMembers],
    leave: ['GUILD_MEMBER_REMOVE', Intents.GuildMembers],
    member: ['GUILD_MEMBER_UPDATE', Intents.GuildMembers],
    reaction: ['MESSAGE_REACTION_ADD', Intents.GuildMessageReactions],
    unreaction: ['MESSAGE_REACTION_REMOVE', Intents.GuildMessageReactions],
    voice: ['VOICE_STATE_UPDATE', Intents.GuildVoiceStates],
    server: ['GUILD_CREATE', 0],
    presence: ['PRESENCE_UPDATE', Intents.GuildPresences],
};

const ACTIVITY = { playing: 0, streaming: 1, listening: 2, watching: 3, custom: 4, competing: 5 };
const STATES = ['online', 'idle', 'dnd', 'invisible'];

/** Placeholder-friendly text for form values. */
function formText(value) {
    if (Array.isArray(value)) return value.map(String).join(', ');
    if (value === true) return 'tak';
    if (value === false) return 'nie';
    if (typeof value === 'number') return `#${value.toString(16).padStart(6, '0')}`;
    return value ?? '';
}

export class Bot {
    commands = new Map();
    components = new Map();
    guilds = new Map();
    channels = new Map();
    users = new Map();
    emojis = new Map();
    gateways = [];
    #listeners = new Map();
    #cooldowns = new Map();
    platform = 'discord';
    #footerDefault = true;
    #temporary = new Set();
    #timers = [];
    #intervals = [];
    #activities = new Set();
    #application = null;

    constructor({ token, prefix, intents = 0, guildId, logger = createLogger(), rest, WebSocket, footer = {}, shards = 'auto' } = {}) {
        if (!token) throw new TypeError('A bot token is required.');
        this.token = token;
        this.prefix = prefix;
        this.guildId = guildId;
        this.logger = logger;
        this.footer = footer;
        this.shards = shards;
        this.WebSocket = WebSocket;
        // With a fixed label the asset exists right away; otherwise it waits for the bot name.
        if (footer?.label) this.footerImage = footerAsset(footer);
        this.rest = rest ?? new REST(token);
        this.intents = Intents.Guilds | intents;
        if (prefix) this.intents |= Intents.GuildMessages | Intents.MessageContent;
        this.presence = { since: null, activities: [], status: 'online', afk: false };
    }

    /** Settings for the whole bot: global().prefix('!').name('Serwer').footer(false).status('Pomagam'). */
    global() {
        const settings = {
            // '' or '/' means slash commands only (the default).
            prefix: value => {
                if (value !== undefined && (typeof value !== 'string' || /\s/.test(value))) {
                    throw new TypeError('prefix must be a text without spaces.');
                }
                this.prefix = value && value !== '/' ? value : undefined;
                if (this.prefix) this.intents |= Intents.GuildMessages | Intents.MessageContent;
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
            status: (...args) => {
                this.status(...args);
                return settings;
            },
        };
        return settings;
    }

    /**
     * The bot's status: status('Pomagam na serwerze'), status('Minecraft', 'playing'),
     * status('muzyki', 'listening', 'dnd'). Types: custom, playing, listening, watching, competing, streaming.
     */
    status(text, type = 'custom', state = 'online') {
        if (!(type in ACTIVITY)) throw new TypeError(`Unknown status type: ${type}. Use ${Object.keys(ACTIVITY).join(', ')}.`);
        if (!STATES.includes(state)) throw new TypeError(`Unknown state: ${state}. Use ${STATES.join(', ')}.`);
        this.statusTemplate = [text, type, state];
        this.#applyStatus();
        return this;
    }

    /** {servers} and {members} in the status are kept up to date. */
    #applyStatus() {
        const [template, type, state] = this.statusTemplate ?? [];
        const members = [...this.guilds.values()].reduce((sum, guild) => sum + (guild.member_count ?? 0), 0);
        const text = template?.replace(/\{servers\}/g, String(this.guilds.size)).replace(/\{members\}/g, String(members));
        const activities = text
            ? [type === 'custom' ? { type: 4, name: 'Custom Status', state: text } : { type: ACTIVITY[type], name: text }]
            : [];
        const next = { since: null, activities, status: state ?? 'online', afk: false };
        if (JSON.stringify(next) === JSON.stringify(this.presence)) return;
        this.presence = next;
        for (const gateway of this.gateways) gateway.setPresence(this.presence);
    }

    get messageDefaults() {
        return { footerImage: this.footerImage, footerDefault: this.#footerDefault, emojis: this.emojis };
    }

    remember(id, handler) {
        this.components.set(id, handler);
        this.#temporary.add(id);
        // Keep memory bounded: the oldest per-request handlers are dropped.
        if (this.#temporary.size > 5000) {
            const [oldest] = this.#temporary;
            this.#temporary.delete(oldest);
            this.components.delete(oldest);
        }
    }

    /**
     * Registers the handlers of a panel's buttons, menus and "more" entries, including nested panels.
     * A dynamic panel (built for one request) gets its own ids for answers that are not plain text.
     */
    adopt(view, dynamic = false) {
        if (!(view instanceof Panel) || view.adopted) return view;
        view.adopted = true;
        for (const [original, answer] of [...view.actions]) {
            let id = original;
            const handler = ctx => this.#answer(ctx, answer, { ephemeral: true });
            if (dynamic && typeof answer !== 'string' && answer.key === undefined) {
                id = view.isolate(original);
                this.remember(id, handler);
            } else if (!this.components.has(id)) {
                this.components.set(id, handler);
            }
            this.adopt(answer, dynamic);
            for (const [, choice] of answer.choices ?? []) this.adopt(choice, dynamic);
        }
        return view;
    }

    /** Sends whatever an answer turns into: text, panel, form, or the result of a function. */
    async #answer(ctx, answer, options = {}) {
        let result = answer;
        while (typeof result === 'function') result = await result(ctx);
        if (result instanceof Form) return this.openForm(ctx, result);
        if (result instanceof Activity) return this.launch(ctx);
        if (result instanceof Poll) return ctx.reply(result, options);
        if (typeof result === 'string' || result instanceof Panel) await ctx.reply(this.adopt(result, true), options);
    }

    async launch(ctx) {
        try {
            await ctx.launchActivity();
        } catch (error) {
            this.logger.warn(`Could not open the Activity (${error.message}). Enable Activities and set a URL mapping in the Developer Portal.`);
            throw new UsageError('Ta aktywność nie jest jeszcze włączona.');
        }
    }

    /** Serves an activity('./folder') page while the bot runs. */
    useActivity(activity) {
        this.#activities.add(activity);
        if (this.process) this.#serve(activity);
        return this;
    }

    async #serve(activity) {
        activity.serve(() => ({ clientId: this.applicationId, clientSecret: process.env.DISCORD_CLIENT_SECRET }), this.logger);
        if (activity.tunnel) {
            const host = await activity.openTunnel(this.logger);
            if (host) {
                activity.publicHost = host;
                this.logger.info(`Activity is public at https://${host}`);
            }
        }
        await this.#checkActivitySetup(activity);
    }

    /**
     * Discord does not let a bot change these settings itself, so the bot checks them
     * and prints exactly what is missing, with direct links.
     */
    async #checkActivitySetup(activity) {
        try {
            const app = await this.#app();
            this.applicationId ??= app.id;
            const portal = `https://discord.com/developers/applications/${app.id}`;
            const commands = await this.rest.get(`/applications/${app.id}/commands`).catch(() => []);
            const enabled = Array.isArray(commands) && commands.some(command => command.type === 4);
            const steps = [];
            const target = activity.publicHost ?? 'your public address (HTTPS)';
            steps.push(`URL Mappings: set "/" to ${target}  ->  ${portal}/embedded/url-mappings`);
            if (!enabled) steps.push(`Turn on "Enable Activities"  ->  ${portal}/embedded/settings`);
            if (process.env.DISCORD_CLIENT_SECRET && !app.redirect_uris?.length) {
                steps.push(`Add the redirect https://127.0.0.1  ->  ${portal}/oauth2`);
            }
            if (!process.env.DISCORD_CLIENT_SECRET) {
                steps.push(`Optional sign-in (user name on the page): copy Client Secret to .env as DISCORD_CLIENT_SECRET  ->  ${portal}/oauth2`);
            }
            this.logger.info(`Activity setup (Discord allows these only in the Developer Portal):\n  - ${steps.join('\n  - ')}`);
        } catch (error) {
            this.logger.warn(`Could not check the Activity setup: ${error.message}`);
        }
    }

    /** The handler that runs when a form is sent: fills {Field} placeholders and answers. */
    formSubmit(form) {
        return async submitted => {
            submitted.form = form.read(submitted.fields);
            for (const [label, value] of Object.entries(submitted.form)) submitted.placeholders[label] = formText(value);
            if (form.answer === undefined) return submitted.deferUpdate();
            return this.#answer(submitted, form.answer, { ephemeral: true });
        };
    }

    /** Shows a form. Discord opens a pop-up; other platforms override this. */
    async openForm(ctx, form) {
        const fixed = typeof form.answer === 'string';
        const id = fixed ? `form-${createHash('sha256').update(form.signature()).digest('hex').slice(0, 16)}`
            : `form-${randomBytes(8).toString('hex')}`;
        const submit = this.formSubmit(form);
        if (fixed) {
            if (!this.components.has(id)) this.components.set(id, submit);
        } else {
            this.remember(id, submit);
        }
        await ctx.showModal(form.build(id));
    }

    /**
     * command('hej', 'Cześć {name}!')
     * command('ticket otworz', 'Otwiera ticket', panel()..., { options, cooldown, admin, dm, private })
     * command({ name, description, options, run, ... })
     */
    command(definition, second, third, extra = {}) {
        if (typeof definition === 'string') {
            const [description, answer] = third === undefined ? [undefined, second] : [second, third];
            const fixed = typeof answer === 'string' || answer instanceof Panel || answer instanceof Form || answer instanceof Activity || answer instanceof Poll;
            if (!fixed && typeof answer !== 'function') throw new TypeError(`${definition}: needs an answer (text, panel, form or function).`);
            const options = { ephemeral: Boolean(extra.private ?? extra.ephemeral) };
            definition = {
                ...extra,
                name: definition,
                description,
                run: async ctx => {
                    // A two-argument function fills a panel: (view, ctx) => view.title(...).
                    if (typeof answer === 'function' && answer.length >= 2) {
                        const view = panel();
                        await answer(view, ctx);
                        if (!ctx.replied) await ctx.reply(this.adopt(view, true), options);
                        return;
                    }
                    await this.#answer(ctx, answer, options);
                },
            };
            if (fixed) this.adopt(answer);
        }
        const command = normalizeCommand(definition);
        const key = command.kind === 'user' || command.kind === 'message' ? `${command.kind}:${command.name}` : command.name;
        if (this.commands.has(key)) throw new Error(`Duplicate command: ${command.name}`);
        this.commands.set(key, command);
        return this;
    }

    /** A right-click command on a user. ctx.target is the user; {target} in a text answer mentions them. */
    userCommand(name, answer, extra = {}) {
        return this.#contextCommand('user', name, answer, extra);
    }

    /** A right-click command on a message. ctx.target is the message. */
    messageCommand(name, answer, extra = {}) {
        return this.#contextCommand('message', name, answer, extra);
    }

    #contextCommand(kind, name, answer, extra) {
        if (answer instanceof Panel || typeof answer === 'string') this.adopt(answer);
        return this.command({
            ...extra,
            kind,
            name,
            run: ctx => {
                ctx.placeholders.target = kind === 'user' ? String(ctx.target) : ctx.target?.content ?? '';
                return this.#answer(ctx, answer, { ephemeral: Boolean(extra.private ?? extra.ephemeral ?? true) });
            },
        });
    }

    /** Handles buttons, selects and forms. "ticket:close:42" matches "ticket:close" with params ['42']. */
    component(id, run) {
        if (this.components.has(id)) throw new Error(`Duplicate component handler: ${id}`);
        this.components.set(id, run);
        return this;
    }

    /** Listens to an event: on('join', member => ...), on('message', message => ...) or a raw name like 'GUILD_CREATE'. */
    on(event, listener) {
        const [name, intents] = EVENTS[event] ?? [event, 0];
        this.intents |= intents;
        this.#listeners.set(name, [...(this.#listeners.get(name) ?? []), { listener, friendly: event in EVENTS ? event : null }]);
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
        await applyDeclarations(this);
        return this;
    }

    async registerCommands(applicationId) {
        const body = commandsJson([...this.commands.values()]);
        const scope = this.guildId ? `/guilds/${this.guildId}` : '';
        if (!scope) {
            // Apps with Activities have an Entry Point command that a bulk update must keep.
            const existing = await this.rest.get(`/applications/${applicationId}/commands`).catch(() => []);
            for (const { id, type, name, description, handler, contexts, integration_types: types } of Array.isArray(existing) ? existing : []) {
                if (type === 4) body.push({ id, type, name, description, handler, contexts, integration_types: types });
            }
        }
        await this.rest.put(`/applications/${applicationId}${scope}/commands`, body);
        this.logger.info(`Registered ${body.length} commands.`);
    }

    // ----- Messages -----

    #body(message, options = {}) {
        if (message instanceof Poll) return { body: message.body(this.emojis), files: [] };
        return toMessage(this.adopt(message, options.dynamic ?? false), { ...this.messageDefaults, ...options });
    }

    /** Sends a message. options: { user } for placeholders, { ping: true } to notify mentions. Returns the message. */
    send(channelId, message, options) {
        const { body, files } = this.#body(message, options);
        return this.rest.post(`/channels/${channelId}/messages`, body, files);
    }

    /** Replaces a message sent by the bot. */
    edit(channelId, messageId, message, options) {
        const { body, files } = this.#body(message, options);
        body.attachments ??= [];
        return this.rest.patch(`/channels/${channelId}/messages/${messageId}`, body, files);
    }

    delete(channelId, messageId) {
        return this.rest.delete(`/channels/${channelId}/messages/${messageId}`);
    }

    /** Sends a private message. It fails when the user blocks DMs from the server. */
    async dm(userId, message, options) {
        const channel = await this.rest.post('/users/@me/channels', { recipient_id: userId });
        return this.send(channel.id, message, options);
    }

    /** Adds a reaction: react(channel, message, '👍') or react(channel, message, ':nazwa:'). */
    react(channelId, messageId, emoji) {
        return this.rest.put(`/channels/${channelId}/messages/${messageId}/reactions/${this.#emojiPath(emoji)}/@me`);
    }

    #emojiPath(text) {
        const { emoji } = splitEmoji(text);
        if (!emoji) throw new TypeError(`Not an emoji: ${text}`);
        if (emoji.pending) {
            const found = this.emojis.get(emoji.name);
            if (!found) throw new Error(`Emoji :${emoji.name}: is not added to this application.`);
            return encodeURIComponent(`${found.name}:${found.id}`);
        }
        return encodeURIComponent(emoji.id ? `${emoji.name}:${emoji.id}` : emoji.name);
    }

    /** A poll: poll(channel, 'Pytanie?', ['👍 Tak', '👎 Nie'], { hours: 24, multi: false }). */
    poll(channelId, question, answers, options) {
        return this.rest.post(`/channels/${channelId}/messages`, new Poll(question, answers, options).body(this.emojis));
    }

    /** Runs fn every ms while the bot runs (stopped with the bot). */
    interval(fn, ms) {
        const timer = setInterval(() => Promise.resolve().then(fn).catch(error => this.logger.error('Interval failed', error)), ms);
        timer.unref?.();
        this.#intervals.push(timer);
        return timer;
    }

    typing(channelId) { return this.rest.post(`/channels/${channelId}/typing`); }

    // ----- Connection -----

    async start() {
        await applyDeclarations(this);
        this.process = {
            unhandledRejection: error => this.logger.error('Unhandled rejection', error),
            SIGINT: () => this.stop(),
            SIGTERM: () => this.stop(),
        };
        for (const [event, handler] of Object.entries(this.process)) process.on(event, handler);
        for (const activity of this.#activities) this.#serve(activity);
        // Independent setup requests run at the same time to start faster.
        const [, , { total, concurrency }] = await Promise.all([this.enableIntents(), this.loadEmojis(), this.#shardPlan()]);
        if (total > 1) this.logger.info(`Starting ${total} shards.`);
        for (let id = 0; id < total; id++) {
            const gateway = new Gateway({
                token: this.token,
                intents: this.intents,
                logger: this.logger,
                WebSocket: this.WebSocket,
                shard: [id, total],
                presence: () => this.presence,
                onDispatch: (event, data) => this.dispatch(event, data, id),
                onFatal: error => {
                    this.logger.error(error.message);
                    process.exitCode = 1;
                    this.stop();
                },
            });
            this.gateways.push(gateway);
            // Discord allows `concurrency` new sessions every 5 seconds.
            const delay = Math.floor(id / concurrency) * 5500;
            if (delay) this.#timers.push(setTimeout(() => gateway.connect(), delay));
            else gateway.connect();
        }
    }

    /** The application, fetched once and shared by the setup steps. */
    #app() {
        this.#application ??= this.rest.get('/applications/@me').catch(error => {
            this.#application = null;
            throw error;
        });
        return this.#application;
    }

    async #shardPlan() {
        if (Number.isInteger(this.shards) && this.shards > 0) return { total: this.shards, concurrency: 1 };
        try {
            const info = await this.rest.get('/gateway/bot');
            return { total: info.shards ?? 1, concurrency: info.session_start_limit?.max_concurrency ?? 1 };
        } catch {
            return { total: 1, concurrency: 1 };
        }
    }

    /** Downloads the emojis added to the application, so they can be used as :name:. */
    async loadEmojis() {
        try {
            const { id } = await this.#app();
            this.applicationId = id;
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
            [Intents.GuildPresences, 1 << 12, 1 << 13, 'Presence Intent'],
        ].filter(([intent]) => this.intents & intent);
        if (!needed.length) return;
        try {
            const app = await this.#app();
            const flags = app.flags ?? 0;
            const missing = needed.filter(([, full, limited]) => !(flags & (full | limited)));
            if (!missing.length) return;
            // Only the three "limited" intent flags can be edited; keep the ones already set.
            let next = flags & (1 << 13 | 1 << 15 | 1 << 19);
            for (const [, , limited] of missing) next |= limited;
            await this.rest.patch('/applications/@me', { flags: next });
            this.#application = Promise.resolve({ ...app, flags: next });
            this.logger.info(`Enabled: ${missing.map(item => item[3]).join(', ')}.`);
        } catch (error) {
            this.logger.warn(`Could not enable intents (${error.message}). Turn them on in the Developer Portal, tab "Bot".`);
        }
    }

    stop() {
        clearTimeout(this.statusTimer);
        for (const timer of this.#intervals) clearInterval(timer);
        this.#intervals = [];
        for (const timer of this.#timers) clearTimeout(timer);
        this.#timers = [];
        for (const activity of this.#activities) activity.close();
        for (const gateway of this.gateways) gateway.destroy();
        this.gateways = [];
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

    #rememberUser(user) {
        if (!user?.id) return;
        this.users.delete(user.id);
        this.users.set(user.id, user);
        if (this.users.size > 10_000) this.users.delete(this.users.keys().next().value);
    }

    /** Keeps servers, channels, roles and recently seen users in memory. */
    #cache(event, data) {
        switch (event) {
            case 'GUILD_CREATE':
            case 'GUILD_UPDATE': {
                const guild = { ...this.guilds.get(data.id), ...data };
                this.guilds.set(data.id, guild);
                for (const channel of [...(data.channels ?? []), ...(data.threads ?? [])]) this.channels.set(channel.id, { ...channel, guild_id: data.id });
                for (const member of data.members ?? []) this.#rememberUser(member.user);
                break;
            }
            case 'GUILD_DELETE':
                if (data.unavailable) break;
                this.guilds.delete(data.id);
                for (const [id, channel] of this.channels) if (channel.guild_id === data.id) this.channels.delete(id);
                break;
            case 'CHANNEL_CREATE':
            case 'CHANNEL_UPDATE':
            case 'THREAD_CREATE':
            case 'THREAD_UPDATE':
                this.channels.set(data.id, data);
                break;
            case 'CHANNEL_DELETE':
            case 'THREAD_DELETE':
                this.channels.delete(data.id);
                break;
            case 'GUILD_ROLE_CREATE':
            case 'GUILD_ROLE_UPDATE':
            case 'GUILD_ROLE_DELETE': {
                const guild = this.guilds.get(data.guild_id);
                if (!guild) break;
                const id = data.role?.id ?? data.role_id;
                guild.roles = (guild.roles ?? []).filter(role => role.id !== id);
                if (event !== 'GUILD_ROLE_DELETE') guild.roles.push(data.role);
                break;
            }
            case 'GUILD_MEMBER_ADD':
            case 'GUILD_MEMBER_REMOVE': {
                const guild = this.guilds.get(data.guild_id);
                if (guild?.member_count !== undefined) guild.member_count += event === 'GUILD_MEMBER_ADD' ? 1 : -1;
                this.#rememberUser(data.user);
                break;
            }
            case 'GUILD_MEMBER_UPDATE':
                this.#rememberUser(data.user);
                break;
            case 'MESSAGE_CREATE':
                this.#rememberUser(data.author);
                break;
            case 'INTERACTION_CREATE':
                this.#rememberUser(data.member?.user ?? data.user);
                break;
            default:
        }
    }

    async dispatch(event, data, shard = 0) {
        try {
            this.#cache(event, data);
            if (/\{(servers|members)\}/.test(this.statusTemplate?.[0] ?? '') && /^GUILD_(CREATE|DELETE|MEMBER_ADD|MEMBER_REMOVE)$/.test(event)) {
                clearTimeout(this.statusTimer);
                this.statusTimer = setTimeout(() => this.#applyStatus(), 2000);
                this.statusTimer.unref?.();
            }
            if (event === 'READY') {
                this.user = data.user;
                this.applicationId = data.application.id;
                if (!this.registered) {
                    this.registered = true;
                    this.logger.info(`Logged in as ${data.user.username}.`);
                    await Promise.all([this.#createFooter(data.user), this.registerCommands(data.application.id)]);
                }
            } else if (event === 'INTERACTION_CREATE') {
                await this.#interaction(data);
            } else if (event === 'MESSAGE_CREATE') {
                await this.#message(data);
            }
            for (const { listener, friendly } of this.#listeners.get(event) ?? []) {
                // Friendly listeners skip other bots' messages and fire "ready" once.
                if (friendly === 'message' && data.author?.bot) continue;
                if (friendly === 'ready' && shard !== 0) continue;
                await listener(data, this);
            }
        } catch (error) {
            this.logger.error(`Error while handling ${event}`, error);
        }
    }

    async #interaction(data) {
        const context = new InteractionContext(this, data);
        if (data.type === 2) {
            const kind = { 2: 'user', 3: 'message' }[data.data.type];
            const command = this.commands.get(kind ? `${kind}:${data.data.name}` : context.command);
            if (command) await this.runCommand(context, command);
            return;
        }
        if (data.type === 4) return this.#autocomplete(context);
        if (data.type !== 3 && data.type !== 5) return;
        await this.runComponent(context, data.data.custom_id);
    }

    /** Finds the handler for a button, menu or form id and runs it. "ticket:close:42" -> "ticket:close". */
    async runComponent(context, customId) {
        const parts = String(customId).split(':');
        for (let i = parts.length; i > 0; i--) {
            const handler = this.components.get(parts.slice(0, i).join(':'));
            if (!handler) continue;
            context.params = parts.slice(i);
            await this.safely(context, () => handler(context));
            return true;
        }
        this.logger.warn(`No handler for component ${customId} (it may be from before a restart).`);
        await context.reply('Ten przycisk już nie działa. Użyj komendy ponownie.', { ephemeral: true }).catch(() => {});
        return false;
    }

    /** Finds a command from typed words ("ticket otworz reszta") and returns [command, remaining words]. */
    findCommand(words) {
        for (let size = Math.min(3, words.length); size > 0; size--) {
            const command = this.commands.get(words.slice(0, size).join(' ').toLowerCase());
            if (command) return [command, words.slice(size)];
        }
        return [];
    }

    /** May this person use a command with admin or permissions? Other platforms override this. */
    async allowed(context, command) {
        const has = BigInt(context.member?.permissions ?? 0);
        const needed = command.admin ? ADMINISTRATOR : BigInt(command.permissions);
        return Boolean(has & ADMINISTRATOR) || (has & needed) === needed;
    }

    async #autocomplete(ctx) {
        try {
            const option = this.commands.get(ctx.command)?.options.find(item => item.name === ctx.focused?.name);
            const text = String(ctx.focused?.value ?? '');
            let list = [];
            if (typeof option?.autocomplete === 'function') list = await option.autocomplete(text, ctx);
            else if (Array.isArray(option?.autocomplete)) {
                list = option.autocomplete.filter(item => String(item?.name ?? item).toLowerCase().includes(text.toLowerCase()));
            }
            await ctx.suggest((list ?? []).map(item => (typeof item === 'object' ? item : { name: String(item).slice(0, 100), value: item })));
        } catch (error) {
            this.logger.error('Autocomplete failed', error);
            await ctx.suggest([]).catch(() => {});
        }
    }

    async #message(message) {
        if (!this.prefix || message.author?.bot || !message.content?.startsWith(this.prefix)) return;
        const words = message.content.slice(this.prefix.length).trim().split(/\s+/);
        // "!ticket otworz" finds the subcommand "ticket otworz".
        const [command, rest] = this.findCommand(words);
        if (command) return this.runCommand(new MessageContext(this, message, rest), command);
    }

    async runCommand(context, command) {
        const key = `${command.name}:${context.user.id}`;
        const now = Date.now();
        const until = this.#cooldowns.get(key) ?? 0;
        await this.safely(context, async () => {
            if (until > now) throw new UsageError(`Poczekaj ${Math.ceil((until - now) / 1000)} s.`);
            if (command.admin || command.permissions) {
                // A Discord prefix message carries no permissions, so these commands stay slash-only there.
                if (context.permissionless) throw new UsageError(`Użyj /${command.name}.`);
                if (!(await this.allowed(context, command))) throw new UsageError('Nie masz uprawnień do tej komendy.');
            }
            if (context.args) context.options = parseArgs(command.options, context.args);
            // Option values are placeholders too: {gra}, {osoba}.
            for (const [name, value] of Object.entries(context.options)) context.placeholders[name] ??= String(value);
            if (command.cooldown) {
                this.#cooldowns.set(key, now + command.cooldown * 1000);
                setTimeout(() => this.#cooldowns.delete(key), command.cooldown * 1000).unref();
            }
            await command.run(context);
        });
    }

    async safely(context, action) {
        try {
            await action();
        } catch (error) {
            const expected = error instanceof UsageError;
            if (!expected) this.logger.error('Command failed', error);
            await context.reply(expected ? error.message : 'Coś poszło nie tak. Spróbuj ponownie później.', { ephemeral: true })
                .catch(replyError => this.logger.error('Could not send the error reply', replyError));
        }
    }
}
