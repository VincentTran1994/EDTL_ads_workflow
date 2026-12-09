# HeyGen MCP video review

Generate in ChatGPT using the connected HeyGen MCP, never the legacy paid API worker.
Submit the brief using submitCampaignBrief and preserve its full ID. On explicit video-generation request, use HeyGen MCP, retain its video ID and check status. If pending, report the ID and resume status retrieval in a subsequent turn; never generate a duplicate merely to check status. Once complete, obtain a direct downloadable MP4 URL (not an editor or watch page), then call attachCampaignVideo with campaignId, providerVideoId, sourceUrl, title, caption and script. Do not log or persist the source URL. Report success only after status ready. Never approve or publish from GPT.

The dashboard displays the creative in the campaign detail. The Play video button requests a 15-minute signed GCS read URL after owner authentication. The bucket must be private. The functions runtime identity needs object read/write/delete on the bucket and iam.serviceAccounts.signBlob on the signing service account (typically Service Account Token Creator on itself). Enable IAM Credentials API if needed. Keep existing intake secret configuration. Deploy functions, Firestore rules and Hosting together after tests. Do not enable Facebook submission or the legacy paid generation workflow. Future Meta integration should use a fresh signed URL from GCS after explicit approval, not proxy video bytes.

The import currently allows only exact HeyGen CDN hosts and no redirects, max 100 MiB, MP4 signature and content type validation. Verify actual MCP URL host against a real generation before adding a specific trusted CDN host. No arbitrary URL fetch. Set a bucket lifecycle for campaign-videos/ only after choosing retention; deleting objects leaves metadata, so reconcile expired previews. No automatic deletion is deployed here.

## Acceptance checks
- Existing brief submission still works.
- Unknown host, redirects, oversized files, non-MP4, invalid token or another assistant's campaign are rejected.
- Completed HeyGen video attaches to the existing draft; repeated same video ID does not download again.
- Owner can play the video; unauthenticated or non-owner users cannot obtain signed URLs.
- Attached accepted briefs are excluded from legacy generation; Facebook remains disabled.
- Test a real direct URL and confirm IAM signing works before enabling any subsequent publishing integration.
