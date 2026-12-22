# better.bots

A JavaScript library for Discord bots with **Components V2**, generated PNG banners, and image footers. Includes a minimal bot entry point, without built-in commands.

**Beta:** GitHub release `0.1-beta`, package version `0.1.0-beta.0`. The API may change. The npm package is `@better.bots/better.bots`; prereleases use the `beta` tag.

## Features

- V2 panels with text, images, buttons, and an automatic footer caption.
- PNG banners (1200×400) and footers (1200×128) with optional local artwork.
- Minimal Discord client starter: add your own commands and interaction handlers.
- Offline artwork generation and tests without a Discord token.

## Start your bot

Requires **Node.js 22.12+**, npm, and your own Discord application. Graphics use the native `@napi-rs/canvas` package and require a platform it supports.

```sh
git clone https://github.com/Enlvis/better.bots.git
cd better.bots
npm ci
```

Copy `.env.example` to `.env`:

```powershell
# Windows PowerShell
Copy-Item .env.example .env
```

```sh
# macOS / Linux
cp .env.example .env
```

Set your token in `.env`:

```dotenv
DISCORD_TOKEN=your_bot_token
```

1. Create an application and bot in the [Discord Developer Portal](https://discord.com/developers/applications). Copy the token from **Bot** into `.env`.
2. Under **Installation** / **OAuth2 URL Generator**, create a server installation link with the `bot` scope. Include `applications.commands` if you add your own slash commands.
3. For image panels, grant **View Channels**, **Send Messages**, and **Attach Files**. Threads also require **Send Messages in Threads**. Install your bot on your server.
4. Start the client:

```sh
npm start
```

The starter logs in and prints the bot's username. It does not register commands or post messages. Add your own handlers in `examples/bot.js`. Only the `Guilds` intent is enabled; **Message Content Intent is not required** for interaction-based bots.

Keep your token in `.env`, which Git ignores. Never commit or share it. Reset it in the Developer Portal if it leaks.

## Generate artwork without Discord

```sh
npm run preview
```

Open `generated/banner.png` and `generated/footer.png`. No token is needed. This script uses default artwork; call the library with `image` to use your own image. Re-running it replaces the previous output.

## Use in another bot

Install the beta from your bot directory:

```sh
npm install @better.bots/better.bots@beta
```

For local development, you can instead install a checkout with `npm install ../better.bots`.

Use JavaScript ESM (`"type": "module"` in your bot's `package.json`). Inside your own existing interaction handler:

```js
import { createBanner, createFooter, createPanel } from '@better.bots/better.bots';

const banner = await createBanner({
    title: 'My server',
    subtitle: 'Welcome to the community',
    image: './assets/logo.png', // Optional local image
    outputPath: './generated/welcome.png', // Optional file output
});
const footer = await createFooter({
    text: 'My bot • Community support',
    image: './assets/logo.png',
});

await interaction.reply(createPanel({
    title: 'Welcome!',
    description: 'Everything you need in one panel.',
    banner,
    footer,
    footerText: 'Powered by better.bots',
    buttons: [
        { label: 'Source code', url: 'https://github.com/Enlvis/better.bots' },
    ],
}));
```

The snippets assume an existing `interaction` from your application; they are not standalone commands. For interactive buttons, pass `{ label: 'Help', customId: 'yourbot:help' }` and handle that ID in your own `InteractionCreate` listener. The library does not register command or button handlers.

Generate reusable artwork once at startup. For slower rendering, acknowledge the interaction first:

```js
import { MessageFlags } from 'discord.js';

await interaction.deferReply({ flags: MessageFlags.Ephemeral });
const banner = await createBanner({ title: 'Your banner' });
await interaction.editReply(createPanel({ title: 'Ready', banner }));
```

Set privacy when deferring, not during editing. Use `channel.send(createPanel(...))` with `ephemeral: false` to post to a channel.

## API

### `createBanner(options) → Promise<Buffer>`

| Option | Description |
| --- | --- |
| `title` | Required, 1–120 characters. |
| `subtitle` | Optional, up to 200 characters. |
| `image` | Local image path or Buffer. Remote URLs are not fetched. |
| `accentColor` | Hex color, default `#8b5cf6`. |
| `outputPath` | Optional PNG destination. Creates directories and replaces existing output. |

Artwork is cropped into the right side. Text shrinks to fit; exceptionally long text may be shortened with an ellipsis. Fonts and supported characters depend on your system. Relative file paths resolve from your working directory. PNG, JPEG, and WebP are supported inputs. For Windows paths, prefer `C:/images/logo.png`.

### `createFooter(options?) → Promise<Buffer>`

Accepts `text` (1–200 characters, default `Made with better.bots`), `image`, `accentColor`, and `outputPath`. Other options work as above. Without artwork, it draws the letter B in a circle. Pass the returned Buffer as `footer` in `createPanel()` to attach the image automatically.

### `createPanel(options) → Object`

| Option | Description |
| --- | --- |
| `title` | Required single-line title, up to 200 characters. |
| `description` | Markdown text, default empty. |
| `banner`, `footer` | Optional PNG buffers or local PNG paths. |
| `footerText` | Default `better.bots`; empty string hides the text caption. |
| `accentColor` | Integer color, default `0x8b5cf6`. |
| `buttons` | Up to 5 entries: `{ label, customId, style? }` or `{ label, url }`. |
| `ephemeral` | Private interaction response when true; default false. |

Button styles: `ButtonStyle.Primary`, `Secondary`, `Success`, or `Danger` from `discord.js`. URL buttons use Link automatically. Custom IDs must be unique within a panel. Total text including Markdown prefixes is limited to 4000 characters.

The result includes `components`, `files`, `flags`, and `allowedMentions`. Images use reserved attachment names `banner.png` and `footer.png`, referenced by galleries. Mention notifications are disabled by default. Components are validated before sending.

**V2 messages cannot include ordinary `content` or `embeds`.** The library sets `IsComponentsV2` and renders the footer inside the container. Do not add these fields to its output, and keep the V2 flag when editing. See the [Discord reference](https://docs.discord.com/developers/components/reference) and [discord.js guide](https://discordjs.guide/legacy/popular-topics/display-components).

## Files

- `src/`: library exports, graphics, and panels.
- `examples/bot.js`: minimal Discord client, without commands.
- `examples/config.js`: token configuration.
- `examples/generate-assets.js`: offline PNG generation.
- `test/`: offline tests.
- `generated/`: generated artwork, ignored by Git.

## Verification

```sh
npm run check
npm test
npm run preview
```

Tests cover V2 payloads, attachment references, flags, buttons, validation, PNG dimensions, cropping, and file output. They do not connect to Discord. Verify your own handlers and rendering on a test server before deployment.

For `Missing Permissions`, inspect channel overrides and the bot role. If startup reports a missing token, check `.env` and run from the project root.
