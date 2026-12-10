// Entry point for deploying Nexus as a Cloudflare *Worker* (workers.dev)
// instead of a Pages project. Pages ignores this file: it uses functions/ directly.
// Static files in app/ are served by Workers static assets; /api/* runs the same
// API code that Pages Functions uses.
import { onRequest } from './functions/api/[[path]].js';

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api' || pathname.startsWith('/api/')) return onRequest({ request, env });
    return env.ASSETS.fetch(request);
  },
};
