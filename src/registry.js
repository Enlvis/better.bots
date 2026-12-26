// Declarations made without a bot instance; every bot applies them on start().
const steps = [];

export const declare = step => { steps.push(step); };

export const command = (...args) => { declare(bot => bot.command(...args)); };
export const userCommand = (...args) => { declare(bot => bot.userCommand(...args)); };
export const messageCommand = (...args) => { declare(bot => bot.messageCommand(...args)); };
export const component = (id, run) => { declare(bot => bot.component(id, run)); };
export const on = (event, listener) => { declare(bot => bot.on(event, listener)); };

/** global().prefix('!').name('Serwer').footer(false).status('Pomagam') */
export function global() {
    const settings = {};
    for (const key of ['prefix', 'name', 'footer', 'status']) {
        settings[key] = (...args) => {
            declare(bot => bot.global()[key](...args));
            return settings;
        };
    }
    return settings;
}

/** Loads every .js file of a directory when the bot starts. */
export const folder = path => { declare(bot => bot.load(path)); };

/** Runs the declarations this bot has not applied yet (also those added while loading a folder). */
export async function applyDeclarations(bot) {
    bot.applied ??= 0;
    while (bot.applied < steps.length) await steps[bot.applied++](bot);
}
