// Publish an update for a game: bumps the version, adds patch notes, refreshes the checksum.
// Installed copies everywhere will see "Update available" (or auto-update) on their next check.
//   npm run release -- <game-id> <new-version> "Update title" "note 1" "note 2" [--file path/to/new.sb3]
//   (for a Godot game, --file is the new web export folder)
const fs = require('fs');
const path = require('path');
const { GAMES, readJSON, writeJSON, stampBuild, packGodot } = require('./lib');

const args = process.argv.slice(2);
const fi = args.indexOf('--file');
const file = fi >= 0 ? args.splice(fi, 2)[1] : null;
const [id, version, title, ...notes] = args;
if (!id || !version) {
  console.log('Usage: npm run release -- <game-id> <new-version> "Title" "note" ... [--file new-build.sb3]');
  process.exit(1);
}
const gp = path.join(GAMES, id, 'game.json');
if (!fs.existsSync(gp)) { console.error(`No game "${id}"`); process.exit(1); }
const g = readJSON(gp);
if (file && g.source?.type === 'godot') {
  g.source = packGodot(file, path.join(GAMES, id, 'build'));
} else if (file) {
  const dest = path.join(GAMES, id, g.source?.file || 'game.sb3');
  fs.copyFileSync(file, dest);
}
const prev = g.version;
g.version = version;
g.changelog = [{ version, date: new Date().toISOString().slice(0, 10), title: title || `Version ${version}`, notes: notes.length ? notes : ['Bug fixes and improvements'] },
  ...(g.changelog || []).filter((c) => c.version !== version)];
writeJSON(gp, g);
stampBuild(id);
console.log(`✓ ${g.title}: v${prev} → v${version}. Commit & push to publish the update.`);
