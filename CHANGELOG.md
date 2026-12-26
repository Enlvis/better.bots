# Changelog

## 0.5.0-beta.0

- Telegram and Slack: the same commands, panels, buttons, menus, forms, polls, `welcome`, `goodbye` and `when` work there.
  Telegram uses long polling (forms are asked step by step); Slack uses Socket Mode (real pop-up forms, ephemeral replies).
- `setting/platform.json` chooses one, two or all platforms; `start()` reads it and the tokens from `.env`.
- Slack: the app manifest with all commands is written to `setting/slack-manifest.json`, also before the tokens exist.
- Discord-only systems (tickets, moderation, levels, roles, giveaway, verify, points, activities) are skipped elsewhere.
- `start()` without a token returns `{ discord, telegram, slack }`; `start(token)` still returns one Discord bot.

## 0.4.0-beta.0

- Ready systems: `moderation()` (/ban, /kick, /timeout, /clear with logs), `levels()` (XP, cards, role rewards, ranking),
  `roles()` (self-assign panel), `giveaway()` (automatic draw, reroll, survives restarts), `verify()` (optional captcha).
- Commands with `permissions` are checked at run time, like `admin`.
- Fixed: a rate-limited route no longer delays the result of the request that used the last slot.
- Fixed: a ticket channel is removed when its first message cannot be sent.
- `bot.interval(fn, ms)` runs code regularly and stops with the bot.
- Faster: graphics use a bundled DejaVu Sans font instead of scanning system fonts (banner 238 → 14 ms, footer 179 → 5 ms,
  level card 64 → 6 ms) and repeated pictures are cached; text with emoji still uses system fonts.
- Faster start: setup requests run in parallel and the application is fetched once; commands register while the footer is made.
- `Store` saves changes together after 250 ms (and on exit) instead of writing the whole file on every change; `flush()` saves now.

## 0.3.0-beta.0

- Commands: subcommands and groups (`'ticket otworz'`), short option form, choices, min/max, autocomplete,
  channel types, mentionable, right-click user and message commands, `dm`, `everywhere`, `nsfw`, translations.
- Options of type user, role, channel and attachment are full objects that print as mentions.
- Option values work as placeholders: `{gra}`.
- Components V2: thumbnails, galleries, files, collapsibles, big separators, spoilers, overflow menu (`more`),
  premium buttons, user/role/channel/mentionable menus (`pick`), link buttons from URLs.
- Forms (`form()`): selects, file upload, radio, checkboxes, checkbox, color picker, text; values as placeholders.
- Activities: `activity('./folder', { tunnel: true })` serves a page (bundled Embedded App SDK), can open a quick tunnel,
  checks the Developer Portal setup and prints the missing steps; sign-in is optional (with DISCORD_CLIENT_SECRET).
  Bulk command updates keep the Activity Entry Point command.
- Ready systems without functions: `welcome`, `goodbye`, `when`, `points`, `poll()` as an answer, `{servers}`/`{members}` in the status.
- Replies: `deferUpdate`, `deleteReply`, follow-up edits, autocomplete, `launchActivity`.
- Messages: `bot.edit`, `delete`, `dm`, `react`, `poll`, `typing`, `webhook()`.
- Bot: `status()`, automatic sharding, cache, friendly events with automatic intents, Presence Intent.
- Admin commands are also checked at run time. User-facing errors are in Polish.
- Breaking: `bot.gateway` is replaced by `bot.gateways`; option values of entity types are objects.

## 0.2.0-beta.2

- Added `panel().menu()`, `.header()`, `.list()` and `panel({ lines: true })`.
- A text `.footer()` now replaces the image footer.
- Application emojis are loaded on start and usable as `:name:`.
- Breaking: string select options require an emoji and are shown as `× label`.
- Fixed: function buttons in per-user panels could use another user's data.

## 0.2.0-beta.1

- Fixed `npx` on Windows: the command is now `better-bots`.

## 0.2-beta

- Breaking: discord.js removed; own gateway and REST client.
- Breaking: `createBanner`, `createFooter`, `createPanel` replaced by `banner`, `footer`, `panel()`.
- Command loader, slash and prefix commands, cooldowns, component routing, modals.
- Automatic `assets/footer.png`, attached to every panel.
- Short form `bot.command(name, description, panel())`.
- `bot.global().name().footer()` settings.
- Standalone `command()`, `component()` and `global()`.
- `start(env('DISCORD_TOKEN'))`.
- Shortest form: `command(name, answer)`, `.button(label, answer)`, `start()`.
- Placeholders `{name}`, `{userid}`, `{discordid}`.
- Ticket system: `tickets()`.
- `global().prefix()`; admin commands are refused over prefix.
- Privileged intents are enabled automatically when needed.
- `npx better.bots` project generator and `folder()`; package renamed to `@enlvis/better.bots`.
- JSON store, error handling, SVG-based graphics and progress card.

## 0.1-beta

First beta release (`package.json`: `0.1.0-beta.0`).

- Components V2 panels with text, galleries, buttons, and footers.
- PNG banners (1200×400) and footers (1200×128) generated from local artwork.
- Minimal bot starter without built-in commands.
- Environment configuration, offline image generation, and English documentation.
- Offline tests and a CI workflow.

Requires Node.js 22.12+. npm package: `@better.bots/better.bots` with the `beta` dist-tag. Live Discord verification requires your own bot token and test server.
