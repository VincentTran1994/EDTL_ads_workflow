# Deploy Campaign Read on a merge to main

The production workflow replaces the one-time bootstrap. A merged pull request
touching Campaign Read source, its build inputs, or the workflow launches the
deployment automatically. It publishes only the existing second-generation
campaignRead function in edtl-ads / us-central1. Raw pushes fail the merged-PR
check. Existing invocation access and the runtime secret are preserved; the job
does not call the endpoint, run a smoke test, deploy campaign intake or Hosting,
or require someone to click Run workflow. Keep main protected and review changes
to the deployment workflow as access-sensitive code.

## One-time Google Cloud setup before enabling

1. Create campaign-read-builder@edtl-ads.iam.gserviceaccount.com without keys.
   Follow [Google Cloud's custom build account guide](https://docs.cloud.google.com/functions/docs/building#provide-a-service-account-for-building-functions):
   grant Logs Writer on edtl-ads, Artifact Registry Writer only on the
   build repositories this function uses, and Storage Object Viewer only on
   its function-source/upload buckets. Do not grant this account Firestore or
   Secret Manager access. Grant the existing campaign-read-deployer Service
   Account User on the new build account; keep its account-level access to the
   existing dedicated runtime. Do not grant access to the default Compute
   Engine or App Engine identities. The deploy account's Cloud Functions
   Developer role was time-limited for the bootstrap; replace that condition
   with the approved standing grant when cutting over to automatic releases.
2. In the existing WIF provider, change the event condition from
   assertion.event_name == 'workflow_dispatch' to assertion.event_name == 'push'.
   Retain repository numeric ID 1487813474, refs/heads/main, and exact
   workflow_ref VincentTran1994/EDTL_ads_workflow/.github/workflows/campaign-read-bootstrap.yml@refs/heads/main.
   Require assertion.sub == 'repo:VincentTran1994/EDTL_ads_workflow:environment:campaign-read-bootstrap'
   so only the production environment job can obtain the cloud credentials.
   Retain the repository-specific impersonation binding and the GitHub
   environment's main-only rule. Do not add a service-account key.
3. In the campaign-read-bootstrap environment, retain EDTL_GOOGLE_WIF_PROVIDER,
   EDTL_GOOGLE_DEPLOY_SERVICE_ACCOUNT, and EDTL_CAMPAIGN_READ_RUNTIME_ACCOUNT.
   Add EDTL_CAMPAIGN_READ_BUILD_ACCOUNT with the dedicated build account email.
   Set EDTL_CAMPAIGN_READ_AUTO_DEPLOY_ENABLED to true only after the IAM and WIF
   changes are confirmed. The old bootstrap flag, Firebase CLI version and smoke
   secret are not required for this deployment pipeline.
4. Merge this PR after setup to run the first automatic deployment. If the PR
   was already merged before enablement, merge a follow-up touching the workflow
   or one of its listed build inputs. Check the GitHub job summary. Disable the
   pipeline by setting EDTL_CAMPAIGN_READ_AUTO_DEPLOY_ENABLED to false.
