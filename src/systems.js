import { randomBytes, randomInt } from 'node:crypto';
import { button, modal, panel } from './components.js';
import { Intents } from './constants.js';
import { UsageError } from './context.js';
import { progressCard } from './graphics.js';
import { declare } from './registry.js';
import { Store } from './store.js';

const PERMISSION = {
    kick: String(1n << 1n),
    ban: String(1n << 2n),
    manageGuild: String(1n << 5n),
    manageMessages: String(1n << 13n),
    moderate: String(1n << 40n),
};

/** Turns Discord permission errors into a message the user understands. */
async function api(promise) {
    try {
        return await promise;
    } catch (error) {
        if (error.status === 403) throw new UsageError('Bot nie ma uprawnień albo rola tej osoby jest wyżej niż rola bota.');
        if (error.status === 404) throw new UsageError('Nie znaleziono tej osoby lub wiadomości.');
        throw error;
    }
}

/** '30s', '10m', '2h', '1d' or a number of minutes -> milliseconds. */
export function duration(text) {
    const match = String(text).trim().toLowerCase().match(/^(\d+(?:[.,]\d+)?)\s*(s|m|min|h|d)?$/);
    if (!match) throw new UsageError('Podaj czas jak 30m, 2h albo 1d.');
    const unit = { s: 1000, m: 60_000, min: 60_000, h: 3_600_000, d: 86_400_000 }[match[2] ?? 'm'];
    return Math.round(Number(match[1].replace(',', '.')) * unit);
}

const roleRoute = (guildId, userId, roleId) => `/guilds/${guildId}/members/${userId}/roles/${roleId}`;

/** Systems built on Discord servers, roles and channels run only on Discord. */
function discordOnly(bot, name) {
    if (bot.platform === 'discord') return false;
    bot.logger.info(`[${bot.platform}] ${name} works only on Discord, skipped.`);
    return true;
}

/**
 * welcome('ID_KANALU', 'Witaj {mention}!') posts when someone joins.
 * The message may be a text or a panel; {name}, {mention}, {server} and {count} are filled in.
 */
export const welcome = (channelId, message) => declare(bot => memberMessage(bot, 'join', channelId, message, true));

/** goodbye('ID_KANALU', '{name} wyszedł.') posts when someone leaves. */
export const goodbye = (channelId, message) => declare(bot => memberMessage(bot, 'leave', channelId, message, false));

/**
 * The channel may be one ID (used on Discord; elsewhere the chat where it happened)
 * or one per platform: { discord: 'ID', telegram: '-100...', slack: 'C123' }.
 */
function memberMessage(bot, event, channelId, message, ping) {
    bot.on(event, data => {
        const guild = bot.guilds.get(data.guild_id);
        const target = typeof channelId === 'object' ? channelId[bot.platform] : bot.platform === 'discord' ? channelId : data.channel_id;
        if (!target) return undefined;
        return bot.send(target, message, {
            user: data.user,
            ping,
            values: { server: guild?.name ?? '', count: String(guild?.member_count ?? '') },
        });
    });
}

/**
 * when('cześć', 'Hej {name}!') answers messages that contain the text (case does not matter).
 * { exact: true } answers only the exact message.
 */
export const when = (text, answer, { exact = false } = {}) => declare(bot => {
    const wanted = String(text).toLowerCase();
    bot.on('message', message => {
        const content = (message.content ?? '').toLowerCase();
        if (exact ? content.trim() !== wanted : !content.includes(wanted)) return;
        return bot.send(message.channel_id, answer, { user: message.author, dynamic: true });
    });
});

/**
 * points('punkty') adds /punkty dodaj, /punkty zabierz (admins), /punkty sprawdz and /punkty ranking.
 * Options: { goal: 1000 } shows a progress bar towards a goal.
 */
export const points = (name = 'punkty', { goal, store = new Store(`data/${name}.json`) } = {}) => declare(bot => {
    if (discordOnly(bot, 'points()')) return;
    const key = id => `user:${id}`;
    const change = sign => ctx => {
        const { osoba, ile } = ctx.options;
        const total = store.update(key(osoba.id), value => Math.max(0, value + sign * ile), 0);
        return `${osoba}: ${total} ${name}.`;
    };
    const amount = { osoba: 'user', ile: { type: 'integer', min: 1, max: 1_000_000 } };

    bot.command(`${name} dodaj`, `Dodaje ${name}`, change(1), { options: amount, admin: true });
    bot.command(`${name} zabierz`, `Zabiera ${name}`, change(-1), { options: amount, admin: true });
    bot.command(`${name} sprawdz`, `Pokazuje ${name}`, ctx => {
        const who = ctx.options.osoba ?? { id: ctx.user.id, toString: () => `<@${ctx.user.id}>` };
        const total = store.get(key(who.id), 0);
        const view = panel().title(`${name[0].toUpperCase()}${name.slice(1)}`).text(`${who}: **${total}**`);
        if (goal) {
            const filled = Math.round(Math.min(1, total / goal) * 20);
            view.text(`\`${'█'.repeat(filled)}${'░'.repeat(20 - filled)}\` ${total} / ${goal}`);
        }
        return view;
    }, { options: { osoba: 'user?' } });
    bot.command(`${name} ranking`, `Najlepsi w ${name}`, () => {
        const top = store.keys('user:')
            .map(id => [id.slice(5), store.get(id, 0)])
            .filter(([, value]) => value > 0)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 10);
        if (!top.length) throw new UsageError(`Nikt nie ma jeszcze ${name}.`);
        return panel().title('Ranking').text(top.map(([id, value], i) => `**${i + 1}.** <@${id}> — ${value}`).join('\n'));
    });
});

/**
 * moderation({ logChannel: 'ID' }) adds /ban, /kick, /timeout and /clear.
 * Each needs the matching Discord permission; actions are logged when logChannel is set.
 */
export const moderation = ({ logChannel } = {}) => declare(bot => {
    if (discordOnly(bot, 'moderation()')) return;
    const reasonText = reason => reason || 'brak';
    const log = (action, ctx, target, reason) => logChannel && bot.send(logChannel, panel()
        .title(action)
        .text(`Osoba: ${target}\nModerator: <@${ctx.user.id}>\nPowód: ${reasonText(reason)}`))
        .catch(error => bot.logger.warn(`Could not write the moderation log: ${error.message}`));
    const check = (ctx, target) => {
        if (!ctx.guildId) throw new UsageError('Ta komenda działa tylko na serwerze.');
        if (target.id === ctx.user.id) throw new UsageError('Nie możesz użyć tego na sobie.');
        if (target.id === bot.user?.id) throw new UsageError('Nie mogę użyć tego na sobie.');
    };
    const tell = (target, text) => bot.dm(target.id, text).catch(() => {}); // DMs may be closed
    const server = ctx => bot.guilds.get(ctx.guildId)?.name ?? 'serwerze';
    const person = { osoba: 'user', powod: { type: 'string', max: 400, required: false } };

    bot.command('ban', 'Banuje osobę', async ctx => {
        const { osoba, powod } = ctx.options;
        check(ctx, osoba);
        await tell(osoba, `Zostałeś zbanowany na ${server(ctx)}. Powód: ${reasonText(powod)}`);
        await api(bot.rest.put(`/guilds/${ctx.guildId}/bans/${osoba.id}`, { delete_message_seconds: 0 }));
        await log('Ban', ctx, osoba, powod);
        return `${osoba} został zbanowany. Powód: ${reasonText(powod)}`;
    }, { options: person, permissions: PERMISSION.ban });

    bot.command('kick', 'Wyrzuca osobę', async ctx => {
        const { osoba, powod } = ctx.options;
        check(ctx, osoba);
        await tell(osoba, `Zostałeś wyrzucony z ${server(ctx)}. Powód: ${reasonText(powod)}`);
        await api(bot.rest.delete(`/guilds/${ctx.guildId}/members/${osoba.id}`));
        await log('Wyrzucenie', ctx, osoba, powod);
        return `${osoba} został wyrzucony. Powód: ${reasonText(powod)}`;
    }, { options: person, permissions: PERMISSION.kick });

    bot.command('timeout', 'Wycisza osobę (0 minut zdejmuje wyciszenie)', async ctx => {
        const { osoba, minuty, powod } = ctx.options;
        check(ctx, osoba);
        const until = minuty ? new Date(Date.now() + minuty * 60_000).toISOString() : null;
        await api(bot.rest.patch(`/guilds/${ctx.guildId}/members/${osoba.id}`, { communication_disabled_until: until }));
        await log(minuty ? `Wyciszenie na ${minuty} min` : 'Zdjęcie wyciszenia', ctx, osoba, powod);
        return minuty ? `${osoba} jest wyciszony na ${minuty} min.` : `${osoba} nie jest już wyciszony.`;
    }, { options: { osoba: 'user', minuty: { type: 'integer', min: 0, max: 40320 }, powod: person.powod }, permissions: PERMISSION.moderate });

    bot.command('clear', 'Usuwa ostatnie wiadomości', async ctx => {
        await ctx.defer({ ephemeral: true });
        const messages = await api(bot.rest.get(`/channels/${ctx.channelId}/messages?limit=${ctx.options.ile}`));
        // Discord deletes in bulk only messages younger than 14 days.
        const limit = Date.now() - 13.9 * 86_400_000;
        const ids = messages.filter(message => Date.parse(message.timestamp) > limit).map(message => message.id);
        if (!ids.length) throw new UsageError('Nie ma wiadomości do usunięcia (starsze niż 14 dni zostają).');
        if (ids.length === 1) await api(bot.rest.delete(`/channels/${ctx.channelId}/messages/${ids[0]}`));
        else await api(bot.rest.post(`/channels/${ctx.channelId}/messages/bulk-delete`, { messages: ids }));
        await log(`Usunięto ${ids.length} wiadomości`, ctx, `<#${ctx.channelId}>`);
        return `Usunięto ${ids.length} wiadomości.`;
    }, { options: { ile: { type: 'integer', min: 1, max: 100 } }, permissions: PERMISSION.manageMessages });
});

/**
 * levels({ roles: { 5: 'ID_ROLI' } }) gives XP for messages and adds /poziom sprawdz and /poziom ranking.
 * Options: xp: [min, max], cooldown (seconds), channel (for level-up messages), message.
 */
export const levels = ({
    xp = [15, 25], cooldown = 60, roles = {}, channel,
    message = 'GG {mention}! Masz teraz poziom **{level}**.',
    store = new Store('data/poziomy.json'),
} = {}) => declare(bot => {
    if (discordOnly(bot, 'levels()')) return;
    const needed = level => 5 * level * level + 50 * level + 100; // XP from this level to the next
    const last = new Map();
    const rewards = Object.entries(roles).map(([level, role]) => [Number(level), role]);
    bot.intents |= Intents.GuildMessages;

    bot.on('MESSAGE_CREATE', async data => {
        if (!data.guild_id || data.author?.bot || data.webhook_id) return;
        const key = `${data.guild_id}:${data.author.id}`;
        const now = Date.now();
        if (now - (last.get(key) ?? 0) < cooldown * 1000) return;
        last.set(key, now);
        const user = store.get(key, { xp: 0, level: 0 });
        const before = user.level;
        user.xp += randomInt(xp[0], xp[1] + 1);
        while (user.xp >= needed(user.level)) {
            user.xp -= needed(user.level);
            user.level += 1;
        }
        store.set(key, user);
        if (user.level === before) return;
        for (const [level, role] of rewards) {
            if (level > before && level <= user.level) {
                await bot.rest.put(roleRoute(data.guild_id, data.author.id, role))
                    .catch(error => bot.logger.warn(`Could not give the level role: ${error.message}`));
            }
        }
        await bot.send(channel ?? data.channel_id, message, { user: data.author, ping: true, values: { level: String(user.level) } });
    });

    bot.command('poziom sprawdz', 'Pokazuje poziom', ctx => {
        const who = ctx.options.osoba ?? ctx.user;
        const { xp: current, level } = store.get(`${ctx.guildId}:${who.id}`, { xp: 0, level: 0 });
        const name = who.global_name ?? who.username ?? 'Użytkownik';
        return panel()
            .image(progressCard({ title: `${name} • poziom ${level}`, value: current, max: needed(level) }), { name: 'poziom.png' })
            .footer(false);
    }, { options: { osoba: 'user?' } });

    bot.command('poziom ranking', 'Najwyższe poziomy na serwerze', ctx => {
        const top = store.keys(`${ctx.guildId}:`)
            .map(key => [key.split(':')[1], store.get(key)])
            .sort((a, b) => b[1].level - a[1].level || b[1].xp - a[1].xp)
            .slice(0, 10);
        if (!top.length) throw new UsageError('Nikt nie ma jeszcze poziomu.');
        return panel().title('Ranking poziomów')
            .text(top.map(([id, user], i) => `**${i + 1}.** <@${id}> — poziom ${user.level}`).join('\n'));
    });
});

/**
 * roles({ '🎮 Gracz': 'ID_ROLI', '🎨 Artysta': 'ID_ROLI' }) adds /role (admins), which posts a panel
 * where everyone adds or removes these roles. Options: command, title, text, menu (a select instead of buttons).
 */
export const roles = (choices, { command = 'role', title = 'Wybierz role', text = 'Kliknij, aby dodać lub usunąć rolę.', menu = false } = {}) => declare(bot => {
    if (discordOnly(bot, 'roles()')) return;
    const entries = Object.entries(choices ?? {});
    if (entries.length < 1 || entries.length > 25) throw new TypeError('roles() takes 1-25 roles.');
    for (const [, role] of entries) {
        if (!/^\d{16,20}$/.test(String(role))) throw new TypeError(`roles(): "${role}" is not a role ID.`);
    }
    const allowed = new Set(entries.map(([, role]) => String(role)));
    const id = `roles-${command}`;

    const view = () => {
        const result = panel().title(title).text(text);
        if (menu) {
            return result.select(id, { options: entries.map(([label, role]) => ({ label, value: String(role) })), min: 0, max: entries.length });
        }
        for (let i = 0; i < entries.length; i += 5) {
            result.buttons(...entries.slice(i, i + 5).map(([label, role]) => button(label, { id: `${id}:${role}`, style: 'secondary' })));
        }
        return result;
    };

    bot.command(command, 'Wysyła panel z rolami do wyboru', async ctx => {
        await bot.send(ctx.channelId, view());
        return 'Panel z rolami wysłany.';
    }, { admin: true, private: true });

    bot.component(id, async ctx => {
        if (!ctx.guildId) return;
        const has = new Set(ctx.member?.roles ?? []);
        const wanted = menu ? new Set(ctx.values) : null;
        const changes = [];
        for (const role of allowed) {
            const add = menu ? wanted.has(role) && !has.has(role) : ctx.params[0] === role && !has.has(role);
            const remove = menu ? !wanted.has(role) && has.has(role) : ctx.params[0] === role && has.has(role);
            if (add) await api(bot.rest.put(roleRoute(ctx.guildId, ctx.user.id, role)));
            if (remove) await api(bot.rest.delete(roleRoute(ctx.guildId, ctx.user.id, role)));
            if (add) changes.push(`Dodano <@&${role}>`);
            if (remove) changes.push(`Usunięto <@&${role}>`);
        }
        await ctx.reply(changes.join('\n') || 'Bez zmian.', { ephemeral: true });
    });
});

/**
 * giveaway() adds /giveaway start (nagroda, czas, zwyciezcy) and /giveaway reroll for people with Manage Server.
 * People join with a button; winners are drawn and announced automatically, also after a restart.
 */
export const giveaway = ({ command = 'giveaway', store = new Store('data/giveaway.json') } = {}) => declare(bot => {
    if (discordOnly(bot, 'giveaway()')) return;
    const view = (id, data) => {
        const ended = data.done;
        const info = ended
            ? `Zwycięzcy: ${data.result?.length ? data.result.map(user => `<@${user}>`).join(', ') : 'brak uczestników'}`
            : `Koniec: <t:${Math.floor(data.end / 1000)}:R>\nZwycięzców: ${data.winners}\nUczestników: ${data.entrants.length}`;
        return panel().title(`🎉 ${data.prize}`).text(info)
            .buttons(button(ended ? 'Zakończony' : '🎉 Dołącz', { id: `${command}:join:${id}`, disabled: ended }))
            .footer(false);
    };
    const draw = (entrants, count) => {
        const pool = [...entrants];
        for (let i = pool.length - 1; i > 0; i--) {
            const j = randomInt(i + 1);
            [pool[i], pool[j]] = [pool[j], pool[i]];
        }
        return pool.slice(0, count);
    };
    const announce = (data, winners) => bot.send(data.channel, winners.length
        ? `Gratulacje ${winners.map(user => `<@${user}>`).join(', ')}! Wygrywacie **${data.prize}**.`
        : `Nikt nie dołączył do giveawayu **${data.prize}**.`, { ping: true });

    const finish = async () => {
        for (const key of store.keys('g:')) {
            const data = store.get(key);
            if (data.done) {
                if (Date.now() - data.end > 7 * 86_400_000) store.delete(key); // keep a week for rerolls
                continue;
            }
            if (data.end > Date.now()) continue;
            data.done = true;
            data.result = draw(data.entrants, data.winners);
            store.set(key, data);
            await bot.edit(data.channel, data.message, view(key.slice(2), data)).catch(() => {});
            await announce(data, data.result);
        }
    };
    bot.on('ready', () => {
        if (!bot.giveawayTimer) bot.giveawayTimer = bot.interval(finish, 10_000);
    });

    bot.command(`${command} start`, 'Rozpoczyna giveaway', async ctx => {
        const { nagroda, czas, zwyciezcy = 1 } = ctx.options;
        const ms = duration(czas);
        if (ms < 60_000 || ms > 30 * 86_400_000) throw new UsageError('Giveaway może trwać od 1 minuty do 30 dni.');
        const id = randomBytes(4).toString('hex');
        const data = { channel: ctx.channelId, prize: nagroda, end: Date.now() + ms, winners: zwyciezcy, entrants: [], done: false };
        const sent = await bot.send(ctx.channelId, view(id, data));
        store.set(`g:${id}`, { ...data, message: sent.id });
        return 'Giveaway wystartował.';
    }, {
        options: { nagroda: { type: 'string', max: 200 }, czas: { type: 'string', description: 'np. 30m, 2h, 1d' }, zwyciezcy: { type: 'integer', min: 1, max: 20, required: false } },
        permissions: PERMISSION.manageGuild,
        private: true,
    });

    bot.command(`${command} reroll`, 'Losuje nowych zwycięzców', async ctx => {
        const key = store.keys('g:').find(item => store.get(item).message === ctx.options.wiadomosc);
        const data = key && store.get(key);
        if (!data?.done) throw new UsageError('Nie znaleziono zakończonego giveawayu o tym ID wiadomości.');
        data.result = draw(data.entrants, data.winners);
        store.set(key, data);
        await bot.edit(data.channel, data.message, view(key.slice(2), data)).catch(() => {});
        await announce(data, data.result);
        return 'Wylosowano ponownie.';
    }, { options: { wiadomosc: { type: 'string', description: 'ID wiadomości z giveawayem' } }, permissions: PERMISSION.manageGuild, private: true });

    bot.component(`${command}:join`, async ctx => {
        const key = `g:${ctx.params[0]}`;
        const data = store.get(key);
        if (!data || data.done) throw new UsageError('Ten giveaway już się zakończył.');
        const joined = data.entrants.includes(ctx.user.id);
        data.entrants = joined ? data.entrants.filter(user => user !== ctx.user.id) : [...data.entrants, ctx.user.id];
        store.set(key, data);
        await ctx.update(view(ctx.params[0], data));
        await ctx.reply(joined ? 'Wypisano Cię z giveawayu.' : 'Dołączyłeś do giveawayu. Powodzenia!', { ephemeral: true });
    });
});

/**
 * verify('ID_ROLI') adds /weryfikacja (admins), which posts a panel with a button giving that role.
 * { captcha: true } asks a simple sum first.
 */
export const verify = (roleId, { command = 'weryfikacja', title = 'Weryfikacja', text = 'Kliknij przycisk, aby uzyskać dostęp do serwera.', label = 'Zweryfikuj się', captcha = false } = {}) => declare(bot => {
    if (discordOnly(bot, 'verify()')) return;
    if (!/^\d{16,20}$/.test(String(roleId))) throw new TypeError(`verify(): "${roleId}" is not a role ID.`);
    const id = `verify-${command}`;
    const pending = new Map(); // user -> expected answer

    const grant = async ctx => {
        if ((ctx.member?.roles ?? []).includes(String(roleId))) return ctx.reply('Jesteś już zweryfikowany.', { ephemeral: true });
        await api(bot.rest.put(roleRoute(ctx.guildId, ctx.user.id, roleId)));
        return ctx.reply('Zweryfikowano! Miłego pobytu.', { ephemeral: true });
    };

    bot.command(command, 'Wysyła panel weryfikacji', async ctx => {
        await bot.send(ctx.channelId, panel().title(title).text(text).buttons(button(label, { id, style: 'success' })));
        return 'Panel weryfikacji wysłany.';
    }, { admin: true, private: true });

    bot.component(id, async ctx => {
        if (!ctx.guildId) return;
        if (!captcha) return grant(ctx);
        const a = randomInt(1, 10);
        const b = randomInt(1, 10);
        pending.set(ctx.user.id, String(a + b));
        setTimeout(() => pending.delete(ctx.user.id), 300_000).unref?.();
        await ctx.showModal(modal(`${id}-check`, title, [{ id: 'answer', label: `Ile to ${a} + ${b}?`, max: 3 }]));
    });

    bot.component(`${id}-check`, async ctx => {
        const expected = pending.get(ctx.user.id);
        pending.delete(ctx.user.id);
        if (!expected || String(ctx.fields.answer ?? '').trim() !== expected) {
            throw new UsageError('Zła odpowiedź. Kliknij przycisk i spróbuj ponownie.');
        }
        return grant(ctx);
    });
});
