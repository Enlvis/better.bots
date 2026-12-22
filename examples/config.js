export function readConfig() {
    const token = process.env.DISCORD_TOKEN?.trim();
    if (!token) throw new Error('Set DISCORD_TOKEN in your .env file.');
    return { token };
}
