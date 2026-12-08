# EDTL Ads Workflow

Sevenfold by EDTL campaign intake, video generation, and Facebook Page draft review.

## Current flow

1. An assistant sends a campaign brief to the intake API. The owner accepts it in the dashboard. The API requires a separate HTTPS deployment; Firebase Hosting only serves the dashboard.
2. The scheduled worker uses approved EDTL facts in `content/approved-context.json` to write copy with Gemini and render a video with HeyGen. The owner can also queue a finished public HTTPS video URL and caption in the dashboard.
3. With Facebook draft submission enabled, the worker uploads one video per UTC day to the Sevenfold Facebook Page as a **DRAFT** Reel, including title, description, and the appropriate AI disclosure. It never publishes the Reel.
4. The dashboard shows the video, caption, and Facebook video ID. The owner reviews and publishes or discards the draft in Meta Business Suite. No paid ads or ad spend are created.

The workflow is off by default (`dryRun: true`). The kill switch blocks external work. A failed or uncertain Facebook submission stays in `draft_review` for manual inspection and is not automatically retried.

## Configuration

GitHub Actions secrets: `FIREBASE_SERVICE_ACCOUNT`, `GEMINI_API_KEY`, `HEYGEN_API_KEY`, `FACEBOOK_PAGE_ACCESS_TOKEN`.

GitHub Actions variables: `HEYGEN_AVATAR_ID`, `HEYGEN_VOICE_ID`, `FACEBOOK_PAGE_ID`, `FACEBOOK_GRAPH_VERSION` (for example `v27.0`), and `FACEBOOK_DRAFT_ENABLED=true`. `GEMINI_MODEL` is optional. The Page token needs the Meta permissions required for Reels publishing. Do not set `FACEBOOK_DRAFT_ENABLED` until the Page ID and token are verified.

Fill `content/approved-context.json` with verified EDTL facts and set `approved` to true before generating creative. The standalone intake server needs `FIREBASE_SERVICE_ACCOUNT` and `INTAKE_TOKEN_HASHES` in its hosting environment; the Firebase Function uses its project identity and the `INTAKE_TOKEN_HASHES` Secret Manager value.

For direct submission from a private Custom GPT, follow [the GPT Action setup](docs/chatgpt-gpt-instructions.md). It uses the Firebase `campaignIntake` HTTPS Function and a dedicated `X-EDTL-Intake-Token` header. Deploying this Function requires the Firebase Blaze plan. Its `INTAKE_TOKEN_HASHES` Secret Manager value contains only token hashes. The GPT can create draft briefs; it cannot approve or publish them.

## Checks

```bash
npm ci
npm test
npm run lint
npx tsc --noEmit
npm run build
```

Run `npm run run:once` for a local dry run. The GitHub workflow checks hourly, so a render may take multiple runs before the Facebook draft appears. Provider usage can incur charges. Planned budget fields do not enforce spending limits.
