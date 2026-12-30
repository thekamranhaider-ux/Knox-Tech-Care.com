// Google PageSpeed Insights (measured by Google's Lighthouse, mobile strategy).
async function pageSpeed(url, timeout) {
  const q = new URLSearchParams({ url, strategy: 'mobile' });
  for (const c of ['performance', 'accessibility', 'best-practices', 'seo']) q.append('category', c);
  if (process.env.PAGESPEED_API_KEY) q.set('key', process.env.PAGESPEED_API_KEY);
  const base = process.env.WD_PSI_URL || 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';
  try {
    const r = await fetch(base + '?' + q, { signal: AbortSignal.timeout(timeout) });
    if (!r.ok) return { available: false, reason: r.status === 429 ? 'PageSpeed quota reached. The site owner needs a PAGESPEED_API_KEY.' : 'PageSpeed returned HTTP ' + r.status + '.' };
    const j = await r.json(), lh = j.lighthouseResult || {}, au = lh.audits || {};
    const sc = (k) => (lh.categories?.[k]?.score == null ? null : Math.round(lh.categories[k].score * 100));
    const metric = (id) => au[id]?.displayValue || null;
    const issues = ['render-blocking-resources', 'render-blocking-insight', 'uses-optimized-images', 'modern-image-formats', 'uses-responsive-images', 'image-delivery-insight', 'unused-javascript', 'unminified-javascript', 'bootup-time', 'color-contrast', 'target-size']
      .map((id) => au[id]).filter((a) => a && a.score != null && a.score < 0.9).map((a) => ({ title: a.title, value: a.displayValue || '' }));
    const inp = j.loadingExperience?.metrics?.INTERACTION_TO_NEXT_PAINT?.percentile;
    return {
      available: true, source: 'Google PageSpeed Insights (mobile lab test)',
      scores: { performance: sc('performance'), accessibility: sc('accessibility'), bestPractices: sc('best-practices'), seo: sc('seo') },
      metrics: {
        'Largest Contentful Paint (lab)': metric('largest-contentful-paint'), 'First Contentful Paint (lab)': metric('first-contentful-paint'),
        'Cumulative Layout Shift (lab)': metric('cumulative-layout-shift'), 'Speed Index (lab)': metric('speed-index'), 'Total Blocking Time (lab)': metric('total-blocking-time'),
        'Interaction to Next Paint (real users)': inp != null ? inp + ' ms' : null
      }, issues
    };
  } catch (e) { return { available: false, reason: 'PageSpeed did not respond in time.' }; }
}
module.exports = { pageSpeed };
