import {
    ActionRowBuilder,
    AttachmentBuilder,
    ButtonBuilder,
    ButtonStyle,
    ContainerBuilder,
    MediaGalleryBuilder,
    MediaGalleryItemBuilder,
    MessageFlags,
    SeparatorBuilder,
    TextDisplayBuilder,
} from 'discord.js';

/** Return options for interaction.reply(), editReply(), or channel.send(). */
export function createPanel({
    title,
    description = '',
    banner,
    footer,
    footerText = 'better.bots',
    accentColor = 0x8b5cf6,
    buttons = [],
    ephemeral = false,
} = {}) {
    if (typeof title !== 'string' || !title.trim() || title.length > 200 || /[\r\n]/u.test(title)) {
        throw new TypeError('title must be a single line of 1–200 characters.');
    }
    if (typeof description !== 'string' || typeof footerText !== 'string') {
        throw new TypeError('description and footerText must be strings.');
    }
    const heading = `## ${title}`;
    const caption = footerText ? `-# ${footerText}` : '';
    if (heading.length + description.length + caption.length > 4000) {
        throw new RangeError('Panel text must not exceed 4000 characters including Markdown prefixes.');
    }
    if (!Array.isArray(buttons) || buttons.length > 5) {
        throw new RangeError('buttons must be an array of up to five button options.');
    }
    if (!Number.isInteger(accentColor) || accentColor < 0 || accentColor > 0xffffff) {
        throw new RangeError('accentColor must be an integer from 0 to 0xffffff.');
    }

    const container = new ContainerBuilder().setAccentColor(accentColor);
    const files = [];
    const addImage = (source, name, alt) => {
        if (source === undefined) return;
        if (!Buffer.isBuffer(source) && (typeof source !== 'string' || !source || /^[a-z][a-z\d+.-]*:\/\//iu.test(source))) {
            throw new TypeError(`${name} must be a local file path or a Buffer.`);
        }
        files.push(new AttachmentBuilder(source, { name }));
        container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
            new MediaGalleryItemBuilder().setURL(`attachment://${name}`).setDescription(alt),
        ));
    };

    addImage(banner, 'banner.png', 'Panel banner');
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(heading));
    if (description) container.addTextDisplayComponents(new TextDisplayBuilder().setContent(description));

    if (buttons.length) {
        const ids = new Set();
        const row = new ActionRowBuilder();
        for (const options of buttons) {
            if (!options || typeof options !== 'object') throw new TypeError('Each button must be an options object.');
            const { label, customId, url, style = ButtonStyle.Primary } = options;
            const button = new ButtonBuilder().setLabel(label);
            if (url !== undefined) {
                if (customId !== undefined || !/^https?:\/\//iu.test(url)) {
                    throw new TypeError('Link buttons need an HTTP(S) url and no customId.');
                }
                button.setStyle(ButtonStyle.Link).setURL(url);
            } else {
                if (typeof customId !== 'string' || !customId || ids.has(customId)) {
                    throw new TypeError('Interactive buttons need unique, non-empty customId values.');
                }
                if (![ButtonStyle.Primary, ButtonStyle.Secondary, ButtonStyle.Success, ButtonStyle.Danger].includes(style)) {
                    throw new TypeError('Interactive button style must be Primary, Secondary, Success, or Danger.');
                }
                ids.add(customId);
                button.setCustomId(customId).setStyle(style);
            }
            row.addComponents(button);
        }
        container.addActionRowComponents(row);
    }

    if (footer !== undefined || caption) {
        container.addSeparatorComponents(new SeparatorBuilder().setDivider(true));
        addImage(footer, 'footer.png', 'Panel footer');
        if (caption) container.addTextDisplayComponents(new TextDisplayBuilder().setContent(caption));
    }

    // Serialize now so invalid component values fail before any Discord request.
    container.toJSON();
    return {
        components: [container],
        files,
        flags: MessageFlags.IsComponentsV2 | (ephemeral ? MessageFlags.Ephemeral : 0),
        allowedMentions: { parse: [] },
    };
}
