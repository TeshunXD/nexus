// Validates every game and refreshes its size + checksum. Run after replacing any game file:
//   npm run catalog
const fs = require('fs');
const path = require('path');
const { GAMES, indexPath, readJSON, writeJSON, stampBuild } = require('./lib');

const index = readJSON(indexPath);
const dirs = fs.readdirSync(GAMES).filter((d) => fs.existsSync(path.join(GAMES, d, 'game.json')));
for (const d of dirs) if (!index.games.includes(d)) { index.games.push(d); console.log(`+ added ${d} to index.json`); }
index.games = index.games.filter((id) => dirs.includes(id) || (console.log(`- removed missing ${id}`), false));
index.featured = (index.featured || []).filter((id) => index.games.includes(id));
writeJSON(indexPath, index);

let ok = true;
for (const id of index.games) {
  try {
    const g = stampBuild(id);
    for (const k of ['title', 'version']) if (!g[k]) throw new Error(`missing "${k}"`);
    const m = g.media || {};
    for (const f of [m.icon, m.hero, m.logo, m.capsule, ...(m.screenshots || []), m.trailer].filter((f) => f && !/^https?:/.test(f))) {
      if (!fs.existsSync(path.join(GAMES, id, f))) console.warn(`  ! ${id}: media file not found: ${f}`);
    }
    console.log(`✓ ${id.padEnd(24)} v${g.version.padEnd(8)} ${g.size ? (g.size / 1024).toFixed(1) + ' KB' : '(scratch project)'}`);
  } catch (e) { ok = false; console.error(`✗ ${id}: ${e.message}`); }
}
process.exit(ok ? 0 : 1);
