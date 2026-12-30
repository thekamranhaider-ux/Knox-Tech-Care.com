// SSRF-safe fetching for Knox Website Doctor. Adapted from api/seo-check.js (which is left untouched).
const dns = require('dns').promises;
const net = require('net');
const http = require('http');
const https = require('https');
const zlib = require('zlib');

const UA = 'KnoxWebsiteDoctor/1.0 (+https://www.knoxtechcare.com/website-doctor)';
// Local tests only. Ignored on Vercel so it can never open SSRF in a deployment.
const allowPrivate = () => process.env.WD_ALLOW_PRIVATE === '1' && !process.env.VERCEL;

const blocked = new net.BlockList();
[['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
 ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
 ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]].forEach(([a, p]) => blocked.addSubnet(a, p, 'ipv4'));
// For IPv6 only global unicast (2000::/3) is allowed, minus tunnels that can embed private IPv4.
const global6 = new net.BlockList(); global6.addSubnet('2000::', 3, 'ipv6');
[['2001::', 32], ['2002::', 16], ['2001:db8::', 32]].forEach(([a, p]) => blocked.addSubnet(a, p, 'ipv6'));

function isBlockedIp(ip) {
  if (net.isIPv4(ip)) return blocked.check(ip, 'ipv4');
  if (net.isIPv6(ip)) return !global6.check(ip, 'ipv6') || blocked.check(ip, 'ipv6');
  return true;
}

class UserError extends Error {}

function cleanUrl(input) {
  let s = String(input || '').trim();
  const bad = () => new UserError('Please enter a valid web address.');
  if (!s || s.length > 2048 || /\s/.test(s)) throw bad();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch (e) { throw bad(); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new UserError('Only http and https addresses are supported.');
  if (u.username || u.password) throw new UserError('Addresses with a username or password are not supported.');
  u.hash = '';
  if (!allowPrivate()) {
    if (u.port && u.port !== '80' && u.port !== '443') throw new UserError('Only the standard web ports (80 and 443) are supported.');
    const h = u.hostname.toLowerCase().replace(/\.$/, '');
    if ((!h.includes('.') && !h.includes(':')) || /(^|\.)(localhost|local|internal|home\.arpa)$/.test(h)) throw new UserError('That address is not a public website.');
  }
  return u;
}

async function resolvePublic(host) {
  const bare = host.replace(/^\[|\]$/g, '');
  let list;
  try { list = net.isIP(bare) ? [{ address: bare }] : await dns.lookup(bare, { all: true }); }
  catch (e) { throw new UserError('We could not find that website.'); }
  if (!list.length) throw new UserError('We could not find that website.');
  if (!allowPrivate() && list.some((r) => isBlockedIp(r.address))) throw new UserError('That address is not a public website.');
  return (list.find((r) => net.isIPv4(r.address)) || list[0]).address;
}

function once(u, ip, { method, timeout, maxBytes }) {
  return new Promise((resolve, reject) => {
    const lib = u.protocol === 'https:' ? https : http;
    const family = net.isIPv6(ip) ? 6 : 4;
    let done = false;
    const finish = (fn, v) => { if (!done) { done = true; clearTimeout(timer); fn(v); } };
    const req = lib.request({
      protocol: u.protocol, hostname: u.hostname.replace(/^\[|\]$/g, ''), port: u.port || undefined, path: u.pathname + u.search, method, agent: false,
      // connect to the address that was validated (no DNS rebinding)
      lookup: (h, o, cb) => (o && o.all ? cb(null, [{ address: ip, family }]) : cb(null, ip, family)),
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,application/xml,text/plain,*/*;q=0.5', 'Accept-Encoding': 'gzip, br' }
    }, (res) => {
      const out = { status: res.statusCode, headers: res.headers, body: '', truncated: false };
      if (method === 'HEAD' || (out.status >= 300 && out.status < 400)) { res.destroy(); return finish(resolve, out); }
      const enc = String(res.headers['content-encoding'] || '').toLowerCase();
      const stream = enc === 'gzip' ? res.pipe(zlib.createGunzip()) : enc === 'br' ? res.pipe(zlib.createBrotliDecompress()) : res;
      const chunks = []; let size = 0;
      const end = () => { out.body = Buffer.concat(chunks).toString('utf8'); finish(resolve, out); };
      stream.on('data', (c) => {
        if (done) return;
        if (size + c.length > maxBytes) { chunks.push(c.subarray(0, maxBytes - size)); out.truncated = true; end(); req.destroy(); return; }
        size += c.length; chunks.push(c);
      });
      stream.on('end', end);
      stream.on('error', () => finish(reject, new UserError('The website sent a response we could not read.')));
      res.on('error', () => finish(reject, new UserError('The connection was interrupted.')));
      res.on('aborted', () => finish(reject, new UserError('The connection was interrupted.')));
    });
    const timer = setTimeout(() => { finish(reject, new UserError('The website took too long to respond.')); req.destroy(); }, timeout);
    req.on('error', (e) => finish(reject, new UserError(/CERT|SSL|TLS|certificate/i.test(e.code + e.message) ? 'The website has an HTTPS certificate problem.' : 'We could not reach that website.')));
    req.end();
  });
}

// Follows redirects, validating every hop. One retry on a network failure.
async function safeFetch(start, { method = 'GET', timeout = 8000, maxBytes = 1024 * 1024, maxRedirects = 4, retries = 1 } = {}) {
  let u = typeof start === 'string' ? cleanUrl(start) : start;
  const chain = []; const t0 = Date.now();
  for (let i = 0; i <= maxRedirects; i++) {
    const ip = await resolvePublic(u.hostname);
    let r;
    for (let a = 0; ; a++) {
      try { r = await once(u, ip, { method, timeout, maxBytes }); break; }
      catch (e) { if (a >= retries || /certificate/.test(e.message)) throw e; }
    }
    if (r.status >= 300 && r.status < 400 && r.headers.location) {
      chain.push({ url: u.href, status: r.status });
      let next; try { next = new URL(r.headers.location, u).href; } catch (e) { throw new UserError('The website sent an invalid redirect.'); }
      u = cleanUrl(next);
      continue;
    }
    return { ...r, url: u, chain, ms: Date.now() - t0 };
  }
  throw new UserError('Too many redirects.');
}

module.exports = { UA, UserError, isBlockedIp, cleanUrl, safeFetch };
