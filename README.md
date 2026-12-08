# EDTL Ads Workflow

Campaign intake and review workflow for Sevenfold by EDTL. Assistants can submit a validated campaign brief to a token-protected API. The owner reviews and accepts the brief in the dashboard before the scheduled worker may draft creative. Video review is separate, and paid-ad creation is not implemented.

## Status

| Piece | State |
|---|---|
| Campaign brief schema, API authentication, replay protection, rate limit | Implemented, tests pass |
| Firestore campaign intake and owner review dashboard | Implemented, tests pass |
| Scheduled worker and approved-context gate | Implemented, tests pass |
| Live Gemini script generation | Requires API key and approved context |
| HeyGen video rendering | Not configured in this branch |
| Intake API deployment and assistant connections | Not configured |
| Paid ads, Meta campaign management | Not implemented |

## Quick test (no waiting for cron)

```
npm install
npm test                 # unit tests for worker, brief schema, and intake API
npm run lint
npx tsc --noEmit
npm run run:once         # one dry-run, sample data, about 1 second
npm run run:once -- --kill   # confirm the kill switch stops a run
```

The API server can be run locally with `npm run intake:start`. It requires `FIREBASE_SERVICE_ACCOUNT` and `INTAKE_TOKEN_HASHES`. It is not deployed by this repository. Keep the API behind HTTPS when hosting it. Follow [docs/campaign-intake.md](docs/campaign-intake.md) to configure tokens and connect an assistant.

## Layout

- `src/lib/brief.ts` versioned brief schema and validation
- `server/intake/` token-authenticated API, Firestore storage, and token generation
- `src/components/Briefs.tsx` campaign review and owner approval
- `worker/` scheduled brief-to-creative workflow
- `content/approved-context.json` owner-approved claims used for creative generation

## Safety

- Intake can only create draft briefs. It cannot approve, create posts, publish, or spend.
- Campaign approval, video approval, and paid launch are separate. Paid launch stays disabled.
- The worker requires owner-approved website facts before generating creative.
- `dryRun` defaults to true and the kill switch blocks brief processing.
- Do not enable a live provider until its credentials are configured in the deployment environment.

## Cost target

Campaign budgets in a brief are informational. No ad spend is started by this code.
