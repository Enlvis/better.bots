import { banner, command, form, panel } from '../../src/index.js';

const art = banner({ title: 'better.bots', subtitle: 'Components V2' });

command('panel', 'Shows the demo panel', panel()
    .image(art, { name: 'banner.png' })
    .title('Demo panel')
    .collapse('What is this?', 'A panel built with better.bots.')
    .button('Send opinion', form('Your opinion', { Opinion: 'long' }, 'Thank you, {name}!')));
