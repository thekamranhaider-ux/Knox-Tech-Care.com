# Knox Website Doctor

Page: `/website-doctor`. APIs: `POST /api/website-doctor/audit`, `GET|POST /api/website-doctor/share`.
No build step and no npm dependencies. PDF uses the existing `/vendor/jspdf.umd.min.js`.

## Environment variables (Vercel > Settings > Environment Variables)
Never commit real values.

    ANTHROPIC_API_KEY=            # AI diagnosis. Without it the report says "unavailable"
    PAGESPEED_API_KEY=            # Performance scores. Keyless requests hit quota quickly
    SUPABASE_URL=                 # optional: database for share links (preferred)
    SUPABASE_SERVICE_ROLE_KEY=    # server only, never in the browser (secret key)
    UPSTASH_REDIS_REST_URL=       # optional: shared rate limits, cache, fallback share storage
    UPSTASH_REDIS_REST_TOKEN=     # (KV_REST_API_URL / KV_REST_API_TOKEN also work)
    WD_SHARE_SECRET=              # optional long random string for report signing
    WD_REPORT_DAYS=30             # share link retention
    WD_MAX_PAGES=8                # 1-25
    WD_DAILY_LIMIT=300            # total audits per day (cost cap)
    WD_CLAUDE_MODEL=claude-haiku-5-5

## Setup
1. Anthropic: create a key at console.anthropic.com and set a spend limit there.
2. PageSpeed: Google Cloud Console > enable "PageSpeed Insights API" > create an API key.
3. Database: Vercel > Storage/Marketplace > Upstash Redis > connect to this project.
4. Add the variables to Preview first, redeploy, test, then add to Production.

## Service dependencies
Status page: `/website-doctor/status.html`. Nothing below is required for the basic audit.

| Service | If missing or failing |
| --- | --- |
| Anthropic | AI section says temporarily unavailable; all checks work |
| PageSpeed key | Keyless request attempted; on quota or timeout, performance is "not measured" |
| Redis | In-memory limits and cache (per instance) |
| Supabase and Redis both | Share links off; PDF works |

### Supabase table (SQL editor)
    create table wd_reports (
      id text primary key,
      report text not null,
      expires_at timestamptz not null
    );
    alter table wd_reports enable row level security;  -- no public policies: server key only
Expired rows are never served. To delete them: `delete from wd_reports where expires_at < now();`

## Scoring
Check points: critical 10, high 6, medium 3, low 1. Pass = full, warning = half.
Category = earned / possible. Weights: SEO 22, Performance 18, Content 12, Mobile 10, Accessibility 10,
Security 10, Conversion 10, AI readiness 8. Performance comes only from PageSpeed; accessibility is averaged
with Lighthouse when available. Unmeasured categories are excluded from the overall score.

## Tests
`node --test api/_wd/test.js` (local fixtures and mock services).

## Production checklist (run on the preview URL)
- Audit 3 real sites; try an invalid URL, `http://localhost`, and a site that blocks robots
- AI section and performance metrics appear; PDF downloads; share link opens in a private window
- Homepage, navigation, blog, free tools, SEO checker, contact and demo forms, chatbot still work
- Function logs show no errors

## Troubleshooting
- "can only be used from knoxtechcare.com": open the tool on the real or Vercel preview domain
- AI unavailable HTTP 401: wrong key. 400: check WD_CLAUDE_MODEL. 429: rate or spend limit
- PageSpeed quota: add PAGESPEED_API_KEY
- Sharing not configured: Redis variables are missing; redeploy after adding them

## Limits
Reads server HTML only (no JavaScript rendering), samples pages, is not a penetration test.
Visitor IPs are hashed in Redis rate-limit keys and expire. PDF fonts cover Latin text only.

## Rollback
Known good production commit before this feature: 4630f4c.
Vercel > Deployments > previous production deployment > Instant Rollback, or `git revert` the merge commit.
