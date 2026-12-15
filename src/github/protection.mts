import {
  buildBranchProtection,
  buildMainRuleset,
  REPOSITORY_RULESET_NAME,
} from "./policy.mts";
import type { BranchProtectionInput, SetupArguments } from "./policy.mts";
import { api, CommandError, runCommand } from "./gh.mts";

interface GitRefResponse {
  object: {
    sha: string;
  };
}

interface WorkflowRunListEntry {
  databaseId: number;
}

interface WorkflowJob {
  name: string;
  conclusion: string | null;
}

interface WorkflowRun {
  headSha: string;
  conclusion: string | null;
  jobs: WorkflowJob[];
}

interface CheckRun {
  name: string;
  conclusion: string | null;
  app?: {
    id?: number | null;
    slug?: string;
  };
}

interface CheckRunsResponse {
  check_runs: CheckRun[];
}

interface RulesetResponse {
  id: number;
  name: string;
  source_type?: string;
}

const delay = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

export async function runRequiredChecks(
  repository: string,
  { requiredCheck, ciWorkflow }: SetupArguments,
): Promise<number> {
  const headSha = api<GitRefResponse>(
    "GET",
    `/repos/${repository}/git/ref/heads/main`,
  )!.object.sha;
  const existingRuns = JSON.parse(
    runCommand("gh", [
      "run",
      "list",
      "--repo",
      repository,
      "--workflow",
      ciWorkflow,
      "--event",
      "workflow_dispatch",
      "--branch",
      "main",
      "--limit",
      "20",
      "--json",
      "databaseId",
    ]),
  ) as WorkflowRunListEntry[];
  const existingRunIds = new Set(
    existingRuns.map(({ databaseId }) => databaseId),
  );
  runCommand("gh", [
    "workflow",
    "run",
    ciWorkflow,
    "--repo",
    repository,
    "--ref",
    "main",
  ]);

  let run: WorkflowRunListEntry | undefined;
  for (let attempt = 0; attempt < 15; attempt += 1) {
    await delay(2_000);
    const runs = JSON.parse(
      runCommand("gh", [
        "run",
        "list",
        "--repo",
        repository,
        "--workflow",
        ciWorkflow,
        "--event",
        "workflow_dispatch",
        "--branch",
        "main",
        "--limit",
        "5",
        "--json",
        "databaseId",
      ]),
    ) as WorkflowRunListEntry[];
    run = runs.find(({ databaseId }) => !existingRunIds.has(databaseId));
    if (run) break;
  }

  if (!run) {
    throw new Error(`Could not find the dispatched ${ciWorkflow} run.`);
  }
  runCommand(
    "gh",
    [
      "run",
      "watch",
      String(run.databaseId),
      "--repo",
      repository,
      "--exit-status",
    ],
    { inherit: true },
  );
  const completedRun = JSON.parse(
    runCommand("gh", [
      "run",
      "view",
      String(run.databaseId),
      "--repo",
      repository,
      "--json",
      "headSha,conclusion,jobs",
    ]),
  ) as WorkflowRun;
  const requiredJob = completedRun.jobs.find(
    ({ name }) => name === requiredCheck,
  );
  if (
    completedRun.headSha !== headSha ||
    completedRun.conclusion !== "success" ||
    requiredJob?.conclusion !== "success"
  ) {
    throw new Error(
      `${ciWorkflow} must report a successful '${requiredCheck}' job for the current main commit.`,
    );
  }
  const checkRuns = api<CheckRunsResponse>(
    "GET",
    `/repos/${repository}/commits/${headSha}/check-runs?per_page=100`,
  )!.check_runs;
  const checkRun = checkRuns.find(
    (check) =>
      check.name === requiredCheck &&
      check.conclusion === "success" &&
      check.app?.slug === "github-actions",
  );
  if (!checkRun?.app?.id) {
    throw new Error(
      `Could not resolve the GitHub Actions App for '${requiredCheck}'.`,
    );
  }
  return checkRun.app.id;
}

function applyBranchProtection(
  repository: string,
  integrationId: number,
  requiredCheck: string,
): void {
  let current: BranchProtectionInput = {};
  try {
    current = api<BranchProtectionInput>(
      "GET",
      `/repos/${repository}/branches/main/protection`,
    )!;
  } catch (error) {
    if (!(error instanceof CommandError) || error.httpStatus !== 404)
      throw error;
  }
  api(
    "PUT",
    `/repos/${repository}/branches/main/protection`,
    buildBranchProtection(current, integrationId, requiredCheck),
  );
}

// A ruleset the API rejects as invalid is a mistake in the desired ruleset,
// not a sign that Rulesets are unavailable, so it is not a reason to fall
// back to classic branch protection.
function isRulesetUnavailable(error: unknown): boolean {
  return (
    error instanceof CommandError &&
    [403, 404, 422].includes(error.httpStatus) &&
    !error.stderr.includes("Validation Failed")
  );
}

export function applyMainProtection(
  repository: string,
  integrationId: number,
  requiredCheck: string,
  releaseKey: boolean,
): void {
  const desired = buildMainRuleset(integrationId, {
    requiredCheck,
    releaseKey,
  });
  try {
    const rulesets = api<RulesetResponse[]>(
      "GET",
      `/repos/${repository}/rulesets?includes_parents=false&targets=branch`,
    )!;
    const current = rulesets.find(
      (ruleset) =>
        ruleset.name === REPOSITORY_RULESET_NAME &&
        ruleset.source_type === "Repository",
    );
    if (current) {
      api("PUT", `/repos/${repository}/rulesets/${current.id}`, desired);
    } else {
      api("POST", `/repos/${repository}/rulesets`, desired);
    }
    console.log(`Applied ruleset: ${REPOSITORY_RULESET_NAME}`);
  } catch (error) {
    if (!isRulesetUnavailable(error)) throw error;
    console.warn(
      "Rulesets are unavailable; applying classic branch protection.",
    );
    applyBranchProtection(repository, integrationId, requiredCheck);
  }
}
