import test from 'node:test';
import assert from 'node:assert/strict';
import { ButtonStyle, ComponentType, MessageFlags } from 'discord.js';
import { createPanel } from '../src/index.js';

test('V2 panel references attachments and disables mention notifications', () => {
    const panel = createPanel({
        title: 'Welcome', description: 'Description',
        banner: Buffer.from('banner'), footer: Buffer.from('footer'),
        buttons: [{ label: 'Help', customId: 'help' }, { label: 'GitHub', url: 'https://github.com' }],
    });
    const container = panel.components[0].toJSON();
    assert.equal(panel.flags, MessageFlags.IsComponentsV2);
    assert.equal(container.type, ComponentType.Container);
    assert.equal('content' in panel, false);
    assert.equal('embeds' in panel, false);
    assert.deepEqual(panel.allowedMentions, { parse: [] });
    const galleries = container.components.filter(component => component.type === ComponentType.MediaGallery);
    assert.deepEqual(galleries.map(gallery => gallery.items[0].media.url), ['attachment://banner.png', 'attachment://footer.png']);
    assert.deepEqual(panel.files.map(file => file.name), ['banner.png', 'footer.png']);
    const row = container.components.find(component => component.type === ComponentType.ActionRow);
    assert.equal(row.components[0].custom_id, 'help');
    assert.equal(row.components[1].style, ButtonStyle.Link);
    assert.equal(row.components[1].url, 'https://github.com');
});

test('minimal panel supports private interaction responses', () => {
    const panel = createPanel({ title: 'Title', footerText: '', ephemeral: true });
    assert.equal(panel.flags, MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral);
    assert.equal(panel.components[0].toJSON().components.length, 1);
    assert.equal(panel.files.length, 0);
});

test('panel rejects text overflow and malformed buttons before sending', () => {
    assert.throws(() => createPanel({ title: 'A', description: 'x'.repeat(4000) }), /4000/);
    assert.throws(() => createPanel({ title: 'A\nB' }), /single line/);
    assert.throws(() => createPanel({ title: 'A', buttons: Array(6).fill({}) }), /five/);
    assert.throws(() => createPanel({ title: 'A', buttons: [
        { label: 'A', customId: 'same' }, { label: 'B', customId: 'same' },
    ] }), /unique/);
    assert.throws(() => createPanel({ title: 'A', buttons: [{ label: 'A', url: 'javascript:bad' }] }), /HTTP/);
    assert.throws(() => createPanel({ title: 'A', buttons: [{ label: 'A', customId: 'a', url: 'https://github.com' }] }), /customId/);
    assert.throws(() => createPanel({ title: 'A', banner: 'https://example.com/image.png' }), /local/);
});
