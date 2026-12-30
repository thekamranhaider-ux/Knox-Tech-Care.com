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
// Reports are signed so only reports produced by this server can be shared.
const secret = () => process.env.WD_SHARE_SECRET || cfg().token || '';
const sign = (text) => crypto.createHmac('sha256', secret()).update(text).digest('hex');
const verify = (text, sig) => typeof sig === 'string' && sig.length === 64 && secret() && crypto.timingSafeEqual(Buffer.from(sign(text)), Buffer.from(sig.padEnd(64).slice(0, 64)));
const days = () => Math.min(365, Math.max(1, parseInt(process.env.WD_REPORT_DAYS, 10) || 30));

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
module.exports = { enabled, redis, sign, verify, days, limited };
