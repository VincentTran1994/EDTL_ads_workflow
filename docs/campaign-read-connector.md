# EDTL campaign read connector (review draft)

This adds a separate Cloud Function in the existing Firebase project. Its one MCP
tool, `readCampaignSummary`, returns the live count of `draft` campaign briefs.
With an existing campaign UUID, it also returns that campaign's review status,
approval, last update, and planned audience, purpose, products, call-to-action, campaign date, and geography. A matching campaign record is a marketing brief for
owner review, not an order, lead or published ad. Planned geography is not
measured ad reach. A later aggregate reporting tool needs an authorized provider
connection and dated metrics; don't estimate actual reach from the brief. Direct
outreach is tracked separately as confirmed contact events in the sales/CRM
workflow, optionally linked by campaign ID and contact/lead ID. An impression
must never mark a named prospect as contacted.

## Access and boundaries
- Deploy with a dedicated keyless service account. The Firestore runtime IAM
  permission must be read-only for the EDTL Ads database. Do not use an Editor,
  Owner, or the existing campaign intake writer identity. Firestore Admin SDK
  authorization uses IAM, not the website's Firestore Security Rules. The reader
  service account's database-level access is distinct from the tool, which only
  permits the fixed `campaignBriefs` collection and approved fields.
- The agent connects to the deployed function's MCP endpoint, not to Firestore
  or the owner's Google account. The HTTPS transport is reachable publicly, but
  discovery and all calls require the dedicated `X-EDTL-Read-Token` header, with
  constant-time hash verification. There is no anonymous preview. Use a unique
  high-entropy base64url credential (at least 32 random bytes), keep only its
  SHA-256 hex hash in `CAMPAIGN_READ_TOKEN_HASH` in Secret Manager, and configure
  the raw credential only in the authorized client credential store. Don't
  reuse the intake write token, pass credentials in URLs, or paste one in chat.
- The deployer, not the Dot, must approve the runtime IAM binding and set
  `CAMPAIGN_READ_SERVICE_ACCOUNT` to the service-account email. Grant only the
  narrow secret access needed for this function. No changes to Firestore rules,
  intake, dashboard permissions, or marketing data are part of this patch.

## Acceptance after approval
1. Deploy only the new function, ideally to staging first. Confirm the attached
   service account has no Firestore write role.
2. Confirm unauthenticated discovery and calls return 401. With the read
   credential, discovery must list only `readCampaignSummary`. A write-tool
   call must be rejected and a valid query must return only the approved fields.
3. Verify the intended host (this Dot) can securely register the endpoint and
   supply the credential without a personal login. Confirm live campaign
   totals and a known campaign's status from that host. An authenticated curl
   test is not proof the host can use the tool.
4. For rollback, revoke the credential or remove the function. Neither action
   requires changing existing campaign records or the campaign intake path.
