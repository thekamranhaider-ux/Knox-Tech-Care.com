// Knox Tech Care - Website SEO Checker (serverless function, no third-party services, no AI).
// Fetches one public page server-side and reports on-page SEO signals.
const dns = require('dns').promises;
const net = require('net');
const http = require('http');
const https = require('https');

const MAX_BYTES = 1024 * 1024;     // 1 MB of HTML
const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 8000;
const ALLOW_PRIVATE = process.env.SEO_CHECK_ALLOW_PRIVATE === '1'; // local tests only; never set in production

const blocked = new net.BlockList();
[
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]
].forEach(([a, p]) => blocked.addSubnet(a, p, 'ipv4'));
[['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['2001:db8::', 32], ['100::', 64]]
  .forEach(([a, p]) => blocked.addSubnet(a, p, 'ipv6'));

function isBlockedIp(ip) {
  if (net.isIPv4(ip)) return blocked.check(ip, 'ipv4');
  if (net.isIPv6(ip)) {
    const m = ip.toLowerCase().match(/^(?:::ffff:|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/);
    if (m) return blocked.check(m[1], 'ipv4');
    const h = ip.toLowerCase().match(/^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (h) {
      const a = parseInt(h[1], 16), b = parseInt(h[2], 16);
      return blocked.check(`${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`, 'ipv4');
    }
    return blocked.check(ip, 'ipv6');
  }
  return true;
}

function cleanUrl(input) {
  let s = String(input || '').trim();
  if (!s || s.length > 2048) throw new Error('Please enter a valid web address.');
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch (e) { throw new Error('Please enter a valid web address.'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Only http and https addresses are supported.');
  if (u.username || u.password) throw new Error('Addresses with a username or password are not supported.');
  const port = u.port || (u.protocol === 'https:' ? '443' : '80');
  if (!ALLOW_PRIVATE && port !== '80' && port !== '443') throw new Error('Only the standard web ports (80 and 443) are supported.');
  const host = u.hostname.toLowerCase();
  if (!ALLOW_PRIVATE && (!host.includes('.') && !host.includes(':') || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')))
    throw new Error('That address is not a public website.');
  return u;
}

async function resolvePublic(host) {
  const bare = host.replace(/^\[|\]$/g, '');
  const list = net.isIP(bare) ? [{ address: bare }] : await dns.lookup(bare, { all: true });
  if (!list.length) throw new Error('We could not find that website.');
  if (!ALLOW_PRIVATE) for (const r of list) if (isBlockedIp(r.address)) throw new Error('That address is not a public website.');
  return list[0].address;
}

function fetchOnce(u, ip) {
  return new Promise((resolve, reject) => {
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request({
      protocol: u.protocol, hostname: u.hostname.replace(/^\[|\]$/g, ''), port: u.port || undefined,
      path: u.pathname + u.search, method: 'GET', timeout: TIMEOUT_MS,
      // pin the connection to the address we already validated (prevents DNS rebinding)
      lookup: (h, o, cb) => (o && o.all ? cb(null, [{ address: ip, family: net.isIPv6(ip) ? 6 : 4 }]) : cb(null, ip, net.isIPv6(ip) ? 6 : 4)),
      headers: { 'User-Agent': 'KnoxTechCareSEOChecker/1.0 (+https://www.knoxtechcare.com/free-ai-tools/seo-checker.html)', 'Accept': 'text/html,application/xhtml+xml', 'Accept-Encoding': 'identity' }
    }, (res) => {
      const status = res.statusCode;
      if (status >= 300 && status < 400 && res.headers.location) { res.resume(); return resolve({ status, location: res.headers.location, headers: res.headers }); }
      const type = String(res.headers['content-type'] || '');
      if (!/text\/html|application\/xhtml/i.test(type)) { res.destroy(); return reject(new Error('That address did not return an HTML web page.')); }
      const chunks = []; let size = 0; let truncated = false;
      res.on('data', (c) => { size += c.length; if (size > MAX_BYTES) { truncated = true; res.destroy(); } else chunks.push(c); });
      res.on('close', () => resolve({ status, headers: res.headers, body: Buffer.concat(chunks).toString('utf8'), truncated }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('The website took too long to respond.')));
    req.on('error', (e) => reject(e.message && /too long|HTML|public/.test(e.message) ? e : new Error('We could not reach that website.')));
    req.end();
  });
}

async function getPage(startUrl) {
  let u = startUrl; const chain = []; const started = Date.now();
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const ip = await resolvePublic(u.hostname);
    const r = await fetchOnce(u, ip);
    if (r.location) {
      chain.push({ url: u.href, status: r.status });
      if (i === MAX_REDIRECTS) throw new Error('Too many redirects.');
      u = cleanUrl(new URL(r.location, u).href);
      continue;
    }
    return { url: u, status: r.status, headers: r.headers, body: r.body, truncated: r.truncated, chain, ms: Date.now() - started };
  }
}

const dec = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, ' ').trim();
const strip = (s) => dec(String(s).replace(/<[^>]*>/g, ' '));
function attr(tag, name) { const m = tag.match(new RegExp('\\b' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i')); return m ? dec(m[1] ?? m[2] ?? m[3]) : null; }
function metas(html) { return (html.match(/<meta\b[^>]*>/gi) || []); }
function metaContent(html, key, val) { for (const t of metas(html)) if ((attr(t, key) || '').toLowerCase() === val) return attr(t, 'content'); return null; }

function analyze(page) {
  const html = page.body;
  const head = (html.match(/<head\b[\s\S]*?<\/head>/i) || [html.slice(0, 60000)])[0];
  const title = (head.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i) || [])[1];
  const desc = metaContent(head, 'name', 'description');
  const robots = metaContent(head, 'name', 'robots');
  const viewport = metaContent(head, 'name', 'viewport');
  let canonical = null;
  for (const t of (head.match(/<link\b[^>]*>/gi) || [])) if (/\bcanonical\b/i.test(attr(t, 'rel') || '')) { canonical = attr(t, 'href'); break; }
  const lang = attr((html.match(/<html\b[^>]*>/i) || [''])[0], 'lang');
  const body = html.replace(/<script\b[\s\S]*?<\/script>/gi, ' ').replace(/<style\b[\s\S]*?<\/style>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  const h1s = [...body.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) => strip(m[1])).filter(Boolean);
  const h2s = [...body.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)].map((m) => strip(m[1])).filter(Boolean);
  const imgs = body.match(/<img\b[^>]*>/gi) || [];
  const noAlt = imgs.filter((t) => attr(t, 'alt') === null).length;
  const emptyAlt = imgs.filter((t) => attr(t, 'alt') === '').length;
  let internal = 0, external = 0;
  for (const t of (body.match(/<a\b[^>]*>/gi) || [])) {
    const href = attr(t, 'href'); if (!href || /^(#|mailto:|tel:|javascript:)/i.test(href)) continue;
    try { new URL(href, page.url).hostname === page.url.hostname ? internal++ : external++; } catch (e) { /* ignore */ }
  }
  const jsonld = (html.match(/<script\b[^>]*application\/ld\+json[^>]*>/gi) || []).length;
  const words = strip(body.replace(/<head\b[\s\S]*?<\/head>/i, ' ')).split(' ').filter(Boolean).length;
  const og = { title: metaContent(head, 'property', 'og:title'), description: metaContent(head, 'property', 'og:description'), image: metaContent(head, 'property', 'og:image') };
  const twitter = metaContent(head, 'name', 'twitter:card');
  const xrobots = String(page.headers['x-robots-tag'] || '');

  const C = [];
  const add = (id, label, status, value, tip) => C.push({ id, label, status, value: value == null ? '' : String(value).slice(0, 300), tip });
  add('status', 'Page loads', page.status === 200 ? 'pass' : 'fail', 'HTTP ' + page.status, page.status === 200 ? 'The page responded normally.' : 'Search engines need a 200 response to index a page.');
  add('https', 'Secure connection (HTTPS)', page.url.protocol === 'https:' ? 'pass' : 'fail', page.url.protocol.replace(':', '').toUpperCase(), 'Use HTTPS so visitors and search engines trust the page.');
  add('redirects', 'Redirects', page.chain.length === 0 ? 'pass' : page.chain.length <= 1 ? 'pass' : 'warn', page.chain.length ? page.chain.length + ' redirect(s) before the final page' : 'None', 'Long redirect chains slow the page down and waste crawl effort.');
  const tl = title ? dec(title).length : 0;
  add('title', 'Title tag', !title ? 'fail' : (tl >= 30 && tl <= 60) ? 'pass' : 'warn', title ? dec(title) + ' (' + tl + ' characters)' : 'Missing', 'Aim for roughly 30 to 60 characters that describe the page and include your main topic.');
  const dl = desc ? desc.length : 0;
  add('description', 'Meta description', !desc ? 'fail' : (dl >= 70 && dl <= 160) ? 'pass' : 'warn', desc ? desc + ' (' + dl + ' characters)' : 'Missing', 'Aim for roughly 70 to 160 characters that make someone want to click.');
  add('h1', 'Main heading (H1)', h1s.length === 1 ? 'pass' : 'warn', h1s.length === 0 ? 'No H1 found' : h1s.length === 1 ? h1s[0] : h1s.length + ' H1 headings found', 'Use one clear H1 that says what the page is about.');
  add('h2', 'Subheadings (H2)', h2s.length ? 'pass' : 'warn', h2s.length + ' found', 'Subheadings break content into sections that are easier to read and scan.');
  add('canonical', 'Canonical tag', canonical ? 'pass' : 'warn', canonical || 'Missing', 'A canonical tag tells search engines which version of the page to index.');
  const noindex = /noindex/i.test(robots || '') || /noindex/i.test(xrobots);
  add('robots', 'Indexing allowed', noindex ? 'fail' : 'pass', noindex ? 'This page is set to noindex' : 'No noindex directive found', 'A noindex directive asks search engines to keep the page out of results.');
  add('viewport', 'Mobile viewport', viewport ? 'pass' : 'fail', viewport || 'Missing', 'Without a viewport tag the page may not display properly on phones.');
  add('lang', 'Language attribute', lang ? 'pass' : 'warn', lang || 'Missing', 'Add a lang attribute to the html tag, for example lang="en".');
  add('og', 'Social sharing tags (Open Graph)', (og.title && og.description && og.image) ? 'pass' : (og.title || og.description || og.image) ? 'warn' : 'warn', [og.title ? 'og:title' : null, og.description ? 'og:description' : null, og.image ? 'og:image' : null].filter(Boolean).join(', ') || 'None found', 'Open Graph tags control how the page looks when shared on social networks and chat apps.');
  add('twitter', 'Twitter/X card tag', twitter ? 'pass' : 'warn', twitter || 'Missing', 'Optional, but it improves link previews on X.');
  add('alt', 'Image alt text', !imgs.length ? 'pass' : noAlt === 0 ? 'pass' : 'warn', imgs.length ? imgs.length + ' images, ' + noAlt + ' without an alt attribute' + (emptyAlt ? ', ' + emptyAlt + ' with empty alt' : '') : 'No images found', 'Describe meaningful images in the alt attribute. Decorative images can use an empty alt.');
  add('links', 'Links on the page', (internal + external) ? 'pass' : 'warn', internal + ' internal, ' + external + ' external', 'Internal links help visitors and search engines find your other pages.');
  add('schema', 'Structured data (JSON-LD)', jsonld ? 'pass' : 'warn', jsonld ? jsonld + ' block(s) found' : 'None found', 'Structured data helps search engines understand the page. Not required for every page.');
  add('words', 'Amount of text', words >= 300 ? 'pass' : words >= 100 ? 'warn' : 'fail', words + ' words', 'Very thin pages often struggle to rank. There is no magic word count, but cover the topic properly.');
  const ok = C.filter((c) => c.status === 'pass').length, w = C.filter((c) => c.status === 'warn').length;
  return { finalUrl: page.url.href, score: Math.round(((ok + w * 0.5) / C.length) * 100), counts: { pass: ok, warn: w, fail: C.length - ok - w }, responseMs: page.ms, truncated: !!page.truncated, checks: C,
    headings: { h1: h1s.slice(0, 5), h2: h2s.slice(0, 12) } };
}

// Basic in-memory rate limit. Each serverless instance keeps its own counter, so this only slows casual abuse.
const hits = new Map();
function limited(ip) {
  const now = Date.now(), win = 60000, max = 8;
  const arr = (hits.get(ip) || []).filter((t) => now - t < win);
  arr.push(now); hits.set(ip, arr);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < win)) hits.delete(k);
  return arr.length > max;
}

function originOk(req) {
  if (ALLOW_PRIVATE) return true;
  const o = req.headers.origin || req.headers.referer || '';
  try {
    const h = new URL(o).hostname;
    return h === 'www.knoxtechcare.com' || h === 'knoxtechcare.com' || (process.env.VERCEL_URL && h === process.env.VERCEL_URL);
  } catch (e) { return false; }
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  const send = (code, obj) => { res.statusCode = code; res.end(JSON.stringify(obj)); };
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(405, { error: 'Method not allowed.' }); }
  if (!originOk(req)) return send(403, { error: 'This tool can only be used from knoxtechcare.com.' });
  const xf = String(req.headers['x-forwarded-for'] || '').split(',');
  const ip = (xf[xf.length - 1] || req.socket.remoteAddress || 'unknown').trim();
  if (limited(ip)) return send(429, { error: 'Too many checks. Please wait a minute and try again.' });
  try {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
    const u = cleanUrl(body && body.url);
    const page = await getPage(u);
    return send(200, analyze(page));
  } catch (e) {
    return send(400, { error: e && e.message ? e.message : 'Something went wrong.' });
  }
};
module.exports._test = { isBlockedIp, cleanUrl, analyze };
