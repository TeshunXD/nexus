// Renders the Nexus app icon (app/assets/icon.png + build/icon.png) with Playwright.
const { chromium } = require('playwright');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const mark = `<svg viewBox="0 0 32 32" width="300" height="300"><path d="M4 4h6v24H4zM22 4h6v24h-6z" fill="#f1f1f2"/><path d="M4 4h6l18 24h-6z" fill="#f5a524"/></svg>`;
const html = `<div id="r" style="width:512px;height:512px;border-radius:112px;background:linear-gradient(#202126,#16171a);display:grid;place-items:center;box-shadow:inset 0 0 0 2px #ffffff12">${mark}</div>`;
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 512, height: 512 } });
  await p.setContent(`<body style="margin:0;background:transparent">${html}</body>`);
  for (const out of ['app/assets/icon.png', 'build/icon.png']) await (await p.$('#r')).screenshot({ path: path.join(ROOT, out), omitBackground: true });
  await b.close();
})();
