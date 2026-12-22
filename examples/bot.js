import { Client, Events, GatewayIntentBits } from 'discord.js';
import { readConfig } from './config.js';

async function main() {
    const { token } = readConfig();
    const client = new Client({ intents: [GatewayIntentBits.Guilds] });
    client.once(Events.ClientReady, ready => console.log(`Logged in as ${ready.user.tag}.`));
    client.on(Events.Error, error => console.error(`Client error: ${error.message}`));

    // Register your own interaction handlers here. No commands are included.

    for (const signal of ['SIGINT', 'SIGTERM']) {
        process.once(signal, () => { client.destroy(); });
    }
    await client.login(token);
}

main().catch(error => {
    console.error(`Could not start the bot: ${error.message}`);
    process.exitCode = 1;
});
