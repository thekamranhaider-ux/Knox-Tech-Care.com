// Turns crawl data into checks and transparent scores.
const { allowed } = require('./crawl');

const WEIGHTS = { seo: 22, performance: 18, mobile: 10, accessibility: 10, security: 10, content: 12, ai: 8, conversion: 10 };
const LABELS = { seo: 'SEO', performance: 'Performance', mobile: 'Mobile usability', accessibility: 'Accessibility', security: 'Security configuration', content: 'Content quality', ai: 'AI search readiness', conversion: 'Conversion optimization' };
const POINTS = { critical: 10, high: 6, medium: 3, low: 1 };
const short = (list, n = 5) => list.slice(0, n).join(', ') + (list.length > n ? ` and ${list.length - n} more` : '');
const path = (u) => { try { const x = new URL(u); return x.pathname + x.search; } catch (e) { return u; } };

function runChecks(c) {
  const out = [];
  const home = c.pages[0], pages = c.pages, n = pages.length;
  // status: pass | warn | fail
  const add = (cat, id, label, status, severity, found, impact, fix, example = '', difficulty = 'Easy') =>
    out.push({ id, category: cat, label, status, severity, found: String(found).slice(0, 500), impact, fix, example, difficulty });
  const every = (cat, id, label, test, severity, okText, badText, impact, fix, example, difficulty) => {
    const bad = pages.filter(test).map((p) => path(p.url));
    add(cat, id, label, bad.length ? (bad.length === n || bad.includes(path(home.url)) ? 'fail' : 'warn') : 'pass', severity, bad.length ? `${badText} on ${bad.length} of ${n} pages: ${short(bad)}` : okText, impact, fix, example, difficulty);
  };

  // SEO
  const noindex = (p) => /\bnoindex\b|\bnone\b/i.test(p.robots);
  every('seo', 'indexable', 'Indexing allowed', noindex, 'critical', 'No noindex directive found', 'noindex set', 'Pages marked noindex are kept out of search results.', 'Remove noindex from pages that should appear in search.', '<meta name="robots" content="index,follow">');
  every('seo', 'title', 'Page titles present', (p) => !p.title, 'high', 'Every scanned page has a title', 'Title missing', 'The title is usually the headline shown in search results.', 'Give every page a unique, descriptive title.', '<title>Service in City | Business Name</title>');
  every('seo', 'title-length', 'Title length (30 to 60 characters)', (p) => p.title && (p.title.length < 30 || p.title.length > 60), 'low', 'Title lengths look good', 'Title too short or long', 'Very long titles get cut off; very short ones say little.', 'Aim for roughly 30 to 60 characters. This is a guideline, not a ranking rule.');
  every('seo', 'description', 'Meta descriptions', (p) => !p.description, 'medium', 'Every scanned page has a meta description', 'Description missing', 'Search engines may write their own snippet, which you cannot control.', 'Write a 70 to 160 character summary for each page.', '<meta name="description" content="What you offer, for whom, and why to choose you.">');
  const dup = (key) => { const m = {}; pages.forEach((p) => p[key] && (m[p[key].toLowerCase()] = [...(m[p[key].toLowerCase()] || []), path(p.url)])); return Object.values(m).filter((v) => v.length > 1); };
  for (const [key, label] of [['title', 'titles'], ['description', 'meta descriptions']]) {
    const d = dup(key);
    add('seo', 'dup-' + key, 'Unique ' + label, d.length ? 'warn' : 'pass', 'medium', d.length ? 'Shared by: ' + d.map((g) => short(g)).join(' | ') : `No duplicate ${label} in the scanned pages`, 'Duplicates make pages compete and look identical in results.', 'Write different text for each page.');
  }
  every('seo', 'h1', 'One main heading (H1)', (p) => p.headings.filter((h) => h.level === 1).length !== 1, 'medium', 'Each page has one H1', 'H1 missing or repeated', 'A single clear H1 helps readers and search engines understand the topic.', 'Use exactly one H1 that states the page topic.', '<h1>Emergency Plumbing in Austin</h1>');
  every('seo', 'hierarchy', 'Heading order', (p) => p.headings.some((h, i) => i && h.level - p.headings[i - 1].level > 1), 'low', 'No skipped heading levels', 'Heading levels skipped', 'Skipped levels make the outline harder to follow.', 'Go from H1 to H2 to H3 without jumps.');
  every('seo', 'canonical', 'Canonical tag', (p) => !p.canonical, 'medium', 'Canonical tags present', 'Canonical missing', 'Without it, duplicate URL versions may split signals.', 'Add a canonical link to the preferred URL of each page.', '<link rel="canonical" href="https://example.com/page">');
  add('seo', 'sitemap', 'XML sitemap', c.sitemap.found ? 'pass' : 'fail', 'medium', c.sitemap.found ? `${c.sitemap.urls.length} entries at ${c.sitemap.url}` : 'No valid sitemap found', 'A sitemap helps search engines discover pages.', 'Publish sitemap.xml and submit it in Google Search Console.', 'Sitemap: https://example.com/sitemap.xml');
  add('seo', 'robots', 'robots.txt', c.robots.found ? 'pass' : 'warn', 'low', c.robots.found ? 'robots.txt is readable' : 'No robots.txt found', 'robots.txt tells crawlers what to skip and where the sitemap is.', 'Add a robots.txt file at the site root.', 'User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml');
  add('seo', 'broken', 'Broken links', c.broken.length ? 'fail' : 'pass', 'high', c.broken.length ? c.broken.slice(0, 5).map((b) => `${b.url} (${b.status})`).join(', ') : `No broken links among ${c.linksChecked} URLs checked`, 'Broken links frustrate visitors and waste crawling.', 'Fix or remove the links, or redirect old URLs.');
  add('seo', 'internal', 'Internal linking', home.internal.length >= 3 ? 'pass' : 'warn', 'medium', `${home.internal.length} internal links on the start page`, 'Pages with few links are harder to discover. Links added only by JavaScript are not seen by this scanner.', 'Link to key pages from the homepage using normal <a href> links.');
  every('seo', 'alt', 'Image alt attributes', (p) => p.imagesNoAlt > 0, 'medium', 'Images have alt attributes', 'Images without alt', 'Alt text helps screen reader users and image search.', 'Describe meaningful images; use alt="" for decoration.', '<img src="team.jpg" alt="Our technicians beside the service van">', 'Easy');
  const longUrls = pages.filter((p) => path(p.url).length > 100 || /[A-Z_]|%20/.test(new URL(p.url).pathname)).map((p) => path(p.url));
  add('seo', 'urls', 'Readable URLs', longUrls.length ? 'warn' : 'pass', 'low', longUrls.length ? short(longUrls, 3) : 'URLs are short and readable', 'Clean URLs are easier to share and understand.', 'Use short lowercase words with hyphens for new pages. Do not change ranking URLs without redirects.');
  add('seo', 'og', 'Open Graph tags', home.og.title && home.og.description && home.og.image ? 'pass' : 'warn', 'low', ['title', 'description', 'image'].filter((k) => home.og[k]).map((k) => 'og:' + k).join(', ') || 'None found', 'These control link previews on social and chat apps.', 'Add og:title, og:description and og:image.', '<meta property="og:image" content="https://example.com/preview.png">');
  add('seo', 'twitter', 'Twitter/X card', home.twitter ? 'pass' : 'warn', 'low', home.twitter || 'Missing', 'Improves previews on X.', 'Add a twitter:card tag.', '<meta name="twitter:card" content="summary_large_image">');
  add('seo', 'schema', 'Structured data', home.badSchema ? 'fail' : home.schemaBlocks ? 'pass' : 'warn', 'low', home.badSchema ? `${home.badSchema} JSON-LD block(s) are not valid JSON` : home.schemaTypes.join(', ') || 'No JSON-LD on the start page', 'Valid structured data helps search engines understand your business.', 'Add accurate JSON-LD such as Organization or LocalBusiness.', '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Your Business","url":"https://example.com"}</script>', 'Medium');

  // Mobile
  add('mobile', 'viewport', 'Responsive viewport', /width\s*=\s*device-width/i.test(home.viewport) ? 'pass' : 'fail', 'critical', home.viewport || 'Missing', 'Without it phones show a shrunken desktop layout.', 'Add the viewport meta tag.', '<meta name="viewport" content="width=device-width, initial-scale=1">');
  add('mobile', 'zoom', 'Zooming allowed', /user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*1(\.0)?\b/i.test(home.viewport) ? 'fail' : 'pass', 'medium', home.viewport || 'No viewport tag', 'Blocking zoom makes text hard to read for many people.', 'Remove user-scalable=no and maximum-scale=1.');
  add('mobile', 'font', 'Very small inline text', home.smallFont > 3 ? 'warn' : 'pass', 'low', `${home.smallFont} inline declarations under 12px (external CSS is not inspected)`, 'Tiny text is hard to read on phones.', 'Use at least 16px for body text.', 'body{font-size:16px}');
  every('mobile', 'imgsize', 'Images declare width and height', (p) => p.images > 0 && p.imagesNoSize > p.images / 2, 'low', 'Most images declare their size', 'Most images lack dimensions', 'Missing dimensions can make the layout jump while loading.', 'Add width and height attributes.', '<img src="a.webp" width="800" height="600" alt="">');

  // Accessibility
  add('accessibility', 'lang', 'Page language', home.lang ? 'pass' : 'fail', 'medium', home.lang || 'Missing', 'Screen readers use it to pronounce text correctly.', 'Set lang on the html element.', '<html lang="en">');
  every('accessibility', 'a-alt', 'Text alternatives for images', (p) => p.imagesNoAlt > 0, 'high', 'All images have alt attributes', 'Missing alt', 'Screen reader users cannot tell what the image shows.', 'Add alt attributes.', '<img src="x.jpg" alt="Description">');
  every('accessibility', 'labels', 'Form fields have labels', (p) => p.unlabelled > 0, 'high', 'No unlabelled fields found', 'Unlabelled fields', 'People using assistive technology cannot tell what to type.', 'Connect a label to every field.', '<label for="email">Email</label><input id="email" type="email">');
  every('accessibility', 'names', 'Links and buttons have names', (p) => p.emptyLinks + p.emptyButtons > 0, 'high', 'Links and buttons have accessible names', 'Unnamed links or buttons', 'Unnamed controls are announced only as "link" or "button".', 'Add visible text or aria-label.', '<a href="/cart" aria-label="View cart">...</a>');
  add('accessibility', 'landmarks', 'Semantic landmarks', home.landmarks.includes('main') ? 'pass' : 'warn', 'low', home.landmarks.join(', ') || 'No main, nav, header or footer elements', 'Landmarks let keyboard and screen reader users jump between sections.', 'Wrap the main content in <main> and use nav, header and footer.');

  // Security
  const h = c.home.headers;
  const hdr = (id, label, present, severity, value, impact, fix, example) => add('security', id, label, present ? 'pass' : 'warn', severity, value || 'Header not set', impact, fix, example, 'Medium');
  add('security', 'https', 'HTTPS', c.https ? 'pass' : 'fail', 'critical', c.https ? 'Served over HTTPS' : 'Served over plain HTTP', 'Data can be read or changed in transit and browsers warn visitors.', 'Install a TLS certificate and serve every page over HTTPS.', '', 'Medium');
  if (c.https && c.httpRedirects !== null) add('security', 'redirect', 'HTTP redirects to HTTPS', c.httpRedirects ? 'pass' : 'fail', 'high', c.httpRedirects ? 'Yes' : 'The http:// address does not redirect', 'Visitors can stay on the insecure version.', 'Add a permanent redirect from HTTP to HTTPS.');
  hdr('hsts', 'Strict-Transport-Security', h['strict-transport-security'], 'medium', h['strict-transport-security'], 'Browsers may try HTTP first.', 'Send the HSTS header once HTTPS works everywhere.', 'Strict-Transport-Security: max-age=31536000');
  hdr('csp', 'Content-Security-Policy', h['content-security-policy'], 'medium', h['content-security-policy'], 'A policy limits the damage from injected scripts.', 'Start in report-only mode, then enforce.', "Content-Security-Policy-Report-Only: default-src 'self'");
  hdr('nosniff', 'X-Content-Type-Options', /nosniff/i.test(h['x-content-type-options'] || ''), 'low', h['x-content-type-options'], 'Browsers might guess file types.', 'Send nosniff.', 'X-Content-Type-Options: nosniff');
  hdr('referrer', 'Referrer-Policy', h['referrer-policy'], 'low', h['referrer-policy'], 'URL details may be shared with other sites.', 'Set a referrer policy.', 'Referrer-Policy: strict-origin-when-cross-origin');
  hdr('permissions', 'Permissions-Policy', h['permissions-policy'], 'low', h['permissions-policy'], 'Browser features are not explicitly restricted.', 'Disable features you do not use.', 'Permissions-Policy: camera=(), microphone=(), geolocation=()');
  every('security', 'mixed', 'No mixed content', (p) => p.mixed > 0, 'high', 'No insecure resources found in the HTML', 'Insecure http:// resources', 'Browsers block or warn about insecure files.', 'Load all files over https://.');
  const cookies = [].concat(h['set-cookie'] || []);
  if (cookies.length) {
    const weak = cookies.filter((x) => !/;\s*secure/i.test(x) || !/;\s*httponly/i.test(x) || !/;\s*samesite/i.test(x)).map((x) => x.split('=')[0]);
    add('security', 'cookies', 'Cookie attributes', weak.length ? 'warn' : 'pass', 'medium', weak.length ? 'Missing Secure, HttpOnly or SameSite: ' + short(weak) : 'Cookies use Secure, HttpOnly and SameSite', 'Weakly set cookies are easier to misuse. Some cookies need script access by design.', 'Add the attributes where appropriate.', 'Set-Cookie: id=...; Secure; HttpOnly; SameSite=Lax', 'Medium');
  }

  // Content
  every('content', 'thin', 'Enough text (300+ words)', (p) => p.words < 300, 'medium', 'Pages have reasonable amounts of text', 'Under 300 words', 'Thin pages rarely answer visitor questions well. There is no magic word count, and contact pages can be short.', 'Add useful detail: services, process, area, prices and common questions.', '', 'Medium');
  every('content', 'subheads', 'Subheadings organise content', (p) => p.words > 250 && !p.headings.some((x) => x.level === 2), 'low', 'Longer pages use subheadings', 'No H2 on a long page', 'Visitors scan; subheadings help them.', 'Break text into sections with descriptive H2s.');
  every('content', 'paragraphs', 'Readable paragraph length', (p) => p.paragraphs.some((x) => x.split(' ').length > 120), 'low', 'No very long paragraphs', 'Paragraphs over 120 words', 'Walls of text are hard to read on phones.', 'Keep paragraphs to two to four sentences.');
  const seenP = new Map(); pages.forEach((p) => new Set(p.paragraphs.filter((x) => x.length > 150)).forEach((x) => seenP.set(x, (seenP.get(x) || 0) + 1)));
  const rep = [...seenP].filter(([, v]) => v > 1);
  add('content', 'repeat', 'Repeated paragraphs across pages', n < 2 ? 'pass' : rep.length > 2 ? 'warn' : 'pass', 'low', rep.length ? `${rep.length} long paragraph(s) appear on more than one page` : 'Little repetition found', 'Heavy repetition makes pages look alike.', 'Give each page its own main text.', '', 'Medium');
  const cta = /\b(contact|call|book|get started|get a|request|buy|shop|sign up|subscribe|quote|demo|order|start|schedule|download|try)\b/i;
  const ctas = [...home.links.map((l) => l.name), ...home.buttons].filter((t) => t && t.length < 40 && cta.test(t));
  add('content', 'cta', 'Clear calls to action', ctas.length ? 'pass' : 'fail', 'high', ctas.length ? short([...new Set(ctas)]) : 'No recognisable action link or button (English terms checked)', 'Visitors need an obvious next step.', 'Add one primary action near the top.', '<a class="button" href="/contact">Get a free quote</a>');

  // AI readiness
  const bots = ['GPTBot', 'OAI-SearchBot', 'ClaudeBot', 'Claude-SearchBot', 'PerplexityBot', 'Google-Extended'];
  const blockedBots = bots.filter((b) => !allowed(c.robots.data, b, '/'));
  add('ai', 'bots', 'AI crawler access', blockedBots.length ? 'warn' : 'pass', 'high', blockedBots.length ? 'Blocked in robots.txt: ' + blockedBots.join(', ') : 'Common AI crawlers are not blocked by robots.txt', 'Blocked crawlers may not read your pages. Blocking training bots can be a deliberate choice.', 'Decide which AI crawlers you want and adjust robots.txt.', 'User-agent: OAI-SearchBot\nAllow: /', 'Easy');
  const types = new Set(pages.flatMap((p) => p.schemaTypes));
  const entity = [...types].filter((t) => /Organization|LocalBusiness|Person|Corporation|Store|Restaurant|Dentist|ProfessionalService/.test(t));
  add('ai', 'entity', 'Business identity in structured data', entity.length ? 'pass' : 'warn', 'medium', entity.join(', ') || 'No Organization, LocalBusiness or Person schema', 'Clear entity data helps systems identify who you are.', 'Add Organization or LocalBusiness JSON-LD with real details.', '', 'Medium');
  const about = pages.some((p) => p.internal.some((u) => /about|contact|team/i.test(path(u))));
  add('ai', 'about', 'About or contact information', about ? 'pass' : 'warn', 'medium', about ? 'About or contact page is linked' : 'No about, team or contact link found', 'People and systems look for who is behind a site.', 'Link an About and a Contact page.');
  add('ai', 'headings', 'Descriptive headings', home.headings.filter((x) => x.text.split(' ').length >= 2).length >= 3 ? 'pass' : 'warn', 'low', `${home.headings.length} headings on the start page`, 'Descriptive headings make answers easier to extract.', 'Use headings that say what each section answers.');
  add('ai', 'llms', 'llms.txt (optional)', c.llms ? 'pass' : 'warn', 'low', c.llms ? 'Present' : 'Not found', 'An emerging convention with limited adoption. It does not guarantee any AI visibility.', 'Optional: publish a short plain-text guide at /llms.txt.', '# Business Name\n> One line about what you do.');

  // Conversion
  const allLinks = pages.flatMap((p) => p.links);
  add('conversion', 'headline', 'Homepage headline', home.headings.some((x) => x.level === 1 && x.text.split(' ').length >= 3) ? 'pass' : 'warn', 'high', (home.headings.find((x) => x.level === 1) || {}).text || 'No H1 headline', 'Visitors should understand your offer within seconds.', 'State what you do and for whom in the H1.', 'AI Phone Answering for Busy Restaurants', 'Easy');
  add('conversion', 'primary', 'Call to action on the homepage', ctas.length ? 'pass' : 'fail', 'high', ctas[0] || 'None found. Visual placement is not measured.', 'Without a clear action, interested visitors leave.', 'Place one primary button near the top.');
  add('conversion', 'contact', 'Contact options', home.hasTel || home.hasEmail || home.hasForm || allLinks.some((l) => /contact/i.test(l.href)) ? 'pass' : 'fail', 'high', [home.hasTel && 'phone', home.hasEmail && 'email', home.hasForm && 'form', allLinks.some((l) => /contact/i.test(l.href)) && 'contact page'].filter(Boolean).join(', ') || 'None found', 'People who cannot reach you cannot become customers.', 'Offer a contact page, form, email or phone link.');
  add('conversion', 'phone', 'Tap-to-call phone link', pages.some((p) => p.hasTel) ? 'pass' : 'warn', 'medium', pages.some((p) => p.hasTel) ? 'Found' : 'No tel: link found', 'Mobile visitors often prefer to call.', 'If you take calls, make the number tappable.', '<a href="tel:+15551234567">(555) 123-4567</a>');
  const trust = pages.some((p) => /testimonial|reviews?\b|what our (clients|customers) say|case stud|trusted by|rated /i.test(p.text));
  add('conversion', 'trust', 'Trust signals', trust ? 'pass' : 'warn', 'medium', trust ? 'Review or testimonial wording found (not verified)' : 'No reviews or testimonials detected', 'Proof reduces hesitation.', 'Show genuine reviews, case studies or credentials. Never invent them.', '', 'Medium');
  add('conversion', 'pricing', 'Pricing information', allLinks.some((l) => /pric|plans/i.test(l.href + l.name)) || pages.some((p) => /[$€£]\s?\d|\bRs\.?\s?\d/.test(p.text)) ? 'pass' : 'warn', 'low', 'Looked for a pricing link or visible prices', 'Some visitors leave when they cannot gauge cost. Not every business can publish prices.', 'Show prices, ranges or how quotes work.');
  add('conversion', 'nav', 'Navigation', home.landmarks.includes('nav') && home.internal.length >= 3 ? 'pass' : 'warn', 'low', home.landmarks.includes('nav') ? 'Navigation element found' : 'No <nav> element found', 'Clear menus help people find what they need.', 'Provide a simple menu in a <nav> element.');
  return out;
}

// Category score = passed points / all points (warn = half). No checks = null, never 100.
function scoreChecks(checks, psi) {
  const scores = {};
  for (const cat of Object.keys(WEIGHTS)) {
    const list = checks.filter((x) => x.category === cat);
    const total = list.reduce((s, x) => s + POINTS[x.severity], 0);
    const got = list.reduce((s, x) => s + POINTS[x.severity] * (x.status === 'pass' ? 1 : x.status === 'warn' ? 0.5 : 0), 0);
    scores[cat] = total ? Math.round((got / total) * 100) : null;
  }
  // Performance comes only from PageSpeed Insights measurements.
  scores.performance = psi && psi.available && psi.scores.performance != null ? psi.scores.performance : null;
  if (psi && psi.available && psi.scores.accessibility != null && scores.accessibility != null)
    scores.accessibility = Math.round((scores.accessibility + psi.scores.accessibility) / 2);
  const have = Object.keys(WEIGHTS).filter((k) => scores[k] != null);
  const w = have.reduce((s, k) => s + WEIGHTS[k], 0);
  const overall = w ? Math.round(have.reduce((s, k) => s + scores[k] * WEIGHTS[k], 0) / w) : null;
  return { overall, categories: Object.keys(WEIGHTS).map((k) => ({ id: k, label: LABELS[k], weight: WEIGHTS[k], score: scores[k] })), coverage: w };
}
module.exports = { runChecks, scoreChecks, WEIGHTS };
