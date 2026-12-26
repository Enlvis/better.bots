import { toMessage } from './context.js';

/**
 * webhook(url).send(panel(), { name, avatar }) posts through a channel webhook (Channel settings > Integrations).
 * Buttons and menus work only in webhooks created by your bot; text, images and files work everywhere.
 */
export function webhook(url) {
    const match = /^https:\/\/(?:canary\.|ptb\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/(\d+)\/([\w-]+)$/.exec(url ?? '');
    if (!match) throw new TypeError('webhook() needs a Discord webhook URL.');
    const base = `https://discord.com/api/v10/webhooks/${match[1]}/${match[2]}`;

    async function call(method, path, input, { name, avatar } = {}) {
        let body;
        const headers = {};
        if (input !== undefined) {
            const message = toMessage(input);
            const json = { ...message.body, username: name, avatar_url: avatar };
            if (message.files.length) {
                body = new FormData();
                body.append('payload_json', JSON.stringify(json));
                message.files.forEach((file, i) => body.append(`files[${i}]`, new Blob([file.data]), file.name));
            } else {
                headers['Content-Type'] = 'application/json';
                body = JSON.stringify(json);
            }
        }
        const response = await fetch(`${base}${path}`, { method, headers, body, signal: AbortSignal.timeout(15_000) });
        const data = response.status === 204 ? null : await response.json().catch(() => null);
        if (!response.ok) throw new Error(`Webhook failed with ${response.status}: ${data?.message ?? 'Unknown error'}`);
        return data;
    }

    return {
        send: (message, options) => call('POST', '?wait=true&with_components=true', message, options),
        edit: (messageId, message) => call('PATCH', `/messages/${messageId}?with_components=true`, message),
        delete: messageId => call('DELETE', `/messages/${messageId}`),
    };
}
