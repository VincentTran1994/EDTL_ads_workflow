# Direct HeyGen playback

Submit a draft with submitCampaignBrief. On explicit video request use the connected HeyGen MCP, retain its video ID and retrieve the completed browser-playable media URL. Never generate a second video just to refresh a URL. Call attachCampaignVideo with campaignId, providerVideoId, playbackUrl, title, caption and script. The earlier sourceUrl field remains a compatibility alias. Report ready only when the attachment succeeds.

Firestore stores only metadata and the provider URL, not MP4 bytes. The owner-only dashboard plays the media directly from HeyGen. The URL may act as a bearer credential: never include it in logs, public posts or chat unless requested. Provider URL expiration is not controlled by EDTL. If playback fails, retrieve a fresh URL for the same video ID and attach again. No server-side download or signing endpoint is required.

Deploy campaignIntake, Firestore rules and Hosting after CI succeeds. Preserve the existing intake secret. No new Cloud Storage IAM configuration is needed. If an earlier signed-preview function was actually deployed, retire it separately after verifying no remaining callers. Legacy storage-only campaign records can be refreshed from their existing provider video ID; no stored objects are deleted automatically.

The exact CDN host allowlist must be verified against a real HeyGen response; never broaden it to arbitrary hosts. A player page is not necessarily a direct playable media URL. Test actual browser playback before claiming success. Facebook upload/publishing is out of scope and remains disabled.
