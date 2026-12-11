// Add a new game to the launcher.
//   npm run add-game -- "path/to/My Game.sb3" "My Game"
//   npm run add-game -- "path/to/packaged.html" "My Game"      (TurboWarp Packager HTML export)
//   npm run add-game -- scratch:123456789 "My Game"             (a shared project on scratch.mit.edu)
//   npm run add-game -- "path/to/godot-web-export" "My Game"    (a Godot Web export folder, website only)
const fs = require('fs');
const path = require('path');
const { findGodotExport, packGodot, GAMES, indexPath, readJSON, writeJSON, slug, stampBuild, placeholderArt } = require('./lib');

const [input, titleArg] = process.argv.slice(2);
if (!input) {
  console.log('Usage: npm run add-game -- <file.sb3 | file.html | godot-export-folder | scratch:PROJECT_ID> "Game Title"');
  process.exit(1);
}
const isScratch = /^scratch:\d+$/.test(input);
if (!isScratch && !fs.existsSync(input)) { console.error(`File not found: ${input}`); process.exit(1); }
const godot = !isScratch && findGodotExport(input);
if (!isScratch && !godot && fs.statSync(input).isDirectory()) { console.error(`${input} is a folder but not a Godot web export (it needs an .html, a .wasm and a .pck file). Unzip the export first if it's a .zip.`); process.exit(1); }
const title = titleArg || path.basename(input, path.extname(input)).replace(/[-_]+/g, ' ');
const id = slug(title);
const dir = path.join(GAMES, id);
if (fs.existsSync(dir)) { console.error(`A game with id "${id}" already exists (${dir})`); process.exit(1); }
fs.mkdirSync(path.join(dir, 'media'), { recursive: true });

let source;
if (isScratch) source = { type: 'scratch', projectId: input.split(':')[1] };
else if (godot) source = packGodot(input, path.join(dir, 'build'));
else if (/\.html?$/i.test(input)) { fs.copyFileSync(input, path.join(dir, 'index.html')); source = { type: 'html', file: 'index.html' }; }
else { fs.copyFileSync(input, path.join(dir, 'game.sb3')); source = { type: 'sb3', file: 'game.sb3' }; }

const palette = ['#4f7cff', '#ff8a3d', '#ff2bd6', '#2fc4a4', '#ffcc33', '#9b5cff', '#ff4d6d'];
const accent = palette[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % palette.length];
for (const [name, svg] of Object.entries(placeholderArt(title, accent))) fs.writeFileSync(path.join(dir, 'media', name), svg);

const today = new Date().toISOString().slice(0, 10);
writeJSON(path.join(dir, 'game.json'), {
  title,
  tagline: 'A short one-line pitch for your game.',
  developer: 'TeshunXD',
  releaseDate: today,
  version: '1.0.0',
  accent,
  tags: [godot ? 'Godot' : 'Scratch'],
  description: 'Write a longer description here.\n\nYou can use **bold**, *italic*, lists (- item) and ## headings.',
  controls: godot ? [{ keys: ['Arrow keys'], action: 'Move' }] : [{ keys: ['Green flag'], action: 'Start' }],
  source,
  ...(godot ? { engine: 'Godot' } : {
    options: { fps: 30, turbo: false, interpolation: false, highQualityPen: false },
    stage: { width: 480, height: 360 },
  }),
  media: { icon: 'media/icon.svg', hero: 'media/hero.svg', logo: 'media/logo.svg', capsule: 'media/capsule.svg', trailer: null, screenshots: [] },
  changelog: [{ version: '1.0.0', date: today, title: 'Launch', notes: ['First release'] }],
});

const index = readJSON(indexPath);
index.games.push(id);
writeJSON(indexPath, index);
stampBuild(id);
console.log(`\n✓ Added "${title}" → app/games/${id}/`);
console.log('  Next: edit game.json (description, tags, controls) and drop real art into media/.');
console.log('  Trailer can be a YouTube link or a video file in media/.');
if (godot) {
  console.log('  Godot games play on the website (not in the desktop app).');
  if (godot.threads) console.log('  ! This export uses threads, so it opens in its own tab. In Godot, turn off Export → Web → Thread Support to play it inside Nexus with clips and recording.');
}
