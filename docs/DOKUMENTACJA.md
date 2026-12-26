# better.bots — dokumentacja (0.2 beta)

Biblioteka do botów Discord w JavaScript, napisana bezpośrednio na API Discorda, z wiadomościami Components V2.

## Spis treści

1. [Instalacja](#instalacja)
2. [Pierwszy bot](#pierwszy-bot)
3. [Komendy](#komendy)
4. [Panele](#panele)
5. [Przyciski, menu i formularze](#przyciski-menu-i-formularze)
6. [Pola automatyczne](#pola-automatyczne)
7. [Ustawienia globalne i footer](#ustawienia-globalne-i-footer)
8. [Tickety](#tickety)
9. [Baza danych](#baza-danych)
10. [Grafiki](#grafiki)
11. [Zaawansowane](#zaawansowane)
12. [Problemy i ograniczenia](#problemy-i-ograniczenia)

## Instalacja

Potrzebujesz Node.js 22.12 lub nowszego.

1. W Discord Developer Portal utwórz aplikację i skopiuj token z zakładki **Bot**.
2. Zaproś bota na serwer linkiem z zakresami `bot` i `applications.commands`.
3. Nadaj mu uprawnienia: widzenie kanałów, wysyłanie wiadomości, załączanie plików.
4. Wersji 0.2 nie ma jeszcze na npm, więc zainstaluj ją z folderu:

```sh
cd better.bots && npm ci && cd ..
mkdir moj-bot && cd moj-bot
npm init -y && npm pkg set type=module
npm install ../better.bots
```

5. Utwórz plik `.env` (nie udostępniaj go i dodaj do `.gitignore`):

```sh
DISCORD_TOKEN=twoj_token
GUILD_ID=id_serwera
```

`GUILD_ID` jest opcjonalne. Z nim komendy pojawiają się od razu na jednym serwerze, bez niego są globalne.

## Pierwszy bot

Najszybciej:

```sh
npx @enlvis/better.bots
```

Polecenie tworzy pliki, instaluje zależności, pyta o token (nie pokazuje go) i uruchamia bota.
Z `--no-start` tworzy same pliki.

Powstaną `src/`, `assets/`, `index.js`, `.env`, `.gitignore` i `package.json`. Istniejące pliki nie są nadpisywane.
`npx @enlvis/better.bots moj-bot` tworzy projekt w nowym folderze. Komendy dopisujesz w plikach w `src/`.
Polecenie zadziała po opublikowaniu paczki na npm.

Ręcznie:

Plik `index.js`:

```js
import { command, panel, start } from '@enlvis/better.bots';

command('hej', 'Cześć {name}!');

command('panel', panel()
    .title('Witaj')
    .button('Przywitaj się', 'Siema!'));

start();
```

Uruchom: `node index.js`, a potem wpisz `/hej` na serwerze.

Przy każdym starcie bot zastępuje komendy slash aplikacji (w wybranym zakresie) tymi z kodu.

## Komendy

Krótka forma: `command(nazwa, odpowiedź)`. Odpowiedzią może być tekst, panel albo funkcja.

```js
command('kto', ctx => `To Ty: ${ctx.user.username}`);
```

Z opisem: `command(nazwa, opis, panel, dodatki)`.

Pełna forma:

```js
command({
    name: 'powiedz',
    description: 'Powtarza tekst',
    cooldown: 5,          // sekundy, osobno dla każdego użytkownika
    admin: false,         // true: domyślnie tylko dla administratorów, tylko slash
    options: [{ name: 'tekst', type: 'string', required: true }],
    run: ctx => ctx.reply(ctx.options.tekst),
});
```

Nazwa: małe litery, cyfry, `-` i `_`, do 32 znaków. Typy opcji: `string`, `integer`, `number`, `boolean`, `user`, `channel`, `role`, `attachment` (tylko slash).

### Kontekst `ctx`

| Element | Znaczenie |
| --- | --- |
| `ctx.user`, `ctx.member`, `ctx.guildId`, `ctx.channelId` | Kto i gdzie |
| `ctx.options` | Opcje komendy |
| `ctx.reply(treść, { ephemeral: true })` | Odpowiedź (ephemeral: widzi tylko użytkownik) |
| `ctx.defer()` | Daje więcej czasu; użyj, gdy praca trwa dłużej niż 3 sekundy |
| `ctx.edit`, `ctx.update`, `ctx.showModal` | Tylko interakcje slash, przyciski i menu |
| `ctx.values`, `ctx.fields`, `ctx.params` | Wybór z menu, pola formularza, dane z id |

## Panele

`panel({ accent: 0x8b5cf6 })` tworzy wiadomość Components V2.

| Metoda | Działanie |
| --- | --- |
| `.title(tekst)` | Nagłówek |
| `.header(wiersz, ...)` | Duże nagłówki w ramkach |
| `.list(emoji, punkt, ...)` | Lista w cytacie z emoji przed każdym punktem |
| `.text(markdown)` | Tekst |
| `.image(ścieżkaLubBuffer, { name, alt })` | Obrazek lokalny |
| `.section(tekst, button(...))` | Tekst z przyciskiem obok |
| `.divider()` | Linia oddzielająca |
| `.button(napis, odpowiedź, { style })` | Przycisk z gotową odpowiedzią |
| `.buttons(button(...), ...)` | Rząd maksymalnie 5 przycisków |
| `.menu({ etykieta: odpowiedź })` | Menu wyboru z gotowymi odpowiedziami |
| `.select(id, ustawienia)` | Menu wyboru z własnym id |
| `.footer(true / false / 'podpis')` | Footer graficzny lub podpis |

Limity: 4000 znaków i 40 komponentów.

`panel({ lines: true })` sam wstawia linie między blokami. Przykład regulaminu:

```js
command('regulamin', panel({ accent: 0xff8c00, lines: true })
    .header('          📜 ╵ LION CODE ×', 'REGULAMIN')
    .list(':strzalka:', 'Bycie na **naszym serwerze** oznacza akceptację regulaminu.', 'Masz problem? Zgłoś go.')
    .button(':zwoj: ╵ Kliknij aby przeczytać regulamin', '1. Szanuj innych.', { style: 'secondary' })
    .image('./assets/regulamin.png')
    .footer(':lion: © 2026 Lion Code × Regulamin'));
```

## Przyciski, menu i formularze

Najprościej:

```js
panel().button('Regulamin', 'Nie spamuj.');
```

Menu wyboru (do 25 pozycji):

```js
command('menu', panel()
    .title('Sklep')
    .menu({
        '<:cennik:123456789012345678> Cennik': 'Logo: 50 zł',
        '<:osoba:123456789012345679> Moje ID': ctx => ctx.user.id,
    }));
```

Każda pozycja musi zaczynać się od emoji (własnego z serwera `<:nazwa:id>` albo zwykłego), inaczej bot zgłosi błąd przy starcie. Na liście wygląda to jak `emoji × nazwa`. To samo dotyczy `select` typu `string`.

Z własnym id, gdy potrzebujesz logiki:

```js
command('opinia', panel().buttons(button('Napisz', { id: 'opinia:otworz' })));

component('opinia:otworz', ctx => ctx.showModal(
    modal('opinia:wyslij', 'Opinia', [{ id: 'tekst', label: 'Twoja opinia', long: true, max: 500 }])));

component('opinia:wyslij', ctx => ctx.reply(`Dzięki: ${ctx.fields.tekst}`, { ephemeral: true }));
```

- `button(napis, { id, url, style, disabled })`, style: `primary`, `secondary`, `success`, `danger`.
- `select(id, { type, options, placeholder, min, max })`, typy: `string`, `user`, `role`, `channel`.
- `modal(id, tytuł, pola)`: 1–5 pól `{ id, label, long, required, placeholder, max }`.
- Id `sklep:kup:42` trafia do `component('sklep:kup', ...)` z `ctx.params` równym `['42']`.

Przyciski i menu z funkcją w panelach tworzonych osobno dla użytkownika dostają własne id i działają do restartu bota (maksymalnie 5000 ostatnich). Panele stałe działają także po restarcie.

## Emoji bota

Dodaj emoji w Developer Portal (Twoja aplikacja, zakładka **Emojis**). Przy starcie bot pobiera je sam i możesz pisać `:nazwa:` w tekstach, przyciskach i menu:

```js
command('sklep', panel()
    .title(':sklep: Sklep')
    .menu({ ':cennik: Cennik': 'Logo: 50 zł' }));
```

Po dodaniu nowego emoji uruchom bota ponownie. Nazwy pojawiają się w logach przy starcie.

## Pola automatyczne

| Pole | Zamienia się w |
| --- | --- |
| `{name}` | nazwa użytkownika |
| `{userid}`, `{discordid}` | ID użytkownika |

Działają w tekstach i tytułach odpowiedzi. Nie działają w napisach przycisków ani w `bot.send`. `<@{userid}>` pokazuje wzmiankę bez pingowania.

## Ustawienia globalne i footer

```js
global()
    .prefix('!')          // także !komenda; '' lub '/' to tylko slash (domyślnie)
    .name('Mój serwer')   // tekst w footerze
    .footer(true);        // footer we wszystkich panelach
```

Prefix wymaga **Message Content Intent**. Bot włącza go sam przy starcie; jeśli Discord na to nie pozwoli (duże boty wymagają weryfikacji), włącz go w Developer Portal. Argumenty komend z prefixem oddziela się spacjami, a ostatni tekst przyjmuje resztę wiadomości. Odpowiedzi na prefix są zawsze publiczne.

Footer to przezroczysty obraz 1000x150 `{logo} × {nazwa}`, zapisywany jako `assets/footer.png`. Domyślnie używa avatara i nazwy bota. Własnego lub zmienionego pliku bot nie nadpisuje; usuń go, aby wygenerować nowy. `.footer(...)` na panelu ma pierwszeństwo przed ustawieniem globalnym.

## Tickety

```js
tickets({
    staffRole: 'ID_ROLI',
    category: 'ID_KATEGORII',
    logChannel: 'ID_KANALU',
    types: ['Pomoc', 'Zakup'],
    command: 'ticket',
    texts: { title: 'Pomoc' },
});
```

Wszystko jest opcjonalne, wystarczy `tickets()`. Administrator wpisuje `/ticket`, a użytkownik klika przycisk, opisuje sprawę i dostaje prywatny kanał. Jedna osoba ma jeden otwarty ticket. Obsługa może go przejąć, a autor lub obsługa zamknąć.

- Uprawnienia bota: zarządzanie kanałami, widzenie, pisanie, historia, linki, pliki.
- `logChannel` dostaje zapis rozmowy i wymaga **Message Content Intent** (włączany automatycznie). Kanał logów powinien być prywatny.
- Klucze `texts`: `title`, `description`, `open`, `question`, `claim`, `close`, `confirm`.
- Dane leżą w `data/tickets.json`.

## Baza danych

```js
const db = new Store('data/store.json');
db.set('punkty:123', 5);
db.update('punkty:123', n => n + 1, 0);
db.get('punkty:123', 0);
db.has('punkty:123');
db.keys('punkty:');
db.delete('punkty:123');
```

Prosty zapis JSON dla jednego procesu. Uszkodzony plik zatrzymuje bota, zamiast zostać nadpisany.

## Grafiki

Funkcje zwracają PNG jako Buffer, który możesz dać do `.image()`.

```js
banner({ title: 'Sklep', subtitle: 'Witaj', image: './assets/logo.png', accent: '#8b5cf6' });
progressCard({ title: 'Cel serwera', value: 640, max: 1000 });
footer({ label: 'Mój serwer' });
renderSVG('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="50"></svg>');
```

## Zaawansowane

```js
const bot = new Bot({ token: env('DISCORD_TOKEN'), guildId, prefix: '!', footer: false, intents: Intents.GuildMembers });
await bot.load('./commands');   // każdy plik eksportuje domyślnie komendę lub funkcję bot => {}
bot.on('GUILD_MEMBER_ADD', data => console.log(data.user.username));
await bot.start();
await bot.send('ID_KANALU', panel().title('Ogłoszenie'));
```

Server Members Intent dla `Intents.GuildMembers` bot również włącza sam. Deklaracje `command`, `component`, `global` i `tickets` są wczytywane przy `start()`.

## Problemy i ograniczenia

| Objaw | Rozwiązanie |
| --- | --- |
| `Set DISCORD_TOKEN in your .env file.` | Sprawdź `.env` i uruchom bota z jego folderu |
| Kod zamknięcia 4014 | Włącz wymagany intent w Developer Portal |
| Brak komend | Sprawdź zakres `applications.commands` i `GUILD_ID` |
| `Missing Permissions` | Sprawdź rolę bota i uprawnienia kanału |

Biblioteka jest w wersji beta i przeszła tylko testy offline; przed użyciem sprawdź bota na serwerze testowym. Brakuje shardingu, cache, subkomend, autocomplete i obsługi głosu. Przyciski z `.button()` w panelach tworzonych dynamicznie mogą przestać działać po restarcie.
