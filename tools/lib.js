const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const GAMES = path.join(__dirname, '..', 'app', 'games');
const indexPath = path.join(GAMES, 'index.json');

const readJSON = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const writeJSON = (p, o) => fs.writeFileSync(p, JSON.stringify(o, null, 2) + '\n');
const slug = (s) => s.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-') || 'game';

// Fills in size + sha256 for a game's build file so the launcher can show size and verify downloads.
function stampBuild(id) {
  const dir = path.join(GAMES, id);
  const gp = path.join(dir, 'game.json');
  const g = readJSON(gp);
  const src = g.source || { type: 'sb3', file: 'game.sb3' };
  if (src.type === 'scratch') { delete g.sha256; writeJSON(gp, g); return g; }
  const file = path.join(dir, src.file || (src.type === 'html' ? 'index.html' : 'game.sb3'));
  if (!fs.existsSync(file)) throw new Error(`${id}: build file missing (${path.relative(process.cwd(), file)})`);
  const buf = fs.readFileSync(file);
  g.size = buf.length;
  g.sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  writeJSON(gp, g);
  return g;
}

// Placeholder art (SVG) so a new game looks good immediately. Replace with your own PNG/JPG any time.
function placeholderArt(title, accent) {
  const e = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const t = e(title);
  const initials = e(title.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase());
  const bg = (w, h) => `<defs><radialGradient id="a" cx=".75" cy=".2" r="1"><stop offset="0" stop-color="${accent}"/><stop offset=".55" stop-color="${accent}" stop-opacity=".25"/><stop offset="1" stop-color="#07080c" stop-opacity="0"/></radialGradient></defs><rect width="${w}" height="${h}" fill="#0b0d14"/><rect width="${w}" height="${h}" fill="url(#a)"/>`;
  const font = `font-family="Inter, 'Segoe UI', Arial, sans-serif" font-weight="900"`;
  return {
    'hero.svg': `<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="620" viewBox="0 0 1920 620">${bg(1920, 620)}<g opacity=".12" fill="none" stroke="#fff"><circle cx="1500" cy="180" r="260"/><circle cx="1500" cy="180" r="380"/><circle cx="1500" cy="180" r="500"/></g></svg>`,
    'capsule.svg': `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800" viewBox="0 0 600 800">${bg(600, 800)}<text x="40" y="720" ${font} font-size="64" fill="#fff">${t}</text></svg>`,
    'icon.svg': `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><rect width="256" height="256" rx="48" fill="${accent}"/><text x="128" y="160" text-anchor="middle" ${font} font-size="96" fill="#fff">${initials}</text></svg>`,
    'logo.svg': `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="200" viewBox="0 0 900 200"><text x="0" y="130" ${font} font-size="110" fill="#fff" letter-spacing="-3">${t}</text></svg>`,
  };
}

module.exports = { GAMES, indexPath, readJSON, writeJSON, slug, stampBuild, placeholderArt };
