import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { Activity } from './activity/index.js';
import { Flags } from './constants.js';

const STYLES = { primary: 1, secondary: 2, success: 3, danger: 4 };
const SELECTS = { string: 3, user: 5, role: 6, mentionable: 7, channel: 8 };
const CHANNEL_TYPES = { text: 0, voice: 2, category: 4, announcement: 5, thread: 11, stage: 13, forum: 15, media: 16 };

function need(condition, message) {
    if (!condition) throw new TypeError(message);
}
const isId = id => typeof id === 'string' && id.length >= 1 && id.length <= 100;
const hash = value => createHash('sha256').update(value).digest('hex').slice(0, 16);
const isLocal = source => Buffer.isBuffer(source) || (typeof source === 'string' && source && !source.includes('://'));
const isUrl = value => typeof value === 'string' && /^https?:\/\/\S+$/i.test(value);

/** Splits "<:name:id> Label", ":name: Label" or "(unicode emoji) Label" into the emoji and the label. */
export function splitEmoji(text) {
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

/** Every select option needs an emoji and is shown as "emoji × label". */
function selectOption(option) {
    const given = typeof option === 'string' ? { label: option } : option;
    const parsed = splitEmoji(given.label);
    const emoji = typeof given.emoji === 'string' ? splitEmoji(given.emoji).emoji : given.emoji ?? parsed.emoji;
    need(emoji, `Select option "${given.label}" needs an emoji.`);
    need(parsed.rest, `Select option "${given.label}" needs a text next to the emoji.`);
    const label = `× ${parsed.rest}`;
    need(label.length <= 100, 'A select label can have up to 98 characters.');
    const { description, default: selected } = given;
    return { label, value: given.value ?? parsed.rest, emoji, description, default: selected };
}

/** button('Label', { id | url | sku, style, disabled }). The label may start with an emoji. */
export function button(label, { id, url, sku, style = 'primary', disabled = false } = {}) {
    if (sku !== undefined) {
        need(/^\d{16,20}$/.test(String(sku)), 'A premium button needs a SKU id.');
        return { type: 2, style: 6, sku_id: String(sku), disabled };
    }
    need(typeof label === 'string' && label && label.length <= 80, 'Button label must contain 1-80 characters.');
    const { emoji, rest } = splitEmoji(label);
    const look = { label: rest || undefined, ...(emoji && { emoji }) };
    if (url !== undefined) {
        need(id === undefined && isUrl(url), 'A link button needs an HTTP(S) url and no id.');
        return { type: 2, style: 5, ...look, url, disabled };
    }
    need(isId(id), 'A button needs an id of 1-100 characters.');
    need(STYLES[style], `Unknown button style: ${style}`);
    return { type: 2, style: STYLES[style], ...look, custom_id: id, disabled };
}

/** select(id, { type: string|user|role|mentionable|channel, options, channels, min, max, placeholder }) */
export function select(id, { type = 'string', options, channels, placeholder, min = 1, max = 1, required, disabled } = {}) {
    need(isId(id), 'A select needs an id of 1-100 characters.');
    need(SELECTS[type], `Unknown select type: ${type}`);
    const menu = { type: SELECTS[type], custom_id: id, placeholder, min_values: min, max_values: max, required, disabled };
    if (type === 'string') {
        need(Array.isArray(options) && options.length >= 1 && options.length <= 25, 'A string select needs 1-25 options.');
        menu.options = options.map(selectOption);
    }
    if (channels) menu.channel_types = channelTypes(channels);
    return menu;
}

export function channelTypes(names) {
    return [].concat(names).map(name => {
        need(name in CHANNEL_TYPES, `Unknown channel type: ${name}. Use ${Object.keys(CHANNEL_TYPES).join(', ')}.`);
        return CHANNEL_TYPES[name];
    });
}

/** An answer is a text, a panel, a form, a link or a function returning one of them. */
function checkAnswer(answer, what) {
    need(['string', 'function'].includes(typeof answer) || answer instanceof Panel || answer instanceof Form || answer instanceof Activity || answer instanceof Poll,
        `${what} needs an answer: a text, a panel, a form, an activity or a function.`);
}

/** Stable text used to build ids from content, so fixed panels keep working after a restart. */
const describe = answer => {
    if (answer instanceof Panel || answer instanceof Form || answer instanceof Poll) return answer.signature();
    if (answer instanceof Activity) return `activity:${answer.folder ?? ''}`;
    return String(answer);
};

/** Chainable Components V2 message. */
export class Panel {
    #children = [];
    #files = [];
    #names = new Set();
    #autoFooter; // undefined means: use the global setting
    actions = new Map(); // handlers created by button(), menu(), more() and pick()
    adopted = false;

    constructor({ accent = 0x8b5cf6, lines = false, spoiler = false } = {}) {
        need(Number.isInteger(accent) && accent >= 0 && accent <= 0xffffff, 'accent must be a color such as 0x8b5cf6.');
        this.accent = accent;
        this.lines = lines; // true: a separator line between all blocks
        this.spoiler = spoiler;
    }

    signature() { return JSON.stringify(this.#children); }

    #add(component) {
        const previous = this.#children.at(-1)?.type;
        if (this.lines && previous && previous !== 14 && component.type !== 14) {
            this.#children.push({ type: 14, divider: true, spacing: 1 });
        }
        this.#children.push(component);
        return this;
    }

    /** Stores a local file and returns its attachment:// url. */
    #attach(source, name) {
        need(isLocal(source), 'Files must be a Buffer or a local file path (no web links).');
        let file = (name ?? (typeof source === 'string' ? basename(source) : 'image.png')).replace(/[^\w.-]/g, '_');
        while (this.#names.has(file)) file = `_${file}`;
        this.#names.add(file);
        this.#files.push({ name: file, data: Buffer.isBuffer(source) ? source : readFileSync(source) });
        return `attachment://${file}`;
    }

    #media(source, alt, spoiler, name) {
        const item = typeof source === 'object' && !Buffer.isBuffer(source) ? source : { source, alt, spoiler, name };
        return { media: { url: this.#attach(item.source, item.name) }, description: item.alt, spoiler: item.spoiler || undefined };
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

    /** One image: .image('./assets/a.png', { alt, spoiler }). */
    image(source, { name, alt, spoiler } = {}) {
        return this.#add({ type: 12, items: [this.#media(source, alt, spoiler, name)] });
    }

    /** Up to 10 images in one gallery: .gallery('./a.png', './b.png'). */
    gallery(...sources) {
        need(sources.length >= 1 && sources.length <= 10, 'A gallery takes 1-10 images.');
        return this.#add({ type: 12, items: sources.map(source => this.#media(source)) });
    }

    /** A downloadable file: .file('./regulamin.pdf'). */
    file(source, { name, spoiler } = {}) {
        return this.#add({ type: 13, file: { url: this.#attach(source, name) }, spoiler: spoiler || undefined });
    }

    /**
     * Text with something on the right: .section('Text', './logo.png') shows a thumbnail,
     * .section('Text', button(...)) a button. Up to 3 texts: .section(['A', 'B'], ...).
     */
    section(content, accessory, { alt, spoiler } = {}) {
        const texts = [].concat(content);
        need(texts.length >= 1 && texts.length <= 3, 'A section takes 1-3 texts.');
        need(accessory !== undefined, 'A section needs a thumbnail image or a button on the right.');
        const right = isLocal(accessory)
            ? { type: 11, media: { url: this.#attach(accessory) }, description: alt, spoiler: spoiler || undefined }
            : accessory;
        return this.#add({ type: 9, components: texts.map(text => ({ type: 10, content: text })), accessory: right });
    }

    /** A line between blocks. { big: true } adds more space, { line: false } only space. */
    divider({ big = false, line = true } = {}) {
        return this.#add({ type: 14, divider: line, spacing: big ? 2 : 1 });
    }

    space(big = false) { return this.divider({ big, line: false }); }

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

    /** Adds a button-like component to the last row, or starts a new row. */
    #row(component) {
        const row = this.#children.at(-1);
        const fits = row?.type === 1 && [2, 25].includes(row.components[0].type) && row.components.length < 5;
        if (fits) {
            row.components.push(component);
            return this;
        }
        return this.#add({ type: 1, components: [component] });
    }

    /**
     * A button with its answer. The answer is a text, a panel, a form, a function,
     * or a web address (then it becomes a link button).
     */
    button(label, answer, options = {}) {
        if (isUrl(answer)) return this.#row(button(label, { ...options, url: answer }));
        checkAnswer(answer, 'A button');
        const id = `auto-${hash(`${label}\n${describe(answer)}`)}`;
        this.actions.set(id, answer);
        return this.#row(button(label, { ...options, id }));
    }

    /** Your own buttons: .buttons(button('A', { id: 'a' }), ...). */
    buttons(...buttons) {
        need(buttons.length >= 1 && buttons.length <= 5, 'A row takes 1-5 buttons.');
        return this.#add({ type: 1, components: buttons });
    }

    /** A button that sells a SKU from the Developer Portal (Monetization). */
    premium(sku) { return this.#row(button(undefined, { sku })); }

    /** A select menu with answers: .menu({ ':cena: Cennik': '10 zł' }). Each label starts with an emoji. */
    menu(choices) {
        const entries = Object.entries(choices ?? {});
        need(entries.length >= 1 && entries.length <= 25, 'A menu needs 1-25 choices.');
        for (const [, answer] of entries) checkAnswer(answer, 'A menu choice');
        const id = `auto-${hash(JSON.stringify(entries.map(([label, answer]) => [label, describe(answer)])))}`;
        const fixed = entries.every(([, answer]) => typeof answer === 'string');
        const handler = ctx => entries[Number(ctx.values[0])]?.[1];
        this.actions.set(id, Object.assign(handler, { key: fixed ? id : undefined, choices: entries }));
        return this.select(id, { options: entries.map(([label], i) => ({ label, value: String(i) })) });
    }

    /**
     * A menu of users, roles, channels or both (mentionable). {selected} in the answer
     * becomes the chosen mentions: .pick('user', 'Wybrałeś {selected}', { max: 3 }).
     */
    pick(type, answer, { min = 1, max = 1, channels, placeholder } = {}) {
        need(['user', 'role', 'channel', 'mentionable'].includes(type), 'pick() takes user, role, channel or mentionable.');
        checkAnswer(answer, 'pick()');
        const id = `auto-${hash(`${type}\n${describe(answer)}\n${channels}`)}`;
        this.actions.set(id, answer);
        return this.#add({ type: 1, components: [select(id, { type, min, max, channels, placeholder })] });
    }

    /**
     * A "⋯" menu next to the buttons: .more({ ':edit: Edytuj': 'ok', ':www: Strona': 'https://...' }).
     * Up to 8 entries; a label ending with "!" is shown in red.
     */
    more(items) {
        const entries = Object.entries(items ?? {});
        need(entries.length >= 1 && entries.length <= 8, 'more() takes 1-8 entries.');
        const components = entries.map(([text, answer]) => {
            const danger = text.endsWith('!');
            const { emoji, rest } = splitEmoji(danger ? text.slice(0, -1) : text);
            need(rest && rest.length <= 80, 'A more() label must contain 1-80 characters.');
            const item = { type: 26, label: rest, ...(emoji && { emoji }) };
            if (isUrl(answer)) return { ...item, style: 3, url: answer };
            checkAnswer(answer, 'A more() entry');
            const id = `auto-${hash(`more\n${text}\n${describe(answer)}`)}`;
            this.actions.set(id, answer);
            return { ...item, style: danger ? 2 : 1, custom_id: id };
        });
        return this.#row({ type: 25, groups: [{ components }] });
    }

    /**
     * A block that opens on click: .collapse('FAQ', 'answer text') or .collapse('FAQ', panel()...).
     * Following calls join the same block (up to 10). Options: { description, open }.
     */
    collapse(label, content, { description, open = false } = {}) {
        need(typeof label === 'string' && label && label.length <= 100, 'A collapse label must contain 1-100 characters.');
        let components;
        if (content instanceof Panel) {
            const inner = content.parts();
            components = inner.children.filter(child => [1, 9, 10, 12, 13, 14].includes(child.type));
            need(components.length, 'collapse() content needs text, images, files or buttons.');
            for (const file of inner.files) {
                need(!this.#names.has(file.name), `Two files are named ${file.name}.`);
                this.#names.add(file.name);
                this.#files.push(file);
            }
            for (const [id, answer] of inner.actions) this.actions.set(id, answer);
        } else {
            need(typeof content === 'string' && content, 'collapse() needs a text or a panel.');
            components = [{ type: 10, content }];
        }
        const item = { label, description, expanded: open || undefined, components };
        const last = this.#children.at(-1);
        if (last?.type === 24 && last.items.length < 10) {
            last.items.push(item);
            return this;
        }
        return this.#add({ type: 24, items: [item] });
    }

    /** Your own select: .select('id', { options }). */
    select(id, options) { return this.#add({ type: 1, components: [select(id, options)] }); }

    /** Internal: the raw pieces, used to nest one panel inside another. */
    parts() { return { children: this.#children, files: this.#files, actions: this.actions }; }

    /** Gives a generated component a unique id, so two users never share one handler. */
    isolate(id) {
        const next = `${id}-${randomBytes(6).toString('hex')}`;
        const walk = component => {
            if (component.custom_id === id) component.custom_id = next;
            component.components?.forEach(walk);
            component.items?.forEach(walk);
            component.groups?.forEach(walk);
            if (component.accessory) walk(component.accessory);
        };
        this.#children.forEach(walk);
        this.actions.set(next, this.actions.get(id));
        this.actions.delete(id);
        return next;
    }

    build({ ephemeral = false, footerImage, footerDefault = true } = {}) {
        need(this.#children.length, 'A panel cannot be empty.');
        let length = 0;
        let count = 0;
        const ids = new Set();
        const walk = (component, counted = true) => {
            if (counted) count++;
            if (component.type === 10) length += component.content.length;
            if (component.custom_id) {
                need(!ids.has(component.custom_id), `Duplicate component id: ${component.custom_id}`);
                ids.add(component.custom_id);
            }
            component.components?.forEach(child => walk(child));
            // Collapsible items themselves do not count, their components do.
            component.items?.forEach(item => item.components && walk(item, false));
            component.groups?.forEach(group => group.components.forEach(child => walk(child)));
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
        const container = { type: 17, accent_color: this.accent, spoiler: this.spoiler || undefined, components: children };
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

/** A poll as an answer: command('ankieta', poll('Pizza czy burger?', ['🍕 Pizza', '🍔 Burger'], { hours: 24 })). */
export class Poll {
    constructor(question, answers, { hours = 24, multi = false } = {}) {
        need(typeof question === 'string' && question && question.length <= 300, 'A poll question needs 1-300 characters.');
        need(Array.isArray(answers) && answers.length >= 1 && answers.length <= 10, 'A poll takes 1-10 answers.');
        need(Number.isInteger(hours) && hours >= 1 && hours <= 768, 'A poll lasts 1-768 hours.');
        Object.assign(this, { question, answers, hours, multi });
    }

    signature() { return JSON.stringify(['poll', this.question, this.answers]); }

    /** Discord's message body. emojis resolves :name: application emojis. */
    body(emojis = new Map()) {
        return {
            poll: {
                question: { text: this.question },
                answers: this.answers.map(answer => {
                    const { emoji, rest } = splitEmoji(answer);
                    need(rest && rest.length <= 55, 'A poll answer needs 1-55 characters.');
                    const found = emoji?.pending ? emojis.get(emoji.name) : emoji;
                    need(!emoji?.pending || found, `Emoji :${emoji?.name}: is not added to this application.`);
                    return { poll_media: { text: rest, ...(found && { emoji: { id: found.id, name: found.id ? undefined : found.name } }) } };
                }),
                duration: this.hours,
                allow_multiselect: this.multi,
            },
            allowed_mentions: { parse: [] },
        };
    }
}

export const poll = (question, answers, options) => new Poll(question, answers, options);

const FIELD_TYPES = ['text', 'long', 'user', 'role', 'channel', 'mentionable', 'file', 'radio', 'checkboxes', 'checkbox', 'color', 'info'];

/**
 * Turns a short field description into a full one.
 * 'text' | 'long' | 'user' | 'file' | 'checkbox' | 'color' ... ; a trailing '?' makes it optional;
 * an array means a select; { type: 'radio' | 'checkboxes', options } a group; { type: 'info', text } plain text.
 */
function normalizeField(label, spec) {
    if (Array.isArray(spec)) return { type: 'select', label, options: spec, required: true };
    if (typeof spec === 'string') {
        const optional = spec.endsWith('?');
        const type = optional ? spec.slice(0, -1) : spec;
        need(FIELD_TYPES.includes(type), `Unknown form field "${spec}". Use ${FIELD_TYPES.join(', ')} or a list.`);
        return { type, label, required: !optional };
    }
    need(spec && typeof spec === 'object', `Field "${label}" needs a description.`);
    return { label, required: true, ...spec, type: spec.type ?? (spec.options ? 'select' : spec.long ? 'long' : 'text') };
}

function fieldComponent(field, id) {
    const { type, options, required, min, max, placeholder, value, channels, types } = field;
    const pick = list => {
        need(Array.isArray(list) && list.length >= 1 && list.length <= 10, `"${field.label}" needs 1-10 options.`);
        return list.map(option => {
            const item = typeof option === 'string' ? { label: option } : option;
            return { value: item.value ?? item.label, label: item.label, description: item.description, default: item.default };
        });
    };
    switch (type) {
        case 'text':
        case 'long':
            return { type: 4, custom_id: id, style: type === 'long' ? 2 : 1, required, min_length: min, max_length: max, placeholder, value };
        case 'select':
            return select(id, { options, required, placeholder, min: field.min ?? (required ? 1 : 0), max: field.max ?? 1 });
        case 'user':
        case 'role':
        case 'channel':
        case 'mentionable':
            return select(id, { type, channels, required, placeholder, min: min ?? (required ? 1 : 0), max: max ?? 1 });
        case 'file':
            return { type: 19, custom_id: id, required, min_values: min ?? (required ? 1 : 0), max_values: max ?? 1, file_types: types };
        case 'radio':
            need(options?.length >= 2, `"${field.label}" needs 2-10 options.`);
            return { type: 21, custom_id: id, options: pick(options), required };
        case 'checkboxes':
            return { type: 22, custom_id: id, options: pick(options), required, min_values: min, max_values: max };
        case 'checkbox':
            return { type: 23, custom_id: id, default: value };
        case 'color':
            return { type: 28, custom_id: id, required, default: value };
        default:
            throw new TypeError(`Unknown form field type: ${type}`);
    }
}

/** A pop-up form. Its answer gets the filled values as {Field label} placeholders and in ctx.fields. */
export class Form {
    constructor(title, fields, answer) {
        need(typeof title === 'string' && title && title.length <= 45, 'Form title must contain 1-45 characters.');
        const entries = Array.isArray(fields)
            ? fields.map(field => [field.label, field])
            : Object.entries(fields ?? {});
        need(entries.length >= 1 && entries.length <= 5, 'A form takes 1-5 fields.');
        this.title = title;
        this.fields = entries.map(([label, spec]) => normalizeField(label, spec));
        for (const field of this.fields) {
            if (field.type !== 'info') need(field.label && field.label.length <= 45, 'A field label must contain 1-45 characters.');
        }
        if (answer !== undefined) checkAnswer(answer, 'A form');
        this.answer = answer;
    }

    signature() { return JSON.stringify([this.title, this.fields, describe(this.answer ?? '')]); }

    /** Discord's modal payload. Field ids are f0, f1... unless a field sets its own id. */
    build(id) {
        need(isId(id), 'A form needs an id of 1-100 characters.');
        return {
            custom_id: id,
            title: this.title,
            components: this.fields.map((field, i) => (field.type === 'info'
                ? { type: 10, content: field.text ?? field.label }
                : { type: 18, label: field.label, description: field.description, component: fieldComponent(field, field.id ?? `f${i}`) })),
        };
    }

    /** Maps submitted values back to field labels. */
    read(fields) {
        const values = {};
        this.fields.forEach((field, i) => {
            if (field.type === 'info') return;
            const value = fields[field.id ?? `f${i}`];
            if (value !== undefined) values[field.label] = value;
        });
        return values;
    }
}

export const form = (title, fields, answer) => new Form(title, fields, answer);

/** modal(id, title, fields): a form handled by your own component(id, ...) handler. */
export function modal(id, title, fields) {
    return new Form(title, fields).build(id);
}
