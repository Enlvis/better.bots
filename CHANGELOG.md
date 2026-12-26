# Changelog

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
