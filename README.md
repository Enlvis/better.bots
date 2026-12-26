# better.bots

[![npm](https://img.shields.io/npm/v/@enlvis/better.bots)](https://www.npmjs.com/package/@enlvis/better.bots)
[![Check](https://github.com/Enlvis/better.bots/actions/workflows/ci.yml/badge.svg)](https://github.com/Enlvis/better.bots/actions/workflows/ci.yml)

A simple Discord bot library for JavaScript with full **Components V2**, written directly on the Discord API (no discord.js).

**Beta** (`0.4.0-beta.0`). Full documentation in Polish: [docs/DOKUMENTACJA.md](docs/DOKUMENTACJA.md).

## Start

```sh
npx @enlvis/better.bots
```

Creates a project, installs dependencies, asks for the bot token and starts the bot. Requires Node.js 22.12+.

```js
import { command, panel, form, start } from '@enlvis/better.bots';

command('hej', 'Cześć {name}!');

command('panel', panel()
    .title('Witaj')
    .section('Nasz serwer', './assets/logo.png')
    .button('Regulamin', 'Nie spamuj.')
    .button('Opinia', form('Opinia', { Tekst: 'long' }, 'Dzięki, {name}!')));

start();
```

## Features

- **Commands:** subcommands (`'ticket otworz'`), options with choices, ranges and autocomplete, right-click user and message commands, DM and user-install commands, cooldowns, admin-only, prefix commands.
- **Components V2:** text, headers, lists, sections with thumbnails or buttons, images, galleries, files, collapsibles, separators, spoilers, buttons, link and premium buttons, string, user, role, channel and mentionable menus, overflow menus.
- **Forms:** text, selects, file upload, radio groups, checkboxes, color picker; values become `{Field}` placeholders.
- **Messages:** send, edit, delete, DM, reactions, polls, webhooks, silent component acknowledgement.
- **Bot:** status, automatic sharding, cache, friendly events (`on('join', ...)`), automatic intents, application emojis as `:name:`.
- **Activities:** `activity('./page', { tunnel: true })` serves your web page inside Discord, can make it public and tells you what to set in the Developer Portal.
- **Ready systems (one line each):** `moderation`, `levels`, `roles`, `giveaway`, `verify`, `welcome`, `goodbye`, `when` (auto-replies), `points`, `poll`, `tickets`.
- **Extras:** JSON store, SVG graphics, auto-generated footer image.

Not supported yet: voice.

## Verification

```sh
npm run check
npm test
```

Tests run offline. Check your bot on a test server before real use.
