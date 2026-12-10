// Records gameplay screenshots + a short trailer for each demo game (uses Playwright).
//   node tools/serve.js &  then  node tools/demos/capture-gameplay.js
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const BASE = process.env.BASE || 'http://localhost:8080';
const GAMES = path.join(__dirname, '..', '..', 'app', 'games');

const bots = {
  // Auto-pilot: basket chases the star.
  'star-catcher': `setInterval(() => { const vm = window.__scaffolding.vm; const s = vm.runtime.getSpriteTargetByName('Star'); const b = vm.runtime.getSpriteTargetByName('Basket'); if (s && b) b.setXY(b.x + Math.max(-9, Math.min(9, s.x - b.x)) * 0.9, b.y); }, 16);`,
  // Mouse follows the ball (with a little lag so it looks human).
  'neon-bounce': `let mx = 240; setInterval(() => { const vm = window.__scaffolding.vm; const ball = vm.runtime.getSpriteTargetByName('Ball'); if (!ball) return; mx += ((ball.x + 240) - mx) * 0.35; vm.postIOData('mouse', { x: mx + Math.sin(Date.now()/300)*20, y: 330, canvasWidth: 480, canvasHeight: 360 }); }, 16);`,
  // Lissajous doodles.
  'cosmic-painter': `const t0 = performance.now(); setInterval(() => { const t = (performance.now() - t0) / 1000; const vm = window.__scaffolding.vm; vm.postIOData('mouse', { x: 240 + Math.sin(t * 1.3) * 200 * Math.cos(t * .21), y: 180 + Math.sin(t * 1.9 + 1) * 150, canvasWidth: 480, canvasHeight: 360, isDown: Math.sin(t * .8) > .6 }); }, 16);`,
};

(async () => {
  const browser = await chromium.launch();
  for (const id of Object.keys(bots)) {
    const out = path.join(GAMES, id, 'media');
    fs.mkdirSync(out, { recursive: true });
    const vidDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'vid-'));
    const ctx = await browser.newContext({ viewport: { width: 960, height: 720 }, recordVideo: { dir: vidDir, size: { width: 960, height: 720 } } });
    const page = await ctx.newPage();
    const t0 = Date.now();
    page.on('console', (m) => m.type() === 'error' && console.log(`[${id}]`, m.text()));
    page.on('pageerror', (e) => console.log(`[${id}] pageerror`, e.message));
    await page.goto(`${BASE}/player.html`);
    const g = JSON.parse(fs.readFileSync(path.join(GAMES, id, 'game.json')));
    await page.evaluate(async ({ id, g }) => {
      const data = await (await fetch(`games/${id}/game.sb3`)).arrayBuffer();
      window.postMessage({ __txdHost: true, type: 'load', data, options: g.options || {}, stage: g.stage || {} }, location.origin);
    }, { id, g });
    await page.waitForFunction(() => document.getElementById('msg').style.display === 'none', null, { timeout: 30000 });
    const loadedAt = (Date.now() - t0) / 1000 + 0.3;
    await page.evaluate(bots[id]);
    const shots = [2500, 5500, 9000];
    let t = 0;
    for (let i = 0; i < shots.length; i++) {
      await page.waitForTimeout(shots[i] - t); t = shots[i];
      await page.screenshot({ path: path.join(out, `shot-${i + 1}.png`) });
    }
    await page.waitForTimeout(1500);
    const video = page.video();
    await ctx.close();
    // Trim the blank loading frames off the start of the recording (needs ffmpeg; otherwise keep as-is).
    try {
      require('child_process').execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(loadedAt), '-i', await video.path(),
        '-c:v', 'libvpx', '-b:v', '900k', '-an', path.join(out, 'trailer.webm')]);
    } catch { fs.copyFileSync(await video.path(), path.join(out, 'trailer.webm')); }
    fs.rmSync(vidDir, { recursive: true, force: true });
    console.log('captured', id);
  }
  await browser.close();
})();
