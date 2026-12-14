import test from "node:test";
import assert from "node:assert/strict";
import { assertRelease } from "./connector-release.mjs";

const revision = "a".repeat(40);
const source = "b".repeat(40);
const repo = { full_name: "VincentTran1994/EDTL_ads_workflow" };
const qa = { target: "qa", revision, current: revision, pr: {
  merged: true, merged_by: { login: "VincentTran1994" }, merge_commit_sha: revision,
  base: { ref: "qa", repo }, head: { ref: "feature", sha: source, repo },
} };
const production = { ...qa, target: "production", pr: { ...qa.pr,
  base: { ref: "main", repo }, head: { ref: "qa", sha: source, repo } },
  sourceTree: "one", targetTree: "one", qaPassed: true };
test("an owner-merged QA PR qualifies only at the current head", () => {
  assert.doesNotThrow(() => assertRelease(qa));
  assert.throws(() => assertRelease({ ...qa, current: source }));
  assert.throws(() => assertRelease({ ...qa, pr: null }));
  assert.throws(() => assertRelease({ ...qa, pr: { ...qa.pr, merged_by: { login: "someone-else" } } }));
  assert.throws(() => assertRelease({ ...qa, pr: { ...qa.pr, head: { ...qa.pr.head, repo: { full_name: "fork/repo" } } } }));
});
test("production requires owner-merged QA promotion and successful QA for identical contents", () => {
  assert.doesNotThrow(() => assertRelease(production));
  assert.throws(() => assertRelease({ ...production, qaPassed: false }));
  assert.throws(() => assertRelease({ ...production, targetTree: "changed" }));
  assert.throws(() => assertRelease({ ...production, pr: { ...production.pr, head: { ...production.pr.head, ref: "feature" } } }));
});
