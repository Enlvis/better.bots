# better.bots

A small Discord bot library written directly on the Discord API (gateway and REST), without discord.js.

**Beta** (`0.2.0-beta.0`). This version breaks the 0.1 API.

Full documentation (Polish): [docs/DOKUMENTACJA.md](docs/DOKUMENTACJA.md).

## Features

- Components V2 panels in a few chained calls, plus buttons, selects and modals.
- Commands loaded from folders, registered as slash commands, optionally also usable with a prefix.
- Cooldowns, argument parsing, component routing with parameters.
- JSON store with atomic writes.
- Errors are logged and never crash the bot; users get a neutral message.
- PNG graphics generated from SVG: banner, footer, progress card, or your own SVG.

## The shortest bot

```js
import { command, panel, start } from '@enlvis/better.bots';

command('hej', 'Hello!');

command('panel', panel()
    .title('Welcome')
    .button('Say hi', 'Hi!'));

start(); // DISCORD_TOKEN from .env
```

### Placeholders

Use them in any reply text, no functions needed:

| Placeholder | Becomes |
| --- | --- |
| `{name}` | username |
| `{userid}` or `{discordid}` | user's Discord ID |

`command('hej', 'Hi {name}!')`. To mention the user write `<@{userid}>` (shown as a mention, without a ping).

## Tickets

```js
tickets();
```

An administrator runs `/ticket` in a channel. Users click the button, describe the problem and get a private channel
with claim and close buttons. One open ticket per user. Texts are in Polish by default.

```js
tickets({
    staffRole: 'ROLE_ID',      // who sees and claims tickets (administrators always can)
    category: 'CATEGORY_ID',   // where ticket channels are created
    logChannel: 'CHANNEL_ID',  // receives a transcript on close
    types: ['Pomoc', 'Zakup'], // one button per type, up to 5
    texts: { title: 'Support' },
});
```

The bot needs **Manage Channels** plus the permissions it grants in tickets (view, send, embed links, attach files, history).
With `logChannel`, the bot also enables **Message Content Intent** itself.

## Quick start

Requires Node.js 22.12+.

```sh
npm ci
cp .env.example .env   # set DISCORD_TOKEN
npm start
```

Then run `/panel` on your server. Without `GUILD_ID`, global commands are registered.
`npm start` replaces all slash commands of the application with the ones in `examples/commands`.

## Automatic footer

Every `panel()` sent by the bot ends with `assets/footer.png`. The bot creates this file itself on login: a transparent 1000x150 image with a centered `{logo} × {name}`, using its avatar and name.

```js
new Bot({ token, footer: { label: 'My server', accent: '#22c55e', directory: 'assets' } });
new Bot({ token, footer: false }); // off
panel().title('No footer here').footer(false); // footer(true) is the default
```

A `footer.png` that you add or edit yourself is used as it is. Delete it to generate a new one.

## Without `bot.`

```js
import { command, component, global, panel, button, start, env } from '@enlvis/better.bots';

global().name('My server');

command('panel', 'Shows a panel', panel()
    .title('Welcome')
    .buttons(button('Click', { id: 'hello' })));

component('hello', ctx => ctx.reply('Hi', { ephemeral: true }));

start(env('DISCORD_TOKEN')); // reads .env by itself
```

## Global settings

```js
bot.global()
    .prefix('!')        // also allows !command; '' or '/' keeps slash only (default)
    .name('My server')  // text in the footer image
    .footer(false);     // footer off everywhere
```

Slash commands are always registered automatically on start. A prefix needs the **Message Content Intent**;
the bot enables it itself on start when Discord allows it. `admin` commands work only as slash commands.

A panel can still override it with `.footer(true)`.

## Short command

```js
bot.command('panel', 'Shows a panel', panel()
    .title('Welcome')
    .text('Click the button below.')
    .buttons(button('Click', { id: 'hello' })));
```

For content that depends on the user, pass `(view, ctx) => view.title(...)` instead of `panel()`. Command options and cooldown go in a fourth argument.

## Command

```js
export default {
    name: 'hello',
    description: 'Greets you',
    cooldown: 3,
    options: [{ name: 'name', type: 'string', required: true }],
    run: ctx => ctx.reply(`Hello, ${ctx.options.name}`),
};
```

```js
import { Bot } from '@enlvis/better.bots';

const bot = new Bot({ token: process.env.DISCORD_TOKEN, prefix: '!' });
await bot.load('./commands');
await bot.start();
```

A file may also export `bot => { ... }` to add several commands and component handlers (see `examples/commands/panel.js`).

## API

| Item | Use |
| --- | --- |
| `bot.command`, `bot.component`, `bot.on`, `bot.send`, `bot.load` | Registration and sending |
| `ctx.reply`, `ctx.defer` | Slash and prefix commands |
| `ctx.edit`, `ctx.update`, `ctx.showModal` | Interactions only |
| `ctx.options`, `ctx.values`, `ctx.fields`, `ctx.params` | Input |
| `panel()` | `title`, `text`, `image`, `section`, `divider`, `footer`, `buttons`, `select`, `build` |
| `banner`, `footer`, `progressCard`, `renderSVG` | Return PNG buffers |
| `new Store(path)` | `get`, `set`, `update`, `delete`, `has`, `keys` |

## Limits of this beta

No sharding, object cache, subcommands, autocomplete, voice or permission checks yet.
`showModal` is not available for prefix commands.

## Verification

```sh
npm run check
npm test
npm run preview
```

Tests run offline with a fake gateway and REST. Check the bot on a test server before real use.
