#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const args = process.argv.slice(2);
const createOnly = args.includes('--no-start');
const target = resolve(args.find(arg => !arg.startsWith('-')) ?? '.');
// BETTER_BOTS_SPEC installs the library from another source, e.g. a local .tgz file.
const spec = process.env.BETTER_BOTS_SPEC || `^${version}`;

const files = {
    'index.js': `import { folder, start } from '@enlvis/better.bots';

folder('./src'); // every .js file in src is loaded
start();         // DISCORD_TOKEN from .env
`,
    'src/komendy.js': `import { command, panel } from '@enlvis/better.bots';

command('hej', 'Cześć {name}!');

command('panel', panel()
    .title('Witaj')
    .button('Przywitaj się', 'Siema!'));
`,
    '.env': `DISCORD_TOKEN=
# Opcjonalnie: ID serwera, wtedy komendy pojawiają się od razu
GUILD_ID=

# Telegram: token od @BotFather (gdy "telegram": true w setting/platform.json)
TELEGRAM_TOKEN=

# Slack: Bot Token (xoxb-...) i App-Level Token (xapp-...) (gdy "slack": true)
SLACK_BOT_TOKEN=
SLACK_APP_TOKEN=
`,
    'setting/platform.json': `{
  "discord": true,
  "telegram": false,
  "slack": false
}
`,
    '.gitignore': `node_modules/
.env
data/
`,
    'package.json': `${JSON.stringify({
        name: 'moj-bot',
        private: true,
        type: 'module',
        scripts: { start: 'node index.js' },
        dependencies: { '@enlvis/better.bots': spec },
    }, null, 2)}
`,
};

mkdirSync(join(target, 'src'), { recursive: true });
mkdirSync(join(target, 'assets'), { recursive: true });
mkdirSync(join(target, 'setting'), { recursive: true });

for (const [name, content] of Object.entries(files)) {
    const path = join(target, name);
    if (existsSync(path)) {
        console.log(`pominięto (już istnieje): ${name}`);
        continue;
    }
    writeFileSync(path, content, { flag: 'wx' });
    console.log(`utworzono: ${name}`);
}

function run(command, commandArgs) {
    // npm is a .cmd file on Windows, which needs a shell.
    const shell = command === 'npm' && process.platform === 'win32';
    const result = spawnSync(command, commandArgs, { cwd: target, stdio: 'inherit', shell });
    if (result.status !== 0 && result.signal !== 'SIGINT') {
        console.error(`\nPolecenie "${command} ${commandArgs.join(' ')}" nie powiodło się.`);
        process.exit(result.status ?? 1);
    }
}

/** Asks for the token without showing it on screen and saves it in .env. */
async function ensureToken() {
    const path = join(target, '.env');
    const content = readFileSync(path, 'utf8');
    if (/^DISCORD_TOKEN=[ \t]*\S/m.test(content)) return true;
    if (!process.stdin.isTTY) return false;

    process.stdout.write('\nWklej token bota (nie będzie widoczny) i naciśnij Enter: ');
    const silent = new Writable({ write: (chunk, encoding, done) => done() });
    const input = createInterface({ input: process.stdin, output: silent, terminal: true });
    const token = await new Promise(done => {
        input.question('', done);
        input.on('SIGINT', () => process.exit(130));
    });
    input.close();
    process.stdout.write('\n');
    if (!/^[\w.-]+$/.test(token.trim())) return false;

    const line = `DISCORD_TOKEN=${token.trim()}`;
    writeFileSync(path, /^DISCORD_TOKEN=.*$/m.test(content)
        ? content.replace(/^DISCORD_TOKEN=.*$/m, () => line)
        : `${content.trimEnd()}\n${line}\n`);
    return true;
}

if (!createOnly) {
    console.log('\nInstaluję zależności...');
    run('npm', ['install']);
    // An existing package.json may not list the library yet.
    if (!existsSync(join(target, 'node_modules', '@enlvis', 'better.bots'))) {
        run('npm', ['install', process.env.BETTER_BOTS_SPEC || `@enlvis/better.bots@${spec}`]);
    }
    if (await ensureToken()) {
        console.log('\nUruchamiam bota (Ctrl+C zatrzymuje)...');
        run(process.execPath, ['index.js']);
    } else {
        console.log('\nWpisz token w pliku .env i uruchom: npm start');
    }
}
