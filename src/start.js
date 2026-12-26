import { Bot } from './bot.js';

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

/** start() reads DISCORD_TOKEN and optional GUILD_ID from .env. */
export async function start(token = env('DISCORD_TOKEN'), options = {}) {
    const bot = new Bot({ guildId: process.env.GUILD_ID || undefined, ...options, token });
    await bot.start();
    return bot;
}
