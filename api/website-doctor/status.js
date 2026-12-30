const { serviceReport } = require('../_wd/services');
const store = require('../_wd/store');
const { send, clientIp } = require('../_wd/http');
let last = null;

module.exports = async (req, res) => {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return send(res, 405, { error: 'Method not allowed.' }); }
  if (await store.limited('st:' + clientIp(req), 20, 60)) return send(res, 429, { error: 'Too many requests.' });
  if (!last || Date.now() - last.at > 60000) last = { at: Date.now(), services: await serviceReport() };
  return send(res, 200, { checkedAt: new Date(last.at).toISOString(), services: last.services });
};
