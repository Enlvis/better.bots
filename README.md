# better.bots

[![npm](https://img.shields.io/npm/v/@enlvis/better.bots)](https://www.npmjs.com/package/@enlvis/better.bots)
[![Check](https://github.com/Enlvis/better.bots/actions/workflows/ci.yml/badge.svg)](https://github.com/Enlvis/better.bots/actions/workflows/ci.yml)

A simple bot library for JavaScript: **one code for Discord, Telegram and Slack**. Full **Components V2** on Discord, written directly on the platform APIs (no discord.js).

**Beta** (`0.5.0-beta.0`). Full documentation in Polish: [docs/DOKUMENTACJA.md](docs/DOKUMENTACJA.md).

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

## Platforms

Choose them in `setting/platform.json` (one, two or all):

```json
{ "discord": true, "telegram": true, "slack": false }
```

Tokens go to `.env`: `DISCORD_TOKEN`, `TELEGRAM_TOKEN`, `SLACK_BOT_TOKEN` + `SLACK_APP_TOKEN`. Setup steps are in the [documentation](docs/DOKUMENTACJA.md#platformy-discord-telegram-slack).

| Feature | Discord | Telegram | Slack |
| --- | --- | --- | --- |
| Commands, placeholders, cooldowns | ✅ | ✅ | ✅ |
| Subcommands (`'points add'`) | ✅ | ✅ typed | ✅ typed |
| Command options | ✅ native fields | ⚠️ typed as text | ⚠️ typed as text |
| Autocomplete | ✅ | ❌ | ❌ |
| Right-click user and message commands | ✅ | ❌ | ❌ |
| Command registration | ✅ automatic | ✅ automatic | ⚠️ via generated manifest |
| Admin-only commands | ✅ server permissions | ✅ group admins | ✅ workspace admins |
| Text, headers, lists | ✅ | ✅ | ✅ |
| Images, galleries, files | ✅ | ✅ | ✅ |
| Thumbnail next to text (`section`) | ✅ | ⚠️ sent as a photo | ✅ |
| Collapsible blocks (`collapse`) | ✅ | ✅ expandable quote | ⚠️ always open |
| Panel color | ✅ | ❌ | ✅ side line |
| Buttons and link buttons | ✅ | ✅ | ✅ |
| Menus with answers (`menu`) | ✅ | ⚠️ as buttons | ✅ |
| User and channel pickers (`pick`) | ✅ | ❌ | ✅ (no roles) |
| Overflow menu (`more`) | ✅ | ⚠️ as buttons | ✅ up to 5 |
| Premium button | ✅ | ❌ | ❌ |
| Forms (`form`) | ✅ pop-up | ⚠️ questions one by one | ✅ pop-up |
| Private (ephemeral) replies | ✅ | ⚠️ pop-up up to 200 chars | ✅ |
| `:name:` emojis | ✅ app emojis | ❌ | ✅ Slack emojis |
| Polls (`poll`) | ✅ | ✅ | ⚠️ buttons, votes in memory |
| `welcome`, `goodbye`, `when` | ✅ | ✅ | ✅ |
| Send, edit, delete, DM, react | ✅ | ✅ (DM after `/start`) | ✅ |
| Bot status | ✅ | ❌ | ❌ |
| Activities (web pages) | ✅ | ❌ | ❌ |
| Tickets, moderation, levels, roles, giveaway, verify, points | ✅ | ❌ | ❌ |

✅ works, ⚠️ works differently, ❌ not available (skipped on that platform with a log message).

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
