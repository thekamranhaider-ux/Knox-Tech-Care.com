// Small dependency-free HTML signal extraction (not a full DOM parser).
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const dec = (s) => String(s || '').replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => {
  if (e[0] !== '#') return ENT[e.toLowerCase()] ?? m;
  const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1);
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
}).replace(/\s+/g, ' ').trim();
const text = (s) => dec(String(s).replace(/<[^<>]*>/g, ' '));
function attr(tag, name) {
  const m = tag.match(new RegExp('\\s' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i'));
  return m ? dec(m[1] ?? m[2] ?? m[3]) : null;
}
// Linear-time tag scanning (no backtracking regex over remote HTML).
function tags(html, name) {
  const out = [], re = new RegExp('<' + name + '(?=[\\s/>])', 'gi');
  let m;
  while ((m = re.exec(html))) {
    let i = re.lastIndex, q = '';
    for (; i < html.length; i++) { const c = html[i]; if (q) { if (c === q) q = ''; } else if ((c === '"' || c === "'") && html[i - 1] === '=') q = c; else if (c === '>') break; }
    if (i >= html.length) break;
    out.push(Object.assign(new String(html.slice(m.index, i + 1)), { start: m.index, end: i + 1 })); re.lastIndex = i + 1;
  }
  return out;
}
// [whole, attributes, inner] for each <name>...</name>; stops when no closing tag remains.
function blocks(html, name) {
  const low = html.toLowerCase(), close = '</' + name, out = []; let from = 0;
  for (const t of tags(html, name)) {
    if (t.start < from) continue;
    const at = low.indexOf(close, t.end); if (at < 0) break;
    from = at + close.length;
    out.push(Object.assign([html.slice(t.start, from), t.slice(name.length + 1, -1), html.slice(t.end, at)], { at: t.start }));
  }
  return out;
}
// Removes <name>...</name> (or comments) without backtracking; an unclosed one removes the rest.
function strip(html, open, close) {
  const low = html.toLowerCase(); let out = '', from = 0;
  for (;;) {
    const a = low.indexOf(open, from); if (a < 0) return out + html.slice(from);
    out += html.slice(from, a) + ' ';
    const b = low.indexOf(close, a + open.length); if (b < 0) return out;
    const gt = low.indexOf('>', b + close.length - 1); if (gt < 0) return out;
    from = gt + 1;
  }
}

function parsePage(html, pageUrl, headers = {}) {
  const url = new URL(pageUrl);
  const noComments = strip(html, '<!--', '-->');
  const ld = blocks(noComments, 'script').filter((m) => /application\/ld\+json/i.test(m[1]));
  const schemaTypes = []; let badSchema = 0;
  const walk = (o) => { if (Array.isArray(o)) return o.forEach(walk); if (o && typeof o === 'object') { [].concat(o['@type'] || []).forEach((t) => schemaTypes.push(String(t))); Object.values(o).forEach(walk); } };
  ld.forEach((m) => { try { walk(JSON.parse(m[2].trim())); } catch (e) { badSchema++; } });
  const clean = ['script', 'style', 'noscript', 'svg', 'template'].reduce((h, n) => strip(h, '<' + n, '</' + n), noComments);
  const meta = {};
  for (const t of tags(clean, 'meta')) { const k = (attr(t, 'name') || attr(t, 'property') || attr(t, 'http-equiv') || '').toLowerCase(); if (k && !(k in meta)) meta[k] = attr(t, 'content') || ''; }
  const bodyAt = clean.toLowerCase().indexOf('<body'); const body = bodyAt < 0 ? clean : clean.slice(bodyAt);
  const headings = [1, 2, 3, 4, 5, 6].flatMap((l) => blocks(body, 'h' + l).slice(0, 100).map((m) => ({ level: l, at: m.at, text: text(m[2]).slice(0, 200) }))).filter((h) => h.text).sort((x, y) => x.at - y.at).slice(0, 200);
  const canonicalTag = tags(clean, 'link').find((t) => /(^|\s)canonical(\s|$)/i.test(attr(t, 'rel') || ''));
  let canonical = canonicalTag ? attr(canonicalTag, 'href') : null;
  try { if (canonical) canonical = new URL(canonical, url).href; } catch (e) { /* keep raw */ }

  const links = []; const anchors = blocks(body, 'a');
  for (const m of anchors) {
    const open = '<a' + m[1] + '>';
    const href = attr(open, 'href');
    const name = text(m[2]) || attr(open, 'aria-label') || attr(open, 'title') || (tags(m[2], 'img').map((i) => attr(i, 'alt')).join(' ').trim());
    links.push({ href: href || '', name: name || '', rel: attr(open, 'rel') || '' });
  }
  const internal = new Set(), external = new Set();
  for (const l of links) {
    if (!l.href || /^(#|mailto:|tel:|javascript:|data:|sms:|whatsapp:)/i.test(l.href)) continue;
    try { const x = new URL(l.href, url); if (!/^https?:$/.test(x.protocol)) continue; x.hash = ''; (x.hostname.replace(/^www\./, '') === url.hostname.replace(/^www\./, '') ? internal : external).add(x.href); } catch (e) { /* skip */ }
  }
  const imgs = tags(body, 'img');
  const labelledIds = new Set(tags(body, 'label').map((t) => attr(t, 'for')).filter(Boolean));
  const wrapped = blocks(body, 'label').map((m) => m[2]).join(' ');
  const fields = [...tags(body, 'input'), ...tags(body, 'select'), ...tags(body, 'textarea')].filter((t) => !/^(hidden|submit|button|reset|image)$/i.test(attr(t, 'type') || ''));
  const unlabelled = fields.filter((t) => !attr(t, 'aria-label') && !attr(t, 'aria-labelledby') && !attr(t, 'title') && !labelledIds.has(attr(t, 'id')) && !wrapped.includes(t)).length;
  const emptyButtons = blocks(body, 'button').filter((m) => !text(m[2]) && !/aria-label|title=/i.test(m[1]) && !/alt\s*=\s*["'][^"']/i.test(m[2])).length;
  const visible = text(body);
  const insecure = url.protocol === 'https:' ? [...tags(noComments, 'img'), ...tags(noComments, 'script'), ...tags(noComments, 'iframe'), ...tags(noComments, 'source'), ...tags(noComments, 'link').filter((t) => /stylesheet|preload|icon/i.test(attr(t, 'rel') || ''))]
    .filter((t) => /^http:\/\//i.test(attr(t, 'src') || attr(t, 'href') || '')).length : 0;
  const paragraphs = blocks(body, 'p').map((m) => text(m[2])).filter((p) => p.length > 60);
  return {
    url: url.href,
    title: dec((blocks(clean, 'title')[0] || [])[2] || ''),
    description: meta.description || '', robots: [meta.robots, headers['x-robots-tag']].filter(Boolean).join(', '),
    viewport: meta.viewport || '', lang: attr((tags(clean, 'html')[0] || ''), 'lang') || '', canonical,
    og: { title: meta['og:title'] || '', description: meta['og:description'] || '', image: meta['og:image'] || '' },
    twitter: meta['twitter:card'] || '', author: meta.author || '',
    headings, links, internal: [...internal], external: [...external],
    images: imgs.length, imagesNoAlt: imgs.filter((t) => attr(t, 'alt') === null).length,
    imagesNoSize: imgs.filter((t) => !(attr(t, 'width') && attr(t, 'height'))).length,
    fields: fields.length, unlabelled, emptyButtons, emptyLinks: links.filter((l) => l.href && !l.name).length,
    landmarks: ['main', 'nav', 'header', 'footer'].filter((n) => tags(body, n).length),
    schemaTypes: [...new Set(schemaTypes)], schemaBlocks: ld.length, badSchema, mixed: insecure,
    words: visible ? visible.split(' ').length : 0, text: visible, paragraphs,
    buttons: blocks(body, 'button').map((m) => text(m[2])).filter(Boolean),
    hasTel: links.some((l) => /^tel:/i.test(l.href)), hasEmail: links.some((l) => /^mailto:/i.test(l.href)),
    hasForm: tags(body, 'form').length > 0, smallFont: (noComments.match(/font-size\s*:\s*([0-9]|1[01])px/gi) || []).length
  };
}
module.exports = { parsePage, dec };
