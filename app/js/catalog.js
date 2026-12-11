// Loads the game catalog (games/index.json + each games/<id>/game.json).
// In the desktop app, the catalog is pulled from `remoteBases` (your hosted site) so new games
// and updates show up without reinstalling the .exe. Falls back to the bundled copy offline.
import { compareVersions } from './util.js';

export let config = { name: 'Nexus', catalog: 'games/index.json', updateCheckMinutes: 15 };
export let games = [];
export let featured = [];
export let catalogOrigin = 'local';
const byId = new Map();

export const getGame = (id) => byId.get(id);

async function getJSON(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

export async function loadConfig() {
  try { config = { ...config, ...(await getJSON(new URL('config.json', location.href))) }; } catch {}
  return config;
}

async function loadFrom(base) {
  const indexUrl = new URL(config.catalog, base);
  const index = await getJSON(indexUrl);
  const list = await Promise.all(index.games.map(async (id) => {
    const gameBase = new URL(`${id}/`, indexUrl);
    try {
      const g = await getJSON(new URL('game.json', gameBase));
      return normalize({ id, ...g }, gameBase);
    } catch (e) {
      console.warn('Skipping game', id, e);
      return null;
    }
  }));
  return { index, list: list.filter(Boolean) };
}

export async function loadCatalog() {
  const isDesktop = !!window.txd;
  let result;
  // Desktop app: use the newest catalog from the website (first mirror that answers).
  const mirrors = [].concat(config.remoteBases || config.remoteBase || []);
  if (isDesktop) {
    for (const base of mirrors) {
      try {
        result = await loadFrom(base);
        catalogOrigin = 'remote';
        break;
      } catch (e) {
        console.warn('Catalog mirror unavailable:', base, e.message);
      }
    }
  }
  if (!result) {
    result = await loadFrom(location.href);
    catalogOrigin = 'local';
  }
  games = result.list;
  byId.clear();
  games.forEach((g) => byId.set(g.id, g));
  featured = (result.index.featured || games.map((g) => g.id)).map(getGame).filter(Boolean);
  return games;
}

function normalize(g, base) {
  const u = (p) => (p ? new URL(p, base).href : null);
  const m = g.media || {};
  const trailer = m.trailer ? (/^https?:/.test(m.trailer) ? m.trailer : u(m.trailer)) : null;
  const source = g.source || { type: 'sb3', file: 'game.sb3' };
  const changelog = [...(g.changelog || [])].sort((a, b) => compareVersions(b.version, a.version));
  return {
    title: g.id,
    tagline: '',
    developer: 'Unknown',
    tags: [],
    controls: [],
    ...g,
    source: {
      ...source,
      url: source.type === 'scratch' ? null
        : source.type === 'godot' ? u(source.dir || 'build/')
        : u(source.file || (source.type === 'html' ? 'index.html' : 'game.sb3')),
    },
    changelog,
    stage: { width: 480, height: 360, ...(g.stage || {}) },
    options: { fps: 30, turbo: false, interpolation: false, highQualityPen: false, ...(g.options || {}) },
    accent: g.accent || '#4f7cff',
    media: {
      icon: u(m.icon),
      hero: u(m.hero),
      logo: u(m.logo),
      capsule: u(m.capsule || m.hero),
      trailer,
      trailerPoster: u(m.trailerPoster) || u(m.screenshots?.[0]) || u(m.hero),
      screenshots: (m.screenshots || []).map(u),
    },
  };
}

export function searchGames(q) {
  q = q.trim().toLowerCase();
  if (!q) return games;
  return games.filter((g) => [g.title, g.tagline, g.developer, ...(g.tags || [])].join(' ').toLowerCase().includes(q));
}
