// Run: node --test api/_wd/test.js   (local fixture server; no real network)
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { isBlockedIp, cleanUrl, safeFetch } = require('./net');
const { parsePage } = require('./parse');
const { crawl, parseRobots, allowed } = require('./crawl');
const { runChecks, scoreChecks } = require('./audit');
const { diagnose, valid, SCHEMA, redact } = require('./ai');
const { pageSpeed } = require('./psi');

test('SSRF: private addresses and odd URLs are refused', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '192.168.1.1', '172.20.0.1', '::1', '::ffff:127.0.0.1', 'fd00::1', 'fe80::1', '64:ff9b::a00:1', '2002:7f00:1::', '0.0.0.0']) assert.ok(isBlockedIp(ip), ip);
  assert.ok(!isBlockedIp('8.8.8.8')); assert.ok(!isBlockedIp('2606:4700::1111'));
  for (const u of ['file:///etc/passwd', 'ftp://a.com', 'http://localhost', 'http://a.internal', 'http://user:p@a.com', 'http://a.com:22', '', 'a b']) assert.throws(() => cleanUrl(u), u);
  for (const u of ['http://127.0.0.1', 'http://2130706433', 'http://[::1]']) await assert.rejects(safeFetch(u), /public website/, u);
});

test('robots rules', () => {
  const r = parseRobots('User-agent: *\nDisallow: /p\nAllow: /p/ok\nDisallow: /*.pdf$\n\nUser-agent: GPTBot\nDisallow: /');
  assert.ok(!allowed(r, 'x', '/p/no')); assert.ok(allowed(r, 'x', '/p/ok')); assert.ok(!allowed(r, 'x', '/a.pdf')); assert.ok(!allowed(r, 'GPTBot', '/'));
});

test('empty category is null and missing PageSpeed never scores 100', () => {
  const s = scoreChecks([{ category: 'seo', severity: 'high', status: 'pass' }], { available: false });
  assert.equal(s.categories.find((c) => c.id === 'performance').score, null);
  assert.equal(s.categories.find((c) => c.id === 'security').score, null);
  assert.equal(s.coverage, 22);
  assert.equal(scoreChecks([], null).overall, null);
});

test('AI: unavailable without a key, schema enforced, contact data redacted', async () => {
  delete process.env.ANTHROPIC_API_KEY;
  assert.equal((await diagnose({}, [], 1000)).available, false);
  assert.equal(valid({ executiveSummary: 'x' }, SCHEMA), false);
  assert.equal(redact('a@b.com +1 215-946-9400'), '[email] [phone]');
});

const listen = (fn) => new Promise((r) => { const s = http.createServer(fn).listen(0, '127.0.0.1', () => r(s)); });

test('AI and PageSpeed responses are handled (mock services)', async () => {
  const good = { executiveSummary: 's', mainProblems: [], quickWins: [], actionPlan: [], homepageImprovements: [], suggestedTitle: 't', suggestedMetaDescription: 'd', suggestedCtas: [], contentAssessment: { clarity: 'c', readability: 'r', relevance: 'r', organization: 'o', missingInformation: [], opportunities: [] } };
  const s = await listen((q, res) => {
    if (q.url.startsWith('/psi')) { res.statusCode = 429; return res.end(); }
    res.end(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(good) }] }));
  });
  const base = 'http://127.0.0.1:' + s.address().port;
  process.env.ANTHROPIC_API_KEY = 'test'; process.env.WD_CLAUDE_URL = base + '/ai'; process.env.WD_PSI_URL = base + '/psi';
  const ai = await diagnose({ url: 'u', pages: [] }, [], 8000);
  assert.equal(ai.available, true);
  assert.match((await pageSpeed('https://a.com', 3000)).reason, /quota/);
  delete process.env.ANTHROPIC_API_KEY; s.close();
});

test('crawl and audit a fixture site, including redirects, robots and broken links', async () => {
  process.env.WD_ALLOW_PRIVATE = '1';
  const page = (body, head = '') => `<!doctype html><html lang="en"><head><title>A fixture page title that is long enough</title>${head}</head><body><main>${body}</main></body></html>`;
  const s = await listen((q, res) => {
    const send = (code, type, b) => { res.writeHead(code, { 'content-type': type }); res.end(b); };
    if (q.url === '/start') { res.writeHead(301, { location: '/' }); return res.end(); }
    if (q.url === '/robots.txt') return send(200, 'text/plain', 'User-agent: *\nDisallow: /private');
    if (q.url === '/') return send(200, 'text/html', page('<h1>Welcome to the fixture</h1><a href="/two">Two</a><a href="/gone">Gone</a><a href="/private">P</a><img src="a.png"><input type="text"><!-- <img> -->'));
    if (q.url === '/two') return send(200, 'text/html', page('<h1>Two</h1><a href="/">Contact us</a>', '<meta name="robots" content="noindex">'));
    if (q.url === '/loop') { res.writeHead(302, { location: '/loop' }); return res.end(); }
    if (q.url === '/big') return send(200, 'text/html', 'x'.repeat(5000));
    send(404, 'text/html', 'no');
  });
  const base = 'http://127.0.0.1:' + s.address().port;
  const data = await crawl(base + '/start');
  assert.equal(data.pages.length, 2); assert.equal(data.skippedByRobots, 1);
  assert.deepEqual(data.broken.map((b) => new URL(b.url).pathname), ['/gone']);
  const checks = runChecks(data), by = (id) => checks.find((c) => c.id === id);
  assert.equal(by('alt').status, 'fail'); assert.equal(by('labels').status, 'fail'); assert.equal(by('indexable').status, 'warn');
  assert.equal(by('sitemap').status, 'fail'); assert.equal(by('https').status, 'fail');
  assert.equal(new Set(checks.map((c) => c.id)).size, checks.length);
  const score = scoreChecks(checks, { available: false });
  assert.ok(score.overall > 0 && score.overall < 100);
  await assert.rejects(safeFetch(base + '/loop'), /redirects/);
  assert.equal((await safeFetch(base + '/big', { maxBytes: 100 })).body.length, 100);
  await assert.rejects(crawl(base + '/private'), /robots/);
  await assert.rejects(crawl(base + '/nothing'), /404/);
  delete process.env.WD_ALLOW_PRIVATE; s.close();
});

test('parser handles hostile input quickly', () => {
  const t = Date.now();
  for (const bad of ['<a ', '<h1>', '<!--', '<script', '<', '<p>']) parsePage(bad.repeat(Math.floor(200000 / bad.length)) + '&#99999999;', 'https://a.com');
  const p = parsePage('<title>T</title><body><h2>B</h2><p>x</p><a href="/y" title="a>b">Go</a><script><h1>no</h1></script>', 'https://a.com');
  assert.equal(p.title, 'T'); assert.deepEqual(p.headings.map((h) => h.text), ['B']); assert.equal(p.internal.length, 1);
  assert.ok(Date.now() - t < 15000, String(Date.now() - t));
});

test('graceful degradation: no services, then database storage (mock)', async () => {
  for (const k of ['ANTHROPIC_API_KEY', 'PAGESPEED_API_KEY', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'KV_REST_API_URL', 'KV_REST_API_TOKEN']) delete process.env[k];
  const store = require('./store'); const { serviceReport } = require('./services');
  assert.equal(store.backend(), null);
  assert.deepEqual((await serviceReport()).map((s) => s.state), ['missing', 'optional', 'optional', 'missing']);
  await store.cacheSet('u', 'v'); assert.equal(await store.cacheGet('u'), 'v');
  const rows = new Map(); let lose = false;
  const s = await listen((q, res) => {
    let b = ''; q.on('data', (c) => (b += c)); q.on('end', () => {
      if (q.method === 'POST') { const r = JSON.parse(b); if (!lose) rows.set(r.id, r.report); res.statusCode = 201; return res.end(); }
      const id = (new URL(q.url, 'http://x').searchParams.get('id') || '').slice(3);
      res.end(JSON.stringify(rows.has(id) ? [{ report: rows.get(id) }] : []));
    });
  });
  process.env.SUPABASE_URL = 'http://127.0.0.1:' + s.address().port; process.env.SUPABASE_SERVICE_ROLE_KEY = 'k';
  await store.saveReport('a', 'report'); assert.equal(await store.loadReport('a'), 'report');
  lose = true; await assert.rejects(store.saveReport('b', 'x'), /read-back/);
  assert.ok(store.verify('t', store.sign('t'))); assert.ok(!store.verify('t', 'é'.repeat(64)));
  s.close(); assert.equal((await serviceReport())[3].state, 'unavailable');
});
