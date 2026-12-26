import { panel } from './components.js';
import { UsageError } from './context.js';
import { declare } from './registry.js';
import { Store } from './store.js';

/**
 * welcome('ID_KANALU', 'Witaj {mention}!') posts when someone joins.
 * The message may be a text or a panel; {name}, {mention}, {server} and {count} are filled in.
 */
export const welcome = (channelId, message) => declare(bot => memberMessage(bot, 'join', channelId, message, true));

/** goodbye('ID_KANALU', '{name} wyszedł.') posts when someone leaves. */
export const goodbye = (channelId, message) => declare(bot => memberMessage(bot, 'leave', channelId, message, false));

function memberMessage(bot, event, channelId, message, ping) {
    bot.on(event, data => {
        const guild = bot.guilds.get(data.guild_id);
        return bot.send(channelId, message, {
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
