# Private photo drafts in EDTL Ads

This is the dashboard-only path. It does not activate Facebook publishing, prepare a Meta Business Suite draft, create an ad, apply a checkout discount, or use a Page access token.

- The agent submits an image and caption to the dedicated `campaignPhotoDraft/draft` HTTPS action. The request has an `X-EDTL-Private-Photo-Draft-Token` header and JSON with only `id` (a fresh lowercase UUID), `caption`, `imageType` (`image/png` or `image/jpeg`), and `imageBase64` (up to 512 KiB decoded).
- A separate runtime service account creates one immutable document in `privatePhotoDrafts`. The browser cannot write that collection. The authenticated dashboard owner can read it. An existing ID is rejected rather than overwritten; if the response is uncertain, look for the existing draft first. A correction is a new draft, not an edit.
- **Campaign Read stays read-only.** The new action doesn't accept a Firebase user credential, give the agent direct Firestore privileges, or update or delete records. It has no Page ID, spend or approval fields and no publish endpoint. The future publishing function reads a different collection.
- A `201` and its returned draft ID prove the backend accepted a draft. Check the owner-only **Private photo drafts** panel for the exact image, caption and review code. Never say the draft was sent to Facebook.

## Automatic rollout with Facebook off

Provision these once, then deploy from a merge to main:

- **Draft runtime:** `campaign-photo-draft-runtime@edtl-ads.iam.gserviceaccount.com` gets the minimum Firestore create permission, not update or delete, and access only to the draft secret. Server SDK IAM is not a per-collection security boundary; the function hardcodes the collection.
- **Draft credential:** Store the lowercase SHA-256 verifier, not the raw token, in Secret Manager as `PRIVATE_PHOTO_DRAFT_TOKEN_HASH`. Keep the raw token with the submitter. GitHub needs only the enabled numeric version, not the secret contents.
- **Build and deploy:** Provision `campaign-photo-draft-builder@edtl-ads.iam.gserviceaccount.com` for Cloud Build source, artifacts and logs, and `campaign-photo-draft-deployer@edtl-ads.iam.gserviceaccount.com` for the private draft function and Firestore Rules releases. Allow the deployer to act as only the dedicated runtime and builder. The first release needs permission to make this exact HTTPS route callable without Google sign-in; the route still rejects any request without its draft token. Routine releases preserve the existing invocation policy.
- **GitHub:** In environment `edtl-ads-private-drafts-production`, restrict deployment to main and set `EDTL_ADS_PRIVATE_DRAFT_WIF_PROVIDER` (full resource name) and `EDTL_ADS_PRIVATE_DRAFT_SECRET_VERSION` (enabled positive numeric version). Bind Workload Identity Federation to this environment, the exact production workflow, main, and this repository ID. Set repository variable `EDTL_ADS_PRIVATE_DRAFT_DEPLOY_ENABLED=true` only when ready.
- **Hosting:** Enable the separate keyless Hosting deploy as described in [release setup](edtl-ads-production-deploy.md). It waits for an enabled private draft job to pass. Leave the Facebook deploy flag off.

Compare the current live rules with the reviewed rules before the first managed deploy; keep rules in Git after that. Run the production workflow once on the current merged main after setup. Confirm that **private-drafts**, **hosting**, and **release-status** succeed; skipping Facebook is intentional. The new status check reports an incomplete deployment if Hosting or private drafts is skipped. Verify the first private draft appears in the owner's dashboard; nothing is sent to Facebook.

See [Firestore IAM](https://cloud.google.com/firestore/docs/security/iam) and [Cloud Functions invocation access](https://docs.cloud.google.com/functions/docs/securing/managing-access-iam).
