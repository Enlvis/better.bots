import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { Flags } from './constants.js';

const STYLES = { primary: 1, secondary: 2, success: 3, danger: 4 };
const SELECTS = { string: 3, user: 5, role: 6, channel: 8 };

function need(condition, message) {
    if (!condition) throw new TypeError(message);
}
const isId = id => typeof id === 'string' && id.length >= 1 && id.length <= 100;

export function button(label, { id, url, style = 'primary', disabled = false } = {}) {
    need(typeof label === 'string' && label && label.length <= 80, 'Button label must contain 1-80 characters.');
    if (url !== undefined) {
        need(id === undefined && /^https?:\/\//i.test(url), 'A link button needs an HTTP(S) url and no id.');
        return { type: 2, style: 5, label, url, disabled };
    }
    need(isId(id), 'A button needs an id of 1-100 characters.');
    need(STYLES[style], `Unknown button style: ${style}`);
    const { emoji, rest } = splitEmoji(label);
    return { type: 2, style: STYLES[style], label: rest || undefined, ...(emoji && { emoji }), custom_id: id, disabled };
}

/** Splits "<:name:id> Label" or "(unicode emoji) Label" into the emoji and the label. */
function splitEmoji(text) {
    const value = String(text).trim();
    const custom = value.match(/^<(a?):(\w{2,32}):(\d{16,20})>/);
    if (custom) {
        return { emoji: { id: custom[3], name: custom[2], animated: custom[1] === 'a' }, rest: value.slice(custom[0].length).trim() };
    }
    // ":name:" is an emoji added to the application; its id is filled in when the message is sent.
    const short = value.match(/^:(\w{2,32}):/);
    if (short) return { emoji: { name: short[1], pending: true }, rest: value.slice(short[0].length).trim() };
    const [first] = new Intl.Segmenter().segment(value);
    if (first && /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(first.segment)) {
        return { emoji: { name: first.segment }, rest: value.slice(first.segment.length).trim() };
    }
    return { emoji: null, rest: value };
}

/** Every option needs an emoji and is shown as "emoji × label". */
function selectOption(option) {
    const given = typeof option === 'string' ? { label: option } : option;
    const parsed = splitEmoji(given.label);
    const emoji = typeof given.emoji === 'string' ? splitEmoji(given.emoji).emoji : given.emoji ?? parsed.emoji;
    need(emoji, `Select option "${given.label}" needs an emoji.`);
    need(parsed.rest, `Select option "${given.label}" needs a text next to the emoji.`);
    const label = `× ${parsed.rest}`;
    need(label.length <= 100, 'A select label can have up to 98 characters.');
    return { ...given, label, value: given.value ?? parsed.rest, emoji };
}

export function select(id, { type = 'string', options, placeholder, min = 1, max = 1 } = {}) {
    need(isId(id), 'A select needs an id of 1-100 characters.');
    need(SELECTS[type], `Unknown select type: ${type}`);
    const menu = { type: SELECTS[type], custom_id: id, placeholder, min_values: min, max_values: max };
    if (type === 'string') {
        need(Array.isArray(options) && options.length >= 1 && options.length <= 25, 'A string select needs 1-25 options.');
        menu.options = options.map(selectOption);
    }
    return menu;
}

/** Chainable Components V2 message. */
export class Panel {
    #children = [];
    #files = [];
    #names = new Set();
    #autoFooter; // undefined means: use the global setting
    actions = new Map(); // handlers of .button() and .menu()
    adopted = false;

    constructor({ accent = 0x8b5cf6, lines = false } = {}) {
        this.accent = accent;
        this.lines = lines; // true: a separator line between all blocks
    }

    #add(component) {
        const previous = this.#children.at(-1)?.type;
        if (this.lines && previous && previous !== 14 && component.type !== 14) {
            this.#children.push({ type: 14, divider: true, spacing: 1 });
        }
        this.#children.push(component);
        return this;
    }

    title(value) { return this.text(`## ${value}`); }

    text(content) {
        need(typeof content === 'string' && content, 'Text must be a non-empty string.');
        return this.#add({ type: 10, content });
    }

    /** Big boxed headings, one per argument. Only standard emoji are shown inside a box. */
    header(...rows) {
        return this.text(rows.map(row => `## \`${row}\``).join('\n'));
    }

    /** A quoted list with the same emoji in front of every item. */
    list(emoji, ...items) {
        return this.text(items.map(item => `> ${emoji} ${item}`).join('\n'));
    }

    /** source is a Buffer or a local file path. */
    image(source, { name, alt = 'Image' } = {}) {
        need(Buffer.isBuffer(source) || (typeof source === 'string' && source && !source.includes('://')),
            'Image must be a Buffer or a local file path.');
        let file = name ?? (typeof source === 'string' ? basename(source) : 'image.png');
        file = file.replace(/[^\w.-]/g, '_');
        while (this.#names.has(file)) file = `_${file}`;
        this.#names.add(file);
        this.#files.push({ name: file, data: Buffer.isBuffer(source) ? source : readFileSync(source) });
        return this.#add({ type: 12, items: [{ media: { url: `attachment://${file}` }, description: alt }] });
    }

    /** Text with a button on the right side. */
    section(content, accessory) {
        return this.#add({ type: 9, components: [{ type: 10, content }], accessory });
    }

    divider() { return this.#add({ type: 14, divider: true, spacing: 1 }); }

    /** true/false turns the automatic footer image on or off; a string replaces it with a small caption. */
    footer(value = true) {
        if (typeof value === 'boolean') {
            this.#autoFooter = value;
            return this;
        }
        this.#autoFooter = false; // a text footer replaces the image one
        if (this.#children.at(-1)?.type !== 14) this.divider();
        return this.text(`-# ${value}`);
    }

    /** A button with its answer: .button('Hi', 'Hello!') or .button('Hi', ctx => ...). */
    button(label, answer, options = {}) {
        need(typeof answer === 'string' || typeof answer === 'function' || answer instanceof Panel,
            'A button needs an answer: a text, a panel or a function.');
        // The id depends on the content, so old buttons keep working after a restart.
        const source = answer instanceof Panel ? JSON.stringify(answer.#children) : String(answer);
        const id = `auto-${createHash('sha256').update(`${label}\n${source}`).digest('hex').slice(0, 16)}`;
        this.actions.set(id, answer);
        const created = button(label, { ...options, id });
        const row = this.#children.at(-1);
        if (row?.type === 1 && row.components[0].type === 2 && row.components.length < 5) {
            row.components.push(created);
            return this;
        }
        return this.#add({ type: 1, components: [created] });
    }

    /** A select menu with answers: .menu({ '<:price:ID> Prices': '10 zl' }). Each key starts with an emoji. */
    menu(choices) {
        const entries = Object.entries(choices ?? {});
        need(entries.length >= 1 && entries.length <= 25, 'A menu needs 1-25 choices.');
        for (const [label, answer] of entries) {
            need(['string', 'function'].includes(typeof answer) || answer instanceof Panel,
                'A menu choice needs an answer: a text, a panel or a function.');
        }
        const source = entries.map(([label, answer]) =>
            [label, answer instanceof Panel ? JSON.stringify(answer.#children) : String(answer)]);
        const id = `auto-${createHash('sha256').update(JSON.stringify(source)).digest('hex').slice(0, 16)}`;
        const fixed = entries.every(([, answer]) => typeof answer === 'string');
        // The handler returns the chosen answer and the bot sends it.
        const handler = ctx => {
            const answer = entries[Number(ctx.values[0])]?.[1];
            return typeof answer === 'function' ? answer(ctx) : answer;
        };
        this.actions.set(id, Object.assign(handler, { key: fixed ? id : undefined, choices: entries }));
        return this.select(id, { options: entries.map(([label], i) => ({ label, value: String(i) })) });
    }

    /** Gives a generated component a unique id, so two users never share one handler. */
    isolate(id) {
        const next = `${id}-${randomBytes(6).toString('hex')}`;
        const walk = component => {
            if (component.custom_id === id) component.custom_id = next;
            component.components?.forEach(walk);
            if (component.accessory) walk(component.accessory);
        };
        this.#children.forEach(walk);
        this.actions.set(next, this.actions.get(id));
        this.actions.delete(id);
        return next;
    }

    buttons(...buttons) {
        need(buttons.length >= 1 && buttons.length <= 5, 'A row takes 1-5 buttons.');
        return this.#add({ type: 1, components: buttons });
    }

    select(id, options) { return this.#add({ type: 1, components: [select(id, options)] }); }

    build({ ephemeral = false, footerImage, footerDefault = true } = {}) {
        need(this.#children.length, 'A panel cannot be empty.');
        let length = 0;
        let count = 0;
        const ids = new Set();
        const walk = component => {
            count++;
            if (component.type === 10) length += component.content.length;
            if (component.custom_id) {
                need(!ids.has(component.custom_id), `Duplicate component id: ${component.custom_id}`);
                ids.add(component.custom_id);
            }
            component.components?.forEach(walk);
            if (component.accessory) walk(component.accessory);
        };
        const children = [...this.#children];
        const files = [...this.#files];
        if (footerImage && (this.#autoFooter ?? footerDefault)) {
            let name = 'footer.png';
            while (this.#names.has(name)) name = `_${name}`;
            files.push({ name, data: readFileSync(footerImage) });
            children.push({ type: 12, items: [{ media: { url: `attachment://${name}` }, description: 'Footer' }] });
        }
        const container = { type: 17, accent_color: this.accent, components: children };
        walk(container);
        need(length <= 4000, 'Panel text must not exceed 4000 characters.');
        need(count <= 40, 'A panel cannot exceed 40 components.');
        return {
            components: [container],
            files,
            flags: Flags.ComponentsV2 | (ephemeral ? Flags.Ephemeral : 0),
            allowed_mentions: { parse: [] },
        };
    }
}

export const panel = options => new Panel(options);

export function modal(id, title, fields) {
    need(isId(id), 'A modal needs an id of 1-100 characters.');
    need(typeof title === 'string' && title && title.length <= 45, 'Modal title must contain 1-45 characters.');
    need(Array.isArray(fields) && fields.length >= 1 && fields.length <= 5, 'A modal takes 1-5 fields.');
    return {
        custom_id: id,
        title,
        components: fields.map(({ id: fieldId, label, long = false, required = true, placeholder, max }) => ({
            type: 18,
            label,
            component: { type: 4, custom_id: fieldId, style: long ? 2 : 1, required, placeholder, max_length: max },
        })),
    };
}
