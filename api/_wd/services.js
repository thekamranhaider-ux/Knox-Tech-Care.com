// Dependency report. Never returns keys, URLs or raw errors.
const store = require('./store');
const ok = async (fn) => { try { await fn(); return true; } catch (e) { return false; } };

async function serviceReport() {
  const out = [];
  const add = (name, state, detail) => out.push({ name, state, detail });
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) add('Claude AI diagnosis', 'missing', 'ANTHROPIC_API_KEY is not set. All other checks still work.');
  else {
    const good = await ok(async () => { const r = await fetch(process.env.WD_MODELS_URL || 'https://api.anthropic.com/v1/models?limit=1', { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, signal: AbortSignal.timeout(5000) }); if (!r.ok) throw new Error(); });
    add('Claude AI diagnosis', good ? 'configured' : 'unavailable', good ? 'Key accepted. Credit and model access are only proven by a real audit.' : 'A key is set but the service rejected it or did not respond.');
  }
  add('Google PageSpeed Insights', process.env.PAGESPEED_API_KEY ? 'configured' : 'optional',
    (process.env.PAGESPEED_API_KEY ? 'API key set.' : 'No key set; keyless requests are attempted and may hit quota.') + ' Not tested by this page; each report shows the real result.');
  const redisSet = store.enabled();
  const redisOk = redisSet && await ok(() => store.redis(['PING']));
  add('Upstash Redis (rate limits, cache)', redisOk ? 'configured' : redisSet ? 'unavailable' : 'optional', redisOk ? 'Connected.' : (redisSet ? 'Not reachable. ' : 'Not set. ') + 'Using in-memory limits and cache, which reset and are per server instance.');
  const kind = store.backend();
  if (!kind) add('Report sharing storage', 'missing', 'No Supabase or Redis configured. Share links are off; PDF download works.');
  else {
    const good = kind === 'supabase' ? await ok(() => store.supabase('wd_reports?select=id&limit=1')) : redisOk;
    add('Report sharing storage', good ? 'configured' : 'unavailable', (kind === 'supabase' ? 'Supabase database' : 'Upstash Redis') + (good ? ' is reachable.' : ' is set but not working. Share links will fail.'));
  }
  return out;
}
module.exports = { serviceReport };
