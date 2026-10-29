// aadhav.dev's Worker. Every request is a static file (dist/, the `ASSETS`
// binding) except /ingest/*, which is passed on to PostHog (src/analytics.js):
// the analytics travel through the site's own domain, so content blockers
// that know PostHog's domains do not drop them. Only /ingest/* runs this
// script at all (`run_worker_first` in wrangler.jsonc); everything else is
// served straight from the assets, as before.
const API = 'us.i.posthog.com';
const ASSETS = 'us-assets.i.posthog.com';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/ingest/')) return env.ASSETS.fetch(request);
    const path = url.pathname.slice('/ingest'.length);
    const host = path.startsWith('/static/') ? ASSETS : API;
    const headers = new Headers(request.headers);
    headers.delete('cookie');
    // the visitor's address, for PostHog's country and city (without it
    // every visit would come from a Cloudflare data centre)
    const ip = request.headers.get('CF-Connecting-IP');
    if (ip) headers.set('X-Forwarded-For', ip);
    return fetch(`https://${host}${path}${url.search}`, {
      method: request.method,
      headers,
      body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body,
      redirect: 'follow',
    });
  },
};
