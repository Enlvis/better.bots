import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Bot } from './bot.js';
import { createLogger } from './logger.js';

export const PLATFORMS = ['discord', 'telegram', 'slack'];

/** Reads a variable from the environment or from the .env file in the working directory. */
export function env(name) {
    try {
        process.loadEnvFile(); // does not override variables that are already set
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
    }
    const value = process.env[name]?.trim();
    if (!value) throw new Error(`Set ${name} in your .env file.`);
    return value;
}

/**
 * Reads setting/platform.json. Accepted forms:
 * { "discord": true, "telegram": false, "slack": true }, { "platforms": ["discord", "slack"] } or { "platforms": "all" }.
 * Without the file only Discord starts.
 */
export function readPlatforms(directory = 'setting') {
    let raw;
    let path;
    for (const folder of [directory, 'settings']) {
        path = join(folder, 'platform.json');
        try {
            raw = readFileSync(path, 'utf8');
            break;
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
        }
    }
    if (raw === undefined) return { discord: true };
    let settings;
    try {
        settings = JSON.parse(raw);
    } catch (error) {
        throw new Error(`${path} is not valid JSON: ${error.message}`);
    }
    const list = settings.platforms === 'all' ? PLATFORMS
        : Array.isArray(settings.platforms) ? settings.platforms
            : PLATFORMS.filter(name => settings[name] === true);
    for (const name of list) {
        if (!PLATFORMS.includes(name)) throw new Error(`${path}: unknown platform "${name}". Use ${PLATFORMS.join(', ')}.`);
    }
    if (!list.length) throw new Error(`${path}: turn on at least one platform, e.g. { "discord": true }.`);
    return Object.fromEntries(list.map(name => [name, true]));
}

/**
 * start() starts the platforms chosen in setting/platform.json (only Discord without the file).
 * Tokens come from .env: DISCORD_TOKEN, TELEGRAM_TOKEN, SLACK_BOT_TOKEN and SLACK_APP_TOKEN.
 * start(token, options) starts one Discord bot with that token, as before. Returns { discord, telegram, slack }.
 */
export async function start(token, options = {}) {
    if (token) {
        const bot = new Bot({ guildId: process.env.GUILD_ID || undefined, ...options, token });
        await bot.start();
        return bot;
    }
    const settings = options.settings ?? 'setting';
    const platforms = readPlatforms(settings);
    const logger = options.logger ?? createLogger();
    const bots = {};
    if (platforms.discord) {
        bots.discord = new Bot({ guildId: process.env.GUILD_ID || undefined, logger, ...options, token: env('DISCORD_TOKEN') });
    }
    if (platforms.telegram) {
        const { TelegramBot } = await import('./platforms/telegram.js');
        bots.telegram = new TelegramBot({ token: env('TELEGRAM_TOKEN'), logger });
    }
    if (platforms.slack) {
        const { SlackBot } = await import('./platforms/slack.js');
        let token;
        let appToken;
        try {
            token = env('SLACK_BOT_TOKEN');
            appToken = env('SLACK_APP_TOKEN');
        } catch (error) {
            // The Slack app is created from the manifest, so write it before asking for its tokens.
            const draft = new SlackBot({ token: 'missing', appToken: 'missing', logger, settingsDir: settings });
            const { applyDeclarations } = await import('./registry.js');
            await applyDeclarations(draft);
            await draft.registerCommands();
            throw new Error(`${error.message} Create the Slack app from ${join(settings, 'slack-manifest.json')} (api.slack.com/apps > Create New App > From a manifest).`);
        }
        bots.slack = new SlackBot({ token, appToken, logger, settingsDir: settings });
    }
    // One platform failing (e.g. a wrong token) does not stop the others.
    const results = await Promise.allSettled(Object.values(bots).map(bot => bot.start()));
    results.forEach((result, i) => {
        if (result.status === 'rejected') logger.error(`Could not start ${Object.keys(bots)[i]}`, result.reason);
    });
    if (results.every(result => result.status === 'rejected')) process.exitCode = 1;
    return bots;
}
