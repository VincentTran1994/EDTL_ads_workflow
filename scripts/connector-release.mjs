import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const branchOwner = "VincentTran1994";
const repository = "VincentTran1994/EDTL_ads_workflow";
const workflow = "campaign-read-release.yml";
const api = (path) => JSON.parse(execFileSync("gh", ["api", path], { encoding: "utf8" }));
const sha = (s) => typeof s === "string" && /^[a-f0-9]{40}$/.test(s);

export function assertRelease({ target, revision, current, pr, sourceTree, targetTree, qaPassed }) {
  if (!["qa", "production"].includes(target) || !sha(revision) || revision !== current) throw new Error("Not the current release branch head.");
  const expectedBase = target === "qa" ? "qa" : "main";
  if (!pr || !pr.merged || pr.merged_by?.login !== branchOwner || pr.base?.ref !== expectedBase
      || pr.base?.repo?.full_name !== repository || pr.head?.repo?.full_name !== repository
      || pr.merge_commit_sha !== revision || !sha(pr.head?.sha)) {
    throw new Error("An owner-merged, same-repository release PR is required.");
  }
  if (target === "production") {
    if (pr.head.ref !== "qa") throw new Error("Production requires a QA-to-main promotion PR.");
    if (!sourceTree || sourceTree !== targetTree) throw new Error("Production contents differ from the tested QA revision.");
    if (!qaPassed) throw new Error("No successful QA deployment and smoke test for the exact promoted revision.");
  }
}

function main(target) {
  const revision = process.env.GITHUB_SHA;
  const branch = target === "qa" ? "qa" : "main";
  if (!sha(revision) || process.env.GITHUB_REPOSITORY !== repository || process.env.GITHUB_REF !== "refs/heads/" + branch) {
    throw new Error("Unexpected repository or release ref.");
  }
  const current = api("repos/" + repository + "/git/ref/heads/" + branch).object.sha;
  const picks = api("repos/" + repository + "/commits/" + revision + "/pulls?per_page=50")
    .filter(p => p.base?.ref === branch && p.merge_commit_sha === revision);
  if (picks.length !== 1) throw new Error("Exactly one release PR must match the current commit.");
  const pr = api("repos/" + repository + "/pulls/" + picks[0].number);
  let sourceTree, targetTree, qaPassed = false;
  if (target === "production" && sha(pr.head?.sha)) {
    sourceTree = api("repos/" + repository + "/git/commits/" + pr.head.sha).tree.sha;
    targetTree = api("repos/" + repository + "/git/commits/" + revision).tree.sha;
    const { workflow_runs: runs } = api("repos/" + repository + "/actions/workflows/" + workflow
      + "/runs?event=push&branch=qa&status=success&head_sha=" + pr.head.sha + "&per_page=15");
    qaPassed = runs.some(r => r.head_sha === pr.head.sha && r.head_branch === "qa" &&
      api("repos/" + repository + "/actions/runs/" + r.id + "/jobs?filter=latest")
        .jobs.some(j => j.name === "Deploy and smoke-test QA" && j.conclusion === "success" &&
          j.steps.some(step => step.name === "Verify Firebase endpoint" && step.conclusion === "success")));
  }
  assertRelease({ target, revision, current, pr, sourceTree, targetTree, qaPassed });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv[2]);
