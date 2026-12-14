const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const GAMES = path.join(__dirname, '..', 'app', 'games');
const indexPath = path.join(GAMES, 'index.json');

const PART = 20 * 1024 * 1024;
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
  if (src.type === 'godot') {
    // Files were packed by packGodot; check they're all there and refresh the totals.
    const buildDir = path.join(dir, src.dir || 'build');
    for (const f of src.files || []) for (const part of f.stored) {
      if (!fs.existsSync(path.join(buildDir, part))) throw new Error(`${id}: build file missing (${path.join(src.dir || 'build', part)})`);
    }
    g.size = (src.files || []).reduce((a, f) => a + (f.download || f.size), 0); // download size (gzipped)
    delete g.sha256;
    writeJSON(gp, g);
    return g;
  }
  const file = path.join(dir, src.file || (src.type === 'html' ? 'index.html' : 'game.sb3'));
  let buf;
  if (fs.existsSync(file)) {
    buf = fs.readFileSync(file);
    // Cloudflare serves files up to 25 MiB: store big builds as 20 MiB parts (game.sb3.0, .1, ...).
    for (const old of src.parts || []) fs.rmSync(path.join(dir, old), { force: true });
    delete src.parts;
    if (buf.length > PART) {
      src.parts = [];
      for (let i = 0, o = 0; o < buf.length; i++, o += PART) {
        const part = `${path.basename(file)}.${i}`;
        fs.writeFileSync(path.join(dir, part), buf.subarray(o, o + PART));
        src.parts.push(part);
      }
      fs.rmSync(file);
      g.source = src;
    }
  } else if (src.parts?.length) {
    buf = Buffer.concat(src.parts.map((p) => {
      if (!fs.existsSync(path.join(dir, p))) throw new Error(`${id}: build part missing (${p})`);
      return fs.readFileSync(path.join(dir, p));
    }));
  } else throw new Error(`${id}: build file missing (${path.relative(process.cwd(), file)})`);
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

// ---- Godot web exports
// A Godot "Web" export is a folder: <name>.html, .js, .wasm, .pck (+ audio worklets, icons).
// Cloudflare serves files up to 25 MiB, and the engine .wasm alone is ~35 MB, so big files are
// stored gzipped (about 4x smaller) and split into 20 MiB parts if still too big. The launcher
// downloads the parts, joins and unzips them, checks each file's SHA-256 and keeps them offline.

function findGodotExport(dir) {
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return null;
  const files = fs.readdirSync(dir).filter((f) => fs.statSync(path.join(dir, f)).isFile());
  if (!files.some((f) => f.endsWith('.wasm')) || !files.some((f) => f.endsWith('.pck'))) return null;
  const entry = files.filter((f) => /\.html?$/i.test(f))
    .find((f) => /GODOT_CONFIG|new Engine\(/.test(fs.readFileSync(path.join(dir, f), 'utf8')));
  if (!entry) return null;
  const html = fs.readFileSync(path.join(dir, entry), 'utf8');
  // Threaded exports need SharedArrayBuffer (cross-origin isolation). Godot 4.0-4.2 are always threaded.
  const threads = /GODOT_THREADS_ENABLED\s*=\s*true/.test(html) || files.some((f) => f.endsWith('.worker.js'));
  return { dir, files, entry, threads };
}

function packGodot(srcDir, buildDir) {
  const exp = findGodotExport(srcDir);
  if (!exp) throw new Error(`${srcDir} is not a Godot web export (needs an .html, .wasm and .pck file)`);
  fs.rmSync(buildDir, { recursive: true, force: true });
  fs.mkdirSync(buildDir, { recursive: true });
  const files = [];
  for (const name of exp.files) {
    if (/\.(import|zip)$/i.test(name)) continue;
    const buf = fs.readFileSync(path.join(srcDir, name));
    const entry = { name, size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), stored: [] };
    let out = buf, base = name;
    if (buf.length > 256 * 1024) {
      const gz = zlib.gzipSync(buf, { level: 9 });
      if (gz.length < buf.length * 0.9) { out = gz; base = `${name}.gz`; }
    }
    if (out.length <= PART) {
      fs.writeFileSync(path.join(buildDir, base), out); entry.stored.push(base);
    } else {
      for (let i = 0, o = 0; o < out.length; i++, o += PART) {
        const part = `${base}.${i}`;
        fs.writeFileSync(path.join(buildDir, part), out.subarray(o, o + PART)); entry.stored.push(part);
      }
    }
    entry.download = entry.stored.reduce((a, p) => a + fs.statSync(path.join(buildDir, p)).size, 0);
    files.push(entry);
  }
  return { type: 'godot', dir: 'build/', entry: exp.entry, threads: exp.threads, files };
}

module.exports = { findGodotExport, packGodot, GAMES, indexPath, readJSON, writeJSON, slug, stampBuild, placeholderArt };
