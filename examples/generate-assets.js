import { createBanner, createFooter } from '../src/index.js';

await createBanner({
    title: 'better.bots',
    subtitle: 'Your bot. Your style.',
    outputPath: 'generated/banner.png',
});
await createFooter({ text: 'better.bots • Components V2', outputPath: 'generated/footer.png' });
console.log('Saved generated/banner.png and generated/footer.png.');
