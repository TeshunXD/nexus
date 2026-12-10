// Renders key art (hero, capsule, logo, icon) for the demo games + the launcher icon, using Playwright.
//   node tools/demos/make-art.js
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..', '..');
const GAMES = path.join(ROOT, 'app', 'games');

const rnd = (seed) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const starfield = (n, seed, color = '#fff') => {
  const r = rnd(seed);
  return Array.from({ length: n }, () => `<circle cx="${(r() * 100).toFixed(2)}%" cy="${(r() * 100).toFixed(2)}%" r="${(r() * 1.8 + .4).toFixed(2)}" fill="${color}" opacity="${(r() * .7 + .2).toFixed(2)}"/>`).join('');
};
const starPath = 'M22 2l6 13 14 2-10 10 3 14-13-7-13 7 3-14L2 17l14-2z';

const scenes = {
  'star-catcher': {
    bg: (w, h) => `
      <div style="position:absolute;inset:0;background:radial-gradient(ellipse at 70% 10%, #6b2a8c 0%, #2a1550 40%, #0b0f2e 80%)"></div>
      <svg width="${w}" height="${h}" style="position:absolute;inset:0">${starfield(Math.round(w * h / 4000), 3)}</svg>
      ${[[.62, .14, 1.6, -12], [.78, .38, 2.6, 18], [.9, .1, 1.1, 40], [.5, .5, .9, 8], [.7, .62, 1.3, -25], [.35, .2, .7, 30]].map(([x, y, s, r]) => `
        <div style="position:absolute;left:${x * w}px;top:${y * h}px;transform:translate(-50%,-50%) rotate(${r}deg)">
          <div style="position:absolute;left:50%;bottom:50%;width:${8 * s}px;height:${160 * s}px;transform:translateX(-50%);background:linear-gradient(#ffe14d00,#ffe14d88);filter:blur(${3 * s}px);border-radius:10px"></div>
          <svg width="${44 * s * 1.6}" height="${44 * s * 1.6}" viewBox="0 0 44 44" style="filter:drop-shadow(0 0 ${14 * s}px #ffd84dcc)"><path d="${starPath}" fill="#ffe14d" stroke="#fff6b0" stroke-width="2" stroke-linejoin="round"/></svg>
        </div>`).join('')}
      <svg viewBox="0 0 90 44" style="position:absolute;width:${Math.min(w, h * 1.6) * .32}px;left:${w * .74}px;bottom:${h * .02}px;transform:translateX(-50%) rotate(-6deg);filter:drop-shadow(0 20px 40px #0008)"><path d="M4 6h82l-10 34H14z" fill="#ff8a3d"/><path d="M4 6h82" stroke="#ffd166" stroke-width="7" stroke-linecap="round"/><path d="M24 10l4 28M45 10v28M66 10l-4 28" stroke="#c4561d" stroke-width="3"/></svg>
      <div style="position:absolute;inset:auto 0 0 0;height:30%;background:linear-gradient(transparent,#0b0f2e99)"></div>`,
    logo: `<div style="font:900 italic 150px/0.9 Inter;letter-spacing:-6px;text-transform:uppercase;background:linear-gradient(180deg,#fff7b8 0%,#ffd84d 45%,#ff8a3d 100%);-webkit-background-clip:text;color:transparent;filter:drop-shadow(0 6px 0 #7a2d0e) drop-shadow(0 18px 30px #0009);padding:20px 30px">Star<br>Catcher</div>`,
    icon: `<div style="width:256px;height:256px;border-radius:56px;background:radial-gradient(circle at 70% 20%,#6b2a8c,#0b0f2e);display:grid;place-items:center"><svg width="170" height="170" viewBox="0 0 44 44" style="filter:drop-shadow(0 0 18px #ffd84d)"><path d="${starPath}" fill="#ffe14d" stroke="#fff6b0" stroke-width="2" stroke-linejoin="round"/></svg></div>`,
  },
  'neon-bounce': {
    bg: (w, h) => `
      <div style="position:absolute;inset:0;background:linear-gradient(#0a0320 0%, #2b0b4a 52%, #07060f 52.2%)"></div>
      <svg width="${w}" height="${h * .5}" style="position:absolute;inset:0">${starfield(Math.round(w * h / 9000), 9)}</svg>
      <div style="position:absolute;left:${w * .62}px;top:${h * .52}px;width:${h * .62}px;height:${h * .62}px;transform:translate(-50%,-50%);border-radius:50%;background:linear-gradient(#ffd34d,#ff5fa0 55%,#ff2bd6);-webkit-mask:linear-gradient(#000 45%,transparent 45% 48%,#000 48% 58%,transparent 58% 62%,#000 62% 70%,transparent 70% 76%,#000 76% 82%,transparent 82% 90%,#000 90%);mask:linear-gradient(#000 45%,transparent 45% 48%,#000 48% 58%,transparent 58% 62%,#000 62% 70%,transparent 70% 76%,#000 76% 82%,transparent 82% 90%,#000 90%);clip-path:inset(0 0 50% 0);filter:drop-shadow(0 0 40px #ff2bd6)"></div>
      <svg width="${w}" height="${h}" style="position:absolute;inset:0">${(() => {
        const hz = h * .52, vx = w * .62; let g = '';
        for (let i = -24; i <= 24; i++) g += `<line x1="${vx}" y1="${hz}" x2="${vx + i * w * .09}" y2="${h}" stroke="#ff2bd6" stroke-opacity=".55" stroke-width="1.5"/>`;
        for (let k = 1; k < 14; k++) { const y = hz + (h - hz) * Math.pow(k / 13, 2.2); g += `<line x1="0" y1="${y}" x2="${w}" y2="${y}" stroke="#2bf3ff" stroke-opacity="${.25 + k * .04}" stroke-width="1.5"/>`; }
        return g;
      })()}</svg>
      <div style="position:absolute;left:0;right:0;top:52%;height:3px;background:#ff2bd6;box-shadow:0 0 30px 6px #ff2bd6"></div>
      <div style="position:absolute;left:${w * .8}px;top:${h * .3}px;width:${h * .12}px;height:${h * .12}px;border-radius:50%;background:#2bf3ff;border:${h * .012}px solid #e8feff;box-shadow:0 0 40px 10px #2bf3ffaa"></div>
      <div style="position:absolute;left:${w * .55}px;top:${h * .8}px;width:${h * .5}px;height:${h * .06}px;border-radius:999px;background:#ff2bd6;border:${h * .008}px solid #ffd1f6;box-shadow:0 0 40px 8px #ff2bd6aa;transform:rotate(-4deg)"></div>`,
    logo: `<div style="font:900 italic 140px/0.92 Inter;letter-spacing:-4px;text-transform:uppercase;padding:30px 40px;color:#fff;-webkit-text-stroke:5px #ff2bd6;text-shadow:0 0 18px #ff2bd6,0 0 50px #ff2bd6,6px 6px 0 #2bf3ff">Neon<br>Bounce</div>`,
    icon: `<div style="width:256px;height:256px;border-radius:56px;background:linear-gradient(#2b0b4a,#07060f);display:grid;place-items:center;position:relative;overflow:hidden"><div style="width:90px;height:90px;border-radius:50%;background:#2bf3ff;border:10px solid #e8feff;box-shadow:0 0 40px #2bf3ff;margin-top:-40px"></div><div style="position:absolute;bottom:40px;width:150px;height:22px;border-radius:12px;background:#ff2bd6;box-shadow:0 0 30px #ff2bd6"></div></div>`,
  },
  'cosmic-painter': {
    bg: (w, h) => {
      const r = rnd(77);
      let paths = '';
      // a few big flowing ribbons, swept toward the right side
      for (let i = 0; i < 7; i++) {
        const cx = w * (.45 + i * .08), cy = h * (.5 + (r() - .5) * .4), a = Math.min(w, h * 1.6);
        const pt = (dx, dy) => `${cx + dx * a} ${cy + dy * a * .55}`;
        const hue = (i * 47 + 190) % 360;
        paths += `<path d="M${pt(-.5, .5)} C${pt(-.2, -.6)} ${pt(.1, .7)} ${pt(.25, -.1)} S${pt(.5, -.5)} ${pt(.7, .2)}" stroke="hsl(${hue} 95% 64%)" stroke-width="${(r() * 10 + 8) * (h / 620)}" fill="none" stroke-linecap="round" opacity="${(r() * .3 + .65).toFixed(2)}"/>`;
      }
      return `
      <div style="position:absolute;inset:0;background:radial-gradient(ellipse at 30% 30%,#1c2a6b 0%,#0a0f2a 50%,#02010a 100%)"></div>
      <svg width="${w}" height="${h}" style="position:absolute;inset:0">${starfield(Math.round(w * h / 3500), 42)}</svg>
      <svg width="${w}" height="${h}" style="position:absolute;inset:0;filter:blur(${h * .03}px);opacity:.8">${paths}</svg>
      <svg width="${w}" height="${h}" style="position:absolute;inset:0;mix-blend-mode:screen">${paths}</svg>
      <div style="position:absolute;inset:0;background:radial-gradient(ellipse at 20% 80%,#02010acc,transparent 60%)"></div>`;
    },
    logo: `<div style="font:900 128px/0.95 Inter;letter-spacing:-5px;padding:24px 34px;background:linear-gradient(90deg,#ff4d6d,#ffcc33,#4dff9a,#4dc3ff,#b04dff);-webkit-background-clip:text;color:transparent;filter:drop-shadow(0 0 22px #4dc3ff88) drop-shadow(0 10px 20px #000a)">Cosmic<br>Painter</div>`,
    icon: `<div style="width:256px;height:256px;border-radius:56px;background:radial-gradient(circle at 30% 30%,#1c2a6b,#02010a);overflow:hidden;position:relative"><svg width="256" height="256" style="position:absolute;inset:0"><path d="M30 200C70 40 120 230 160 110S230 60 226 40" stroke="url(#g)" stroke-width="26" fill="none" stroke-linecap="round"/><defs><linearGradient id="g"><stop offset="0" stop-color="#ffcc33"/><stop offset=".5" stop-color="#4dff9a"/><stop offset="1" stop-color="#b04dff"/></linearGradient></defs></svg></div>`,
  },
};

const page = (body, w, h, transparent) => `<!doctype html><html><head><style>html,body{margin:0;width:${w}px;height:${h}px;overflow:hidden;background:${transparent ? 'transparent' : '#000'}}</style></head><body><div id="r" style="position:relative;width:${w}px;height:${h}px;overflow:hidden;${transparent ? 'width:auto;height:auto;display:inline-block' : ''}">${body}</div></body></html>`;

(async () => {
  const browser = await chromium.launch();
  const p = await browser.newPage();
  const shot = async (html, w, h, file, { transparent = false, element = false } = {}) => {
    await p.setViewportSize({ width: w, height: h });
    await p.setContent(page(html, w, h, transparent));
    await p.evaluate(() => document.fonts.ready);
    const opts = { path: file, omitBackground: transparent, ...(file.endsWith('.jpg') ? { type: 'jpeg', quality: 86 } : {}) };
    if (element) await (await p.$('#r')).screenshot(opts); else await p.screenshot(opts);
  };
  for (const [id, s] of Object.entries(scenes)) {
    const out = path.join(GAMES, id, 'media');
    fs.mkdirSync(out, { recursive: true });
    await shot(s.bg(1920, 620), 1920, 620, path.join(out, 'hero.jpg'));
    await shot(`${s.bg(600, 800)}<div style="position:absolute;left:0;right:0;bottom:0;height:55%;background:linear-gradient(transparent,#000c)"></div><div style="position:absolute;left:12px;bottom:18px;transform:scale(.62);transform-origin:bottom left">${s.logo}</div>`, 600, 800, path.join(out, 'capsule.jpg'));
    await shot(s.logo, 1200, 600, path.join(out, 'logo.png'), { transparent: true, element: true });
    await shot(s.icon, 256, 256, path.join(out, 'icon.png'), { transparent: true, element: true });
    console.log('art', id);
  }
  // Launcher icon
  const icon = (size) => `<div style="width:${size}px;height:${size}px;border-radius:${size * .22}px;background:conic-gradient(from 210deg at 50% 50%,#4f7cff,#9b5cff,#ff4fa3,#ffb84f,#4f7cff);display:grid;place-items:center;position:relative;overflow:hidden">
    <div style="position:absolute;inset:${size * .07}px;border-radius:${size * .17}px;background:#0b0d14"></div>
    <svg viewBox="0 0 100 100" width="${size * .56}" height="${size * .56}" style="position:relative;margin-left:${size * .05}px"><defs><linearGradient id="t" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6fa0ff"/><stop offset="1" stop-color="#ff5fb8"/></linearGradient></defs><path d="M22 12 L86 50 L22 88 Z" fill="url(#t)" stroke="url(#t)" stroke-width="12" stroke-linejoin="round"/></svg></div>`;
  fs.mkdirSync(path.join(ROOT, 'app', 'assets'), { recursive: true });
  fs.mkdirSync(path.join(ROOT, 'build'), { recursive: true });
  await shot(icon(512), 512, 512, path.join(ROOT, 'app', 'assets', 'icon.png'), { transparent: true, element: true });
  await shot(icon(512), 512, 512, path.join(ROOT, 'build', 'icon.png'), { transparent: true, element: true });
  await browser.close();
})();
