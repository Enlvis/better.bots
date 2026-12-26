// Declarations made without a bot instance; every bot applies them on start().
const steps = [];

export const declare = step => { steps.push(step); };

export const command = (...args) => { steps.push(bot => bot.command(...args)); };
export const component = (id, run) => { steps.push(bot => bot.component(id, run)); };

export function global() {
    const settings = {
        prefix: value => { steps.push(bot => bot.global().prefix(value)); return settings; },
        name: value => { steps.push(bot => bot.global().name(value)); return settings; },
        footer: value => { steps.push(bot => bot.global().footer(value)); return settings; },
    };
    return settings;
}

/** Loads every .js file of a directory when the bot starts. */
export const folder = path => { declare(bot => bot.load(path)); };

export async function applyDeclarations(bot) {
    // Steps added while loading a folder are picked up by the same loop.
    for (const step of steps) await step(bot);
}
