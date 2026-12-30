const { UserError, cleanUrl } = require('../_wd/net');
const { crawl } = require('../_wd/crawl');
const { runChecks, scoreChecks } = require('../_wd/audit');
const { pageSpeed } = require('../_wd/psi');
const { diagnose } = require('../_wd/ai');
const store = require('../_wd/store');
const { send, originOk, clientIp, readBody } = require('../_wd/http');

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { error: 'Method not allowed.' }); }
  if (!originOk(req)) return send(res, 403, { error: 'This tool can only be used from knoxtechcare.com.' });
  const body = readBody(req);
  if (body.website) return send(res, 400, { error: 'Request rejected.' }); // honeypot
  const started = Date.now();
  try {
    const url = cleanUrl(body.url);
    if (await store.limited('m:' + clientIp(req), 3, 60) || await store.limited('d:' + clientIp(req), 20, 86400))
      return send(res, 429, { error: 'You have reached the fair use limit. Please try again later.' });
    if (await store.limited('global', Math.max(1, +process.env.WD_DAILY_LIMIT || 300), 86400))
      return send(res, 429, { error: 'The free daily capacity is used up. Please try again tomorrow.' });
    const respond = (json, cached) => send(res, 200, { report: json, cached, signature: store.backend() ? store.sign(json) : null, sharing: !!store.backend(), retentionDays: store.days() });
    const hit = await store.cacheGet(url.href);
    if (hit) return respond(hit, true);
    const psiPromise = pageSpeed(url.href, 40000).catch(() => ({ available: false, reason: 'PageSpeed could not be reached.' }));
    const data = await crawl(String(body.url).trim(), { deadline: started + 25000 });
    const checks = runChecks(data);
    const [psi, ai] = await Promise.all([psiPromise, diagnose(data, checks, Math.max(5000, 55000 - (Date.now() - started))).catch(() => ({ available: false, reason: 'The AI service could not be reached.' }))]);
    const report = {
      version: 1, url: data.url, date: new Date().toISOString(), pagesScanned: data.pages.map((p) => p.url), pageLimit: data.maxPages,
      skippedByRobots: data.skippedByRobots, ...scoreChecks(checks, psi), checks, performance: psi, ai
    };
    const json = JSON.stringify(report);
    if (psi.available && ai.available) await store.cacheSet(url.href, json);
    return respond(json, false);
  } catch (e) {
    if (e instanceof UserError) return send(res, 400, { error: e.message });
    console.error('wd audit failed', e && e.name, e && e.message);
    return send(res, 500, { error: 'The audit failed unexpectedly. Please try again.' });
  }
};
module.exports.config = { maxDuration: 60 };
