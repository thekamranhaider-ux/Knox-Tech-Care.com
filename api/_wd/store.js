// Optional Upstash Redis (REST) for share links and cross-instance rate limits. Uses WD_ prefixed or standard variables.
const crypto = require('crypto');
const cfg = () => ({ url: process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN });
const enabled = () => !!(cfg().url && cfg().token);
async function redis(cmd) {
  const { url, token } = cfg();
  const r = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(5000), headers: { authorization: 'Bearer ' + token }, body: JSON.stringify(cmd) });
  if (!r.ok) throw new Error('storage ' + r.status);
  return (await r.json()).result;
}
// Persistent report storage: Supabase (database) first, else Upstash Redis, else none.
const sb = () => ({ url: (process.env.SUPABASE_URL || '').replace(/\/$/, ''), key: process.env.SUPABASE_SERVICE_ROLE_KEY });
const backend = () => (sb().url && sb().key ? 'supabase' : enabled() ? 'redis' : null);
async function supabase(path, init = {}) {
  const { url, key } = sb();
  const headers = { apikey: key, 'content-type': 'application/json', ...init.headers };
  if (key.startsWith('eyJ')) headers.authorization = 'Bearer ' + key; // legacy JWT keys
  const r = await fetch(url + '/rest/v1/' + path, { ...init, headers, signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error('storage ' + r.status);
  return r;
}
const days = () => Math.min(365, Math.max(1, parseInt(process.env.WD_REPORT_DAYS, 10) || 30));
async function loadReport(id) {
  if (backend() === 'supabase') {
    const rows = await (await supabase('wd_reports?select=report&id=eq.' + encodeURIComponent(id) + '&expires_at=gt.' + new Date().toISOString())).json();
    return rows[0]?.report ?? null;
  }
  return redis(['GET', 'wd:r:' + id]);
}
// Saves, then reads back, so a link is only handed out when the report can really be retrieved.
async function saveReport(id, report) {
  if (backend() === 'supabase') await supabase('wd_reports', { method: 'POST', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ id, report, expires_at: new Date(Date.now() + days() * 86400000).toISOString() }) });
  else await redis(['SET', 'wd:r:' + id, report, 'EX', days() * 86400]);
  if ((await loadReport(id)) !== report) throw new Error('storage read-back failed');
}

// Reports are signed so only reports produced by this server can be shared.
const secret = () => process.env.WD_SHARE_SECRET || sb().key || cfg().token || '';
const sign = (text) => crypto.createHmac('sha256', secret()).update(text).digest('hex');
const verify = (text, sig) => typeof sig === 'string' && /^[0-9a-f]{64}$/.test(sig) && !!secret() && crypto.timingSafeEqual(Buffer.from(sign(text)), Buffer.from(sig));

// Short-lived result cache: Redis when configured, otherwise this server instance only.
const cache = new Map();
const ck = (url) => 'wd:c:' + crypto.createHash('sha256').update(url).digest('hex');
async function cacheGet(url) {
  if (enabled()) try { const v = await redis(['GET', ck(url)]); if (v) return v; } catch (e) { /* use memory */ }
  const hit = cache.get(ck(url)); return hit && hit.until > Date.now() ? hit.value : null;
}
async function cacheSet(url, value, seconds = 600) {
  if (cache.size > 50) cache.clear();
  cache.set(ck(url), { value, until: Date.now() + seconds * 1000 });
  if (enabled()) try { await redis(['SET', ck(url), value, 'EX', seconds]); } catch (e) { /* optional */ }
}

const mem = new Map();
async function limited(key, max, seconds) {
  if (enabled()) {
    try {
      const k = 'wd:rl:' + crypto.createHash('sha256').update(key).digest('hex').slice(0, 24) + ':' + Math.floor(Date.now() / (seconds * 1000));
      const n = await redis(['INCR', k]); if (n === 1) await redis(['EXPIRE', k, seconds]);
      return n > max;
    } catch (e) { /* fall back to memory */ }
  }
  const now = Date.now(); const list = (mem.get(key) || []).filter((t) => now - t < seconds * 1000); list.push(now); mem.set(key, list);
  if (mem.size > 5000) mem.clear();
  return list.length > max;
}
module.exports = { enabled, redis, backend, supabase, loadReport, saveReport, sign, verify, days, limited, cacheGet, cacheSet };
