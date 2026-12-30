// POST {report, signature} -> {id}   GET ?id= -> {report}
const crypto = require('crypto');
const store = require('../_wd/store');
const { send, originOk, clientIp, readBody } = require('../_wd/http');

module.exports = async (req, res) => {
  if (!store.enabled()) return send(res, 503, { error: 'Sharing is not configured on this server yet.' });
  try {
    if (req.method === 'GET') {
      const id = new URL(req.url, 'http://x').searchParams.get('id') || '';
      if (!/^[A-Za-z0-9_-]{22}$/.test(id)) return send(res, 404, { error: 'Report not found.' });
      if (await store.limited('g:' + clientIp(req), 60, 60)) return send(res, 429, { error: 'Too many requests.' });
      const report = await store.redis(['GET', 'wd:r:' + id]);
      return report ? send(res, 200, { report }) : send(res, 404, { error: 'This report does not exist or has expired.' });
    }
    if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return send(res, 405, { error: 'Method not allowed.' }); }
    if (!originOk(req)) return send(res, 403, { error: 'This tool can only be used from knoxtechcare.com.' });
    if (await store.limited('s:' + clientIp(req), 10, 3600)) return send(res, 429, { error: 'Too many share links. Try again later.' });
    const { report, signature } = readBody(req);
    if (typeof report !== 'string' || report.length > 500000 || !store.verify(report, signature)) return send(res, 400, { error: 'This report could not be verified. Please run the audit again.' });
    const id = crypto.randomBytes(16).toString('base64url');
    await store.redis(['SET', 'wd:r:' + id, report, 'EX', store.days() * 86400]);
    return send(res, 200, { id, days: store.days() });
  } catch (e) {
    console.error('wd share failed', e && e.message);
    return send(res, 502, { error: 'Report storage is temporarily unavailable.' });
  }
};
