import { mkdirSync, writeFileSync } from 'node:fs';
import { banner, footer, progressCard } from '../src/index.js';

mkdirSync('generated', { recursive: true });
writeFileSync('generated/banner.png', banner({ title: 'better.bots', subtitle: 'Your bot. Your style.' }));
writeFileSync('generated/footer.png', footer({ label: 'better.bots • Components V2' }));
writeFileSync('generated/progress.png', progressCard({ title: 'Server goal', value: 640, max: 1000 }));
console.log('Saved PNG files in generated/.');
