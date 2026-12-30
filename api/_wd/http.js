const ORIGINS = ['www.knoxtechcare.com', 'knoxtechcare.com'];
function send(res, code, obj) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.end(JSON.stringify(obj));
}
function originOk(req) {
  if (process.env.WD_ALLOW_PRIVATE === '1' && !process.env.VERCEL) return true;
  try {
    const h = new URL(req.headers.origin || '').hostname;
    return ORIGINS.includes(h) || [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL].includes(h);
  } catch (e) { return false; }
}
const clientIp = (req) => String(req.headers['x-real-ip'] || String(req.headers['x-forwarded-for'] || '').split(',').pop() || req.socket?.remoteAddress || 'unknown').trim();
function readBody(req) {
  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = null; } }
  return b && typeof b === 'object' ? b : {};
}
module.exports = { send, originOk, clientIp, readBody };
