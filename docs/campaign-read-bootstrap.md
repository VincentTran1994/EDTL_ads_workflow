# One-time EDTL Ads production bootstrap

This is independent of the QA-to-production release pipeline. It deploys only
`campaignRead` from the exact [reviewed PR #13](https://github.com/VincentTran1994/EDTL_ads_workflow/pull/13) merge commit.
It does not publish Hosting, write Firestore, deploy campaign intake, or launch ads.
Merging this workflow does not deploy anything.

## Set up once

1. Create the [GitHub environment](https://github.com/VincentTran1994/EDTL_ads_workflow/settings/environments)
   `campaign-read-bootstrap`. Restrict deployments to `main` and add an
   owner approval gate if desired. The workflow also requires the repository
   owner, `main`, and an explicit confirmation at dispatch.
2. In [Google Cloud](https://console.cloud.google.com/iam-admin/workload-identity-pools?project=edtl-ads),
   authorize GitHub using [Workload Identity Federation](https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines).
   Scope the provider's claim condition to this repository's numeric ID, the
   `refs/heads/main` ref, and the exact workflow ref
   `VincentTran1994/EDTL_ads_workflow/.github/workflows/campaign-read-bootstrap.yml@refs/heads/main`.
   Bind only the matching principal to a dedicated deploy account; use no
   service-account key. Grant deploy permissions for Firebase Functions and
   `iam.serviceAccounts.actAs` on the dedicated runtime account only, not broad
   project owner/editor rights. Use a separate runtime account with read-only
   Firestore access and Secret Accessor on `CAMPAIGN_READ_TOKEN_HASH` only.
3. Provision the hash secret in [Secret Manager](https://console.cloud.google.com/security/secret-manager?project=edtl-ads)
   before dispatch. See [the connector runbook](campaign-read-connector.md) for
   token format and handling. Store the matching raw read-only credential in
   GitHub as an environment secret, never in code or chat.
4. Set these environment variables:
   - `EDTL_GOOGLE_WIF_PROVIDER` — provider resource name.
   - `EDTL_GOOGLE_DEPLOY_SERVICE_ACCOUNT` — dedicated keyless deploy account.
   - `EDTL_CAMPAIGN_READ_RUNTIME_ACCOUNT` — dedicated read-only runtime account.
   - `EDTL_FIREBASE_CLI_VERSION` — an exact, reviewed Firebase CLI version.
   - `EDTL_CAMPAIGN_READ_BOOTSTRAP_ENABLED` — set `true` only before the run.

   Set the environment secret `EDTL_CAMPAIGN_READ_SMOKE_TOKEN`.

## Run and close

After the workflow is on `main`, open
[GitHub Actions](https://github.com/VincentTran1994/EDTL_ads_workflow/actions/workflows/campaign-read-bootstrap.yml),
choose **Run workflow**, leave the branch on **main**, and check the explicit
production confirmation. The job checks that the endpoint rejects anonymous
calls and that an authenticated read returns a live draft count. It does not
print the count or token. This smoke test is not proof that the Dot can call the
connector yet.

Once verified, set `EDTL_CAMPAIGN_READ_BOOTSTRAP_ENABLED` back to `false`, remove
the smoke token, and revoke the bootstrap-only workload identity binding.
These changes do not remove or disable the deployed read-only function.
