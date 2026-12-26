// Turns a built message (Components V2 JSON) into a neutral list of blocks that
// the Telegram and Slack adapters can draw in their own way.

const STYLE = { 1: 'primary', 2: 'secondary', 3: 'success', 4: 'danger', 5: 'link', 6: 'premium' };
const SELECT = { 3: 'string', 5: 'user', 6: 'role', 7: 'mentionable', 8: 'channel' };

const emojiText = emoji => (!emoji ? '' : emoji.id ? '' : emoji.name);

function buttonItem(component) {
    return {
        label: [emojiText(component.emoji), component.label].filter(Boolean).join(' '),
        style: STYLE[component.style],
        id: component.custom_id,
        url: component.url,
        sku: component.sku_id,
        disabled: component.disabled,
    };
}

/**
 * @returns {{ accent?: number, spoiler?: boolean, blocks: object[], warnings: string[] }}
 * Block kinds: text (style header|small|normal), section, image, file, divider, buttons, select, more, collapse.
 */
export function parseMessage(body, files = []) {
    const byName = new Map(files.map(file => [file.name, file]));
    const fileOf = url => byName.get(String(url).replace(/^attachment:\/\//, ''));
    const warnings = [];
    const blocks = [];
    let accent;
    let spoiler = false;

    const walk = component => {
        switch (component.type) {
            case 17:
                accent = component.accent_color;
                spoiler = Boolean(component.spoiler);
                component.components.forEach(walk);
                break;
            case 10:
                blocks.push(...textBlocks(component.content));
                break;
            case 9: {
                const accessory = component.accessory;
                blocks.push({
                    kind: 'section',
                    text: component.components.map(child => child.content).join('\n'),
                    button: accessory?.type === 2 ? buttonItem(accessory) : undefined,
                    image: accessory?.type === 11 ? { file: fileOf(accessory.media.url), alt: accessory.description } : undefined,
                });
                break;
            }
            case 12:
                for (const item of component.items) {
                    const file = fileOf(item.media.url);
                    if (file) blocks.push({ kind: 'image', file, alt: item.description, spoiler: item.spoiler });
                }
                break;
            case 13: {
                const file = fileOf(component.file.url);
                if (file) blocks.push({ kind: 'file', file });
                break;
            }
            case 14:
                blocks.push({ kind: 'divider', line: component.divider !== false, big: component.spacing === 2 });
                break;
            case 1: {
                const buttons = [];
                for (const child of component.components) {
                    if (child.type === 2) buttons.push(buttonItem(child));
                    else if (child.type === 25) {
                        blocks.push({
                            kind: 'more',
                            items: child.groups.flatMap(group => group.components).map(item => ({
                                label: [emojiText(item.emoji), item.label].filter(Boolean).join(' '),
                                id: item.custom_id,
                                url: item.url,
                                danger: item.style === 2,
                            })),
                        });
                    } else if (SELECT[child.type]) {
                        blocks.push({
                            kind: 'select',
                            id: child.custom_id,
                            type: SELECT[child.type],
                            min: child.min_values ?? 1,
                            max: child.max_values ?? 1,
                            placeholder: child.placeholder,
                            options: (child.options ?? []).map(option => ({
                                label: [emojiText(option.emoji), option.label].filter(Boolean).join(' '),
                                value: option.value,
                            })),
                        });
                    }
                }
                if (buttons.length) blocks.push({ kind: 'buttons', items: buttons });
                break;
            }
            case 24:
                blocks.push({
                    kind: 'collapse',
                    items: component.items.map(item => ({
                        label: item.label,
                        text: item.components.filter(child => child.type === 10).map(child => child.content).join('\n'),
                    })),
                });
                break;
            default:
                warnings.push(`Component type ${component.type} is not supported here.`);
        }
    };
    (body.components ?? []).forEach(walk);
    return { accent, spoiler, blocks, warnings };
}

/** Splits a text into header, small and normal parts, so platforms can style them. */
function textBlocks(content) {
    const result = [];
    let normal = [];
    const flush = () => {
        if (normal.length) result.push({ kind: 'text', style: 'normal', text: normal.join('\n') });
        normal = [];
    };
    for (const line of content.split('\n')) {
        const header = line.match(/^#{1,3} (.*)$/);
        const small = line.match(/^-# (.*)$/);
        if (header) {
            flush();
            result.push({ kind: 'text', style: 'header', text: header[1].replace(/^`(.*)`$/, '$1') });
        } else if (small) {
            flush();
            result.push({ kind: 'text', style: 'small', text: small[1] });
        } else {
            normal.push(line);
        }
    }
    flush();
    return result;
}

const escapeHtml = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Discord markdown -> Telegram HTML. nameOf(id) returns a display name for <@id> mentions.
 */
export function toTelegramHtml(text, nameOf = id => id) {
    const kept = [];
    const keep = html => `\u0000${kept.push(html) - 1}\u0000`;
    let out = String(text)
        .replace(/\\([\\*_~`|>])/g, (_, char) => keep(escapeHtml(char)))
        .replace(/```(?:\w+\n)?([\s\S]*?)```/g, (_, code) => keep(`<pre>${escapeHtml(code)}</pre>`))
        .replace(/`([^`\n]+)`/g, (_, code) => keep(`<code>${escapeHtml(code)}</code>`))
        .replace(/<@!?(\d+)>/g, (_, id) => keep(`<a href="tg://user?id=${id}">${escapeHtml(String(nameOf(id)))}</a>`))
        .replace(/<@&\d+>|<#\d+>/g, '')
        .replace(/<a?:(\w+):\d+>/g, '')
        .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => keep(`<a href="${escapeHtml(url)}">${escapeHtml(label)}</a>`));
    out = escapeHtml(out)
        .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
        .replace(/__(.+?)__/g, '<u>$1</u>')
        .replace(/~~(.+?)~~/g, '<s>$1</s>')
        .replace(/\|\|(.+?)\|\|/g, '<tg-spoiler>$1</tg-spoiler>')
        .replace(/(^|[^\w*])\*(?!\s)(.+?)\*(?!\w)/g, '$1<i>$2</i>')
        .replace(/(^|\W)_(?!\s)(.+?)_(?!\w)/g, '$1<i>$2</i>');
    // Consecutive "> " lines become one quote.
    out = out.replace(/(?:^|\n)((?:&gt; ?.*(?:\n|$))+)/g, (match, block) => {
        const lead = match.startsWith('\n') ? '\n' : '';
        const lines = block.trimEnd().split('\n').map(line => line.replace(/^&gt; ?/, ''));
        return `${lead}<blockquote>${lines.join('\n')}</blockquote>\n`;
    }).replace(/\n$/, '');
    return out.replace(/\u0000(\d+)\u0000/g, (_, i) => kept[Number(i)]);
}

/** Discord markdown -> Slack mrkdwn. Mentions <@U123> and <#C123> work as they are. */
export function toSlackMrkdwn(text) {
    const kept = [];
    const keep = value => `\u0000${kept.push(value) - 1}\u0000`;
    let out = String(text)
        .replace(/\\([\\*_~`|>])/g, (_, char) => keep(char))
        .replace(/```(?:\w+\n)?([\s\S]*?)```/g, (_, code) => keep(`\`\`\`${code}\`\`\``))
        .replace(/`([^`\n]+)`/g, (_, code) => keep(`\`${code}\``))
        .replace(/<@&(\w+)>/g, (_, id) => keep(`<!subteam^${id}>`))
        .replace(/<(@|#)!?(\w+)>/g, (_, sign, id) => keep(`<${sign}${id}>`))
        .replace(/<a?:(\w+):\d+>/g, ':$1:')
        .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => keep(`<${url}|${label}>`));
    out = out.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/^&gt; ?/gm, '> ')
        .replace(/\*\*(.+?)\*\*/g, '\u0001$1\u0001')
        .replace(/(^|[^\w*])\*(?!\s)(.+?)\*(?!\w)/g, '$1_$2_')
        .replace(/__(.+?)__/g, '$1')
        .replace(/~~(.+?)~~/g, '~$1~')
        .replace(/\|\|(.+?)\|\|/g, '$1')
        .replace(/\u0001/g, '*');
    return out.replace(/\u0000(\d+)\u0000/g, (_, i) => kept[Number(i)]);
}

/** Plain text without markdown, e.g. for button labels and Slack headers. */
export function plain(text) {
    return String(text).replace(/\*\*|__|~~|\|\||`/g, '').replace(/<a?:(\w+):\d+>/g, '').replace(/<[@#]&?!?\d+>/g, '').trim();
}
