import { channelTypes } from './components.js';
import { OptionTypes } from './constants.js';

function need(condition, message) {
    if (!condition) throw new TypeError(message);
}

const NAME = /^[-_\p{Ll}\p{Lm}\p{Lo}\p{N}\p{sc=Deva}\p{sc=Thai}]{1,32}$/u;

/**
 * Turns the short option forms into full ones:
 * { kwota: 'number', powod: 'string?', kolor: ['Czerwony', 'Niebieski'], ile: { type: 'integer', min: 1, max: 10 } }
 * or the long form [{ name, type, required, ... }].
 */
export function normalizeOptions(options = [], command = '') {
    const list = Array.isArray(options)
        ? options.map(option => ({ required: false, ...option }))
        : Object.entries(options).map(([name, spec]) => {
            if (Array.isArray(spec)) return { name, type: 'string', choices: spec, required: true };
            if (typeof spec === 'string') {
                const optional = spec.endsWith('?');
                return { name, type: optional ? spec.slice(0, -1) : spec, required: !optional };
            }
            return { name, required: true, ...spec };
        });
    need(list.length <= 25, `${command}: a command takes up to 25 options.`);
    return list.map(option => {
        need(NAME.test(option.name ?? ''), `${command}: invalid option name "${option.name}" (lowercase, no spaces).`);
        need(OptionTypes[option.type], `${command}: unknown option type "${option.type}" (${Object.keys(OptionTypes).join(', ')}).`);
        const choices = option.choices === undefined ? undefined
            : (Array.isArray(option.choices) ? option.choices.map(choice => (typeof choice === 'object' ? choice : { name: String(choice), value: choice }))
                : Object.entries(option.choices).map(([name, value]) => ({ name, value })));
        if (choices) {
            need(choices.length >= 1 && choices.length <= 25, `${command}: "${option.name}" takes 1-25 choices.`);
            need(['string', 'integer', 'number'].includes(option.type), `${command}: choices work only with string, integer and number.`);
            need(!option.autocomplete, `${command}: "${option.name}" cannot have both choices and autocomplete.`);
        }
        return { ...option, choices, description: option.description ?? option.name };
    });
}

/** Discord's JSON for one option. */
function optionJson(option) {
    const numeric = option.type === 'integer' || option.type === 'number';
    return {
        type: OptionTypes[option.type],
        name: option.name,
        description: option.description,
        required: option.required,
        choices: option.choices,
        min_value: numeric ? option.min : undefined,
        max_value: numeric ? option.max : undefined,
        min_length: option.type === 'string' ? option.min : undefined,
        max_length: option.type === 'string' ? option.max : undefined,
        autocomplete: option.autocomplete ? true : undefined,
        channel_types: option.channels ? channelTypes(option.channels) : undefined,
        name_localizations: option.names,
        description_localizations: option.descriptions,
    };
}

const sortRequired = options => [...options].sort((a, b) => Number(!!b.required) - Number(!!a.required));

/** Where a command may be used: everywhere (also user installs and DMs), dm (server + bot DM), or only servers. */
function placement(command) {
    if (command.everywhere) return { integration_types: [0, 1], contexts: [0, 1, 2] };
    if (command.dm) return { contexts: [0, 1] };
    return { contexts: [0] };
}

/** Builds the full list for PUT /applications/:id/commands. */
export function commandsJson(commands) {
    const top = new Map();
    for (const command of commands) {
        if (command.kind === 'user' || command.kind === 'message') {
            top.set(`${command.kind}:${command.name}`, {
                type: command.kind === 'user' ? 2 : 3,
                name: command.name,
                default_member_permissions: command.admin ? '8' : command.permissions,
                nsfw: command.nsfw,
                name_localizations: command.names,
                ...placement(command),
            });
            continue;
        }
        const [root, group, leaf] = command.name.split(' ');
        const base = top.get(root) ?? {
            type: 1,
            name: root,
            description: root,
            options: [],
            ...placement(command),
        };
        top.set(root, base);
        if (!group) {
            need(!base.parent, `/${root} has subcommands, so it cannot run by itself.`);
            base.runnable = true;
            Object.assign(base, {
                description: command.description,
                options: sortRequired(command.options).map(optionJson),
                default_member_permissions: command.admin ? '8' : command.permissions,
                nsfw: command.nsfw,
                name_localizations: command.names,
                description_localizations: command.descriptions,
            });
            continue;
        }
        need(!base.runnable, `/${root} runs by itself, so it cannot have subcommands.`);
        base.parent = true;
        // The root takes the widest placement and admin only if every subcommand is admin.
        base.everywhereFlag ||= !!command.everywhere;
        base.dmFlag ||= !!command.dm;
        Object.assign(base, placement({ everywhere: base.everywhereFlag, dm: base.dmFlag }));
        base.allAdmin = (base.allAdmin ?? true) && !!command.admin;
        const sub = {
            type: 1,
            name: leaf ?? group,
            description: command.description,
            options: sortRequired(command.options).map(optionJson),
            name_localizations: command.names,
            description_localizations: command.descriptions,
        };
        if (!leaf) {
            need(!base.options.some(option => option.name === group), `/${root} ${group} is defined twice.`);
            base.options.push(sub);
        } else {
            let holder = base.options.find(option => option.name === group);
            if (!holder) {
                holder = { type: 2, name: group, description: group, options: [] };
                base.options.push(holder);
            }
            need(holder.type === 2, `/${root} ${group} is both a subcommand and a group.`);
            holder.options.push(sub);
        }
        need(base.options.length <= 25, `/${root} takes up to 25 subcommands.`);
    }
    return [...top.values()].map(({ runnable, parent, allAdmin, everywhereFlag, dmFlag, ...json }) => ({
        ...json,
        ...(parent && allAdmin && { default_member_permissions: '8' }),
    }));
}

/** Validates a command definition and fills in defaults. */
export function normalizeCommand(command) {
    need(command && typeof command === 'object', 'A command needs a definition.');
    const { name, run } = command;
    need(typeof run === 'function', `${name}: run must be a function.`);
    if (command.kind === 'user' || command.kind === 'message') {
        need(typeof name === 'string' && name.length >= 1 && name.length <= 32, `Right-click command "${name}" needs 1-32 characters.`);
        return { ...command, options: [] };
    }
    const parts = String(name ?? '').trim().split(/\s+/);
    need(parts.length <= 3 && parts.every(part => NAME.test(part)),
        `Invalid command name "${name}": lowercase letters, digits, - and _, up to 3 words (command group subcommand).`);
    const description = command.description ?? parts.at(-1);
    need(description.length >= 1 && description.length <= 100, `${name}: description must contain 1-100 characters.`);
    return { ...command, name: parts.join(' '), description, options: normalizeOptions(command.options, name) };
}
