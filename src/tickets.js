import { button, modal, panel } from './components.js';
import { Intents } from './constants.js';
import { UsageError, toMessage } from './context.js';
import { declare } from './registry.js';
import { Store } from './store.js';

const VIEW = 1n << 10n;
const MEMBER = VIEW | 1n << 11n | 1n << 14n | 1n << 15n | 1n << 16n; // view, write, links, files, history
const BOT = MEMBER | 1n << 4n; // manage channel
const ADMIN = 1n << 3n;

const TEXTS = {
    title: 'Potrzebujesz pomocy?',
    description: 'Kliknij przycisk, aby otworzyć prywatny ticket.',
    open: 'Otwórz ticket',
    question: 'Opisz sprawę',
    claim: 'Przejmij',
    close: 'Zamknij',
    confirm: 'Tak, zamknij ticket',
};

/** tickets() adds the admin command /ticket, which posts the ticket panel in the current channel. */
export const tickets = options => declare(bot => {
    if (bot.platform !== 'discord') return bot.logger.info(`[${bot.platform}] tickets() works only on Discord, skipped.`);
    return setupTickets(bot, options);
});

export function setupTickets(bot, options = {}) {
    const {
        staffRole, category, logChannel,
        types = [], command = 'ticket', store = new Store('data/tickets.json'),
    } = options;
    const texts = { ...TEXTS, ...options.texts };
    if (types.length > 5) throw new TypeError('tickets: up to 5 types are allowed.');
    const labels = types.length ? types : [texts.open];
    const busy = new Set();

    // Reading message text for the transcript needs the privileged Message Content intent.
    if (logChannel) bot.intents |= Intents.GuildMessages | Intents.MessageContent;

    const isStaff = ctx => Boolean(BigInt(ctx.member?.permissions ?? 0) & ADMIN)
        || Boolean(staffRole && ctx.member?.roles?.includes(staffRole));
    const ticketOf = ctx => {
        const ticket = store.get(`ticket:${ctx.channelId}`);
        if (!ticket) throw new UsageError('Ten kanał nie jest ticketem.');
        return ticket;
    };
    const locked = async (key, action) => {
        if (busy.has(key)) throw new UsageError('Chwila, już to robię.');
        busy.add(key);
        try {
            await action();
        } finally {
            busy.delete(key);
        }
    };

    bot.command({
        name: command,
        description: 'Wysyła panel ticketów',
        admin: true,
        run: async ctx => {
            if (!isStaff(ctx) || !ctx.guildId) throw new UsageError('Tej komendy może użyć tylko administracja.');
            const view = panel().title(texts.title).text(texts.description)
                .buttons(...labels.map((label, i) => button(label, { id: `ticket:open:${i}` })));
            await ctx.defer({ ephemeral: true });
            await bot.send(ctx.channelId, view);
            await ctx.reply('Panel ticketów wysłany.');
        },
    });

    bot.component('ticket:open', ctx => ctx.showModal(modal(`ticket:form:${ctx.params[0]}`, texts.open,
        [{ id: 'problem', label: texts.question, long: true, max: 1000 }])));

    bot.component('ticket:form', ctx => locked(`${ctx.guildId}:${ctx.user.id}`, async () => {
        await ctx.defer({ ephemeral: true });
        const ownerKey = `open:${ctx.guildId}:${ctx.user.id}`;
        const existing = store.get(ownerKey);
        if (existing) {
            try {
                await bot.rest.get(`/channels/${existing}`);
                throw new UsageError(`Masz już otwarty ticket: <#${existing}>`);
            } catch (error) {
                if (error.status !== 404) throw error;
                store.delete(`ticket:${existing}`); // the channel was removed by hand
            }
        }

        const number = store.update('counter', n => n + 1, 0);
        const overwrite = (id, type, allow) => ({ id, type, allow: String(allow), deny: '0' });
        const channel = await bot.rest.post(`/guilds/${ctx.guildId}/channels`, {
            name: `ticket-${String(number).padStart(4, '0')}`,
            type: 0,
            parent_id: category,
            permission_overwrites: [
                { id: ctx.guildId, type: 0, allow: '0', deny: String(VIEW) }, // @everyone
                overwrite(ctx.user.id, 1, MEMBER),
                overwrite(bot.user.id, 1, BOT),
                ...(staffRole ? [overwrite(staffRole, 0, MEMBER)] : []),
            ],
        });
        store.set(ownerKey, channel.id);
        store.set(`ticket:${channel.id}`, { number, owner: ctx.user.id });
        try {
            const ping = staffRole ? ` <@&${staffRole}>` : '';
            const view = panel()
                .title(`Ticket #${number}: ${labels[ctx.params[0]] ?? texts.open}`)
                .text(`Od: <@${ctx.user.id}>${ping}`)
                .text(ctx.fields.problem)
                .buttons(button(texts.claim, { id: 'ticket:claim', style: 'secondary' }),
                    button(texts.close, { id: 'ticket:close', style: 'danger' }));
            const { body, files } = toMessage(view, bot.messageDefaults);
            body.allowed_mentions = { users: [ctx.user.id], roles: staffRole ? [staffRole] : [] };
            await bot.rest.post(`/channels/${channel.id}/messages`, body, files);
        } catch (error) {
            // Without the first message the ticket has no close button, so remove it.
            store.delete(ownerKey);
            store.delete(`ticket:${channel.id}`);
            await bot.rest.delete(`/channels/${channel.id}`).catch(() => {});
            throw error;
        }
        await ctx.reply(`Twój ticket: <#${channel.id}>`);
    }));

    bot.component('ticket:claim', async ctx => {
        const ticket = ticketOf(ctx);
        if (!isStaff(ctx)) throw new UsageError('Tylko obsługa może przejąć ticket.');
        if (ticket.claimedBy) throw new UsageError(`Ticket przejął już <@${ticket.claimedBy}>.`);
        store.set(`ticket:${ctx.channelId}`, { ...ticket, claimedBy: ctx.user.id });
        await ctx.reply(`Ticket przejęty przez <@${ctx.user.id}>.`);
    });

    const mayClose = ctx => {
        const ticket = ticketOf(ctx);
        if (ticket.owner !== ctx.user.id && !isStaff(ctx)) throw new UsageError('Nie możesz zamknąć tego ticketu.');
        return ticket;
    };

    bot.component('ticket:close', async ctx => {
        mayClose(ctx);
        await ctx.reply(panel().text('Na pewno zamknąć? Kanał zostanie usunięty.')
            .buttons(button(texts.confirm, { id: 'ticket:confirm', style: 'danger' })).footer(false), { ephemeral: true });
    });

    bot.component('ticket:confirm', ctx => locked(ctx.channelId, async () => {
        const ticket = mayClose(ctx);
        await ctx.defer({ ephemeral: true });
        // The log is sent first: if it fails, the channel stays.
        if (logChannel) await sendTranscript(bot, logChannel, ctx, ticket);
        await bot.rest.delete(`/channels/${ctx.channelId}`);
        store.delete(`ticket:${ctx.channelId}`);
        store.delete(`open:${ctx.guildId}:${ticket.owner}`);
    }));
}

async function sendTranscript(bot, logChannel, ctx, ticket) {
    const messages = [];
    let before = '';
    for (;;) {
        const page = await bot.rest.get(`/channels/${ctx.channelId}/messages?limit=100${before}`);
        messages.push(...page);
        if (page.length < 100) break;
        before = `&before=${page.at(-1).id}`;
    }
    const lines = messages.reverse().map(m => {
        const attachments = (m.attachments ?? []).map(a => ` [${a.url}]`).join('');
        return `[${m.timestamp}] ${m.author.username}: ${m.content ?? ''}${attachments}`;
    });
    const name = `ticket-${ticket.number}.txt`;
    const view = panel().title(`Ticket #${ticket.number} zamknięty`)
        .text(`Autor: <@${ticket.owner}>\nZamknął: <@${ctx.user.id}>`);
    const { body, files } = toMessage(view, bot.messageDefaults); // files may already hold the footer
    files.push({ name, data: Buffer.from(lines.join('\n') || 'Brak wiadomości.') });
    body.components[0].components.push({ type: 13, file: { url: `attachment://${name}` } });
    body.attachments = files.map((file, id) => ({ id, filename: file.name }));
    await bot.rest.post(`/channels/${logChannel}/messages`, body, files);
}
