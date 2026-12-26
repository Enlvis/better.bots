// Pełny bot better.bots: każda funkcja użyta raz.
// .env: DISCORD_TOKEN=...  GUILD_ID=...  (opcjonalnie DISCORD_CLIENT_SECRET=... dla nazwy użytkownika na stronie)
import {
    activity, banner, command, form, global, messageCommand, on, panel, progressCard,
    start, Store, tickets, userCommand,
} from '@enlvis/better.bots';

const db = new Store('data/bot.json');
const KANAL_POWITAN = '123456789012345678'; // podmień na ID kanału

// ----- Ustawienia -----
global()
    .prefix('!')                      // działa też !hej
    .name('Mój Serwer')               // tekst w footerze
    .status('Pomagam na serwerze');   // opis pod nazwą bota

// ----- Proste komendy -----
command('hej', 'Cześć {name}!');
command('ping', 'Sprawdza bota', 'Pong!', { cooldown: 5, private: true });

// ----- Panel ze wszystkimi częściami -----
command('panel', 'Pokazuje panel', panel({ accent: 0xff8c00, lines: true })
    .image(banner({ title: 'Mój Serwer', subtitle: 'Witaj!' }), { name: 'banner.png' })
    .header('📜 ╵ MÓJ SERWER ×', 'START')
    .section(['**Kim jesteśmy?**', 'Społeczność graczy i twórców.'], './assets/logo.png')
    .list('➜', 'Szanuj innych.', 'Nie spamuj.')
    .collapse('Ile to kosztuje?', 'Wszystko jest za darmo.')
    .collapse('Jak zostać moderatorem?', 'Napisz ticket.')
    .button('Regulamin', 'Pełny regulamin: szanuj innych.', { style: 'secondary' })
    .button('Strona', 'https://example.com')
    .more({ '✏️ Zgłoś błąd': 'Dzięki, sprawdzimy.', 'Usuń dane!': 'Usunięto.' })
    .menu({
        '💰 Cennik': 'Logo: 50 zł',
        '👤 Kim jestem': 'Jesteś {name} ({userid})',
    })
    .pick('role', 'Wybrałeś role: {selected}', { max: 3 })
    .footer('© 2026 Mój Serwer'));

// ----- Formularz -----
command('opinia', 'Wyślij opinię', form('Twoja opinia', {
    'Nick': 'text',
    'Opinia': 'long',
    'Ocena': ['⭐ 5', '⭐ 4', '⭐ 3'],
    'Zrzut ekranu': 'file?',
    'Zgoda na publikację': 'checkbox',
}, 'Dzięki {Nick}! Ocena: {Ocena}, publikacja: {Zgoda na publikację}'));

// ----- Opcje, subkomendy, podpowiedzi -----
command('punkty dodaj', 'Dodaje punkty', ctx => {
    const { osoba, ile } = ctx.options;
    const suma = db.update(`punkty:${osoba.id}`, n => n + ile, 0);
    return `${osoba} ma teraz ${suma} pkt.`;
}, { options: { osoba: 'user', ile: { type: 'integer', min: 1, max: 100 } }, admin: true });

command('punkty sprawdz', 'Pokazuje punkty', ctx => {
    const suma = db.get(`punkty:${ctx.user.id}`, 0);
    return panel().title('Twoje punkty').image(progressCard({ title: ctx.user.username, value: suma, max: 1000 }), { name: 'punkty.png' });
});

command('gra', 'Wybierz grę', 'Wybrałeś: {gra}', {
    options: { gra: { type: 'string', autocomplete: ['Minecraft', 'Fortnite', 'Roblox', 'Valorant'] } },
});

// ----- Prawy przycisk myszy -----
userCommand('Przywitaj', 'Cześć {target}!');
messageCommand('Zgłoś wiadomość', 'Zgłoszenie przyjęte, dziękujemy.');

// ----- Aktywność (strona w Discordzie) -----
const graNaStronie = activity('./strona', { tunnel: true });
command('graj', 'Otwiera mini grę', panel().title('Mini gra').button('Zagraj', graNaStronie));

// ----- Tickety -----
tickets({ types: ['Pomoc', 'Zakup'] });

// ----- Zdarzenia -----
on('join', (member, bot) => bot.send(KANAL_POWITAN, 'Witaj {mention} na serwerze!', { user: member.user, ping: true }));
on('ready', (data, bot) => bot.status(`Na ${bot.guilds.size} serwerach`));
on('message', async (message, bot) => {
    if (message.content === 'ankieta') {
        await bot.poll(message.channel_id, 'Pizza czy burger?', ['🍕 Pizza', '🍔 Burger'], { hours: 1 });
    }
});

start();
