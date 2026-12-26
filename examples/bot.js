import { fileURLToPath } from 'node:url';
import { Bot } from '../src/index.js';

const bot = new Bot({
    token: process.env.DISCORD_TOKEN?.trim(),
    guildId: process.env.GUILD_ID || undefined,
    prefix: process.env.PREFIX || undefined,
});

await bot.load(fileURLToPath(new URL('./commands', import.meta.url)));
await bot.start();
