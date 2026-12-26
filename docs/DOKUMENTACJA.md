# better.bots — dokumentacja (0.5 beta)

Biblioteka do botów w JavaScript: jeden kod działa na Discordzie, Telegramie i Slacku. Na Discordzie z pełnym Components V2, bez discord.js.

## Spis treści

1. [Start](#start)
2. [Platformy (Discord, Telegram, Slack)](#platformy-discord-telegram-slack)
3. [Komendy](#komendy)
4. [Odpowiedzi](#odpowiedzi)
5. [Panele](#panele)
6. [Przyciski i menu](#przyciski-i-menu)
7. [Formularze](#formularze)
8. [Pola automatyczne i emoji](#pola-automatyczne-i-emoji)
9. [Wiadomości](#wiadomości)
10. [Zdarzenia](#zdarzenia)
11. [Aktywności (strony w Discordzie)](#aktywności-strony-w-discordzie)
12. [Ustawienia globalne, status i footer](#ustawienia-globalne-status-i-footer)
13. [Gotowe systemy](#gotowe-systemy)
14. [Tickety](#tickety)
15. [Baza danych i grafiki](#baza-danych-i-grafiki)
16. [Zaawansowane](#zaawansowane)
17. [Problemy i ograniczenia](#problemy-i-ograniczenia)

## Start

Potrzebujesz Node.js 22.12 lub nowszego i bota z [Discord Developer Portal](https://discord.com/developers/applications).

```sh
npx @enlvis/better.bots
```

Polecenie tworzy projekt (`src/`, `assets/`, `index.js`, `.env`), instaluje zależności, pyta o token i uruchamia bota. Zaproś bota na serwer z zakresami `bot` i `applications.commands`. Wpisz w `.env` `GUILD_ID=id_serwera`, aby komendy pojawiały się od razu.

Najmniejszy bot:

```js
import { command, start } from '@enlvis/better.bots';

command('hej', 'Cześć {name}!');

start();
```

Do istniejącego projektu (z `"type": "module"` w `package.json`): `npm install @enlvis/better.bots`.

## Platformy (Discord, Telegram, Slack)

Ten sam kod bota działa na kilku platformach naraz. Które z nich startują, wybierasz w pliku `setting/platform.json` (tworzy go `npx @enlvis/better.bots`):

```json
{
  "discord": true,
  "telegram": true,
  "slack": false
}
```

Działa też zapis `{ "platforms": ["discord", "slack"] }` albo `{ "platforms": "all" }`. Bez pliku startuje tylko Discord. Tokeny wpisujesz w `.env`:

| Platforma | Zmienne w `.env` | Skąd je wziąć |
| --- | --- | --- |
| Discord | `DISCORD_TOKEN` (opcjonalnie `GUILD_ID`) | Developer Portal, zakładka Bot |
| Telegram | `TELEGRAM_TOKEN` | Napisz do @BotFather na Telegramie: `/newbot` |
| Slack | `SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN` | Aplikacja Slack (instrukcja niżej) |

Jeśli jedna platforma nie wystartuje (np. zły token), pozostałe działają dalej.

**Telegram:** żeby bot widział zwykłe wiadomości w grupach (dla `when`), napisz do @BotFather `/setprivacy` i wybierz **Disable** albo daj botowi admina w grupie. Komendy z listy pojawiają się same.

**Slack:** przy pierwszym uruchomieniu bez tokenów bot zapisze plik `setting/slack-manifest.json` z gotową konfiguracją i komendami. Potem:

1. [api.slack.com/apps](https://api.slack.com/apps) → **Create New App** → **From a manifest** → wybierz przestrzeń roboczą → wklej zawartość pliku.
2. **Install to Workspace**, a potem skopiuj **Bot User OAuth Token** (`xoxb-...`) do `SLACK_BOT_TOKEN`.
3. **Basic Information** → **App-Level Tokens** → utwórz token z uprawnieniem `connections:write` i skopiuj go (`xapp-...`) do `SLACK_APP_TOKEN`.
4. Zaproś bota na kanały: `/invite @nazwa-bota`.

Slack nie pozwala botowi samemu dodawać komend. Gdy je zmienisz, bot zaktualizuje plik manifestu i napisze w logach, że trzeba go wkleić w **App Manifest** i ponownie zainstalować aplikację.

### Co działa gdzie

| Funkcja | Discord | Telegram | Slack |
| --- | --- | --- | --- |
| Komendy `command()`, pola `{name}`, cooldown | ✅ | ✅ | ✅ |
| Subkomendy (`'punkty dodaj'`) | ✅ | ✅ wpisywane po spacji | ✅ wpisywane po spacji |
| Opcje komend | ✅ pola do wyboru | ⚠️ wpisywane jako tekst | ⚠️ wpisywane jako tekst |
| Autouzupełnianie opcji | ✅ | ❌ | ❌ |
| Komendy pod prawym przyciskiem | ✅ | ❌ | ❌ |
| Rejestracja komend | ✅ sama | ✅ sama | ⚠️ przez plik manifestu |
| Komendy tylko dla adminów | ✅ uprawnienia serwera | ✅ admini grupy | ✅ admini przestrzeni |
| Tekst, nagłówki, listy | ✅ | ✅ | ✅ |
| Obrazy, galerie, pliki | ✅ | ✅ | ✅ |
| Miniatura obok tekstu (`section`) | ✅ | ⚠️ jako zdjęcie | ✅ |
| Rozwijane bloki (`collapse`) | ✅ | ✅ zwijany cytat | ⚠️ zawsze rozwinięte |
| Kolor panelu | ✅ | ❌ | ✅ pasek z boku |
| Przyciski i linki | ✅ | ✅ | ✅ |
| Menu z odpowiedziami (`menu`) | ✅ | ⚠️ jako przyciski | ✅ |
| Wybór osób i kanałów (`pick`) | ✅ | ❌ | ✅ (bez ról) |
| Menu „⋯” (`more`) | ✅ | ⚠️ jako przyciski | ✅ do 5 pozycji |
| Przycisk premium | ✅ | ❌ | ❌ |
| Formularze (`form`) | ✅ okienko | ⚠️ pytania po kolei w czacie | ✅ okienko |
| Odpowiedzi widoczne tylko dla użytkownika | ✅ | ⚠️ wyskakujące okienko do 200 znaków | ✅ |
| Emoji `:nazwa:` | ✅ emoji aplikacji | ❌ | ✅ emoji Slacka |
| Ankiety (`poll`) | ✅ | ✅ | ⚠️ z przycisków, głosy w pamięci |
| `welcome`, `goodbye`, `when` | ✅ | ✅ | ✅ |
| Wysyłanie, edycja, usuwanie, DM, reakcje | ✅ | ✅ (DM po `/start`) | ✅ |
| Status bota | ✅ | ❌ | ❌ |
| Aktywności (strony) | ✅ | ❌ | ❌ |
| Tickety, moderacja, poziomy, role, giveaway, weryfikacja, punkty | ✅ | ❌ | ❌ |

✅ działa, ⚠️ działa inaczej, ❌ niedostępne (bot pomija to na tej platformie i pisze o tym w logach).

`welcome` i `goodbye` z jednym ID kanału wysyłają na Discordzie na ten kanał, a na innych platformach tam, gdzie ktoś dołączył. Możesz podać kanał dla każdej platformy: `welcome({ discord: 'ID', telegram: '-100...', slack: 'C123' }, 'Witaj {name}!')`.

## Komendy

```js
command('hej', 'Cześć!');                                   // nazwa i odpowiedź
command('regulamin', 'Pokazuje regulamin', panel()...);      // nazwa, opis i odpowiedź
command('ping', 'Sprawdza bota', 'Pong!', { cooldown: 5, private: true });
```

Odpowiedzią może być tekst, panel, formularz albo funkcja `ctx => ...`, która zwraca jedno z nich.

### Subkomendy

Spacja w nazwie tworzy subkomendę, dwie spacje grupę:

```js
command('ticket otworz', 'Otwiera ticket', 'Otwarto!');
command('ticket zamknij', 'Zamyka ticket', 'Zamknięto!');
command('ustawienia kanal logi', 'Kanał logów', 'Zapisano.');
```

Komenda z subkomendami nie może działać sama (`/ticket` i `/ticket otworz` naraz to błąd).

### Opcje

```js
command('daj', 'Daje punkty', ctx => `${ctx.options.osoba} dostaje ${ctx.options.ile} pkt.`, {
    options: {
        osoba: 'user',                                   // wymagana
        ile: { type: 'integer', min: 1, max: 100 },      // liczba z zakresem
        powod: 'string?',                                // ? = opcjonalna
        kolor: ['Czerwony', 'Niebieski'],                // lista do wyboru
        gra: { type: 'string', autocomplete: ['Minecraft', 'Fortnite', 'Roblox'] },
        kanal: { type: 'channel', channels: ['text', 'voice'] },
    },
});
```

| Typ | Wartość w `ctx.options` |
| --- | --- |
| `string`, `integer`, `number`, `boolean` | tekst, liczba, tak/nie |
| `user` | użytkownik (`.id`, `.username`, `.member`); w tekście daje wzmiankę |
| `role`, `channel` | rola lub kanał; w tekście daje wzmiankę |
| `mentionable` | użytkownik albo rola |
| `attachment` | plik (`.url`, `.filename`, `.size`) — tylko slash |

- `min`/`max`: zakres liczby albo długość tekstu.
- `choices`: lista (`['A', 'B']`) albo obiekt (`{ 'Mała': 'S', 'Duża': 'L' }`). Nie łączy się z `autocomplete`.
- `autocomplete`: lista (bot sam filtruje podczas pisania) albo funkcja `(tekst, ctx) => [...]`, maksymalnie 25 podpowiedzi.
- `channels`: `text`, `voice`, `category`, `announcement`, `thread`, `stage`, `forum`, `media`.
- `description`, `names`, `descriptions`: opis i tłumaczenia, np. `names: { 'en-US': 'give' }`.

### Dodatki komendy

| Pole | Działanie |
| --- | --- |
| `cooldown: 5` | Sekundy między użyciami dla jednej osoby |
| `private: true` | Odpowiedź widzi tylko użytkownik |
| `admin: true` | Tylko administratorzy; sprawdzane też przy każdym użyciu |
| `permissions: '8192'` | Własne domyślne uprawnienia (liczba z Discorda) |
| `dm: true` | Działa też w prywatnej wiadomości z botem |
| `everywhere: true` | Instalacja na koncie użytkownika: wszędzie, także w cudzych DM |
| `nsfw: true` | Tylko na kanałach NSFW |

Domyślnie komendy działają tylko na serwerach.

### Komendy pod prawym przyciskiem

```js
userCommand('Przywitaj', 'Cześć {target}!');                       // na użytkowniku
messageCommand('Zgłoś', ctx => `Zgłoszono: ${ctx.target.content}`); // na wiadomości
```

`ctx.target` to kliknięty użytkownik albo wiadomość. Odpowiedź domyślnie widzi tylko klikający (`{ private: false }` to zmienia).

### Pełna forma

```js
command({
    name: 'powiedz',
    description: 'Powtarza tekst',
    options: { tekst: 'string' },
    run: ctx => ctx.reply(ctx.options.tekst),
});
```

## Odpowiedzi

| W `ctx` | Działanie |
| --- | --- |
| `ctx.user`, `ctx.member`, `ctx.guildId`, `ctx.channelId` | Kto i gdzie |
| `ctx.options`, `ctx.values`, `ctx.selected`, `ctx.fields`, `ctx.form`, `ctx.params`, `ctx.target` | Dane wejściowe |
| `ctx.reply(treść, { ephemeral: true })` | Odpowiedź; kolejne wywołania wysyłają następne wiadomości |
| `ctx.defer()` | „Bot myśli…”; użyj, gdy praca trwa dłużej niż 3 sekundy |
| `ctx.deferUpdate()` | Przyjmuje kliknięcie bez żadnej odpowiedzi |
| `ctx.update(treść)` | Zmienia wiadomość z klikniętym przyciskiem |
| `ctx.edit(treść)`, `ctx.deleteReply()` | Edytuje lub usuwa odpowiedź (z id: także następne wiadomości) |
| `ctx.showModal(form)` | Otwiera formularz |
| `ctx.launchActivity()` | Otwiera aktywność (lub po prostu odpowiedz `activity()`) |

Na odpowiedź masz 3 sekundy, potem token interakcji działa jeszcze 15 minut.

## Panele

`panel({ accent: 0xff8c00, lines: true, spoiler: false })` tworzy wiadomość Components V2. `lines: true` wstawia linie między blokami, a `spoiler: true` zasłania cały panel.

| Metoda | Działanie |
| --- | --- |
| `.title(tekst)` | Nagłówek |
| `.header(wiersz, ...)` | Duże nagłówki w ramkach |
| `.text(markdown)` | Tekst |
| `.list(emoji, punkt, ...)` | Lista w cytacie z emoji przed każdym punktem |
| `.image(plik, { alt, spoiler })` | Obraz |
| `.gallery(plik, plik, ...)` | Do 10 obrazów |
| `.file(plik, { name, spoiler })` | Plik do pobrania |
| `.section(tekst, './logo.png')` | Tekst z miniaturą po prawej |
| `.section(tekst, button(...))` | Tekst z przyciskiem po prawej; tekst może być listą do 3 |
| `.collapse(tytuł, tekst lub panel(), { description, open })` | Blok rozwijany po kliknięciu; kolejne łączą się (do 10) |
| `.divider({ big, line })`, `.space(big)` | Linia lub sam odstęp |
| `.button(napis, odpowiedź, { style })` | Przycisk |
| `.menu({ ... })`, `.pick(typ, odpowiedź)` | Menu wyboru |
| `.more({ ... })` | Menu „⋯” obok przycisków |
| `.premium(idSKU)` | Przycisk kupna (Monetization) |
| `.footer(true / false / 'podpis')` | Footer graficzny lub podpis |

Pliki podajesz jako ścieżkę z `assets/` albo Buffer; linków z internetu biblioteka nie pobiera. Limity Discorda: 4000 znaków tekstu i 40 komponentów.

Przykład regulaminu:

```js
command('regulamin', panel({ accent: 0xff8c00, lines: true })
    .header('          📜 ╵ LION CODE ×', 'REGULAMIN')
    .list(':strzalka:', 'Bycie na **naszym serwerze** oznacza akceptację regulaminu.', 'Masz problem? Zgłoś go.')
    .button(':zwoj: ╵ Kliknij aby przeczytać regulamin', '1. Szanuj innych.', { style: 'secondary' })
    .image('./assets/regulamin.png')
    .footer(':lion: © 2026 Lion Code × Regulamin'));
```

FAQ z rozwijanymi pytaniami:

```js
command('faq', panel()
    .title('FAQ')
    .collapse('Ile kosztuje logo?', 'Od 50 zł.')
    .collapse('Jak zamówić?', panel().text('Otwórz ticket.').button('Otwórz', 'Wkrótce!')));
```

## Przyciski i menu

Odpowiedź przycisku to tekst, panel, formularz, funkcja albo link (`https://...` robi z niego przycisk-link):

```js
panel()
    .button('Regulamin', 'Nie spamuj.')
    .button(':www: Strona', 'https://example.com')
    .button('Usuń', 'Usunięto.', { style: 'danger' });
```

Style: `primary`, `secondary`, `success`, `danger`. Napis może zaczynać się od emoji.

**Menu z pozycjami.** Każda pozycja musi mieć emoji i wyświetla się jako `emoji × nazwa`:

```js
panel().menu({
    ':cennik: Cennik': 'Logo: 50 zł',
    ':osoba: Kim jestem': 'Jesteś {name}',
});
```

**Menu osób, ról i kanałów.** `{selected}` w odpowiedzi to wybrane wzmianki:

```js
panel().pick('user', 'Wybrałeś {selected}', { max: 3 });
panel().pick('channel', 'Kanał: {selected}', { channels: ['text'] });
```

Typy: `user`, `role`, `channel`, `mentionable` (osoby i role).

**Menu „⋯”** (do 8 pozycji; `!` na końcu robi pozycję czerwoną, link otwiera stronę):

```js
panel().button('Zamów', 'OK').more({ ':edit: Edytuj': 'Edycja...', 'Usuń!': 'Usunięto.', 'Pomoc': 'https://example.com' });
```

Panele stałe działają po restarcie bota. Przyciski z funkcją w panelach tworzonych dla jednej osoby działają do restartu (ostatnie 5000).

**Własne id**, gdy potrzebujesz większej kontroli:

```js
command('sklep', panel().buttons(button('Kup', { id: 'sklep:kup:42' })));
component('sklep:kup', ctx => ctx.reply(`Kupujesz produkt ${ctx.params[0]}`)); // params: ['42']
```

Też: `button(napis, { url })`, `button(undefined, { sku })`, `select(id, { type, options, channels, min, max })`.

## Formularze

```js
command('opinia', form('Twoja opinia', {
    'Nick': 'text',
    'Opinia': 'long',
    'Ocena': ['⭐ 5', '⭐ 4', '⭐ 3'],
    'Zrzut ekranu': 'file?',
    'Zgoda na publikację': 'checkbox',
}, 'Dzięki {Nick}! Ocena: {Ocena}'));
```

Formularz może być też odpowiedzią przycisku: `.button('Napisz opinię', form(...))`. Wartości trafiają do `{Nazwa pola}` w odpowiedzi i do `ctx.form['Nazwa pola']`.

| Pole | Co to |
| --- | --- |
| `'text'`, `'long'` | Tekst w jednej linii lub dłuższy |
| `['🍕 A', '🍔 B']` | Menu wyboru (z emoji) |
| `'user'`, `'role'`, `'channel'`, `'mentionable'` | Wybór osoby, roli, kanału |
| `'file'` | Wgrywanie plików |
| `{ type: 'radio', options: ['A', 'B'] }` | Jeden z kilku |
| `{ type: 'checkboxes', options: ['A', 'B'] }` | Kilka z kilku |
| `'checkbox'` | Pojedyncze tak/nie |
| `'color'` | Wybór koloru |
| `{ type: 'info', text: '...' }` | Sam tekst w formularzu |

`?` na końcu robi pole opcjonalnym. W obiekcie możesz dodać `description`, `placeholder`, `min`, `max`, `value` (wartość domyślna), `types` (dla plików: `['image', '.pdf']`). Formularz ma tytuł do 45 znaków i do 5 pól.

## Pola automatyczne i emoji

| Pole | Zamienia się w |
| --- | --- |
| `{name}`, `{username}` | Nazwa wyświetlana i nazwa konta |
| `{userid}`, `{discordid}` | ID użytkownika |
| `{mention}` | Wzmianka (bez pingowania) |
| `{selected}` | Wybór z menu osób, ról lub kanałów |
| `{target}` | Cel komendy pod prawym przyciskiem |
| `{Nazwa pola}` | Wartość z formularza |
| `{nazwa opcji}` | Wartość opcji komendy, np. `{gra}` |
| `{server}`, `{count}` | W `welcome`/`goodbye`: nazwa serwera i liczba osób |

**Emoji bota.** Dodaj emoji w Developer Portal (Twoja aplikacja, zakładka **Emojis**). Przy starcie bot pobiera je sam i piszesz `:nazwa:` w tekstach, przyciskach, menu, reakcjach i ankietach. Nazwy pojawiają się w logach przy starcie.

## Wiadomości

```js
const message = await bot.send('ID_KANALU', panel().title('Ogłoszenie'));
await bot.edit('ID_KANALU', message.id, 'Zmieniona treść');
await bot.delete('ID_KANALU', message.id);
await bot.dm('ID_UZYTKOWNIKA', 'Cześć!');
await bot.react('ID_KANALU', message.id, '👍');
await bot.poll('ID_KANALU', 'Pizza czy burger?', ['🍕 Pizza', '🍔 Burger'], { hours: 24, multi: false });
await bot.typing('ID_KANALU');
```

`bot.send(kanał, treść, { user, ping: true })`: `user` wypełnia pola automatyczne, `ping` powiadamia wspomniane osoby.

**Webhooki** (Ustawienia kanału, Integracje):

```js
const hook = webhook('https://discord.com/api/webhooks/...');
await hook.send(panel().title('Nowa wersja!'), { name: 'Aktualizacje' });
```

Przyciski i menu działają tylko w webhookach utworzonych przez bota.

## Zdarzenia

```js
on('join', (member, bot) => bot.send('ID_KANALU', 'Witaj {mention}!', { user: member.user, ping: true }));
on('message', message => console.log(message.content));
```

| Nazwa | Kiedy |
| --- | --- |
| `ready` | Bot się połączył |
| `message`, `edit`, `delete` | Wiadomość wysłana, zmieniona, usunięta (`message` pomija boty) |
| `join`, `leave`, `member` | Ktoś dołącza, wychodzi, zmienia się (role, nick) |
| `reaction`, `unreaction` | Reakcja dodana lub usunięta |
| `voice` | Zmiana na kanale głosowym |
| `server` | Bot widzi serwer (przy starcie i po dodaniu) |
| `presence` | Zmiana statusu użytkownika |

Bot sam włącza potrzebne uprawnienia połączenia (intenty), także uprzywilejowane, jeśli Discord na to pozwala. Działa też każda surowa nazwa z Discorda, np. `on('GUILD_BAN_ADD', ...)`.

## Aktywności (strony w Discordzie)

Aktywność to Twoja strona internetowa otwierana w oknie Discorda, np. gra albo panel. Bot sam ją serwuje, wystawia do internetu i pisze w logach, co jeszcze ustawić.

```js
import { activity, command, panel, start } from '@enlvis/better.bots';

const strona = activity('./strona', { tunnel: true });   // folder z index.html

command('gra', panel()
    .title('Mini gra')
    .button('Zagraj', strona));                           // przycisk otwiera stronę

start();
```

Strona `strona/index.html` (gotowy przykład jest w `examples/activity`):

```html
<h1 id="hello">Łączenie...</h1>
<script type="module">
    import { discord } from '/better.js';
    const { user, sdk } = await discord();
    document.getElementById('hello').textContent = user ? `Cześć, ${user.username}!` : 'Cześć!';
</script>
```

**Co robi bot sam:**

- serwuje stronę (port 3000, zmienisz przez `{ port }`) i SDK Discorda,
- z `tunnel: true` wystawia stronę pod darmowym adresem `https://...trycloudflare.com` (przy pierwszym użyciu `npx` pobiera narzędzie `cloudflared`),
- zachowuje komendę startową aktywności przy rejestracji komend,
- sprawdza ustawienia aplikacji i wypisuje w logach brakujące kroki z linkami.

**Czego Discord nie pozwala ustawić tokenem** (tylko w Developer Portal, bot podaje linki):

1. **URL Mappings:** ustaw `/` na adres strony z logów.
2. **Enable Activities:** włącz.

To wszystko, strona już działa. Opcjonalnie, żeby strona znała nazwę użytkownika (`user`), skopiuj **Client Secret** z zakładki OAuth2 do `.env` jako `DISCORD_CLIENT_SECRET` i dodaj tam Redirect `https://127.0.0.1`. Bez tego `user` jest `null`.

Adres z `trycloudflare.com` zmienia się po każdym uruchomieniu bota, więc URL Mapping trzeba wtedy poprawić. Na stałe użyj własnej domeny (bez `tunnel`). `activity()` bez folderu tylko otwiera aktywność hostowaną gdzie indziej, a `discord()` zwraca też `guildId`, `channelId` i `sdk` (Embedded App SDK) do dalszych funkcji.

## Ustawienia globalne, status i footer

```js
global()
    .prefix('!')                        // także !komenda; '' lub '/' to tylko slash (domyślnie)
    .name('Mój serwer')                 // tekst w footerze
    .footer(true)                       // footer we wszystkich panelach
    .status('Pomagam na serwerze');     // opis pod nazwą bota
```

Status: `status(tekst, typ, stan)`. Typy: `custom` (domyślny), `playing`, `listening`, `watching`, `competing`, `streaming`. Stany: `online`, `idle`, `dnd`, `invisible`. W trakcie działania: `bot.status('Minecraft', 'playing')`.

**Prefix** włącza Message Content Intent automatycznie. Argumenty oddziela się spacjami, ostatni tekst przyjmuje resztę wiadomości. Działają też subkomendy (`!ticket otworz`). Komendy `admin` działają tylko jako slash.

**Footer** to przezroczysty obraz 1000x150 `{logo} × {nazwa}` w `assets/footer.png`, z avatarem i nazwą bota. Własnego pliku bot nie nadpisuje. Tekstowy `.footer('podpis')` zastępuje obraz, a `.footer(false)` na panelu go wyłącza.

## Gotowe systemy

Każdy to jedna linijka, bez funkcji. Pełny bot zbudowany tylko z takich klocków jest w `examples/full/index.js`.

```js
welcome('ID_KANALU', 'Witaj {mention} na {server}! Jest nas {count}.');   // ktoś dołącza
goodbye('ID_KANALU', '{name} opuścił serwer.');                           // ktoś wychodzi
when('cześć', 'Hej {name}!');                                             // odpowiedź na słowo w wiadomości
when('!ip', 'IP serwera: mc.example.com', { exact: true });               // tylko dokładna wiadomość
points('punkty', { goal: 1000 });                                         // /punkty dodaj, zabierz, sprawdz, ranking
command('ankieta', 'Pizza czy burger?', poll('Pizza czy burger?', ['🍕 Pizza', '🍔 Burger'], { hours: 24 }));
global().status('Na {servers} serwerach');                                // status sam się aktualizuje
```

- `welcome` i `goodbye` przyjmują też panel zamiast tekstu. Powitanie pinguje nową osobę.
- `when` działa dzięki Message Content Intent, który bot włącza sam.
- `points` zapisuje dane w `data/punkty.json`. Dodawać i zabierać mogą tylko administratorzy, a `goal` pokazuje pasek postępu. Nazwa jest dowolna, np. `points('monety')`.
- W statusie działają `{servers}` i `{members}`.

### Moderacja

```js
moderation({ logChannel: 'ID_KANALU' });
```

Dodaje `/ban`, `/kick`, `/timeout` (minuty, `0` zdejmuje wyciszenie) i `/clear` (1–100 wiadomości). Każda komenda wymaga uprawnienia Discorda: banowania, wyrzucania, wyciszania lub zarządzania wiadomościami. Bot sprawdza je przy każdym użyciu. Przed banem i wyrzuceniem wysyła osobie DM z powodem, a każdą akcję zapisuje na kanale logów. Nie da się użyć tych komend na sobie ani na bocie. `/clear` usuwa tylko wiadomości młodsze niż 14 dni, bo tak działa Discord.

### Poziomy

```js
levels({ roles: { 5: 'ID_ROLI', 10: 'ID_ROLI' } });
```

Za wiadomości osoba dostaje XP (domyślnie 15–25, raz na minutę), a po awansie bot gratuluje i nadaje role z `roles`. `/poziom sprawdz` pokazuje kartę z paskiem postępu, a `/poziom ranking` dziesiątkę najlepszych. Opcje: `xp: [min, max]`, `cooldown` (sekundy), `channel` (kanał na gratulacje), `message` (tekst z `{mention}`, `{name}`, `{level}`).

### Role do wyboru

```js
roles({ '🎮 Gracz': 'ID_ROLI', '🎨 Artysta': 'ID_ROLI' });
```

Administrator wpisuje `/role`, a bot wysyła panel z przyciskami. Kliknięcie dodaje rolę, a ponowne ją zdejmuje. Opcje: `menu: true` (menu wyboru zamiast przycisków, etykiety wtedy z emoji), `title`, `text`, `command` (inna nazwa komendy, gdy chcesz kilka paneli).

### Giveaway

```js
giveaway();
```

`/giveaway start nagroda czas zwyciezcy` (czas jak `30m`, `2h`, `1d`) wysyła panel z przyciskiem „Dołącz”, który zapisuje albo wypisuje osobę. Bot sam losuje i ogłasza zwycięzców, także po restarcie. `/giveaway reroll wiadomosc` (ID wiadomości z giveawayem) losuje ponownie. Komendy wymagają uprawnienia zarządzania serwerem.

### Weryfikacja

```js
verify('ID_ROLI', { captcha: true });
```

Administrator wpisuje `/weryfikacja`, a bot wysyła panel z przyciskiem nadającym rolę. Z `captcha: true` osoba najpierw rozwiązuje proste działanie w formularzu. Opcje: `title`, `text`, `label`, `command`.

**Uprawnienia bota:** systemy z rolami (poziomy, role, weryfikacja) potrzebują **Zarządzania rolami**, a rola bota musi być wyżej niż nadawane role. Moderacja potrzebuje uprawnień do akcji, które wykonuje. Gdy ich brakuje, użytkownik dostaje czytelny komunikat.

## Tickety

```js
tickets({
    staffRole: 'ID_ROLI',
    category: 'ID_KATEGORII',
    logChannel: 'ID_KANALU',
    types: ['Pomoc', 'Zakup'],
    texts: { title: 'Pomoc' },
});
```

Wystarczy samo `tickets()`. Administrator wpisuje `/ticket`, użytkownik klika, opisuje sprawę i dostaje prywatny kanał. Jedna osoba ma jeden otwarty ticket. Obsługa może go przejąć, a autor lub obsługa zamknąć. Przy `logChannel` zapis rozmowy trafia na kanał logów przed usunięciem ticketu. Bot potrzebuje uprawnienia **Zarządzanie kanałami**.

## Baza danych i grafiki

```js
const db = new Store('data/store.json');
db.update('punkty:123', n => n + 1, 0);
db.get('punkty:123', 0);
```

Też `set`, `has`, `keys(prefiks)`, `delete`. Jeden proces na plik. Zmiany zapisują się razem po 250 ms (i przy wyłączeniu bota), `db.flush()` zapisuje od razu, a `new Store(plik, { delay: 0 })` zapisuje przy każdej zmianie.

```js
banner({ title: 'Sklep', subtitle: 'Witaj', image: './assets/logo.png', accent: '#8b5cf6' });
progressCard({ title: 'Cel serwera', value: 640, max: 1000 });
renderSVG('<svg ...>...</svg>');
```

Zwracają PNG do `.image()`. Grafiki renderują się w kilka milisekund dzięki wbudowanej czcionce. Tekst z emoji lub nietypowym alfabetem korzysta z czcionek systemowych i trwa dłużej.

## Zaawansowane

```js
import { Bot, env, Intents } from '@enlvis/better.bots';

const bot = new Bot({ token: env('DISCORD_TOKEN'), guildId: process.env.GUILD_ID, shards: 'auto', intents: Intents.GuildModeration });
await bot.load('./src');
await bot.start();
```

- **Sharding:** `shards: 'auto'` (domyślnie) pyta Discorda o liczbę shardów i uruchamia je w dozwolonym tempie. Przy małym bocie to jeden shard.
- **Cache:** `bot.guilds`, `bot.channels` (z wątkami) i `bot.users` (ostatnie 10 000 osób).
- **Zapytania do API:** `bot.rest.get/post/put/patch/delete(ścieżka, treść)` z obsługą limitów.
- Deklaracje `activity`, `welcome`, `goodbye`, `when`, `points`, `moderation`, `levels`, `roles`, `giveaway`, `verify`, `command`, `userCommand`, `messageCommand`, `component`, `on`, `global`, `tickets` i `folder` są wczytywane przy `start()`.

## Problemy i ograniczenia

| Objaw | Rozwiązanie |
| --- | --- |
| `Set DISCORD_TOKEN in your .env file.` | Sprawdź `.env` i uruchom bota z jego folderu |
| Kod zamknięcia 4014 | Włącz wymagany intent w Developer Portal (duże boty potrzebują zgody Discorda) |
| Brak komend | Sprawdź zakres `applications.commands` i `GUILD_ID`; globalne mogą pojawić się z opóźnieniem |
| `Emoji :x: is not added` | Dodaj emoji w zakładce Emojis aplikacji i uruchom bota ponownie |
| „Ta aktywność nie jest jeszcze włączona” | Włącz Activities i ustaw URL Mapping w Developer Portal |
| „Ten przycisk już nie działa” | Panel był tworzony dla jednej osoby przed restartem; użyj komendy ponownie |

Biblioteka jest w wersji beta i przeszła testy offline (Telegram i Slack na udawanym API). Przed użyciem sprawdź bota na serwerze testowym. **Brakuje obsługi kanałów głosowych** (muzyka, nagrywanie), bo wymaga osobnego połączenia głosowego z szyfrowaniem i kodekiem Opus. Ankiety nie mogą być panelami Components V2, bo Discord na to nie pozwala.
