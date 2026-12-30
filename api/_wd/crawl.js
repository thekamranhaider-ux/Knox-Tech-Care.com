const { safeFetch, cleanUrl, UserError } = require('./net');
const { parsePage } = require('./parse');

const num = (v, d, min, max) => Math.min(max, Math.max(min, parseInt(v, 10) || d));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Minimal robots.txt: groups, Allow/Disallow with * and $, longest rule wins.
function parseRobots(txt) {
  const groups = []; let cur = null, lastUA = false; const sitemaps = [];
  for (const raw of String(txt).split(/\r?\n/).slice(0, 2000)) {
    const m = raw.replace(/#.*/, '').match(/^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i);
    if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2];
    if (k === 'sitemap') sitemaps.push(v);
    else if (k === 'user-agent') { if (!lastUA) groups.push(cur = { agents: [], rules: [] }); cur.agents.push(v.toLowerCase()); lastUA = true; }
    else { lastUA = false; if (cur && (k === 'allow' || k === 'disallow') && v) cur.rules.push({ allow: k === 'allow', path: v.slice(0, 300) }); }
  }
  return { groups, sitemaps };
}
// Linear wildcard matcher (no regex built from remote input).
function ruleMatches(rule, path) {
  const anchored = rule.endsWith('$'); const parts = (anchored ? rule.slice(0, -1) : rule).split('*');
  if (!path.startsWith(parts[0])) return false;
  let pos = parts[0].length;
  for (let i = 1; i < parts.length; i++) {
    if (anchored && i === parts.length - 1) return path.length - parts[i].length >= pos && path.endsWith(parts[i]);
    const at = path.indexOf(parts[i], pos); if (at < 0) return false; pos = at + parts[i].length;
  }
  return !anchored || pos === path.length;
}
function allowed(robots, agent, path) {
  const a = agent.toLowerCase();
  let gs = robots.groups.filter((g) => g.agents.some((x) => x !== '*' && a.includes(x)));
  if (!gs.length) gs = robots.groups.filter((g) => g.agents.includes('*'));
  let best = null;
  for (const r of gs.flatMap((g) => g.rules)) if (ruleMatches(r.path, path) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) best = r;
  return !best || best.allow;
}

async function pool(items, size, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
}
const soft = async (p) => { try { return await p; } catch (e) { return null; } };

async function crawl(input, { deadline = Date.now() + 30000 } = {}) {
  const maxPages = num(process.env.WD_MAX_PAGES, 8, 1, 25);
  let start = cleanUrl(input);
  const given = /^[a-z][a-z0-9+.-]*:\/\//i.test(String(input).trim());
  let home;
  try { home = await safeFetch(start); }
  catch (e) {
    if (given || !/reach|certificate|interrupted|too long/.test(e.message)) throw e;
    start = cleanUrl('http://' + String(input).trim()); home = await safeFetch(start);
  }
  const origin = home.url.origin;
  const rb = await soft(safeFetch(origin + '/robots.txt', { maxBytes: 200000, timeout: 5000 }));
  const robotsOk = !!rb && rb.status === 200 && !/<html/i.test(rb.body.slice(0, 500));
  const robots = parseRobots(robotsOk ? rb.body : '');
  if (rb && rb.status >= 500) throw new UserError('This site\'s robots.txt returns a server error, so we did not crawl it.');
  const can = (u) => allowed(robots, 'KnoxWebsiteDoctor', u.pathname + u.search);
  if (!can(home.url)) throw new UserError('This website\'s robots.txt does not allow our scanner to read that page.');
  if (home.status >= 400) throw new UserError('The page returned HTTP ' + home.status + ', so there is nothing to audit. Check the address.');
  if (!/html/i.test(home.headers['content-type'] || '')) throw new UserError('That address did not return an HTML web page.');

  let sitemap = { found: false, url: null, urls: [], index: false };
  for (const s of [...robots.sitemaps.slice(0, 2), origin + '/sitemap.xml']) {
    const r = await soft(safeFetch(s, { maxBytes: 1024 * 1024, timeout: 5000 }));
    if (r && r.status === 200 && /<(urlset|sitemapindex)\b/i.test(r.body)) {
      const urls = [...r.body.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].slice(0, 5000).map((m) => m[1].replace(/&amp;/g, '&'));
      sitemap = { found: true, url: r.url.href, urls, index: /<sitemapindex\b/i.test(r.body) }; break;
    }
  }

  const first = parsePage(home.body, home.url.href, home.headers);
  const pages = [{ ...first, status: home.status, ms: home.ms }];
  const seen = new Set([home.url.href]); const skipped = [];
  const queue = [...first.internal, ...(sitemap.index ? [] : sitemap.urls)].filter((h) => {
    let u; try { u = new URL(h); } catch (e) { return false; }
    if (u.origin !== origin || seen.has(u.href) || /\.(png|jpe?g|gif|webp|svg|pdf|zip|mp4|css|js|xml|txt|ico)$/i.test(u.pathname)) return false;
    seen.add(u.href);
    if (!can(u)) { skipped.push(u.href); return false; }
    return true;
  });
  const statuses = new Map([[home.url.href, home.status]]);
  await pool(queue.slice(0, maxPages - 1), 3, async (href) => {
    if (Date.now() > deadline) return;
    const r = await soft(safeFetch(href, { timeout: 6000 }));
    if (!r) return;
    statuses.set(href, r.status);
    if (r.status === 200 && r.url.origin === origin && /html/i.test(r.headers['content-type'] || '')) pages.push({ ...parsePage(r.body, r.url.href, r.headers), status: 200, ms: r.ms });
    await sleep(150);
  });

  // Broken link check (HEAD, falling back to GET). Only 404/410/5xx count as broken.
  const toCheck = [...new Set(pages.flatMap((p) => [...p.internal, ...p.external]))].filter((h) => !statuses.has(h) && (!h.startsWith(origin) || can(new URL(h)))).slice(0, 30);
  await pool(toCheck, 4, async (href) => {
    if (Date.now() > deadline) return;
    let r = await soft(safeFetch(href, { method: 'HEAD', timeout: 4000, retries: 0 }));
    if (r && r.status >= 400) r = await soft(safeFetch(href, { timeout: 4000, maxBytes: 2000, retries: 0 }));
    if (r) statuses.set(href, r.status);
  });
  const broken = [...statuses].filter(([, s]) => s === 404 || s === 410 || s >= 500).map(([url, status]) => ({ url, status }));

  const httpUrl = 'http://' + home.url.host + '/';
  const plain = home.url.protocol === 'https:' ? await soft(safeFetch(httpUrl, { method: 'HEAD', timeout: 5000 })) : null;
  const llms = await soft(safeFetch(origin + '/llms.txt', { maxBytes: 100000, timeout: 4000 }));
  return {
    url: home.url.href, origin, pages, home: { headers: home.headers, chain: home.chain, ms: home.ms, truncated: home.truncated },
    https: home.url.protocol === 'https:',
    httpRedirects: plain ? plain.url.protocol === 'https:' : null,
    robots: { found: robotsOk, data: robots }, sitemap, broken, linksChecked: statuses.size, skippedByRobots: skipped.length,
    llms: !!llms && llms.status === 200 && !/<html/i.test(llms.body.slice(0, 500)), maxPages
  };
}
module.exports = { crawl, parseRobots, allowed };
