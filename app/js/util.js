export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function formatBytes(n) {
  if (!n && n !== 0) return '—';
  if (n < 1024) return `${n} B`;
  const u = ['KB', 'MB', 'GB'];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
  return `${n.toFixed(n < 10 ? 1 : 0)} ${u[i]}`;
}

export function formatDuration(sec) {
  sec = Math.floor(sec || 0);
  if (sec < 60) return sec ? `${sec} sec` : '0 min';
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m} min`;
  const h = m / 60;
  return `${h.toFixed(h < 10 ? 1 : 0)} hours`;
}

export function timeAgo(ts) {
  if (!ts) return 'Never';
  const d = (Date.now() - ts) / 1000;
  if (d < 60) return 'Just now';
  if (d < 3600) return `${Math.floor(d / 60)} min ago`;
  const start = new Date(); start.setHours(0, 0, 0, 0);
  if (ts >= start.getTime()) return 'Today';
  if (ts >= start.getTime() - 864e5) return 'Yesterday';
  if (d < 86400 * 7) return `${Math.ceil(d / 86400)} days ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatDate(s) {
  if (!s) return '—';
  const d = new Date(s + (s.length === 10 ? 'T12:00:00' : ''));
  return isNaN(d) ? s : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

// Semantic-version compare: returns >0 if a > b.
export function compareVersions(a, b) {
  const pa = String(a || '0').split(/[.+-]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b || '0').split(/[.+-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

export async function sha256(buf) {
  if (!crypto.subtle) return null;
  const hash = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export class Emitter {
  #l = new Map();
  on(ev, fn) { (this.#l.get(ev) || this.#l.set(ev, new Set()).get(ev)).add(fn); return () => this.#l.get(ev).delete(fn); }
  emit(ev, data) { this.#l.get(ev)?.forEach((fn) => fn(data)); }
}

// Very small markdown-ish renderer: paragraphs, **bold**, *italic*, `code`, - lists, ## headings, links.
export function richText(src) {
  const inline = (t) => esc(t)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/`(.+?)`/g, '<code>$1</code>')
    .replace(/\[(.+?)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  return String(src || '').trim().split(/\n{2,}/).map((block) => {
    let head = '';
    const hm = block.match(/^(#{1,3}) (.*)(?:\n|$)/);
    if (hm) { head = `<h4>${inline(hm[2])}</h4>`; block = block.slice(hm[0].length); if (!block.trim()) return head; }
    const lines = block.split('\n');
    if (lines.every((l) => /^\s*[-*] /.test(l))) return `${head}<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*[-*] /, ''))}</li>`).join('')}</ul>`;
    return `${head}<p>${lines.map(inline).join('<br>')}</p>`;
  }).join('');
}

export function youtubeId(url) {
  const m = String(url || '').match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/))([\w-]{11})/);
  return m ? m[1] : null;
}
