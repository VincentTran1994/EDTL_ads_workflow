# Private assistant-rendered Reels

Keep HeyGen attachment unchanged. For generated MP4s use the same authenticated campaign intake, and use the **same assistant identity that created the campaign**:
1. Call `beginRenderedUpload` with the campaign ID and exact file byte count (maximum 100 MiB).
2. PUT MP4 bytes directly to its short-lived Google Cloud Storage URL, sending the returned headers exactly. Don't use a browser relay or include URLs in logs/chat.
3. Call `attachRenderedVideo` with that campaign and upload ID plus exact title, caption and script. This checks ownership, object length/type and MP4 header, records the immutable object generation, and creates a Facebook-only Reel awaiting EDTL approval. Finalize replays are no-ops for the same creative.
4. As the signed-in owner, open the campaign and select **Load private preview**. EDTL requests a fresh 20-minute playback link. The stored value is the object name/generation, not a shareable URL.
5. Approved Meta handoff resolves a new temporary URL and requests DRAFT only. Verify actual visibility in Meta Business Suite before describing it as ready there. Approval in EDTL does not publish publicly.

## Provision before deploying

Create a dedicated private regional Cloud Storage bucket in the Firebase project (match the Functions region), with uniform bucket-level access and enforced public access prevention. Do not use the bucket for unrelated files. Configure `EDTL_RENDERED_VIDEO_BUCKET` on **both** campaignIntake and campaignMetaDraft, preserving all existing environment settings and secrets. If using Firebase parameter configuration, include this value in the environment supplied to the deployment jobs. The repository production workflow does not currently deploy campaignIntake; it must be deployed from the built Functions bundle using an authorized release identity before enabling this feature. Verify both Functions and dashboard Hosting are from the coordinated release. Do not use a service account key.

On the dedicated bucket, grant the campaignIntake runtime object creation and read access; the campaignMetaDraft runtime only needs object reads. Grant each runtime the ability to sign as itself (`iam.serviceAccounts.signBlob`; use an account-scoped binding) and enable IAM Service Account Credentials API. Do not grant general project write permissions. Provide the bucket setting through environment configuration, not a secret. Manage retention for uploads separately; a bucket-wide lifecycle expiry also expires reviewable originals, so choose an explicit retention policy only after confirming desired review windows.

## QA acceptance

Use a separate QA bucket with the same security settings. Confirm an anonymous fetch fails; the authenticated intake caller can upload its own exact MP4 but not overwrite it or attach to a different campaign; Dashboard plays a completed upload after browser refresh; the HeyGen path still accepts only allowed supported hosts; EDTL consent saves an unpublished Reel; verify it in the intended Meta Page's Business Suite. Never make a public post to test this path.
