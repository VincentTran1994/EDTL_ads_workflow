# Private photo drafts in EDTL Ads

This is the dashboard-only path. It does not activate Facebook publishing, prepare a Meta Business Suite draft, create an ad, apply a checkout discount, or use a Page access token.

- The agent submits an image and caption to the dedicated `campaignPhotoDraft/draft` HTTPS action. The request has an `X-EDTL-Private-Photo-Draft-Token` header and JSON with only `id` (a fresh lowercase UUID), `caption`, `imageType` (`image/png` or `image/jpeg`), and `imageBase64` (up to 512 KiB decoded).
- A separate runtime service account creates one immutable document in `privatePhotoDrafts`. The browser cannot write that collection. The authenticated dashboard owner can read it. An existing ID is rejected rather than overwritten; if the response is uncertain, look for the existing draft first. A correction is a new draft, not an edit.
- **Campaign Read stays read-only.** The new action doesn't accept a Firebase user credential, give the agent direct Firestore privileges, or update or delete records. It has no Page ID, spend or approval fields and no publish endpoint. The future publishing function reads a different collection.
- A `201` and its returned draft ID prove the backend accepted a draft. Check the owner-only **Private photo drafts** panel for the exact image, caption and review code. Never say the draft was sent to Facebook.

## Rollout, with Facebook still off

1. Provision `campaign-photo-draft-runtime@edtl-ads.iam.gserviceaccount.com`, separate from the publish and Campaign Read identities. Give it the minimum Firestore permissions to create documents for the configured database, not update or delete, and access only to the secret below. Google Cloud IAM is not a per-collection security boundary for the server SDK; the function itself hardcodes the collection. Browser access remains owner-only via Firestore rules.
2. Set Secret Manager `PRIVATE_PHOTO_DRAFT_TOKEN_HASH` to the lowercase SHA-256 digest of a new random 32-byte base64url token. Keep the raw token only with the authorized staging client; do not put it in the dashboard, GitHub, chat, or any other connector. The Campaign Read secret is unchanged.
3. From the approved merged revision, install the root and Functions lockfiles and build Hosting and the Functions bundle. Using an authorized release identity, deploy only `functions:campaignPhotoDraft`, `firestore:rules` and `hosting` to `edtl-ads`. Compare the live rules with the previously tracked rules before replacing them. Do not deploy `campaignPhoto` (the future Facebook publishing function), change the kill switch, or set any Facebook variables. The existing photo-publish CI job remains off; private staging has its own one-time function deployment. Hosting automation can be used independently after its keyless setup.
4. Verify anonymous staging is rejected, `/publish` returns 404, and a synthetic photo appears only in the owner's dashboard. Verify the submitter cannot overwrite an existing draft. No call to Facebook is part of this test.

See [Firestore IAM permissions](https://cloud.google.com/firestore/docs/security/iam) and [EDTL Ads release setup](edtl-ads-production-deploy.md).
