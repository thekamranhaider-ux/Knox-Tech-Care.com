(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const results = $('#wd-results'), status = $('#wd-status'), form = $('#wd-form');
  let current = null, signature = null, shareLink = null;
  // All report data is inserted with textContent, never as HTML.
  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) if (k === 'class') n.className = v; else if (k === 'style') n.style.cssText = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v);
    for (const c of kids.flat(Infinity)) if (c != null && c !== false) n.append(c);
    return n;
  }
  const track = (name) => { try { window.gtag && window.gtag('event', name); } catch (e) { /* analytics optional */ } };
  const say = (msg, err) => { status.textContent = msg; status.classList.toggle('err', !!err); };
  const colour = (v) => (v >= 80 ? '#12805c' : v >= 50 ? '#F97316' : '#d92d20');
  const priority = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' };
  const order = { critical: 0, high: 1, medium: 2, low: 3 };
  async function copy(text, btn) {
    try { await navigator.clipboard.writeText(text); btn.textContent = 'Copied'; } catch (e) { window.prompt('Copy this:', text); }
  }
  function card(c) {
    const passed = c.status === 'pass';
    return el('details', { class: 'wd-card' },
      el('summary', {}, el('span', { class: 'wd-badge ' + (passed ? 'wd-pass' : 'wd-' + c.severity) }, passed ? 'Passed' : priority[c.severity]), c.label),
      el('p', {}, el('b', {}, passed ? 'Result: ' : "What's wrong: "), c.found),
      !passed && el('p', {}, el('b', {}, 'Why it matters: '), c.impact),
      !passed && el('p', {}, el('b', {}, 'How to fix it: '), c.fix),
      !passed && c.example && el('pre', {}, c.example),
      !passed && c.example && el('button', { type: 'button', class: 'wd-btn wd-ghost', onclick: (e) => copy(c.example, e.target) }, 'Copy example'),
      !passed && el('p', {}, 'Difficulty: ' + c.difficulty));
  }
  const list = (title, items) => items && items.length ? [el('h3', {}, title), el('ul', {}, items.map((x) => el('li', {}, x)))] : [];
  function aiBlock(ai) {
    if (!ai.available) return el('div', { class: 'wd-card' }, el('h2', {}, 'AI diagnosis'), el('p', {}, 'AI diagnosis is temporarily unavailable. ' + ai.reason + ' The checks below are still real results from your pages.'));
    const a = ai.contentAssessment;
    return el('div', { class: 'wd-card' }, el('h2', {}, 'AI diagnosis'), el('p', {}, 'Written by Claude from the scan data. Review before using.'),
      el('h3', {}, 'Executive summary'), el('p', {}, ai.executiveSummary),
      list('Main problems', ai.mainProblems), list('Quick wins', ai.quickWins),
      list('Prioritised action plan', ai.actionPlan.map((x) => x.priority + ': ' + x.task + ' — ' + x.how)),
      list('Homepage improvements', ai.homepageImprovements),
      el('h3', {}, 'Suggested title and description'), el('p', {}, ai.suggestedTitle), el('p', {}, ai.suggestedMetaDescription),
      list('Better call-to-action copy', ai.suggestedCtas),
      list('Content quality', ['Clarity: ' + a.clarity, 'Readability: ' + a.readability, 'Relevance: ' + a.relevance, 'Organisation: ' + a.organization]),
      list('Missing information', a.missingInformation), list('Helpful content ideas', a.opportunities));
  }
  function render(r, shared) {
    current = r;
    const bad = r.checks.filter((c) => c.status !== 'pass').sort((a, b) => order[a.severity] - order[b.severity]);
    const critical = bad.filter((c) => c.severity === 'critical' || c.severity === 'high');
    const warnings = bad.filter((c) => !critical.includes(c));
    const passed = r.checks.filter((c) => c.status === 'pass');
    const perf = r.performance;
    const group = (title, items) => [el('h2', {}, title + ' (' + items.length + ')'), items.length ? items.map(card) : el('p', {}, 'None.')];
    results.replaceChildren(el('section', {}, el('div', { class: 'wd-wrap' },
      el('h2', {}, 'Website Health Score'),
      el('p', {}, r.url + ' · ' + new Date(r.date).toLocaleDateString() + ' · ' + r.pagesScanned.length + ' page(s) scanned'),
      el('div', { class: 'wd-ring', style: '--v:' + (r.overall || 0) + ';--c:' + colour(r.overall || 0), role: 'img', 'aria-label': 'Overall score ' + r.overall + ' out of 100' }, el('span', {}, r.overall == null ? '–' : String(r.overall))),
      r.coverage < 100 && el('p', {}, 'Based on ' + r.coverage + '% of the scoring weight; unmeasured categories are excluded.'),
      el('div', { class: 'wd-scores' }, r.categories.map((c) => el('div', { class: 'wd-card' }, el('div', { class: 'wd-num' }, c.score == null ? 'N/A' : String(c.score)), el('div', {}, c.label), c.score == null ? el('small', {}, 'Not measured') : el('div', { class: 'wd-bar' }, el('i', { style: 'width:' + c.score + '%' }))))),
      el('div', { class: 'wd-actions' },
        el('button', { type: 'button', class: 'wd-btn', onclick: pdf }, 'Download PDF report'),
        !shared && signature && el('button', { type: 'button', class: 'wd-btn wd-ghost', onclick: share }, 'Create share link'),
        shared && el('button', { type: 'button', class: 'wd-btn wd-ghost', onclick: (e) => { copy(location.href, e.target); track('wd_share_copy'); } }, 'Copy report link')),
      el('p', { id: 'wd-share' }, !shared && !signature ? 'Report sharing is not available right now. You can still download the PDF.' : ''),
      aiBlock(r.ai),
      el('h2', {}, 'Performance measurements'),
      perf.available ? el('div', { class: 'wd-card' }, el('p', {}, 'Measured by ' + perf.source + '.'),
        el('ul', {}, Object.entries(perf.metrics).map(([k, v]) => el('li', {}, k + ': ' + (v || 'not available'))), el('li', {}, 'Best practices score: ' + (perf.scores.bestPractices ?? 'N/A')), el('li', {}, 'Lighthouse SEO score: ' + (perf.scores.seo ?? 'N/A'))),
        list('Opportunities (estimates)', perf.issues.map((i) => i.title + (i.value ? ' — ' + i.value : ''))))
        : el('p', {}, 'Unavailable: ' + perf.reason),
      group('Critical and high-priority issues', critical), group('Warnings', warnings), group('Passed checks', passed),
      el('p', {}, el('small', {}, 'This is an automated check of a sample of public pages. It reads server HTML, so content added by JavaScript may be missed. It is not a penetration test and does not guarantee rankings or conversions.')))));
    results.hidden = false;
  }
  async function share() {
    const out = $('#wd-share');
    try {
      if (!shareLink) {
        out.textContent = 'Creating link…';
        const res = await fetch('/api/website-doctor/share', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ report: JSON.stringify(current), signature }) });
        const j = await res.json(); if (!res.ok) throw new Error(j.error);
        shareLink = location.origin + '/website-doctor/report.html#' + j.id;
        out.dataset.days = j.days; track('wd_share_create');
      }
      out.replaceChildren('Anyone with this link can view the report for ' + out.dataset.days + ' days: ', el('a', { href: shareLink }, shareLink), ' ',
        el('button', { type: 'button', class: 'wd-btn wd-ghost', onclick: (e) => copy(shareLink, e.target) }, 'Copy report link'));
    } catch (e) { out.textContent = e.message || 'Could not create a link.'; }
  }
  function pdf() {
    if (!window.jspdf) return say('The PDF library did not load. Reload the page and try again.', true);
    const r = current, doc = new window.jspdf.jsPDF({ unit: 'pt', format: 'a4' });
    let y = 96;
    // Built-in PDF fonts cover Latin text only.
    const safe = (s) => String(s).replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...').replace(/[^\n\x20-\x7e\xa0-\xff]/g, '?');
    const line = (s, size, bold, rgb) => {
      doc.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(size).setTextColor(...(rgb || [23, 24, 39]));
      for (const t of doc.splitTextToSize(safe(s), 500)) { if (y > 790) { doc.addPage(); y = 50; } doc.text(t, 48, y); y += size * 1.4; }
    };
    const head = (s) => { y += 10; if (y > 740) { doc.addPage(); y = 50; } line(s, 14, true, [109, 74, 255]); };
    doc.setFillColor(109, 74, 255).rect(0, 0, 595, 66, 'F');
    doc.setFont('helvetica', 'bold').setFontSize(20).setTextColor(255, 255, 255).text('Knox Website Doctor', 48, 34);
    doc.setFontSize(11).text('By Knox Tech Care - knoxtechcare.com', 48, 52);
    line(r.url, 13, true); line('Audit date: ' + new Date(r.date).toISOString().slice(0, 10) + '  |  Pages scanned: ' + r.pagesScanned.length, 10);
    head('Overall score: ' + (r.overall == null ? 'N/A' : r.overall + ' / 100'));
    r.categories.forEach((c) => line(c.label + ': ' + (c.score == null ? 'not measured' : c.score) + '  (weight ' + c.weight + '%)', 11));
    head('Executive summary');
    const bad = r.checks.filter((c) => c.status !== 'pass').sort((a, b) => order[a.severity] - order[b.severity]);
    line(r.ai.available ? r.ai.executiveSummary : bad.length + ' of ' + r.checks.length + ' checks need attention. AI summary unavailable: ' + r.ai.reason, 11);
    head('Improvement roadmap');
    if (r.ai.available) r.ai.actionPlan.forEach((a, i) => line((i + 1) + '. [' + a.priority + '] ' + a.task + ' - ' + a.how, 10));
    else bad.slice(0, 10).forEach((c, i) => line((i + 1) + '. [' + priority[c.severity] + '] ' + c.fix, 10));
    head('Issues and recommendations');
    bad.forEach((c) => { y += 6; line(priority[c.severity] + ' - ' + c.label, 11, true); line('Found: ' + c.found, 9); line('Fix: ' + c.fix, 9); if (c.example) line('Example: ' + c.example, 9); });
    head('Note'); line('Automated check of a sample of public pages. Not a penetration test or a ranking guarantee.', 9);
    doc.save('website-doctor-' + new URL(r.url).hostname + '.pdf');
    track('wd_pdf_download');
  }
  if (form) form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = $('#wd-url').value.trim(), btn = form.querySelector('button');
    if (!url) return say('Enter your website address.', true);
    btn.disabled = true; results.hidden = true; shareLink = null;
    say('Scanning your website. This can take up to a minute…'); track('wd_scan_start');
    try {
      const res = await fetch('/api/website-doctor/audit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url, website: form.elements.website.value }) });
      const j = await res.json().catch(() => ({ error: 'The scan took too long or the server failed. Please try again.' }));
      if (!res.ok || !j.report) throw new Error(j.error || 'The audit failed.');
      signature = j.signature; render(JSON.parse(j.report), false); say(j.cached ? 'Audit complete (saved result from the last 10 minutes).' : 'Audit complete.'); track('wd_scan_complete');
      results.scrollIntoView();
    } catch (err) { say(err.message || 'The audit failed.', true); track('wd_scan_error'); }
    btn.disabled = false;
  });
  document.addEventListener('click', (e) => { const c = e.target.closest('[data-cta]'); if (c) track(c.dataset.cta); });
  async function load() {
    try {
      const res = await fetch('/api/website-doctor/share?id=' + encodeURIComponent(location.hash.slice(1)));
      const j = await res.json(); if (!res.ok) throw new Error(j.error);
      render(JSON.parse(j.report), true); say('');
    } catch (e) { say(e.message || 'Report not found.', true); }
  }
  async function services() {
    try {
      const res = await fetch('/api/website-doctor/status'); const j = await res.json(); if (!res.ok) throw new Error(j.error);
      results.replaceChildren(el('section', {}, el('div', { class: 'wd-wrap' }, j.services.map((x) => el('div', { class: 'wd-card' }, el('h3', {}, x.name), el('p', {}, el('span', { class: 'wd-badge ' + ({ configured: 'wd-pass', missing: 'wd-high', unavailable: 'wd-critical' }[x.state] || '') }, x.state), x.detail))))));
      results.hidden = false; say('Checked ' + new Date(j.checkedAt).toLocaleString());
    } catch (e) { say(e.message || 'Status is unavailable.', true); }
  }
  if (document.body.dataset.shared) load();
  if (document.body.dataset.status) services();
})();
