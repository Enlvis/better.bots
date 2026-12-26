export const Intents = Object.freeze({
    Guilds: 1 << 0,
    GuildMembers: 1 << 1,
    GuildMessages: 1 << 9,
    DirectMessages: 1 << 12,
    MessageContent: 1 << 15,
});

export const Flags = Object.freeze({ Ephemeral: 1 << 6, ComponentsV2: 1 << 15 });

export const OptionTypes = Object.freeze({
    string: 3, integer: 4, boolean: 5, user: 6, channel: 7, role: 8, number: 10, attachment: 11,
});
