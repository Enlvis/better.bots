import { banner, button, modal, panel, Store } from '../../src/index.js';

const store = new Store('data/store.json');
const art = banner({ title: 'better.bots', subtitle: 'Components V2' });

export default bot => {
    bot.command({
        name: 'panel',
        description: 'Shows the demo panel',
        cooldown: 5,
        run: ctx => ctx.reply(panel()
            .image(art, { name: 'banner.png' })
            .title('Demo panel')
            .text(`Opinions sent so far: ${store.get('opinions', 0)}`)
            .buttons(button('Send opinion', { id: 'opinion:open' }))),
    });

    bot.component('opinion:open', ctx => ctx.showModal(
        modal('opinion:send', 'Your opinion', [{ id: 'text', label: 'Opinion', long: true, max: 500 }])));

    bot.component('opinion:send', ctx => {
        store.update('opinions', n => n + 1, 0);
        return ctx.reply('Thank you.', { ephemeral: true });
    });
};
