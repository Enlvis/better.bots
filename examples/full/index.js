// Pełny bot better.bots, bez ani jednej funkcji.
// .env: DISCORD_TOKEN=...  GUILD_ID=...  (TELEGRAM_TOKEN, SLACK_BOT_TOKEN, SLACK_APP_TOKEN for other platforms)
// setting/platform.json chooses the platforms, e.g. { "discord": true, "telegram": true, "slack": false }
import {
    activity, command, form, giveaway, global, goodbye, levels, messageCommand, moderation, panel,
    points, poll, roles, start, tickets, userCommand, verify, welcome, when,
} from '@enlvis/better.bots';

const KANAL = '123456789012345678';  // ID kanału powitań i logów
const ROLA = '234567890123456789';   // ID roli dla zweryfikowanych

// Ustawienia
global()
    .prefix('!')
    .name('Mój Serwer')
    .status('Na {servers} serwerach');

// Komendy
command('hej', 'Cześć {name}!');
command('ping', 'Sprawdza bota', 'Pong!', { cooldown: 5, private: true });
command('gra', 'Wybierz grę', 'Wybrałeś: {gra}', { options: { gra: ['Minecraft', 'Fortnite', 'Roblox'] } });
command('ankieta', 'Pizza czy burger?', poll('Pizza czy burger?', ['🍕 Pizza', '🍔 Burger']));

// Panel
command('panel', 'Pokazuje panel', panel({ accent: 0xff8c00, lines: true })
    .header('📜 ╵ MÓJ SERWER ×', 'START')
    .section(['**Kim jesteśmy?**', 'Społeczność graczy i twórców.'], './assets/logo.png')
    .list('➜', 'Szanuj innych.', 'Nie spamuj.')
    .collapse('Ile to kosztuje?', 'Wszystko jest za darmo.')
    .collapse('Jak zostać moderatorem?', 'Napisz ticket.')
    .button('Regulamin', 'Szanuj innych i nie spamuj.', { style: 'secondary' })
    .button('Strona', 'https://example.com')
    .more({ '✏️ Zgłoś błąd': 'Dzięki, sprawdzimy.' })
    .menu({ '💰 Cennik': 'Logo: 50 zł', '👤 Kim jestem': 'Jesteś {name}' })
    .pick('role', 'Wybrałeś: {selected}', { max: 3 })
    .footer('© 2026 Mój Serwer'));

// Formularz
command('opinia', 'Wyślij opinię', form('Twoja opinia', {
    'Nick': 'text',
    'Opinia': 'long',
    'Ocena': ['⭐ 5', '⭐ 4', '⭐ 3'],
}, 'Dzięki {Nick}! Ocena: {Ocena}'));

// Prawy przycisk myszy
userCommand('Przywitaj', 'Cześć {target}!');
messageCommand('Zgłoś wiadomość', 'Zgłoszenie przyjęte.');

// Strona w Discordzie
command('graj', 'Mini gra', panel().title('Mini gra').button('Zagraj', activity('./strona', { tunnel: true })));

// Gotowe systemy
points('punkty', { goal: 1000 });
tickets({ types: ['Pomoc', 'Zakup'] });
welcome(KANAL, 'Witaj {mention} na {server}! Jest nas {count}.');
goodbye(KANAL, '{name} opuścił serwer.');
when('cześć', 'Hej {name}!');
moderation({ logChannel: KANAL });
levels({ roles: { 5: ROLA } });
roles({ '🎮 Gracz': ROLA });
giveaway();
verify(ROLA, { captcha: true });

start();
