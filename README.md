# EDTL Ads Workflow

Generate vertical videos for **Sevenfold by EDTL** using EDTL website copy, review them in the dashboard, and publish approved videos as Facebook Page Reels. The workflow starts in dry-run mode and Facebook publishing has its own opt-in.

## Run locally

```bash
npm ci
npm run test:worker
npm run run:once
npm run build
```

The tests and local worker demo use in-memory data and require no credentials. The demo simulates approval queue transitions. The production job uses the Firestore worker and the dashboard uses the existing Firebase project. The dashboard is a static export in `out/`. Its owner signs in with the Google account allowed by the existing Firestore rules. Add the dashboard's deployed hostname to the Firebase Authentication authorized domains if needed.

## Configure GitHub Actions

In **Settings → Secrets and variables → Actions**, set the following values.

| Type | Name | Value |
| --- | --- | --- |
| Secret | `FIREBASE_SERVICE_ACCOUNT` | Service-account JSON for the dashboard's Firestore project |
| Secret | `GEMINI_API_KEY` | Google Gemini API key |
| Variable | `GEMINI_MODEL` | Optional model with structured JSON output. Defaults to `gemini-2.5-flash` |
| Variable | `EDTL_WEBSITE_CONTEXT` | Up to 16,000 characters of approved website copy about Sevenfold's services, audience, and call to action. Update it when the offer changes |
| Secret | `HEYGEN_API_KEY` | HeyGen API key with credits |
| Variable | `HEYGEN_AVATAR_ID` | HeyGen Digital Twin look ID that supports v3 avatar video |
| Variable | `HEYGEN_VOICE_ID` | HeyGen voice ID for the script's language |
| Variable | `FACEBOOK_PUBLISH_ENABLED` | Set to `true` after testing video review and explicitly choosing to enable publishing |
| Variable | `FACEBOOK_GRAPH_VERSION` | Supported Graph API version configured for your Meta app, including the leading `v` |
| Variable | `FACEBOOK_PAGE_ID` | Numeric Page ID for Sevenfold by EDTL |
| Secret | `FACEBOOK_PAGE_ACCESS_TOKEN` | Page access token authorized to publish Reels on that Page, including `pages_manage_posts` |

1. Leave Facebook publishing disabled. Use the dashboard to queue one topic and turn off **Dry-run** when you're ready to use Gemini and HeyGen credits.
2. Trigger **Daily ad run** under GitHub Actions or wait for its hourly check at minute 13. The first run submits the render. A later run checks it and moves the finished clip to the approval queue.
3. Preview the video and review its caption. Approve it with an optional local publish-after time. Leaving the time empty makes it eligible immediately. Reject it to keep it out of the publishing queue.
4. Enable Facebook publishing once the video and target Page are verified. The worker submits the earliest eligible approved Reel, with at most one Facebook publishing attempt per UTC calendar day. Scheduled checks can be delayed by GitHub Actions.

## Worker behavior

- Dry-run and the kill switch skip provider calls at the start of a run. The kill switch does not cancel a render or upload already in progress. The worker still performs log cleanup.
- The worker processes one render at a time and pauses new renders when three videos are awaiting approval or approved. The budget fields are for planning. Provider billing and credit limits apply in the provider accounts.
- HeyGen submissions are retried with the same idempotency key inside its 24-hour window. An unconfirmed submission that ages out is marked failed and should be checked in HeyGen before queuing another topic.
- Facebook uses a Firestore transaction to claim both the post and the UTC day before requesting an upload. When Facebook acknowledges the publish request, the dashboard shows the video as submitted and displays its ID. Facebook may still be processing the Reel.
- If a Facebook request fails or the job stops after claiming the post, check the Page or Meta Business Suite before taking further action. The dashboard shows the upload ID if available. A post in **publish review** or **publishing** stays out of automatic retries, and the UTC day remains reserved.
- HeyGen preview URLs are temporary. The worker fetches a fresh URL before publishing.
- Sample plans are for dashboard review. Only topics queued with **Queue a Facebook video** enter the real video workflow.
- Successful logs expire after 30 days and failed logs after 90 days.

This workflow publishes organic Facebook Reels. TikTok publishing and paid campaigns are outside this implementation.
