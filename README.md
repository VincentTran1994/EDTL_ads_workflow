# EDTL Ads Workflow

Automated advertising workflow for edtlenterprise.com: 30/60/90-day campaign plans, AI-written scripts, video generation, an approval queue, and scheduled posting to social platforms. Everything is **dry-run by default**.

## Status

| Piece | State |
|---|---|
| Worker core (run, kill switch, dry-run) | Done, tested |
| Log retention and cleanup | Done, tested |
| GitHub Actions schedule (2x/day) + manual trigger | Done (runs tests only for now) |
| Firestore store | Not started |
| Dashboard UI (plans, approvals, logs, settings) | Not started |
| Gemini planning/copy | Not started |
| HeyGen video | Not started |
| Meta / TikTok posting | Not started |

## Quick test (no waiting for cron)

```
npm install
npm run test:worker      # unit tests
npm run run:once         # one dry-run, sample data, about 1 second
npm run run:once -- --kill   # confirm the kill switch stops a run
```

On GitHub: Actions, "Daily ad run", **Run workflow**.

## Layout

- `src/lib/` shared types and retention rules
- `worker/` scheduled job: `run.ts`, `cleanup.ts`, `store.ts`, `cli.ts`
- `.github/workflows/daily-run.yml` cron plus manual trigger
- `src/app/` Next.js dashboard (scaffold only)

## Safety

- `dryRun` defaults to true. `killSwitch` stops every run.
- Posts go to the approval queue first, never straight to posted.
- Logs: 30 days (ok), 90 days (failed). Messages truncated at 1000 chars.
- Secrets live in GitHub Actions secrets, never in code.

## Cost target

Firebase Spark plan (no billing account), GitHub Actions free tier. Paid: HeyGen API usage and ad spend only.
