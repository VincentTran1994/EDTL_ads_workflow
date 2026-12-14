# Firebase campaign reader: GitHub promotion

Author and test on the QA branch. An owner-merged, same-repository PR into
`qa` deploys only `campaignRead` to a **different** QA Firebase project if its
deployment is enabled. A later owner-merged `qa` to `main` PR can deploy only
when the entire promoted tree matches the QA revision and that revision passed
a QA deployment and authenticated/unauthenticated smoke test. Direct pushes
and stale commits are rejected. Approval is recorded by the owner merging the
approved PR, not by a comment, a floating approval, or a chat command. Protect
both branches against direct pushes or bypass. The workflow does not merge PRs.

## One-time environment setup (not part of this workflow)

- Create a dedicated QA Firebase project, separate from production. Seed only
  synthetic records if needed. Protect GitHub environments `campaign-read-qa`
  and `campaign-read-production`; restrict their deployment branches to `qa`
  and `main` respectively. Require a production reviewer if you want a third
  confirmation after the owner merges the promotion PR.
- Configure separate Google Workload Identity Federation providers/conditions
  and deployer identities for each branch and environment. Use immutable
  GitHub repository and owner IDs, restrict the ref and workflow, and grant
  only needed deploy permissions for the corresponding Firebase project.
  Neither QA's identity nor its credential should ever be usable in production.
- Provision the distinct, keyless function runtime accounts with read-only
  Firestore access, and permissions to read only the function's dedicated
  `CAMPAIGN_READ_TOKEN_HASH` Secret Manager secret. The deployer needs permission
  to run the function as that account and publish the function, not a Firebase
  owner key. Provision the dedicated hash in each project before opting in.
- Set repository variable `EDTL_ADS_PRODUCTION_PROJECT_ID`. For each GitHub
  environment set `EDTL_CAMPAIGN_FIREBASE_PROJECT_ID`,
  `EDTL_CAMPAIGN_READ_RUNTIME_ACCOUNT`, `EDTL_GOOGLE_WIF_PROVIDER`,
  `EDTL_GOOGLE_DEPLOY_SERVICE_ACCOUNT`, and an exact audited
  `EDTL_FIREBASE_CLI_VERSION`. Store the matching raw smoke token only as
  environment secret `EDTL_CAMPAIGN_READ_SMOKE_TOKEN`. Enable each target with
  environment variable `EDTL_CAMPAIGN_READ_DEPLOY_ENABLED=true` only after review.
- Workflow bootstrap: this is a stacked change on the connector branch. Land
  the connector plus this workflow in QA through the owner's approved PR,
  not by merging the stacked change into production first.

The job asserts anonymous denial and a valid authenticated Firestore count.
That proves the endpoint, not that Dot can use it. Independently connect the
approved private MCP client and verify one live QA record. Deployment excludes
Firestore rules, hosting, intake, ads content, and other functions.
