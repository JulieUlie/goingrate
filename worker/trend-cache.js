// Shared cache for the live trend sources (INE for Spain, ISTAT for Italy). Both publish once a quarter but can take
// 10 seconds or more to answer, so a visitor should never wait for them:
//   1. the data centre's own cache (fresh for freshS seconds);
//   2. the last good copy in KV, which every data centre shares: served at once, and if it is older than freshS it is
//      refreshed in the background (ctx.waitUntil);
//   3. only with no copy anywhere does the request wait for the source itself.
// `stale` is true when the copy served is older than freshS (the source may be down or a refresh is still running).
const KV_PREFIX = 'trend:';

const asResponse = (body, maxAge) => new Response(JSON.stringify(body), {
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': `public, max-age=${maxAge}` } });

export async function cachedTrend({ name, load, env, ctx, freshS }) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const cacheUrl = `https://goingrate.internal/${name}/v2`;
  const kv = env && env.LIVE;
  const later = (p) => { if (ctx && ctx.waitUntil) ctx.waitUntil(p.catch(() => {})); else return p.catch(() => {}); };

  if (cache) {
    const hit = await cache.match(cacheUrl);
    if (hit) return { ...(await hit.json()), stale: false };
  }

  const refresh = async () => {
    const data = await load();
    await Promise.all([
      cache && cache.put(cacheUrl, asResponse(data, freshS)),
      kv && kv.put(KV_PREFIX + name, JSON.stringify(data)),
    ]);
    return data;
  };

  let last = null;
  try { last = kv ? await kv.get(KV_PREFIX + name, 'json') : null; } catch { last = null; }
  if (last) {
    const age = (Date.now() - Date.parse(last.fetched)) / 1000;
    if (age < freshS) {
      if (cache) later(cache.put(cacheUrl, asResponse(last, Math.max(60, Math.floor(freshS - age)))));
      return { ...last, stale: false };
    }
    later(refresh());
    return { ...last, stale: true };
  }

  try {
    return { ...(await refresh()), stale: false };
  } catch (e) {
    console.warn(`${name}: ${e && e.message}`);   // readable with `wrangler tail`
    return null;
  }
}
